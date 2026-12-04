import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PDFDocument} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {createEntry,newService,sourcePages} from '../domain/document.mjs';
import {command} from './windows-redesign-helpers.mjs';

// 글꼴에 없는 글자(✓)가 든 악보집을 내보내면 알림 대화상자가 글자·코드·위치를 보여 주고, 위치를 누르면 그 페이지를 연다.
const source=await PDFDocument.create();
for(let i=0;i<2;i++)source.addPage([420,610]);
const bytes=await source.save();
const dir=await mkdtemp(join(tmpdir(),'scorefolio-glyph-'));
const outputDir=await mkdtemp(join(tmpdir(),'scorefolio-glyph-out-'));
const output=join(outputDir,'누락 글자.pdf');
const env={...process.env,SCOREFOLIO_DATA_DIR:dir,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
try {
  const win=await app.firstWindow();
  win.setDefaultTimeout(15000);
  win.on('pageerror',e=>console.error('화면 오류',e.message));
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},output);
  await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
  const asset=await win.evaluate(async data=>window.folio.putAsset(Uint8Array.from(atob(data),c=>c.charCodeAt(0)),'application/pdf'),Buffer.from(bytes).toString('base64'));
  const doc=newService();
  doc.title='누락 글자';
  const entry=createEntry('테스트 곡',asset.id);
  doc.entries.push(entry);
  doc.pages.push(...sourcePages(entry,[{width:420,height:610},{width:420,height:610}]));
  doc.pages[1].items.push({id:'glyph-text',kind:'text',text:'C✓7',size:18,x:40,y:60});
  await win.evaluate(document=>window.folio.saveService(document),doc);
  await win.reload();
  await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
  await win.getByRole('button',{name:'누락 글자 열기',exact:true}).click();

  await command(win,'파일','PDF 내보내기');
  const modal=win.locator('#modal');
  await modal.getByRole('heading',{name:'일부 글자가 PDF에 표시되지 않습니다'}).waitFor();
  const text=await modal.innerText();
  assert.match(text,/「누락 글자\.pdf」를 저장했습니다\. 아래 글자는 PDF 글꼴에 없어 빈칸으로 나타납니다\./);
  assert.match(text,/텍스트 상자에서 이 글자를 다른 글자로 바꾼 뒤 다시 내보내세요\./);
  assert.equal(await modal.locator('.missing-glyph-chip').innerText(),'✓');
  assert.equal(await modal.locator('.missing-glyph-row code').innerText(),'U+2713');
  assert.equal(await modal.locator('.missing-glyph-row').count(),1,'Δ 대체와 한글·ASCII는 누락으로 보고하지 않습니다.');
  await win.waitForFunction(()=>document.activeElement?.textContent==='확인');

  const link=modal.getByRole('button',{name:'2페이지 · 테스트 곡',exact:true});
  await link.click();
  await win.waitForFunction(()=>!document.getElementById('modal').open);
  await win.waitForFunction(()=>document.getElementById('page-state').textContent.startsWith('2 / 2페이지'));

  // 라이브러리 "버전 PDF"는 악보집 밖의 페이지이므로 위치를 링크 없는 글로만 보인다.
  const closeMissing=async()=>{
    await modal.getByRole('button',{name:'확인',exact:true}).click();
    await win.waitForFunction(()=>!document.getElementById('modal').open);
  };
  await win.getByRole('button',{name:'곡 라이브러리',exact:true}).click();
  await win.getByRole('button',{name:'곡 선택 테스트 곡',exact:true}).click();
  await win.locator('#library-view').getByRole('button',{name:'버전 PDF',exact:true}).click();
  await modal.getByRole('heading',{name:'일부 글자가 PDF에 표시되지 않습니다'}).waitFor();
  assert.equal(await modal.locator('.missing-glyph-link').count(),0,'라이브러리 버전 PDF의 위치는 링크가 아닙니다.');
  assert.equal(await modal.locator('.missing-glyph-pages').innerText(),'2페이지 · 테스트 곡');
  await closeMissing();

  // PDF 미리보기에서 내보낸 경우에는 위치 링크가 미리보기 창을 닫고 해당 페이지를 연다.
  await win.getByRole('button',{name:'악보집',exact:true}).click();
  await win.locator('#pages [data-page-id]').first().click();
  await win.waitForFunction(()=>document.getElementById('page-state').textContent.startsWith('1 / 2페이지'));
  await win.getByRole('button',{name:'PDF 미리보기',exact:true}).click();
  const preview=win.getByRole('dialog',{name:'PDF 미리보기'});
  await preview.getByRole('button',{name:'PDF 내보내기',exact:true}).click();
  await modal.getByRole('heading',{name:'일부 글자가 PDF에 표시되지 않습니다'}).waitFor();
  assert.equal(await modal.locator('.missing-glyph-link').count(),1);
  await modal.locator('.missing-glyph-link').click();
  await win.waitForFunction(()=>!document.getElementById('modal').open);
  assert.equal(await preview.count(),0,'위치 링크를 누르면 미리보기 창이 닫힙니다.');
  assert.match(await win.locator('#page-state').innerText(),/^2 \/ 2페이지/);

  // NBSP처럼 보이지 않는 글자는 빈 칩 대신 기호와 설명을 보인다.
  await win.evaluate(async()=>{
    const {showMissingGlyphs}=await import('scorefolio://local/ui/missing-glyphs.mjs');
    showMissingGlyphs({file:'x.pdf',missingGlyphs:[{char:' ',code:'U+00A0',pages:[{index:0}]}],songName:()=>'곡'});
  });
  const invisible=modal.locator('.missing-glyph-chip');
  await invisible.waitFor();
  assert.equal(await invisible.innerText(),'␣');
  assert.equal(await invisible.getAttribute('aria-label'),'보이지 않는 문자 U+00A0');
  console.log('누락 글자 대화상자 · 글자 칩 · U+2713 · 위치 링크로 2페이지 열기 · 라이브러리 버전 PDF 링크 없음 · 미리보기 내보내기 링크 확인');
} finally {await app.close();}
