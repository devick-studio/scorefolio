import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {_electron as electron} from 'playwright-core';
import {createCover,createEntry,emptyPage,newService,sourcePages} from '../domain/document.mjs';
import {confirmSongSave,outline} from './windows-redesign-helpers.mjs';

async function withBook(run,configure=()=>{}){
  const dir=await mkdtemp(join(tmpdir(),'scorefolio-page-actions-'));
  const env={...process.env,SCOREFOLIO_DATA_DIR:dir,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    const executablePath=process.env.SCOREFOLIO_TEST_EXE;
    app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env});
    const win=await app.firstWindow();
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1080,900));
    win.setDefaultTimeout(5000);
    const errors=[];
    win.on('pageerror',error=>errors.push(error.message));
    const button=name=>win.getByRole('button',{name,exact:true});
    const menu=name=>win.getByRole('menuitem',{name,exact:true});
    await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
    const doc=newService();doc.title='페이지 메뉴 검증';
    const bytes=[...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=','base64')];
    const asset=await win.evaluate(bytes=>window.folio.putAsset(new Uint8Array(bytes),'image/png'),bytes);
    const first=createEntry('첫 곡',asset.id),second=createEntry('빈 곡',asset.id);
    doc.entries.push(first,second);
    doc.pages.push(createCover(doc),...sourcePages(first,[{width:60,height:90},{width:60,height:90}]),{...emptyPage(),shared:true});
    const [cover,a,b,blank]=doc.pages.map(page=>page.id);
    configure(doc,asset.id);
    await win.evaluate(doc=>window.folio.saveService(doc),doc);
    await win.reload();
    await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
    await button(doc.title+' 열기').click();
    const page=id=>win.locator(`#pages [data-page-id="${id}"]`);
    const selected=()=>win.locator('#pages [aria-pressed=true]').evaluateAll(nodes=>nodes.map(node=>node.dataset.pageId));
    const order=()=>win.locator('#pages [data-page-id]').evaluateAll(nodes=>nodes.map(node=>node.dataset.pageId));
    const current=()=>win.locator('#pages [aria-current=page]').getAttribute('data-page-id');
    const draft=()=>win.evaluate(()=>window.folio.loadDraft());
    await run({win,button,menu,first,second,cover,a,b,blank,page,selected,order,current,draft});
    assert.deepEqual(errors,[]);
  } finally {
    await app?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
}

async function dragPageToSong(win,page,target,position){
  await outline(win,'페이지');
  await page.scrollIntoViewIfNeeded();
  const {x,y,width,height}=await page.boundingBox();
  const songs=win.getByRole('tab',{name:'곡 순서',exact:true});
  const tab=await songs.boundingBox();
  await win.mouse.move(x+width/2,y+height/2);
  await win.mouse.down();
  try {
    await win.mouse.move(tab.x+tab.width/2,tab.y+tab.height/2,{steps:12});
    await target.waitFor();
    const box=await target.boundingBox();
    const point=position?.(box)??{x:box.x+box.width/2,y:box.y+box.height/2};
    await win.mouse.move(point.x,point.y,{steps:8});
    await win.mouse.move(point.x+1,point.y);
  } finally {await win.mouse.up();}
}

const endOfSongs=box=>({x:box.x+20,y:box.y+box.height-4});

