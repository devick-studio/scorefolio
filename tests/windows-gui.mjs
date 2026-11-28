import assert from 'node:assert/strict';
import {mkdtemp,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
await access('app/main.mjs');
const temp=await mkdtemp(path.join(tmpdir(),'scorefolio-gui-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:temp};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
try {
  const win=await app.firstWindow();
  win.setDefaultTimeout(8000);
  await win.locator('#status').filter({hasText:'준비됨'}).waitFor();
  const errors=[];
  win.on('pageerror', err=>errors.push(err.message));
  await win.addInitScript(()=>{
    const load=FontFace.prototype.load;
    FontFace.prototype.load=function(...args){
      const button=document.getElementById('create');
      if(button && window.startupFocus===undefined){
        button.focus();
        window.startupFocus=document.activeElement===button;
      }
      if(sessionStorage.getItem('simulate-startup-failure')){
        sessionStorage.removeItem('simulate-startup-failure');
        return Promise.reject(new Error('시작 실패 재현'));
      }
      return load.apply(this,args);
    };
  });
  await win.reload();
  assert.equal(await win.evaluate(()=>window.startupFocus),false,'초기화 중에는 새 콘티 버튼에 포커스가 가지 않아야 합니다.');
  await win.getByRole('heading',{name:'콘티',exact:true}).waitFor();
  await win.getByRole('button',{name:'새 콘티',exact:true}).click();
  await win.getByLabel('콘티 이름',{exact:true}).fill('통합 검증 예배');
  await win.keyboard.press('Control+s');
  const home=win.locator('#service-home');
  await home.getByRole('heading',{name:'통합 검증 예배',exact:true}).waitFor({timeout:3000});
  assert.equal(await win.getByLabel('콘티 이름',{exact:true}).isVisible(),false);
  await home.getByRole('button',{name:'다시 열기',exact:true}).click();
  assert.equal(await win.getByLabel('콘티 이름',{exact:true}).inputValue(),'통합 검증 예배');
  await win.getByLabel('콘티 이름',{exact:true}).fill('편집 중인 콘티');
  await win.getByRole('button',{name:'콘티',exact:true}).click();
  await home.getByRole('button',{name:'편집 계속',exact:true}).click();
  assert.equal(await win.getByLabel('콘티 이름',{exact:true}).inputValue(),'편집 중인 콘티');
  await win.getByRole('button',{name:'콘티 저장',exact:true}).click();
  await home.getByRole('heading',{name:'편집 중인 콘티',exact:true}).waitFor();
  assert.equal(await home.locator('#service-recent').getByRole('button',{name:'편집 중인 콘티',exact:true}).count(),1);
  await home.getByRole('button',{name:'콘티 탐색',exact:true}).click();
  await win.locator('#services').getByRole('heading',{name:'편집 중인 콘티',exact:true}).waitFor();
  await win.getByRole('button',{name:'새 콘티',exact:true}).click();
  await win.getByLabel('콘티 이름',{exact:true}).fill('지난 예배 콘티');
  await win.getByLabel('날짜',{exact:true}).fill('2020-01-01');
  await win.getByRole('button',{name:'콘티 저장',exact:true}).click();
  await home.getByRole('heading',{name:'지난 예배 콘티',exact:true}).waitFor();
  await win.reload();
  const recent=home.locator('#service-recent').getByRole('button');
  await recent.nth(1).waitFor();
  assert.deepEqual(await recent.allTextContents(),['지난 예배 콘티','편집 중인 콘티']);
  await recent.nth(1).click();
  await win.getByRole('button',{name:'콘티',exact:true}).click();
  assert.deepEqual(await recent.allTextContents(),['편집 중인 콘티','지난 예배 콘티']);
  await win.getByRole('button',{name:'새 콘티',exact:true}).click();
  await win.getByLabel('콘티 이름',{exact:true}).fill('복구할 초안');
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.title==='복구할 초안');
  await win.evaluate(()=>sessionStorage.setItem('simulate-startup-failure','1'));
  await win.reload();
  await win.getByRole('status').filter({hasText:'시작 실패 재현'}).waitFor();
  assert.equal(await win.locator('#create').evaluate(button=>{button.focus();return document.activeElement===button;}),false);
  await win.getByRole('button',{name:'다시 시도',exact:true}).click();
  await win.getByLabel('콘티 이름',{exact:true}).waitFor();
  assert.equal(await win.getByLabel('콘티 이름',{exact:true}).inputValue(),'복구할 초안');
  assert.deepEqual(errors,[]);
  console.log('Windows 콘티 홈 검증 통과 · Ctrl+S와 버튼 저장, 다시 열기, 편집 계속, 최근 콘티 순서와 이력 탐색');
} finally {await app.close();}
