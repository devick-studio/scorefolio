import {confirmSongSave} from './windows-redesign-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';
import {newService,defaultServiceTitle,today} from '../domain/document.mjs';

const folder=await mkdtemp(join(tmpdir(),'scorefolio-songbooks-'));
const output=process.env.SCOREFOLIO_QA_OUTPUT??folder;
await mkdir(output,{recursive:true});
const env={...process.env,SCOREFOLIO_DATA_DIR:join(folder,'data'),SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const launches=()=>electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});

let app,win;
const errors=[];
const button=name=>win.getByRole('button',{name,exact:true});
const search=()=>win.getByRole('searchbox',{name:'악보집 검색',exact:true});
const folderFilter=name=>win.getByRole('group',{name:'폴더',exact:true}).getByRole('button',{name,exact:true});
const folderAction=name=>win.getByRole('menu').getByRole('menuitem',{name,exact:true});
const removeFolder=()=>win.getByRole('dialog',{name:'폴더 삭제',exact:true});
const labelFilter=()=>win.locator('#book-label');
const books=()=>win.locator('.book-results .book-open');
const open=name=>button(name+' 열기');
const shown=()=>books().evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
const focused=control=>control.evaluate(node=>document.activeElement===node);
const context=title=>open(title).locator('.book-context');
const metadata=()=>win.locator('#metadata');
const field=name=>metadata().getByLabel(name,{exact:true});
const metadataFolder=()=>metadata().getByRole('combobox',{name:'폴더',exact:true});
const title='합창 연습 · Evening Program';
const updated='합창 연습 · Evening Program 최종';
const longTitle='성탄 공연에서 사용할 긴 악보집 이름과 곡 순서 확인 '.repeat(6).trim();

async function start(){
  app=await launches();
  win=await app.firstWindow();win.setDefaultTimeout(9000);
  win.on('pageerror',error=>errors.push(error.message));
  await win.getByRole('status').getByText('준비됨',{exact:true}).waitFor();
}

async function newFolder(name){
  await button('새 폴더').click();
  const dialog=win.getByRole('dialog',{name:'새 폴더',exact:true});
  const field=dialog.getByLabel('폴더 이름',{exact:true});
  await field.fill(name);
  await field.press('Enter');
  return dialog;
}

async function save(name){
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await win.getByRole('status').getByText('악보집 저장됨 · '+name).waitFor();
  await win.locator('#save:enabled').waitFor();
}

