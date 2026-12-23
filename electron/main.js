const { app, BrowserWindow, dialog, ipcMain, powerMonitor, shell } = require('electron');
const dns = require('dns').promises;
const fs = require('fs');
const net = require('net');
const path = require('path');
const { fileURLToPath } = require('url');
const { createBackendLifecycle } = require('./backend-lifecycle');

const isDev = !app.isPackaged;
const appIcon = path.join(__dirname, 'assets', 'autoparts-erp.ico');
const DEV_SERVER_URL = 'http://localhost:4300';
const PROD_SERVER_URL = 'http://127.0.0.1:4200';
const PROD_INDEX_PATH = path.join(__dirname, '../dist/autoparts-erp-ui/browser/index.html');
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_RAW_BYTES = 1024 * 1024;
const HOST_PATTERN = /^[a-zA-Z0-9.-]{1,253}$/;
const DEFAULT_PRINTER_PORTS = new Set([9100, 9101, 9102]);

let mainWindow = null;
let quitPromise = null;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.exit(0);
}

const lifecycle = createBackendLifecycle({
  isPackaged: app.isPackaged,
  manageServicesInDev: process.env.AUTOPARTS_MANAGE_SERVICES === 'true',
  appBaseDir: app.isPackaged ? path.dirname(app.getPath('exe')) : path.resolve(__dirname, '..'),
  log: writeDiagnosticLog
});

function runShutdownAndQuit(reason, exitCode = 0) {
  if (quitPromise) {
    return quitPromise;
  }
  quitPromise = (async () => {
    try {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        mainWindow.hide();
      }
      await lifecycle.shutdown(reason);
    } catch (err) {
      writeDiagnosticLog('ERROR', 'lifecycle', `Shutdown error (${reason}): ${err?.message || err}`);
    } finally {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.destroy();
      }
      app.exit(exitCode);
    }
  })();
  return quitPromise;
}

function getLogFilePath() {
  const programDataRoot = process.env.ProgramData || 'C:\\ProgramData';
  const preferredDir = path.join(programDataRoot, 'Autoparts ERP', 'logs');
  try {
    fs.mkdirSync(preferredDir, { recursive: true });
    return path.join(preferredDir, 'electron.log');
  } catch {
    const fallbackDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(fallbackDir, { recursive: true });
    return path.join(fallbackDir, 'electron.log');
  }
}

