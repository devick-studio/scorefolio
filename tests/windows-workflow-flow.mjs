import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {_electron as electron} from 'playwright-core';
import {attachVersion,createEntry,newService,sourcePages} from '../domain/document.mjs';
import {Store} from '../domain/store.mjs';
import {command,outline} from './windows-redesign-helpers.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=','base64');
const bookTitle='작업 흐름 악보집';

// 라이브러리 곡 둘(첫째 노래는 우선 버전), 폴더 하나, 첫째 노래 두 페이지를 담은 악보집 하나를 만든다.
function fixture(folder){
  const store=new Store(join(folder,'library.sqlite'));
  try {
    const asset=store.putAsset(new Uint8Array(png),'image/png');
    const size={width:60,height:90};
    function arrangement(title,pageCount){
      const entry={...createEntry(title,asset.id),label:'기본 버전'};
      const doc=newService();
      doc.entries=[entry];doc.pages=sourcePages(entry,Array(pageCount).fill(size));
      return store.saveArrangement(doc,entry.id).entries[0];
    }
    const first=arrangement('첫째 노래',2);
    arrangement('둘째 노래',1);
    store.updateArrangement(first.arrangementId,{preferred:true});
    const folderRecord=store.createFolder('찬양팀');
    const version=store.list().songs.flatMap(song=>song.arrangements).flatMap(group=>group.versions).find(item=>item.id===first.versionId);
    const book={...newService(),title:bookTitle,folderId:folderRecord.id};
    attachVersion(book,version);
    store.saveService(book);
  } finally {store.close();}
}

async function withApp(run){
  const folder=await mkdtemp(join(tmpdir(),'scorefolio-workflow-flow-'));
  const env={...process.env,SCOREFOLIO_DATA_DIR:folder,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath=process.env.SCOREFOLIO_TEST_EXE;
  let app;
  try {
    fixture(folder);
    app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
    const win=await app.firstWindow();
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1280,860));
    win.setDefaultTimeout(5000);
    const errors=[];
    win.on('pageerror',error=>errors.push(error.message));
    await win.locator('#status').filter({hasText:'준비됨'}).waitFor();
    const button=name=>win.getByRole('button',{name,exact:true});
    const focused=locator=>locator.evaluate(node=>node===document.activeElement);
    const draft=()=>win.evaluate(()=>window.folio.loadDraft());
    await run({app,win,button,focused,draft});
    assert.deepEqual(errors,[]);
  } finally {
    await app?.close();
    await rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
}
const entryTitles=win=>win.locator('#entries .list-btn').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
async function openBook(win,button){
  await button(bookTitle+' 열기').click();
  await outline(win,'곡 순서');
}

test('곡 추가 창은 추가한 뒤에도 열려 있고 이번 창에서 추가한 곡 수를 누적한다',()=>withApp(async ({win,button,focused})=>{
  await button('새 악보집').click();
  await outline(win,'곡 순서');
  await button('곡 추가').click();
  const picker=win.getByRole('dialog',{name:'곡 추가',exact:true});
  const inPicker=name=>picker.getByRole('button',{name,exact:true});
  assert.deepEqual(await picker.locator('.workflow-actions button').allTextContents(),['완료','악보집에 추가']);
  await inPicker('곡 선택 첫째 노래').click();
  assert.equal(await picker.locator('[title="우선 버전"]').textContent(),'★','우선 버전 표시는 툴팁으로 뜻을 알립니다.');
  await inPicker('곡 선택 둘째 노래').click();
  await inPicker('악보집에 추가').click();
  await inPicker('곡 선택 첫째 노래').click();
  await inPicker('악보집에 추가').click();
  const summary=picker.locator('.song-picker-summary');
  await summary.getByText('2곡 추가됨 · 마지막: 첫째 노래',{exact:true}).waitFor();
  assert.equal(await summary.getAttribute('aria-live'),'polite');
  assert.equal(await picker.isVisible(),true,'추가한 뒤에도 곡 추가 창을 유지합니다.');
  assert.equal(await inPicker('곡 선택 첫째 노래').locator('.song-picker-added').textContent(),'추가됨');
  await inPicker('완료').click();
  await picker.waitFor({state:'hidden'});
  assert.deepEqual(await entryTitles(win),['1. 둘째 노래','2. 첫째 노래']);
  assert.equal(await focused(button('2. 첫째 노래')),true,'창을 닫으면 마지막에 추가한 곡에 초점을 둡니다.');

  // 같은 버전을 두 번 추가하면 두 곡으로 센다. 누적은 창을 새로 열 때마다 처음부터 센다.
  await button('곡 추가').click();
  assert.equal(await summary.textContent(),'');
  await inPicker('곡 선택 둘째 노래').click();
  await inPicker('악보집에 추가').click();
  await summary.getByText('1곡 추가됨 · 마지막: 둘째 노래',{exact:true}).waitFor();
  await inPicker('악보집에 추가').click();
  await summary.getByText('2곡 추가됨 · 마지막: 둘째 노래',{exact:true}).waitFor();
  assert.equal(await inPicker('곡 선택 둘째 노래').locator('.song-picker-added').textContent(),'추가됨 ×2');
  assert.equal(await inPicker('곡 선택 첫째 노래').locator('.song-picker-added').count(),0);
  await win.keyboard.press('Escape');
  await picker.waitFor({state:'hidden'});
  assert.deepEqual(await entryTitles(win),['1. 둘째 노래','2. 첫째 노래','3. 둘째 노래','4. 둘째 노래']);
}));

