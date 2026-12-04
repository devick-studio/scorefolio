import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {PDFDocument} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {attachVersion,createEntry,newService,sourcePages} from '../domain/document.mjs';
import {Store} from '../domain/store.mjs';
import {command,outline} from './windows-redesign-helpers.mjs';

// 라이브러리 곡 다섯 개(같은 곡의 두 버전 포함), 폴더 하나, 휴지통 곡 두 개와 악보집 둘을 만든다.
// 「주일 악보집」은 마킹한 저녁 찬양, 아침 찬양, 마킹 없는 저녁 찬양 순서로 담는다.
async function fixture(folder){
  const store=new Store(join(folder,'library.sqlite'));
  try {
    const size={width:480,height:620};
    async function arrangement(title,label,pageCount){
      const pdf=await PDFDocument.create();
      for(let i=0;i<pageCount;i++)pdf.addPage([size.width,size.height]).drawText('Score '+(i+1),{x:30,y:560-pageCount*20});
      const asset=store.putAsset(await pdf.save(),'application/pdf');
      const entry={...createEntry(title,asset.id),label};
      const doc=newService();
      doc.entries=[entry];doc.pages=sourcePages(entry,Array(pageCount).fill(size));
      return store.saveArrangement(doc,entry.id).entries[0];
    }
    const basic=await arrangement('저녁 찬양','기본 버전',1);
    const choir=await arrangement('저녁 찬양','합창 버전',2);
    const plain=await arrangement('아침 찬양','기본 버전',1);
    const purge=await arrangement('지울 곡','기본 버전',1);
    const empty=await arrangement('비울 곡','기본 버전',1);
    const {songs}=store.list();
    const version=id=>songs.flatMap(song=>song.arrangements).flatMap(group=>group.versions).find(item=>item.id===id);
    const choirFolder=store.createFolder('합창단');
    const book={...newService(),title:'주일 악보집',folderId:choirFolder.id};
    const marked=attachVersion(book,version(basic.versionId));
    attachVersion(book,version(plain.versionId));
    attachVersion(book,version(basic.versionId));
    const page=book.pages.find(item=>item.items.some(score=>score.entryId===marked.id));
    page.items.push({id:crypto.randomUUID(),kind:'highlight',points:[[0.15,0.23],[0.48,0.23]],
      parentId:page.items[0].id,color:'#fff000',size:14,opacity:.4});
    const other={...newService(),title:'다른 악보집'};
    attachVersion(other,version(plain.versionId));
    const saved=store.saveService(book);
    store.saveService(other);
    store.updateSong(purge.songId,{deleted:true});
    store.updateSong(empty.songId,{deleted:true});
    return {book:saved,choirFolder,choir:version(choir.versionId)};
  } finally {store.close();}
}

