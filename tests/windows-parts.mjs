import {confirmSongSave,importSong,outline,inspector} from './windows-redesign-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {_electron as electron} from 'playwright-core';
import {PDFDocument, StandardFonts} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {A4} from '../domain/geometry.mjs';

const dir=await mkdtemp(join(tmpdir(),'scorefolio-parts-'));
const source=join(dir,'아침의 노래.pdf');
const exported=join(dir,'악보집.pdf');
const title='주일 2부';
const form='V → P → C → B → C';
const output=process.env.SCOREFOLIO_QA_OUTPUT;
const env={...process.env,SCOREFOLIO_DATA_DIR:join(dir,'profile'),SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;

async function makeScore(){
  const pdf=await PDFDocument.create();
  const page=pdf.addPage([420,610]);
  const font=await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawText('Morning Light',{font,size:22,x:140,y:550});
  const rows=[['C','G/B','Am','F'],['Dm','G','C','F'],['F','G','C/E','Am'],['Dm','F','G','C']];
  for(const [row,chords] of rows.entries()){
    const base=445-row*95;
    for(let i=0;i<5;i++)page.drawLine({start:{x:35,y:base+i*4},end:{x:388,y:base+i*4},thickness:.5});
    for(const [bar,chord] of chords.entries()){
      const x=37+bar*88;
      page.drawText(chord,{x:x+5,y:base+30,font,size:12});
      page.drawLine({start:{x,y:base},end:{x,y:base+16},thickness:.8});
      for(const [beat,pitch] of [2,3,5,4].entries()){
        const noteX=x+10+beat*20, y=base+2*((pitch+row+bar)%8);
        page.drawEllipse({x:noteX,y,xScale:2.7,yScale:1.8});
        page.drawLine({start:{x:noteX+2.4,y},end:{x:noteX+2.4,y:y+14},thickness:.8});
      }
    }
  }
  await writeFile(source,await pdf.save());
}

let app,win;
const errors=[];
const button=name=>win.getByRole('button',{name,exact:true});
const art=()=>win.locator('.score-editor__art');
const status=message=>win.getByRole('status').filter({hasText:message}).waitFor();

async function launch(){
  const executablePath=process.env.SCOREFOLIO_TEST_EXE;
  app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env});
  win=await app.firstWindow();
  win.setDefaultTimeout(10000);
  win.on('pageerror',error=>errors.push(error.message));
  await status('준비됨');
}

async function place(text,x,y){
  const box=await art().boundingBox();
  await win.mouse.click(box.x+x*box.width/A4.width,box.y+y*box.height/A4.height);
  await art().locator('[data-id]').getByText(text,{exact:true}).last().waitFor();
}

