process.env.TZ='Asia/Seoul';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readTheme,safeFileName,localDate,readLibraryPointer,writeLibraryPointer,locateLibrary,createPreferenceWriter,friendlyFsError,isWebUrl,defaultLibraryPath,userDataOverride} from '../app/main-helpers.mjs';

test('safeFileName은 예약어와 금지 문자를 정리하고 길이를 제한한다',()=>{
  assert.equal(safeFileName('CON'),'CON_');
  assert.equal(safeFileName('a\\b'),'a_b');
  assert.equal(safeFileName('a<b>:c. '),'a_b__c');
  assert.equal(safeFileName('가'.repeat(150)).length,120);
});

test('localDate는 로컬 시간대 날짜를 돌려준다',()=>{
  assert.equal(localDate(new Date('2026-12-02T16:30:00Z')),'2026-12-03');
  assert.match(localDate(),/^\d{4}-\d{2}-\d{2}$/);
});

test('readLibraryPointer는 손상된 포인터에서 오류를 던진다',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'folio-ptr-'));
  const file=path.join(dir,'p.json');
  try {
    assert.equal(readLibraryPointer(file),null);
    fs.writeFileSync(file,'{broken');
    assert.throws(()=>readLibraryPointer(file),{message:'라이브러리 위치 파일이 손상되었습니다.'});
    fs.writeFileSync(file,JSON.stringify({path:5}));
    assert.throws(()=>readLibraryPointer(file),{message:'라이브러리 위치 파일이 손상되었습니다.'});
    fs.writeFileSync(file,JSON.stringify({path:'D:/x.sqlite'}));
    assert.deepEqual(readLibraryPointer(file),{path:'D:/x.sqlite'});
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('friendlyFsError는 사용 중 오류를 안내 문구로 바꾼다',()=>{
  const busy='다른 프로그램이 파일을 사용 중입니다. 파일을 닫은 뒤 다시 시도하세요.';
  assert.equal(friendlyFsError({code:'EPERM'}).message,busy);
  assert.equal(friendlyFsError({code:'EBUSY'}).message,busy);
  assert.equal(friendlyFsError(new Error('x')).message,'x');
});

test('friendlyFsError는 읽기 전용과 매핑하지 않은 오류 코드도 이해할 수 있는 문구로 감싸고 code를 유지한다',()=>{
  const readOnly=friendlyFsError(Object.assign(new Error('EROFS: read-only file system, open'),{code:'EROFS'}));
  assert.equal(readOnly.message,'읽기 전용 위치라 쓸 수 없습니다. 다른 위치를 선택하세요.');
  assert.equal(readOnly.code,'EROFS');
  const missing=friendlyFsError(Object.assign(new Error('ENOENT: no such file or directory, open'),{code:'ENOENT'}));
  assert.equal(missing.message,'파일이나 폴더를 찾을 수 없습니다. 위치를 확인한 뒤 다시 시도하세요.');
  assert.equal(missing.code,'ENOENT');
  const unmapped=friendlyFsError(Object.assign(new Error('EISDIR: illegal operation on a directory, read'),{code:'EISDIR'}));
  assert.equal(unmapped.message,'파일을 처리하지 못했습니다. 다시 시도하세요. (EISDIR)');
  assert.equal(unmapped.code,'EISDIR');
  assert.equal(friendlyFsError({code:'EBUSY'}).code,'EBUSY');
  assert.equal(friendlyFsError({code:'toString'}).message,'파일을 처리하지 못했습니다. 다시 시도하세요. (toString)');
});

test('friendlyFsError는 SQLite 오류를 라이브러리 파일 안내 문구로 감싸고 code를 유지한다',()=>{
  const sqlite=friendlyFsError(Object.assign(new Error('file is not a database'),{code:'ERR_SQLITE_ERROR'}));
  assert.equal(sqlite.message,'라이브러리 파일을 읽지 못했습니다. 손상되었거나 ScoreFolio 라이브러리 파일이 아닙니다.');
  assert.equal(sqlite.code,'ERR_SQLITE_ERROR');
});

test('isWebUrl은 http와 https만 허용한다',()=>{
  assert.ok(isWebUrl('https://example.org/a'));
  assert.ok(isWebUrl('http://example.org'));
  assert.ok(!isWebUrl('javascript:alert(1)'));
  assert.ok(!isWebUrl('file:///C:/x'));
  assert.ok(!isWebUrl('not a url'));
});

test('readTheme는 저장값이 없거나 손상되면 light로, 유효하면 저장값으로 읽는다',()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'scorefolio-theme-'));
  try {
    const file=path.join(folder,'preferences.json');
    assert.equal(readTheme(file),'light');
    fs.writeFileSync(file,'{손상');
    assert.equal(readTheme(file),'light');
    fs.writeFileSync(file,JSON.stringify({theme:'unknown'}));
    assert.equal(readTheme(file),'light');
    for(const theme of ['system','dark','light']){
      fs.writeFileSync(file,JSON.stringify({theme}));
      assert.equal(readTheme(file),theme);
    }
  } finally {fs.rmSync(folder,{recursive:true,force:true});}
});