async function withApp(run){
  const folder=await mkdtemp(join(tmpdir(),'scorefolio-safety-'));
  const env={...process.env,SCOREFOLIO_DATA_DIR:folder,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath=process.env.SCOREFOLIO_TEST_EXE;
  let app;
  try {
    const data=await fixture(folder);
    app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
    const win=await app.firstWindow();
    win.setDefaultTimeout(8000);
    const errors=[],nativeDialogs=[];
    win.on('pageerror',error=>errors.push(error.message));
    win.on('dialog',dialog=>{nativeDialogs.push(dialog.message());return dialog.dismiss();});
    await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
    const button=name=>win.getByRole('button',{name,exact:true});
    const menuItem=name=>win.getByRole('menuitem',{name,exact:true});
    const focused=locator=>locator.evaluate(node=>node===document.activeElement);
    await run({app,win,folder,button,menuItem,focused,...data});
    assert.deepEqual(nativeDialogs,[],'네이티브 대화상자를 쓰지 않습니다.');
    assert.deepEqual(errors,[]);
  } finally {
    await app?.close();
    await rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}

test('컨텍스트 메뉴 다섯 곳이 Shift+F10으로 열리고 Esc·Tab으로 닫히면 호출 위치로 초점이 돌아온다',()=>withApp(async ({win,button,menuItem,focused,book})=>{
  const menu=name=>win.getByRole('menu',{name,exact:true});
  async function check(origin,name,first){
    await origin.press('Shift+F10');
    await menu(name).waitFor();
    assert.equal(await focused(menuItem(first)),true,name+' 첫 항목에 초점을 둡니다.');
    await win.keyboard.press('ArrowDown');
    assert.equal(await focused(menuItem(first)),false);
    await win.keyboard.press('Escape');
    await menu(name).waitFor({state:'hidden'});
    assert.equal(await focused(origin),true,name+' Esc 뒤 초점');
    await origin.press('Shift+F10');
    await menu(name).waitFor();
    await win.keyboard.press('Tab');
    await menu(name).waitFor({state:'hidden'});
    assert.equal(await focused(origin),true,name+' Tab 뒤 초점');
  }
  const folderRow=win.getByRole('group',{name:'폴더',exact:true}).getByRole('button',{name:'합창단',exact:true});
  await check(folderRow,'합창단 폴더 작업','이름 변경');
  await button(book.title+' 열기').click();
  await outline(win,'곡 순서');
  await check(button('1. 저녁 찬양'),'곡 작업','이름 변경');
  await outline(win,'페이지');
  await check(win.locator('#pages [data-page-id]').first(),'페이지 작업','앞에 새 페이지');
  await button('곡 라이브러리').click();
  await check(button('곡 선택 저녁 찬양'),'라이브러리 곡 작업','곡 이름 변경');

  // 앱 메뉴도 같은 방향키·Esc·Tab 규칙을 따른다.
  const search=win.getByRole('searchbox',{name:'곡 검색',exact:true});
  const fileMenu=win.locator('#app-menu').getByRole('button',{name:'파일',exact:true});
  await search.focus();
  await fileMenu.click();
  await menu('파일').waitFor();
  await win.keyboard.press('End');
  assert.equal(await focused(menuItem('백업 및 복원')),true);
  await win.keyboard.press('Escape');
  await menu('파일').waitFor({state:'hidden'});
  assert.equal(await focused(search),true);
  await fileMenu.click();
  await menu('파일').waitFor();
  await win.keyboard.press('Tab');
  await menu('파일').waitFor({state:'hidden'});
  assert.equal(await focused(search),true);
}));

test('더보기 버튼은 같은 16px 점 세 개 아이콘을 쓰고 사용자 폴더 행에 폴더 작업 버튼을 둔다',()=>withApp(async ({win,button,focused,book})=>{
  const folders=win.getByRole('group',{name:'폴더',exact:true});
  const folderMore=folders.getByRole('button',{name:'「합창단」 폴더 작업',exact:true});
  assert.equal(await folders.getByRole('button',{name:'「미분류」 폴더 작업',exact:true}).count(),0);
  assert.equal(await folderMore.isVisible(),false,'선택하지 않은 폴더는 가리킬 때만 더보기를 표시합니다.');
  await folders.getByRole('button',{name:'합창단',exact:true}).hover();
  await folderMore.waitFor();
  await folders.getByRole('button',{name:'전체 악보집',exact:true}).hover();
  await folderMore.waitFor({state:'hidden'});
  await folders.getByRole('button',{name:'합창단',exact:true}).click();
  await button('조건 해제').hover();
  await folderMore.waitFor();
  const box=await folderMore.boundingBox();
  assert.deepEqual([box.width,box.height],[28,28]);
  await folderMore.click();
  await win.getByRole('menu',{name:'합창단 폴더 작업',exact:true}).waitFor();
  await win.keyboard.press('Escape');
  assert.equal(await focused(folderMore),true);

  await button(book.title+' 열기').click();
  await outline(win,'곡 순서');
  const markup=async control=>control.locator('svg').evaluate(icon=>{
    const {width,height}=icon.getBoundingClientRect();
    return {html:icon.outerHTML.replace(/ class="[^"]*"/,''),width,height,fill:getComputedStyle(icon.querySelector('circle')).fill,color:getComputedStyle(icon).color};
  });
  const song=await markup(button('저녁 찬양 더보기').first());
  assert.equal(song.width,16);assert.equal(song.height,16);
  assert.equal(song.fill,song.color,'아이콘은 currentColor로 그립니다.');
  await button('곡 라이브러리').click();
  for(const name of ['곡 작업','버전 작업'])assert.equal((await markup(button(name))).html,song.html,name);
  await button('악보집').click();
  await button('악보집 목록으로').click();
  assert.equal((await markup(button(book.title+' 더보기'))).html,song.html);
  await folders.getByRole('button',{name:'합창단',exact:true}).click();
  assert.equal((await markup(folderMore)).html,song.html);
}));

test('휴지통 비우기와 영구 삭제는 앱 확인 대화상자를 쓴다',()=>withApp(async ({win,button})=>{
  await button('곡 라이브러리').click();
  await button('휴지통').click();
  const purge=win.locator('.library-trash-item').filter({hasText:'지울 곡'}).getByRole('button',{name:'영구 삭제',exact:true});
  await purge.click();
  const confirmPurge=win.getByRole('dialog',{name:'「지울 곡」을(를) 영구 삭제할까요?',exact:true});
  await confirmPurge.waitFor();
  assert.equal(await confirmPurge.getByRole('button',{name:'취소',exact:true}).evaluate(node=>node===document.activeElement),true,'처음 초점은 취소입니다.');
  assert.deepEqual(await confirmPurge.getByRole('button').allTextContents(),['취소','영구 삭제']);
  assert.match(await confirmPurge.innerText(),/되돌릴 수 없습니다/);
  const danger=confirmPurge.getByRole('button',{name:'영구 삭제',exact:true});
  assert.equal(await danger.evaluate(node=>node.classList.contains('danger-fill')),true,'되돌릴 수 없는 동작은 채운 Danger 버튼입니다.');
  const colors=await danger.evaluate(node=>{
    const style=getComputedStyle(node),root=getComputedStyle(document.documentElement);
    return {background:style.backgroundColor,color:style.color,danger:root.getPropertyValue('--danger').trim(),error:root.getPropertyValue('--error').trim()};
  });
  assert.equal(colors.danger,colors.error);
  assert.equal(colors.color,'rgb(255, 255, 255)');
  await win.keyboard.press('Escape');
  await confirmPurge.waitFor({state:'hidden'});
  assert.equal(await purge.evaluate(node=>node===document.activeElement),true);
  assert.equal(await win.locator('.library-trash-item').count(),2);
  await purge.click();
  await confirmPurge.getByRole('button',{name:'영구 삭제',exact:true}).click();
  await win.locator('.library-trash-item').filter({hasText:'지울 곡'}).waitFor({state:'detached'});

  await button('휴지통 비우기').click();
  const confirmEmpty=win.getByRole('dialog',{name:'휴지통을 비울까요?',exact:true});
  await confirmEmpty.getByRole('button',{name:'취소',exact:true}).click();
  assert.equal(await win.locator('.library-trash-item').count(),1);
  await button('휴지통 비우기').click();
  await confirmEmpty.getByRole('button',{name:'휴지통 비우기',exact:true}).click();
  await win.getByText('휴지통이 비어 있습니다.',{exact:true}).waitFor();
}));

const undoNotice=win=>win.locator('#undo-notice');
const undoButton=win=>undoNotice(win).getByRole('button',{name:'되돌리기',exact:true});
const statusText=win=>win.locator('#status').textContent();
const showStatus=(win,text,error)=>win.evaluate(async([text,error])=>(await import(new URL('controls.mjs',location.href).href)).status(text,error),[text,error]);
const undoTokens=folder=>{
  const db=new DatabaseSync(join(folder,'library.sqlite'),{readOnly:true});
  try {return db.prepare("SELECT token FROM pending_imports WHERE token LIKE 'undo-book:%'").all().map(row=>row.token);}
  finally {db.close();}
};
const savedBook=async(win,id)=>{
  const record=await win.evaluate(id=>window.folio.service(id),id);
  return record&&{title:record.title,folderId:record.folderId,entries:record.entries.map(entry=>entry.id),pages:record.pages};
};
async function deleteBook(win,button,title){
  await button(title+' 더보기').click();
  await button('악보집 삭제').click();
  const confirm=win.getByRole('dialog',{name:new RegExp('「([^」]+ · )?'+title+'」 악보집을 삭제할까요\\?$')});
  await confirm.waitFor();
  return confirm;
}

test('악보집 삭제는 앱 대화상자로 확인하고 되돌리기 알림·Ctrl+Z·편집 메뉴로 저장본을 복구한다',()=>withApp(async ({win,folder,button,focused,book,choirFolder})=>{
  const open=name=>button(name+' 열기');
  const before=await savedBook(win,book.id);
  const assets=new Set(book.pages.flatMap(page=>page.items).filter(item=>item.kind==='score').map(item=>item.assetId));
  const confirm=await deleteBook(win,button,book.title);
  assert.equal(await confirm.locator('p').textContent(),'곡 라이브러리의 악보는 보존됩니다. 삭제한 뒤 화면 아래쪽의 되돌리기 또는 편집 > 실행 취소(Ctrl+Z)로 복구할 수 있습니다.');
  assert.deepEqual(await confirm.getByRole('button').allTextContents(),['취소','삭제']);
  assert.equal(await focused(confirm.getByRole('button',{name:'취소',exact:true})),true);
  assert.equal(await confirm.getByRole('button',{name:'삭제',exact:true}).evaluate(node=>node.classList.contains('primary')),true,'되돌릴 수 있는 삭제는 Primary 버튼입니다.');
  await confirm.getByRole('button',{name:'취소',exact:true}).click();
  await confirm.waitFor({state:'hidden'});
  assert.deepEqual(await savedBook(win,book.id),before);

  const remove=async()=>{
    await (await deleteBook(win,button,book.title)).getByRole('button',{name:'삭제',exact:true}).click();
    await open(book.title).waitFor({state:'hidden'});
  };
  await remove();
  await undoNotice(win).getByText(/^「([^」]+ · )?주일 악보집」 악보집을 삭제했습니다\.$/).waitFor();
  assert.ok((await undoButton(win).boundingBox()).height>=24,'되돌리기 버튼 높이는 24px 이상입니다.');
  assert.equal(await savedBook(win,book.id),null);
  assert.deepEqual(undoTokens(folder).sort(),[...assets].map(id=>'undo-book:'+book.id+':'+id).sort(),'원본마다 보류 토큰을 둡니다.');
  await showStatus(win,'다른 작업 완료',false);
  assert.equal(await statusText(win),'다른 작업 완료');
  assert.equal(await undoButton(win).isVisible(),true,'다른 상태 메시지가 와도 알림은 남습니다.');
  await undoButton(win).click();
  await open(book.title).waitFor();
  await undoNotice(win).waitFor({state:'hidden'});
  assert.deepEqual(await savedBook(win,book.id),before);
  assert.deepEqual(undoTokens(folder),[]);
  await open(book.title).click();
  assert.equal(await win.locator('#pages [data-page-id]').count(),before.pages.length);
  await button('악보집 목록으로').click();

  // 입력 요소의 Ctrl+Z는 입력의 실행 취소로 남고, 목록에서는 삭제를 되돌린다.
  await remove();
  await win.getByRole('searchbox',{name:'악보집 검색',exact:true}).press('Control+z');
  assert.equal(await open(book.title).count(),0);
  await open('다른 악보집').press('Control+z');
  await open(book.title).waitFor();
  await undoNotice(win).waitFor({state:'hidden'});

  await remove();
  await win.locator('#app-menu').getByRole('button',{name:'편집',exact:true}).click();
  await win.getByRole('menuitem',{name:/^실행 취소/}).click();
  await open(book.title).waitFor();

  // 되돌리기 전에 폴더가 사라졌으면 미분류로 복구한다.
  await remove();
  await win.evaluate(id=>window.folio.deleteFolder(id),choirFolder.id);
  await undoButton(win).click();
  await open(book.title).waitFor();
  assert.equal((await savedBook(win,book.id)).folderId,null);
  assert.deepEqual(undoTokens(folder),[]);

  // 포인터가 있으면 시간이 멈추고, 떠나면 남은 시간 뒤에 알림과 보류가 함께 사라진다.
  await remove();
  await undoButton(win).hover();
  await win.waitForTimeout(10500);
  assert.equal(await undoNotice(win).isVisible(),true,'포인터가 있는 동안 알림을 유지합니다.');
  await win.mouse.move(4,4);
  await undoNotice(win).waitFor({state:'hidden',timeout:12000});
  for(let i=0;i<30&&undoTokens(folder).length;i++)await win.waitForTimeout(100);
  assert.deepEqual(undoTokens(folder),[]);
  assert.equal(await savedBook(win,book.id),null);
}));

test('곡 제거는 되돌리기 알림으로 복구한다',()=>withApp(async ({win,button,menuItem,book})=>{
  await button(book.title+' 열기').click();
  await outline(win,'곡 순서');
  await button('2. 아침 찬양').press('Shift+F10');
  await menuItem('제거').click();
  await button('2. 저녁 찬양').waitFor();
  await undoNotice(win).getByText('「아침 찬양」을(를) 악보집에서 제거했습니다.',{exact:true}).waitFor();
  await undoButton(win).click();
  await button('2. 아침 찬양').waitFor();
  await undoNotice(win).waitFor({state:'hidden'});
}));

test('마킹한 곡의 버전 교체는 확인을 받고 Ctrl+Z나 되돌리기로 이전 버전과 마킹을 복구한다',()=>withApp(async ({win,button,menuItem,book,choir})=>{
  const chooser=win.getByRole('dialog',{name:'버전 선택',exact:true});
  const confirm=win.getByRole('dialog',{name:'「저녁 찬양」 버전을 바꿀까요?',exact:true});
  const draft=()=>win.evaluate(()=>window.folio.loadDraft());
  const label=(title,name)=>button(title).getByText(name,{exact:true});
  const shape=doc=>({version:doc.entries[0].versionId,pages:doc.pages.map(page=>page.id),
    highlights:doc.pages.flatMap(page=>page.items).filter(item=>item.kind==='highlight').length});
  async function choose(title){
    await button(title).press('Shift+F10');
    await menuItem('버전 선택').click();
    await chooser.getByRole('combobox',{name:'사용할 버전',exact:true}).selectOption(choir.id);
    await chooser.getByRole('button',{name:'이 버전 적용',exact:true}).click();
  }
  await button(book.title+' 열기').click();
  await outline(win,'곡 순서');
  await choose('1. 저녁 찬양');
  await confirm.waitFor();
  assert.equal(await confirm.locator('p').textContent(),
    '「저녁 찬양」의 페이지가 「합창 버전」으로 바뀝니다. 지금 버전에 넣은 마킹과 수정은 새 버전으로 옮겨지지 않습니다. 바꾼 뒤 편집 > 실행 취소(Ctrl+Z)로 되돌릴 수 있습니다.');
  assert.deepEqual(await confirm.getByRole('button').allTextContents(),['취소','버전 바꾸기']);
  await confirm.getByRole('button',{name:'취소',exact:true}).click();
  await chooser.waitFor();
  assert.equal(await draft(),null,'취소하면 바꾸지 않습니다.');
  await chooser.getByRole('button',{name:'이 버전 적용',exact:true}).click();
  await confirm.getByRole('button',{name:'버전 바꾸기',exact:true}).click();
  await chooser.waitFor({state:'hidden'});
  await label('1. 저녁 찬양','합창 버전').waitFor();
  await undoNotice(win).getByText('「저녁 찬양」 버전을 바꿨습니다.',{exact:true}).waitFor();
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.entries[0].label==='합창 버전');
  assert.equal(shape(await draft()).highlights,0);

  await button('1. 저녁 찬양').press('Control+z');
  await label('1. 저녁 찬양','기본 버전').waitFor();
  await undoNotice(win).waitFor({state:'hidden'});
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.entries[0].label==='기본 버전');
  assert.deepEqual(shape(await draft()),shape(book));

  await choose('1. 저녁 찬양');
  await confirm.getByRole('button',{name:'버전 바꾸기',exact:true}).click();
  await label('1. 저녁 찬양','합창 버전').waitFor();
  await undoButton(win).click();
  await label('1. 저녁 찬양','기본 버전').waitFor();
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.entries[0].label==='기본 버전');
  assert.deepEqual(shape(await draft()),shape(book));

  // 마킹이나 수정이 없는 곡은 묻지 않고 바꾼다.
  await choose('3. 저녁 찬양');
  await chooser.waitFor({state:'hidden'});
  await label('3. 저녁 찬양','합창 버전').waitFor();
  assert.equal(await confirm.count(),0);
}));

