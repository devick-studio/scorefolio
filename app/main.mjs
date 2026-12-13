import {app,BrowserWindow,Menu,dialog,ipcMain,protocol,net,session,shell,nativeTheme} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Store} from '../domain/store.mjs';
import {exclusive,exportPdfFile,backupFile,restoreFile,hasWorkers,terminateWorkers} from './worker.mjs';
import {createUpdates} from './updates.mjs';
import {themeModes,readTheme,safeFileName,localDate,writeLibraryPointer,createPreferenceWriter,isWebUrl,defaultLibraryPath,userDataOverride} from './main-helpers.mjs';
import {openLibrary} from './library-open.mjs';
import {acquireLibraryLock} from './library-lock.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const origin='scorefolio://local';
protocol.registerSchemesAsPrivileged([{scheme:'scorefolio',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
// 단일 인스턴스 잠금 이름이 userData에서 정해지므로 requestSingleInstanceLock()보다 먼저 정해야 한다.
// MSIX는 실제 AppData에 이미 있는 폴더를 가상화하지 않으므로 Store판은 GitHub판과 다른 폴더를 쓴다.
const userDataPath=userDataOverride({dataDir:process.env.SCOREFOLIO_DATA_DIR,windowsStore:process.windowsStore===true,appData:app.getPath('appData')});
if (userDataPath) app.setPath('userData',userDataPath);
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start).catch(err=>{dialog.showErrorBox('ScoreFolio 시작 오류',err.message);app.quit();});
app.on('second-instance',()=>{
  if(!windowRef || windowRef.isDestroyed()) return;
  if(windowRef.isMinimized()) windowRef.restore();
  windowRef.focus();
});
// libraryLock은 열린 라이브러리의 잠금이다. 연결이 가비지 컬렉션으로 닫히면 잠금이 풀리므로 모듈 범위에서 붙든다.
let store, windowRef, dbPath, libraryLock;
// 자동화 스크립트의 app.close()가 저장 확인에 막히지 않도록 시작할 때 한 번만 읽는다.
const quitWithoutPrompt=process.env.SCOREFOLIO_TEST_ALLOW_QUIT==='1';
let quitAllowed=false,closeRequested=false,closeAckTimer,sessionEnding=false;
function resetCloseRequest() {
  clearTimeout(closeAckTimer);
  closeRequested=false;
}
const maxImportBytes=300*1024*1024;
const isAppOrigin=value=>{try {const u=new URL(value);return u.protocol==='scorefolio:' && u.host==='local';} catch {return false;}};
const allowedPermissions=['clipboard-read','clipboard-sanitized-write'];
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
  const preferences=path.join(home,'preferences.json');
  nativeTheme.themeSource=readTheme(preferences);
  // home은 userData 폴더다. 사용자 폴더(app.getPath('home'))와 헷갈리지 않도록 새 코드에서는 userData로 부른다.
  const userData=home;
  const defaultLibrary=defaultLibraryPath({dataDir:process.env.SCOREFOLIO_DATA_DIR,userData,getHome:()=>app.getPath('home')});
  const opened=await openLibrary({pointer,defaultLibrary,
    ask:async detail=>(await dialog.showMessageBox({type:'warning',title:'ScoreFolio',message:'라이브러리를 열 수 없습니다.',detail,buttons:['다시 시도','기본 라이브러리로 열기','종료'],defaultId:0,cancelId:2,noLink:true})).response,
    confirmRetry:async({message,detail})=>(await dialog.showMessageBox({type:'warning',title:'ScoreFolio',message,detail,buttons:['다시 시도','종료'],defaultId:0,cancelId:1,noLink:true})).response===0});
  if(!opened) {app.quit();return;}
  ({store,dbPath,lock:libraryLock}=opened);
  session.defaultSession.setPermissionRequestHandler((_contents,permission,callback,details)=>callback(allowedPermissions.includes(permission) && isAppOrigin(details.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((_contents,permission,origin)=>allowedPermissions.includes(permission) && isAppOrigin(origin));
  store.recoverImports();
  const isStore=process.windowsStore===true;
  const updater=app.isPackaged && process.platform==='win32' && !isStore ? (await import('electron-updater')).default.autoUpdater : null;
  const updates=createUpdates({currentVersion:app.getVersion(),updater,home,publish:snapshot=>{
    if(windowRef && !windowRef.isDestroyed()) windowRef.webContents.send('folio:updateChanged',snapshot);
  },allowQuit:allowed=>{quitAllowed=allowed;},windowsStore:isStore});
  for(const [name,handler] of Object.entries(updates)) protect(name,handler);
  protocol.handle('scorefolio',req=>{
    const url=new URL(req.url);
    const rel=decodeURIComponent(url.pathname).slice(1);
    if(url.host!=='local' || rel.includes('..') || rel.includes('\\') || !/^(ui\/|assets\/|domain\/(chords|document|store-document|geometry|editor|format|magnet|page-sequence|asset-mime|library-metadata|rich-text)\.mjs$|node_modules\/pdfjs-dist\/)/.test(rel)) return new Response(null,{status:403});
    return net.fetch(pathToFileURL(path.join(root,rel)).href);
  });
  for(const name of ['list','service','firstPage','saveLibrary','importLibrary','saveService','deleteService','moveServiceToFolder','renameService','saveDraft','discardDraft','loadDraft','formats','saveFormats','listFolders','createFolder','renameFolder','deleteFolder','asset','saveArrangement','saveVersion','updateSong','updateArrangement','holdAsset','cancelImport','purgeTrash','emptyTrash','duplicateArrangement','restoreVersion','version']) protect(name,(...args)=>store[name](...args));
  protect('putAsset',(bytes,mime,versionId)=>store.putAsset(bytes,mime,versionId));
  protect('pickFiles',async()=>{
    const result=await pick('open',{filters:types,properties:['openFile','multiSelections']});
    for(const p of result.filePaths) if((await fs.promises.stat(p)).size>maxImportBytes) throw new Error('300MB보다 큰 파일은 가져올 수 없습니다: '+path.basename(p));
    return Promise.all(result.filePaths.map(async p=>({name:path.basename(p),bytes:await fs.promises.readFile(p)})));
  });
  protect('openExternal',url=>{
    if(!isWebUrl(url)) throw new Error('웹 주소(http, https)만 열 수 있습니다.');
    return shell.openExternal(url);
  });
  const writePreference=createPreferenceWriter(preferences);
  protect('setTheme',async mode=>{
    if(!themeModes.includes(mode)) throw new Error('알 수 없는 테마입니다.');
    nativeTheme.themeSource=mode;
    await writePreference(mode);
  });
  function ensureDifferent(target) {
    if([dbPath,dbPath+'-wal',dbPath+'-shm',dbPath+'.lock',pointer].some(f=>path.resolve(f).toLowerCase()===path.resolve(target).toLowerCase())) throw new Error('현재 라이브러리와 다른 파일을 선택하세요.');
  }
  const progress=task=>({done,total})=>{
    if(windowRef && !windowRef.isDestroyed()) windowRef.webContents.send('folio:progress',{task,done,total});
  };
  protect('exportPdf',exclusive('exportPdf',async(pages,name,marginMm,layout='single')=>{
    if(!pages.length) throw new Error('내보낼 페이지를 추가하세요.');
    if(layout!=='single'&&layout!=='spread') throw new Error('PDF 배치를 확인하세요.');
    const result=await pick('save',{defaultPath:safeFileName(name)+'.pdf',filters:[{name:'PDF',extensions:['pdf']}]});
    if(result.canceled) return false;
    ensureDifferent(result.filePath);
    const {file,missingGlyphs}=await exportPdfFile(result.filePath,pages,id=>store.asset(id),marginMm,progress('exportPdf'),layout);
    return {saved:true,file:path.basename(file),missingGlyphs};
  }));
  protect('backup',exclusive('backup',async()=>{
    const result=await pick('save',{defaultPath:'ScoreFolio-'+localDate()+'.sqlite',filters:[{name:'ScoreFolio 백업',extensions:['sqlite']}]});
    if(result.canceled)return false;
    ensureDifferent(result.filePath);
    await backupFile(dbPath,result.filePath,progress('backup'));
    return true;
  }));
  protect('restore',exclusive('restore',async()=>{
    const input=await pick('open',{title:'검증할 ScoreFolio 백업',filters:[{name:'백업',extensions:['sqlite','db']}],properties:['openFile']});
    if(input.canceled)return false;
    const dest=await pick('open',{title:'복원할 라이브러리 저장 폴더',properties:['openDirectory','createDirectory']});
    if(dest.canceled)return false;
    const next=path.join(dest.filePaths[0],'ScoreFolio-'+randomUUID()+'.sqlite');
    await restoreFile(input.filePaths[0],next);
    const nextLock=acquireLibraryLock(next);
    if(nextLock.status==='busy') throw new Error('다른 ScoreFolio가 이 라이브러리를 사용 중입니다.');
    if(nextLock.status==='error') throw new Error('복원한 라이브러리를 열 수 없습니다. 폴더 권한을 확인한 뒤 다시 시도하세요.');
    let replacement;
    try {replacement=new Store(next);}
    catch(e){nextLock.release();throw e;}
    try {replacement.recoverImports();writeLibraryPointer(pointer,next);}
    catch(e){try {replacement.close();} finally {nextLock.release();} throw e;}
    // 이전 Store 닫기가 실패해도 새 잠금이 지역 변수에만 남아 가비지 컬렉션으로 풀리지 않도록 먼저 모듈 범위로 옮긴다.
    const old=store,previous=libraryLock;
    store=replacement;dbPath=next;libraryLock=nextLock;
    try {old.close();} finally {previous.release();}
    return true;
  }));
  protect('location',()=>dbPath);
  protect('ackClose',()=>clearTimeout(closeAckTimer));
  protect('answerClose',allow=>{
    if(!closeRequested) return;
    resetCloseRequest();
    if(allow!==true) return;
    quitAllowed=true;
    windowRef.close();
  });
  protect('sessionSaved',()=>{sessionEnding=false;});
  Menu.setApplicationMenu(null);
  windowRef=new BrowserWindow({icon:path.join(root,'assets/scorefolio.ico'),width:1360,height:900,minWidth:920,minHeight:640,backgroundColor:nativeTheme.shouldUseDarkColors?'#15181C':'#ECEFF2',title:'ScoreFolio',autoHideMenuBar:true,webPreferences:{preload:path.join(root,'app/preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false}});
  windowRef.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  windowRef.webContents.on('will-navigate',(e,u)=>{if(u!==origin+'/ui/index.html')e.preventDefault();});
  // 렌더러가 편집 내용을 확정하고 저장 여부를 확인한 뒤에만 창을 닫는다.
  windowRef.on('close',event=>{
    if(quitWithoutPrompt || quitAllowed) return;
    // 중단된 렌더러는 확인에 답할 수 없으므로 막지 않고 바로 닫는다.
    if(windowRef.webContents.isCrashed()){quitAllowed=true;return;}
    event.preventDefault();
    if(closeRequested) return;
    closeRequested=true;
    // 렌더러가 멈춰 응답하지 못하면 창을 닫을 수 없게 되므로 수신 확인까지만 제한 시간을 둔다. 사용자의 선택은 제한 없이 기다린다.
    closeAckTimer=setTimeout(()=>{quitAllowed=true;if(!windowRef.isDestroyed()) windowRef.destroy();},10000);
    windowRef.webContents.send('folio:closeRequested');
  });
  // Windows 로그오프·종료는 WM_QUERYENDSESSION(query-session-end) 뒤 WM_ENDSESSION(session-end)을 보낸다.
  // Electron은 session-end 처리기가 끝나면 close 없이 곧바로(실측 약 30ms) 프로세스를 끝내므로 저장 확인을 거칠 수 없다.
  // 그래서 query-session-end에서 묻지 않고 바로 렌더러에 입력 확정과 초안 저장을 맡긴다. 이를 막으면 Windows가 종료 차단 화면을 띄운다.
  // session-end에서는 이후 닫기를 묻지 않게만 한다. 기다리면 메인 스레드가 막혀 렌더러의 저장 요청을 처리할 수 없으므로 제한 시간을 두고 기다리지 않는다.
  // 로그오프 취소(WM_ENDSESSION wParam=0)에는 session-end가 오지 않음을 실측(probe)했으므로 취소 뒤 닫기는 평소처럼 묻는다.
  windowRef.on('query-session-end',()=>{
    if(sessionEnding) return;
    sessionEnding=true;
    windowRef.webContents.send('folio:sessionEnding');
  });
  windowRef.on('session-end',()=>{quitAllowed=true;});
  // 화면을 다시 읽거나 렌더러가 중단되면 진행 중이던 닫기 요청에 답할 수 없으므로 새 요청을 받는다.
  for(const name of ['did-start-loading','render-process-gone']) windowRef.webContents.on(name,()=>{resetCloseRequest();sessionEnding=false;});
  // 첫 로드의 loadURL 거부는 코드(-2, -3 등)와 발생 순서가 탐색 시점에 좌우되어 그 자체로는 시작 실패를 뜻하지 않는다.
  // 첫 로드가 끝나기 전에 다시 읽기가 일어나도 새 탐색이 화면을 띄우므로, 주 프레임의 did-fail-load가 중단(-3)이 아닌 실제 오류로
  // 보고되었고 index.html에 대한 다른 탐색이 시작되지 않은 경우에만 시작 오류로 처리한다. 판정에 필요한 이벤트는 거부보다 먼저 도착한다.
  let realFailure=false,navigations=0;
  const onFail=(_event,code,_description,_url,isMainFrame)=>{if(isMainFrame && code!==-3) realFailure=true;};
  const onStart=details=>{if(details.isMainFrame && !details.isSameDocument && details.url===origin+'/ui/index.html') navigations++;};
  windowRef.webContents.on('did-fail-load',onFail);
  windowRef.webContents.on('did-start-navigation',onStart);
  // 첫 로드 중 렌더러가 중단되면 loadURL이 끝나지 않거나 모호한 거부로 끝나므로 중단을 먼저 시작 오류로 알린다.
  const crashed=new Error('화면을 표시하는 프로세스가 중단되었습니다. 앱을 다시 실행하세요.');
  let onGone;
  const gone=new Promise((_resolve,reject)=>{
    onGone=()=>reject(crashed);
    windowRef.webContents.once('render-process-gone',onGone);
  });
  try {await Promise.race([windowRef.loadURL(origin+'/ui/index.html'),gone]);}
  catch(err) {
    if(err===crashed || (realFailure && navigations<2)) throw err;
    // 중단은 loadURL 거부보다 몇 ms 늦게 보고된다. 다시 읽기가 아닌 거부라면 잠시 더 기다려 중단 여부를 확인한다.
    if(navigations<2) await Promise.race([gone,new Promise(resolve=>setTimeout(resolve,1000))]);
  }
  finally {
    if(!windowRef.isDestroyed()) {
      windowRef.webContents.off('render-process-gone',onGone);
      windowRef.webContents.off('did-fail-load',onFail);
      windowRef.webContents.off('did-start-navigation',onStart);
    }
  }
  if(updater) {
    void updates.checkUpdate();
    setInterval(updates.checkUpdate,6*60*60*1000).unref();
  }
}
app.on('window-all-closed',()=>app.quit());
app.on('will-quit',event=>{
  // 진행 중인 워커를 멈추고 중간 파일을 지운 뒤 다시 종료한다.
  if(hasWorkers()){
    event.preventDefault();
    terminateWorkers().finally(()=>app.quit());
    return;
  }
  store?.close();
});