test('safeFileName은 확장자가 붙은 Windows 예약어도 바꾼다',()=>{
  assert.equal(safeFileName('con.txt'),'con_.txt');
  assert.equal(safeFileName('NUL.tar.gz'),'NUL_.tar.gz');
  assert.equal(safeFileName('com¹'),'com¹_');
  assert.equal(safeFileName('Con '),'Con_');
  assert.equal(safeFileName('console'),'console');
});

test('safeFileName은 코드 포인트로 자른 뒤 끝의 점·공백을 지우고 빈 이름을 대체한다',()=>{
  const emoji=safeFileName('가'.repeat(119)+'😀x');
  assert.equal([...emoji].length,120);
  assert.ok(!/[\uD800-\uDBFF]$/.test(emoji));
  assert.equal(safeFileName('가'.repeat(119)+' 나'),'가'.repeat(119));
  assert.equal(safeFileName('...'),'ScoreFolio');
  assert.equal(safeFileName('   '),'ScoreFolio');
});

function withDir(fn) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'folio-main-'));
  const done=()=>fs.rmSync(dir,{recursive:true,force:true});
  let result;
  try {result=fn(dir);} catch(e) {done();throw e;}
  return result&&typeof result.then==='function' ? result.finally(done) : (done(),result);
}

test('readLibraryPointer는 읽기 오류를 손상으로 보고하지 않는다',()=>withDir(dir=>{
  const dirAsPointer=path.join(dir,'p.json');
  fs.mkdirSync(dirAsPointer);
  assert.throws(()=>readLibraryPointer(dirAsPointer),e=>e.code==='EISDIR'&&e.message!=='라이브러리 위치 파일이 손상되었습니다.');
}));

test('writeLibraryPointer는 쓰기 오류를 이해할 수 있는 문구로 바꾼다',()=>withDir(dir=>{
  const pointer=path.join(dir,'p.json');
  writeLibraryPointer(pointer,'D:/x.sqlite');
  assert.deepEqual(JSON.parse(fs.readFileSync(pointer,'utf8')),{path:'D:/x.sqlite'});
  assert.ok(!fs.existsSync(pointer+'.tmp'));
  fs.writeFileSync(pointer+'.tmp','x');
  fs.chmodSync(pointer+'.tmp',0o444);
  assert.throws(()=>writeLibraryPointer(pointer,'D:/y.sqlite'),{message:'다른 프로그램이 파일을 사용 중입니다. 파일을 닫은 뒤 다시 시도하세요.'});
  fs.chmodSync(pointer+'.tmp',0o666);
}));

test('locateLibrary는 다시 시도·기본 라이브러리·종료를 고르게 하고 손상 포인터를 보존한다',()=>withDir(async dir=>{
  const pointer=path.join(dir,'p.json');
  const fallback=path.join(dir,'library.sqlite');
  const now=()=>new Date('2026-12-04T00:00:00.000Z');
  let calls=0;
  const never=async()=>{calls++;return 2;};
  assert.equal(await locateLibrary({pointer,fallback,ask:never,now}),fallback);
  assert.equal(calls,0);

  fs.writeFileSync(pointer,JSON.stringify({path:path.join(dir,'missing.sqlite')}));
  const answers=[0,0,2],details=[];
  const ask=async detail=>{details.push(detail);return answers.shift();};
  assert.equal(await locateLibrary({pointer,fallback,ask,now}),null);
  assert.equal(details.length,3);
  assert.equal(details[0],'지정한 라이브러리를 찾을 수 없습니다. 데이터 드라이브를 연결한 뒤 다시 시도하세요.');

  fs.writeFileSync(pointer,'{broken');
  assert.equal(await locateLibrary({pointer,fallback,ask:async()=>1,now}),fallback);
  assert.ok(!fs.existsSync(pointer));
  assert.ok(fs.existsSync(pointer+'.broken-2026-12-04T00-00-00-000Z'));
}));

