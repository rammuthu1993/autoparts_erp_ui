const { execFile, spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const BACKEND_SERVICE_NAME = 'AutopartsERPService';
const FRONTEND_SERVICE_NAME = 'AutopartsERPFrontendService';
const BACKEND_HOST = '127.0.0.1';
const BACKEND_PORT = 8080;
const FRONTEND_HOST = '127.0.0.1';
const FRONTEND_PORT = 4200;
const BACKEND_HEALTH_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}/api/v1/health`;
const FRONTEND_HEALTH_URL = `http://${FRONTEND_HOST}:${FRONTEND_PORT}/`;

const SERVICE_START_TIMEOUT_MS = Number(process.env.AUTOPARTS_BACKEND_START_TIMEOUT_MS) || 90000;
const FRONTEND_START_TIMEOUT_MS = Number(process.env.AUTOPARTS_FRONTEND_START_TIMEOUT_MS) || 45000;
const GRACEFUL_SHUTDOWN_TIMEOUT_MS = Number(process.env.AUTOPARTS_SHUTDOWN_TIMEOUT_MS) || 32000;
const FRONTEND_SHUTDOWN_TIMEOUT_MS = Number(process.env.AUTOPARTS_FRONTEND_SHUTDOWN_TIMEOUT_MS) || 15000;
const FORCE_KILL_TIMEOUT_MS = 5000;
const POLL_INTERVAL_MS = 400;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultExecFile(file, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { windowsHide: true, timeout: 10000, ...options },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: error || null
        });
      }
    );
  });
}

function defaultIsPortListening(port, host = '127.0.0.1', timeoutMs = 600) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (listening) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

function defaultHttpGetStatus(url, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(0);
    });
    req.on('error', () => resolve(0));
  });
}

function parseScQueryOutput(output) {
  const text = String(output || '');
  if (/1060/.test(text) || /specified service does not exist/i.test(text)) {
    return { installed: false, state: 'NOT_INSTALLED', pid: null };
  }

  let state = 'UNKNOWN';
  const stateMatch = text.match(/STATE\s*:\s*\d+\s+([A-Z_]+)/i);
  if (stateMatch) {
    state = stateMatch[1].toUpperCase();
  }

  let pid = null;
  const pidMatch = text.match(/PID\s*:\s*(\d+)/i);
  if (pidMatch) {
    const parsed = Number(pidMatch[1]);
    if (Number.isInteger(parsed) && parsed > 0) {
      pid = parsed;
    }
  }

  return { installed: true, state, pid };
}

