import {command} from './windows-redesign-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';

const folder=await mkdtemp(join(tmpdir(),'scorefolio-update-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:folder,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  app=await electron.launch({args:['.'],env});
  const win=await app.firstWindow();
  win.setDefaultTimeout(4500);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1024,768));
  await win.waitForFunction(()=>innerWidth===1024);
  const errors=[];
  win.on('pageerror',error=>errors.push(error.message));
  const button=(name,scope=win)=>scope.getByRole('button',{name,exact:typeof name==='string'});
  const launcher=win.getByRole('menuitem',{name:/^앱 업데이트/});
  const openUpdate=()=>command(win,'도움말',/^앱 업데이트/);
  const updateLabel=async()=>{
    await button('도움말').click();
    await launcher.getByText('새 버전 있음').waitFor();
    await win.keyboard.press('Escape');
  };
  const update=win.getByRole('dialog',{name:'앱 업데이트',exact:true});
  const notice=win.locator('#update-notice');

  await openUpdate();
  await update.getByText(/설치된 .*앱에서/).waitFor();
  assert.equal(await button('업데이트 확인',update).count(),0);
  await button('닫기',update).click();

  await app.evaluate(({ipcMain,BrowserWindow,dialog})=>{
    const window=BrowserWindow.getAllWindows()[0];
    const data={phase:'idle',currentVersion:'0.1.0',version:null,percent:null,message:'',retryAction:null};
    const send=(phase,fields={})=>{
      const state={...data,phase,version:null,percent:null,message:'',retryAction:null,...fields};
      Object.assign(data,state);
      window.webContents.send('folio:updateChanged',state);
      return state;
    };
    const available={version:'0.2.0'};
    let downloads=0,checks=0;
    const test={send,installedDraft:null,installs:0,rejectDraft:false,installFailure:null};
    globalThis.updateGuiTest=test;
    const saveDraft=ipcMain._invokeHandlers.get('folio:saveDraft');
    const loadDraft=ipcMain._invokeHandlers.get('folio:loadDraft');
    const handlers={
      updateState:()=>({...data}),
      checkUpdate(){
        checks++;
        if(checks===1)return send('error',{message:'연결 실패',retryAction:'checkUpdate'});
        if(checks===2)return send('current',{message:'공개된 버전이 아직 없습니다.'});
        return send('current');
      },
      async downloadUpdate(){
        send('downloading',{...available,percent:37});
        await new Promise(resolve=>{test.finishDownload=resolve;});
        return ++downloads===1?send('error',{...available,message:'다운로드 실패',retryAction:'downloadUpdate'}):send('ready',available);
      },
      installUpdate(event){
        test.installs++;
        test.installedDraft=loadDraft(event);
        if(test.installFailure){
          const retryAction=test.installFailure;
          const message=retryAction==='downloadUpdate'?'설치 파일이 없습니다.':'설치를 시작하지 못했습니다.';
          return send('error',{...available,message,retryAction});
        }
        return send('installing',available);
      },
      saveDraft(event,doc){
        if(test.rejectDraft)throw new Error('초안 저장 실패 테스트');
        return saveDraft(event,doc);
      }
    };
    for(const [name,handler] of Object.entries(handlers)){
      const channel='folio:'+name;
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel,handler);
    }
    dialog.showOpenDialog=()=>new Promise(resolve=>{
      test.closeFilePicker=()=>resolve({canceled:true,filePaths:[]});
    });
  });
  await win.reload();
  await openUpdate();
  await button('업데이트 확인',update).click();
  await update.getByRole('alert').getByText('연결 실패').waitFor();
  await button('다시 시도',update).click();
  await update.getByText('공개된 버전이 아직 없습니다.').waitFor();
  await button('업데이트 확인',update).click();
  await update.getByText(/최신 버전/).waitFor();
  await button('닫기',update).click();

  await app.evaluate(()=>globalThis.updateGuiTest.send('available',{version:'0.2.0'}));
  await notice.getByText(/0\.2\.0/).waitFor();
  await button('새 악보집').click();
  const name=win.getByLabel('악보집 이름',{exact:true});
  await button('악보집 정보').click();
  await name.fill('업데이트 전에 편집');
  await button('나중에',notice).click();
  await notice.waitFor({state:'hidden'});
  await updateLabel();
  await win.reload();
  await updateLabel();
  assert.equal(await notice.isVisible(),false);
  await app.evaluate(()=>globalThis.updateGuiTest.send('available',{version:'0.3.0'}));
  await notice.getByText(/0\.3\.0/).waitFor();
  await app.evaluate(()=>globalThis.updateGuiTest.send('available',{version:'0.2.0'}));
  await notice.waitFor({state:'hidden'});

  await command(win,'파일','백업 및 복원');
  const backup=win.getByRole('dialog',{name:'백업 및 복원',exact:true});
  await button('전체 라이브러리 백업',backup).waitFor();
  await button('닫기',backup).click();

  await openUpdate();
  await button('다운로드',update).click();
  await update.getByRole('progressbar',{name:'다운로드 진행률'}).waitFor();
  assert.equal(await update.getByRole('progressbar').getAttribute('value'),'37');
  await app.evaluate(()=>globalThis.updateGuiTest.finishDownload());
  await update.getByRole('alert').getByText('다운로드 실패').waitFor();
  await win.reload();
  await openUpdate();
  await button('다시 시도',update).click();
  await update.getByRole('progressbar').waitFor();
  await button('닫기',update).click();
  await app.evaluate(()=>globalThis.updateGuiTest.finishDownload());

  await command(win,'파일','파일을 새 곡으로 가져오기');
  await openUpdate();
  await button('재시작하여 설치',update).click();
  await update.getByRole('alert').getByText(/진행 중인 작업/).waitFor();
  assert.equal(await app.evaluate(()=>globalThis.updateGuiTest.installs),0);
  await button('닫기',update).click();
  await app.evaluate(()=>globalThis.updateGuiTest.closeFilePicker());

  await app.evaluate(()=>{globalThis.updateGuiTest.rejectDraft=true;});
  await button('악보집 정보').click();
  await name.fill('최신 변경을 보존할 악보집');
  await win.locator('#status').getByText(/초안 저장 실패/).waitFor();
  await openUpdate();
  await button('재시작하여 설치',update).click();
  await update.getByRole('alert').getByText(/초안 저장/).waitFor();
  assert.equal(await app.evaluate(()=>globalThis.updateGuiTest.installs),0);
  assert.equal((await win.evaluate(()=>window.folio.loadDraft())).title,'업데이트 전에 편집');
  await app.evaluate(()=>{
    globalThis.updateGuiTest.rejectDraft=false;
    globalThis.updateGuiTest.installFailure='downloadUpdate';
  });
  await button('다시 시도',update).click();
  await update.getByRole('alert').getByText('설치 파일이 없습니다.').waitFor();
  const installed=()=>app.evaluate(()=>({
    installs:globalThis.updateGuiTest.installs,draft:globalThis.updateGuiTest.installedDraft
  }));
  assert.equal((await installed()).draft.title,'최신 변경을 보존할 악보집');
  await win.reload();
  await openUpdate();
  await update.getByRole('alert').getByText('설치 파일이 없습니다.').waitFor();
  assert.equal(await button('다운로드',update).count(),0);
  await button('다시 시도',update).click();
  await update.getByRole('progressbar').waitFor();
  await app.evaluate(()=>{
    globalThis.updateGuiTest.installFailure='installUpdate';
    globalThis.updateGuiTest.finishDownload();
  });
  await button('재시작하여 설치',update).click();
  await update.getByRole('alert').getByText('설치를 시작하지 못했습니다.').waitFor();
  await win.reload();
  await openUpdate();
  await button('다운로드',update).waitFor();
  await app.evaluate(()=>{globalThis.updateGuiTest.installFailure=null;});
  await button('다시 시도',update).press('Enter');
  await update.getByText(/재시작 중/).waitFor();
  assert.equal((await installed()).installs,3);
  await win.keyboard.press('Escape');
  assert.equal(await update.isVisible(),true);
  assert.deepEqual(errors,[]);
  console.log('앱 업데이트 Windows GUI 확인 · 알림, 미루기, 수동 확인, 다운로드와 재시도, 초안 보존');
} finally {
  await app?.close();
  await rm(folder,{recursive:true,force:true});
}
