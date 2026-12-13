import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {createCanvas} from '@napi-rs/canvas';
import {PDFDocument,rgb} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {A4} from '../domain/geometry.mjs';
import {confirmSongSave,command,importSong,inspector,outline} from './windows-redesign-helpers.mjs';

const dir=await mkdtemp(join(tmpdir(),'scorefolio-page-import-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:join(dir,'data'),SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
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
  const selectPage=async id=>{
    await outline(win,'페이지');
    await win.locator('#pages button[data-page-id="'+id+'"]').click();
  };
  const chooseFiles=async (...selection)=>{
    await app.evaluate(({dialog},filePaths)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths});
    },selection.map(file=>files.get(file.name)));
  };
  const transferAt=async (event,target,point,...selection)=>{
    return win.locator(target).evaluate((node,{event,point,selection})=>{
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
      const clientX=point.x??box.x+box.width*.36;
      const clientY=point.y??(point==='below'?box.bottom+2:box.y+box.height*point);
      const incoming=event!=='paste'?new DragEvent(event,{...options,dataTransfer:data,
        clientX,clientY})
        :new ClipboardEvent('paste',{...options,clipboardData:data});
      const receiver=point==='below'||point.x!==undefined?document.elementFromPoint(clientX,clientY):node;
      if (receiver.dispatchEvent(incoming) && !['dragleave','paste'].includes(event)) throw new Error('파일 가져오기 이벤트가 처리되지 않았습니다.');
      return filesRead;
    },{event,point,selection});
  };
  const transfer=(event,target,...selection)=>transferAt(event,target,.60,...selection);
  const songHint=()=>win.locator('#song-import-zone').getByText('여기에 놓아 새 곡 추가',{exact:true});
  const pageHint=message=>win.locator('.editing').getByText(message,{exact:true});
  const listHint=()=>win.locator('#pages-drop-hint');
  const thumb=id=>'#pages button[data-page-id="'+id+'"]';
  const marker=()=>win.locator('#pages [data-drop]');
  const gap=async (before,after)=>{
    await win.locator(thumb(before)).scrollIntoViewIfNeeded();
    await win.locator(thumb(after)).scrollIntoViewIfNeeded();
    const upper=await win.locator(thumb(before)).boundingBox();
    const lower=await win.locator(thumb(after)).boundingBox();
    const top=upper.y+upper.height,height=lower.y-top;
    return {height,at:ratio=>({x:upper.x+upper.width*.36,y:top+height*ratio})};
  };
  async function addInGap(before,after,ratio) {
    const {x,y}=(await gap(before,after)).at(ratio);
    await win.mouse.click(x,y,{button:'right'});
    await win.getByRole('menuitem',{name:'새 페이지 추가',exact:true}).click();
  }
  async function expectListHint(target,point,owner,id,side) {
    if(point.x===undefined)await win.locator(target).scrollIntoViewIfNeeded();
    await transferAt('dragover',target,point,first,second);
    assert.ok(await listHint().isVisible());
    assert.ok((await listHint().textContent()).includes(owner));
    assert.equal(await marker().getAttribute('data-page-id'),id);
    assert.equal(await marker().getAttribute('data-drop'),side);
  }
  const pageArt='#editor .score-editor__art';
  const emptyEditor='#editor .score-editor__empty';

  await status('준비됨');
  await button('새 악보집').click();
  await button('악보집 정보').click();
  await win.getByRole('textbox',{name:'악보집 이름',exact:true}).fill('현재 장 가져오기 검증');
  assert.equal(await pages().count(),0);
  await outline(win,'페이지');
  await transfer('dragover','#pages',first,second);
  assert.ok(await listHint().isVisible(),'빈 페이지 목록에서도 새 페이지의 귀속을 안내합니다.');
  assert.match(await listHint().textContent(),/악보집 페이지/);
  assert.equal(await win.locator('#pages').getAttribute('data-drop'),'after');
  await transfer('dragleave','#pages',first,second);
  assert.equal(await listHint().isVisible(),false,'드래그가 취소되면 페이지 목록의 안내를 지웁니다.');
  await outline(win,'곡 순서');
  await transfer('dragover',emptyEditor,first);
  assert.ok(await songHint().isVisible(),'빈 악보집에서 파일을 놓기 전에 곡 순서의 추가 위치를 안내합니다.');
  assert.ok(await songHint().evaluate(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return Boolean(document.elementFromPoint(x+width/2,y+height/2)?.closest('#song-import-zone'));
  }),'빈 곡 목록에서도 드롭 안내의 가운데에 파일을 놓을 수 있습니다.');
  assert.ok(await pageHint('여기에 놓아 새 곡 추가').isVisible(),'빈 편집 영역에 놓으면 새 곡이 만들어짐을 안내합니다.');
  await transfer('dragleave',emptyEditor,first);
  assert.equal(await songHint().isVisible(),false,'파일을 창 밖으로 옮기면 드롭 안내를 지웁니다.');
  assert.equal(await button('빈 곡 추가').isVisible(),false,'빈 곡 추가는 곡 추가 대화상자에 표시합니다.');
  await outline(win,'곡 순서');
  await button('곡 추가').click();
  const picker=win.getByRole('dialog',{name:'곡 추가',exact:true});
  const blankSong=picker.getByRole('button',{name:'빈 곡 추가',exact:true});
  assert.ok(await blankSong.isVisible(),'곡 추가에서 원본 파일 없이 빈 곡을 시작할 수 있어야 합니다.');
  assert.equal(await transfer('paste','#modal .song-picker-tools button >> nth=1',first),0,'곡 추가 대화상자 안에서 붙여넣어도 파일을 읽지 않습니다.');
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
  await importSong(win);
  // 파일이 여럿이면 묶는 방법을 묻는다. 기본값(파일마다 새 곡)으로 가져온다.
  await button('가져오기').click();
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
  await addInGap(initial.id,following[0],.2);
  record=await draft(record=>record.pages.length===5);
  const added=record.pages[1];
  assert.deepEqual(await pageOrder(),[initial.id,added.id,...following]);
  assert.equal(await current(),added.id);
  assert.equal(added.entryId,owner.id);
  assert.deepEqual(added.items,[]);

  const sameSongGap=await gap(initial.id,added.id);
  await expectListHint(thumb(added.id),.25,owner.title,initial.id,'after');
  await expectListHint(thumb(initial.id),.75,owner.title,initial.id,'after');
  await expectListHint('#pages',sameSongGap.at(.2),owner.title,initial.id,'after');
  await expectListHint('#pages',sameSongGap.at(.8),owner.title,initial.id,'after');
  await transferAt('drop','#pages',sameSongGap.at(.8),third);
  let temporary=await draft(next=>next.pages.length===6);
  assert.deepEqual(temporary.pages.filter((_,index)=>index!==1),record.pages);
  assert.equal(temporary.pages[1].entryId,owner.id);
  await win.locator(thumb(temporary.pages[1].id)).press('Control+z');
  await draft(next=>next.pages.length===5);

  const firstFileSong=record.entries[1],differentSongGap=await gap(added.id,following[0]);
  assert.ok(differentSongGap.height>=sameSongGap.height+5,'서로 다른 곡 사이에 양쪽 삽입 위치를 고를 공간이 생깁니다.');
  await expectListHint('#pages',differentSongGap.at(.2),owner.title,added.id,'after');
  await expectListHint('#pages',differentSongGap.at(.8),firstFileSong.title,following[0],'before');
  await transferAt('drop','#pages',differentSongGap.at(.8),third);
  temporary=await draft(next=>next.pages.length===6);
  assert.deepEqual(temporary.pages.filter((_,index)=>index!==2),record.pages);
  assert.equal(temporary.pages[2].entryId,firstFileSong.id);
  assert.equal(temporary.pages[2].items[0].nativeWidth,100);
  await win.locator(thumb(temporary.pages[2].id)).press('Control+z');
  await draft(next=>next.pages.length===5);

  await addInGap(added.id,following[0],.8);
  temporary=await draft(next=>next.pages.length===6);
  assert.equal(temporary.pages[2].entryId,firstFileSong.id);
  assert.deepEqual(temporary.pages[2].items,[]);
  await win.locator(thumb(temporary.pages[2].id)).press('Control+z');
  await draft(next=>next.pages.length===5);

  await selectPage(initial.id);
  const startDrag=await win.locator(thumb(initial.id)).boundingBox();
  const endDrag=(await gap(added.id,following[0])).at(.8);
  await win.mouse.move(startDrag.x+18,startDrag.y+16);
  await win.mouse.down();
  try {
    await win.mouse.move(endDrag.x,endDrag.y,{steps:12});
    await win.mouse.move(endDrag.x+1,endDrag.y);
    assert.equal(await marker().getAttribute('data-page-id'),following[0]);
    assert.equal(await marker().getAttribute('data-drop'),'before');
  } finally {
    await win.mouse.up();
  }
  temporary=await draft(next=>next.pages[0]?.id===added.id);
  assert.deepEqual(temporary.pages,[added,initial,...record.pages.slice(2)]);
  await win.locator(thumb(initial.id)).press('Control+z');
  await draft(next=>next.pages[0]?.id===initial.id);

  await selectPage(initial.id);
  assert.equal(await button('현재 페이지에 파일 삽입').isVisible(),false,'현재 페이지 삽입 버튼을 표시하지 않습니다.');
  await transfer('drop','#editor .score-editor__viewport',first);
  await scores().first().waitFor();
  await status('원본을 재사용했습니다');
  record=await draft(record=>record.pages[0]?.items.length===1);
  assert.equal(record.pages[0].items[0].kind,'score');
  await win.locator('.score-editor__viewport').press('Escape');
  await inspector(win);
  const form=win.getByRole('textbox',{name:'이 페이지 송폼',exact:true});
  await form.fill('A → C');
  record=await draft(record=>record.pages[0]?.form==='A → C');
  const original=record.pages[0].items[0];
  assert.equal(await current(),initial.id);

  await outline(win,'곡 순서');
  for (const target of ['#editor .score-editor__bar--tools button[data-tool=select]','#page-fields input',
    '#song-import-zone .entry-more']) {
    await transfer('dragover',target+' >> nth=0',second);
    assert.equal(await transfer('drop',target+' >> nth=0',second),0,'도구·송폼·곡 옵션에서는 파일을 읽지 않습니다. '+target);
  }
  await command(win,'파일','백업 및 복원');
  await transfer('dragover','#modal button >> nth=0',second);
  assert.equal(await songHint().isVisible(),false);
  assert.equal(await transfer('drop','#modal button >> nth=0',second),0,'설정 대화상자에서는 파일을 읽지 않습니다.');
  await button('닫기').click();
  await button('펜').click();
  await win.locator('#editor-options').getByRole('group',{name:'빠른 색상',exact:true})
    .getByRole('button',{pressed:true}).click();
  const paletteButton='#editor-options .color-palette__popover:popover-open .color-palette__grid button >> nth=0';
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

  await command(win,'도구','표지 추가');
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

  const secondSong=record.entries[2],secondSongPage=following[1];
  await selectPage(initial.id);
  await expectListHint(thumb(secondSongPage),.25,secondSong.title,secondSongPage,'before');
  await transferAt('drop',thumb(secondSongPage),.25,second,multi,first);
  assert.equal(await listHint().isVisible(),false);
  const beforeImport=record;
  record=await draft(next=>next.pages.length===beforeImport.pages.length+5);
  const start=beforeImport.pages.findIndex(page=>page.id===secondSongPage);
  const inserted=record.pages.slice(start,start+5);
  assert.deepEqual(record.entries,beforeImport.entries);
  assert.deepEqual(record.pages.filter(page=>!inserted.some(addedPage=>addedPage.id===page.id)),beforeImport.pages);
  assert.ok(inserted.every(page=>page.entryId===secondSong.id&&page.items.length===1&&page.items[0].entryId===secondSong.id));
  assert.deepEqual(inserted.map(page=>page.items.map(item=>[item.nativeWidth,item.sourcePage])),[
    [[75,0]],[[180,0]],[[210,1]],[[150,2]],[[60,0]],
  ]);
  assert.equal(await current(),inserted[0].id);
  const batchOrder=record.pages.map(page=>page.id);
  await win.locator(thumb(inserted[0].id)).press('Control+z');
  assert.deepEqual((await draft(next=>next.pages.length===beforeImport.pages.length)).pages,beforeImport.pages);
  await win.locator(thumb(initial.id)).press('Control+y');
  assert.deepEqual((await draft(next=>next.pages.length===batchOrder.length)).pages,record.pages);

  await expectListHint(thumb(secondSongPage),.75,secondSong.title,secondSongPage,'after');
  await expectListHint(thumb(secondSongPage),'below',secondSong.title,secondSongPage,'after');
  await transferAt('drop',thumb(secondSongPage),'below',third,first);
  record=await draft(next=>next.pages.length===beforeImport.pages.length+7);
  assert.deepEqual(record.pages.slice(start+6,start+8).map(page=>[page.entryId,page.items[0].nativeWidth]),[
    [secondSong.id,100],[secondSong.id,60],
  ]);

  await expectListHint(thumb(cover.id),.75,'악보집 페이지',cover.id,'after');
  await transferAt('drop',thumb(cover.id),.75,first,second);
  record=await draft(next=>next.pages.length===beforeImport.pages.length+9);
  assert.deepEqual(record.pages.slice(0,3).map(page=>[page.kind,page.entryId]),[
    ['cover',undefined],[undefined,undefined],[undefined,undefined],
  ]);
  assert.ok(record.pages.slice(1,3).every(page=>page.shared&&page.items[0].entryId===undefined));

  const last=record.pages.at(-1),lastSong=record.entries.at(-1);
  await expectListHint(thumb(last.id),'below',lastSong.title,last.id,'after');
  await transferAt('drop',thumb(last.id),'below',third,second);
  record=await draft(next=>next.pages.length===beforeImport.pages.length+11);
  assert.deepEqual(record.pages.slice(-3).map(page=>[page.id===last.id,page.entryId??page.items[0].entryId,page.items[0].nativeWidth]),[
    [true,lastSong.id,100],[false,lastSong.id,100],[false,lastSong.id,75],
  ]);
  assert.deepEqual(await pageOrder(),record.pages.map(page=>page.id));

  await expectListHint(thumb(last.id),.25,lastSong.title,last.id,'before');
  await transfer('dragover',pageArt,first,second);
  assert.equal(await listHint().isVisible(),false);
  assert.equal(await marker().count(),0);
  await transferAt('drop',thumb(last.id),.25,first,invalid);
  await status(/PDF.*PNG.*JPEG/);
  assert.deepEqual(await readDraft(),record,'잘못된 파일을 탐색기에 놓아도 부분 삽입하지 않습니다.');

  await button('악보집 저장').click();
  await confirmSongSave(win);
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
  await command(win,'파일','PDF 내보내기');
  await status('PDF 내보내기 완료');
  assert.equal((await PDFDocument.load(await readFile(output))).getPageCount(),record.pages.length);

  await command(win,'파일',/^새 악보집/);
  await outline(win,'페이지');
  await Promise.all([first,second,third,multi].map(file=>writeFile(files.get(file.name),new Uint8Array(file.bytes))));
  const session=await win.context().newCDPSession(win);
  async function nativeDrag(target,vertical,...selection) {
    await win.locator(target).scrollIntoViewIfNeeded();
    const box=await win.locator(target).boundingBox();
    const params={x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height*vertical),
      data:{items:[],files:selection.map(file=>files.get(file.name)),dragOperationsMask:1}};
    for(const type of ['dragEnter','dragOver'])await session.send('Input.dispatchDragEvent',{type,...params});
    return (type='drop')=>session.send('Input.dispatchDragEvent',{type,...params});
  }
  const cancelIntoEmpty=await nativeDrag('#pages',.5,second,third);
  assert.ok(await listHint().isVisible(),'빈 탐색기의 중앙에 파일을 끌어도 안내 영역이 포인터 아래에서 밀리지 않습니다.');
  await session.send('Input.dispatchDragEvent',{type:'dragOver',x:-10,y:-10,
    data:{items:[],files:[files.get(second.name),files.get(third.name)],dragOperationsMask:1}});
  await listHint().waitFor({state:'hidden'});
  await cancelIntoEmpty('dragCancel');
  assert.equal(await pages().count(),0);
  await (await nativeDrag('#pages',.5,second,third))();
  let standalone=await draft(next=>next.id!==record.id&&next.pages.length===2);
  assert.deepEqual(standalone.entries,[]);
  assert.deepEqual(standalone.pages.map(page=>[page.shared,page.items[0].nativeWidth]),[[true,75],[true,100]]);
  assert.equal(await current(),standalone.pages[0].id);
  await expectListHint(thumb(standalone.pages[1].id),.25,'악보집 페이지',standalone.pages[0].id,'after');
  await transfer('dragleave','#pages',first);
  const firstStandalone=thumb(standalone.pages[0].id);
  const dropAboveFirst=await nativeDrag(firstStandalone,.49,first,second);
  assert.equal(await marker().getAttribute('data-drop'),'before');
  await dropAboveFirst();
  standalone=await draft(next=>next.id===standalone.id&&next.pages.length===4);
  assert.deepEqual(standalone.pages.map(page=>page.items[0].nativeWidth),[60,75,75,100],
    '빈 곡 목록 안내가 사라져도 썸네일 중앙 위에 표시한 순서로 삽입합니다.');

  await outline(win,'곡 순서');
  await (await nativeDrag('#add-song',.5,first,multi))();
  await button('가져오기').click();
  const standaloneWithSongs=await draft(next=>next.id===standalone.id&&next.entries.length===2);
  assert.deepEqual(standaloneWithSongs.entries.map(entry=>entry.title),['첫 파일','세 장']);
  assert.deepEqual(standaloneWithSongs.pages.slice(0,4),standalone.pages);
  const [pngSong,pdfSong]=standaloneWithSongs.entries;
  assert.deepEqual(standaloneWithSongs.pages.slice(4).map(page=>[page.items[0].entryId,page.items[0].sourcePage]),[
    [pngSong.id,0],[pdfSong.id,0],[pdfSong.id,1],[pdfSong.id,2],
  ]);
  assert.deepEqual(errors,[]);
  console.log('Windows 페이지 가져오기 검증 통과 · 곡 순서, 페이지 탐색기 상·하반과 행간 및 빈 목록, 캔버스, 취소와 오류, 저장 및 재실행');

} finally {
  await app?.close();
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
