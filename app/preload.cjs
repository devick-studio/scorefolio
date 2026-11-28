const { contextBridge, ipcRenderer } = require('electron');
const names = ['list','service','saveService','deleteService','saveDraft','loadDraft','listFolders','createFolder','deleteFolder','putAsset','asset','saveArrangement','saveVersion','updateSong','updateArrangement','updateSource','cancelImport','purgeTrash','emptyTrash','duplicateArrangement','restoreVersion','pickFiles','exportPdf','backup','restore','location'];
contextBridge.exposeInMainWorld('folio', Object.fromEntries(names.map(name => [name,(...args) => ipcRenderer.invoke('folio:'+name,...args)])));
