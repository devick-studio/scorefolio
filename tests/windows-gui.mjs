import assert from 'node:assert/strict';
import {mkdtemp,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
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
  const button=name=>win.getByRole('button',{name,exact:true});
  const title=win.getByLabel('콘티 이름',{exact:true});
  const home=win.locator('#service-home');
  const recent=home.locator('#service-recent').getByRole('button');
  const saveState=text=>win.locator('header #save-state').getByText(text,{exact:true});
  const status=win.locator('#status');
  await button('새 콘티').click();
  await title.fill('통합 검증 예배');
  await saveState('변경 사항 있음').waitFor();
  await win.evaluate(()=>{
    const state=document.getElementById('save-state');
    const observer=new MutationObserver(()=>{
      if(state.textContent.trim()==='저장 중…'){
        window.sawSaving=true;
        observer.disconnect();
      }
    });
    observer.observe(state,{childList:true,characterData:true,subtree:true});
  });
  await win.keyboard.press('Control+s');
  await status.getByText('콘티 저장됨 · 통합 검증 예배',{exact:true}).waitFor();
  assert.equal(await home.isVisible(),false,'저장하면 콘티 편집 화면이 유지되어야 합니다.');
  await saveState('저장됨').waitFor();
  assert.equal(await win.evaluate(()=>window.sawSaving),true,'저장 중 상태를 표시해야 합니다.');
  assert.equal(await title.evaluate(input=>document.activeElement===input),true,'Ctrl+S 뒤 입력 포커스를 유지해야 합니다.');

  await button('콘티').click();
  await saveState('저장됨').waitFor({state:'hidden'});
  await home.locator('#service-recent').getByRole('button',{name:'통합 검증 예배',exact:true}).click();
  assert.equal(await title.inputValue(),'통합 검증 예배');
  await saveState('저장됨').waitFor();
  await title.fill('편집 중인 콘티');
  await saveState('변경 사항 있음').waitFor();
  await button('콘티').click();
  await home.getByRole('button',{name:'편집 계속',exact:true}).click();
  assert.equal(await title.inputValue(),'편집 중인 콘티');
  await saveState('변경 사항 있음').waitFor();

  const db=new DatabaseSync(path.join(temp,'library.sqlite'));
  try {
    db.exec("CREATE TRIGGER simulate_save_failure BEFORE INSERT ON services BEGIN SELECT RAISE(ABORT,'저장 실패 재현'); END");
    await button('콘티 저장').click();
    await saveState('저장 실패').waitFor();
    await status.getByText('저장 실패 재현').waitFor();
    assert.equal(await title.inputValue(),'편집 중인 콘티');
    const persisted=await win.evaluate(async()=>[(await window.folio.list()).services[0].title,(await window.folio.loadDraft()).title]);
    assert.deepEqual(persisted,['통합 검증 예배','편집 중인 콘티']);
    db.exec('DROP TRIGGER simulate_save_failure');
  } finally {db.close();}
  await button('콘티 저장').click();
  await status.getByText('콘티 저장됨 · 편집 중인 콘티',{exact:true}).waitFor();
  await saveState('저장됨').waitFor();
  assert.equal(await home.isVisible(),false,'버튼으로 저장한 뒤에도 콘티 편집 화면이 유지되어야 합니다.');
  assert.equal(await title.inputValue(),'편집 중인 콘티');
  await button('콘티').click();
  const renamed=home.locator('#service-recent').getByRole('button',{name:'편집 중인 콘티',exact:true});
  await renamed.waitFor();
  assert.equal(await renamed.count(),1);
  await home.getByRole('button',{name:'콘티 탐색',exact:true}).click();
  await win.locator('#services').getByRole('heading',{name:'편집 중인 콘티',exact:true}).waitFor();
  await button('새 콘티').click();
  await title.fill('이전 저장본');
  await win.getByLabel('날짜',{exact:true}).fill('2020-01-01');
  await win.locator('#save:enabled').waitFor();
  await title.evaluate(input=>{
    document.getElementById('save').click();
    input.value='지난 예배 콘티';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await win.waitForFunction(async()=>{
    const draft=await window.folio.loadDraft();
    return draft?.title==='지난 예배 콘티'&&(await window.folio.service(draft.id))?.title==='이전 저장본';
  });
  await win.locator('#save:enabled').waitFor();
  await saveState('변경 사항 있음').waitFor();
  assert.equal(await title.inputValue(),'지난 예배 콘티');
  await button('콘티 저장').click();
  await status.getByText('콘티 저장됨 · 지난 예배 콘티',{exact:true}).waitFor();
  await win.reload();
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
  console.log('Windows 콘티 편집 검증 통과 · Ctrl+S와 버튼 저장, 상태 표시와 실패 후 재시도, 저장 중 편집, 편집 계속, 최근 콘티와 이력 탐색');
} finally {await app.close();}
