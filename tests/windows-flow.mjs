import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
import {PDFDocument,StandardFonts} from 'pdf-lib';

const folder=await fs.mkdtemp(path.join(tmpdir(),'ScoreFolio-통합-'));
const data=path.join(folder,'data'), pdfPath=path.join(folder,'input.pdf'), output=path.join(folder,'output.pdf'), backup=path.join(folder,'backup.sqlite');
const input=await PDFDocument.create(), font=await input.embedFont(StandardFonts.Helvetica);
for(const text of ['Verse 1 C G/B Am F','Chorus Gsus4'])input.addPage([420,610]).drawText(text,{font,x:40,y:450});
await fs.writeFile(pdfPath,await input.save());
const env={...process.env,SCOREFOLIO_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const launch=()=>electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
const app=await launch();
try {
  const win=await app.firstWindow();win.setDefaultTimeout(15000);
  win.on('dialog', d=>d.accept());
  win.on('pageerror',e=>console.error('화면 오류',e.message));
  win.on('console',m=>{if(m.type()==='error')console.error('콘솔',m.text());});
  await app.evaluate(({dialog},p)=>{
    dialog.showOpenDialog=async (_win,opts)=>({canceled:false,filePaths:[opts.properties.includes('openDirectory')?p.folder:opts.title?.includes('백업')?p.backup:p.pdfPath]});
    dialog.showSaveDialog=async (_win,opts)=>({canceled:false,filePath:opts.filters[0].extensions[0]==='pdf'?p.output:p.backup});
  },{folder,backup,pdfPath,output});
  const btn=s=>win.getByRole('button',{name:s,exact:true});
  await btn('새 예배').click();await win.getByLabel('예배 이름',{exact:true}).fill('주일 통합예배');
  await btn('새 악보 가져오기').click();
  await win.locator('#pages button').nth(1).waitFor();
  await win.getByLabel('이 페이지 송폼').fill('A×2 → C');
  await btn('곡 전체에 적용').click();await btn('2쪽 · A×2 → C').click();
  await win.getByLabel('이 페이지 송폼').fill('C [목소리로]');
  await btn('콘티 저장').click();
  await win.waitForFunction(()=>document.getElementById('status').textContent.startsWith('콘티 저장됨'));
  await btn('PDF 내보내기').click();await win.waitForFunction(()=>document.getElementById('status').textContent.includes('PDF 내보내기 완료'));
  assert.equal((await PDFDocument.load(await fs.readFile(output))).getPageCount(),2);
  await btn('악보 라이브러리').click();await btn('버전 · 설정').click();
  await win.getByLabel('편곡 라벨').fill('첫 예배');await btn('라벨 저장').click();
  await btn('버전 · 설정').click();await btn('* 지정').click();
  await win.locator('#songs strong').filter({hasText:'*'}).waitFor();
  await btn('악보 미리보기').click();await btn('다음 장').click();await btn('닫기').click();
  await btn('인도 이력').click();await btn('콘티 복제').click();await win.getByLabel('예배 이름',{exact:true}).fill('다음 예배');
  await btn('콘티 저장').click();await win.waitForFunction(()=>document.getElementById('status').textContent.includes('콘티 저장됨'));
  await btn('조옮김 계산기').click();await win.getByLabel('코드 진행').fill('C G/B Am F');
  assert.equal(await win.getByLabel('계산 결과').inputValue(),'D A/C♯ Bm G');await btn('닫기').click();
  await btn('백업 및 복원').click();await btn('전체 라이브러리 백업').click();await win.waitForFunction(()=>document.getElementById('status').textContent.includes('백업 및 무결성'));
  await btn('다른 폴더로 복원').click();await win.waitForFunction(()=>document.getElementById('status').textContent.includes('전환했습니다'));
  await btn('인도 이력').click();
  assert.equal(await win.locator('#services article').count(),2);
  await win.locator('#services article').filter({hasText:'다음 예배'}).getByRole('button',{name:'삭제',exact:true}).click();
  await win.waitForFunction(()=>document.querySelectorAll('#services article').length===1);
  await btn('악보 라이브러리').click();assert.equal(await win.locator('#songs article').count(),1);
  await win.screenshot({path:path.join(folder,'library.png')});
  console.log('Windows 콘티·두 페이지 PDF·송폼·미리보기·라벨·우선표시·복제·코드·백업·복원·삭제 검증 통과',folder);
 } catch(error) {
  const win=await app.firstWindow();
  console.error((await win.locator('body').innerText()).slice(-2200));
  throw error;
} finally {await app.close();}
