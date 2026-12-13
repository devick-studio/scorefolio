import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { _electron as electron } from 'playwright-core';
import { A4, scoreMatrix, transformPoint } from '../domain/geometry.mjs';
import { createEntry, newService, sourcePages } from '../domain/document.mjs';
import {confirmSongSave,command,outline} from './windows-redesign-helpers.mjs';

const firstSong='시작 악보';
const nextSong='연결 악보';
const serviceName='메들리 검증 예배';
const commonForm='A×2 → B';
const medleyForm='B [목소리로] → 다음 곡';
const lyric='후렴 반복';
const cue='전환 큐';
const arrangement='후렴 발췌';

async function fixtures() {
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  for (let i=1;i<=3;i++) {
    const p=pdf.addPage([420,590]);
    p.drawRectangle({x:36,y:348,width:346,height:188,color:rgb(.88,.93,.99)});
    p.drawText('FIRST SCORE '+i,{x:52,y:460,size:14,font});
  }
  const image=createCanvas(400,480);
  const ctx=image.getContext('2d');
  ctx.fillStyle='#c0243c';
  ctx.fillRect(0,0,400,220);
  ctx.fillStyle='#2247b1';
  ctx.fillRect(0,220,400,260);
  return {pdf:await pdf.save(),png:image.toBuffer('image/png')};
}

async function verifyPdf(file,score) {
  const standardFontDataUrl=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url)).split(sep).join('/');
  const data=new Uint8Array(await readFile(file));
  const pdf=await getDocument({data,standardFontDataUrl}).promise;
  try {
    assert.equal(pdf.numPages,3);
    const forms=[commonForm,commonForm,medleyForm];
    for (let i=1;i<=pdf.numPages;i++) {
      const page=await pdf.getPage(i);
      const text=(await page.getTextContent()).items.map(item=>item.str).join(' ').normalize('NFC');
      assert.ok(text.includes('FIRST SCORE '+i));
      assert.ok(text.includes(forms[i-1]),text);
      assert.equal(text.includes(lyric),i===3);
      assert.equal(text.includes(cue),i===3);
      assert.equal(text.includes('G → A'),i===3);
      assert.equal(text.includes(i===3?commonForm:medleyForm),false);
    }
    const page=await pdf.getPage(3);
    const viewport=page.getViewport({scale:1});
    const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
    const ctx=canvas.getContext('2d');
    await page.render({canvasContext:ctx,viewport}).promise;
    const sample=(x,y)=>[...ctx.getImageData(Math.round(x),Math.round(y),1,1).data].slice(0,3);
    const transform=scoreMatrix(score);
    const inside=transformPoint(transform,score.crop.x+score.crop.w*.75,score.crop.y+score.crop.h*.7);
    const omitted=transformPoint(transform,score.crop.x+score.crop.w*.75,270);
    assert.ok(omitted.y<A4.height);
    assert.deepEqual(sample(inside.x,inside.y),[192,36,60]);
    assert.deepEqual(sample(omitted.x,omitted.y),[255,255,255]);
  } finally {
    await pdf.loadingTask.destroy();
  }
}

