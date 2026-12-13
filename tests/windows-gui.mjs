import {confirmSongSave} from './windows-redesign-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
await access('app/main.mjs');
const temp=await mkdtemp(path.join(tmpdir(),'scorefolio-gui-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:temp,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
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
  assert.equal(await win.evaluate(()=>window.startupFocus),false,'초기화 중에는 새 악보집 버튼에 초점이 가지 않아야 합니다.');
  await win.getByRole('heading',{name:'악보집',exact:true}).waitFor();
  assert.equal(await win.getByRole('searchbox',{name:'악보집 검색',exact:true}).isVisible(),true,
    '앱을 시작하면 전체 악보집에서 바로 검색할 수 있어야 합니다.');
  const button=name=>win.getByRole('button',{name,exact:true});
  const title=win.getByLabel('악보집 이름',{exact:true});
  const home=win.getByRole('navigation').getByRole('button',{name:'악보집',exact:true});
  const books=win.locator('.book-results .book-open');
  const open=name=>button(name+' 열기');
  const saveState=text=>win.locator('.app-status #save-state').getByText(text,{exact:true});
  const status=win.locator('#status');
  await button('새 악보집').click();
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
  await confirmSongSave(win);
  await status.getByText('악보집 저장됨 · 통합 검증 예배').waitFor();
  assert.equal(await title.isVisible(),true,'저장하면 악보집 편집 화면이 유지되어야 합니다.');
  await saveState('저장됨').waitFor();
  assert.equal(await win.evaluate(()=>window.sawSaving),true,'저장 중 상태를 표시해야 합니다.');
  assert.equal(await title.evaluate(input=>document.activeElement===input),true,'Ctrl+S 뒤 입력 포커스를 유지해야 합니다.');

  await button('악보집 목록으로').click();
  await saveState('저장됨').waitFor({state:'hidden'});
  const decision=win.getByRole('dialog',{name:'악보집을 저장할까요?',exact:true});
  assert.equal(await decision.isVisible(),false);
  assert.equal(await button('편집 계속').count(),0);
  await open('통합 검증 예배').click();
  await button('악보집 정보').click();
  assert.equal(await title.inputValue(),'통합 검증 예배');
  await saveState('저장됨').waitFor();
  await title.fill('버릴 변경 사항');
  await status.getByText('초안 자동 저장됨',{exact:true}).waitFor();
  await button('악보집 목록으로').click();
  await decision.getByRole('button',{name:'취소',exact:true}).click();
  assert.equal(await title.inputValue(),'버릴 변경 사항');
  assert.equal((await win.evaluate(()=>window.folio.loadDraft())).title,'버릴 변경 사항');
  await button('곡 라이브러리').click();
  await home.click();
  assert.equal(await title.inputValue(),'버릴 변경 사항');
  await app.evaluate(({ipcMain})=>{
    const handler=ipcMain._invokeHandlers.get('folio:discardDraft');
    let fail=true;
    const gate=new Promise(resolve=>{globalThis.finishDiscard=resolve;});
    ipcMain.removeHandler('folio:discardDraft');
    ipcMain.handle('folio:discardDraft',async(event,id)=>{
      if(fail){fail=false;throw new Error('초안 폐기 실패 재현');}
      await gate;
      return handler(event,id);
    });
  });
  await button('악보집 목록으로').click();
  await decision.getByRole('button',{name:'저장 안 함',exact:true}).click();
  await status.getByText('초안 폐기 실패 재현').waitFor();
  assert.equal(await win.locator('main').evaluate(main=>main.inert),false);
  assert.equal(await title.inputValue(),'버릴 변경 사항');
  assert.equal((await win.evaluate(()=>window.folio.loadDraft())).title,'버릴 변경 사항');
  await button('악보집 목록으로').click();
  // #modal의 close 이벤트는 닫은 뒤 늦게 오므로, 그 이벤트가 올 때 이미 잠겨 있어야 선택 즉시 잠근 것이다.
  await win.evaluate(()=>{window.inertAtClose=new Promise(resolve=>document.addEventListener('close',()=>resolve(document.querySelector('main').inert),{capture:true,once:true}));});
  await decision.getByRole('button',{name:'저장 안 함',exact:true}).click();
  assert.equal(await win.evaluate(()=>window.inertAtClose),true,'저장 안 함을 고른 즉시 편집을 잠가야 합니다.');
  await decision.waitFor({state:'hidden'});
  assert.equal(await win.locator('main').evaluate(main=>main.inert),true,'초안을 버리는 동안에는 편집할 수 없어야 합니다.');
  await title.evaluate(input=>input.focus());
  await win.keyboard.insertText('폐기 중 새 입력');
  assert.equal(await title.inputValue(),'버릴 변경 사항');
  await win.keyboard.press('Control+s');
  await app.evaluate(()=>globalThis.finishDiscard());
  await win.getByRole('heading',{name:'악보집',exact:true}).waitFor();
  assert.equal(await win.locator('main').evaluate(main=>main.inert),false);
  assert.equal((await win.evaluate(()=>window.folio.list())).services[0].title,'통합 검증 예배');
  await open('통합 검증 예배').click();
  await button('악보집 정보').click();
  assert.equal(await title.inputValue(),'통합 검증 예배');
  assert.equal(await win.evaluate(()=>window.folio.loadDraft()),null);
  await title.fill('편집 중인 악보집');
  const db=new DatabaseSync(path.join(temp,'library.sqlite'));
  try {
    db.exec("CREATE TRIGGER simulate_save_failure BEFORE INSERT ON services BEGIN SELECT RAISE(ABORT,'저장 실패 재현'); END");
    await button('악보집 목록으로').click();
    await decision.getByRole('button',{name:'저장',exact:true}).click();
    await saveState('저장 실패').waitFor();
    await status.getByText('저장 실패 재현').waitFor();
    assert.equal(await title.inputValue(),'편집 중인 악보집');
    const persisted=await win.evaluate(async()=>[(await window.folio.list()).services[0].title,(await window.folio.loadDraft()).title]);
    assert.deepEqual(persisted,['통합 검증 예배','편집 중인 악보집']);
    db.exec('DROP TRIGGER simulate_save_failure');
  } finally {db.close();}
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await status.getByText('악보집 저장됨 · 편집 중인 악보집').waitFor();
  await saveState('저장됨').waitFor();
  assert.equal(await title.isVisible(),true,'버튼으로 저장한 뒤에도 악보집 편집 화면이 유지되어야 합니다.');
  assert.equal(await title.inputValue(),'편집 중인 악보집');
  await button('악보집 목록으로').click();
  const renamed=open('편집 중인 악보집');
  await renamed.waitFor();
  assert.equal(await renamed.count(),1);
  await button('새 악보집').click();
  await title.fill('이전 저장본');
  await win.getByLabel('날짜',{exact:true}).fill('2020-01-01');
  await win.locator('#save:enabled').waitFor();
  await title.evaluate(input=>{
    document.getElementById('save').click();
    input.value='지난 예배 악보집';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await win.waitForFunction(async()=>{
    const draft=await window.folio.loadDraft();
    return draft?.title==='지난 예배 악보집'&&(await window.folio.service(draft.id))?.title==='이전 저장본';
  });
  await win.locator('#save:enabled').waitFor();
  await saveState('변경 사항 있음').waitFor();
  assert.equal(await title.inputValue(),'지난 예배 악보집');
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await status.getByText('악보집 저장됨 · 지난 예배 악보집').waitFor();
  await win.reload();
  await books.nth(1).waitFor();
  const names=()=>books.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
  const expectedOrder=['편집 중인 악보집 열기','지난 예배 악보집 열기'];
  assert.deepEqual(await names(),expectedOrder);
  await open('지난 예배 악보집').click();
  await button('악보집 목록으로').click();
  assert.equal(await decision.isVisible(),false);
  assert.deepEqual(await names(),expectedOrder);
  await button('새 악보집').click();
  await title.fill('뒤로가며 저장');
  await button('악보집 목록으로').click();
  await decision.getByRole('button',{name:'저장',exact:true}).click();
  await open('뒤로가며 저장').waitFor();
  assert.equal(await win.evaluate(()=>window.folio.loadDraft()),null);
  await button('새 악보집').click();
  await title.fill('복구할 초안');
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.title==='복구할 초안');
  await win.evaluate(()=>sessionStorage.setItem('simulate-startup-failure','1'));
  await win.reload();
  await win.getByRole('status').filter({hasText:'시작 실패 재현'}).waitFor();
  assert.equal(await win.locator('#create').evaluate(button=>{button.focus();return document.activeElement===button;}),false);
  await win.getByRole('button',{name:'다시 시도',exact:true}).click();
  await button('악보집 정보').click();
  await title.waitFor();
  assert.equal(await title.inputValue(),'복구할 초안');
  assert.deepEqual(errors,[]);
  console.log('Windows 악보집 편집 검증 통과 · Ctrl+S와 버튼 저장, 상태 표시와 실패 후 재시도, 저장 중 편집, 문서 닫기 선택, 초안 자동 복구, 전체 날짜 정렬');
} finally {await app.close();}
