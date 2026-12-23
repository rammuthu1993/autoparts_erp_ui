import { EventEmitter } from 'events';
import { describe, expect, it, vi } from 'vitest';
import lifecycleModule from './backend-lifecycle.js';

const {
  BACKEND_SERVICE_NAME,
  FRONTEND_SERVICE_NAME,
  parseScQueryOutput,
  createBackendLifecycle
} = lifecycleModule;

describe('parseScQueryOutput', () => {
  it('parses RUNNING service with PID', () => {
    const out = `
SERVICE_NAME: AutopartsERPService
        TYPE               : 10  WIN32_OWN_PROCESS
        STATE              : 4  RUNNING
                                (STOPPABLE, NOT_PAUSABLE, ACCEPTS_SHUTDOWN)
        PID                : 4812
`;
    expect(parseScQueryOutput(out)).toEqual({
      installed: true,
      state: 'RUNNING',
      pid: 4812
    });
  });

  it('parses STOPPED service with PID 0', () => {
    const out = `
SERVICE_NAME: AutopartsERPService
        STATE              : 1  STOPPED
        PID                : 0
`;
    expect(parseScQueryOutput(out)).toEqual({
      installed: true,
      state: 'STOPPED',
      pid: null
    });
  });

  it('parses missing service (1060)', () => {
    const out = '[SC] EnumQueryServicesStatus:OpenService FAILED 1060:\r\nThe specified service does not exist as an installed service.';
    expect(parseScQueryOutput(out)).toEqual({
      installed: false,
      state: 'NOT_INSTALLED',
      pid: null
    });
  });
});

