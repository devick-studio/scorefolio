import {app,BrowserWindow,Menu,dialog,ipcMain,protocol,net} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Store} from '../domain/store.mjs';
import {exportPdf} from './pdf.mjs';
import {createUpdates} from './updates.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const origin='scorefolio://local';
protocol.registerSchemesAsPrivileged([{scheme:'scorefolio',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
if (process.env.SCOREFOLIO_DATA_DIR) app.setPath('userData',path.resolve(process.env.SCOREFOLIO_DATA_DIR));
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start).catch(err=>{dialog.showErrorBox('ScoreFolio 시작 오류',err.message);app.quit();});
let store, windowRef, dbPath;
function protect(name,fn) {
  ipcMain.handle('folio:'+name,(event,...args)=>{
    if(event.senderFrame!==windowRef?.webContents.mainFrame || event.senderFrame.url!==origin+'/ui/index.html') throw new Error('요청한 창을 확인할 수 없습니다.');
    return fn(...args);
  });
}
const types=[{name:'악보',extensions:['pdf','png','jpg','jpeg']}];
function pick(kind,options) {
  return kind==='open' ? dialog.showOpenDialog(windowRef,options) : dialog.showSaveDialog(windowRef,options);
}
async function start() {
  const home=app.getPath('userData');
  fs.mkdirSync(home,{recursive:true});
  const pointer=path.join(home,'library-location.json');
  dbPath=fs.existsSync(pointer) ? JSON.parse(fs.readFileSync(pointer,'utf8')).path : path.join(home,'library.sqlite');
  if(fs.existsSync(pointer) && !fs.existsSync(dbPath)) throw new Error('지정한 라이브러리를 찾을 수 없습니다. 데이터 드라이브를 연결한 뒤 다시 실행하세요.');
  store=new Store(dbPath);
  store.recoverImports();
  const updater=app.isPackaged && process.platform==='win32' ? (await import('electron-updater')).default.autoUpdater : null;
  const updates=createUpdates({currentVersion:app.getVersion(),updater,home,publish:snapshot=>{
    if(windowRef && !windowRef.isDestroyed()) windowRef.webContents.send('folio:updateChanged',snapshot);
  }});
  for(const [name,handler] of Object.entries(updates)) protect(name,handler);
  protocol.handle('scorefolio',req=>{
    const url=new URL(req.url);
    const rel=decodeURIComponent(url.pathname).slice(1);
    if(url.host!=='local' || rel.includes('..') || rel.includes('\\') || !/^(ui\/|assets\/|domain\/(chords|document|geometry|editor|page-sequence|asset-mime|library-metadata)\.mjs$|node_modules\/pdfjs-dist\/)/.test(rel)) return new Response(null,{status:403});
    return net.fetch(pathToFileURL(path.join(root,rel)).href);
  });
  for(const name of ['list','service','firstPage','saveLibrary','importLibrary','saveService','deleteService','moveServiceToFolder','saveDraft','discardDraft','loadDraft','listFolders','createFolder','renameFolder','deleteFolder','asset','saveArrangement','saveVersion','updateSong','updateArrangement','holdAsset','cancelImport','purgeTrash','emptyTrash','duplicateArrangement','restoreVersion']) protect(name,(...args)=>store[name](...args));
  protect('putAsset',(bytes,mime,versionId,options)=>store.putAsset(bytes,mime,versionId,options));
  protect('pickFiles',async()=>{
    const result=await pick('open',{filters:types,properties:['openFile','multiSelections']});
    return Promise.all(result.filePaths.map(async p=>({name:path.basename(p),bytes:await fs.promises.readFile(p)})));
  });
  function ensureDifferent(target) {
    if([dbPath,dbPath+'-wal',dbPath+'-shm',pointer].some(f=>path.resolve(f).toLowerCase()===path.resolve(target).toLowerCase())) throw new Error('현재 라이브러리와 다른 파일을 선택하세요.');
  }
  protect('exportPdf',async(pages,name,marginMm)=>{
    if(!pages.length) throw new Error('내보낼 페이지를 추가하세요.');
    const result=await pick('save',{defaultPath:name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.pdf',filters:[{name:'PDF',extensions:['pdf']}]});
    if(result.canceled) return false;
    ensureDifferent(result.filePath);
    const bytes=await exportPdf(pages,id=>store.asset(id),marginMm);
    const temp=result.filePath+'.'+randomUUID()+'.tmp';
    try {await fs.promises.writeFile(temp,bytes,{flag:'wx'});await fs.promises.rename(temp,result.filePath);}
    finally {await fs.promises.rm(temp,{force:true});}
    return true;
  });
  protect('backup',async()=>{
    const result=await pick('save',{defaultPath:'ScoreFolio-'+new Date().toISOString().slice(0,10)+'.sqlite',filters:[{name:'ScoreFolio 백업',extensions:['sqlite']}]});
    if(result.canceled)return false;
    ensureDifferent(result.filePath);
    store.backup(result.filePath);
    return true;
  });
  protect('restore',async()=>{
    const input=await pick('open',{title:'검증할 ScoreFolio 백업',filters:[{name:'백업',extensions:['sqlite','db']}],properties:['openFile']});
    if(input.canceled)return false;
    const dest=await pick('open',{title:'복원할 라이브러리 저장 폴더',properties:['openDirectory','createDirectory']});
    if(dest.canceled)return false;
    const next=path.join(dest.filePaths[0],'ScoreFolio-'+randomUUID()+'.sqlite');
    Store.restoreTo(input.filePaths[0],next);
    const replacement=new Store(next);
    try {replacement.recoverImports();fs.writeFileSync(pointer+'.tmp',JSON.stringify({path:next}),{flush:true});fs.renameSync(pointer+'.tmp',pointer);}
    catch(e){replacement.close();throw e;}
    const old=store;store=replacement;dbPath=next;old.close();return true;
  });
  protect('location',()=>dbPath);
  Menu.setApplicationMenu(null);
  windowRef=new BrowserWindow({icon:path.join(root,'assets/scorefolio.ico'),width:1360,height:900,minWidth:920,minHeight:640,backgroundColor:'#f7f8fa',title:'ScoreFolio',autoHideMenuBar:true,webPreferences:{preload:path.join(root,'app/preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false}});
  windowRef.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  windowRef.webContents.on('will-navigate',(e,u)=>{if(u!==origin+'/ui/index.html')e.preventDefault();});
  await windowRef.loadURL(origin+'/ui/index.html');
  if(updater) {
    void updates.checkUpdate();
    setInterval(updates.checkUpdate,6*60*60*1000).unref();
  }
}
app.on('window-all-closed',()=>app.quit());
app.on('will-quit',()=>store?.close());