test('설정 기록은 연속 호출에서 마지막 값만 남기고 임시 파일을 남기지 않는다',()=>withDir(async dir=>{
  const file=path.join(dir,'preferences.json');
  const write=createPreferenceWriter(file);
  await Promise.all(['dark','light','system'].map(write));
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).theme,'system');
  assert.deepEqual(fs.readdirSync(dir).filter(n=>n.endsWith('.tmp')),[]);
}));

test('locateLibrary는 읽기 오류일 때 기본 라이브러리로 열어도 포인터를 개명하지 않는다',()=>withDir(async dir=>{
  const pointer=path.join(dir,'p.json');
  const fallback=path.join(dir,'library.sqlite');
  fs.mkdirSync(pointer);
  const renamed=[];
  const details=[];
  const result=await locateLibrary({pointer,fallback,ask:async detail=>{details.push(detail);return 1;},rename:(...args)=>renamed.push(args)});
  assert.equal(result,fallback);
  assert.deepEqual(renamed,[]);
  assert.notEqual(details[0],'라이브러리 위치 파일이 손상되었습니다.');
  assert.ok(fs.statSync(pointer).isDirectory());
}));

test('locateLibrary는 손상 JSON이면 기본 라이브러리 선택 시 포인터를 개명한다',()=>withDir(async dir=>{
  const pointer=path.join(dir,'p.json');
  fs.writeFileSync(pointer,'{broken');
  const renamed=[];
  await locateLibrary({pointer,fallback:'F',ask:async()=>1,rename:(...args)=>renamed.push(args)});
  assert.equal(renamed.length,1);
  assert.equal(renamed[0][0],pointer);
}));

test('데이터 폴더를 지정하면 userData의 library.sqlite를 쓴다',()=>{
  const r=defaultLibraryPath({dataDir:'D:/data',userData:'C:/ud',getHome:()=>{throw new Error('호출되면 안 됨');}});
  assert.deepEqual(r,{ok:true,path:path.join('C:/ud','library.sqlite')});
});

test('지정하지 않으면 사용자 폴더 아래 ScoreFolio\\library.sqlite를 쓴다',()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'sf-home-'));
  try {
    const r=defaultLibraryPath({dataDir:'',userData:'C:/ud',getHome:()=>home});
    assert.deepEqual(r,{ok:true,path:path.join(home,'ScoreFolio','library.sqlite')});
  } finally {fs.rmSync(home,{recursive:true,force:true});}
});

test('사용자 폴더를 얻지 못하면 대체 경로 없이 오류 상태를 돌려준다',()=>{
  const r=defaultLibraryPath({dataDir:'',userData:'C:/ud',getHome:()=>{throw new Error('없음');}});
  assert.deepEqual(r,{ok:false,reason:'home'});
  assert.equal('path' in r,false);
  assert.equal(defaultLibraryPath({dataDir:'',userData:'C:/ud',getHome:()=>''}).reason,'home');
});

test('사용자 폴더가 네트워크 경로면 오류 상태를 돌려준다',()=>{
  const r=defaultLibraryPath({dataDir:'',userData:'C:/ud',getHome:()=>'\\\\server\\share\\user'});
  assert.deepEqual(r,{ok:false,reason:'unc'});
});

test('SCOREFOLIO_DATA_DIR가 있으면 Store판이어도 그 폴더를 userData로 쓴다',()=>{
  const r=userDataOverride({dataDir:'C:\\tmp\\x',windowsStore:true,appData:'C:\\U\\AppData\\Roaming'});
  assert.equal(r,path.resolve('C:\\tmp\\x'));
});

test('Store판은 GitHub판과 다른 userData 폴더를 쓴다',()=>{
  const r=userDataOverride({dataDir:undefined,windowsStore:true,appData:'C:\\U\\AppData\\Roaming'});
  assert.equal(r,'C:\\U\\AppData\\Roaming\\ScoreFolioStore');
});

test('GitHub판과 개발 빌드는 기본 userData를 그대로 쓴다',()=>{
  assert.equal(userDataOverride({dataDir:undefined,windowsStore:false,appData:'C:\\U\\AppData\\Roaming'}),null);
});
