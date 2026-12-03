import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {PDFDocument} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {attachVersion,createEntry,newService,sourcePages} from '../domain/document.mjs';
import {Store} from '../domain/store.mjs';
import {outline} from './windows-redesign-helpers.mjs';

// 라이브러리 곡 다섯 개(같은 곡의 두 버전 포함), 폴더 하나, 마킹한 곡이 든 악보집 하나, 휴지통 곡 두 개를 만든다.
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
    const page=book.pages.find(item=>item.items.some(score=>score.entryId===marked.id));
    page.items.push({id:crypto.randomUUID(),kind:'highlight',points:[[0.15,0.23],[0.48,0.23]],
      parentId:page.items[0].id,color:'#fff000',size:14,opacity:.4});
    const other={...newService(),title:'다른 악보집'};
    attachVersion(other,version(plain.versionId));
    const saved=store.saveService(book);
    store.saveService(other);
    store.updateSong(purge.songId,{deleted:true});
    store.updateSong(empty.songId,{deleted:true});
    return {book:saved,folder:choirFolder,choir:version(choir.versionId)};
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
  await check(button('곡 선택 저녁 찬양'),'라이브러리 곡 작업','곡 설정');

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
  const song=await markup(button('저녁 찬양 더보기'));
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
