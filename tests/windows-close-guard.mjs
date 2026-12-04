import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';
import {outline} from './windows-redesign-helpers.mjs';

const folder=await mkdtemp(join(tmpdir(),'scorefolio-close-guard-'));
// 창 닫기 확인 자체를 검증하므로 다른 GUI 스크립트와 달리 SCOREFOLIO_TEST_ALLOW_QUIT을 넣지 않는다.
const env={...process.env,SCOREFOLIO_DATA_DIR:folder};
delete env.ELECTRON_RUN_AS_NODE;
delete env.SCOREFOLIO_TEST_ALLOW_QUIT;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const launched=[];
const kept='닫기 전 입력',dropped='버릴 입력';

async function launch(){
  const app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
  const child=app.process();
  const exited=child.exitCode!==null?Promise.resolve():new Promise(resolve=>child.once('exit',resolve));
  launched.push(child);
  const win=await app.firstWindow();
  win.setDefaultTimeout(8000);
  await win.locator('#status').filter({hasText:'준비됨'}).waitFor();
  const button=name=>win.getByRole('button',{name,exact:true});
  const prompt=win.getByRole('dialog',{name:'악보집을 저장할까요?',exact:true});
  return {app,win,exited,button,prompt,alive:()=>child.exitCode===null};
}
// 사용자가 창 닫기 단추를 누른 것과 같은 BrowserWindow.close()를 요청한다.
const requestClose=app=>app.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0]?.close();}).catch(()=>{});
function within(promise,ms,message){
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),ms);})]).finally(()=>clearTimeout(timer));
}
async function typeText(win,button,text){
  await button('텍스트').click();
  await win.locator('.score-editor__art').click({position:{x:20,y:25}});
  // 입력을 확정하지 않은 채로 닫기를 요청해야 하므로 Ctrl+Enter를 누르지 않는다.
  await win.getByRole('textbox',{name:'악보 텍스트',exact:true}).fill(text);
}
const pageTexts=document=>(document?.pages??[]).flatMap(page=>page.items.filter(item=>item.kind==='text').map(item=>item.text));
async function savedBook(win){
  return win.evaluate(async()=>{
    const {services}=await window.folio.list();
    return services.length===1?window.folio.service(services[0].id):{count:services.length};
  });
}

