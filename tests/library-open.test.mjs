import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openLibrary} from '../app/library-open.mjs';
import {newerLibraryMessage} from '../domain/store.mjs';

const guidance='폴더 권한, Windows 보안의 랜섬웨어 방지(제어된 폴더 액세스), 네트워크·동기화 폴더인지 확인한 뒤 다시 시도하세요.';

// 위치 파일이 없는 임시 폴더와, 그 아래를 가리키는 합성 기본 라이브러리를 만든다.
function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sf-open-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const dbPath=path.join(dir,'ScoreFolio','library.sqlite');
  return {dir,dbPath,pointer:path.join(dir,'library-location.json'),defaultLibrary:{ok:true,path:dbPath}};
}

// 호출 기록이 남는 주입용 의존성. locks는 차례로 돌려줄 잠금 결과(마지막 값은 반복).
function fakes({locks=['locked'],stores=[]}={}) {
  const calls={mkdir:[],acquire:[],open:[],release:0,dialogs:[]};
  const lockQueue=[...locks],storeQueue=[...stores];
  return {calls,
    mkdir:dir=>{calls.mkdir.push(dir);},
    acquireLock:p=>{
      calls.acquire.push(p);
      const next=lockQueue.length>1 ? lockQueue.shift() : lockQueue[0];
      if(typeof next==='object') return next;
      return next==='locked' ? {status:'locked',release(){calls.release++;}} : {status:next};
    },
    openStore:p=>{
      calls.open.push(p);
      const next=storeQueue.shift();
      if(next instanceof Error) throw next;
      return {path:p};
    },
    answers:list=>async problem=>{calls.dialogs.push(problem);return list.shift();},
  };
}
const neverAsk=async()=>{throw new Error('ask는 불리지 않아야 합니다.');};

