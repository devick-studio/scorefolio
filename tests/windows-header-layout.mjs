import {confirmSongSave,importSong} from './windows-redesign-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';
import {PDFDocument} from 'pdf-lib';

// 송폼·키 편집 모드: 악보집 공통 블록 위치, 이 페이지만 다르게, 모드 안 실행 취소, 더블클릭 진입과 Esc 종료.
const dir=await mkdtemp(join(tmpdir(),'scorefolio-header-'));
const source=join(dir,'곡.pdf');
const env={...process.env,SCOREFOLIO_DATA_DIR:join(dir,'profile'),SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;

let app,win;
const errors=[];
const button=name=>win.getByRole('button',{name,exact:true});
const art=()=>win.locator('.score-editor__art');
const status=message=>win.getByRole('status').filter({hasText:message}).waitFor();
const viewport=()=>win.locator('.score-editor__viewport');

async function saved(){
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await status('악보집 저장됨');
  const doc=await win.evaluate(async()=>{
    const {services}=await window.folio.list();
    return window.folio.service(services[0].id);
  });
  return doc.pages.filter(page=>page.kind!=='cover');
}
async function setNumber(label,value){
  const input=win.getByLabel(label,{exact:true});
  await input.fill(String(value));
  await input.press('Tab');
}

try {
  const pdf=await PDFDocument.create();
  pdf.addPage([420,610]);
  await writeFile(source,await pdf.save());
  const executablePath=process.env.SCOREFOLIO_TEST_EXE;
  app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env});
  win=await app.firstWindow();
  win.setDefaultTimeout(10000);
  win.on('pageerror',error=>errors.push(error.message));
  await status('준비됨');
  await app.evaluate(({dialog},source)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});},source);
  await button('새 악보집').click();
  await win.getByLabel('악보집 이름',{exact:true}).fill('송폼 블록');
  await importSong(win);
  await art().locator('image').waitFor();
  await win.getByLabel('이 페이지 송폼',{exact:true}).fill('1절');
  await importSong(win);
  await art().getByText('1절',{exact:true}).waitFor({state:'detached'});
  await win.getByLabel('이 페이지 송폼',{exact:true}).fill('2절');
  await art().getByText('2절',{exact:true}).waitFor();

  await button('악보집 서식 편집').click();
  // 블록은 내용 영역 안에만 놓이므로 폭을 줄인 뒤 옮긴다.
  await setNumber('폭 (pt)',300);
  await setNumber('X (pt)',100);
  let pages=await saved();
  assert.equal(pages.length,2);
  assert.ok(pages.every(page=>page.headerLayout?.x===100 && page.headerLayout.w===300),'공통 블록 위치가 모든 페이지에 적용됩니다.');

  // 예외 체크 상자는 글자와 같은 줄에 기본 크기로 놓인다.
  const ownBox=await win.getByLabel('이 페이지만 다르게',{exact:true}).boundingBox();
  const ownLabel=await win.locator('label').filter({hasText:'이 페이지만 다르게'}).boundingBox();
  assert.ok(ownBox.width<30 && ownLabel.height<ownBox.height*2,'체크 상자가 글자 옆에 있습니다.');
  await button('가로 가운데 정렬').click();
  const formCenter=win.getByRole('group',{name:'송폼 서식'}).getByRole('button',{name:'가운데 맞춤',exact:true});
  await formCenter.click();
  assert.equal(await formCenter.getAttribute('aria-pressed'),'true');
  await win.waitForFunction(()=>[...document.querySelectorAll('.score-editor__art text')].some(node=>node.getAttribute('text-anchor')==='middle'));
  pages=await saved();
  assert.ok(pages.every(page=>Math.abs(page.headerLayout.x-(595.28-300)/2)<1e-9),'블록이 내용 영역 가운데로 정렬됩니다.');
  assert.ok(pages.every(page=>page.headerStyles.form.align==='center'),'송폼 글자 정렬이 모든 페이지에 적용됩니다.');

  await win.getByLabel('이 페이지만 다르게',{exact:true}).check();
  await setNumber('Y (pt)',500);
  pages=await saved();
  const own=pages.find(page=>page.form==='2절'),other=pages.find(page=>page.form==='1절');
  assert.equal(own.headerCustom,true);
  assert.equal(own.headerLayout.y,500);
  assert.equal(other.headerLayout.y,28);

  await win.getByLabel('이 페이지만 다르게',{exact:true}).uncheck();
  pages=await saved();
  assert.equal(pages.find(page=>page.form==='2절').headerLayout.y,28,'예외를 끄면 공통값으로 돌아갑니다.');
  await viewport().press('Control+z');
  pages=await saved();
  assert.equal(pages.find(page=>page.form==='2절').headerLayout.y,500,'모드 안 실행 취소는 마지막 변경만 되돌립니다.');

  await button('편집 닫기').click();
  await button('악보집 서식 편집').waitFor();
  await art().getByText('2절',{exact:true}).dblclick();
  await win.getByLabel('이 페이지만 다르게',{exact:true}).waitFor();
  // 송폼 영역을 두 번 클릭하면 송폼 칸으로 커서를 옮겨 바로 고칠 수 있다.
  assert.deepEqual(await win.evaluate(()=>{
    const active=document.activeElement;
    return [active?.closest('label')?.firstChild?.textContent,active?.selectionStart,active?.value.length];
  }),['이 페이지 송폼',2,2]);
  await viewport().press('Escape');
  await button('악보집 서식 편집').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Windows 송폼·키 편집 모드 공통 위치·예외·실행 취소·진입과 종료 검증 통과');
} finally {
  if(app)await app.close();
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