test('라이브러리 악보 편집 창은 변경을 버리기 전에 묻고 창 닫기 요청에도 같은 확인을 띄운다',()=>withApp(async ({app,win,button})=>{
  const modal=win.locator('#modal');
  const discard=win.getByRole('dialog',{name:'변경 사항을 버릴까요?',exact:true});
  const form=modal.getByRole('textbox',{name:'페이지 송폼',exact:true});
  const keepEditing=async()=>{
    await discard.getByRole('button',{name:'계속 편집',exact:true}).click();
    await discard.waitFor({state:'hidden'});
    assert.equal(await form.inputValue(),'바꾼 송폼');
  };
  await button('곡 라이브러리').click();
  await button('곡 선택 저녁 찬양').click();
  await button('악보 편집').click();
  await modal.getByRole('button',{name:'취소',exact:true}).click();
  await modal.waitFor({state:'hidden'});
  assert.equal(await discard.count(),0,'바꾼 내용이 없으면 묻지 않습니다.');

  await button('악보 편집').click();
  await form.fill('바꾼 송폼');
  await modal.getByRole('button',{name:'취소',exact:true}).click();
  await discard.waitFor();
  assert.equal(await discard.locator('p').textContent(),'편집한 페이지와 버전 정보가 라이브러리에 저장되지 않습니다.');
  assert.deepEqual(await discard.getByRole('button').allTextContents(),['계속 편집','버리기']);
  await keepEditing();
  await form.press('Escape');
  await discard.waitFor();
  await keepEditing();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('folio:closeRequested'));
  await discard.waitFor();
  await keepEditing();
  await modal.getByRole('button',{name:'취소',exact:true}).click();
  await discard.getByRole('button',{name:'버리기',exact:true}).click();
  await modal.waitFor({state:'hidden'});
}));

