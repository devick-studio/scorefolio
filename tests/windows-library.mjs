import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {PDFDocument} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {command} from './windows-redesign-helpers.mjs';
import {Store} from '../domain/store.mjs';
import {newService,createEntry,sourcePages} from '../domain/document.mjs';

const folder=await mkdtemp(join(tmpdir(),'scorefolio-library-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:folder,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const store=new Store(join(folder,'library.sqlite'));
const image=createCanvas(480,620);
const ctx=image.getContext('2d');
ctx.fillStyle='white';ctx.fillRect(0,0,480,620);
ctx.fillStyle='black';
for (const top of [110,200,290,380]) {
  for (let i=0;i<5;i++) ctx.fillRect(40,top+i*6,400,1);
  for (let x=62;x<440;x+=52) {
    ctx.beginPath();ctx.ellipse(x,top+12,5,3,-.3,0,Math.PI*2);ctx.fill();
    ctx.fillRect(x+4,top-10,1,22);
  }
}
const asset=store.putAsset(image.toBuffer('image/png'),'image/png');
const history=newService();
const entry=createEntry('기쁨의 노래',asset.id);
entry.label='주일 반주';entry.key='D';
history.entries.push(entry);
history.pages.push(...sourcePages(entry,[{width:480,height:620}]));
history.pages[0].form='전주 → 1절 → 후렴 → 2절 → 후렴';
history.pages.push({...structuredClone(history.pages[0]),id:'second-page',form:'후렴'});
store.saveService(history);
const draft=newService();draft.title='작업 중인 악보집';store.saveDraft(draft);
store.close();

let app;
try {
  const exe=process.env.SCOREFOLIO_TEST_EXE;
  app=await electron.launch({...(exe?{executablePath:exe,args:[]}:{args:['.']}),env});
  const win=await app.firstWindow();win.setDefaultTimeout(8000);
  const errors=[];
  win.on('pageerror',e=>errors.push(e.message));
  const btn=name=>win.getByRole('button',{name,exact:true});
  const field=name=>win.getByRole('textbox',{name,exact:true});
  const modal=win.locator('#modal');
  const action=name=>win.getByRole('menuitem',{name,exact:true});
  async function versionAction(name){await btn('버전 작업').click();await action(name).click();}
  const state=()=>win.evaluate(async()=>({catalog:await window.folio.list(),draft:await window.folio.loadDraft()}));
  await win.getByRole('status').filter({hasText:'초안을 복구했습니다'}).waitFor();
  await btn('곡 라이브러리').click();
  const resize=async(width,height)=>{
    await app.evaluate(({BrowserWindow},{width,height})=>BrowserWindow.getAllWindows()[0].setContentSize(width,height),{width,height});
    await win.waitForFunction(({width,height})=>innerWidth===width&&innerHeight===height,{width,height});
  };
  const layout=()=>win.evaluate(()=>{
    const bounds=selector=>document.querySelector(selector).getBoundingClientRect();
    const sheet=bounds('.library-preview'),detail=bounds('.library-detail'),info=bounds('.library-arrangement-info');
    const pane=document.querySelector('.library-detail');
    return {width:sheet.width,height:sheet.height,bottom:sheet.bottom,detailBottom:detail.bottom,
      actionsBottom:bounds('.library-arrangement-info > .row').bottom,infoBottom:info.bottom,
      verticalGap:sheet.top-info.bottom,overflow:pane.scrollWidth-pane.clientWidth,
      gap:sheet.left-info.right,infoWidth:info.width,indexWidth:bounds('.library-index').width};
  });
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(920,640));
  await win.waitForFunction(()=>innerWidth<=920&&innerHeight<=640);
  const compact=await layout();
  assert.ok(compact.width>=220&&compact.bottom<=compact.detailBottom&&compact.actionsBottom<=compact.infoBottom);
  const baseDpr=await win.evaluate(()=>devicePixelRatio);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5));
  await win.waitForFunction(base=>Math.abs(devicePixelRatio/base-1.5)<.04,baseDpr);
  const stacked=await layout();
  assert.ok(stacked.verticalGap>=12&&stacked.overflow<=1);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
  await resize(2480,1320);
  const wide=await layout();
  assert.ok(wide.width>=650&&wide.width>compact.width*1.8,'큰 창의 악보 미리보기는 읽을 수 있는 크기로 커져야 합니다.');
  assert.ok(wide.gap>=12&&wide.gap<=32&&wide.infoWidth<=421&&wide.indexWidth<=305);
  assert.ok(wide.bottom<=wide.detailBottom&&Math.abs(wide.width/wide.height-210/297)<.002);
  await resize(2480,710);
  const short=await layout();
  assert.ok(short.width<wide.width&&short.bottom<=short.detailBottom);
  await resize(1280,840);
  async function chooseTheme(theme){
    await btn('보기').click();
    await win.getByRole('menuitemradio',{name:theme,exact:true}).click();
  }
  for(const [theme,expected] of [
    ['어두운 테마',{accent:'#abbed3','accent-surface':'#303b48',focus:'#b2c7e0',paper:'#24272b'}],
    ['밝은 테마',{accent:'#465b75','accent-surface':'#e8edf4',focus:'#486a91',paper:'#fff'}]
  ]){
    await chooseTheme(theme);
    const colors=await win.evaluate(()=>{
      const style=getComputedStyle(document.documentElement);
      return Object.fromEntries(['accent','accent-hover','accent-ink','accent-surface','focus','primary-ink','paper']
        .map(name=>[name,style.getPropertyValue('--'+name).trim()]));
    });
    const luminance=value=>{
      const hex=value.slice(1);
      const channels=hex.length===3?[...hex].map(digit=>digit.repeat(2)):hex.match(/../g);
      return channels.map(channel=>parseInt(channel,16)/255)
        .map(s=>s<=.04045?s/12.92:((s+.055)/1.055)**2.4)
        .reduce((total,s,index)=>total+s*[.2126,.7152,.0722][index],0);
    };
    const contrast=(a,b)=>{
      const values=[luminance(colors[a]),luminance(colors[b])];
      return (Math.max(...values)+.05)/(Math.min(...values)+.05);
    };
    for(const [token,value] of Object.entries(expected))assert.equal(colors[token],value,theme+' '+token);
    assert.ok(contrast('accent','primary-ink')>=4.5&&contrast('accent-hover','primary-ink')>=4.5);
    assert.ok(contrast('accent-ink','accent-surface')>=4.5&&contrast('focus','paper')>=3&&contrast('focus','accent-surface')>=3);
  }
  await win.emulateMedia({forcedColors:'active'});
  assert.equal(await win.locator('.library-preview svg').evaluate(sheet=>getComputedStyle(sheet).forcedColorAdjust),'none');
  assert.deepEqual(await btn('모든 곡').evaluate(filter=>{
    const selected=getComputedStyle(filter).borderInlineStartColor;
    const unselected=getComputedStyle(document.querySelector('.library-scope button[aria-pressed=false]')).borderInlineStartColor;
    return [selected!==unselected,filter.getAttribute('aria-pressed')];
  }),[true,'true']);
  await win.emulateMedia({forcedColors:'none'});
  assert.equal(await win.getByRole('checkbox',{name:'즐겨찾기',exact:true}).count(),0);
  await btn('즐겨찾기').click();
  assert.equal(await btn('즐겨찾기').getAttribute('aria-pressed'),'true');
  assert.equal(await btn('모든 곡').getAttribute('aria-pressed'),'false');
  await win.getByText('조건에 맞는 곡이 없습니다.',{exact:true}).waitFor();
  await btn('모든 곡').click();
  const search=win.getByRole('searchbox',{name:'곡 검색'});
  await search.focus();
  await win.keyboard.insertText('기쁨');
  await win.keyboard.insertText('의');
  assert.equal(await search.inputValue(),'기쁨의');
  assert.equal(await search.evaluate(input=>input===document.activeElement),true);
  await search.fill('');
  const songRow=btn('곡 선택 기쁨의 노래');
  await songRow.click();
  await songRow.click({button:'right'});
  const songMenu=win.getByRole('menu',{name:'라이브러리 곡 작업',exact:true});
  await songMenu.waitFor();
  assert.deepEqual(await songMenu.getByRole('menuitem').allTextContents(),[
    '곡 이름 변경','이 곡이 포함된 악보집','즐겨찾기 지정','버전 가져오기','곡 휴지통으로'
  ]);
  await win.keyboard.press('ArrowDown');
  assert.equal(await songMenu.getByRole('menuitem',{name:'이 곡이 포함된 악보집'}).evaluate(node=>document.activeElement===node),true);
  await win.keyboard.press('Escape');
  await songMenu.waitFor({state:'hidden'});
  assert.equal(await songRow.evaluate(node=>document.activeElement===node),true);
  await btn('곡 작업').click();
  await action('곡 이름 변경').click();
  await modal.getByLabel('곡명',{exact:true}).waitFor();
  assert.doesNotMatch(await modal.innerText(),/악보 원본|휴지통으로|즐겨찾기/);
  await modal.getByRole('button',{name:'취소',exact:true}).click();
  await songRow.press('Shift+F10');
  await action('즐겨찾기 지정').click();
  await btn('즐겨찾기').click();
  await songRow.waitFor();
  await btn('모든 곡').click();
  await songRow.press('Shift+F10');
  await action('곡 이름 변경').click();
  await field('곡명').fill('기쁨의 노래 ');
  await btn('변경 저장').click();
  await win.waitForFunction(()=>!document.getElementById('modal').open&&document.activeElement?.classList.contains('library-song'));
  assert.equal((await win.locator('#songs').innerText()).includes(asset.id.slice(0,8)),false);
  assert.equal(await btn('영구 삭제').count(),0);
  assert.equal(await win.getByRole('group',{name:'원본 1',exact:true}).count(),0);
  const versionOutput=join(folder,'version.pdf');
  await app.evaluate(({dialog},filePath)=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath});
  },versionOutput);
  const arrangementRow=btn('버전 선택 주일 반주');
  await arrangementRow.press('Shift+F10');
  const versionMenu=win.getByRole('menu',{name:'라이브러리 버전 작업',exact:true});
  await versionMenu.waitFor();
  const versionActions=await versionMenu.getByRole('menuitem').allTextContents();
  for(const command of ['악보 편집','악보 미리보기','버전 PDF','버전 설정','변경 이력','「작업 중인 악보집」에 추가','우선 버전 지정','버전 복제'])
    assert.ok(versionActions.includes(command));
  assert.equal(versionActions.at(-1),'버전 휴지통으로');
  await versionMenu.getByRole('menuitem',{name:'버전 PDF',exact:true}).click();
  await versionMenu.waitFor({state:'hidden'});
  assert.equal(await arrangementRow.evaluate(node=>document.activeElement===node),true);
  await win.getByRole('status').filter({hasText:'PDF 내보내기 완료'}).waitFor();
  assert.equal((await PDFDocument.load(await readFile(versionOutput))).getPageCount(),2);
  // 라이브러리 보기에서도 파일 메뉴로 설정을 바꿀 수 있고, 버전 PDF가 설정을 따른다.
  await command(win,'파일','PDF 내보내기 설정');
  const layoutDialog=win.getByRole('dialog',{name:'PDF 내보내기 설정'});
  await layoutDialog.getByRole('radio',{name:'두 쪽씩 (A4 가로)'}).check();
  await layoutDialog.getByRole('button',{name:'닫기',exact:true}).click();
  const spreadOutput=join(folder,'version-spread.pdf');
  await app.evaluate(({dialog},filePath)=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath});
  },spreadOutput);
  await arrangementRow.press('Shift+F10');
  await versionMenu.waitFor();
  await versionMenu.getByRole('menuitem',{name:'버전 PDF',exact:true}).click();
  await versionMenu.waitFor({state:'hidden'});
  await win.waitForFunction(()=>document.querySelector('#status').textContent.includes('PDF 내보내기 완료'));
  const spreadPdf=await PDFDocument.load(await readFile(spreadOutput));
  const sheetSize=spreadPdf.getPage(0).getSize();
  assert.ok(sheetSize.width>sheetSize.height,'두 쪽씩 버전 PDF의 첫 장은 가로입니다.');
  assert.equal(spreadPdf.getPageCount(),1);
  const previewButton=btn('악보 미리보기'),previewSheet=previewButton.locator('svg');
  const previewSize=await previewSheet.boundingBox();
  await previewButton.hover();
  assert.deepEqual(await previewSheet.boundingBox(),previewSize);
  assert.equal(await previewSheet.evaluate(sheet=>getComputedStyle(sheet).transform),'none');
  await previewButton.click();
  await win.keyboard.press('ArrowRight');
  await modal.getByText('2 / 2페이지',{exact:true}).waitFor();
  await win.keyboard.press('ArrowLeft');
  await modal.getByText('1 / 2페이지',{exact:true}).waitFor();
  await btn('닫기').click();
  await versionAction('버전 설정');
  await field('버전 이름').fill('청년부 반주');
  await field('키').fill('G');
  await win.getByRole('spinbutton',{name:'BPM',exact:true}).fill('0');
  await btn('변경 저장').click();
  await modal.getByRole('alert').filter({hasText:'양의 정수'}).waitFor();
  await win.getByRole('spinbutton',{name:'BPM',exact:true}).fill('116');
  await field('레퍼런스 URL').fill('file:///example');
  await btn('변경 저장').click();
  await modal.getByRole('alert').filter({hasText:'HTTP'}).waitFor();
  await field('레퍼런스 URL').fill('https://example.org/listen');
  await field('메모').fill('둘째 장 뒤에 한 번 반복');
  await btn('변경 저장').click();
  await win.waitForFunction(()=>!document.getElementById('modal').open&&document.activeElement?.classList.contains('library-choice'));
  assert.equal(await btn('「작업 중인 악보집」에 추가').count(),1);
  await chooseTheme('어두운 테마');
  await btn('악보 편집').click();
  await modal.locator('.score-editor__art [data-id]').first().click();
  for(const selector of ['.score-editor__outline','.score-editor__handle']){
    assert.equal(await modal.locator(selector).first().evaluate(shape=>getComputedStyle(shape).stroke),'rgb(70, 91, 117)');
  }
  const pageJump=modal.getByRole('textbox',{name:'편집 페이지',exact:true});
  const previousPage=btn('이전 페이지'),nextPage=btn('다음 페이지');
  const thumbnails=modal.getByRole('navigation',{name:'페이지 썸네일'});
  const firstPage=thumbnails.getByRole('button',{name:'1페이지',exact:true});
  const secondPage=thumbnails.getByRole('button',{name:'2페이지',exact:true});
  const jump=async value=>{
    await pageJump.fill(value);
    await pageJump.press('Enter');
  };
  assert.equal(await pageJump.inputValue(),'1');
  assert.equal(await previousPage.isDisabled(),true);
  assert.equal(await firstPage.getAttribute('aria-current'),'page');
  await nextPage.click();
  assert.equal(await pageJump.inputValue(),'2');
  assert.equal(await nextPage.isDisabled(),true);
  await previousPage.click();
  assert.equal(await pageJump.inputValue(),'1');
  await pageJump.fill('2');
  await pageJump.dispatchEvent('compositionstart');
  await pageJump.press('Enter');
  assert.equal(await firstPage.getAttribute('aria-current'),'page');
  await pageJump.dispatchEvent('compositionend');
  for(const invalid of ['','0','3','1.5','1e0']){
    await jump(invalid);
    assert.equal(await pageJump.inputValue(),'1');
    assert.equal(await firstPage.getAttribute('aria-current'),'page');
  }
  await firstPage.press('ArrowDown');
  assert.equal(await secondPage.evaluate(node=>document.activeElement===node),true);
  assert.equal(await secondPage.getAttribute('aria-current'),'page');
  await secondPage.press('Home');
  assert.equal(await firstPage.evaluate(node=>document.activeElement===node),true);
  await firstPage.press('End');
  assert.equal(await secondPage.evaluate(node=>document.activeElement===node),true);
  await secondPage.press('ArrowUp');
  assert.equal(await firstPage.evaluate(node=>document.activeElement===node),true);
  await jump('2');
  const longForm='후렴 → 브리지 → '.repeat(25);
  await field('페이지 송폼').fill(longForm);
  await modal.getByRole('button',{name:'텍스트',exact:true}).click();
  await modal.locator('.score-editor__art').click({position:{x:60,y:75}});
  await field('악보 텍스트').fill('둘째 장 연습');
  await jump('1');
  assert.equal(await field('페이지 송폼').inputValue(),'전주 → 1절 → 후렴 → 2절 → 후렴');
  assert.equal(await modal.locator('.score-editor__art').getByText('둘째 장 연습',{exact:true}).count(),0);
  await jump('2');
  await modal.locator('.score-editor__art').getByText('둘째 장 연습',{exact:true}).waitFor();
  assert.equal(await field('페이지 송폼').inputValue(),longForm);
  await field('페이지 송폼').press('Home');
  assert.equal(await pageJump.inputValue(),'2');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(920,640));
  await win.waitForFunction(()=>innerWidth<=920&&innerHeight<=640);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5));
  await win.waitForFunction(base=>Math.abs(devicePixelRatio/base-1.5)<.04,baseDpr);
  await thumbnails.waitFor({state:'hidden'});
  assert.equal(await pageJump.isVisible(),true);
  assert.equal(await btn('현재 버전 업데이트').isVisible(),true);
  const compactEditor=await win.evaluate(()=>{
    const dialog=document.getElementById('modal');
    const bounds=selector=>dialog.querySelector(selector).getBoundingClientRect().toJSON();
    return {height:innerHeight,dialog:dialog.getBoundingClientRect().toJSON(),viewport:bounds('.score-editor__viewport'),
      controls:bounds('.library-editor-controls'),footer:bounds('.library-editor-footer'),navigation:bounds('.library-editor-navigation')};
  });
  assert.ok(compactEditor.viewport.height>80&&compactEditor.footer.bottom<=compactEditor.dialog.bottom&&
    compactEditor.dialog.bottom<=compactEditor.height,JSON.stringify(compactEditor));
  await jump('1');
  assert.equal(await previousPage.isDisabled(),true);
  await jump('2');
  assert.equal(await nextPage.isDisabled(),true);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
  await resize(1280,840);
  await modal.getByText('버전 정보',{exact:true}).click();
  await field('버전 이름').fill('라이브 연주');
  await field('키').fill('Ab');
  await field('메모').fill('마지막 장 한 번 반복');
  const lock=await btn('현재 버전 업데이트').evaluate(save=>{
    save.click();
    const modal=document.querySelector('#modal'),input=modal.querySelector('input');
    input.focus();
    const cancelPrevented=!modal.dispatchEvent(new Event('cancel',{cancelable:true}));
    return {inputFocused:document.activeElement===input,cancelPrevented};
  });
  await modal.waitFor({state:'hidden'});
  await btn('악보 편집').click();
  await jump('2');
  await modal.locator('.score-editor__art').getByText('둘째 장 연습',{exact:true}).waitFor();
  await field('페이지 송폼').fill('취소할 변경');
  await modal.getByText('페이지 관리',{exact:true}).click();
  await btn('빈 페이지 추가').click();
  assert.equal(await pageJump.inputValue(),'3');
  assert.equal(await field('페이지 송폼').inputValue(),'');
  await field('페이지 송폼').fill('추가한 장');
  await btn('앞으로 이동').click();
  assert.equal(await pageJump.inputValue(),'2');
  await jump('3');
  assert.equal(await field('페이지 송폼').inputValue(),'취소할 변경');
  await jump('2');
  await btn('뒤로 이동').click();
  assert.equal(await pageJump.inputValue(),'3');
  assert.equal(await field('페이지 송폼').inputValue(),'추가한 장');
  await btn('페이지 제거').click();
  assert.equal(await pageJump.inputValue(),'2');
  assert.equal(await field('페이지 송폼').inputValue(),'취소할 변경');
  for(let i=0;i<16;i++)await btn('페이지 복제').click();
  assert.equal(await pageJump.inputValue(),'18');
  const lastPage=thumbnails.getByRole('button',{name:'18페이지',exact:true});
  await lastPage.locator('svg defs').waitFor({state:'attached'});
  assert.equal(await firstPage.locator('svg defs').count(),0,'멀리 떨어진 썸네일은 아직 렌더링하지 않습니다.');
  assert.ok(await thumbnails.evaluate(node=>node.scrollTop>0));
  await lastPage.press('Home');
  await firstPage.locator('svg defs').waitFor({state:'attached'});
  assert.equal(await firstPage.evaluate(node=>document.activeElement===node),true);
  await btn('취소').click();
  await win.getByRole('dialog',{name:'변경 사항을 버릴까요?',exact:true}).getByRole('button',{name:'버리기',exact:true}).click();
  await modal.waitFor({state:'hidden'});
  const result=await state();
  assert.deepEqual(result.draft,draft);
  const versions=result.catalog.songs[0].arrangements[0].versions;
  assert.equal(versions.length,3);
  assert.equal(versions[0].pages[1].form,longForm);
  assert.ok(versions[0].pages[1].defaultHeaderBottom>100 && versions[0].pages[1].items[0].y>=versions[0].pages[1].defaultHeaderBottom,
    '여러 줄 송폼 아래에 기본 악보를 배치해야 합니다.');
  assert.deepEqual(lock,{inputFocused:false,cancelPrevented:true});
  assert.equal(versions[0].pages[1].items.filter(o=>o.text==='둘째 장 연습').length,1);
  assert.ok(versions.slice(1).every(v=>v.summary && !Object.hasOwn(v,'pages')),'이력 버전은 목록에서 본문을 빼고 요약만 둡니다.');
  const previous=await win.evaluate(id=>window.folio.version(id),versions[1].id);
  assert.equal(previous.pages.length,versions[1].pageCount);
  assert.equal(previous.pages[1].items.some(o=>o.text==='둘째 장 연습'),false);
  assert.deepEqual(versions.map(v=>v.entry.key),['Ab','G','D']);
  assert.deepEqual(versions.map(v=>v.entry.label),['라이브 연주','청년부 반주','주일 반주']);
  for (const version of versions.slice(0,2)) {
    assert.equal(version.entry.bpm,116);
    assert.equal(version.entry.referenceUrl,'https://example.org/listen');
  }
  assert.equal(versions[0].entry.memo,'마지막 장 한 번 반복');
  assert.equal(versions[1].entry.memo,'둘째 장 뒤에 한 번 반복');
  await versionAction('변경 이력');
  await modal.getByText('주일 반주',{exact:true}).waitFor();
  await modal.getByText('116',{exact:true}).first().waitFor();
  await modal.locator('.library-version').nth(1).getByText(previous.pages.length+'페이지',{exact:true}).waitFor();
  await modal.locator('.library-version').nth(1).getByRole('button',{name:'미리보기',exact:true}).click();
  await modal.getByText('1 / '+previous.pages.length+'페이지',{exact:true}).waitFor();
  await btn('닫기').click();
  assert.deepEqual(await win.evaluate(id=>window.folio.service(id),history.id),history);
  await btn('「작업 중인 악보집」에 추가').click();
  const outlineEntry=btn('1. 기쁨의 노래');
  await outlineEntry.dblclick();
  const title=modal.getByRole('combobox',{name:'곡명'});
  await btn('라이브러리에도 저장').click();
  await btn('현재 버전 업데이트').waitFor();
  await title.fill('쁨의');
  await modal.getByRole('option',{name:'기쁨의 노래'}).waitFor();
  await btn('새 곡으로 저장').waitFor();
  assert.equal(await title.evaluate(input=>{
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    return input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  }),true);
  assert.equal(await modal.getByRole('option',{name:'기쁨의 노래'}).count(),0);
  assert.equal(await title.inputValue(),'쁨의');
  await title.evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionend')));
  await title.press('ArrowDown');
  await title.press('Enter');
  assert.equal(await title.inputValue(),'기쁨의 노래');
  await btn('새 버전으로 저장').waitFor();
  const memo=field('메모');
  await memo.fill('저장 충돌 뒤 다시 시도');
  await win.evaluate(async()=>{
    const song=(await window.folio.list()).songs[0];
    await window.folio.updateArrangement(song.arrangements[0].id,{key:'A'});
  });
  await btn('현재 버전 업데이트').click();
  await btn('업데이트').click();
  await modal.getByRole('alert').filter({hasText:'새 버전'}).waitFor();
  assert.equal(await memo.inputValue(),'저장 충돌 뒤 다시 시도');
  assert.notEqual((await state()).draft.entries[0].memo,'저장 충돌 뒤 다시 시도');
  await btn('새 버전으로 저장').click();
  await modal.waitFor({state:'hidden'});
  const related=(await state()).catalog.songs;
  assert.equal(related.length,1);
  assert.equal(related[0].arrangements.length,2);
  assert.ok(related[0].arrangements.some(a=>a.versions[0].entry.memo==='저장 충돌 뒤 다시 시도'));
  await outlineEntry.dblclick();
  await btn('라이브러리에도 저장').click();
  await title.fill('  기쁨의    노래  ');
  await btn('새 버전으로 저장').waitFor();
  await title.fill('쁨의');
  await modal.getByRole('option',{name:'기쁨의 노래'}).click();
  assert.equal(await title.inputValue(),'기쁨의 노래');
  await title.fill('쁨의');
  await btn('새 곡으로 저장').click();
  await modal.waitFor({state:'hidden'});
  assert.deepEqual((await state()).catalog.songs.map(song=>song.title).sort(),['기쁨의 노래','쁨의']);
  await btn('곡 라이브러리').click();
  await btn('곡 선택 기쁨의 노래').click();
  await songRow.click({button:'right'});
  await action('곡 휴지통으로').click();
  await songRow.waitFor({state:'hidden'});
  assert.equal(await btn('곡 선택 쁨의').evaluate(node=>document.activeElement===node),true);
  await btn('휴지통').click();
  await btn('복구').click();
  await btn('곡 목록으로').click();
  await btn('곡 선택 기쁨의 노래').click();
  await btn('곡 작업').click();await action('곡 휴지통으로').click();await btn('휴지통').click();
  await btn('영구 삭제').click();
  await win.getByRole('dialog',{name:'「기쁨의 노래」을(를) 영구 삭제할까요?',exact:true}).getByRole('button',{name:'취소',exact:true}).click();
  assert.equal(await btn('영구 삭제').count(),1);
  await btn('휴지통 비우기').click();
  await win.getByRole('dialog',{name:'휴지통을 비울까요?',exact:true}).getByRole('button',{name:'휴지통 비우기',exact:true}).click();
  await win.getByText('휴지통이 비어 있습니다.',{exact:true}).waitFor();
  assert.deepEqual((await state()).catalog.songs.map(song=>song.title),['쁨의']);
  assert.equal((await state()).draft.title,draft.title);
  assert.deepEqual(await win.evaluate(id=>window.folio.service(id),history.id),history);

  const beforeReregister=(await state()).draft.entries[0];
  await btn('곡 목록으로').click();
  await win.locator('.library-choice[aria-current=true]').click({button:'right'});
  await action('버전 휴지통으로').click();
  await win.getByText('등록된 버전이 없습니다.',{exact:true}).waitFor();
  await btn('악보집').click();
  await btn('악보집 정보').click();
  const bookName=field('악보집 이름'),changedTitle=draft.title+' 새 이름';
  await bookName.evaluate((input,title)=>{
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}));
    input.value=title;
    input.dispatchEvent(new InputEvent('input',{bubbles:true}));
  },changedTitle);
  const choices=win.locator('.save-choices');
  const mode=choices.getByRole('combobox',{name:'저장 방식'});
  assert.equal(await mode.inputValue(),'bookOnly');
  await mode.selectOption('version');
  await choices.getByRole('combobox',{name:'대상 곡',exact:true}).selectOption(beforeReregister.songId);
  await choices.getByRole('button',{name:'저장',exact:true}).click();
  await win.waitForFunction(async({title,versionId})=>{
    const saved=await window.folio.loadDraft();
    return saved?.title===title&&saved.entries[0].versionId!==versionId;
  },{title:changedTitle,versionId:beforeReregister.versionId});
  const relinked=(await state()).draft.entries[0];
  assert.equal(relinked.assetId,beforeReregister.assetId);
  assert.notEqual(relinked.arrangementId,beforeReregister.arrangementId);
  const registered=await win.evaluate(id=>window.folio.service(id),draft.id);
  assert.equal(registered.title,draft.title);
  assert.equal(registered.entries[0].versionId,relinked.versionId);
  await btn('곡 라이브러리').click();
  await btn('버전 작업').waitFor();
  const activeVersions=async()=>(await state()).catalog.songs[0].arrangements.filter(a=>!a.deleted);
  const restoredVersions=await activeVersions();
  assert.equal(restoredVersions.length,1);
  assert.equal(restoredVersions[0].id,relinked.arrangementId);
  assert.deepEqual(restoredVersions[0].versions.map(v=>v.id),[relinked.versionId]);
  await btn('악보집').click();
  for(let i=0;i<2;i++){
    await win.keyboard.press('Control+s');
    await win.waitForFunction(()=>!document.getElementById('save').disabled);
  }
  assert.deepEqual(await activeVersions(),restoredVersions);
  const resaved=await win.evaluate(id=>window.folio.service(id),draft.id);
  assert.equal(resaved.title,changedTitle);
  assert.equal(resaved.entries[0].versionId,relinked.versionId);
  assert.deepEqual(errors,[]);
  console.log('Windows 곡 라이브러리 검증 통과 · 방향키 미리보기, 버전 정보와 변경 이력, 곡명 입력·저장 충돌 후 재시도, 휴지통·재등록');
} finally {
  await app?.close();
  await rm(folder,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
