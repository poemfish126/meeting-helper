const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('region', {
    onShow: callback => ipcRenderer.on('studio-region:show', (_, picture) => callback(picture)),
    select: rect => ipcRenderer.send('studio-region:select', rect),
});