test('라이브러리 악보 편집 창에서 텍스트를 확정하기 전에 닫거나 취소해도 버리기 확인이 뜬다',()=>withApp(async ({app,win,button})=>{
  const modal=win.locator('#modal');
  const discard=win.getByRole('dialog',{name:'변경 사항을 버릴까요?',exact:true});
  await button('곡 라이브러리').click();
  await button('곡 선택 저녁 찬양').click();
  await button('악보 편집').click();
  await modal.getByRole('button',{name:'텍스트',exact:true}).click();
  await modal.locator('.score-editor__art').click({position:{x:60,y:75}});
  await modal.getByRole('textbox',{name:'악보 텍스트',exact:true}).fill('입력 중인 글');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('folio:closeRequested'));
  await discard.waitFor();
  await discard.getByRole('button',{name:'계속 편집',exact:true}).click();
  await discard.waitFor({state:'hidden'});
  assert.equal(await modal.isVisible(),true);
  await modal.locator('.score-editor__art').getByText('입력 중인 글',{exact:true}).waitFor();
  await modal.getByRole('button',{name:'텍스트',exact:true}).click();
  await modal.locator('.score-editor__art').click({position:{x:60,y:140}});
  await modal.getByRole('textbox',{name:'악보 텍스트',exact:true}).fill('취소 직전 글');
  await modal.getByRole('button',{name:'취소',exact:true}).click();
  await discard.waitFor();
  await discard.getByRole('button',{name:'버리기',exact:true}).click();
  await modal.waitFor({state:'hidden'});
}));

