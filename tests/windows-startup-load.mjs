import assert from 'node:assert/strict';
import {copyFile,mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
import {Store} from '../domain/store.mjs';
import {newService} from '../domain/document.mjs';
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const failPreload=path.resolve('tests/fixtures/fail-first-load.cjs');
const crashPreload=path.resolve('tests/fixtures/crash-first-load.cjs');
const failListPreload=path.resolve('tests/fixtures/fail-first-list.cjs');
async function launch(extraArgs=[],stubDialog=true,temp) {
  temp??=await mkdtemp(path.join(tmpdir(),'scorefolio-startup-load-'));
  const env={...process.env,SCOREFOLIO_DATA_DIR:temp,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({...(executablePath?{executablePath,args:extraArgs}:{args:[...extraArgs,'.']}),env,timeout:30000});
  // 시작 오류 상자는 메인 스레드를 막으므로 호출만 기록하고 실제 상자는 띄우지 않는다.
  if(stubDialog) await app.evaluate(({dialog})=>{
    globalThis.__errors=[];
    dialog.showErrorBox=(title,message)=>{globalThis.__errors.push(title+': '+message);};
  });
  return app;
}
const recorded=app=>app.evaluate(()=>globalThis.__errors);
const isLoading=app=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]?.webContents.isLoading());
// 첫 로드가 끝나기 전에 다시 읽기를 일으킨 뒤 앱이 정상 시작하는지 확인한다.
async function reloadDuringFirstLoad(name,reload) {
  const app=await launch();
  try {
    const win=await app.firstWindow();
    win.setDefaultTimeout(15000);
    assert.equal(await isLoading(app),true,name+': 첫 로드가 이미 끝나 시험 조건이 성립하지 않습니다.');
    await app.evaluate(({BrowserWindow})=>{
      globalThis.__finished=0;
      BrowserWindow.getAllWindows()[0].webContents.on('did-finish-load',()=>{globalThis.__finished++;});
    });
    await reload(win);
    await win.locator('#status').filter({hasText:'준비됨'}).waitFor();
    await new Promise(r=>setTimeout(r,500));
    assert.deepEqual(await recorded(app),[],name+': 시작 오류가 기록되었습니다.');
    assert.ok(await app.evaluate(()=>globalThis.__finished)>=1,name+': 화면 로드가 완료되지 않았습니다.');
    console.log('통과:',name);
  } finally {await app.close().catch(()=>{});}
}
await reloadDuringFirstLoad('(a) location.reload()',win=>win.evaluate(()=>location.reload()).catch(()=>{}));
await reloadDuringFirstLoad('(b) win.reload()',win=>win.reload().catch(()=>{}));
// 다른 탐색 없이 첫 로드만 실패하면 여전히 시작 오류를 알려야 한다.
{
  const app=await launch(['--require',failPreload],false);
  try {
    await app.firstWindow().catch(()=>{});
    const deadline=Date.now()+15000;
    let errors=await recorded(app).catch(()=>[]);
    while(!errors.length && Date.now()<deadline) {await new Promise(r=>setTimeout(r,200));errors=await recorded(app).catch(()=>[]);}
    assert.equal(errors.length,1,'(c) 시작 오류가 한 번 기록되어야 합니다: '+JSON.stringify(errors));
    assert.match(errors[0],/^ScoreFolio 시작 오류:/);
    assert.equal(await app.evaluate(()=>globalThis.__quits),1,'(c) 시작 오류 뒤 종료를 요청해야 합니다.');
    console.log('통과: (c) 진짜 로드 실패',errors[0]);
  } finally {await app.evaluate(({app:electronApp})=>electronApp.exit(0)).catch(()=>{});}
}
// 첫 로드 중 렌더러가 중단되면 흰 창으로 남지 않고 시작 오류를 알려야 한다.
{
  const app=await launch(['--require',crashPreload],false);
  try {
    await app.firstWindow().catch(()=>{});
    const deadline=Date.now()+15000;
    let errors=await recorded(app).catch(()=>[]);
    while(!errors.length && Date.now()<deadline) {await new Promise(r=>setTimeout(r,200));errors=await recorded(app).catch(()=>[]);}
    assert.deepEqual(errors,['ScoreFolio 시작 오류: 화면을 표시하는 프로세스가 중단되었습니다. 앱을 다시 실행하세요.']);
    assert.equal(await app.evaluate(()=>globalThis.__quits),1,'(d) 시작 오류 뒤 종료를 요청해야 합니다.');
    console.log('통과: (d) 첫 로드 중 렌더러 중단');
  } finally {await app.evaluate(({app:electronApp})=>electronApp.exit(0)).catch(()=>{});}
}
// 첫 로드가 끝난 뒤의 중단은 시작 오류가 아니다.
{
  const app=await launch();
  try {
    const win=await app.firstWindow();
    win.setDefaultTimeout(15000);
    await win.locator('#status').filter({hasText:'준비됨'}).waitFor();
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
    await new Promise(r=>setTimeout(r,1000));
    assert.deepEqual(await recorded(app),[],'(e) 로드 뒤 중단은 시작 오류가 아닙니다.');
    console.log('통과: (e) 로드 뒤 렌더러 중단');
  } finally {await app.evaluate(({app:electronApp})=>electronApp.exit(0)).catch(()=>{});}
}
// 시작 실패 화면의 [백업에서 복원]은 검증된 백업으로 라이브러리를 연다.
{
  const temp=await mkdtemp(path.join(tmpdir(),'scorefolio-restore-'));
  const seed=new Store(path.join(temp,'library.sqlite'));
  const book=newService();book.title='복원 확인 악보집';
  seed.saveService(book);
  seed.close();
  const backup=path.join(temp,'backup.sqlite');
  await copyFile(path.join(temp,'library.sqlite'),backup);
  const destination=await mkdtemp(path.join(tmpdir(),'scorefolio-restore-dest-'));
  const app=await launch(['--require',failListPreload],true,temp);
  try {
    const win=await app.firstWindow();
    win.setDefaultTimeout(15000);
    await app.evaluate(({dialog},paths)=>{
      const answers=[[paths.backup],[paths.destination]];
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:answers.shift()});
    },{backup,destination});
    await win.getByRole('button',{name:'백업에서 복원',exact:true}).click();
    await win.locator('#status').filter({hasText:'준비됨'}).waitFor();
    await win.locator('.book-results .book-open').filter({hasText:'복원 확인 악보집'}).waitFor();
    // 복원 뒤에도 원래 위치를 계속 쓰는 회귀를 잡도록, 실제로 열린 라이브러리와 위치 파일이 목적지를 가리키는지 단언한다.
    // 복원 파일 이름은 ScoreFolio-<uuid>.sqlite이므로 폴더와 이름 형식을 확인한다.
    const opened=path.resolve(await win.evaluate(()=>window.folio.location()));
    assert.equal(path.dirname(opened).toLowerCase(),path.resolve(destination).toLowerCase(),'(f) 열린 라이브러리가 복원 목적지 폴더에 있어야 합니다: '+opened);
    assert.match(path.basename(opened),/^ScoreFolio-[0-9a-f-]+\.sqlite$/i);
    const pointed=path.resolve(JSON.parse(await readFile(path.join(temp,'library-location.json'),'utf8')).path);
    assert.equal(pointed.toLowerCase(),opened.toLowerCase(),'(f) 위치 파일이 열린 라이브러리를 가리켜야 합니다.');
    console.log('통과: (f) 시작 실패 화면의 백업에서 복원');
  } finally {await app.evaluate(({app:electronApp})=>electronApp.exit(0)).catch(()=>{});}
}
console.log('windows-startup-load 통과');
