import {confirmSongSave} from './windows-redesign-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {PDFDocument} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';

// 여러 파일을 한 곡으로 합치기, 곡 라이브러리 악보 편집에서 파일로 페이지 추가(버튼과 끌어 놓기)를 검증한다.
const dir=await mkdtemp(join(tmpdir(),'scorefolio-import-choices-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:join(dir,'profile'),SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const png=shade=>{
  const canvas=createCanvas(300,420),ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,300,420);
  ctx.fillStyle=shade;ctx.fillRect(30,40,240,20);
  return canvas.toBuffer('image/png');
};
const pdf=await PDFDocument.create();
pdf.addPage([300,420]);pdf.addPage([300,420]);
const files={
  '곡 10.pdf':{type:'application/pdf',bytes:[...await pdf.save()]},
  '곡 2.png':{type:'image/png',bytes:[...png('#333')]},
  '추가 쪽.png':{type:'image/png',bytes:[...png('#777')]},
  '끌어 놓은 쪽.png':{type:'image/png',bytes:[...png('#aaa')]},
};
const extraPath=join(dir,'추가 쪽.png');
await writeFile(extraPath,Buffer.from(files['추가 쪽.png'].bytes));

let app,win;
const errors=[];
const button=name=>win.getByRole('button',{name,exact:true});
const status=message=>win.getByRole('status').filter({hasText:message}).waitFor();
const drop=(selector,...names)=>win.locator(selector).first().evaluate((node,selection)=>{
  const data=new DataTransfer();
  for(const {name,type,bytes} of selection)data.items.add(new File([new Uint8Array(bytes)],name,{type}));
  const box=node.getBoundingClientRect();
  const options={bubbles:true,cancelable:true,dataTransfer:data,clientX:box.x+box.width/2,clientY:box.y+box.height/2};
  node.dispatchEvent(new DragEvent('dragover',options));
  node.dispatchEvent(new DragEvent('drop',options));
},names.map(name=>({name,...files[name]})));
const library=()=>win.evaluate(()=>window.folio.list());

try {
  app=await electron.launch({args:['.'],env});
  win=await app.firstWindow();
  win.setDefaultTimeout(10000);
  win.on('pageerror',error=>errors.push(error.message));
  await status('준비됨');
  await button('새 악보집').click();
  await win.getByLabel('악보집 이름',{exact:true}).fill('합치기 확인');

  // 두 파일을 곡 추가 영역에 놓으면 묶는 방법을 묻는다. 합치면 파일 이름의 숫자 순서(2 → 10)로 잇는다.
  await drop('#add-song','곡 10.pdf','곡 2.png');
  await win.getByLabel(/한 곡으로 합치기/).check();
  const order=await win.locator('.import-grouping-files li').allTextContents();
  assert.deepEqual(order,['곡 2.png · 1페이지','곡 10.pdf · 2페이지']);
  await win.getByLabel('곡 이름',{exact:true}).fill('합친 곡');
  await button('가져오기').click();
  await status('한 곡으로 담았습니다');
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await status('악보집 저장됨');
  const book=await win.evaluate(async()=>{
    const {services}=await window.folio.list();
    return window.folio.service(services[0].id);
  });
  assert.deepEqual(book.entries.map(entry=>entry.title),['합친 곡']);
  const scores=book.pages.filter(page=>page.kind!=='cover').map(page=>page.items.find(item=>item.kind==='score'));
  assert.equal(scores.length,3);
  assert.ok(scores.every(score=>score.entryId===book.entries[0].id));
  assert.equal(scores[0].assetId,book.entries[0].assetId,'이름 순서의 첫 파일이 기준 원본입니다.');
  assert.equal(new Set(scores.map(score=>score.assetId)).size,2);

  // 곡 라이브러리의 악보 편집에서 파일 선택과 끌어 놓기로 페이지를 더한다.
  await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},extraPath);
  await button('곡 라이브러리').click();
  await button('곡 선택 합친 곡').click();
  await button('악보 편집').click();
  const modal=win.locator('#modal');
  const thumbs=modal.getByRole('navigation',{name:'페이지 썸네일'}).getByRole('button');
  await thumbs.nth(2).waitFor();
  assert.equal(await thumbs.count(),3);
  await modal.getByText('페이지 관리',{exact:true}).click();
  await button('파일에서 페이지 추가').click();
  await thumbs.nth(3).waitFor();
  assert.equal(await modal.getByRole('textbox',{name:'편집 페이지',exact:true}).inputValue(),'2','현재 페이지 바로 뒤에 넣고 그 페이지로 이동합니다.');
  await drop('#modal .library-editor-stage','끌어 놓은 쪽.png');
  await thumbs.nth(4).waitFor();
  await button('현재 버전 업데이트').click();
  await modal.waitFor({state:'hidden'});
  const song=(await library()).songs.find(item=>item.title==='합친 곡');
  const version=song.arrangements[0].versions[0];
  const assets=version.pages.map(page=>page.items.find(item=>item.kind==='score').assetId);
  assert.equal(assets.length,5);
  assert.equal(new Set(assets).size,4,'파일마다 다른 원본으로 저장됩니다.');
  // 저장한 버전이 참조하는 원본은 보류를 푼 뒤에도 남는다.
  for(const id of new Set(assets))await win.evaluate(id=>window.folio.asset(id),id);
  assert.deepEqual(errors,[]);
  console.log('Windows 여러 파일 한 곡 합치기·라이브러리 악보 편집 파일 페이지 추가 검증 통과');
} finally {
  if(app)await app.close();
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