test('변경이 있는 악보집을 연 채 복원하면 먼저 저장 여부를 묻는다',()=>withApp(async ({app,win,button,menuItem,book})=>{
  await app.evaluate(({dialog})=>{
    globalThis.restorePicks=0;
    dialog.showOpenDialog=async()=>{globalThis.restorePicks++;return {canceled:true,filePaths:[]};};
  });
  const picks=()=>app.evaluate(()=>globalThis.restorePicks);
  const ask=win.getByRole('dialog',{name:'악보집을 저장할까요?',exact:true});
  async function restore(){
    await win.locator('#app-menu').getByRole('button',{name:'파일',exact:true}).click();
    await menuItem('백업 및 복원').click();
    await win.getByRole('dialog',{name:'백업 및 복원',exact:true}).getByRole('button',{name:'다른 폴더로 복원',exact:true}).click();
  }
  await button(book.title+' 열기').click();
  await button('악보집 정보').click();
  await win.getByLabel('악보집 이름',{exact:true}).fill('복원 전 수정');
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.title==='복원 전 수정');
  await restore();
  await ask.getByRole('button',{name:'취소',exact:true}).click();
  await ask.waitFor({state:'hidden'});
  assert.equal(await picks(),0,'취소하면 복원을 시작하지 않습니다.');
  assert.equal((await win.evaluate(()=>window.folio.loadDraft())).title,'복원 전 수정');
  await restore();
  await ask.getByRole('button',{name:'저장',exact:true}).click();
  for(let i=0;i<30&&!await picks();i++)await win.waitForTimeout(100);
  assert.equal(await picks(),1);
  assert.equal((await savedBook(win,book.id)).title,'복원 전 수정');
}));

test('오류 상태는 다음 사용자 동작까지 유지하고 진행 표시는 움직임 줄이기 설정에서 회전하지 않는다',()=>withApp(async ({win})=>{
  const error='「주일.pdf」를 저장하지 못했습니다. 저장 공간을 확인한 뒤 다시 내보내세요.';
  await showStatus(win,error,true);
  await showStatus(win,'초안 자동 저장됨',false);
  assert.equal(await statusText(win),error);
  await win.locator('#status').click();
  await showStatus(win,'초안 자동 저장됨',false);
  assert.equal(await statusText(win),'초안 자동 저장됨');
  await win.emulateMedia({reducedMotion:'reduce'});
  const animation=await win.evaluate(()=>{
    const node=document.getElementById('status');node.classList.add('busy');
    const name=getComputedStyle(node,'::before').animationName;node.classList.remove('busy');
    return name;
  });
  assert.equal(animation,'none');
}));

test('라이브러리에서 갱신해 이력이 된 버전을 붙인 곡도 버전을 바꿀 수 있다',()=>withApp(async ({win,button,menuItem,book,choir})=>{
  const chooser=win.getByRole('dialog',{name:'버전 선택',exact:true});
  const confirm=win.getByRole('dialog',{name:'「저녁 찬양」 버전을 바꿀까요?',exact:true});
  const label=(title,name)=>button(title).getByText(name,{exact:true});
  // 악보집에 붙인 기본 버전을 라이브러리에서 갱신하면, 목록은 그 버전을 페이지 없는 이력 요약으로 보낸다.
  const basicId=book.entries[0].versionId;
  const summary=await win.evaluate(async id=>{
    const versions=()=>window.folio.list().then(({songs})=>songs.flatMap(song=>song.arrangements).flatMap(group=>group.versions));
    const version=(await versions()).find(item=>item.id===id);
    const pages=structuredClone(version.pages);pages[0].form='갱신한 송폼';
    await window.folio.saveVersion({id:crypto.randomUUID(),entries:[structuredClone(version.entry)],pages},version.entry.id);
    return (await versions()).find(item=>item.id===id);
  },basicId);
  assert.equal(summary.summary,true);
  assert.equal(summary.pages,undefined);
  async function choose(title){
    await button(title).press('Shift+F10');
    await menuItem('버전 선택').click();
    await chooser.getByRole('combobox',{name:'사용할 버전',exact:true}).selectOption(choir.id);
    await chooser.getByRole('button',{name:'이 버전 적용',exact:true}).click();
  }
  await button(book.title+' 열기').click();
  await outline(win,'곡 순서');
  // 수정이 없는 곡은 이력 본문과 비교해 묻지 않고 바꾼다.
  await choose('3. 저녁 찬양');
  await chooser.waitFor({state:'hidden'});
  await label('3. 저녁 찬양','합창 버전').waitFor();
  assert.equal(await confirm.count(),0);
  // 마킹한 곡은 확인을 거쳐 바꾼다.
  await choose('1. 저녁 찬양');
  await confirm.getByRole('button',{name:'버전 바꾸기',exact:true}).click();
  await chooser.waitFor({state:'hidden'});
  await label('1. 저녁 찬양','합창 버전').waitFor();
}));

