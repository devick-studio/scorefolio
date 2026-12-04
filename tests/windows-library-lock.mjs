import assert from 'node:assert/strict';
import fs from 'node:fs';
import {copyFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {_electron as electron} from 'playwright-core';
import {Store} from '../domain/store.mjs';
import {newService} from '../domain/document.mjs';
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const recordDialogs=path.resolve('tests/fixtures/record-dialogs.cjs');
const busyMessage='다른 ScoreFolio가 이 라이브러리를 사용 중입니다.';
const temps=[];
async function tempDir(prefix) {
  const dir=await mkdtemp(path.join(tmpdir(),prefix));
  temps.push(dir);
  return dir;
}
// 실제 사용자 폴더에 라이브러리를 만들지 않도록 모든 실행에 임시 데이터 폴더를 지정한다.
async function launch(dataDir,extraArgs=[]) {
  const env={...process.env,SCOREFOLIO_DATA_DIR:dataDir,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({...(executablePath?{executablePath,args:extraArgs}:{args:[...extraArgs,'.']}),env,timeout:30000});
}
// 임시 폴더를 지우기 전에 프로세스가 완전히 끝나야 Chromium이 늦게 쓰는 파일이 남지 않는다.
async function exit(app) {
  if(!app) return;
  const child=app.process();
  const ended=child.exitCode!==null ? Promise.resolve() : new Promise(resolve=>child.once('exit',resolve));
  await app.evaluate(({app:electronApp})=>electronApp.exit(0)).catch(()=>{});
  await ended;
}
async function waitFor(read,ok,what,ms=15000) {
  const deadline=Date.now()+ms;
  let value=await read();
  while(!ok(value) && Date.now()<deadline) {await new Promise(r=>setTimeout(r,200));value=await read();}
  assert.ok(ok(value),what+': '+JSON.stringify(value));
  return value;
}
const dialogs=app=>app.evaluate(()=>globalThis.__dialogs);
async function ready(app) {
  const win=await app.firstWindow();
  win.setDefaultTimeout(15000);
  await win.locator('#status').filter({hasText:'준비됨'}).waitFor();
  return win;
}
// 다른 프로세스가 라이브러리를 여는 상황처럼 시험 러너에서 직접 .lock에 배타 잠금을 시도한다.
function lockError(file) {
  const db=new DatabaseSync(file,{timeout:0});
  try {db.exec('BEGIN EXCLUSIVE');db.exec('ROLLBACK');return null;}
  catch(error) {return error;}
  finally {db.close();}
}
const failures=[];
async function scenario(name,run) {
  try {await run();console.log('통과:',name);}
  catch(error) {failures.push(name);console.error('실패:',name,'\n',error);}
}

await scenario('다른 실행이 쓰는 라이브러리는 사용 중 안내를 보이고, 첫 실행을 닫은 뒤 다시 시도하면 연다',async()=>{
  const a=await tempDir('scorefolio-lock-a-');
  const b=await tempDir('scorefolio-lock-b-');
  let first,second;
  try {
    first=await launch(a,['--js-flags=--expose-gc']);
    await ready(first);
    // 잠금 연결이 지역 변수에만 남아 있으면 가비지 컬렉션으로 닫히므로 강한 참조로 붙들고 있는지 확인한다.
    await first.evaluate(()=>{globalThis.gc();globalThis.gc();});
    await writeFile(path.join(b,'library-location.json'),JSON.stringify({path:path.join(a,'library.sqlite')}));
    second=await launch(b,['--require',recordDialogs]);
    const seen=await waitFor(()=>dialogs(second),list=>list.length===1,'둘째 앱의 대화상자 1건');
    assert.equal(seen[0].message,busyMessage);
    assert.deepEqual(seen[0].buttons,['다시 시도','종료']);
    await first.close();
    first=null;
    assert.equal(await second.evaluate(()=>globalThis.__answerDialog(0)),true);
    const win=await ready(second);
    assert.equal(await win.evaluate(()=>window.folio.location()),path.join(a,'library.sqlite'));
    assert.equal((await dialogs(second)).length,1);
  } finally {
    if(first) await first.close().catch(()=>{});
    await exit(second);
  }
});

await scenario('기본 위치를 열 수 없으면 오류를 보이고 다른 곳에 라이브러리를 만들지 않는다',async()=>{
  const c=await tempDir('scorefolio-lock-c-');
  await mkdir(path.join(c,'library.sqlite'));
  let app;
  try {
    app=await launch(c,['--require',recordDialogs]);
    const seen=await waitFor(()=>dialogs(app),list=>list.length===1,'대화상자 1건');
    assert.equal(seen[0].message,'라이브러리를 열 수 없습니다.');
    assert.match(seen[0].detail,/제어된 폴더 액세스/);
    assert.equal(await app.evaluate(()=>globalThis.__answerDialog(1)),true);
    await waitFor(()=>app.evaluate(()=>globalThis.__quits),n=>n===1,'종료 요청 1회');
    assert.deepEqual(await app.evaluate(()=>globalThis.__errors),[]);
    const files=fs.readdirSync(c,{recursive:true,withFileTypes:true}).filter(e=>e.isFile() && path.extname(e.name).toLowerCase()==='.sqlite');
    assert.deepEqual(files.map(e=>path.join(e.parentPath,e.name)),[]);
  } finally {await exit(app);}
});

await scenario('복원하면 새 라이브러리를 잠그고 이전 라이브러리의 잠금을 푼다',async()=>{
  const d=await tempDir('scorefolio-lock-d-');
  const seedDir=await tempDir('scorefolio-lock-seed-');
  const destination=await tempDir('scorefolio-lock-dest-');
  const seed=new Store(path.join(seedDir,'library.sqlite'));
  const book=newService();book.title='잠금 복원 확인 악보집';
  seed.saveService(book);
  seed.close();
  const backup=path.join(seedDir,'backup.sqlite');
  await copyFile(path.join(seedDir,'library.sqlite'),backup);
  let app;
  try {
    app=await launch(d);
    const win=await ready(app);
    const previous=await win.evaluate(()=>window.folio.location());
    assert.equal(previous,path.join(d,'library.sqlite'));
    await app.evaluate(({dialog},paths)=>{
      const answers=[[paths.backup],[paths.destination]];
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:answers.shift()});
    },{backup,destination});
    assert.equal(await win.evaluate(()=>window.folio.restore()),true);
    const next=await win.evaluate(()=>window.folio.location());
    assert.equal(path.dirname(next),destination);
    const held=lockError(next+'.lock');
    assert.equal(held?.errcode,5,'새 라이브러리의 잠금이 잡혀 있어야 합니다: '+held);
    assert.equal(lockError(previous+'.lock'),null,'이전 라이브러리의 잠금은 풀려 있어야 합니다.');
  } finally {await exit(app);}
});

for(const dir of temps) await rm(dir,{recursive:true,force:true}).catch(()=>{});
if(failures.length) {
  console.error('windows-library-lock 실패:',failures.length+'건');
  process.exit(1);
}
console.log('windows-library-lock 통과');
