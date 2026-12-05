import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {PDFDocument} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {createEntry,newService,sourcePages} from '../domain/document.mjs';
import {Store} from '../domain/store.mjs';

async function fixture(folder) {
  const pdf=await PDFDocument.create();
  for (let index=0;index<10;index++) pdf.addPage([480,620]).drawText('Viewport test',{x:40,y:550});
  const store=new Store(join(folder,'library.sqlite'));
  try {
    const asset=store.putAsset(await pdf.save(),'application/pdf');
    const entry=createEntry('이동 검증곡',asset.id);
    const doc={...newService(),title:'이동 검증 악보집',entries:[entry]};
    doc.pages=sourcePages(entry,Array.from({length:10},()=>({width:480,height:620})));
    doc.pages[0].items.push({id:'stamp',kind:'highlight',parentId:null,points:[[130,145],[330,145]],color:'#fff000',size:14,opacity:.4});
    return store.saveService(doc);
  } finally {store.close();}
}

const viewportOf=container=>container.getByLabel('악보 편집 캔버스',{exact:true});
const buttonOf=(container,name)=>container.getByRole('button',{name,exact:true});
const frames=el=>el.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));

function layout(viewport) {
  return viewport.evaluate(node=>{
    const frame=node.getBoundingClientRect();
    const paper=node.querySelector('.score-editor__paper');
    const sheet=paper.getBoundingClientRect();
    const style=getComputedStyle(node);
    const contentLeft=frame.left+parseFloat(style.paddingLeft);
    const contentTop=frame.top+parseFloat(style.paddingTop);
    const corners=[[sheet.left+1,sheet.top+1],[sheet.right-1,sheet.top+1],
      [sheet.left+1,sheet.bottom-1],[sheet.right-1,sheet.bottom-1]];
    return {left:sheet.left,top:sheet.top,width:sheet.width,height:sheet.height,
      contentLeft,contentTop,
      usableWidth:node.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),
      usableHeight:node.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom),
      center:frame.left+node.clientWidth/2,
      cornersVisible:corners.map(([x,y])=>paper.contains(document.elementFromPoint(x,y))),
    };
  });
}

async function assertFit(container) {
  const viewport=viewportOf(container);
  await frames(viewport);
  const {left,width,height,usableWidth,usableHeight,center,cornersVisible}=await layout(viewport);
  assert.deepEqual(cornersVisible,[true,true,true,true],'맞춤 상태에서 종이 네 귀가 실제로 보여야 합니다.');
  assert.ok(width<=usableWidth+1 && height<=usableHeight+1,'종이가 가용 캔버스 안에 맞아야 합니다.');
  assert.ok(usableWidth-width<1 || usableHeight-height<1,'맞춤에서 가용 캔버스의 한 축을 채워야 합니다.');
  assert.ok(Math.abs(left+width/2-center)<1,'맞춤에서 종이가 가로 중앙으로 돌아와야 합니다.');
  assert.equal(await buttonOf(container,'화면 맞춤').getAttribute('aria-pressed'),'true');
}

async function drag(win,{x,y},dx,dy,button='left') {
  await win.mouse.move(x,y);
  await win.mouse.down({button});
  await win.mouse.move(x+dx,y+dy,{steps:4});
  await win.mouse.up({button});
}

