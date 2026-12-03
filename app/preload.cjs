const { contextBridge, ipcRenderer } = require('electron');
const names = ['list','service','firstPage','saveLibrary','importLibrary','saveService','deleteService','moveServiceToFolder','saveDraft','discardDraft','loadDraft','listFolders','createFolder','renameFolder','deleteFolder','putAsset','asset','saveArrangement','saveVersion','updateSong','updateArrangement','holdAsset','cancelImport','purgeTrash','emptyTrash','duplicateArrangement','restoreVersion','version','pickFiles','exportPdf','backup','restore','location','openExternal','setTheme'];
const updates = ['updateState','checkUpdate','downloadUpdate','installUpdate'];
// Electron이 붙이는 "Error invoking remote method '…': Error: " 접두어를 한 곳에서 제거한다.
const invoke = (name,...args) => ipcRenderer.invoke('folio:'+name,...args).catch(error => {
  error.message = String(error.message).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/,'');
  throw error;
});
contextBridge.exposeInMainWorld('folio', {
  ...Object.fromEntries(names.map(name => [name,(...args) => invoke(name,...args)])),
  ...Object.fromEntries(updates.map(name => [name,() => invoke(name)])),
  onUpdateChanged(callback) {
    const listener = (_event,state) => callback(state);
    ipcRenderer.on('folio:updateChanged',listener);
    return () => ipcRenderer.removeListener('folio:updateChanged',listener);
  }
});