test('곡 설정은 악보집 적용이 기본이고 라이브러리 저장은 접힌 영역에 두며 입력을 버리기 전에 묻는다',()=>withApp(async ({app,win,button,draft})=>{
  await openBook(win,button);
  const songRow=button('1. 첫째 노래');
  const modal=win.locator('#modal');
  const inModal=name=>modal.getByRole('button',{name,exact:true});
  await songRow.dblclick();
  assert.equal(await inModal('악보집에 적용').getAttribute('class'),'primary');
  const disclosure=inModal('라이브러리에도 저장');
  assert.equal(await disclosure.getAttribute('aria-expanded'),'false','라이브러리 저장 영역은 기본으로 접혀 있습니다.');
  assert.equal(await disclosure.locator('svg').count(),1);
  for(const name of ['현재 버전 업데이트','새 버전으로 저장'])assert.equal(await inModal(name).count(),0,name);
  await disclosure.click();
  assert.equal(await disclosure.getAttribute('aria-expanded'),'true');
  for(const name of ['현재 버전 업데이트','새 버전으로 저장'])await inModal(name).waitFor();
  assert.deepEqual(await modal.locator('.version-settings-actions button').allTextContents(),['취소','악보집에 적용']);
  // 바꾼 내용이 없으면 바로 닫는다.
  await inModal('취소').click();
  await modal.waitFor({state:'hidden'});

  await songRow.dblclick();
  assert.equal(await disclosure.getAttribute('aria-expanded'),'false','창을 다시 열면 접힌 상태로 시작합니다.');
  const title=modal.getByRole('combobox',{name:'곡명'});
  await title.fill('바꾼 이름');
  await inModal('취소').click();
  const ask=win.getByRole('dialog',{name:'곡 설정 변경을 버릴까요?',exact:true});
  await ask.getByText('입력한 곡명과 버전 정보가 악보집에 적용되지 않습니다.',{exact:true}).waitFor();
  assert.deepEqual(await ask.getByRole('button').allTextContents(),['계속 편집','버리기']);
  await ask.getByRole('button',{name:'계속 편집',exact:true}).click();
  await ask.waitFor({state:'hidden'});
  assert.equal(await title.inputValue(),'바꾼 이름');
  await title.focus();
  await win.keyboard.press('Escape');
  await ask.waitFor();
  await ask.getByRole('button',{name:'계속 편집',exact:true}).click();
  // 거듭된 Esc도 묻는다.
  await title.focus();
  await win.keyboard.press('Escape');
  await ask.waitFor();
  await ask.getByRole('button',{name:'계속 편집',exact:true}).click();
  assert.equal(await modal.isVisible(),true);

  // 창을 닫으려 해도 먼저 묻고, 계속 편집을 고르면 곡 설정을 그대로 둔다.
  const requestClose=()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('folio:closeRequested'));
  await requestClose();
  await ask.waitFor();
  await ask.getByRole('button',{name:'계속 편집',exact:true}).click();
  await ask.waitFor({state:'hidden'});
  assert.equal(await title.inputValue(),'바꾼 이름');

  await inModal('취소').click();
  await ask.getByRole('button',{name:'버리기',exact:true}).click();
  await modal.waitFor({state:'hidden'});
  assert.deepEqual(await entryTitles(win),['1. 첫째 노래']);
  assert.equal(await draft(),null,'버린 입력은 악보집에 반영하지 않습니다.');
}));