async function nameSong(win,name){
  const dialog=win.getByRole('dialog',{name:'새 곡으로 만들기',exact:true});
  await dialog.getByRole('textbox',{name:'곡 이름',exact:true}).fill(name);
  await dialog.getByRole('button',{name:'만들기',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
}

test('곡 클릭은 표지를 제외한 모든 장을 선택하고 빈 곡은 캔버스를 비운다',()=>withBook(async ({win,button,a,b,selected,current})=>{
  await button('1. 첫 곡').click();
  assert.deepEqual(await selected(),[a,b]);
  assert.equal(await current(),a);
  await button('2. 빈 곡').click();
  assert.deepEqual(await selected(),[]);
  assert.equal(await win.locator('#pages [aria-current=page]').count(),0);
  await win.locator('.score-editor__viewport').press('Shift+F10');
  await win.getByRole('menuitem',{name:'새 페이지 추가',exact:true}).waitFor();
}));

test('장 우클릭은 선택과 대상 장을 유지하고 앞뒤 삽입과 합치기를 제공한다',()=>withBook(async ({win,button,menu,cover,a,b,blank,page,selected,order,current})=>{
  await button('1. 첫 곡').click();
  await outline(win,'페이지');
  await page(b).click({button:'right'});
  await menu('선택한 페이지 합치기').waitFor();
  assert.deepEqual(await selected(),[a,b]);
  assert.equal(await current(),b);
  await menu('앞에 새 페이지').click();
  const inserted=await current();
  assert.deepEqual(await order(),[cover,a,inserted,b,blank]);
  await win.keyboard.press('Control+z');
  assert.deepEqual(await order(),[cover,a,b,blank]);
  await page(b).press('Shift+F10');
  await menu('뒤에 새 페이지').click();
  assert.deepEqual(await order(),[cover,a,b,await current(),blank]);
  await win.keyboard.press('Control+z');
  await page(b).click({button:'right'});
  await menu('선택한 페이지 합치기').click();
  assert.deepEqual(await order(),[cover,b,blank]);
  await win.keyboard.press('Control+z');
  await page(blank).click({button:'right'});
  assert.deepEqual(await selected(),[blank]);
  await menu('페이지 제거').click();
  assert.deepEqual(await order(),[cover,a,b]);
  await win.keyboard.press('Control+z');
  await win.locator('.score-editor__art').click({button:'right',position:{x:5,y:5}});
  await menu('페이지 관리').click();
  await win.getByRole('dialog',{name:'페이지 관리'}).waitFor();
  await button('닫기').click();
  await outline(win,'곡 순서');
  await button('1. 첫 곡').click();
  await win.locator('.score-editor__art [data-id] image').first().click({button:'right'});
  await menu('선택한 2페이지 제거').waitFor();
  assert.deepEqual(await selected(),[a,b]);
}));

test('캔버스에서 빈 곳과 악보 객체의 우클릭·키보드 메뉴를 구분한다',()=>withBook(async ({win,button,selected,page,a,b})=>{
  const canvas=win.locator('.score-editor__art');
  const score=canvas.locator('[data-id] image').first();
  const pages=win.getByRole('menu',{name:'페이지 작업',exact:true});
  const order=win.getByRole('menu',{name:'순서',exact:true});
  await button('1. 첫 곡').click();
  await canvas.click({button:'right',position:{x:5,y:5}});
  await pages.waitFor();
  assert.equal(await order.isVisible(),false);
  await win.keyboard.press('Escape');
  await win.keyboard.press('Shift+F10');
  await pages.waitFor();
  await win.keyboard.press('Escape');
  await score.click();
  await score.click({button:'right'});
  await order.waitFor();
  assert.equal(await pages.isVisible(),false);
  await win.keyboard.press('Escape');
  await win.keyboard.press('Shift+F10');
  await order.waitFor();
  assert.equal(await pages.isVisible(),false);
  assert.deepEqual(await selected(),[a,b]);
  await win.keyboard.press('Escape');
  await outline(win,'페이지');
  await page(b).click();
  await score.click({button:'right'});
  await order.waitFor();
  assert.equal(await pages.isVisible(),false);
  assert.deepEqual(await selected(),[b]);
}));

test('여러 장을 곡 목록 빈 영역과 기존 곡 행으로 드롭하고 실행 취소·다시 실행한다',()=>withBook(async ({win,button,first,second,cover,a,b,blank,page,selected,order,draft})=>{
  await outline(win,'페이지');
  await page(b).click();await page(a).click({modifiers:['Control']});
  const entries=win.locator('#entries');
  await dragPageToSong(win,page(a),entries,endOfSongs);
  await nameSong(win,'옮긴 곡');
  await win.getByRole('status').filter({hasText:'초안 자동 저장됨'}).waitFor();
  assert.deepEqual(await order(),[cover,blank,a,b]);
  assert.deepEqual(await selected(),[a,b]);
  const created=await draft();
  const id=created.entries[2].id;
  assert.deepEqual(created.pages.slice(2).map(page=>page.items[0].entryId),[id,id]);
  await win.keyboard.press('Control+z');
  assert.deepEqual(await order(),[cover,a,b,blank]);
  assert.equal(await win.locator('#entries [aria-label="3. 옮긴 곡"]').count(),0);
  await win.keyboard.press('Control+y');
  assert.deepEqual(await order(),[cover,blank,a,b]);
  await dragPageToSong(win,page(a),button('2. 빈 곡'));
  await outline(win,'곡 순서');
  assert.deepEqual(await order(),[cover,blank,a,b]);
  await button('2. 빈 곡').click();
  assert.deepEqual(await selected(),[a,b]);
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await win.getByRole('status').filter({hasText:'악보집 저장됨'}).waitFor();
  const saved=await win.evaluate(async()=>{const list=await window.folio.list();return window.folio.service(list.services[0].id);});
  assert.deepEqual(saved.entries.map(entry=>entry.id),[first.id,second.id,id]);
  assert.deepEqual(saved.pages.slice(2).map(page=>page.items[0].entryId),[second.id,second.id]);
}));

test('악보 객체 없는 장으로 만든 곡을 저장하고 다시 실행한다',()=>withBook(async ({win,button,blank,page,selected,draft})=>{
  const entries=win.locator('#entries');
  await dragPageToSong(win,page(blank),entries,endOfSongs);
  await nameSong(win,'옮긴 곡');
  await outline(win,'곡 순서');
  await button('3. 옮긴 곡').waitFor();
  await win.getByRole('status').filter({hasText:'초안 자동 저장됨'}).waitFor();
  const created=await draft();
  assert.equal(created.pages.at(-1).entryId,created.entries[2].id);
  assert.equal(created.pages.at(-1).items.length,0);
  assert.ok(created.entries[2].assetId);
  await button('3. 옮긴 곡').press('Shift+F10');
  await win.getByRole('menuitem',{name:'곡 설정',exact:true}).click();
  await button('라이브러리에도 저장').click();
  await button('새 곡으로 저장').click();
  await win.locator('#modal').waitFor({state:'hidden'});
  const published=(await draft()).entries[2];
  await outline(win,'페이지');
  await page(blank).focus();
  await win.keyboard.press('Control+z');
  await win.locator('#entries [aria-label="3. 옮긴 곡"]').waitFor({state:'detached'});
  await win.keyboard.press('Control+y');
  await outline(win,'곡 순서');
  await button('3. 옮긴 곡').waitFor();
  assert.deepEqual(await selected(),[blank]);
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await win.getByRole('status').filter({hasText:'악보집 저장됨'}).waitFor();
  await win.reload();
  await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
  await button('페이지 메뉴 검증 열기').click();
  await button('3. 옮긴 곡').click();
  assert.deepEqual(await selected(),[blank]);
  const saved=await win.evaluate(async()=>{const list=await window.folio.list();return window.folio.service(list.services[0].id);});
  assert.deepEqual(saved.entries[2],published);
}));

test('공용 장을 새 곡으로 옮긴 직후 쓴 주석도 그 곡에 남는다',()=>withBook(async ({win,button,blank,page,selected,draft})=>{
  await outline(win,'페이지');
  await page(blank).click();
  const entries=win.locator('#entries');
  await dragPageToSong(win,page(blank),entries,endOfSongs);
  await nameSong(win,'옮긴 곡');
  await outline(win,'곡 순서');
  const song=button('3. 옮긴 곡');
  await song.waitFor();
  await button('펜').click();
  await win.locator('#editor .score-editor__art').click({position:{x:35,y:40}});
  await win.locator('#editor .score-editor__art [data-id]').first().waitFor();
  await song.click();
  assert.deepEqual(await selected(),[blank]);
  const saved=await draft();
  assert.equal(saved.pages.find(p=>p.id===blank).entryId,saved.entries[2].id);
}));

test('페이지 목록의 빈 행간과 목록 끝에 해당 위치로 빈 장을 삽입한다',()=>withBook(async ({win,menu,cover,a,b,blank,page,selected,current,order})=>{
  await outline(win,'페이지');
  await page(a).click();
  const pages=win.locator('#pages');
  const gap=async (edge,next)=>pages.evaluate((node,{edge,next})=>{
    const bounds=node.getBoundingClientRect();
    const [first,second]=[edge,next].map(id=>node.querySelector(`[data-page-id="${id}"]`)?.getBoundingClientRect());
    return ((first?.bottom??bounds.top)+(second?.top??bounds.bottom))/2-bounds.top;
  },{edge,next});
  for(const [edge,next,index] of [[b,blank,3],[null,cover,0],[blank,null,4]]){
    const y=await gap(edge,next);
    await pages.click({button:'right',position:{x:8,y}});
    await menu('새 페이지 추가').waitFor();
    assert.deepEqual(await selected(),[a]);
    await menu('새 페이지 추가').click();
    const expected=[cover,a,b,blank];
    expected.splice(index,0,await current());
    assert.deepEqual(await order(),expected);
    await win.keyboard.press('Control+z');
    assert.deepEqual(await order(),[cover,a,b,blank]);
  }
}));

test('병합을 취소한 뒤 복원한 장에 그린 펜을 페이지 다시 실행에서 보존한다',()=>withBook(async ({win,button,menu,cover,a,b,blank,page,order,draft})=>{
  await button('1. 첫 곡').click();
  await outline(win,'페이지');
  await page(b).click({button:'right'});
  await menu('선택한 페이지 합치기').click();
  assert.deepEqual(await order(),[cover,b,blank]);
  await page(b).press('Control+z');
  await page(a).click();
  await button('펜').click();
  const art=win.locator('.score-editor__art');
  const {x,y,width,height}=await art.boundingBox();
  await win.mouse.move(x+width/3,y+height/3);
  await win.mouse.down();
  await win.mouse.move(x+width/2,y+height/2,{steps:6});
  await win.mouse.up();
  await win.waitForFunction(async id=>(await window.folio.loadDraft())?.pages.find(page=>page.id===id)?.items.some(item=>item.kind==='pen'),a);
  const pen=(await draft()).pages.find(item=>item.id===a).items.at(-1);
  await page(a).press('Control+y');
  assert.deepEqual(await order(),[cover,a,b,blank]);
  assert.deepEqual((await draft()).pages.find(item=>item.id===a).items.at(-1),pen);
}));

test('페이지 메뉴에서 표지를 빼고 기존 곡으로 이동한 장의 소속과 순서를 되돌린다',()=>withBook(async ({win,button,menu,second,cover,a,b,blank,page,order,selected,draft})=>{
  await outline(win,'페이지');
  await page(cover).press('Shift+F10');
  assert.equal(await menu('새 곡으로 만들기').isDisabled(),true);
  assert.equal(await menu('기존 곡으로 이동').isDisabled(),true);
  await win.keyboard.press('Escape');
  await outline(win,'곡 순서');
  await button('1. 첫 곡').click();
  await outline(win,'페이지');
  await page(cover).click({modifiers:['Control']});
  await page(b).press('Shift+F10');
  await menu('기존 곡으로 이동').press('ArrowRight');
  const destination=menu('2. 빈 곡');
  await destination.waitFor();
  assert.equal(await menu('1. 첫 곡').count(),0);
  assert.equal(await destination.evaluate(node=>node===document.activeElement),true);
  await win.keyboard.press('Escape');
  assert.equal(await menu('기존 곡으로 이동').evaluate(node=>node===document.activeElement),true);
  await win.keyboard.press('Enter');
  await win.keyboard.press('Home');
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press('Enter');
  assert.deepEqual(await order(),[cover,blank,a,b]);
  assert.deepEqual(await selected(),[a,b]);
  await win.waitForFunction(async id=>(await window.folio.loadDraft())?.pages.at(-1).entryId===id,second.id);
  assert.deepEqual((await draft()).pages.slice(2).map(page=>page.items[0].entryId),[second.id,second.id]);
  await win.keyboard.press('Control+z');
  assert.deepEqual(await order(),[cover,a,b,blank]);
  assert.deepEqual(await selected(),[cover,a,b]);
}));

test('곡이 없는 악보집에서 캔버스 메뉴로 새 곡을 만든다',()=>withBook(async ({win,button,menu,blank,page,draft})=>{
  await outline(win,'페이지');
  await page(blank).click();
  await win.locator('.score-editor__art').click({button:'right',position:{x:5,y:5}});
  assert.equal(await menu('기존 곡으로 이동').isDisabled(),true);
  await menu('새 곡으로 만들기').click();
  const dialog=win.getByRole('dialog',{name:'새 곡으로 만들기',exact:true});
  await dialog.getByRole('button',{name:'취소',exact:true}).click();
  assert.equal(await draft(),null);
  await win.locator('.score-editor__art').click({button:'right',position:{x:5,y:5}});
  await menu('새 곡으로 만들기').click();
  await nameSong(win,'옮긴 곡');
  await outline(win,'곡 순서');
  await button('1. 옮긴 곡').waitFor();
  await win.waitForFunction(async()=>Boolean((await window.folio.loadDraft())?.entries.length));
  const saved=await draft();
  assert.equal(saved.pages[0].entryId,saved.entries[0].id);
  assert.equal(saved.pages[0].shared,undefined);
},doc=>{doc.entries=[];doc.pages=doc.pages.slice(-1);}));

test('키보드로 빈 페이지 목록에 새 장을 삽입한다',()=>withBook(async ({win,menu,order})=>{
  await outline(win,'페이지');
  const tab=win.getByRole('tab',{name:'페이지',exact:true});
  await tab.press('Tab');
  await win.keyboard.press('Tab');
  assert.equal(await win.locator('#pages').evaluate(node=>node===document.activeElement),true);
  await win.keyboard.press('Shift+F10');
  assert.equal(await menu('새 페이지 추가').evaluate(node=>node===document.activeElement),true);
  await win.keyboard.press('Enter');
  assert.equal((await order()).length,1);
},doc=>{doc.entries=[];doc.pages=[];}));

test('메들리와 공용 장을 함께 옮겨 악보에 걸린 곡 소속을 통일한다',()=>withBook(async ({win,menu,first,b,blank,page,selected,draft})=>{
  await outline(win,'페이지');
  await page(b).click();
  await page(blank).click({modifiers:['Control']});
  await page(b).click({button:'right'});
  await menu('기존 곡으로 이동').click();
  await menu('1. 첫 곡').click();
  assert.deepEqual(await selected(),[b,blank]);
  await win.waitForFunction(async id=>(await window.folio.loadDraft())?.pages.at(-1).entryId===id,first.id);
  const pages=(await draft()).pages.slice(-2);
  assert.deepEqual(pages.map(page=>page.entryId),[first.id,first.id]);
  assert.deepEqual(pages[0].items.map(item=>item.entryId),[first.id,first.id]);
  assert.equal(pages[1].shared,undefined);
},doc=>doc.pages[2].items.push(...sourcePages(doc.entries[1],[{width:60,height:90}])[0].items)));

test('많은 대상 곡을 스크롤하고 키보드로 마지막 곡을 선택한다',()=>withBook(async ({win,menu,blank,page,draft})=>{
  await outline(win,'페이지');
  await page(blank).press('Shift+F10');
  await menu('기존 곡으로 이동').press('Enter');
  await win.keyboard.press('End');
  const destination=menu('42. 추가 곡 40');
  assert.equal(await destination.evaluate(node=>{
    const menu=node.closest('[role=menu]');
    const bounds=node.getBoundingClientRect();
    return node===document.activeElement&&menu.scrollTop>0&&bounds.bottom<=innerHeight;
  }),true);
  await win.keyboard.press('Enter');
  await win.waitForFunction(async()=>{
    const doc=await window.folio.loadDraft();
    return doc?.pages.at(-1).entryId===doc?.entries.at(-1).id;
  });
  const saved=await draft();
  assert.equal(saved.pages.at(-1).entryId,saved.entries[41].id);
},(doc,assetId)=>{
  for(let i=1;i<=40;i++)doc.entries.push(createEntry('추가 곡 '+i,assetId));
}));

test('#pages는 메뉴를 열기 전에는 aria-controls가 없고 열면 context-menu를 가리킨다',()=>withBook(async ({win,menu})=>{
  await outline(win,'페이지');
  const pages=win.locator('#pages');
  await pages.focus();
  assert.equal(await pages.getAttribute('aria-controls'),null);
  await win.keyboard.press('Shift+F10');
  await menu('새 페이지 추가').waitFor();
  assert.equal(await pages.getAttribute('aria-controls'),'context-menu');
},doc=>{doc.entries=[];doc.pages=[];}));
