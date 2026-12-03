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
  console.log('Windows 창 닫기 보호 검증 통과 · 입력 확정 후 저장 확인, 중복 요청 무시, 취소·저장·저장 안 함, 변경 없을 때 바로 종료');
} finally {
  // 닫기 확인이 남아 app.close()가 끝나지 않을 수 있으므로 남은 프로세스는 강제로 정리한다.
  for(const child of launched)if(child.exitCode===null)spawnSync('taskkill',['/pid',String(child.pid),'/T','/F']);
  await rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
