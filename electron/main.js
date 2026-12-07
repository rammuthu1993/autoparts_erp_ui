const { app, BrowserWindow, ipcMain, shell } = require('electron');
const net = require('net');
const path = require('path');

const isDev = !app.isPackaged;
const appIcon = path.join(__dirname, 'assets', 'autoparts-erp.ico');
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_RAW_BYTES = 1024 * 1024;
const HOST_PATTERN = /^[a-zA-Z0-9.-]{1,253}$/;

let mainWindow = null;

// Gives Windows a stable application identity for taskbar grouping and icon caching.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.autoparts.erp');
}

function createWindow() {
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

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Do not allow unexpected external navigation inside the ERP window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:4300');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(
      path.join(__dirname, '../dist/autoparts-erp-ui/browser/index.html')
    );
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

function validatePrintRawPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid raw print payload.');
  }
  const host = typeof payload.host === 'string' ? payload.host.trim() : '';
  if (!host || !HOST_PATTERN.test(host) || host === '169.254.169.254') {
    throw new Error('Valid network printer host is required.');
  }
  const port = payload.port === undefined ? 9100 : Number(payload.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Network printer port must be between 1 and 65535.');
  }
  const rawBuffer = typeof payload.dataBase64 === 'string'
    ? Buffer.from(payload.dataBase64, 'base64')
    : Buffer.from(String(payload.data || ''), 'utf8');
  if (!rawBuffer.length || rawBuffer.length > MAX_RAW_BYTES) {
    throw new Error('Raw print payload size is invalid.');
  }
  return { host, port, buffer: rawBuffer };
}

function registerPrintingIpc() {
  ipcMain.handle('printing:get-printers', async () => {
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

  ipcMain.handle('printing:print-html', async (_event, rawPayload) => {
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

  ipcMain.handle('printing:print-raw', async (_event, rawPayload) => {
    const { host, port, buffer } = validatePrintRawPayload(rawPayload);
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
      socket.connect(port, host, () => {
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

app.whenReady().then(() => {
  registerPrintingIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
