const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopInfo', {
  isElectron: true,
  platform: process.platform,
  apiBaseUrl: process.env.AUTOPARTS_API_URL || 'http://localhost:8080'
});

contextBridge.exposeInMainWorld('desktopPrint', {
  getPrinters: () => ipcRenderer.invoke('printing:get-printers'),
  printHtml: (payload) => ipcRenderer.invoke('printing:print-html', payload),
  printRaw: (payload) => ipcRenderer.invoke('printing:print-raw', payload)
});