function writeDiagnosticLog(level, category, message) {
  try {
    const line = `[${new Date().toISOString()}] [${level}] [${category}] ${message}\n`;
    fs.appendFileSync(getLogFilePath(), line, 'utf8');
  } catch {
    // Ignore logging errors so diagnostics never crash the app.
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showStartupErrorPage(title, detail) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    dialog.showErrorBox(title, detail);
    return;
  }
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  body { font-family: "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; margin: 0; display: grid; place-items: center; min-height: 100vh; }
  .card { max-width: 560px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px; box-shadow: 0 12px 32px rgba(15,23,42,.08); }
  h1 { margin: 0 0 12px; font-size: 20px; color: #b91c1c; }
  p { margin: 0 0 12px; line-height: 1.5; color: #334155; }
  code { display: block; padding: 10px 12px; background: #f1f5f9; border-radius: 6px; font-size: 12px; word-break: break-all; }
</style></head>
<body><div class="card">
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(detail)}</p>
  <code>Log file: ${escapeHtml(getLogFilePath())}</code>
</div></body></html>`;
  void mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
}

// Gives Windows a stable application identity for taskbar grouping and icon caching.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.autoparts.erp');
}

function createWindow(options = {}) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    icon: appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('close', (event) => {
    if (!lifecycle.isShutdownComplete()) {
      event.preventDefault();
      void runShutdownAndQuit('window-close');
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    writeDiagnosticLog(
      'ERROR',
      'did-fail-load',
      `code=${errorCode} desc=${errorDescription} url=${validatedURL} mainFrame=${isMainFrame}`
    );
    if (isMainFrame) {
      showStartupErrorPage(
        'Autoparts ERP failed to load',
        `Renderer load failed (${errorCode}: ${errorDescription}).`
      );
    }
  });

  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      const severity = level >= 3 ? 'ERROR' : 'WARN';
      writeDiagnosticLog(severity, 'renderer-console', `${message} (${sourceId}:${line})`);
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeDiagnosticLog('ERROR', 'render-process-gone', `reason=${details.reason} exitCode=${details.exitCode}`);
    dialog.showErrorBox(
      'Autoparts ERP Renderer Error',
      `The application renderer stopped unexpectedly (${details.reason}). Check logs at ${getLogFilePath()}.`
    );
  });

  mainWindow.webContents.session.webRequest.onErrorOccurred(
    { urls: ['http://127.0.0.1:8080/*', 'http://localhost:8080/*'] },
    (details) => {
      writeDiagnosticLog(
        'ERROR',
        'backend-connection',
        `url=${details.url} method=${details.method} error=${details.error}`
      );
    }
  );

  // Block unexpected navigation of the ERP window itself.
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedAppUrl(navigationUrl)) {
      event.preventDefault();
    }
  });

  // Do not allow unexpected external popups inside the ERP window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:') {
        shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed URLs.
    }
    return { action: 'deny' };
  });

  if (options.autoLoad !== false) {
    if (isDev) {
      mainWindow.loadURL(DEV_SERVER_URL);
      mainWindow.webContents.openDevTools();
    } else {
      mainWindow.loadURL(PROD_SERVER_URL);
    }
  }
}

function createWindowWithOptions(options = {}) {
  return createWindow(options);
}

function isAllowedAppUrl(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    if (isDev) {
      return parsed.origin === DEV_SERVER_URL;
    }
    return parsed.origin === PROD_SERVER_URL;
  } catch {
    return false;
  }
}

function assertAuthorizedIpcSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('Application window is unavailable.');
  }
  if (event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('Unauthorized IPC sender.');
  }
  const frameUrl = event.senderFrame?.url || '';
  if (!isAllowedAppUrl(frameUrl)) {
    throw new Error('Unauthorized IPC sender origin.');
  }
}

function validatePrintHtmlPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid print payload.');
  }
  if (typeof payload.html !== 'string' || !payload.html.trim()) {
    throw new Error('Print HTML content is required.');
  }
  if (Buffer.byteLength(payload.html, 'utf8') > MAX_HTML_BYTES) {
    throw new Error('Print HTML content exceeds maximum allowed size.');
  }
  const copies = payload.copies === undefined ? 1 : Number(payload.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 20) {
    throw new Error('Copies must be an integer between 1 and 20.');
  }
  const deviceName = typeof payload.deviceName === 'string' ? payload.deviceName.trim() : '';
  return {
    html: payload.html,
    deviceName: deviceName || undefined,
    silent: Boolean(payload.silent && deviceName),
    copies,
    landscape: Boolean(payload.landscape),
    pageSize: payload.pageSize || 'A4',
    margins: payload.margins || undefined
  };
}

function isPrivateLanIpv4(ip) {
  if (net.isIPv4(ip) === false) {
    return false;
  }
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function getAllowedPrinterPorts() {
  const custom = process.env.AUTOPARTS_PRINTER_ALLOWED_PORTS;
  if (!custom || !custom.trim()) {
    return DEFAULT_PRINTER_PORTS;
  }
  const ports = new Set();
  for (const token of custom.split(',')) {
    const port = Number(token.trim());
    if (Number.isInteger(port) && port >= 1 && port <= 65535) {
      ports.add(port);
    }
  }
  return ports.size ? ports : DEFAULT_PRINTER_PORTS;
}

function getAllowlistedPrinterHosts() {
  const raw = process.env.AUTOPARTS_PRINTER_ALLOWLIST;
  if (!raw || !raw.trim()) {
    return null;
  }
  return new Set(raw.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean));
}

async function resolveSafePrinterHost(host) {
  const allowlist = getAllowlistedPrinterHosts();
  if (allowlist && !allowlist.has(host.toLowerCase())) {
    throw new Error('Printer host is not in the configured printer allowlist.');
  }

  if (net.isIP(host)) {
    if (!isPrivateLanIpv4(host)) {
      throw new Error('Network printer IP must be a private LAN IPv4 address.');
    }
    return host;
  }

  const resolved = await dns.lookup(host, { all: true, verbatim: false });
  if (!resolved || !resolved.length) {
    throw new Error('Could not resolve network printer hostname.');
  }
  const safeEntry = resolved.find((entry) => isPrivateLanIpv4(entry.address));
  if (!safeEntry || resolved.some((entry) => !isPrivateLanIpv4(entry.address))) {
    throw new Error('Network printer hostname must resolve exclusively to a private LAN IPv4 address.');
  }
  return safeEntry.address;
}

async function validatePrintRawPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid raw print payload.');
  }
  const host = typeof payload.host === 'string' ? payload.host.trim() : '';
  if (!host || !HOST_PATTERN.test(host) || host.toLowerCase() === 'localhost') {
    throw new Error('Valid network printer host is required.');
  }
  const port = payload.port === undefined ? 9100 : Number(payload.port);
  const allowedPorts = getAllowedPrinterPorts();
  if (!Number.isInteger(port) || !allowedPorts.has(port)) {
    throw new Error(`Network printer port must be an allowed printer port (${Array.from(allowedPorts).join(', ')}).`);
  }
  const rawBuffer = typeof payload.dataBase64 === 'string'
    ? Buffer.from(payload.dataBase64, 'base64')
    : Buffer.from(String(payload.data || ''), 'utf8');
  if (!rawBuffer.length || rawBuffer.length > MAX_RAW_BYTES) {
    throw new Error('Raw print payload size is invalid.');
  }
  const resolvedIp = await resolveSafePrinterHost(host);
  return { host, resolvedIp, port, buffer: rawBuffer };
}

function registerPrintingIpc() {
  ipcMain.handle('printing:get-printers', async (event) => {
    assertAuthorizedIpcSender(event);
    if (!mainWindow || mainWindow.isDestroyed()) {
      return [];
    }
    const printers = await mainWindow.webContents.getPrintersAsync();
    return printers.map((printer) => ({
      name: printer.name,
      displayName: printer.displayName || printer.name,
      description: printer.description || '',
      status: printer.status,
      isDefault: Boolean(printer.isDefault),
      options: printer.options || {}
    }));
  });

  ipcMain.handle('printing:print-html', async (event, rawPayload) => {
    assertAuthorizedIpcSender(event);
    const options = validatePrintHtmlPayload(rawPayload);
    const printWindow = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    try {
      await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(options.html)}`);
      return await new Promise((resolve) => {
        const printConfig = {
          silent: options.silent,
          printBackground: true,
          copies: options.copies,
          landscape: options.landscape,
          pageSize: options.pageSize
        };
        if (options.deviceName) {
          printConfig.deviceName = options.deviceName;
        }
        if (options.margins) {
          printConfig.margins = options.margins;
        }
        printWindow.webContents.print(printConfig, (success, failureReason) => {
          resolve({
            success: Boolean(success),
            failureReason: success ? null : (failureReason || 'Print cancelled or failed.')
          });
        });
      });
    } finally {
      if (!printWindow.isDestroyed()) {
        printWindow.close();
      }
    }
  });

  ipcMain.handle('printing:print-raw', async (event, rawPayload) => {
    assertAuthorizedIpcSender(event);
    const { host, resolvedIp, port, buffer } = await validatePrintRawPayload(rawPayload);
    return await new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;
      const finish = (success, failureReason = null) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({ success, failureReason });
      };
      socket.setTimeout(5000);
      socket.once('timeout', () => finish(false, `Connection to ${host}:${port} timed out.`));
      socket.once('error', (err) => finish(false, err?.message || `Failed to connect to ${host}:${port}.`));
      socket.connect(port, resolvedIp, () => {
        socket.write(buffer, (writeErr) => {
          if (writeErr) {
            finish(false, writeErr.message || 'Failed to write raw print payload.');
          } else {
            socket.end(() => finish(true, null));
          }
        });
      });
    });
  });
}