describe('createBackendLifecycle', () => {
  it('stops frontend service then backend service gracefully and verifies port 8080 release', async () => {
    const states = {
      [FRONTEND_SERVICE_NAME]: { state: 'RUNNING', pid: 1111 },
      [BACKEND_SERVICE_NAME]: { state: 'RUNNING', pid: 2222 }
    };
    const calls = [];
    let port8080Listening = true;

    const execFileAsync = vi.fn(async (file, args) => {
      calls.push([file, ...args]);
      if (file === 'sc.exe' && args[0] === 'queryex') {
        const svc = states[args[1]];
        return {
          code: 0,
          stdout: `STATE : ${svc.state === 'RUNNING' ? '4  RUNNING' : '1  STOPPED'}\nPID : ${svc.pid}`,
          stderr: ''
        };
      }
      if (file === 'sc.exe' && args[0] === 'stop') {
        states[args[1]] = { state: 'STOPPED', pid: 0 };
        if (args[1] === BACKEND_SERVICE_NAME) {
          port8080Listening = false;
        }
        return { code: 0, stdout: 'STATE : 3  STOP_PENDING', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    });

    const lifecycle = createBackendLifecycle({
      isPackaged: true,
      platform: 'win32',
      execFileAsync,
      isPortListening: vi.fn(async (port) => (port === 8080 ? port8080Listening : false))
    });

    await lifecycle.shutdown('window-close');

    const stopCalls = calls.filter((c) => c[0] === 'sc.exe' && c[1] === 'stop').map((c) => c[2]);
    expect(stopCalls).toEqual([FRONTEND_SERVICE_NAME, BACKEND_SERVICE_NAME]);
    expect(calls.some((c) => c[0] === 'taskkill')).toBe(false);
    expect(lifecycle.isShutdownComplete()).toBe(true);
  });

  it('force-terminates only verified service PID if graceful service stop times out', async () => {
    const states = {
      [FRONTEND_SERVICE_NAME]: { state: 'STOPPED', pid: 0 },
      [BACKEND_SERVICE_NAME]: { state: 'RUNNING', pid: 9876 }
    };
    const calls = [];
    let port8080Listening = true;

    const execFileAsync = vi.fn(async (file, args) => {
      calls.push([file, ...args]);
      if (file === 'sc.exe' && args[0] === 'queryex') {
        const svc = states[args[1]];
        return {
          code: 0,
          stdout: `STATE : ${svc.state === 'STOPPED' ? '1  STOPPED' : '3  STOP_PENDING'}\nPID : ${svc.pid}`,
          stderr: ''
        };
      }
      if (file === 'sc.exe' && args[0] === 'stop') {
        states[args[1]] = { state: 'STOP_PENDING', pid: 9876 };
        return { code: 0, stdout: 'STATE : 3  STOP_PENDING', stderr: '' };
      }
      if (file === 'taskkill') {
        states[BACKEND_SERVICE_NAME] = { state: 'STOPPED', pid: 0 };
        port8080Listening = false;
        return { code: 0, stdout: 'SUCCESS', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    });

    const lifecycle = createBackendLifecycle({
      isPackaged: true,
      platform: 'win32',
      gracefulTimeoutMs: 50,
      forceKillTimeoutMs: 500,
      execFileAsync,
      isPortListening: vi.fn(async (port) => (port === 8080 ? port8080Listening : false))
    });

    await lifecycle.shutdown('before-quit');

    expect(calls).toContainEqual(['taskkill', '/PID', '9876', '/T', '/F']);
    expect(lifecycle.isShutdownComplete()).toBe(true);
  });

  it('is idempotent across multiple simultaneous close events', async () => {
    let stopCount = 0;
    const execFileAsync = vi.fn(async (file, args) => {
      if (file === 'sc.exe' && args[0] === 'queryex') {
        return { code: 0, stdout: 'STATE : 4  RUNNING\nPID : 3333', stderr: '' };
      }
      if (file === 'sc.exe' && args[0] === 'stop') {
        stopCount += 1;
        return { code: 0, stdout: 'STATE : 1  STOPPED', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    });

    const lifecycle = createBackendLifecycle({
      isPackaged: true,
      platform: 'win32',
      gracefulTimeoutMs: 20,
      frontendTimeoutMs: 20,
      forceKillTimeoutMs: 20,
      execFileAsync,
      isPortListening: vi.fn(async () => false)
    });

    await Promise.all([
      lifecycle.shutdown('window-close'),
      lifecycle.shutdown('before-quit'),
      lifecycle.shutdown('window-all-closed')
    ]);

    expect(stopCount).toBe(2); // Once for frontend, once for backend.
  });

  it('does not kill an external unowned process on port 8080 when services are not installed', async () => {
    const calls = [];
    const execFileAsync = vi.fn(async (file, args) => {
      calls.push([file, ...args]);
      return { code: 1060, stdout: '', stderr: '1060 specified service does not exist' };
    });
    const spawnFn = vi.fn();

    const lifecycle = createBackendLifecycle({
      isPackaged: true,
      platform: 'win32',
      appBaseDir: 'C:\\Program Files\\Autoparts ERP',
      fileExists: () => true,
      execFileAsync,
      spawnFn,
      isPortListening: vi.fn(async (port) => port === 8080)
    });

    await lifecycle.ensureStarted();
    await lifecycle.shutdown('window-close');

    expect(spawnFn).not.toHaveBeenCalled();
    expect(calls.some((c) => c[0] === 'taskkill')).toBe(false);
  });

  it('stops a spawned child backend process cleanly without touching unrelated processes', async () => {
    const child = new EventEmitter();
    child.pid = 7777;
    child.exitCode = null;
    child.killed = false;
    child.kill = vi.fn(() => {
      child.exitCode = 0;
      child.emit('exit', 0);
      return true;
    });

    const lifecycle = createBackendLifecycle({
      isPackaged: true,
      platform: 'win32',
      appBaseDir: 'C:\\Program Files\\Autoparts ERP',
      fileExists: () => true,
      execFileAsync: vi.fn(async () => ({ code: 1060, stdout: '', stderr: '1060' })),
      spawnFn: vi.fn(() => child),
      isPortListening: vi.fn(async () => false),
      httpGetStatus: vi.fn(async () => 200)
    });

    await lifecycle.ensureStarted();
    await lifecycle.shutdown('window-close');

    expect(child.kill).toHaveBeenCalledWith('SIGINT');
    expect(lifecycle.isShutdownComplete()).toBe(true);
  });

  it('does not stop Windows services in dev mode by default', async () => {
    const execFileAsync = vi.fn();
    const lifecycle = createBackendLifecycle({
      isPackaged: false,
      platform: 'win32',
      execFileAsync
    });

    await lifecycle.ensureStarted();
    await lifecycle.shutdown('window-close');

    expect(execFileAsync).not.toHaveBeenCalled();
  });

  it('fails fast with clear diagnostic when frontend port 4200 is already occupied before service start', async () => {
    const execFileAsync = vi.fn(async (file, args) => {
      if (file === 'sc.exe' && args[0] === 'queryex') {
        const name = args[1];
        if (name === BACKEND_SERVICE_NAME) {
          return { code: 0, stdout: 'STATE : 4  RUNNING\nPID : 2222', stderr: '' };
        }
        return { code: 0, stdout: 'STATE : 1  STOPPED\nPID : 0', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    });

    const lifecycle = createBackendLifecycle({
      isPackaged: true,
      platform: 'win32',
      execFileAsync,
      isPortListening: vi.fn(async (port) => port === 4200),
      httpGetStatus: vi.fn(async () => 200)
    });

    await expect(lifecycle.ensureStarted()).rejects.toThrow(/TCP port 4200.*already in use/i);
    const startCalls = execFileAsync.mock.calls.filter((c) => c[0] === 'sc.exe' && c[1][0] === 'start');
    expect(startCalls).toHaveLength(0);
  });

  it('does not issue duplicate sc.exe start when service is already START_PENDING', async () => {
    let queries = 0;
    const execFileAsync = vi.fn(async (file, args) => {
      if (file === 'sc.exe' && args[0] === 'queryex') {
        queries++;
        if (args[1] === FRONTEND_SERVICE_NAME && queries === 2) {
          return { code: 0, stdout: 'STATE : 2  START_PENDING\nPID : 3333', stderr: '' };
        }
        return { code: 0, stdout: 'STATE : 4  RUNNING\nPID : 3333', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    });

    const lifecycle = createBackendLifecycle({
      isPackaged: true,
      platform: 'win32',
      execFileAsync,
      isPortListening: vi.fn(async () => false),
      httpGetStatus: vi.fn(async () => 200)
    });

    await lifecycle.ensureStarted();
    const startCalls = execFileAsync.mock.calls.filter((c) => c[0] === 'sc.exe' && c[1][0] === 'start');
    expect(startCalls).toHaveLength(0);
  });
});
