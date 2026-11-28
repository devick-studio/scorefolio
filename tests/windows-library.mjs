import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {_electron as electron} from 'playwright-core';
import {Store} from '../domain/store.mjs';
import {newService,createEntry,sourcePages} from '../domain/document.mjs';

const folder=await mkdtemp(join(tmpdir(),'scorefolio-library-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:folder};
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
  const state=()=>win.evaluate(async()=>({catalog:await window.folio.list(),draft:await window.folio.loadDraft()}));
  await win.getByRole('status').filter({hasText:'초안을 복구했습니다'}).waitFor();
  await btn('곡 라이브러리').click();
  const search=win.getByRole('searchbox',{name:'곡 검색'});
  await search.focus();
  await win.keyboard.insertText('기쁨');
  await win.keyboard.insertText('의');
  assert.equal(await search.inputValue(),'기쁨의');
  assert.equal(await search.evaluate(input=>input===document.activeElement),true);
  await search.fill('');
  await btn('곡 선택 기쁨의 노래').click();
  assert.equal((await win.locator('#songs').innerText()).includes(asset.id.slice(0,8)),false);
  assert.equal(await btn('영구 삭제').count(),0);
  await btn('편곡 설정').click();
  await field('편곡 조').fill('G');
  await btn('변경 저장').click();
  await modal.waitFor({state:'hidden'});
  await btn('악보 편집').click();
  await modal.getByRole('combobox',{name:'편집 페이지'}).selectOption('1');
  const longForm='후렴 → 브리지 → '.repeat(25);
  await field('페이지 송폼').fill(longForm);
  await modal.getByRole('button',{name:'텍스트',exact:true}).click();
  await modal.locator('.score-editor__art').click({position:{x:60,y:75}});
  await field('악보 텍스트').fill('둘째 장 연습');
  await field('악보 텍스트').press('Control+Enter');
  const lock=await btn('새 버전 저장').evaluate(save=>{
    save.click();
    const modal=document.querySelector('#modal'),input=modal.querySelector('input');
    input.focus();
    const cancelPrevented=!modal.dispatchEvent(new Event('cancel',{cancelable:true}));
    return {inputFocused:document.activeElement===input,cancelPrevented};
  });
  await modal.waitFor({state:'hidden'});
  await btn('악보 편집').click();
  await modal.getByRole('combobox',{name:'편집 페이지'}).selectOption('1');
  await modal.locator('.score-editor__art').getByText('둘째 장 연습',{exact:true}).waitFor();
  await field('페이지 송폼').fill('취소할 변경');
  await btn('취소').click();
  const result=await state();
  assert.deepEqual(result.draft,draft);
  const versions=result.catalog.songs[0].arrangements[0].versions;
  assert.equal(versions.length,3);
  assert.equal(versions[0].pages[1].form,longForm);
  assert.ok(versions[0].pages[1].defaultHeaderBottom>100 && versions[0].pages[1].items[0].y>=versions[0].pages[1].defaultHeaderBottom,
    '여러 줄 송폼 아래에 기본 악보를 배치해야 합니다.');
  assert.deepEqual(lock,{inputFocused:false,cancelPrevented:true});
  assert.equal(versions[0].pages[1].items.filter(o=>o.text==='둘째 장 연습').length,1);
  assert.equal(versions[1].pages[1].items.some(o=>o.text==='둘째 장 연습'),false);
  assert.deepEqual(versions.map(v=>v.entry.key),['G','G','D']);
  assert.deepEqual(await win.evaluate(id=>window.folio.service(id),history.id),history);
  await btn('곡 설정').click();
  await btn('곡 휴지통으로').click();
  await btn('휴지통').click();
  await btn('복구').click();
  await btn('곡 목록으로').click();
  await btn('곡 설정').click();await btn('곡 휴지통으로').click();await btn('휴지통').click();
  let confirmations=0;
  win.on('dialog',async dialog=>{
    confirmations++;
    if(confirmations===1)await dialog.dismiss();
    else await dialog.accept();
  });
  await btn('영구 삭제').click();
  assert.equal(await btn('영구 삭제').count(),1);
  await btn('휴지통 비우기').click();
  await win.getByText('휴지통이 비어 있습니다.',{exact:true}).waitFor();
  assert.equal(confirmations,2);
  assert.deepEqual((await state()).catalog.songs,[]);
  assert.deepEqual((await state()).draft,draft);
  assert.deepEqual(await win.evaluate(id=>window.folio.service(id),history.id),history);
  assert.deepEqual(errors,[]);
  console.log('Windows 곡 라이브러리 검증 통과 · 다중 페이지 편곡 마킹, 새 버전·취소, 독립 조, 초안·악보집 보존, 휴지통');
} finally {
  await app?.close();
  await rm(folder,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
