import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const failPreload=path.resolve('tests/fixtures/fail-first-load.cjs');
async function launch(extraArgs=[],stubDialog=true) {
  const temp=await mkdtemp(path.join(tmpdir(),'scorefolio-startup-load-'));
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
console.log('windows-startup-load 통과');