app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    mainWindow.focus();
  }
});

function registerShareIpc() {
  ipcMain.handle('share:file', async (_event, payload = {}) => {
    try {
      const rawName = typeof payload.filename === 'string' ? path.basename(payload.filename.trim()) : '';
      const safeName = (rawName || 'purchase-order.pdf').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
      const rawBytes = payload.bytes;
      if (!rawBytes || (Array.isArray(rawBytes) && rawBytes.length === 0)) {
        return { ok: false, error: 'No file data provided.' };
      }
      const buffer = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
      if (buffer.length > 20 * 1024 * 1024) {
        return { ok: false, error: 'File exceeds maximum 20 MB share limit.' };
      }
      let targetDir;
      try {
        targetDir = app.getPath('downloads');
      } catch {
        targetDir = app.getPath('temp');
      }
      fs.mkdirSync(targetDir, { recursive: true });
      const targetPath = path.join(targetDir, safeName);
      fs.writeFileSync(targetPath, buffer);
      shell.showItemInFolder(targetPath);
      return { ok: true, path: targetPath };
    } catch (err) {
      writeDiagnosticLog('ERROR', 'share', `Failed to save/reveal shared file: ${err?.message || err}`);
      return { ok: false, error: err?.message || 'Could not open file for sharing.' };
    }
  });

  ipcMain.handle('pdf:view', async (_event, payload = {}) => {
    try {
      const rawName = typeof payload.filename === 'string' ? path.basename(payload.filename.trim()) : '';
      const safeName = (rawName || `purchase-order-${Date.now()}.pdf`).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
      const rawBytes = payload.bytes;
      if (!rawBytes || (Array.isArray(rawBytes) && rawBytes.length === 0)) {
        return { ok: false, error: 'No PDF data provided.' };
      }
      const buffer = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
      if (buffer.length > 20 * 1024 * 1024) {
        return { ok: false, error: 'PDF exceeds maximum 20 MB limit.' };
      }
      const previewDir = path.join(app.getPath('temp'), 'autoparts-erp-pdfs');
      fs.mkdirSync(previewDir, { recursive: true });
      const targetPath = path.join(previewDir, safeName);
      fs.writeFileSync(targetPath, buffer);
      const openErr = await shell.openPath(targetPath);
      if (openErr) {
        writeDiagnosticLog('ERROR', 'pdf', `Failed to open PDF (${targetPath}): ${openErr}`);
        return { ok: false, error: openErr };
      }
      return { ok: true, path: targetPath };
    } catch (err) {
      writeDiagnosticLog('ERROR', 'pdf', `Failed to preview PDF: ${err?.message || err}`);
      return { ok: false, error: err?.message || 'Could not open PDF preview.' };
    }
  });
}