test('라이브러리 버전 설정은 입력을 바꾼 뒤 Esc나 취소를 누르면 버릴지 묻는다',()=>withApp(async ({win,button})=>{
  const modal=win.locator('#modal');
  const ask=win.getByRole('dialog',{name:'버전 설정 변경을 버릴까요?',exact:true});
  const bpm=modal.getByRole('spinbutton',{name:'BPM',exact:true});
  async function openSettings(){
    await button('버전 작업').click();
    await win.getByRole('menuitem',{name:'버전 설정',exact:true}).click();
    await bpm.waitFor();
  }
  await button('곡 라이브러리').click();
  await button('곡 선택 첫째 노래').click();
  await openSettings();
  const original=await bpm.inputValue();
  await bpm.fill('132');
  await bpm.press('Escape');
  await ask.getByText('입력한 버전 정보가 라이브러리에 저장되지 않습니다.',{exact:true}).waitFor();
  assert.deepEqual(await ask.getByRole('button').allTextContents(),['계속 편집','버리기']);
  await ask.getByRole('button',{name:'계속 편집',exact:true}).click();
  await ask.waitFor({state:'hidden'});
  assert.equal(await modal.isVisible(),true);
  assert.equal(await bpm.inputValue(),'132');
  await modal.getByRole('button',{name:'취소',exact:true}).click();
  await ask.getByRole('button',{name:'버리기',exact:true}).click();
  await modal.waitFor({state:'hidden'});

  // 원래 값으로 되돌린 입력은 바뀌지 않은 것으로 보고 묻지 않고 닫는다.
  await openSettings();
  assert.equal(await bpm.inputValue(),original,'버린 입력은 저장하지 않습니다.');
  await bpm.fill('132');
  await bpm.fill(original);
  await bpm.press('Escape');
  await modal.waitFor({state:'hidden'});
  assert.equal(await ask.count(),0);
}));

test('곡 이름 바꾸기는 다른 곳을 누르면 적용하고 Esc만 취소한다',()=>withApp(async ({win,button,draft})=>{
  await openBook(win,button);
  const input=win.locator('#entries').getByRole('textbox',{name:'곡명',exact:true});
  await button('1. 첫째 노래').click();
  await win.keyboard.press('F2');
  await input.fill('새 곡 이름');
  await win.locator('#heading').click();
  await input.waitFor({state:'detached'});
  await button('1. 새 곡 이름').waitFor();
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.entries[0].title==='새 곡 이름');

  await button('1. 새 곡 이름').press('F2');
  await input.fill('버릴 이름');
  await input.press('Escape');
  assert.deepEqual(await entryTitles(win),['1. 새 곡 이름']);

  // 비운 채 다른 곳을 누르면 원래 이름을 유지한다.
  await button('1. 새 곡 이름').press('F2');
  await input.fill('');
  await win.locator('#heading').click();
  await input.waitFor({state:'detached'});
  assert.deepEqual(await entryTitles(win),['1. 새 곡 이름']);
  assert.equal((await draft()).entries[0].title,'새 곡 이름');
}));

test('F2로 곡명을 고치는 중 다른 곡 행을 누르면 이름을 적용하고 누른 행을 선택한다',()=>withApp(async ({win,button,focused})=>{
  await openBook(win,button);
  await button('곡 추가').click();
  const picker=win.getByRole('dialog',{name:'곡 추가',exact:true});
  await picker.getByRole('button',{name:'곡 선택 둘째 노래',exact:true}).click();
  await picker.getByRole('button',{name:'악보집에 추가',exact:true}).click();
  await picker.getByRole('button',{name:'완료',exact:true}).click();
  await win.locator('#modal').waitFor({state:'hidden'});
  await win.waitForFunction(()=>document.querySelectorAll('#entries .list-btn').length===2);
  await button('1. 첫째 노래').click();
  await win.keyboard.press('F2');
  await win.locator('#entries').getByRole('textbox',{name:'곡명',exact:true}).fill('바뀐 이름');
  await win.locator('#entries .list-btn').nth(1).click();
  await button('1. 바뀐 이름').waitFor();
  const second=win.locator('#entries .list-btn').nth(1);
  assert.equal(await second.getAttribute('aria-pressed'),'true','누른 행이 선택됩니다.');
  assert.equal(await focused(second),true,'초점이 누른 행에 있습니다.');
}));

