const { contextBridge, ipcRenderer } = require('electron');
const names = ['list','service','firstPage','saveLibrary','importLibrary','saveService','deleteService','moveServiceToFolder','saveDraft','discardDraft','loadDraft','listFolders','createFolder','renameFolder','deleteFolder','putAsset','asset','saveArrangement','saveVersion','updateSong','updateArrangement','holdAsset','cancelImport','purgeTrash','emptyTrash','duplicateArrangement','restoreVersion','version','pickFiles','exportPdf','backup','restore','location'];
const updates = ['updateState','checkUpdate','downloadUpdate','installUpdate'];
contextBridge.exposeInMainWorld('folio', {
  ...Object.fromEntries(names.map(name => [name,(...args) => ipcRenderer.invoke('folio:'+name,...args)])),
  ...Object.fromEntries(updates.map(name => [name,() => ipcRenderer.invoke('folio:'+name)])),
  onUpdateChanged(callback) {
    const listener = (_event,state) => callback(state);
    ipcRenderer.on('folio:updateChanged',listener);
    return () => ipcRenderer.removeListener('folio:updateChanged',listener);
  }
});
