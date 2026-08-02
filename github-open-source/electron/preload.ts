import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('bridgeInfo', {
  name: 'Tavo ComfyUI Bridge',
  version: '0.1.0'
});

contextBridge.exposeInMainWorld('bridgeAPI', {
  openFolderDialog: () => ipcRenderer.invoke('open-folder-dialog'),
  getDataDir: () => ipcRenderer.invoke('get-data-dir'),
  openDataDir: () => ipcRenderer.invoke('open-data-dir')
});