test('악보집 복구 저장이 실패하면 보류를 유지하고 되돌리기를 다시 시도할 수 있다',()=>withApp(async ({app,win,folder,button,book})=>{
  const open=name=>button(name+' 열기');
  const before=await savedBook(win,book.id);
  await (await deleteBook(win,button,book.title)).getByRole('button',{name:'삭제',exact:true}).click();
  await open(book.title).waitFor({state:'hidden'});
  const tokens=undoTokens(folder).sort();
  assert.ok(tokens.length>0);
  // 첫 저장만 실패시킨다.
  await app.evaluate(({ipcMain})=>{
    const save=ipcMain._invokeHandlers.get('folio:saveService');
    ipcMain.removeHandler('folio:saveService');
    ipcMain.handle('folio:saveService',()=>{
      ipcMain.removeHandler('folio:saveService');
      ipcMain.handle('folio:saveService',save);
      throw new Error('저장 공간이 부족합니다.');
    });
  });
  await undoButton(win).click();
  await win.locator('#status.error').filter({hasText:'저장 공간이 부족합니다.'}).waitFor();
  assert.equal(await open(book.title).count(),0);
  await undoNotice(win).getByText(/악보집을 삭제했습니다\.$/).waitFor();
  assert.deepEqual(undoTokens(folder).sort(),tokens,'실패하면 보류를 유지합니다.');
  for(const id of new Set(before.pages.flatMap(page=>page.items).filter(item=>item.kind==='score').map(item=>item.assetId)))
    assert.ok(await win.evaluate(id=>window.folio.asset(id).then(asset=>asset.bytes.length>0),id),id);
  await undoButton(win).click();
  await open(book.title).waitFor();
  assert.deepEqual(await savedBook(win,book.id),before);
  assert.deepEqual(undoTokens(folder),[]);
}));

// Esc로 버릴지 묻는 창을 열고 Esc로 닫기를 거듭해도 편집 창이 남는지 본다.
// 초점이 입력란에 있을 때와, 초점을 가진 요소가 사라져 body로 빠졌을 때를 모두 본다.
async function holdOnRepeatedEscape(win,modal,ask,check){
  for(const place of ['입력란','body']){
    for(let round=0;round<5;round++){
      if(place==='body')await win.evaluate(()=>document.activeElement.blur());
      await win.keyboard.press('Escape');
      await ask.waitFor();
      await win.keyboard.press('Escape');
      await ask.waitFor({state:'hidden'});
      assert.equal(await modal.isVisible(),true,place+' 초점에서 '+round+'번째 Esc 뒤에도 창을 유지합니다.');
      await check();
    }
  }
}

// Chromium의 cancel 처리 규칙과 무관하게, body에 온 Esc를 문서 단계 처리기가 막고 버릴지 묻는지 직접 본다.
async function bodyEscapeIsHandled(win,ask){
  assert.equal(await win.evaluate(()=>!document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))),true);
  await ask.getByRole('button',{name:'계속 편집',exact:true}).click();
  await ask.waitFor({state:'hidden'});
}

test('라이브러리 악보 편집 창은 Esc를 거듭 눌러도 명시적으로 버리기 전에는 편집 내용을 지킨다',()=>withApp(async ({win,button})=>{
  const modal=win.locator('#modal');
  const discard=win.getByRole('dialog',{name:'변경 사항을 버릴까요?',exact:true});
  const form=modal.getByRole('textbox',{name:'페이지 송폼',exact:true});
  await button('곡 라이브러리').click();
  await button('곡 선택 저녁 찬양').click();
  await button('악보 편집').click();
  await form.fill('바꾼 송폼');
  await holdOnRepeatedEscape(win,modal,discard,async()=>assert.equal(await form.inputValue(),'바꾼 송폼'));
  await bodyEscapeIsHandled(win,discard);
  await win.keyboard.press('Escape');
  await discard.getByRole('button',{name:'버리기',exact:true}).click();
  await modal.waitFor({state:'hidden'});
}));

test('곡 설정 창도 초점이 body로 빠진 뒤 Esc를 거듭 눌러도 버리기 전에는 입력을 지킨다',()=>withApp(async ({win,button,menuItem,book})=>{
  const modal=win.locator('#modal');
  const discard=win.getByRole('dialog',{name:'곡 설정 변경을 버릴까요?',exact:true});
  const title=modal.getByLabel('곡명',{exact:true});
  await button(book.title+' 열기').click();
  await outline(win,'곡 순서');
  await button('1. 저녁 찬양').press('Shift+F10');
  await menuItem('곡 설정').click();
  await title.fill('바꾼 곡명');
  await holdOnRepeatedEscape(win,modal,discard,async()=>assert.equal(await title.inputValue(),'바꾼 곡명'));
  await bodyEscapeIsHandled(win,discard);
  await win.keyboard.press('Escape');
  await discard.getByRole('button',{name:'버리기',exact:true}).click();
  await modal.waitFor({state:'hidden'});
}));

