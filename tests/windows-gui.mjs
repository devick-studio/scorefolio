import assert from 'node:assert/strict';
import {mkdtemp,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
await access('app/main.mjs');
const temp=await mkdtemp(path.join(tmpdir(),'scorefolio-gui-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:temp};
delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({args:['.'],env,timeout:30000});
try {
  const win=await app.firstWindow();
  const errors=[];
  win.on('pageerror', err=>errors.push(err.message));
  await win.getByRole('heading',{name:'콘티',exact:true}).waitFor();
  await win.getByRole('button',{name:'새 콘티',exact:true}).waitFor();
  await win.getByRole('button',{name:'첫 콘티 만들기',exact:true}).click();
  await win.getByLabel('콘티 이름',{exact:true}).fill('통합 검증 예배');
  await win.getByRole('button',{name:'콘티 저장',exact:true}).click();
  await win.getByRole('button',{name:'인도 이력',exact:true}).click();
  await win.getByText('통합 검증 예배',{exact:true}).first().waitFor();
  assert.deepEqual(errors,[]);
  console.log('실제 Windows 창에서 콘티 생성·저장·이력 조회 통과');
} finally {await app.close();}
