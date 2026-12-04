process.env.TZ='Asia/Seoul';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readTheme,safeFileName,localDate,readLibraryPointer,friendlyFsError,isWebUrl} from '../app/main-helpers.mjs';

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
