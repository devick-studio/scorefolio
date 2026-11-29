import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';
import {PDFDocument} from 'pdf-lib';
import {createCover,createEntry,emptyPage,newService,sourcePages} from '../domain/document.mjs';

const dir=await mkdtemp(join(tmpdir(),'scorefolio-page-feedback-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:dir};
delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  app=await electron.launch({args:['.'],env});
  const win=await app.firstWindow();
  win.setDefaultTimeout(4500);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1260,780));
  await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();

  const pdf=await PDFDocument.create();
  pdf.addPage([60,90]);
  const asset=await win.evaluate(bytes=>window.folio.putAsset(new Uint8Array(bytes),'application/pdf'),[...await pdf.save()]);
  const first=createEntry('봄의 노래',asset.id),second=createEntry('평화의 노래',asset.id);
  const doc={...newService(),title:'페이지 관계 검증',entries:[first,second]};
  const add=entry=>sourcePages(entry,[{width:60,height:90}])[0];
  const cover=createCover(doc),solo=add(first),medley=add(first),other=add(second),shared={...emptyPage(),shared:true};
  medley.entryId=first.id;
  other.entryId=first.id;
  medley.items.push(...add(second).items);
  doc.pages=[cover,solo,medley,other,shared];
  await win.evaluate(record=>window.folio.saveService(record),doc);
  await win.reload();
  await win.getByRole('button',{name:doc.title+' 열기',exact:true}).click();

  const visible=(name)=>win.getByRole('tab',{name,exact:true});
  assert.equal(await visible('함께 보기').getAttribute('aria-selected'),'true');
  const page=id=>win.locator('#pages [data-page-id="'+id+'"]');
  const song=id=>win.locator('#entries button[data-entry-id="'+id+'"]');
  const scope=id=>page(id).locator('.page-ownership');
  assert.equal(await scope(cover.id).innerText(),'표지');
  assert.equal(await scope(solo.id).innerText(),'봄의 노래');
  assert.match(await scope(medley.id).innerText(),/봄의 노래.*평화의 노래/s);
  assert.equal(await scope(shared.id).innerText(),'공용 페이지');

  await song(second.id).click();
  await scope(medley.id).waitFor();
  assert.equal(await page(medley.id).getAttribute('aria-pressed'),'true');
  assert.equal(await page(other.id).getAttribute('aria-pressed'),'true');
  assert.equal(await page(solo.id).getAttribute('aria-pressed'),'false');
  assert.equal(await win.locator('#selection-count').innerText(),'2장 선택');
  assert.ok(await page(other.id).evaluate(row=>
    row.getBoundingClientRect().bottom<=row.closest('#page-outline').getBoundingClientRect().bottom+1));

  const transfer=await win.evaluateHandle(()=>new DataTransfer());
  await page(medley.id).dispatchEvent('dragstart',{dataTransfer:transfer});
  await page(solo.id).scrollIntoViewIfNeeded();
  const target=await page(solo.id).boundingBox();
  const position={dataTransfer:transfer,clientX:target.x+14,clientY:target.y+3};
  await page(solo.id).dispatchEvent('dragover',position);
  await win.getByText('2장 이동 · '+(doc.pages.indexOf(solo)+1)+'쪽 앞 · 봄의 노래',{exact:true}).waitFor();
  await page(solo.id).dispatchEvent('drop',position);
  await win.waitForFunction(async ({docId,expected})=>{
    const draft=await window.folio.loadDraft();
    return draft?.id===docId&&draft.pages.map(page=>page.id).join()===expected.join();
  },{docId:doc.id,expected:[cover.id,medley.id,other.id,solo.id,shared.id]});
  assert.equal(await scope(other.id).innerText(),'봄의 노래 · 함께 수록 평화의 노래');
  assert.match(await scope(medley.id).innerText(),/봄의 노래.*평화의 노래/s);

  await visible('함께 보기').focus();
  await win.keyboard.press('ArrowRight');
  assert.equal(await visible('곡 순서').getAttribute('aria-selected'),'true');
  assert.equal(await page(medley.id).isVisible(),false);
  await win.keyboard.press('ArrowRight');
  assert.equal(await visible('페이지').getAttribute('aria-selected'),'true');
  assert.equal(await page(medley.id).getAttribute('aria-pressed'),'true');
  await win.keyboard.press('Home');
  assert.equal(await visible('함께 보기').getAttribute('aria-selected'),'true');
  assert.equal(await song(second.id).isVisible(),true);
  assert.equal(await page(other.id).getAttribute('aria-pressed'),'true');
  await page(other.id).click();
  await win.getByText('페이지 소속 · 봄의 노래',{exact:true}).waitFor();
  await win.getByText('함께 수록된 곡 · 평화의 노래',{exact:true}).waitFor();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(920,640));
  await win.waitForFunction(()=>document.querySelector('#workspace').dataset.outlineOpen==='false');
  assert.equal(await visible('함께 보기').isVisible(),false);
  await win.getByRole('button',{name:'곡·페이지',exact:true}).click();
  assert.equal(await visible('함께 보기').getAttribute('aria-selected'),'true');
  assert.equal(await song(second.id).isVisible(),true);
  assert.equal(await page(other.id).getAttribute('aria-pressed'),'true');
  console.log('함께 보기의 곡 선택, 페이지 소속, 드래그 위치, 키보드 전환 확인');
} finally {
  await app?.close();
  await rm(dir,{recursive:true,force:true,maxRetries:4});
}