try {
  let session=await launch();
  {
    const {app,win,button,prompt,alive}=session;
    await button('새 악보집').click();
    await outline(win,'곡 순서');
    await button('곡 추가').click();
    await win.getByRole('dialog',{name:'곡 추가',exact:true}).getByRole('button',{name:'빈 곡 추가',exact:true}).click();
    await typeText(win,button,kept);

    // (a) 입력 중에 창을 닫으면 저장 여부를 묻는다.
    await requestClose(app);
    await prompt.waitFor();

    // (e) 확인 대화상자가 떠 있는 동안 다시 닫기를 요청해도 같은 대화상자 하나만 유지한다.
    await win.locator('#modal-heading').evaluate(node=>{node.dataset.probe='first';});
    await requestClose(app);
    await win.waitForTimeout(1000);
    assert.equal(alive(),true,'두 번째 닫기 요청으로 앱이 종료되면 안 됩니다.');
    assert.equal(await win.getByRole('dialog').count(),1);
    assert.equal(await win.locator('#modal-heading[data-probe=first]').count(),1,'두 번째 닫기 요청이 확인 대화상자를 다시 그리면 안 됩니다.');

    // (b) 취소하면 창이 열린 채 입력한 텍스트가 페이지 항목으로 남는다.
    await prompt.getByRole('button',{name:'취소',exact:true}).click();
    await prompt.waitFor({state:'hidden'});
    await win.waitForTimeout(1000);
    assert.equal(alive(),true,'취소하면 앱이 계속 실행되어야 합니다.');
    await win.locator('.score-editor__art').getByText(kept,{exact:true}).waitFor();
    await win.waitForFunction(async text=>{
      const draft=await window.folio.loadDraft();
      return (draft?.pages??[]).some(page=>page.items.some(item=>item.kind==='text'&&item.text===text));
    },kept);

    // (c) 다시 닫고 저장하면 앱이 종료되고 저장한 악보집에 텍스트가 남는다.
    await requestClose(app);
    await prompt.waitFor();
    await prompt.getByRole('button',{name:'저장',exact:true}).click();
    await within(session.exited,15000,'저장을 고른 뒤 앱이 종료되어야 합니다.');
  }

  session=await launch();
  {
    const {app,win,button,prompt}=session;
    assert.deepEqual(pageTexts(await savedBook(win)),[kept]);
    assert.equal(await win.evaluate(()=>window.folio.loadDraft()),null,'저장한 뒤에는 초안이 남지 않아야 합니다.');

    // (d) 저장 안 함을 고르면 종료되고 다시 실행해도 초안을 복구하지 않는다.
    await win.locator('.book-results .book-open').first().click();
    await typeText(win,button,dropped);
    await requestClose(app);
    await prompt.waitFor();
    await prompt.getByRole('button',{name:'저장 안 함',exact:true}).click();
    await within(session.exited,15000,'저장 안 함을 고른 뒤 앱이 종료되어야 합니다.');
  }

  session=await launch();
  {
    const {app,win}=session;
    assert.equal(await win.evaluate(()=>window.folio.loadDraft()),null,'저장 안 함을 고르면 초안을 지워야 합니다.');
    assert.deepEqual(pageTexts(await savedBook(win)),[kept]);

    // (f) 변경이 없으면 묻지 않고 바로 종료한다.
    await win.locator('.book-results .book-open').first().click();
    await win.locator('.score-editor__art').getByText(kept,{exact:true}).waitFor();
    await requestClose(app);
    await within(session.exited,5000,'변경이 없으면 바로 종료되어야 합니다.');
  }

  session=await launch();
  {
    const {app,win,button,prompt,alive}=session;
    // 렌더러의 응답만 기록하고 창은 닫지 않는다. 원래 처리기에 거절로 넘겨 다음 닫기 요청을 받을 수 있게 한다.
    await app.evaluate(({ipcMain})=>{
      const answer=ipcMain._invokeHandlers.get('folio:answerClose');
      globalThis.closeAnswers=[];
      ipcMain.removeHandler('folio:answerClose');
      ipcMain.handle('folio:answerClose',(event,allow)=>{globalThis.closeAnswers.push(allow);return answer(event,false);});
    });
    const answers=()=>app.evaluate(()=>globalThis.closeAnswers);
    async function answered(count){
      for(let i=0;i<50&&(await answers()).length<count;i++)await win.waitForTimeout(100);
      return answers();
    }

    // (g) 변경 없는 문서를 닫을 때 목록을 그리지 않고 허용으로 응답한다.
    await win.locator('.book-results .book-open').first().click();
    await win.locator('.score-editor__art').getByText(kept,{exact:true}).waitFor();
    await requestClose(app);
    assert.deepEqual(await answered(1),[true]);
    assert.equal(await win.locator('#workspace').isVisible(),true,'닫기를 허용해도 편집 화면을 유지합니다.');
    assert.equal(await win.locator('#service-home').isHidden(),true,'닫히기 직전에 악보집 목록을 그리지 않습니다.');

    // (h) 저장 확인을 Esc로 닫으면 문서와 편집 가능 상태를 유지한다.
    await typeText(win,button,dropped);
    await requestClose(app);
    await prompt.waitFor();
    await win.keyboard.press('Escape');
    await prompt.waitFor({state:'hidden'});
    assert.deepEqual(await answered(2),[true,false]);
    assert.equal(await win.evaluate(()=>document.querySelector('main').inert),false);
    assert.equal(alive(),true);
    await win.locator('.score-editor__art').getByText(dropped,{exact:true}).waitFor();

    // (i) 다른 흐름이 저장 안 함을 처리하는 중의 닫기 요청은 안내를 남긴다.
    await app.evaluate(({ipcMain})=>{
      const discard=ipcMain._invokeHandlers.get('folio:discardDraft');
      ipcMain.removeHandler('folio:discardDraft');
      ipcMain.handle('folio:discardDraft',async(...args)=>{
        await new Promise(resolve=>{globalThis.releaseDiscard=resolve;});
        return discard(...args);
      });
    });
    await button('악보집 목록으로').click();
    await prompt.getByRole('button',{name:'저장 안 함',exact:true}).click();
    await requestClose(app);
    await win.locator('#status').filter({hasText:'진행 중인 작업이 끝난 뒤 다시 닫으세요.'}).waitFor();
    assert.deepEqual(await answered(3),[true,false,false]);
    assert.equal(alive(),true);
    for(let i=0;i<50&&!await app.evaluate(()=>Boolean(globalThis.releaseDiscard));i++)await win.waitForTimeout(100);
    await app.evaluate(()=>globalThis.releaseDiscard());
    await win.locator('.book-results .book-open').first().waitFor();
    assert.equal(alive(),true);
    // 같은 데이터 폴더의 단일 인스턴스 잠금을 풀기 위해 이전 앱을 닫는다.
    await app.evaluate(({app:electronApp})=>electronApp.exit(0)).catch(()=>{});
    await within(session.exited,10000,'이전 앱이 종료되어야 합니다.');
  }

  session=await launch();
  {
    const {app,exited}=session;
    // 중단된 렌더러는 확인에 답할 수 없으므로 저장 확인 없이 바로 닫혀야 한다.
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
    for(let i=0;i<50&&!await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.isCrashed());i++)await new Promise(r=>setTimeout(r,100));
    await requestClose(app);
    await within(exited,3000,'중단된 창이 바로 닫혀야 합니다');
  }

  session=await launch();
  {
    const {app,win,exited}=session;
    // 렌더러가 멈춰 수신 확인을 못 보내면 10초 뒤 강제로 닫는다.
    await win.evaluate(()=>{setTimeout(()=>{const e=Date.now()+15000;while(Date.now()<e);},0);});
    await new Promise(r=>setTimeout(r,300));
    const started=Date.now();
    await requestClose(app);
    await within(exited,15000,'수신 확인이 없으면 창이 닫혀야 합니다');
    const elapsed=Date.now()-started;
    assert.ok(elapsed>=9500&&elapsed<=13000,'10초 뒤 닫혀야 합니다: '+elapsed+'ms');
  }
  console.log('Windows 창 닫기 보호 검증 통과 · 입력 확정 후 저장 확인, 중복 요청 무시, 취소·저장·저장 안 함, 변경 없을 때 바로 종료, 목록 미표시, Esc 취소, 진행 중 닫기 안내, 중단된 렌더러 즉시 닫기, 수신 확인 없을 때 10초 뒤 닫기');
} finally {
  // 닫기 확인이 남아 app.close()가 끝나지 않을 수 있으므로 남은 프로세스는 강제로 정리한다.
  for(const child of launched)if(child.exitCode===null)spawnSync('taskkill',['/pid',String(child.pid),'/T','/F']);
  await rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