test('저장 중에 Esc를 거듭 눌러도 편집 창을 지키고, 저장이 실패하면 오류와 편집 내용을 그대로 보인다',()=>withApp(async ({app,win,button})=>{
  const modal=win.locator('#modal');
  const form=modal.getByRole('textbox',{name:'페이지 송폼',exact:true});
  await button('곡 라이브러리').click();
  await button('곡 선택 저녁 찬양').click();
  await button('악보 편집').click();
  await form.fill('바꾼 송폼');
  // 첫 저장을 테스트가 풀어 줄 때까지 붙잡았다가 실패시킨다.
  await app.evaluate(({ipcMain})=>{
    const save=ipcMain._invokeHandlers.get('folio:saveLibrary');
    ipcMain.removeHandler('folio:saveLibrary');
    ipcMain.handle('folio:saveLibrary',async()=>{
      ipcMain.removeHandler('folio:saveLibrary');
      ipcMain.handle('folio:saveLibrary',save);
      await new Promise(resolve=>{globalThis.releaseLibrarySave=resolve;});
      throw new Error('저장 공간이 부족합니다.');
    });
  });
  await button('현재 버전 업데이트').click();
  await modal.locator('[aria-busy="true"]').waitFor();
  for(let round=0;round<5;round++){
    await win.keyboard.press('Escape');
    assert.equal(await modal.isVisible(),true,'저장 중 '+round+'번째 Esc 뒤에도 편집 창을 유지합니다.');
  }
  await app.evaluate(()=>globalThis.releaseLibrarySave());
  await modal.getByText('저장 공간이 부족합니다.').waitFor();
  assert.equal(await form.inputValue(),'바꾼 송폼');
}));

test('버릴지 묻는 창을 닫은 직후 다시 열어도 새 확인의 [버리기]가 편집 창을 닫는다',()=>withApp(async ({win,button})=>{
  const modal=win.locator('#modal');
  const discard=win.getByRole('dialog',{name:'변경 사항을 버릴까요?',exact:true});
  const form=modal.getByRole('textbox',{name:'페이지 송폼',exact:true});
  await button('곡 라이브러리').click();
  await button('곡 선택 저녁 찬양').click();
  await button('악보 편집').click();
  await form.fill('바꾼 송폼');
  await win.keyboard.press('Escape');
  await discard.waitFor();
  // 확인 창의 close 이벤트는 비동기로 오므로, 한 작업 안에서 닫고 다시 열어 이전 close 이벤트가 새 확인보다 늦게 도착하게 한다.
  await form.evaluate(input=>{
    [...document.querySelectorAll('#confirm-modal button')].find(node=>node.textContent==='계속 편집').click();
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  });
  await discard.waitFor();
  assert.equal(await modal.isVisible(),true);
  assert.equal(await form.inputValue(),'바꾼 송폼');
  await discard.getByRole('button',{name:'버리기',exact:true}).click();
  await modal.waitFor({state:'hidden'});
}));

test('#modal의 늦은 close 이벤트는 새로 연 창의 close 처리를 소비하지 않는다',()=>withApp(async ({win})=>{
  const r=await win.evaluate(async()=>{
    const c=await import('scorefolio://local/ui/controls.mjs');
    c.dialog('A');c.closeDialog();c.dialog('B');
    let fired=0;c.onModalClose(()=>fired++);
    await new Promise(r=>setTimeout(r,50));
    // A의 늦은 close가 B의 처리기를 부르면 before가 1이 된다.
    const before=fired,stillOpen=document.getElementById('modal').open;
    c.closeDialog();await new Promise(r=>setTimeout(r,50));
    return {before,stillOpen,fired};
  });
  assert.deepEqual(r,{before:0,stillOpen:true,fired:1});
}));

test('변경이 있는 악보집에서 악보집 작업 창을 닫자마자 복제를 고르면 저장 확인의 선택이 그대로 반영된다',()=>withApp(async ({win,button,book})=>{
  const ask=win.getByRole('dialog',{name:'악보집을 저장할까요?',exact:true});
  await button(book.title+' 열기').click();
  await button('악보집 정보').click();
  await win.getByLabel('악보집 이름',{exact:true}).fill('복제 전 수정');
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.title==='복제 전 수정');
  // 보통의 탐색에서는 변경이 있는 문서를 연 채 목록이 보이지 않는다. 악보집 작업 창을 닫은 같은 작업에서
  // 저장 확인을 여는 처리 경로(closeDialog 직후 canReplace)를 그대로 거치도록 목록만 드러낸다.
  await win.evaluate(()=>{document.getElementById('service-home').hidden=false;});
  await button(book.title+' 더보기').click();
  await button('악보집 복제').click();
  await ask.waitFor();
  // 이전 창의 늦은 close가 저장 확인을 취소로 끝냈다면 [저장]을 눌러도 저장하지 않는다.
  await ask.getByRole('button',{name:'저장',exact:true}).click();
  await ask.waitFor({state:'hidden'});
  for(let i=0;i<30&&(await savedBook(win,book.id)).title!=='복제 전 수정';i++)await win.waitForTimeout(100);
  assert.equal((await savedBook(win,book.id)).title,'복제 전 수정','저장 확인에서 고른 [저장]이 반영됩니다.');
}));

