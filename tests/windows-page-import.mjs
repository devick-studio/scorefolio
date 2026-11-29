import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {createCanvas} from '@napi-rs/canvas';
import {PDFDocument,rgb} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {A4} from '../domain/geometry.mjs';

const dir=await mkdtemp(join(tmpdir(),'scorefolio-page-import-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:join(dir,'data')};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const launch=()=>electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env});

function image(name,width,height,color){
  const canvas=createCanvas(width,height);
  const context=canvas.getContext('2d');
  context.fillStyle=color;
  context.fillRect(0,0,width,height);
  return {name,type:'image/png',bytes:[...canvas.toBuffer('image/png')]};
}

const first=image('첫 파일.png',60,90,'#245481');
const second=image('다음 파일.png',75,110,'#a32344');
const third=image('세 번째.png',100,120,'#22774e');
const pdf=await PDFDocument.create();
for (const [width,height] of [[180,260],[210,280],[150,230]]) {
  pdf.addPage([width,height]).drawRectangle({x:10,y:20,width:50,height:30,color:rgb(.3,.3,.6)});
}
const multi={name:'세 장.pdf',type:'application/pdf',bytes:[...await pdf.save()]};
const files=new Map(await Promise.all([first,second,third,multi].map(async file=>{
  const path=join(dir,file.name);
  await writeFile(path,new Uint8Array(file.bytes));
  return [file.name,path];
})));
let app;
try {
  app=await launch();
  let win=await app.firstWindow();
  win.setDefaultTimeout(5000);
  const errors=[];
  win.on('pageerror',error=>errors.push(error.message));
  const button=name=>win.getByRole('button',{name,exact:true});
  const status=message=>win.locator('#status').filter({hasText:message}).waitFor();
  const pages=()=>win.locator('#pages button');
  const pageOrder=()=>pages().evaluateAll(nodes=>nodes.map(node=>node.dataset.pageId));
  const current=()=>win.locator('#pages [aria-current=page]').getAttribute('data-page-id');
  const scores=()=>win.locator('#editor .score-editor__art image');
  const readDraft=()=>win.evaluate(()=>window.folio.loadDraft());
  const draft=async predicate=>{
    const deadline=Date.now()+5000;
    do {
      const record=await readDraft();
      if (record && predicate(record)) return record;
      await setTimeout(30);
    } while (Date.now()<deadline);
    const message=await win.locator('#status').textContent();
    assert.fail('초안에 예상한 편집 내용이 저장되지 않았습니다. '+predicate+' · 화면 상태: '+message);
  };
  const selectPage=id=>win.locator('#pages button[data-page-id="'+id+'"]').click();
  const chooseFiles=async (...selection)=>{
    await app.evaluate(({dialog},filePaths)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths});
    },selection.map(file=>files.get(file.name)));
  };
  const transfer=async (event,target,...selection)=>{
    return win.locator(target).evaluate((node,{event,selection})=>{
      const data=new DataTransfer();
      let filesRead=0;
      for (const {name,type,bytes} of selection) {
        const file=new File([new Uint8Array(bytes)],name,{type});
        file.arrayBuffer=()=>{
          filesRead++;
          return File.prototype.arrayBuffer.call(file);
        };
        data.items.add(file);
      }
      const options={bubbles:true,cancelable:true};
      const box=node.getBoundingClientRect();
      const incoming=event!=='paste'?new DragEvent(event,{...options,dataTransfer:data,
        clientX:box.x+box.width*.36,clientY:box.y+box.height*.60})
        :new ClipboardEvent('paste',{...options,clipboardData:data});
      if (node.dispatchEvent(incoming) && !['dragleave','paste'].includes(event)) throw new Error('파일 가져오기 이벤트가 처리되지 않았습니다.');
      return filesRead;
    },{event,selection});
  };
  const songHint=()=>win.locator('#song-import-zone').getByText('여기에 놓아 새 곡 추가',{exact:true});
  const pageHint=message=>win.locator('.editing').getByText(message,{exact:true});
  const pageArt='#editor .score-editor__art';
  const emptyEditor='#editor .score-editor__empty';

  await status('준비됨');
  await button('새 악보집').click();
  await win.getByRole('textbox',{name:'악보집 이름',exact:true}).fill('현재 장 가져오기 검증');
  assert.equal(await pages().count(),0);
  await transfer('dragover',emptyEditor,first);
  assert.ok(await songHint().isVisible(),'빈 악보집에서 파일을 놓기 전에 곡 순서의 추가 위치를 안내합니다.');
  assert.ok(await songHint().evaluate(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return Boolean(document.elementFromPoint(x+width/2,y+height/2)?.closest('#song-import-zone'));
  }),'빈 곡 목록에서도 드롭 안내의 가운데에 파일을 놓을 수 있습니다.');
  assert.ok(await pageHint('여기에 놓아 새 곡 추가').isVisible(),'빈 편집 영역에 놓으면 새 곡이 만들어짐을 안내합니다.');
  await transfer('dragleave',emptyEditor,first);
  assert.equal(await songHint().isVisible(),false,'파일을 창 밖으로 옮기면 드롭 안내를 지웁니다.');
  assert.equal(await button('빈 곡 추가').isVisible(),false,'빈 곡 추가는 곡 추가 옵션에 표시합니다.');
  const songOptions=button('곡 추가 옵션');
  await songOptions.press('Enter');
  const blankSong=button('빈 곡 추가');
  assert.ok(await blankSong.isVisible(),'곡 순서의 옵션에서 원본 파일 없이 빈 곡을 시작할 수 있어야 합니다.');
  assert.equal(await transfer('paste','#blank-song',first),0,'곡 추가 옵션 안에서 붙여넣어도 파일을 읽지 않습니다.');
  await blankSong.press('Enter');
  const name=win.locator('#entries').getByRole('textbox',{name:'곡명',exact:true});
  assert.equal(await name.inputValue(),'제목 없는 곡');
  await name.fill('직접 만든 곡');
  await name.press('Enter');
  let record=await draft(record=>record.entries[0]?.title==='직접 만든 곡');
  assert.equal(record.entries.length,1);
  assert.equal(record.pages.length,1);
  const [owner]=record.entries;
  const [initial]=record.pages;
  assert.equal(initial.entryId,owner.id);
  assert.deepEqual(initial.items,[]);
  assert.equal(await current(),initial.id);

  await chooseFiles(first,second);
  await button('새 곡 추가').click();
  record=await draft(record=>record.entries.length===3);
  assert.deepEqual(record.entries.map(entry=>entry.title),['직접 만든 곡','첫 파일','다음 파일']);
  assert.equal(record.pages.length,3);
  await transfer('dragover','#add-song',third);
  assert.ok(await songHint().isVisible());
  assert.ok(await pageHint('여기에 놓아 현재 페이지에 삽입').isVisible(),'파일을 놓기 전에 새 곡과 현재 페이지의 결과를 함께 안내합니다.');
  assert.equal(await transfer('drop','#add-song',third),1,'새 곡 추가 버튼 위에 파일을 놓아 새 곡을 만듭니다.');
  assert.equal(await songHint().isVisible(),false,'파일을 놓으면 드롭 안내를 지웁니다.');
  record=await draft(record=>record.entries.length===4);
  assert.equal(record.entries.at(-1).title,'세 번째');
  assert.equal(record.pages.length,4);
  const following=record.pages.slice(1).map(page=>page.id);

  await selectPage(initial.id);
  await button('새 페이지').click();
  record=await draft(record=>record.pages.length===5);
  const added=record.pages[1];
  assert.deepEqual(await pageOrder(),[initial.id,added.id,...following]);
  assert.equal(await current(),added.id);
  assert.equal(added.entryId,owner.id);
  assert.deepEqual(added.items,[]);

  await selectPage(initial.id);
  assert.equal(await button('현재 페이지에 파일 삽입').isVisible(),false,'현재 페이지 삽입 버튼을 표시하지 않습니다.');
  await transfer('drop','#editor .score-editor__viewport',first);
  await scores().first().waitFor();
  await status('원본을 재사용했습니다');
  record=await draft(record=>record.pages[0]?.items.length===1);
  assert.equal(record.pages[0].items[0].kind,'score');
  const form=win.getByRole('textbox',{name:'이 페이지 송폼',exact:true});
  await form.fill('A → C');
  record=await draft(record=>record.pages[0]?.form==='A → C');
  const original=record.pages[0].items[0];
  assert.equal(await current(),initial.id);

  for (const target of ['#editor .score-editor__bar--tools button[data-tool=select]','#page-fields input',
    '#song-import-zone .entry-more']) {
    await transfer('dragover',target+' >> nth=0',second);
    assert.equal(await transfer('drop',target+' >> nth=0',second),0,'도구·송폼·곡 옵션에서는 파일을 읽지 않습니다. '+target);
  }
  await button('백업 및 복원').click();
  await transfer('dragover','#modal button >> nth=0',second);
  assert.equal(await songHint().isVisible(),false);
  assert.equal(await transfer('drop','#modal button >> nth=0',second),0,'설정 대화상자에서는 파일을 읽지 않습니다.');
  await button('닫기').click();
  await button('펜').click();
  await button('색상 선택').click();
  const paletteButton='#editor .color-palette__popover:popover-open .color-palette__grid button >> nth=0';
  await transfer('dragenter',paletteButton,second);
  assert.ok(await songHint().isVisible());
  assert.equal(await transfer('drop',paletteButton,second),0,'색상표 위에 파일을 놓아도 파일을 읽지 않습니다.');
  assert.equal(await songHint().isVisible(),false,'색상표 위에 파일을 놓은 뒤 드롭 안내를 지웁니다.');
  await win.keyboard.press('Escape');
  assert.deepEqual(await readDraft(),record);

  await transfer('dragover',pageArt,second,third);
  assert.ok(await pageHint('여기에 놓아 현재 페이지에 삽입').isVisible());
  await transfer('drop',pageArt,second,third);
  record=await draft(record=>record.pages[0]?.items.length===3);
  assert.equal(record.entries.length,4);
  assert.equal(record.pages.length,5);
  assert.deepEqual(record.pages[0].items[0],original);
  const imageItems=record.pages[0].items;
  assert.deepEqual(imageItems.map(item=>[item.kind,item.nativeWidth,item.nativeHeight]),[
    ['score',60,90],['score',75,110],['score',100,120],
  ]);
  const dropped=imageItems[1];
  assert.ok(Math.abs(dropped.x+dropped.w/2-A4.width*.36)<2);
  assert.ok(Math.abs(dropped.y+dropped.h/2-A4.height*.60)<2);
  await scores().nth(2).waitFor();

  await transfer('drop','#editor .score-editor__viewport',multi);
  record=await draft(record=>record.pages.length===7);
  assert.equal(record.entries.length,4);
  assert.equal(await current(),initial.id);
  assert.deepEqual(await pageOrder(),[initial.id,record.pages[1].id,record.pages[2].id,added.id,...following]);
  assert.deepEqual(record.pages[0].items.slice(0,3),imageItems);
  assert.equal(record.pages[0].form,'A → C');
  const pdfItems=[record.pages[0].items[3],record.pages[1].items[0],record.pages[2].items[0]];
  assert.deepEqual(pdfItems.map(item=>[item.kind,item.sourcePage,item.nativeWidth,item.nativeHeight]),[
    ['score',0,180,260],['score',1,210,280],['score',2,150,230],
  ]);
  assert.equal(new Set(pdfItems.map(item=>item.assetId)).size,1);
  await scores().nth(3).waitFor();
  const insertedOrder=await pageOrder();
  const viewport=win.locator('#editor .score-editor__viewport');
  await viewport.press('Control+z');
  record=await draft(record=>record.pages.length===5);
  assert.deepEqual(await pageOrder(),[initial.id,added.id,...following]);
  assert.deepEqual(record.pages[0].items,imageItems);
  await viewport.press('Control+y');
  record=await draft(record=>record.pages.length===7);
  assert.deepEqual(await pageOrder(),insertedOrder);
  assert.deepEqual([record.pages[0].items[3],record.pages[1].items[0],record.pages[2].items[0]],pdfItems);

  const [,keptId,removedId]=insertedOrder;
  const followUpForm='B → 후렴';
  await selectPage(keptId);
  await form.fill(followUpForm);
  record=await draft(record=>record.pages.find(page=>page.id===keptId)?.form===followUpForm);
  const kept=record.pages.find(page=>page.id===keptId);
  await selectPage(initial.id);
  await viewport.press('Control+z');
  record=await draft(record=>record.pages[0].items.length===3);
  assert.deepEqual(await pageOrder(),insertedOrder.filter(id=>id!==removedId));
  assert.deepEqual(record.pages[1],kept);
  await viewport.press('Control+y');
  record=await draft(record=>record.pages[0].items.length===4);
  assert.deepEqual(await pageOrder(),insertedOrder);
  assert.deepEqual(record.pages[1],kept);
  assert.deepEqual(record.pages[2].items[0],pdfItems[2]);
  await scores().nth(3).waitFor();
  await win.locator('#editor .score-editor__art [data-id="'+pdfItems[0].id+'"] image').click();
  assert.ok(await button('자르기').isEnabled(),'삽입한 PDF 악보를 선택해 편집할 수 있어야 합니다.');

  await selectPage(added.id);
  await transfer('paste','#editor .score-editor__viewport',second);
  record=await draft(record=>record.pages.find(page=>page.id===added.id)?.items.length===1);
  assert.equal(record.pages.find(page=>page.id===added.id).items[0].assetId,imageItems[1].assetId);
  assert.equal(await current(),added.id);
  assert.equal(record.entries.length,4);
  assert.equal(record.pages.length,7);

  await button('표지 추가').click();
  record=await draft(record=>record.pages[0]?.kind==='cover');
  const cover=record.pages[0];
  await transfer('drop','#editor .score-editor__viewport',first);
  record=await draft(record=>record.pages[0]?.items.some(item=>item.kind==='score'));
  assert.equal(record.pages[0].id,cover.id);
  assert.equal(record.pages[0].kind,'cover');
  assert.deepEqual(record.pages[0].items.filter(item=>item.kind==='text'),cover.items);
  assert.equal(record.entries.length,4);
  assert.equal(record.pages.length,8);

  const invalid={name:'잘못된 파일.txt',type:'text/plain',bytes:[1,2,3]};
  await transfer('drop',pageArt,third,invalid);
  await status(/PDF.*PNG.*JPEG/);
  assert.deepEqual(await readDraft(),record,'잘못된 파일이 섞이면 정상 파일도 부분 삽입하지 않습니다.');

  await button('악보집 저장').click();
  await status('악보집 저장됨');
  await Promise.all([...files.values()].map(file=>rm(file)));
  await app.close();
  app=await launch();
  win=await app.firstWindow();
  win.setDefaultTimeout(5000);
  win.on('pageerror',error=>errors.push(error.message));
  await status('준비됨');
  await button('현재 장 가져오기 검증 열기').click();
  const saved=await win.evaluate(async id=>window.folio.service(id),record.id);
  assert.deepEqual(saved.pages,record.pages);
  assert.deepEqual(saved.entries.map(entry=>entry.title),record.entries.map(entry=>entry.title));
  await selectPage(cover.id);
  await scores().first().waitFor();
  await selectPage(initial.id);
  await scores().nth(3).waitFor();
  const output=join(dir,'검증 출력.pdf');
  await app.evaluate(({dialog},filePath)=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath});
  },output);
  await button('PDF 내보내기').click();
  await status('PDF 내보내기 완료');
  assert.equal((await PDFDocument.load(await readFile(output))).getPageCount(),8);
  assert.deepEqual(errors,[]);
  console.log('Windows 페이지 가져오기 검증 통과 · 빈 곡과 페이지, 파일별 곡, 이미지/PDF 삽입, 붙여넣기, 표지와 재실행');

} finally {
  await app?.close();
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