test('Windows 악보집과 라이브러리에서 페이지 맞춤과 화면 이동을 사용한다',{timeout:60000},async t=>{
  const folder=await mkdtemp(join(tmpdir(),'scorefolio-viewport-'));
  let app;
  try {
    const doc=await fixture(folder);
    const env={...process.env,SCOREFOLIO_DATA_DIR:folder,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
    delete env.ELECTRON_RUN_AS_NODE;
    const executablePath=process.env.SCOREFOLIO_TEST_EXE;
    app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env});
    const win=await app.firstWindow();
    win.setDefaultTimeout(5000);
    const errors=[];
    win.on('pageerror',error=>errors.push(error.message));
    const book=win.locator('main');
    const viewport=viewportOf(book);
    const resize=async(width,height)=>{
      await app.evaluate(({BrowserWindow},{width,height})=>BrowserWindow.getAllWindows()[0].setSize(width,height),{width,height});
      await frames(viewport);
    };
    await buttonOf(win,doc.title+' 열기').click();
    const art=viewport.locator('.score-editor__art');
    const score=art.locator(`[data-id="${doc.pages[0].items[0].id}"]`);
    const stamp=art.locator('[data-id=stamp]');
    await score.waitFor();

    await t.test('창 축소, 메타데이터 확장 및 다시 확대할 때 실제 가시 영역에 종이를 맞춘다',async()=>{
      await assertFit(book);
      await resize(920,640);
      await assertFit(book);
      await buttonOf(book,'악보집 정보').click();
      const details=book.getByText('분류 및 추가 정보',{exact:true});
      await details.click();
      await assertFit(book);
      await buttonOf(book,'속성 닫기').click();
      try {
        await assertFit(book);
        const fitted=await layout(viewport);
        await buttonOf(book,'축소').click();
        const reduced=await layout(viewport);
        assert.ok(reduced.width<=fitted.width,'작은 창에서 축소를 누르면 종이가 커져서는 안 됩니다.');
        await buttonOf(book,'화면 맞춤').click();
      } finally {
        await resize(1360,900);
      }
      await assertFit(book);
    });

    await t.test('가로로 작은 종이를 중간 버튼으로 옮기고 편집 상태를 보존한다',async()=>{
      await resize(1360,900);
      await buttonOf(book,'화면 맞춤').click();
      await score.click({position:{x:45,y:55}});
      assert.equal(await buttonOf(book,'복사').isEnabled(),true);
      await buttonOf(book,'확대').click();
      const before=await layout(viewport);
      const mark=await stamp.boundingBox();
      assert.ok(before.width<before.usableWidth-50,'종이는 캔버스보다 좁아야 합니다.');
      await drag(win,{x:mark.x+mark.width/2,y:mark.y},38,-32,'middle');
      const after=await layout(viewport);
      assert.ok(Math.abs(after.left-before.left-38)<2,'마킹 위 중간 버튼 드래그가 종이를 가로로 이동시켜야 합니다.');
      assert.ok(Math.abs(after.top-before.top+32)<2,'종이 전체가 세로로 이동해야 합니다.');
      assert.equal(after.width,before.width);
      assert.equal(await buttonOf(book,'복사').isEnabled(),true);
      assert.equal(await buttonOf(book,'실행 취소').isDisabled(),true);
      assert.equal(await win.locator('#save-state').textContent(),'저장됨');
      assert.equal(await win.evaluate(()=>window.folio.loadDraft()),null);
    });

    await t.test('여백에서 시작한 드래그를 캔버스 밖에서도 받고 창 초점을 잃으면 놓는다',async()=>{
      await buttonOf(book,'화면 맞춤').click();
      await buttonOf(book,'확대').click();
      const before=await layout(viewport);
      const x=before.contentLeft+8,y=before.contentTop+35;
      assert.ok(x<before.left,'드래그는 종이 바깥 여백에서 시작해야 합니다.');
      await win.mouse.move(x,y);
      await win.mouse.down({button:'middle'});
      try {
        await win.mouse.move(x-40,y-70,{steps:4});
        const moved=await layout(viewport);
        assert.ok(Math.abs(moved.left-before.left+40)<2 && Math.abs(moved.top-before.top+70)<2,
          '포인터가 캔버스 밖으로 나가도 이동량을 계속 적용해야 합니다.');
        await win.evaluate(()=>window.dispatchEvent(new Event('blur')));
        await win.mouse.move(x+40,y-20);
        assert.deepEqual(await layout(viewport),moved);
      } finally {await win.mouse.up({button:'middle'});}
      assert.equal(await buttonOf(book,'실행 취소').isDisabled(),true);
    });

    await t.test('Space 드래그, 포인터 고정 확대 및 화면 이동 도구가 같은 종이를 이동한다',async()=>{
      await buttonOf(book,'화면 맞춤').click();
      await buttonOf(book,'펜').click();
      await buttonOf(book,'확대').click();
      const before=await layout(viewport);
      const x=before.left+before.width/2,y=before.top+100;
      await win.mouse.move(x,y);
      await win.keyboard.down('Space');
      try {await drag(win,{x,y},-31,-38);}
      finally {await win.keyboard.up('Space');}
      const toolbarPan=await layout(viewport);
      assert.ok(Math.abs(toolbarPan.left-before.left+31)<2 && Math.abs(toolbarPan.top-before.top+38)<2,
        'Space 드래그의 이동량을 종이 위치에 반영해야 합니다.');
      await book.getByLabel('속성 범위',{exact:true}).selectOption('page');
      await buttonOf(book.locator('#editor-options'),'빨강').click();
      await win.mouse.move(x,y);
      await win.keyboard.down('Space');
      try {await drag(win,{x,y},20,10);}
      finally {await win.keyboard.up('Space');}
      const after=await layout(viewport);
      assert.ok(Math.abs(after.left-toolbarPan.left-20)<2 && Math.abs(after.top-toolbarPan.top-10)<2,
        '빠른 색을 선택한 뒤에도 Space 드래그로 화면을 이동해야 합니다.');
      assert.equal(await buttonOf(book,'실행 취소').isDisabled(),true);
      assert.equal(await win.evaluate(()=>window.folio.loadDraft()),null);
      const pageX=(x-after.left)/after.width,pageY=(y-after.top)/after.height;
      await win.mouse.move(x,y);
      await win.keyboard.down('Control');
      try {await win.mouse.wheel(0,-120);}
      finally {await win.keyboard.up('Control');}
      await frames(viewport);
      const zoomed=await layout(viewport);
      assert.ok(zoomed.width>after.width);
      assert.ok(Math.abs(zoomed.left+pageX*zoomed.width-x)<2 && Math.abs(zoomed.top+pageY*zoomed.height-y)<2);
      const hand=buttonOf(book,'화면 이동');
      await hand.click();
      assert.equal(await hand.getAttribute('aria-pressed'),'true');
      await drag(win,{x,y},23,-20);
      const moved=await layout(viewport);
      assert.ok(Math.abs(moved.left-zoomed.left-23)<2 && Math.abs(moved.top-zoomed.top+20)<2);
      await viewport.press('h');
      assert.equal(await buttonOf(book,'형광펜').getAttribute('aria-pressed'),'true');
      await buttonOf(book,'화면 맞춤').click();
      await assertFit(book);
      const fit=await layout(viewport);
      await buttonOf(book,'확대').press('Space');
      assert.ok((await layout(viewport)).width>fit.width,'도구 모음의 Space 단독 입력은 버튼을 실행해야 합니다.');
    });

    await t.test('패닝 취소 후 객체를 편집할 수 있고 입력 중에는 Space를 입력한다',async()=>{
      await buttonOf(book,'화면 맞춤').click();
      await buttonOf(book,'확대').click();
      const before=await layout(viewport);
      const x=before.left+before.width/2,y=before.top+100;
      await viewport.evaluate(node=>node.addEventListener('pointerdown',event=>{
        node.dataset.testPointer=event.pointerId;
      },{once:true,capture:true}));
      await win.mouse.move(x,y);
      await win.mouse.down({button:'middle'});
      await win.mouse.move(x+20,y-30);
      await viewport.evaluate(node=>node.dispatchEvent(new PointerEvent('pointercancel',{
        pointerId:Number(node.dataset.testPointer),bubbles:true,
      })));
      const canceled=await layout(viewport);
      assert.ok(canceled.left>before.left+15 && canceled.top<before.top-25);
      await win.mouse.move(x+42,y-53);
      await win.mouse.up({button:'middle'});
      assert.deepEqual(await layout(viewport),canceled);

      await buttonOf(book,'텍스트').click();
      await win.mouse.click(x,y);
      const text=book.getByRole('textbox',{name:'악보 텍스트',exact:true});
      await text.fill('앞');
      await win.keyboard.press('End');
      await win.keyboard.press('Space');
      await win.keyboard.insertText('뒤');
      assert.equal(await text.inputValue(),'앞 뒤');
      const typing=await layout(viewport);
      await drag(win,{x:x+80,y:y+50},-16,-20,'middle');
      const moved=await layout(viewport);
      assert.ok(moved.left<typing.left-12 && moved.top<typing.top-15);
      assert.equal(await text.evaluate(node=>document.activeElement===node),true);
      assert.equal(await text.inputValue(),'앞 뒤');
      await text.press('Escape');
      assert.equal(await buttonOf(book,'실행 취소').isDisabled(),true);
    });

    await t.test('라이브러리 편집기의 작은 창에서 페이지 맞춤과 화면 이동을 사용할 수 있다',async()=>{
      await resize(920,640);
      await buttonOf(win,'곡 라이브러리').click();
      await win.getByRole('heading',{name:'곡 라이브러리',exact:true}).waitFor();
      await buttonOf(win,'악보 편집').click();
      const modal=win.locator('#modal');
      const dialogViewport=viewportOf(modal);
      await assertFit(modal);
      await buttonOf(modal,'확대').click();
      const before=await layout(dialogViewport);
      await buttonOf(modal,'화면 이동').click();
      await drag(win,{x:before.left+before.width/2,y:before.top+60},-46,-21);
      const after=await layout(dialogViewport);
      assert.ok(after.left<before.left-40 && after.top<before.top-15);
      assert.equal(after.width,before.width);
      assert.equal(await buttonOf(modal,'실행 취소').isDisabled(),true);
      await buttonOf(modal,'화면 맞춤').click();
      await assertFit(modal);
      await buttonOf(modal,'취소').click();
    });
    assert.deepEqual(errors,[]);
  } finally {
    await app?.close();
    await rm(folder,{recursive:true,force:true,maxRetries:5});
  }
});