test('악보집 목록에서 삭제를 확인하면 삭제가 끝날 때까지 화면을 잠근다',()=>withApp(async ({app,win,button,book})=>{
  const open=button(book.title+' 열기');
  await open.click();
  await outline(win,'곡 순서');
  await button('악보집 목록으로').click();
  await open.waitFor();
  // 원본 보류를 늦춰 삭제가 진행되는 동안의 화면을 본다.
  await app.evaluate(({ipcMain})=>{
    const hold=ipcMain._invokeHandlers.get('folio:holdAsset');
    ipcMain.removeHandler('folio:holdAsset');
    ipcMain.handle('folio:holdAsset',async(...args)=>{await new Promise(resolve=>setTimeout(resolve,300));return hold(...args);});
  });
  await (await deleteBook(win,button,book.title)).getByRole('button',{name:'삭제',exact:true}).click();
  // 확인 창의 close 이벤트가 비동기로 오므로 잠금을 기다리되, 삭제가 끝나기 전(저장본이 남아 있을 때)인지 함께 본다.
  await win.waitForFunction(()=>document.querySelector('main').inert,null,{timeout:2000});
  assert.notEqual(await savedBook(win,book.id),null,'삭제를 확인한 직후 삭제가 끝나기 전에 편집 화면을 잠급니다.');
  await undoNotice(win).getByText(/악보집을 삭제했습니다\.$/).waitFor();
  assert.equal(await savedBook(win,book.id),null);
  // 삭제 중에 편집을 끼워 넣지 않으므로 아래 초안 단언은 최종 상태 확인일 뿐이다. 회귀 검출은 위의 inert 단언이 맡는다.
  assert.equal(await win.evaluate(()=>window.folio.loadDraft()),null);
  assert.equal(await win.evaluate(()=>document.querySelector('main').inert),false);
}));

test('진행 이벤트가 몰려도 상태 문구는 1초에 한 번만 바뀌고 마지막 값을 보인다',()=>withApp(async ({app,win,button,book})=>{
  await app.evaluate(({ipcMain,BrowserWindow})=>{
    ipcMain.removeHandler('folio:exportPdf');
    ipcMain.handle('folio:exportPdf',async()=>{
      const contents=BrowserWindow.getAllWindows()[0].webContents;
      for(let i=1;i<=200;i++)contents.send('folio:progress',{task:'exportPdf',done:i,total:200});
      await new Promise(resolve=>{globalThis.releaseExport=resolve;});
      return false;
    });
  });
  await button(book.title+' 열기').click();
  await win.evaluate(()=>{
    window.statusChanges=0;
    new MutationObserver(()=>{window.statusChanges++;}).observe(document.getElementById('status'),{childList:true,characterData:true,subtree:true});
  });
  await command(win,'파일','PDF 내보내기');
  await win.waitForFunction(()=>document.getElementById('status').textContent==='PDF 만드는 중… 200 / 200페이지');
  await win.waitForTimeout(300);
  assert.ok(await win.evaluate(()=>window.statusChanges)<=3,'진행 문구는 1초에 한 번만 바뀝니다.');
  assert.equal(await statusText(win),'PDF 만드는 중… 200 / 200페이지');
  assert.equal(await win.locator('#status').evaluate(node=>node.classList.contains('busy')),true);
  // 작업 중 다른 문구가 와도 진행 표시는 남는다.
  await showStatus(win,'다른 문구',false);
  assert.equal(await win.locator('#status').evaluate(node=>node.classList.contains('busy')),true,'작업 중에는 진행 표시를 유지합니다.');
  await app.evaluate(()=>globalThis.releaseExport());
  await win.waitForFunction(()=>!document.getElementById('status').classList.contains('busy'));
}));

test('확인 대화상자는 본문을 설명으로 연결한다',()=>withApp(async ({win,button,book})=>{
  const confirm=await deleteBook(win,button,book.title);
  assert.equal(await confirm.getAttribute('aria-describedby'),'confirm-message');
  assert.equal(await win.locator('#confirm-message').textContent(),await confirm.locator('p').textContent());
  await confirm.getByRole('button',{name:'취소',exact:true}).click();
}));

test('편집기 옵션 영역에 초점이 있으면 편집 메뉴 실행 취소가 되돌리기 알림을 실행하지 않는다',()=>withApp(async ({win,button,book})=>{
  const open=name=>button(name+' 열기');
  await (await deleteBook(win,button,book.title)).getByRole('button',{name:'삭제',exact:true}).click();
  await open(book.title).waitFor({state:'hidden'});
  await undoNotice(win).waitFor();
  await open('다른 악보집').click();
  // 옵션 영역은 선택이 있어야 채워지므로 초점을 받을 컨트롤을 직접 둔다.
  await win.evaluate(()=>{
    const host=document.getElementById('editor-options');
    const probe=document.createElement('button');probe.id='options-probe';probe.textContent='옵션';
    host.hidden=false;host.append(probe);probe.focus();
  });
  assert.equal(await win.evaluate(()=>Boolean(document.activeElement?.closest('#editor-options'))),true,'옵션 영역에 초점이 있습니다.');
  await win.locator('#app-menu').getByRole('button',{name:'편집',exact:true}).click();
  await win.getByRole('menuitem',{name:/^실행 취소/}).click({force:true});
  assert.equal(await undoNotice(win).isVisible(),true,'되돌리기 알림은 실행되지 않고 남습니다.');
  assert.equal(await win.evaluate(()=>[...document.querySelectorAll('button')].some(node=>node.textContent==='「주일 악보집」 열기')),false);
}));