test('조옮김 계산기는 코드 없이 키만 골라도 장·단조 불일치를 알린다',()=>withApp(async ({win})=>{
  await command(win,'도구','조옮김 계산기');
  const modal=win.getByRole('dialog',{name:'조옮김 계산기',exact:true});
  await win.getByLabel('코드 진행').fill('');
  await win.getByLabel('시작 키').fill('Am');
  await win.getByLabel('목표 키').fill('C');
  await modal.locator('.dialog-message').getByText('시작 키는 단조, 목표 키는 장조입니다.',{exact:false}).waitFor();
  assert.equal(await win.getByLabel('계산 결과').inputValue(),'');
  assert.equal(await modal.getByRole('button',{name:'결과 복사',exact:true}).isDisabled(),true);
}));

test('조옮김 계산기는 경고와 오류를 창 안에 보이고 결과를 믿을 수 없으면 비운다',()=>withApp(async ({win})=>{
  await command(win,'도구','조옮김 계산기');
  const modal=win.getByRole('dialog',{name:'조옮김 계산기',exact:true});
  const message=modal.locator('.dialog-message');
  const copy=modal.getByRole('button',{name:'결과 복사',exact:true});
  const result=win.getByLabel('계산 결과');
  assert.equal(await copy.isDisabled(),true,'결과가 없으면 복사할 수 없습니다.');
  await win.getByLabel('코드 진행').fill('C H7');
  await message.getByText('해석할 수 없는 코드: H7. 근음은 C D E F G A B와 #, b로 적으세요.',{exact:true}).waitFor();
  assert.equal(await message.getAttribute('aria-live'),'polite');
  assert.equal(await result.inputValue(),'');
  assert.equal(await copy.isDisabled(),true);
  assert.doesNotMatch(await win.locator('#status').textContent(),/해석할 수 없는 코드/,'계산기 오류는 상태 영역이 아닌 창 안에 표시합니다.');

  await win.getByLabel('코드 진행').fill('Am F G');
  await message.waitFor({state:'hidden'});
  assert.equal(await result.inputValue(),'Bm G A');
  assert.equal(await copy.isEnabled(),true);

  await win.getByLabel('시작 키').fill('Am');
  await win.getByLabel('목표 키').fill('C');
  await message.getByText('시작 키는 단조, 목표 키는 장조입니다. 같은 종류의 키를 고르세요. 예: Am → Cm',{exact:true}).waitFor();
  assert.equal(await result.inputValue(),'Cm A♭ B♭','경고만 있으면 계산 결과는 유지합니다.');
  await win.getByLabel('시작 키').fill('C');
  await win.getByLabel('목표 키').fill('Am');
  await message.getByText('시작 키는 장조, 목표 키는 단조입니다. 같은 종류의 키를 고르세요. 예: C → A',{exact:true}).waitFor();

  await win.getByLabel('목표 키').fill('Q');
  await message.getByText('조와 음이름을 확인하세요.',{exact:true}).waitFor();
  assert.equal(await result.inputValue(),'');
  assert.equal(await copy.isDisabled(),true);
}));

test('조옮김 계산기는 떠 있는 창이라 열린 채로 뒤 화면을 쓰고, 옮기고 접고 다시 열 수 있다',()=>withApp(async ({win,button})=>{
  await command(win,'도구','조옮김 계산기');
  const panel=win.getByRole('dialog',{name:'조옮김 계산기',exact:true});
  await win.getByLabel('코드 진행').fill('C G');
  assert.equal(await win.locator('#modal').evaluate(node=>node.open),false,'모달 대화상자를 쓰지 않습니다.');
  // 창이 열린 채로 뒤의 메뉴를 쓸 수 있다.
  await command(win,'도구','조옮김 계산기');
  assert.equal(await panel.isVisible(),true);
  await button('곡 라이브러리').click();
  await win.locator('#library-view').waitFor();
  assert.equal(await panel.isVisible(),true,'다른 화면으로 옮겨도 창이 남습니다.');
  const header=panel.locator('header');
  const before=await panel.boundingBox(),grip=await header.boundingBox();
  await win.mouse.move(grip.x+40,grip.y+grip.height/2);
  await win.mouse.down();
  await win.mouse.move(grip.x-160,grip.y+grip.height/2+120,{steps:5});
  await win.mouse.up();
  const after=await panel.boundingBox();
  assert.ok(after.x<before.x-100 && after.y>before.y+80,JSON.stringify({before,after}));
  await panel.getByRole('button',{name:'접기',exact:true}).click();
  assert.equal(await win.getByLabel('코드 진행').isVisible(),false);
  await panel.getByRole('button',{name:'펼치기',exact:true}).click();
  await win.getByLabel('코드 진행').press('Escape');
  await panel.waitFor({state:'hidden'});
  assert.notEqual(await win.evaluate(()=>document.activeElement?.tagName),'BODY','닫으면 초점을 연 자리로 돌려줍니다.');
  await command(win,'도구','조옮김 계산기');
  assert.equal(await win.getByLabel('코드 진행').inputValue(),'C G','다시 열면 입력값을 유지합니다.');
}));

