import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';

test('악보집에서 분류·곡 ID·검색·보기 설정과 키보드 초점을 유지한다',{timeout:45000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'scorefolio-books-'));
  let app;
  try {
    await writeFile(join(dir,'app.cjs'),`
      const {app,BrowserWindow}=require('electron');
      app.setPath('userData',${JSON.stringify(join(dir,'profile'))});
      app.whenReady().then(()=>new BrowserWindow({width:920,height:640}).loadFile(${JSON.stringify(join(dir,'books.html'))}));
    `);
    const cssUrl=new URL('../ui/songbooks.css',import.meta.url).href;
    const moduleUrl=new URL('../ui/songbooks.mjs',import.meta.url).href;
    await writeFile(join(dir,'books.html'),`<!doctype html><html lang="ko"><meta charset="utf-8">
      <link rel="stylesheet" href="${new URL('../ui/service.css',import.meta.url).href}"><link rel="stylesheet" href="${cssUrl}"><button id="create">새 악보집</button><div id="books"></div><div id="status"></div>
      <dialog id="modal" aria-labelledby="modal-heading"><div id="modal-body"></div></dialog></html>`);
    const env={...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    app=await electron.launch({args:[join(dir,'app.cjs')],env});
    const win=await app.firstWindow();
    const mounted=await win.evaluate(async url=>{
      const module=await import(url).catch(()=>({}));
      if(!module.createSongbooks)return false;
      const catalog={songs:[{id:'one',title:'동명이곡'},{id:'two',title:'동명이곡'}],
        folders:[{id:'folder',name:'주일'}],
        services:[
          {id:'older',title:'이전 악보집',date:'2026-11-20',time:'15:30',folderId:'folder',type:'예배',entries:[{songId:'two',title:'동명이곡'}]},
          {id:'recent',title:'November',date:'2026-11-28',labels:['연습'],entries:[{songId:'two',title:'앞 곡'},{songId:'one',title:'메들리'}]},
          {id:'same',title:'같은 날짜',date:'2026-11-28',labels:[],entries:[]}
        ]};
      window.browser=module.createSongbooks(document.querySelector('#books'),{catalog:()=>catalog,
        paintCover:(sheet,id)=>{sheet.textContent='첫 장 '+id;return true;},
        openBook:(id,songId)=>{window.opened=[id,songId];},
        editClassification:id=>{window.classified=id;},
        moveBook:async(id,folderId)=>{catalog.services.find(doc=>doc.id===id).folderId=folderId;browser.draw();},
        deleteBook:id=>{catalog.services=catalog.services.filter(doc=>doc.id!==id);browser.draw();return true;},
        duplicateBook:()=>{},
        renameFolder:async(id,name)=>{await window.folderWrite;catalog.folders.find(f=>f.id===id).name=name;browser.draw();},
        deleteFolder:async id=>{
          await window.folderWrite;
          for(const doc of catalog.services)if(doc.folderId===id)doc.folderId=null;
          catalog.folders=catalog.folders.filter(f=>f.id!==id);browser.draw();
        },
        createFolder:async name=>{await window.folderWrite;const folder={id:'new',name};catalog.folders.push(folder);browser.draw();return folder;}
      });
      browser.draw();return true;
    },moduleUrl);
    assert.equal(mounted,true,'악보집 목록을 표시한다');
    const button=name=>win.getByRole('button',{name,exact:true});
    const search=win.getByRole('searchbox',{name:'악보집 검색'});
    const folder=name=>win.getByRole('group',{name:'폴더',exact:true}).getByRole('button',{name,exact:true});
    const label=win.getByRole('combobox',{name:'라벨',exact:true});
    const shown=()=>win.locator('.book-open').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
    assert.deepEqual(await shown(),['November 열기','같은 날짜 열기','이전 악보집 열기']);
    const older=button('이전 악보집 열기');
    const description=await older.evaluate(node=>(node.getAttribute('aria-describedby')??'').split(' ')
      .map(id=>document.getElementById(id)?.textContent).join(' '));
    assert.match(description,/2026-11-20/);
    assert.match(description,/15:30/);
    assert.match(description,/동명이곡/);
    assert.match(description,/주일 · 예배/);
    assert.match(description,/1곡/);
    assert.equal(await win.getByRole('complementary',{name:'악보집 필터'}).getByRole('combobox').count(),1);
    assert.equal(await folder('전체 악보집').getAttribute('aria-pressed'),'true');
    assert.equal(await folder('미분류').count(),1);
    await button('표지 보기').click();
    await older.locator('.book-page-thumb svg').filter({hasText:'첫 장 older'}).waitFor({state:'attached'});
    await search.fill('이전');
    await older.locator('.book-page-thumb svg').filter({hasText:'첫 장 older'}).waitFor({state:'attached'});
    await button('목록 보기').click();
    await search.fill('noV');
    assert.deepEqual(await shown(),['November 열기']);
    await search.fill('2026-11-20');
    assert.deepEqual(await shown(),['이전 악보집 열기']);
    await search.fill('15:30');
    assert.deepEqual(await shown(),['이전 악보집 열기']);
    await button('이전 악보집 더보기').click();
    assert.match(await win.getByRole('dialog').innerText(),/15:30/);
    await win.keyboard.press('Escape');
    await search.fill('주일');
    assert.deepEqual(await shown(),['이전 악보집 열기']);
    await search.fill('메들리');
    assert.deepEqual(await shown(),['November 열기']);
    await search.evaluate(input=>{
      input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
      input.value='예';input.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
    });
    assert.deepEqual(await shown(),['November 열기']);
    await search.evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
    assert.deepEqual(await shown(),['이전 악보집 열기']);
    assert.equal(await search.evaluate(n=>n===document.activeElement),true);
    await folder('주일').click();
    await win.getByRole('heading',{name:/^주일/}).waitFor();
    await label.selectOption('예배');
    assert.equal(await win.evaluate(()=>browser.folderId),'folder');
    await win.evaluate(()=>browser.filterSong('one'));
    assert.equal(await folder('전체 악보집').getAttribute('aria-pressed'),'true');
    assert.equal(await label.inputValue(),'');
    assert.equal(await search.inputValue(),'');
    assert.deepEqual(await shown(),['November 열기']);
    await button('표지 보기').click();
    assert.equal(await button('표지 보기').getAttribute('aria-pressed'),'true');
    await button('November 열기').click();
    assert.deepEqual(await win.evaluate(()=>opened),['recent','one']);
    await button('조건 해제').click();
    await button('November 더보기').click();
    await win.keyboard.press('Escape');
    assert.equal(await button('November 더보기').evaluate(n=>n===document.activeElement),true);
    await button('November 열기').click({button:'right'});
    await button('폴더로 이동').click();
    const move=win.getByRole('dialog',{name:'폴더로 이동',exact:true});
    await move.getByRole('combobox',{name:'이동할 폴더',exact:true}).selectOption('folder');
    await win.keyboard.press('Escape');
    assert.equal(await button('November 열기').evaluate(node=>node===document.activeElement),true);
    await button('November 더보기').click();
    await button('폴더로 이동').click();
    await move.getByRole('combobox',{name:'이동할 폴더',exact:true}).selectOption('folder');
    await move.getByRole('button',{name:'이동',exact:true}).click();
    await move.waitFor({state:'hidden'});
    await folder('주일').click();
    assert.deepEqual(await shown(),['November 열기','이전 악보집 열기']);
    await button('November 열기').dragTo(folder('미분류'));
    await older.waitFor();
    assert.deepEqual(await shown(),['이전 악보집 열기']);
    await folder('미분류').click();
    assert.deepEqual(await shown(),['November 열기','같은 날짜 열기']);
    await folder('전체 악보집').click();
    await button('November 더보기').click();
    assert.equal(await button('분류 편집').count(),1);
    await button('분류 편집').press('Enter');
    assert.equal(await win.evaluate(()=>window.classified),'recent');
    assert.equal(await win.getByRole('dialog').count(),0);
    await button('November 더보기').press('Enter');
    await button('악보집 삭제').click();
    assert.equal(await button('같은 날짜 열기').evaluate(n=>n===document.activeElement),true);
    await button('새 폴더').click();
    await win.getByLabel('폴더 이름').fill('  신곡  ');
    const deferFolder=()=>win.evaluate(()=>{window.folderWrite=new Promise(resolve=>{window.finishFolder=resolve;});});
    async function checkPending() {
      await win.keyboard.press('Escape');
      assert.equal(await win.getByRole('dialog').isVisible(),true,'폴더 저장 중에는 Esc가 대화상자를 닫을 수 없다');
      assert.equal(await button('취소').evaluate(n=>Boolean(n.closest('[inert][aria-busy=true]'))),true,'폴더 저장 중에는 대화상자 내용을 잠근다');
      await win.evaluate(()=>window.finishFolder());
      await win.getByRole('dialog').waitFor({state:'hidden'});
    }
    await deferFolder();
    await win.getByLabel('폴더 이름').press('Enter');
    await checkPending();
    assert.equal(await folder('신곡').getAttribute('aria-pressed'),'true');
    await win.getByRole('heading',{name:'「신곡」에 악보집이 없습니다',exact:true}).waitFor();
    assert.deepEqual(await shown(),[]);
    assert.equal(await button('폴더 삭제').count(),0);
    const menu=win.getByRole('menu');
    const folderAction=name=>menu.getByRole('menuitem',{name,exact:true});
    await folder('미분류').click({button:'right'});
    assert.equal(await menu.count(),0);
    await folder('주일').click({button:'right'});
    assert.equal(await folder('신곡').getAttribute('aria-pressed'),'true');
    assert.equal(await folderAction('이름 변경').evaluate(n=>n===document.activeElement),true);
    await win.keyboard.press('ArrowDown');
    assert.equal(await folderAction('삭제').evaluate(n=>n===document.activeElement),true);
    await win.keyboard.press('Escape');
    assert.equal(await folder('주일').evaluate(n=>n===document.activeElement),true);
    await folder('주일').press('Shift+F10');
    await folderAction('이름 변경').press('Enter');
    const folderName=win.getByLabel('폴더 이름',{exact:true});
    assert.equal(await folderName.inputValue(),'주일');
    await folderName.fill('  주말 예배  ');
    await folderName.press('Enter');
    await win.getByRole('dialog').waitFor({state:'hidden'});
    assert.equal(await folder('주말 예배').getAttribute('data-folder-id'),'folder');
    assert.equal(await folder('신곡').getAttribute('aria-pressed'),'true');
    assert.equal(await folder('주말 예배').evaluate(n=>n===document.activeElement),true);
    await folder('신곡').click({button:'right'});
    await folderAction('삭제').click();
    await deferFolder();
    await button('삭제').click();
    await checkPending();
    assert.equal(await folder('전체 악보집').getAttribute('aria-pressed'),'true');
    assert.equal(await folder('전체 악보집').evaluate(n=>n===document.activeElement),true);
    await folder('주말 예배').click();
    await folder('주말 예배').click({button:'right'});
    await folderAction('삭제').click();
    const remove=win.getByRole('dialog',{name:'폴더 삭제',exact:true});
    assert.match(await remove.innerText(),/악보집 1권이 미분류로 이동합니다/);
    await button('취소').click();
    assert.equal(await folder('주말 예배').evaluate(n=>n===document.activeElement),true);
    await folder('주말 예배').press('Shift+F10');
    await folderAction('삭제').click();
    await button('삭제').click();
    await remove.waitFor({state:'hidden'});
    assert.equal(await folder('주말 예배').count(),0);
    assert.equal(await folder('미분류').getAttribute('aria-pressed'),'true');
    assert.equal(await folder('미분류').evaluate(n=>n===document.activeElement),true);
    assert.deepEqual(await shown(),['같은 날짜 열기','이전 악보집 열기']);
    const offlineView=await win.evaluate(async url=>{
      Object.defineProperty(window,'localStorage',{get(){throw new DOMException('저장소 접근 제한','SecurityError');}});
      const {createSongbooks}=await import(url);
      const books=createSongbooks(document.querySelector('#books'),{
        catalog:()=>({folders:[],songs:[],services:[{id:'old',title:'날짜 없는 자료',entries:[]},{id:'dated',date:'2026-11-29',title:'날짜 있는 자료',entries:[]}]})
      });
      books.draw();
      return document.querySelector('[aria-label="목록 보기"]').getAttribute('aria-pressed');
    },moduleUrl);
    assert.equal(offlineView,'true');
    await button('표지 보기').click();
    assert.equal(await button('표지 보기').getAttribute('aria-pressed'),'true');
    assert.deepEqual(await shown(),['날짜 있는 자료 열기','날짜 없는 자료 열기']);
  } finally {
    await app?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
});