function createBackendLifecycle(options = {}) {
  const isPackaged = Boolean(options.isPackaged);
  const manageServicesInDev = Boolean(options.manageServicesInDev);
  const platform = options.platform || process.platform;
  const appBaseDir = options.appBaseDir || '';
  const log = typeof options.log === 'function' ? options.log : () => {};
  const execFileAsync = options.execFileAsync || defaultExecFile;
  const spawnFn = options.spawnFn || spawn;
  const isPortListening = options.isPortListening || defaultIsPortListening;
  const httpGetStatus = options.httpGetStatus || defaultHttpGetStatus;
  const fileExists = options.fileExists || ((p) => fs.existsSync(p));
  const gracefulTimeoutMs = options.gracefulTimeoutMs || GRACEFUL_SHUTDOWN_TIMEOUT_MS;
  const frontendTimeoutMs = options.frontendTimeoutMs || FRONTEND_SHUTDOWN_TIMEOUT_MS;
  const forceKillTimeoutMs = options.forceKillTimeoutMs || FORCE_KILL_TIMEOUT_MS;
  const backendStartTimeoutMs = options.backendStartTimeoutMs || SERVICE_START_TIMEOUT_MS;
  const frontendStartTimeoutMs = options.frontendStartTimeoutMs || FRONTEND_START_TIMEOUT_MS;

  let backendChild = null;
  let frontendChild = null;
  let managedBackendService = false;
  let managedFrontendService = false;
  let shutdownPromise = null;
  let shutdownComplete = false;

  function shouldManageServices() {
    return platform === 'win32' && (isPackaged || manageServicesInDev);
  }

  async function queryService(serviceName) {
    if (platform !== 'win32') {
      return { installed: false, state: 'NOT_INSTALLED', pid: null };
    }
    const res = await execFileAsync('sc.exe', ['queryex', serviceName]);
    const combined = `${res.stdout}\n${res.stderr}`;
    const parsed = parseScQueryOutput(combined);
    if (res.code !== 0 && !parsed.installed) {
      return { installed: false, state: 'NOT_INSTALLED', pid: null };
    }
    if (res.code !== 0 && parsed.state === 'UNKNOWN') {
      return { installed: false, state: 'NOT_INSTALLED', pid: null };
    }
    return parsed;
  }

  async function waitForHttpReady(url, timeoutMs, abortCheck) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (abortCheck) {
        const abortReason = await abortCheck();
        if (abortReason) {
          throw new Error(abortReason);
        }
      }
      const status = await httpGetStatus(url, 2000);
      if (status >= 200 && status < 400) {
        return true;
      }
      await sleep(500);
    }
    throw new Error(`Timed out waiting for ${url} after ${Math.round(timeoutMs / 1000)}s.`);
  }

  async function waitForPortRelease(port, host, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const listening = await isPortListening(port, host, 400);
      if (!listening) {
        return true;
      }
      await sleep(250);
    }
    return !(await isPortListening(port, host, 400));
  }

  async function ensureServiceRunning(serviceName, healthUrl, timeoutMs, port = null, host = '127.0.0.1') {
    const info = await queryService(serviceName);
    if (!info.installed) {
      return false;
    }

    if (info.state !== 'RUNNING') {
      if (info.state === 'STOP_PENDING') {
        const stopDeadline = Date.now() + 20000;
        while (Date.now() < stopDeadline) {
          const current = await queryService(serviceName);
          if (current.state === 'STOPPED') break;
          await sleep(POLL_INTERVAL_MS);
        }
      }

      const afterWait = await queryService(serviceName);
      if (afterWait.state !== 'RUNNING' && afterWait.state !== 'START_PENDING') {
        if (port && (await isPortListening(port, host, 500))) {
          throw new Error(
            `Cannot start Windows service ${serviceName}: TCP port ${port} on ${host} is already in use by another process.`
          );
        }

        log('INFO', 'lifecycle', `Starting Windows service ${serviceName}...`);
        const startRes = await execFileAsync('sc.exe', ['start', serviceName]);
        if (startRes.code !== 0) {
          const latest = await queryService(serviceName);
          if (latest.state !== 'RUNNING' && latest.state !== 'START_PENDING') {
            throw new Error(
              `Failed to start Windows service ${serviceName}: ${(startRes.stderr || startRes.stdout).trim()}`
            );
          }
        }
      } else if (afterWait.state === 'START_PENDING') {
        log('INFO', 'lifecycle', `Windows service ${serviceName} is already starting (START_PENDING); waiting for readiness.`);
      }
    }

    await waitForHttpReady(healthUrl, timeoutMs, async () => {
      const current = await queryService(serviceName);
      if (current.state === 'STOPPED') {
        return `Windows service ${serviceName} stopped unexpectedly during startup.`;
      }
      return null;
    });

    log('INFO', 'lifecycle', `Windows service ${serviceName} is running and healthy.`);
    return true;
  }

  async function spawnFallbackBackendIfAvailable() {
    if (!isPackaged || !appBaseDir) {
      return false;
    }

    const jarPath = path.join(appBaseDir, 'backend', 'autoparts-erp.jar');
    const javaExe = path.join(appBaseDir, 'runtime', 'bin', 'java.exe');
    if (!fileExists(jarPath) || !fileExists(javaExe)) {
      return false;
    }

    const alreadyListening = await isPortListening(BACKEND_PORT, BACKEND_HOST);
    if (alreadyListening) {
      log(
        'WARN',
        'lifecycle',
        `Port ${BACKEND_PORT} is already in use by an external process; skipping child backend launch and will not terminate external process on exit.`
      );
      return false;
    }

    const configFile = 'C:/ProgramData/Autoparts ERP/config/autoparts-erp.properties';
    const args = ['-jar', jarPath, '--spring.profiles.active=prod'];
    if (fileExists(configFile)) {
      args.push(`--spring.config.additional-location=file:${configFile}`);
    }

    log('INFO', 'lifecycle', `Spawning bundled backend child process from ${jarPath}...`);
    const child = spawnFn(javaExe, args, {
      cwd: appBaseDir,
      windowsHide: true,
      detached: false,
      stdio: 'ignore'
    });
    backendChild = child;

    let earlyExitCode = null;
    let exited = false;
    child.once('exit', (code) => {
      exited = true;
      earlyExitCode = code;
      if (backendChild === child) {
        backendChild = null;
      }
      log('INFO', 'lifecycle', `Managed backend child process exited (code=${code}).`);
    });
    child.once('error', (err) => {
      exited = true;
      if (backendChild === child) {
        backendChild = null;
      }
      log('ERROR', 'lifecycle', `Managed backend child process error: ${err.message}`);
    });

    await waitForHttpReady(BACKEND_HEALTH_URL, SERVICE_START_TIMEOUT_MS, async () => {
      if (exited) {
        return `Backend child process exited prematurely with code ${earlyExitCode}.`;
      }
      return null;
    });

    return true;
  }

  async function ensureStarted() {
    shutdownComplete = false;

    if (shouldManageServices()) {
      const backendSvc = await queryService(BACKEND_SERVICE_NAME);
      if (backendSvc.installed) {
        managedBackendService = true;
        await ensureServiceRunning(BACKEND_SERVICE_NAME, BACKEND_HEALTH_URL, backendStartTimeoutMs, BACKEND_PORT, BACKEND_HOST);
      } else {
        await spawnFallbackBackendIfAvailable();
      }

      const frontendSvc = await queryService(FRONTEND_SERVICE_NAME);
      if (frontendSvc.installed) {
        managedFrontendService = true;
        await ensureServiceRunning(FRONTEND_SERVICE_NAME, FRONTEND_HEALTH_URL, frontendStartTimeoutMs, FRONTEND_PORT, FRONTEND_HOST);
      }
      return;
    }

    if (isPackaged) {
      await spawnFallbackBackendIfAvailable();
    }
  }

  async function stopWindowsService(serviceName, port, host, timeoutMs) {
    const initial = await queryService(serviceName);
    if (!initial.installed) {
      return { stopped: true, reason: 'not-installed' };
    }
    if (initial.state === 'STOPPED') {
      log('INFO', 'lifecycle', `Windows service ${serviceName} is already stopped.`);
      return { stopped: true, reason: 'already-stopped' };
    }

    const verifiedPid = initial.pid;
    log('INFO', 'lifecycle', `Stopping Windows service ${serviceName} (pid=${verifiedPid || 'unknown'})...`);

    if (initial.state !== 'STOP_PENDING') {
      const stopRes = await execFileAsync('sc.exe', ['stop', serviceName]);
      if (stopRes.code !== 0) {
        const afterStop = await queryService(serviceName);
        if (afterStop.state !== 'STOPPED' && afterStop.state !== 'STOP_PENDING') {
          log(
            'ERROR',
            'lifecycle',
            `sc.exe stop ${serviceName} failed (code=${stopRes.code}): ${(stopRes.stderr || stopRes.stdout).trim()}`
          );
        }
      }
    }

    const deadline = Date.now() + timeoutMs;
    let current = await queryService(serviceName);
    while (current.installed && current.state !== 'STOPPED' && Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);
      current = await queryService(serviceName);
    }

    if (!current.installed || current.state === 'STOPPED') {
      const portReleased = port ? await waitForPortRelease(port, host, 5000) : true;
      log('INFO', 'lifecycle', `Windows service ${serviceName} stopped gracefully (portReleased=${portReleased}).`);
      return { stopped: true, graceful: true, portReleased };
    }

    // Graceful service stop timed out: only terminate the verified service PID tree, never arbitrary port owners.
    const pidToKill = current.pid || verifiedPid;
    if (pidToKill && Number.isInteger(pidToKill) && pidToKill > 0) {
      log(
        'WARN',
        'lifecycle',
        `Windows service ${serviceName} did not stop within ${timeoutMs}ms; force-terminating verified service PID ${pidToKill}.`
      );
      await execFileAsync('taskkill', ['/PID', String(pidToKill), '/T', '/F']);
      const killDeadline = Date.now() + forceKillTimeoutMs;
      while (Date.now() < killDeadline) {
        const afterKill = await queryService(serviceName);
        if (!afterKill.installed || afterKill.state === 'STOPPED') {
          break;
        }
        await sleep(250);
      }
    } else {
      log('ERROR', 'lifecycle', `Windows service ${serviceName} stop timed out and no verified PID was available.`);
    }

    const portReleased = port ? await waitForPortRelease(port, host, 3000) : true;
    return { stopped: !port || portReleased, graceful: false, portReleased };
  }

  async function stopChildProcess(child, name, port, host, timeoutMs) {
    if (!child || child.exitCode !== null || child.killed) {
      return { stopped: true, reason: 'not-running' };
    }

    const pid = child.pid;
    log('INFO', 'lifecycle', `Stopping managed ${name} child process (pid=${pid})...`);

    const exitedPromise = new Promise((resolve) => {
      if (child.exitCode !== null) {
        resolve(true);
        return;
      }
      child.once('exit', () => resolve(true));
    });

    try {
      child.kill('SIGINT');
    } catch {
      // Ignore if already exited.
    }

    const gracefulDone = await Promise.race([
      exitedPromise,
      sleep(timeoutMs).then(() => false)
    ]);

    if (!gracefulDone && child.exitCode === null && pid) {
      log('WARN', 'lifecycle', `Managed ${name} (pid=${pid}) did not exit gracefully; force-terminating.`);
      if (platform === 'win32') {
        await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F']);
      } else {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore if already exited.
        }
      }
      await Promise.race([exitedPromise, sleep(forceKillTimeoutMs)]);
    }

    const portReleased = port ? await waitForPortRelease(port, host, 3000) : true;
    return { stopped: child.exitCode !== null, graceful: Boolean(gracefulDone), portReleased };
  }

  async function shutdown(reason = 'normal-exit') {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      log('INFO', 'lifecycle', `Beginning managed shutdown (reason=${reason})...`);
      try {
        // 1. Stop Angular frontend server first if managed by Electron.
        if (frontendChild) {
          await stopChildProcess(frontendChild, 'frontend', FRONTEND_PORT, FRONTEND_HOST, frontendTimeoutMs);
          frontendChild = null;
        }
        if (shouldManageServices()) {
          const feSvc = await queryService(FRONTEND_SERVICE_NAME);
          if (feSvc.installed && (managedFrontendService || feSvc.state !== 'STOPPED')) {
            await stopWindowsService(FRONTEND_SERVICE_NAME, FRONTEND_PORT, FRONTEND_HOST, frontendTimeoutMs);
          }
        }

        // 2. Gracefully shut down Spring Boot backend, wait, and force-kill only on timeout.
        if (backendChild) {
          await stopChildProcess(backendChild, 'backend', BACKEND_PORT, BACKEND_HOST, gracefulTimeoutMs);
          backendChild = null;
        }
        if (shouldManageServices()) {
          const beSvc = await queryService(BACKEND_SERVICE_NAME);
          if (beSvc.installed && (managedBackendService || beSvc.state !== 'STOPPED')) {
            await stopWindowsService(BACKEND_SERVICE_NAME, BACKEND_PORT, BACKEND_HOST, gracefulTimeoutMs);
          }
        }

        // 3. Final check that port 8080 is released when we managed the backend.
        if (shouldManageServices() || managedBackendService) {
          const stillListening = await isPortListening(BACKEND_PORT, BACKEND_HOST, 400);
          if (stillListening) {
            log('WARN', 'lifecycle', `Port ${BACKEND_PORT} is still listening after shutdown attempt.`);
          } else {
            log('INFO', 'lifecycle', `Port ${BACKEND_PORT} is released.`);
          }
        }
      } catch (err) {
        log('ERROR', 'lifecycle', `Error during managed shutdown: ${err && err.message ? err.message : err}`);
      } finally {
        shutdownComplete = true;
      }
    })();

    return shutdownPromise;
  }

  function isShutdownComplete() {
    return shutdownComplete;
  }

  function registerManagedChild(type, child) {
    if (type === 'backend') {
      backendChild = child;
    } else if (type === 'frontend') {
      frontendChild = child;
    }
  }

  return {
    ensureStarted,
    shutdown,
    isShutdownComplete,
    queryService,
    registerManagedChild,
    stopWindowsService,
    stopChildProcess
  };
}

module.exports = {
  BACKEND_SERVICE_NAME,
  FRONTEND_SERVICE_NAME,
  BACKEND_PORT,
  FRONTEND_PORT,
  parseScQueryOutput,
  createBackendLifecycle
};