test('위치 파일이 없으면 기본 폴더를 만들고 잠근 뒤 연다',async t=>{
  const {dbPath,pointer,defaultLibrary}=setup(t);
  const f=fakes();
  const result=await openLibrary({pointer,defaultLibrary,ask:neverAsk,confirmRetry:f.answers([]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.deepEqual(f.calls.mkdir,[path.dirname(dbPath)]);
  assert.deepEqual(f.calls.acquire,[dbPath]);
  assert.equal(result.dbPath,dbPath);
  assert.deepEqual(result.store,{path:dbPath});
  assert.equal(result.lock.status,'locked');
  assert.equal(f.calls.release,0);
  assert.deepEqual(f.calls.dialogs,[]);
});

test('기본 위치를 얻지 못하면 대체 경로를 열지 않고 오류 대화상자를 보인다',async t=>{
  const {pointer}=setup(t);
  const f=fakes();
  const result=await openLibrary({pointer,defaultLibrary:{ok:false,reason:'home'},ask:neverAsk,confirmRetry:f.answers([false]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(result,null);
  assert.equal(f.calls.open.length,0);
  assert.equal(f.calls.mkdir.length,0);
  assert.deepEqual(f.calls.dialogs,[{message:'라이브러리를 열 수 없습니다.',detail:'사용자 폴더 위치를 확인할 수 없습니다.\n\n'+guidance}]);
});

test('네트워크 경로 사유는 네트워크 안내 문장으로 보인다',async t=>{
  const {pointer}=setup(t);
  const f=fakes();
  await openLibrary({pointer,defaultLibrary:{ok:false,reason:'unc'},ask:neverAsk,confirmRetry:f.answers([false]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(f.calls.dialogs[0].detail,'네트워크 경로에는 라이브러리를 둘 수 없습니다.\n\n'+guidance);
});

test('폴더를 만들지 못하면 원인과 안내를 담은 오류 대화상자를 보인다',async t=>{
  const {dbPath,pointer,defaultLibrary}=setup(t);
  const f=fakes();
  const cause=Object.assign(new Error('EEXIST: file already exists, mkdir \''+path.dirname(dbPath)+'\''),{code:'EEXIST'});
  const result=await openLibrary({pointer,defaultLibrary,ask:neverAsk,confirmRetry:f.answers([false]),mkdir:()=>{throw cause;},acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(result,null);
  assert.equal(f.calls.acquire.length,0);
  assert.equal(f.calls.dialogs.length,1);
  const {message,detail}=f.calls.dialogs[0];
  assert.equal(message,'라이브러리를 열 수 없습니다.');
  const parts=detail.split('\n\n');
  assert.equal(parts[0],dbPath);
  assert.equal(parts[1],cause.message);
  assert.equal(parts[2],guidance);
  assert.equal(parts.length,3);
});

test('사용 중이면 사용 중 대화상자를 보이고, 다시 시도해 잠금이 풀렸으면 연다',async t=>{
  const {dbPath,pointer,defaultLibrary}=setup(t);
  const f=fakes({locks:['busy','locked']});
  const result=await openLibrary({pointer,defaultLibrary,ask:neverAsk,confirmRetry:f.answers([true]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.deepEqual(f.calls.dialogs,[{message:'다른 ScoreFolio가 이 라이브러리를 사용 중입니다.',detail:'다른 창을 닫은 뒤 다시 시도하세요.'}]);
  assert.equal(f.calls.acquire.length,2);
  assert.equal(f.calls.open.length,1);
  assert.equal(result.dbPath,dbPath);
});

test('잠금 오류는 사용 중이 아니라 기본 위치 오류로 보인다',async t=>{
  const {dbPath,pointer,defaultLibrary}=setup(t);
  const f=fakes({locks:[{status:'error',error:new Error('unable to open database file')}]});
  const result=await openLibrary({pointer,defaultLibrary,ask:neverAsk,confirmRetry:f.answers([false]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(result,null);
  assert.equal(f.calls.open.length,0);
  assert.deepEqual(f.calls.dialogs,[{message:'라이브러리를 열 수 없습니다.',detail:[dbPath+'.lock','unable to open database file',guidance].join('\n\n')}]);
});

test('잠금 파일이 손상되면 대화상자는 라이브러리가 아니라 .lock 경로를 보인다',async t=>{
  const {dbPath,pointer,defaultLibrary}=setup(t);
  const f=fakes({locks:[{status:'error',error:new Error('file is not a database')}]});
  await openLibrary({pointer,defaultLibrary,ask:neverAsk,confirmRetry:f.answers([false]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  const parts=f.calls.dialogs[0].detail.split('\n\n');
  assert.equal(parts[0],dbPath+'.lock');
  assert.notEqual(parts[0],dbPath);
});

test('더 새 형식이면 업데이트 안내를 보이고 잠금을 푼다',async t=>{
  const {pointer,defaultLibrary}=setup(t);
  const f=fakes({stores:[new Error(newerLibraryMessage)]});
  const result=await openLibrary({pointer,defaultLibrary,ask:neverAsk,confirmRetry:f.answers([false]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(result,null);
  assert.equal(f.calls.release,1);
  assert.deepEqual(f.calls.dialogs,[{message:'라이브러리를 열 수 없습니다.',detail:newerLibraryMessage}]);
});

test('라이브러리를 열지 못하면 다시 시도 전에 잠금을 푼다',async t=>{
  const {dbPath,pointer,defaultLibrary}=setup(t);
  const f=fakes({stores:[new Error('file is not a database')]});
  const confirmRetry=async problem=>{
    // 대화상자를 보이는 시점에는 이미 잠금이 풀려 있어야 다른 창이 열 수 있다.
    assert.equal(f.calls.release,1);
    f.calls.dialogs.push(problem);
    return true;
  };
  const result=await openLibrary({pointer,defaultLibrary,ask:neverAsk,confirmRetry,mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(f.calls.dialogs[0].detail,[dbPath,'file is not a database',guidance].join('\n\n'));
  assert.equal(f.calls.acquire.length,2);
  assert.equal(f.calls.open.length,2);
  assert.equal(f.calls.release,1);
  assert.equal(result.dbPath,dbPath);
});

test('기본 위치를 얻지 못하면 잠그지 않는다',async t=>{
  const {pointer}=setup(t);
  const f=fakes();
  await openLibrary({pointer,defaultLibrary:{ok:false,reason:'home'},ask:neverAsk,confirmRetry:f.answers([false]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(f.calls.acquire.length,0);
});

test('위치 파일의 경로를 열 때는 폴더를 만들지 않는다',async t=>{
  const {dir,pointer,defaultLibrary}=setup(t);
  const saved=path.join(dir,'elsewhere.sqlite');
  fs.writeFileSync(saved,'');
  fs.writeFileSync(pointer,JSON.stringify({path:saved}));
  const f=fakes();
  const result=await openLibrary({pointer,defaultLibrary,ask:neverAsk,confirmRetry:f.answers([]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(f.calls.mkdir.length,0);
  assert.deepEqual(f.calls.acquire,[saved]);
  assert.equal(result.dbPath,saved);
});

test('위치 파일 대화상자에서 종료를 고르면 null을 돌려준다',async t=>{
  const {dir,pointer,defaultLibrary}=setup(t);
  fs.writeFileSync(pointer,JSON.stringify({path:path.join(dir,'missing.sqlite')}));
  const f=fakes();
  const result=await openLibrary({pointer,defaultLibrary,ask:async()=>2,confirmRetry:f.answers([]),mkdir:f.mkdir,acquireLock:f.acquireLock,openStore:f.openStore});
  assert.equal(result,null);
  assert.equal(f.calls.acquire.length,0);
});