test('상태 영역의 오류는 초안 자동 저장 뒤에도 다음 사용자 동작까지 유지된다',()=>withApp(async ({win,button})=>{
  await openBook(win,button);
  const status=win.locator('#status');
  // 포인터·키 입력 없이 오류를 띄우고 이어서 초안 자동 저장을 일으킨다.
  await win.evaluate(async()=>{
    const {status}=await import('./controls.mjs');
    status('검증용 오류 · 다시 시도하세요.',true);
    document.querySelector('#tools-menu [data-command=cover]').click();
  });
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.pages[0]?.kind==='cover');
  await win.waitForTimeout(300);
  assert.equal(await status.textContent(),'검증용 오류 · 다시 시도하세요.');
  assert.equal(await status.evaluate(node=>node.classList.contains('error')),true);
}));

test('빈 페이지는 페이지 관리 창과 도구 메뉴에서 현재 페이지 앞뒤에 추가한다',()=>withApp(async ({win,button,draft})=>{
  await openBook(win,button);
  await outline(win,'페이지');
  const pages=()=>win.locator('#pages [data-page-id]').evaluateAll(nodes=>nodes.map(node=>node.dataset.pageId));
  const current=()=>win.locator('#pages [aria-current=page]').getAttribute('data-page-id');
  const [first,second]=await pages();
  await win.locator(`#pages [data-page-id="${second}"]`).click();
  await command(win,'도구','페이지 관리');
  const modal=win.locator('#modal');
  const blank=modal.getByRole('group',{name:'빈 페이지 추가',exact:true});
  assert.deepEqual(await blank.getByRole('button').allTextContents(),['현재 페이지 앞에','현재 페이지 뒤에']);
  assert.equal(await win.locator('#modal-body > .row:first-child + fieldset').locator('legend').textContent(),'빈 페이지 추가','빈 페이지 추가가 첫 그룹입니다.');
  assert.doesNotMatch(await modal.textContent(),/\d쪽|\d장|현재 장/,'페이지 관리 창은 "페이지"로 부릅니다.');
  await blank.getByRole('button',{name:'현재 페이지 앞에',exact:true}).click();
  await modal.waitFor({state:'hidden'});
  let order=await pages();
  assert.equal(order.length,3);
  assert.deepEqual([order[0],order[2]],[first,second]);
  const before=order[1];
  assert.equal(await current(),before);

  await command(win,'도구','빈 페이지 추가');
  order=await pages();
  assert.equal(order.length,4);
  assert.deepEqual([order[0],order[1],order[3]],[first,before,second],'도구 메뉴는 현재 페이지 뒤에 추가합니다.');
  assert.equal(await current(),order[2]);
  await win.waitForFunction(async()=>(await window.folio.loadDraft())?.pages.length===4);
  const saved=await draft();
  assert.deepEqual(saved.pages.slice(1,3).map(page=>page.items.length),[0,0]);
}));

test('폴더 행의 더보기 버튼은 이름 변경과 삭제 메뉴를 연다',()=>withApp(async ({win})=>{
  const folders=win.getByRole('group',{name:'폴더',exact:true});
  await folders.getByRole('button',{name:'찬양팀',exact:true}).click();
  await folders.getByRole('button',{name:'「찬양팀」 폴더 작업',exact:true}).click();
  const menu=win.getByRole('menu',{name:'찬양팀 폴더 작업',exact:true});
  assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),['이름 변경','삭제']);
  await menu.getByRole('menuitem',{name:'이름 변경',exact:true}).click();
  const rename=win.getByRole('dialog',{name:'폴더 이름 변경',exact:true});
  await rename.getByLabel('폴더 이름').fill('예배팀');
  await rename.getByRole('button',{name:'변경',exact:true}).click();
  await rename.waitFor({state:'hidden'});
  await folders.getByRole('button',{name:'예배팀',exact:true}).waitFor();
  assert.deepEqual((await win.evaluate(()=>window.folio.listFolders())).map(folder=>folder.name),['예배팀']);
}));