try {
  await makeScore();
  await launch();
  await app.evaluate(({dialog},{source,exported})=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});
    dialog.showSaveDialog=async()=>({canceled:false,filePath:exported});
  },{source,exported});
  await button('새 악보집').click();
  await win.getByLabel('악보집 이름',{exact:true}).fill(title);
  await importSong(win);
  await art().locator('image').waitFor();
  await win.getByLabel('이 페이지 송폼',{exact:true}).fill(form);
  await win.getByLabel('표시 키',{exact:true}).fill('C');
  await button('파트 도장').click();
  await button('화면 맞춤').click();
  const choice=value=>win.locator('#editor-options [data-part-text="'+value+'"]:visible');
  const style=value=>win.locator('[data-stamp-style="'+value+'"]');
  for(const letter of ['A','B','C','D'])assert.equal(await choice(letter).count(),1);
  await choice('A').click();
  await place('A',50,160);
  await win.keyboard.press('b');
  await place('B',110,160);
  assert.equal(await art().getByText('A',{exact:true}).count(),1);
  await art().getByText('A',{exact:true}).click();
  await win.keyboard.press('d');
  await art().getByText('D',{exact:true}).waitFor();
  assert.equal(await art().getByText('B',{exact:true}).count(),1);
  await win.locator('.score-editor__viewport').press('Control+z');
  await win.locator('.score-editor__viewport').press('Control+z');
  await win.locator('.score-editor__viewport').press('Control+z');
  await art().getByText('A',{exact:true}).waitFor({state:'detached'});
  await button('파트 도장').click();
  await win.locator('#editor-options [data-notation="sections"]').click();
  for(const letter of ['V','P','C','B'])assert.equal(await choice(letter).count(),1);

  const score=await win.evaluate(async()=> (await window.folio.loadDraft()).pages[0].items[0]);
  const labels=['V','P','C','B'];
  const styles=['outline','plain','filled','outline'];
  const locations=[];
  for(const [i,text] of labels.entries()){
    await choice(text).click();
    await style(styles[i]).click();
    const x=i===0?score.x-10:score.x+2;
    const y=score.y+(145+i*95)*score.h/610;
    locations.push({x,y});
    await place(text,x,y);
  }
  await button('악보집 저장').click();
  await confirmSongSave(win);
  await status('악보집 저장됨');
  const saved=await win.evaluate(async()=>{
    const {services}=await window.folio.list();
    return window.folio.service(services[0].id);
  });
  const parts=saved.pages[0].items.filter(i=>i.kind==='part');
  assert.deepEqual(parts.map(i=>i.text),labels);
  assert.deepEqual(parts.map(i=>i.stampStyle),styles);
  assert.ok(parts.every(i=>i.parentId===score.id && i.notation==='sections'));
  assert.equal(saved.pages[0].form,form);
  await button('악보집 목록으로').click();
  await button(title+' 열기').click();
  const marks=target=>Promise.all(parts.map(({id,text})=>target.locator('[data-id="'+id+'"]').getByText(text,{exact:true}).waitFor()));
  await outline(win,'페이지');
  await marks(win.locator('#pages .current svg'));
  if(output){
    await button('확대').click();
    await marks(art());
    await win.mouse.move(2,2);
    await win.locator('.editing').screenshot({path:join(output,'part-stamps.png')});
  }
  await button('PDF 미리보기').click();
  await marks(win.locator('.book-preview-stage .workflow-paper'));
  await win.getByRole('dialog').getByRole('button',{name:'PDF 내보내기',exact:true}).click();
  await status('PDF 내보내기 완료');
  const bytes=await readFile(exported);
  const standardFontDataUrl=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url)).replaceAll('\\','/');
  const pdf=await getDocument({data:new Uint8Array(bytes),standardFontDataUrl}).promise;
  try {
    assert.equal(pdf.numPages,1);
    const content=await (await pdf.getPage(1)).getTextContent();
    for(const [index,part] of parts.entries()){
      const {x,y}=locations[index];
      const atStamp=content.items.some(item=>{
        if(item.str!==part.text)return false;
        const [left,baseline]=item.transform.slice(4);
        const top=A4.height-baseline;
        // 도장 가운데가 클릭점에 놓이므로 글자는 클릭점을 둘러싼 도장 상자(약 27pt) 안에 있다.
        return left>=x-16 && left<=x+14 && top>=y-16 && top<=y+14;
      });
      assert.ok(atStamp,'악보의 구간 시작 위치에 출력한 PDF 표기 '+part.text);
    }
  } finally {await pdf.loadingTask.destroy();}
  if(output)await writeFile(join(output,'part-stamps.pdf'),bytes);
  await app.close();
  app=null;
  await launch();
  await button(title+' 열기').click();
  await marks(art());
  const reopened=await win.evaluate(id=>window.folio.service(id),saved.id);
  assert.deepEqual(reopened.pages,saved.pages);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(920,640));
  await button('파트 도장').click();
  await inspector(win);
  await win.locator('#editor-options [data-notation="sections"]').click();
  await choice('B').click();
  const fits=await win.locator('[data-options="part"]').evaluate(node=>{
    const container=node.closest('#workspace-inspector').getBoundingClientRect();
    return [...node.querySelectorAll('button,input')].filter(el=>el.offsetWidth>0).every(el=>{
      const box=el.getBoundingClientRect();
      return box.left>=container.left && box.right<=container.right+1;
    });
  });
  assert.ok(fits,'작은 창에서 도장 선택과 모양 설정을 편집기 안에 표시합니다.');
  await button('속성 닫기').click();
  await button('선택').click();
  await art().locator('[data-id="'+parts[0].id+'"]').dblclick();
  const field=win.getByRole('textbox',{name:'도장 글자',exact:true});
  await field.fill('벌스 1');
  await field.press('Control+s');
  await status('악보집 저장됨');
  const edited=await win.evaluate(id=>window.folio.service(id),saved.id);
  assert.equal(edited.pages[0].items.find(i=>i.id===parts[0].id).text,'벌스 1');
  assert.deepEqual(errors,[]);
  console.log('Windows 파트 도장 배치·여백 연결·실행 취소·저장·재실행·썸네일·악보집·PDF 검증 통과');
} finally {
  if(app)await app.close();
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