try {
  await start();
  await win.getByRole('heading',{name:'첫 악보집을 만들어 보세요',exact:true}).waitFor();
  assert.equal(await button('목록 보기').getAttribute('aria-pressed'),'true');
  await win.screenshot({path:join(output,'qa-songbooks-empty.png')});

  await button('새 폴더').press('Enter');
  await win.getByRole('dialog',{name:'새 폴더',exact:true}).waitFor();
  await win.keyboard.press('Escape');
  assert.ok(await focused(button('새 폴더')));
  await (await newFolder('  합창단  ')).waitFor({state:'hidden'});
  const choir=await folderFilter('합창단').getAttribute('data-folder-id');
  assert.ok(choir && choir!=='@none');
  assert.equal(await folderFilter('합창단').getAttribute('aria-pressed'),'true');
  const duplicate=await newFolder('합창단');
  await duplicate.getByRole('alert').filter({hasText:'같은 이름의 폴더'}).waitFor();
  await win.keyboard.press('Escape');

  await button('새 악보집').click();
  assert.ok(await focused(field('악보집 이름')));
  // 새 악보집 이름은 필수이고 기본 이름을 미리 채운다. 비우고 나가면 기본 이름으로 돌아간다.
  assert.equal(await field('악보집 이름').inputValue(),defaultServiceTitle(today()));
  assert.equal(await metadata().getByText('(선택)').count(),0);
  await field('악보집 이름').fill('');
  await field('악보집 이름').press('Tab');
  assert.equal(await field('악보집 이름').inputValue(),defaultServiceTitle(today()));
  await field('날짜').fill('2026-11-29');
  assert.equal(await field('악보집 이름').inputValue(),defaultServiceTitle('2026-11-29'),'기본 이름은 날짜를 따라간다');
  assert.equal(await metadataFolder().inputValue(),choir);
  await field('악보집 이름').fill(title);
  await field('날짜').fill('2026-11-29');
  await field('라벨').fill(' 연습, 합창 ');
  await save(title);
  await button('악보집 목록으로').click();
  await open(title).waitFor();
  assert.equal(await context(title).textContent(),'합창단 · 연습 · 합창');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(2480,1320));
  await win.waitForFunction(()=>innerWidth===2480);
  const listWidths=await win.locator('.book-listing').evaluate(list=>
    [...list.querySelectorAll(':scope > :is(.book-tools,.book-columns,.book-results)')].map(item=>item.getBoundingClientRect().width));
  assert.deepEqual(listWidths,[1280,1280,1280]);
  await button('표지 보기').click();
  assert.ok(await win.locator('.book-results').evaluate(list=>list.getBoundingClientRect().width>1280));
  await button('목록 보기').click();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1280,840));
  await win.waitForFunction(()=>innerWidth===1280);
  assert.equal(await button('폴더 삭제').count(),0);
  await folderFilter('합창단').click({button:'right'});
  await folderAction('삭제').click();
  await removeFolder().getByText('악보집 1권이 미분류로 이동합니다.',{exact:true}).waitFor();
  await win.keyboard.press('Escape');
  assert.ok(await focused(folderFilter('합창단')));
  await open(title).waitFor();

  await (await newFolder('임시 폴더')).waitFor({state:'hidden'});
  await folderFilter('합창단').press('Shift+F10');
  await folderAction('이름 변경').press('Enter');
  const renameFolder=win.getByRole('dialog',{name:'폴더 이름 변경',exact:true});
  const folderName=renameFolder.getByLabel('폴더 이름',{exact:true});
  assert.equal(await folderName.inputValue(),'합창단');
  await folderName.fill('임시 폴더');
  await folderName.press('Enter');
  await renameFolder.getByRole('alert').filter({hasText:'같은 이름의 폴더'}).waitFor();
  await app.evaluate(({ipcMain})=>{
    const rename=ipcMain._invokeHandlers.get('folio:renameFolder');
    ipcMain.removeHandler('folio:renameFolder');
    ipcMain.handle('folio:renameFolder',async(...args)=>{await new Promise(resolve=>setTimeout(resolve,500));return rename(...args);});
  });
  await folderName.fill('  합창단 악보  ');
  await folderName.press('Enter');
  // 저장 중에는 창이 aria-busy이고 버튼이 흐려진다.
  await win.waitForFunction(()=>document.querySelector('[aria-busy=true] button'));
  assert.equal(await renameFolder.getByRole('button',{name:'변경',exact:true}).evaluate(node=>getComputedStyle(node).opacity),'0.45');
  await renameFolder.waitFor({state:'hidden'});
  assert.equal(await folderFilter('합창단 악보').getAttribute('data-folder-id'),choir);
  assert.equal(await folderFilter('임시 폴더').getAttribute('aria-pressed'),'true');
  await button('조건 해제').click();
  await button(title+' 더보기').click();
  await button('분류 편집').click();
  assert.ok(await focused(metadataFolder()));
  await metadataFolder().selectOption({label:'임시 폴더'});
  await save(title);
  await button('악보집 목록으로').click();
  await folderFilter('임시 폴더').click();
  await open(title).waitFor();
  assert.match(await context(title).textContent(),/^임시 폴더/);
  await button(title+' 더보기').click();
  await button('분류 편집').click();
  await metadataFolder().selectOption(choir);
  await save(title);
  await button('악보집 목록으로').click();
  assert.equal(await open(title).count(),0);
  await folderFilter('합창단 악보').click();
  await open(title).dragTo(folderFilter('임시 폴더'));
  await open(title).waitFor({state:'hidden'});
  await folderFilter('임시 폴더').click();
  await open(title).waitFor();
  assert.match(await context(title).textContent(),/^임시 폴더 · 연습 · 합창$/);
  await open(title).press('Shift+F10');
  await button('폴더로 이동').click();
  const moveDialog=win.getByRole('dialog',{name:'폴더로 이동',exact:true});
  const destination=moveDialog.getByRole('combobox',{name:'이동할 폴더',exact:true});
  await destination.selectOption(choir);
  await moveDialog.getByRole('button',{name:'이동',exact:true}).click();
  await moveDialog.waitFor({state:'hidden'});
  assert.equal(await open(title).count(),0);
  assert.ok(await focused(folderFilter('임시 폴더')));
  await folderFilter('임시 폴더').click({button:'right'});
  await folderAction('삭제').click();
  await removeFolder().getByRole('button',{name:'삭제',exact:true}).click();
  await removeFolder().waitFor({state:'hidden'});
  assert.equal(await folderFilter('임시 폴더').count(),0);
  assert.ok(await focused(folderFilter('전체 악보집')));

  const samples=[
    ['2026-12-25','성탄절 공연'],['2026-12-13',longTitle],['2026-11-27','합창 파트 연습'],
    ['2026-11-22','주일 2부'],['2026-11-16','저녁 주간 연습'],['2026-11-15','주일 1부'],
    ['2026-10-28','정기 공연 리허설'],['2026-10-14','가을 합창 정기 공연'],
  ];
  await win.evaluate(async records=>{
    for(const record of records)await window.folio.saveService(record);
  },samples.map(([date,title])=>({...newService(),date,title})));
  await win.reload();
  await open('성탄절 공연').waitFor();
  const ordered=['성탄절 공연',longTitle,title,...samples.slice(2).map(([,title])=>title)];
  assert.deepEqual(await shown(),ordered.map(name=>name+' 열기'));

  await folderFilter('미분류').click();
  assert.equal(await open(title).count(),0);
  await folderFilter('합창단 악보').click();
  await labelFilter().selectOption({label:'연습'});
  assert.deepEqual(await shown(),[title+' 열기']);
  await search().fill('eVeNiNg');
  assert.deepEqual(await shown(),[title+' 열기']);
  await search().fill('2026-11-29');
  await open(title).press('Enter');
  await button('악보집 정보').click();
  await field('악보집 이름').fill(updated);
  await save(updated);
  await button('악보집 목록으로').click();
  await open(updated).waitFor();
  assert.equal(await search().inputValue(),'2026-11-29');
  assert.deepEqual([await folderFilter('합창단 악보').getAttribute('aria-pressed'),await labelFilter().inputValue()],['true','연습']);
  await button('조건 해제').click();
  assert.ok(await focused(search()));

  // 목록에서 F2나 작업 창의 '이름 변경'으로 그 자리에서 이름을 바꾼다. Esc는 취소, 빈 이름은 적용하지 않는다.
  const rename=()=>win.locator('.book-results').getByRole('textbox',{name:'악보집 이름',exact:true});
  await open(updated).press('F2');
  assert.equal(await rename().inputValue(),updated);
  await rename().fill('바꾼 이름');
  await rename().press('Escape');
  await open(updated).waitFor();
  assert.ok(await focused(open(updated)));
  await open(updated).press('F2');
  await rename().fill('바꾼 이름');
  await rename().press('Enter');
  await open('바꾼 이름').waitFor();
  assert.equal(await open(updated).count(),0);
  await button('바꾼 이름 더보기').click();
  await win.getByRole('dialog',{name:'악보집 작업',exact:true}).getByRole('button',{name:'이름 변경',exact:true}).click();
  await rename().fill('   ');
  await rename().press('Enter');
  assert.equal(await rename().count(),1,'빈 이름은 적용하지 않고 입력을 유지한다');
  await rename().fill(updated);
  await rename().press('Enter');
  await open(updated).waitFor();
  // 머리글의 악보집 이름을 두 번 누르면 그 자리에서 고친다.
  await open(updated).click();
  const heading=win.locator('#heading');
  await heading.dblclick();
  const headingName=win.locator('header').getByRole('textbox',{name:'악보집 이름',exact:true});
  assert.equal(await headingName.inputValue(),updated);
  await headingName.fill('머리글 이름');
  await headingName.press('Escape');
  assert.equal(await heading.textContent(),updated);
  await heading.dblclick();
  await headingName.fill('머리글 이름');
  await headingName.press('Enter');
  assert.equal(await heading.textContent(),'머리글 이름');
  await button('악보집 정보').click();
  assert.equal(await field('악보집 이름').inputValue(),'머리글 이름');
  await field('악보집 이름').fill(updated);
  await save(updated);
  await button('악보집 목록으로').click();
  await open(updated).waitFor();

  await search().evaluate(input=>{
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    input.value='ㅎ';
    input.dispatchEvent(new InputEvent('input',{isComposing:true}));
  });
  assert.equal(await books().count(),9,'조합 중에는 이전 검색 결과를 유지합니다.');
  await search().evaluate(input=>{
    input.value='성탄';
    input.dispatchEvent(new CompositionEvent('compositionend'));
  });
  assert.equal(await search().inputValue(),'성탄');
  assert.ok(await focused(search()));
  assert.deepEqual(await shown(),['성탄절 공연 열기',longTitle+' 열기']);
  await search().fill('일치하지 않는 제목');
  await win.getByRole('heading',{name:'조건에 맞는 악보집이 없습니다',exact:true}).waitFor();
  await button('조건 해제').press('Enter');

  await win.screenshot({path:join(output,'qa-songbooks-list.png')});
  const list=await shown();
  await button('표지 보기').press('Enter');
  assert.equal(await button('표지 보기').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await shown(),list);
  await win.emulateMedia({forcedColors:'active'});
  try {
    // 강제 색 모드는 box-shadow와 배경을 덮으므로 사용자가 실제로 보는 두꺼운 테두리 색만 비교한다.
    const marks=await win.evaluate(()=>{
      const mark=selector=>{
        const style=getComputedStyle(document.querySelector(selector));
        return {width:parseFloat(style.borderInlineStartWidth),color:style.borderInlineStartColor};
      };
      return {
        folderSelected:mark('.book-folder-row[aria-pressed=true]'),folderPlain:mark('.book-folder-row[aria-pressed=false]'),
        viewSelected:mark('.book-views button[aria-pressed=true]'),viewPlain:mark('.book-views button[aria-pressed=false]')};
    });
    const detail=JSON.stringify(marks);
    assert.ok(marks.folderSelected.width>0 && marks.folderSelected.color!==marks.folderPlain.color,`강제 색 모드에서 선택한 폴더 행이 구분됩니다. ${detail}`);
    assert.ok(marks.viewSelected.width>0 && marks.viewPlain.width===marks.viewSelected.width && marks.viewSelected.color!==marks.viewPlain.color,
      `강제 색 모드에서 눌린 보기 토글이 같은 두께의 다른 색 테두리로 구분됩니다. ${detail}`);
  } finally {
    await win.emulateMedia({forcedColors:'none'});
  }
  const moreWithin=await button(updated+' 더보기').evaluate(button=>{
    const action=button.getBoundingClientRect(),item=button.closest('.book-item').getBoundingClientRect();
    return action.top>=item.top && action.bottom<=item.bottom;
  });
  assert.ok(moreWithin,'더보기 버튼은 해당 악보집의 표지와 제목 영역 안에 표시한다.');
  await win.screenshot({path:join(output,'qa-songbooks-covers.png')});
  // 표지 보기에서도 표지를 남긴 채 그 아래에서 이름을 고친다.
  await open(updated).press('F2');
  const coverRename=await rename().evaluate(input=>{
    const item=input.closest('.book-item'),cover=item.querySelector('.book-page-thumb').getBoundingClientRect(),box=input.getBoundingClientRect();
    const title=item.querySelector('.book-title').getBoundingClientRect(),card=item.getBoundingClientRect();
    return {below:box.top>=cover.bottom,inside:box.left>=card.left-1&&box.right<=card.right+1&&box.bottom<=card.bottom,overTitle:box.top<=title.top&&box.bottom>=title.bottom};
  });
  assert.deepEqual(coverRename,{below:true,inside:true,overTitle:true});
  await win.screenshot({path:join(output,'qa-songbooks-cover-rename.png')});
  await rename().press('Escape');
  await open(updated).waitFor();
  await button(updated+' 더보기').press('Enter');
  await win.getByRole('dialog',{name:'악보집 작업',exact:true}).waitFor();
  await win.keyboard.press('Escape');
  assert.ok(await focused(button(updated+' 더보기')));

  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(920,640));
  await win.waitForFunction(()=>innerWidth<=920&&innerHeight<=640);
  for(const view of ['표지','목록']){
    await button(view+' 보기').click();
    const layout=await win.evaluate(long=>{
      const controls=[...document.querySelectorAll('.book-tools input,.book-tools button,.book-filters select,.book-folder-header button,.book-folder-row')]
        .filter(node=>node.getClientRects().length).map(node=>node.getBoundingClientRect());
      const title=[...document.querySelectorAll('.book-title')].find(node=>node.textContent===long);
      const rect=title.getBoundingClientRect(),row=title.closest('.book-open').getBoundingClientRect();
      return {
        overflow:document.body.scrollWidth>document.body.clientWidth,
        within:controls.every(box=>box.left>=0&&box.right<=innerWidth),
        overlap:controls.some((a,i)=>controls.slice(i+1).some(b=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom)),
        titleFits:rect.left>=row.left&&rect.right<=row.right&&rect.bottom<=row.bottom,
      };
    },longTitle);
    assert.deepEqual(layout,{overflow:false,within:true,overlap:false,titleFits:true});
    await win.screenshot({path:join(output,view==='표지'?'qa-songbooks-covers-small.png':'qa-songbooks-list-small.png')});
  }
  await button('표지 보기').click();
  await app.close();app=null;
  await start();
  assert.equal(await button('표지 보기').getAttribute('aria-pressed'),'true');
  await open(updated).waitFor();
  assert.equal(await context(updated).textContent(),'합창단 악보 · 연습 · 합창');
  await open(updated).click();
  await button('악보집 정보').click();
  assert.equal(await field('악보집 이름').inputValue(),updated);
  assert.equal(await metadataFolder().inputValue(),choir);
  assert.equal(await field('라벨').inputValue(),'연습, 합창');
  await button('악보집 목록으로').click();
  await folderFilter('합창단 악보').click();
  await folderFilter('합창단 악보').click({button:'right'});
  await win.screenshot({path:join(output,'qa-songbooks-folder-menu.png')});
  await folderAction('삭제').click();
  await removeFolder().getByRole('button',{name:'삭제',exact:true}).click();
  await removeFolder().waitFor({state:'hidden'});
  assert.equal(await folderFilter('합창단 악보').count(),0);
  assert.equal(await folderFilter('미분류').getAttribute('aria-pressed'),'true');
  assert.ok(await focused(folderFilter('미분류')));
  await open(updated).waitFor();
  await win.reload();
  await folderFilter('미분류').click();
  assert.equal(await folderFilter('합창단 악보').count(),0);
  await open(updated).click();
  await button('악보집 정보').click();
  assert.equal(await metadataFolder().inputValue(),'');
  assert.equal(await field('라벨').inputValue(),'연습, 합창');
  assert.deepEqual(errors,[]);
  console.log('Windows 악보집 탐색 검증 통과 · 날짜순 전체, 폴더 및 라벨, 검색·조합 입력, 키보드, 920×640, 보기 재시작',output);
} catch(error) {
  if(win)console.error((await win.locator('body').innerText()).slice(-2200));
  throw error;
} finally {await app?.close();}
