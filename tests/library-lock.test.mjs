import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {acquireLibraryLock} from '../app/library-lock.mjs';

function tempDir(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sf-lock-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('두 번째 잠금은 busy이고 첫 잠금을 풀면 성공한다',t=>{
  const db=path.join(tempDir(t),'library.sqlite');
  const first=acquireLibraryLock(db);
  assert.equal(first.status,'locked');
  t.after(()=>first.release());
  assert.deepEqual(acquireLibraryLock(db),{status:'busy'});
  first.release();
  const second=acquireLibraryLock(db);
  assert.equal(second.status,'locked');
  second.release();
});

test('잠금을 풀어도 .lock 파일은 남는다',t=>{
  const db=path.join(tempDir(t),'library.sqlite');
  const lock=acquireLibraryLock(db);
  lock.release();
  lock.release();
  assert.equal(fs.existsSync(db+'.lock'),true);
});

test('열 수 없는 위치는 busy가 아닌 error로 구분한다',t=>{
  const db=path.join(tempDir(t),'없는폴더','library.sqlite');
  const r=acquireLibraryLock(db);
  assert.equal(r.status,'error');
  assert.ok(r.error instanceof Error);
});

test('잠금을 잡은 프로세스가 강제 종료되면 다음 잠금이 바로 성공한다',async t=>{
  const db=path.join(tempDir(t),'library.sqlite');
  const code=`const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]+'.lock',{timeout:0});d.exec('BEGIN EXCLUSIVE');console.log('locked');setInterval(()=>{},1000);`;
  const child=spawn(process.execPath,['-e',code,db],{stdio:['ignore','pipe','inherit']});
  t.after(()=>child.kill());
  await new Promise((resolve,reject)=>{
    child.once('error',reject);
    // 자식이 'locked'를 출력하기 전에 끝나면 영원히 기다리지 않고 실패시킨다.
    child.once('exit',code=>reject(new Error('자식 프로세스가 잠금을 잡기 전에 종료됨: '+code)));
    child.stdout.on('data',d=>{if(String(d).includes('locked'))resolve();});
  });
  assert.equal(acquireLibraryLock(db).status,'busy');
  const exited=new Promise(resolve=>child.once('exit',resolve));
  child.kill();
  await exited;
  const after=acquireLibraryLock(db);
  assert.equal(after.status,'locked');
  after.release();
});