app.on('before-quit', (event) => {
  if (!lifecycle.isShutdownComplete()) {
    event.preventDefault();
    void runShutdownAndQuit('before-quit');
  }
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    void runShutdownAndQuit(`signal-${signal}`);
  });
}

process.on('uncaughtException', (err) => {
  writeDiagnosticLog('ERROR', 'uncaughtException', err?.stack || err?.message || String(err));
  void runShutdownAndQuit('uncaughtException', 1);
});

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) {
    return;
  }

  registerPrintingIpc();
  registerShareIpc();
  createWindowWithOptions({ autoLoad: false });

  powerMonitor.on('shutdown', (event) => {
    if (!lifecycle.isShutdownComplete()) {
      event.preventDefault();
      void runShutdownAndQuit('windows-shutdown');
    }
  });

  try {
    await lifecycle.ensureStarted();
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (isDev) {
        mainWindow.loadURL(DEV_SERVER_URL);
        mainWindow.webContents.openDevTools();
      } else {
        mainWindow.loadURL(PROD_SERVER_URL);
      }
    }
  } catch (err) {
    const detail = err?.message || String(err);
    writeDiagnosticLog('ERROR', 'startup', `Backend/frontend startup failed: ${detail}`);
    await lifecycle.shutdown('startup-failure');
    showStartupErrorPage(
      'Autoparts ERP failed to start',
      `${detail}`
    );
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    if (lifecycle.isShutdownComplete()) {
      app.quit();
    } else {
      void runShutdownAndQuit('window-all-closed');
    }
  }
});
