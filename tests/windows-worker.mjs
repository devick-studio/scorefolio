import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PDFDocument,PDFName,rgb} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {createEntry,newService,sourcePages} from '../domain/document.mjs';
import {command} from './windows-redesign-helpers.mjs';

// 쪽마다 주석이 있어 pdfjs 렌더링이 필요한 200쪽 원본으로 내보내기 동안 메인 프로세스 응답 시간을 잰다.
const total=200;
const source=await PDFDocument.create(),ctx=source.context;
for(let i=0;i<total;i++){
  const page=source.addPage([420,610]);
  page.drawRectangle({x:30,y:30,width:360,height:550,color:rgb(1,1,1),borderColor:rgb(0,0,0),borderWidth:2});
  const form=ctx.register(ctx.flateStream('0 0 1 rg 0 0 60 20 re f',{Type:'XObject',Subtype:'Form',BBox:[0,0,60,20]}));
  page.node.set(PDFName.of('Annots'),ctx.obj([ctx.register(ctx.obj({Type:'Annot',Subtype:'Stamp',Rect:[40,500,100,520],AP:{N:form},F:4}))]));
}
const bytes=await source.save();
const dir=await mkdtemp(join(tmpdir(),'scorefolio-worker-'));
const outputDir=await mkdtemp(join(tmpdir(),'scorefolio-worker-out-'));
const output=join(outputDir,'응답성 검증.pdf');
const env={...process.env,SCOREFOLIO_DATA_DIR:dir,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const launch=()=>electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
const title='응답성 검증';

let app=await launch();
try {
  const win=await app.firstWindow();
  win.setDefaultTimeout(15000);
  win.on('pageerror',e=>console.error('화면 오류',e.message));
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},output);
  await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
  const asset=await win.evaluate(async data=>window.folio.putAsset(Uint8Array.from(atob(data),c=>c.charCodeAt(0)),'application/pdf'),Buffer.from(bytes).toString('base64'));
  const doc=newService();
  doc.title=title;
  const entry=createEntry('긴 곡',asset.id);
  doc.entries.push(entry);
  doc.pages.push(...sourcePages(entry,Array.from({length:total},()=>({width:420,height:610}))));
  await win.evaluate(document=>window.folio.saveService(document),doc);
  await win.reload();
  await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
  await win.getByRole('button',{name:title+' 열기',exact:true}).click();

  await command(win,'파일','PDF 내보내기');
  const result=await win.evaluate(async total=>{
    const status=document.getElementById('status'),menu=document.querySelector('[data-command=export]');
    const samples=[],progress=new Set();
    let spinning,disabledDuringExport=true;
    while(!status.textContent.includes('PDF 내보내기 완료')){
      if(status.classList.contains('error'))throw new Error(status.textContent);
      const match=status.textContent.match(/^PDF 만드는 중… (\d+) \/ (\d+)페이지$/);
      if(match){
        progress.add(Number(match[1]));
        if(Number(match[2])!==total)throw new Error('전체 페이지 수가 다릅니다: '+status.textContent);
        spinning??=getComputedStyle(status,'::before').animationName;
      }
      if(!menu.disabled)disabledDuringExport=false;
      const start=performance.now();
      await window.folio.location();
      samples.push(performance.now()-start);
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    return {samples,progress:[...progress],spinning,disabledDuringExport,enabledAfter:!menu.disabled,busyAfter:status.classList.contains('busy')};
  },total);
  const max=Math.max(...result.samples),sorted=[...result.samples].sort((a,b)=>a-b);
  console.log(`왕복 ${result.samples.length}회 · 최대 ${max.toFixed(1)}ms · 중앙값 ${sorted[sorted.length>>1].toFixed(1)}ms · 진행 표시 ${result.progress.length}단계`);
  assert.ok(result.samples.length>=20,'내보내기 동안 충분히 측정해야 합니다: '+result.samples.length);
  assert.ok(max<200,'내보내기 중에도 메인 프로세스가 200ms 안에 응답해야 합니다: '+max.toFixed(1)+'ms');
  // 진행 문구는 1초에 한 번만 갱신되므로 개수 대신 범위·마지막 쪽 표시·중간 값 존재를 확인한다.
  assert.ok(result.progress.every(n=>n>=1&&n<=total)
    && result.progress.at(-1)===total
    && result.progress.some(n=>n<total),'페이지 진행 문구: '+result.progress);
  assert.equal(result.spinning,'status-spin');
  assert.ok(result.disabledDuringExport,'내보내기 중 파일 메뉴의 PDF 내보내기는 비활성화됩니다.');
  assert.ok(result.enabledAfter && !result.busyAfter,'완료 후 메뉴와 상태 표시를 되돌립니다.');
  assert.equal((await PDFDocument.load(await readFile(output))).getPageCount(),total);

  // 움직임 줄이기 설정에서는 진행 표시가 회전하지 않는다.
  await win.emulateMedia({reducedMotion:'reduce'});
  const reduced=await win.evaluate(()=>{
    const status=document.getElementById('status');
    status.classList.add('busy');
    try {return getComputedStyle(status,'::before').animationName;} finally {status.classList.remove('busy');}
  });
  assert.equal(reduced,'none');
  console.log('200페이지 PDF 워커 내보내기 · 메인 응답 200ms 미만 · 페이지 진행 표시 · 메뉴 잠금 · 움직임 줄이기 확인');

  // 내보내는 중에 앱을 닫으면 워커를 멈추고 임시 파일 없이 종료한다.
  await command(win,'파일','PDF 내보내기');
  await win.waitForFunction(()=>/ \/ \d+페이지$/.test(document.getElementById('status').textContent));
  const closing=Date.now();
  await app.close();
  app=null;
  console.log(`내보내기 중 종료 ${Date.now()-closing}ms`);
  assert.deepEqual(await readdir(outputDir),['응답성 검증.pdf']);
  console.log('내보내기 중 종료 · 임시 파일 없음',dir);
} finally {await app?.close();}