const folder=await mkdtemp(join(tmpdir(),'scorefolio-medley-'));
const file=join(folder,'medley.pdf');
const env={...process.env,SCOREFOLIO_DATA_DIR:join(folder,'data'),SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
let app;
let win;

try {
  const input=await fixtures();
  app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
  win=await app.firstWindow();
  win.setDefaultTimeout(15000);
  win.on('dialog',dialog=>dialog.accept());
  const errors=[];
  win.on('pageerror',error=>errors.push(error.message));
  await app.evaluate(({dialog},path)=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath:path});
  },file);
  const button=name=>win.getByRole('button',{name,exact:true});
  const status=message=>win.getByRole('status').filter({hasText:message}).waitFor();
  const field=name=>win.getByRole('textbox',{name,exact:true});
  const pages=win.locator('#pages button');
  const form=field('이 페이지 송폼');
  const art=win.locator('.score-editor__art');
  const shown=id=>art.locator('[data-id="'+id+'"]');
  const readDraft=()=>win.evaluate(()=>window.folio.loadDraft());
  const draftAfter=async condition=>{
    const expires=Date.now()+5000;
    while (Date.now()<expires) {
      const draft=await readDraft();
      if (draft && condition(draft)) return draft;
      await setTimeout(30);
    }
    assert.fail('초안에 예상한 편집 내용이 기록되지 않았습니다. '+condition);
  };
  const point=async(x,y)=>{
    const box=await art.boundingBox();
    return {x:box.x+x*box.width/A4.width,y:box.y+y*box.height/A4.height};
  };
  const drag=async(x,y,toX,toY)=>{
    const a=await point(x,y);
    const b=await point(toX,toY);
    await win.mouse.move(a.x,a.y);
    await win.mouse.down();
    await win.mouse.move(b.x,b.y,{steps:12});
    await win.mouse.up();
  };
  const typeAt=async(x,y,text)=>{
    const p=await point(x,y);
    await win.mouse.dblclick(p.x,p.y);
    const editor=field('악보 텍스트');
    await editor.fill(text);
    await editor.press('Control+Enter');
  };
  const addFile=async(target,name,type,bytes)=>{
    await win.locator(target).evaluate((node,source)=>{
      const transfer=new DataTransfer();
      transfer.items.add(new File([new Uint8Array(source.bytes)],source.name,{type:source.type}));
      const incoming=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer});
      if (node.dispatchEvent(incoming)) throw new Error('가져오기 이벤트가 처리되지 않았습니다.');
    },{name,type,bytes:Array.from(bytes)});
  };

  await button('새 악보집').click();
  await button('악보집 정보').click();
  await field('악보집 이름').fill(serviceName);
  await addFile('.score-editor__viewport',firstSong+'.pdf','application/pdf',input.pdf);
  await outline(win,'페이지');
  await pages.nth(2).waitFor();
  await pages.first().click();
  await form.fill(commonForm);
  await button('곡 전체에 적용').click();
  await pages.nth(2).click();
  assert.equal(await form.inputValue(),commonForm);
  await form.fill(medleyForm);
  for (const index of [0,1]) {
    await pages.nth(index).click();
    assert.equal(await form.inputValue(),commonForm);
  }

  await outline(win,'곡 순서');
  await addFile('#song-import-zone',nextSong+'.png','image/png',input.png);
  await outline(win,'페이지');
  await pages.nth(3).waitFor();
  await status('악보를 추가했습니다');
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await status('악보집 저장됨');
  const imported=await win.evaluate(async()=>{
    const {services}=await window.folio.list();
    return window.folio.service(services[0].id);
  });
  assert.equal(imported.pages.length,4);

  const original=imported.pages[3].items[0];
  imported.entries[1].key='G';
  imported.entries[1].endKey='A';
  imported.entries[1].modulations='후렴';
  imported.entries[1].transition='다음 곡 A';
  await win.evaluate(record=>window.folio.saveService(record),imported);
  await win.reload();
  await status('준비됨');
  await button(serviceName+' 열기').click();
  await outline(win,'페이지');
  await pages.nth(3).click();
  await shown(original.id).waitFor();
  await shown(original.id).locator('image').click();
  await button('자르기').click();
  const matrix=scoreMatrix(original);
  const first=transformPoint(matrix,58,63);
  const last=transformPoint(matrix,310,167);
  await drag(first.x,first.y,last.x,last.y);
  let edited=await draftAfter(doc=>doc.pages[3]?.items[0]?.crop.w<300);
  const crop=edited.pages[3].items[0].crop;
  assert.ok(Math.abs(crop.w-252)<3 && Math.abs(crop.h-104)<3);

  await pages.nth(2).click();
  await button('페이지 관리').click();
  await win.getByRole('combobox',{name:'합칠 페이지',exact:true}).selectOption({label:'4페이지'});
  await button('선택한 페이지를 현재 페이지에 합치기').click();
  edited=await draftAfter(doc=>doc.pages.length===3 && doc.pages[2].items.filter(item=>item.kind==='score').length===2);
  const [main,piece]=edited.pages[2].items;
  assert.equal(main.assetId,imported.pages[2].items[0].assetId);
  assert.deepEqual(piece.crop,crop);
  await shown(piece.id).locator('image').waitFor();
  const grab={x:piece.x+piece.w*.4,y:piece.y+piece.h*.35};
  // 선택되지 않은 악보를 끌면 범위 선택이 되므로 먼저 클릭해 선택한 뒤 끈다.
  const pick=await point(grab.x,grab.y);
  await win.mouse.click(pick.x,pick.y);
  await win.keyboard.down('Alt');
  await drag(grab.x,grab.y,130+piece.w*.4,520+piece.h*.35);
  await win.keyboard.up('Alt');
  edited=await draftAfter(doc=>doc.pages[2].items[1].y>510);
  const positioned=edited.pages[2].items[1];
  assert.ok(Math.abs(positioned.x-130)<3 && Math.abs(positioned.y-520)<3);

  await typeAt(positioned.x+18,positioned.y+14,lyric);
  await button('텍스트').click();
  await win.getByLabel('악보에 연결',{exact:true}).uncheck();
  const cuePoint=await point(60,725);
  await win.mouse.click(cuePoint.x,cuePoint.y);
  await field('악보 텍스트').fill(cue);
  await field('악보 텍스트').press('Control+Enter');
  await win.locator('.score-editor__viewport').press('Escape');
  await field('표시 키').fill('G → A');
  edited=await draftAfter(doc=>doc.pages[2].key==='G → A');
  const medley=edited.pages[2];
  assert.equal(medley.items.find(item=>item.text===lyric)?.parentId,piece.id);
  assert.equal(medley.items.find(item=>item.text===cue)?.parentId,null);
  assert.deepEqual(edited.pages.map(page=>page.form),[commonForm,commonForm,medleyForm]);

  await button('PDF 미리보기').click();
  const preview=win.locator('#modal .book-preview-stage');
  await button('이전 페이지').click();
  await button('이전 페이지').click();
  await preview.getByText(commonForm,{exact:true}).waitFor();
  await button('다음 페이지').click();
  await preview.getByText(commonForm,{exact:true}).waitFor();
  await button('다음 페이지').click();
  await preview.getByText(medleyForm,{exact:true}).waitFor();
  await preview.getByText(lyric,{exact:true}).waitFor();
  await button('닫기').click();

  await outline(win,'곡 순서');
  const songRow=win.locator('#entries').getByRole('button',{name:'2. '+nextSong,exact:true});
  await songRow.click({button:'right'});
  const entryMenu=win.getByRole('menu',{name:'곡 작업',exact:true});
  await entryMenu.getByRole('menuitem',{name:'곡 설정',exact:true}).click();
  const songSettings=win.locator('#modal');
  const songTitle=songSettings.getByLabel('곡명',{exact:true});
  assert.equal(await songTitle.isVisible(),true);
  assert.equal(await field('키').inputValue(),'G');
  for(const obsolete of ['원본 키','인도 시작 키','종료 키','곡 안의 전조 구간·키','다음 곡 연결 키·지시']){
    assert.equal(await songSettings.getByLabel(obsolete,{exact:true}).count(),0);
  }
  assert.equal(await field('버전 이름').isVisible(),true);
  await button('라이브러리에도 저장').click();
  assert.equal(await button('현재 버전 업데이트').isEnabled(),true);
  assert.equal(await songSettings.getByRole('button',{name:'곡 앞으로',exact:true}).count(),0);
  assert.equal(await songSettings.getByRole('button',{name:'악보집에서 곡 제거',exact:true}).count(),0);
  await songTitle.fill('닫으면 취소할 이름');
  await button('취소').click();
  await win.getByRole('dialog',{name:'곡 설정 변경을 버릴까요?',exact:true}).getByRole('button',{name:'버리기',exact:true}).click();
  await songRow.dblclick();
  assert.equal(await songTitle.inputValue(),nextSong);
  await field('키').fill('F');
  await button('악보집에 적용').click();
  const legacyEdit=await draftAfter(doc=>doc.entries[1].key==='F');
  const {originalKey,endKey,modulations,transition}=legacyEdit.entries[1];
  assert.deepEqual([originalKey,endKey,modulations,transition],['','A','후렴','다음 곡 A']);
  assert.equal(legacyEdit.pages[2].key,'G → A');
  const inlineTitle=win.locator('#entries').getByLabel('곡명',{exact:true});
  await songRow.press('F2');
  await inlineTitle.fill(nextSong+' 변경');
  await inlineTitle.press('Enter');
  const renamed=win.locator('#entries').getByRole('button',{name:'2. '+nextSong+' 변경',exact:true});
  assert.equal(await renamed.evaluate(node=>node===document.activeElement),true);
  await renamed.press('F2');
  await inlineTitle.fill(nextSong);
  await inlineTitle.press('Enter');
  await songRow.press('Shift+F10');
  await entryMenu.getByRole('menuitem',{name:'곡 설정',exact:true}).click();
  await field('버전 이름').fill(arrangement);
  await button('라이브러리에도 저장').click();
  const countArrangements=()=>win.evaluate(async()=>(await window.folio.list()).songs.reduce((n,s)=>n+s.arrangements.length,0));
  const beforeCount=await countArrangements();
  const blocksCancel=await button('새 버전으로 저장').evaluate(b=>{
    b.click();b.click();
    return !b.closest('dialog').dispatchEvent(new Event('cancel',{cancelable:true}));
  });
  assert.ok(blocksCancel,'저장 중에는 곡 설정이 Esc로 닫히지 않습니다.');
  await win.locator('#modal').waitFor({state:'hidden'});
  assert.equal(await countArrangements(),beforeCount+1);
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await status('악보집 저장됨');
  await button('악보집 목록으로').click();
  await button(serviceName+' 열기').click();
  await command(win,'파일','PDF 내보내기');
  await status('PDF 내보내기 완료');
  await verifyPdf(file,positioned);

  const other={...newService(),title:'후속곡 연습'};
  const similarTitle=createEntry(nextSong+' 후속',original.assetId);
  other.entries.push(similarTitle);
  other.pages.push(...sourcePages(similarTitle,[{width:400,height:480}]));
  await win.evaluate(record=>window.folio.saveService(record),other);
  await win.reload();
  await status('준비됨');
  const search=win.getByRole('searchbox',{name:'악보집 검색',exact:true});
  const scoreTitle=name=>button('곡 선택 '+name);
  const currentPage=win.locator('#pages [aria-current=page]');
  for (const [name,pageIndex] of [[firstSong,0],[nextSong,2]]) {
    if(await button('악보집 목록으로').isVisible())await button('악보집 목록으로').click();
    await search.fill('일치하지 않는 제목');
    await button('곡 라이브러리').click();
    await scoreTitle(name).click();
    await button('곡 작업').click();
    await win.getByRole('menuitem',{name:'이 곡이 포함된 악보집',exact:true}).click();
    await button(serviceName+' 열기').waitFor();
    assert.equal(await search.inputValue(),'');
    assert.equal(await button(other.title+' 열기').count(),0,'이름이 비슷한 다른 곡은 곡 ID 필터에 포함하지 않습니다.');
    await button(serviceName+' 열기').click();
    await outline(win,'페이지');
    await currentPage.waitFor();
    assert.equal(await currentPage.getAttribute('data-page-id'),imported.pages[pageIndex].id);
    assert.equal(await form.inputValue(),pageIndex===2?medleyForm:commonForm);
    if(pageIndex===2){
      const key=win.locator('#entries .current .entry-key');
      assert.equal(await key.textContent({timeout:2000}),'F','곡별 결과에서 당시 버전 키를 확인할 수 있어야 합니다.');
      assert.equal(await field('표시 키').inputValue(),'G → A');
    }
  }
  await button('곡 라이브러리').click();
  await scoreTitle(similarTitle.title).click();
  await button('곡 작업').click();
  await win.getByRole('menuitem',{name:'이 곡이 포함된 악보집',exact:true}).click();
  await button(other.title+' 열기').waitFor();
  assert.equal(await button(serviceName+' 열기').count(),0);
  await button('조건 해제').click();
  await button(serviceName+' 열기').waitFor();
  await search.fill('작 악');
  await button(serviceName+' 열기').waitFor();
  assert.equal(await button(other.title+' 열기').count(),0,'악보집에서 수록곡 이름의 일부로 검색합니다.');
  await button('조건 해제').click();
  await button('새 악보집').click();
  await button('악보집 정보').click();
  await field('악보집 이름').fill('메들리 재사용 검증');
  await button('곡 라이브러리').click();
  await scoreTitle(nextSong).click();
  await button('버전 선택 '+arrangement).click();
  await button('「메들리 재사용 검증」에 추가').click();
  await art.getByText(lyric,{exact:true}).waitFor();
  const reusedDoc=await draftAfter(doc=>doc.title==='메들리 재사용 검증' && doc.pages.length===1);
  const [page]=reusedDoc.pages;
  assert.equal(page.form,'');
  assert.equal(page.key,'');
  assert.equal(page.items.length,2);
  const [score,note]=page.items;
  assert.equal(score.assetId,positioned.assetId);
  assert.deepEqual(score.crop,positioned.crop);
  assert.equal(note.parentId,score.id);
  assert.equal(note.text,lyric);
  assert.ok(Math.abs(score.x+score.w/2-A4.width/2)<1e-8);
  assert.ok(Math.abs(score.y+score.h/2-A4.height/2)<1e-8);
  await button('곡 라이브러리').click();
  await button('곡 선택 '+firstSong).click();
  await button('「메들리 재사용 검증」에 추가').click();
  await button('2. '+firstSong).press('Alt+ArrowUp');
  await draftAfter(doc=>doc.entries[0].title===firstSong&&doc.pages[0].items[0].entryId===doc.entries[0].id);
  await button('1. '+firstSong).press('Alt+ArrowDown');
  await draftAfter(doc=>doc.entries[1].title===firstSong&&doc.pages.at(-1).items[0].entryId===doc.entries[1].id);
  await button(firstSong+' 더보기').click();
  await entryMenu.getByRole('menuitem',{name:'제거',exact:true}).click();
  await draftAfter(doc=>doc.entries.length===1&&doc.entries[0].title===nextSong&&doc.pages.length===1);
  assert.deepEqual(errors,[]);
  console.log('Windows 메들리 검증 통과 · PDF/이미지 가져오기, 3쪽 송폼, 자르기·배치, PDF 대조, 곡별 악보집, 버전 재사용');
} catch (error) {
  if (win) console.error((await win.locator('body').innerText()).slice(-2200));
  throw error;
} finally {
  await app?.close();
  await rm(folder,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
