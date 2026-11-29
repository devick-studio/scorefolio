import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {_electron as electron} from 'playwright-core';
import {createCover,createEntry,emptyPage,newService,sourcePages,today} from '../domain/document.mjs';

async function verifyMovementMargins(win){
  const title='이동 경계 검증';
  const mark={id:'margin-mark',kind:'mask',x:120,y:225,w:70,h:30};
  const page={...emptyPage(),items:[mark]};
  const doc={...newService(),title,pages:[page]};
  await win.evaluate(record=>window.folio.saveDraft(record),doc);
  await win.reload();
  const btn=name=>win.getByRole('button',{name,exact:true});
  const status=win.getByRole('status');
  const paper=win.locator('.score-editor__paper');
  const canvas=paper.locator('.score-editor__art');
  const selector='.score-editor__art [data-id="margin-mark"] rect';
  const rect=win.locator(selector);
  const viewport=win.getByLabel('악보 편집 캔버스',{exact:true});
  const waitForMarkLeft=x=>win.waitForFunction(({selector,x})=>
    Math.abs(document.querySelector(selector)?.getBoundingClientRect().x-x)<1,{selector,x});
  await rect.waitFor();
  for(const mm of [0,12]){
    await btn('페이지 관리').click();
    const settings=win.locator('#modal');
    await settings.getByLabel('악보집 여백 (mm)').fill(String(mm));
    await settings.getByRole('button',{name:'여백 적용',exact:true}).click();
    await settings.waitFor({state:'hidden'});
    const [sheet,area,box]=await Promise.all([paper.boundingBox(),canvas.boundingBox(),rect.boundingBox()]);
    const inset=sheet.width*mm*72/(25.4*595.28);
    assert.ok(Math.abs(area.x-sheet.x-inset)<1);
    const y=box.y+box.height/2;
    const start=box.x+box.width/2;
    await win.mouse.move(start,y);
    await win.mouse.down();
    await win.mouse.move(mm?sheet.x+inset/2:sheet.x-8,y,{steps:8});
    await win.mouse.up();
    await rect.waitFor();
    const placed=await rect.boundingBox();
    assert.ok(Math.abs(placed.x-area.x)<1,JSON.stringify({mm,placed:placed.x,edge:area.x}));
    await viewport.press('Control+z');
    await waitForMarkLeft(box.x);
    await viewport.press('Control+y');
    await waitForMarkLeft(area.x);
    if (!mm) {
      await viewport.press('Control+z');
      await waitForMarkLeft(box.x);
    }
  }
  await btn('악보집 저장').click();
  await status.getByText('악보집 저장됨 · '+title,{exact:true}).waitFor();
  await btn('악보집 목록으로').click();
  await btn(title+' 열기').click();
  await rect.waitFor();
  const stored=await win.evaluate(id=>window.folio.service(id),doc.id);
  assert.equal(stored.marginMm,12);
  assert.deepEqual(stored.pages[0].items,[{...mark,x:0}]);
  const [sheet,area,placed]=await Promise.all([paper.boundingBox(),canvas.boundingBox(),rect.boundingBox()]);
  assert.ok(area.x>sheet.x+1 && Math.abs(placed.x-area.x)<1);
  console.log('Windows 0mm·12mm 여백 이동 경계·실행 취소·저장 후 다시 열기 검증 통과');
}

async function verifyEntryOutline(win){
  await win.getByRole('status').getByText(/^준비됨$|^악보집 저장됨/).waitFor();
  const doc={...newService(),title:'곡 순서 검증'};
  const [a,b,c]=['첫 악보','둘째 악보','셋째 악보'].map(title=>createEntry(title,''));
  const size={width:1,height:1};
  const png=Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRLYAAAAASUVORK5CYII=','base64'));
  const assetId=await win.evaluate(async({png,id})=>(await window.folio.putAsset(new Uint8Array(png),'image/png',id)).id,{png,id:a.versionId});
  for(const entry of [a,b,c])entry.assetId=assetId;
  const [first,shared]=sourcePages(a,[size,size]),[second,piece]=sourcePages(b,[size,size]),[third]=sourcePages(c,[size]);
  const linked={id:'outline-mark',kind:'text',x:10,y:10,text:'첫 악보에 연결',parentId:shared.items[0].id};
  shared.items.push(linked,...piece.items);shared.entryId=a.id;
  const cover=createCover(doc),blank=emptyPage();
  const directions={...emptyPage(),entryId:a.id,form:'첫 악보의 연주 지시'};
  doc.entries=[a,b,c];doc.pages=[cover,first,blank,shared,second,third,directions];
  await win.evaluate(record=>window.folio.saveDraft(record),doc);
  await win.reload();
  const entries=win.locator('#entries');
  const song=name=>entries.getByRole('button',{name,exact:true});
  const rename=entries.getByRole('textbox',{name:'곡명',exact:true});
  const read=()=>win.evaluate(()=>window.folio.loadDraft());
  const waitForDraft=async condition=>{
    const expires=Date.now()+5000;
    do{
      const draft=await read();
      if(condition(draft))return draft;
      await setTimeout(30);
    }while(Date.now()<expires);
    assert.fail('초안에 예상한 곡 또는 페이지 변경이 기록되지 않았습니다. '+condition);
  };
  const waitForOrder=(...pages)=>waitForDraft(draft=>draft.pages.map(p=>p.id).join()===pages.map(p=>p.id).join());

  await song('1. 첫 악보').press('F2');
  assert.equal(await rename.count(),1,'F2는 곡 목록 안에서 이름을 수정합니다.');
  await rename.dispatchEvent('compositionstart');
  await rename.fill('첫 번째 악보');
  await rename.press('Enter');
  assert.equal(await rename.isVisible(),true);
  await rename.dispatchEvent('compositionend');
  await rename.press('Enter');
  const firstRow=song('1. 첫 번째 악보');
  assert.equal(await firstRow.evaluate(node=>document.activeElement===node),true);
  await firstRow.press('F2');
  await rename.fill('취소할 이름');
  await rename.press('Escape');
  assert.equal(await firstRow.evaluate(node=>document.activeElement===node),true);

  await firstRow.click({button:'right'});
  const menu=win.getByRole('menu',{name:'곡 작업',exact:true});
  assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),['이름 변경','곡 설정','제거']);
  await win.keyboard.press('Escape');
  await song('첫 번째 악보 더보기').click();
  await menu.getByRole('menuitem',{name:'이름 변경',exact:true}).click();
  assert.equal(await rename.inputValue(),'첫 번째 악보');
  await rename.press('Escape');

  await firstRow.press('ArrowDown');
  assert.equal(await song('2. 둘째 악보').evaluate(node=>node===document.activeElement&&node.getAttribute('aria-pressed')==='true'),true);
  await song('2. 둘째 악보').press('Alt+ArrowUp');
  await waitForOrder(cover,shared,blank,second,first,directions,third);
  await song('1. 둘째 악보').press('Alt+ArrowDown');
  await waitForOrder(cover,shared,blank,first,directions,second,third);
  await song('3. 셋째 악보').dragTo(firstRow,{targetPosition:{x:8,y:3}});
  const sorted=await waitForOrder(cover,third,blank,shared,first,directions,second);
  assert.deepEqual(sorted.pages.find(p=>p.id===shared.id).items,shared.items);

  await song('2. 첫 번째 악보').press('Delete');
  const removed=await waitForOrder(cover,third,blank,shared,second);
  assert.deepEqual(removed.pages.find(p=>p.id===shared.id).items,piece.items);
  assert.equal(removed.pages.find(p=>p.id===shared.id).entryId,undefined);
  await win.locator(`#pages [data-page-id="${shared.id}"]`).click();
  const form=win.getByRole('textbox',{name:'이 페이지 송폼',exact:true});
  await form.fill('복구 전에 추가한 송폼');
  await form.press('Control+z');
  assert.equal(await song('2. 첫 번째 악보').count(),0);
  await form.fill('복구 전에 추가한 송폼');
  const edited=await waitForDraft(draft=>draft.pages.find(p=>p.id===shared.id).form==='복구 전에 추가한 송폼');
  await song('2. 둘째 악보').press('Control+z');
  const restored=await waitForOrder(cover,third,blank,shared,first,directions,second);
  assert.deepEqual(restored.entries.map(entry=>entry.title),['셋째 악보','첫 번째 악보','둘째 악보']);
  assert.deepEqual(restored.pages.find(p=>p.id===shared.id).items,[shared.items[0],linked,...edited.pages.find(p=>p.id===shared.id).items]);
  assert.equal(restored.pages.find(p=>p.id===shared.id).form,'복구 전에 추가한 송폼');
  assert.equal(restored.pages.find(p=>p.id===shared.id).entryId,a.id);
  assert.equal(await song('2. 첫 번째 악보').evaluate(node=>document.activeElement===node),true);
  const replacement=await song('2. 첫 번째 악보').evaluate(async node=>{
    const host=node.closest('#entries'),id=node.dataset.entryId;
    const replaced=new Promise(resolve=>{
      const observer=new MutationObserver(()=>{
        const current=host.querySelector(`button[data-entry-id="${id}"]`);
        if(current&&current!==node){observer.disconnect();resolve(current===document.activeElement);}
      });
      observer.observe(host,{childList:true});
    });
    const press=(key,options)=>node.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,...options}));
    press('Delete');press('z',{ctrlKey:true});
    return Promise.race([replaced,new Promise(resolve=>setTimeout(()=>resolve(false),1000))]);
  });
  assert.equal(replacement,true,'삭제 직후 Ctrl+Z도 삭제 실행을 기다려 곡을 복구합니다.');
}

const folder=await fs.mkdtemp(path.join(tmpdir(),'ScoreFolio-예배정보-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:path.join(folder,'data')};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
try {
  const win=await app.firstWindow();win.setDefaultTimeout(12000);
  if(!process.argv.includes('--entry-outline')){
  const btn=name=>win.getByRole('button',{name,exact:true});
  const field=name=>win.locator('#metadata').getByLabel(name,{exact:true});
  const serviceStatus=win.getByRole('combobox',{name:'상태',exact:true});
  const details=win.locator('#metadata details');
  const summary=details.locator('summary');
  const status=win.getByRole('status');
  const books=win.locator('.book-results .book-open');
  const search=win.getByRole('searchbox',{name:'악보집 검색',exact:true});
  const open=name=>btn(name+' 열기');
  const save=async name=>{
    await btn('악보집 저장').click();
    await status.getByText('악보집 저장됨 · '+name,{exact:true}).waitFor();
    await btn('악보집 목록으로').click();
    await open(name).click();
  };
  await app.evaluate(({dialog},p)=>{
    globalThis.suggestedPdfNames=[];
    dialog.showSaveDialog=async (_win,opts)=>{
      globalThis.suggestedPdfNames.push(opts.defaultPath);
      return {canceled:false,filePath:p.replace('.pdf',`-${globalThis.suggestedPdfNames.length}.pdf`)};
    };
  },path.join(folder,'output.pdf'));

  await btn('새 악보집').click();
  assert.equal(await field('악보집 이름').inputValue(),'');
  assert.equal(await field('날짜').inputValue(),today());
  assert.equal(await field('악보집 이름').getAttribute('placeholder'),null);
  assert.equal(await serviceStatus.count(),0);
  assert.equal(await details.getAttribute('open'),null);
  assert.equal(await field('시간').isVisible(),false);
  assert.ok(await btn('표지 추가').evaluate(b=>b.parentElement===Array.from(document.querySelectorAll('button')).find(other=>other.textContent==='악보집 미리보기').parentElement));
  await summary.click();
  await field('악보집 여백 (mm)').fill('12.5');
  await btn('여백 적용').click();
  await summary.click();
  const date='2024-12-01';
  await field('날짜').fill(date);
  await save(date+' 악보집');
  await win.locator('#pages').press('Shift+F10');
  await win.getByRole('menuitem',{name:'새 페이지 추가',exact:true}).click();
  await status.getByText('초안 자동 저장됨',{exact:true}).waitFor();
  await save(date+' 악보집');
  await btn('PDF 내보내기').click();
  await status.getByText('PDF 내보내기 완료',{exact:true}).waitFor();
  await btn('악보집 목록으로').click();
  await search.fill(date);
  await open(date+' 악보집').waitFor();
  await search.fill('');
  await open(date+' 악보집').click();
  await btn('페이지 관리').click();
  const pagePanel=win.locator('#modal');
  assert.equal(await pagePanel.getByLabel('악보집 여백 (mm)').inputValue(),'12.5');
  await pagePanel.getByLabel('악보집 여백 (mm)').fill('8');
  await pagePanel.getByRole('button',{name:'여백 적용',exact:true}).click();
  await btn('악보집 미리보기').click();
  await win.waitForFunction(()=>document.querySelector('#modal .preview-page')?.viewBox.baseVal.x<0);
  await btn('닫기').click();
  assert.ok(await win.locator('.score-editor__content').evaluate(c=>c.getBoundingClientRect().width<c.parentElement.getBoundingClientRect().width));
  assert.equal(await field('악보집 이름').inputValue(),'');
  await field('날짜').fill('2024-12-08');
  await save('2024-12-08 악보집');

  await summary.focus();
  await summary.press('Enter');
  await win.keyboard.press('Tab');
  assert.equal(await field('시간').evaluate(control=>document.activeElement===control),true);
  await field('시간').fill('09:30');
  await field('라벨').fill('새벽기도회, 연습');
  await summary.press('Space');
  assert.equal(await field('시간').isVisible(),false);
  await status.getByText('초안 자동 저장됨',{exact:true}).waitFor();
  const draft=await win.evaluate(()=>window.folio.loadDraft());
  assert.deepEqual([draft.labels,draft.time],[['새벽기도회','연습'],'09:30']);
  assert.equal(Object.hasOwn(draft,'status'),false);
  await win.reload();
  await status.getByText('편집 중이던 초안을 복구했습니다.',{exact:true}).waitFor();
  assert.equal(await field('시간').isVisible(),true);
  assert.equal(await field('시간').inputValue(),'09:30');
  assert.equal(await field('라벨').inputValue(),'새벽기도회, 연습');
  assert.equal(await serviceStatus.count(),0);
  assert.equal(await field('악보집 이름').inputValue(),'');
  await save('2024-12-08 새벽기도회');

  await btn('PDF 내보내기').click();
  await status.getByText('PDF 내보내기 완료',{exact:true}).waitFor();
  await btn('악보집 미리보기').click();
  await win.locator('#modal').getByRole('button',{name:'PDF 내보내기',exact:true}).click();
  await btn('닫기').click();
  assert.deepEqual(await app.evaluate(()=>globalThis.suggestedPdfNames),[
    '2024-12-01 악보집.pdf','2024-12-08 새벽기도회.pdf','2024-12-08 새벽기도회.pdf',
  ]);

  await btn('악보집 목록으로').click();
  await search.fill('새벽기도회');
  await btn('2024-12-08 새벽기도회 더보기').click();
  await btn('악보집 복제').click();
  assert.equal(await field('날짜').inputValue(),today());
  assert.equal(await field('악보집 이름').inputValue(),'');
  assert.equal(await field('라벨').inputValue(),'새벽기도회, 연습');
  assert.equal(await field('시간').inputValue(),'09:30');
  assert.equal(await serviceStatus.count(),0);
  await save(today()+' 새벽기도회');

  const legacy={...newService(),title:'직접 붙인 이전 이름',date:'',time:'10:00',type:'주일예배',status:'인도 완료'};
  const legacyMark={id:'legacy-mark',kind:'text',x:65,y:100,font:'나눔명조',size:18,text:'마킹'};
  legacy.pages=[{...emptyPage(),form:'A → B',items:[legacyMark]},...Array.from({length:20},()=>emptyPage())];
  await win.evaluate(async record=>{
    await window.folio.saveService(record);
    await window.folio.saveDraft(record);
  },legacy);
  await win.reload();
  await status.getByText('편집 중이던 초안을 복구했습니다.',{exact:true}).waitFor();
  assert.equal(await field('날짜').inputValue(),'');
  assert.equal(await field('악보집 이름').inputValue(),legacy.title);
  assert.equal(await field('시간').inputValue(),legacy.time);
  assert.equal(await serviceStatus.count(),0);
  await save(legacy.title);
  await btn('악보집 목록으로').click();
  assert.deepEqual(await books.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),
    [today()+' 새벽기도회 열기','2024-12-08 새벽기도회 열기',legacy.title+' 열기']);
  await search.fill(legacy.type);
  await open(legacy.title).waitFor();
  assert.doesNotMatch(await win.locator('.book-item').innerText(),/인도 완료/);
  await search.fill('');
  await open(legacy.title).click();
  assert.equal(await field('날짜').inputValue(),'');
  assert.equal(await field('라벨').inputValue(),legacy.type);
  await field('라벨').fill('');
  await save(legacy.title);
  await btn('악보집 목록으로').click();
  await search.fill(legacy.type);
  assert.equal(await books.count(),0,'삭제한 기존 라벨은 검색 결과에 다시 나타나지 않아야 합니다.');
  await btn('조건 해제').click();
  await open(legacy.title).click();
  assert.equal(await field('라벨').inputValue(),'');
  const stored=await win.evaluate(id=>window.folio.service(id),legacy.id);
  assert.deepEqual([stored.type,stored.labels],[legacy.type,[]]);

  await app.evaluate(({BrowserWindow})=>{
    const [win]=BrowserWindow.getAllWindows();
    win.setSize(920,640);
    win.webContents.setZoomFactor(1.25);
  });
  await win.waitForFunction(()=>innerWidth<800);
  await win.locator('.score-editor__art [data-id=legacy-mark] text').waitFor();
  const appearance=await win.evaluate(async()=>{
    await document.fonts.ready;
    const properties=selectors=>selectors.map(selector=>getComputedStyle(document.querySelector(selector)));
    const [heading,label,input,button,tool]=properties(['h1','#metadata label','#metadata input','#save','[data-tool=select]']);
    const mark=document.querySelector('.score-editor__art [data-id=legacy-mark] text');
    const withinWidth=selector=>document.querySelector(selector).getBoundingClientRect().right<=innerWidth;
    return {
      fonts:[heading,label,input,button,tool].map(style=>style.fontFamily.split(',')[0].replaceAll('"','')),
      bundled:[...document.fonts].filter(face=>face.family.replaceAll('"','')==='Pretendard Variable'&&face.status==='loaded')
        .map(face=>face.weight).sort(),
      sizes:[heading,label,input].map(style=>parseFloat(style.fontSize)),
      weights:[heading,tool].map(style=>Number(style.fontWeight)),
      markFont:getComputedStyle(mark).fontFamily.replaceAll('"',''),
      markSize:parseFloat(getComputedStyle(mark).fontSize),
      shellFits:document.body.scrollWidth===document.body.clientWidth,
      actionsFit:withinWidth('#save')&&withinWidth('.metadata-actions'),
      metadataFits:document.querySelector('#metadata').scrollWidth===document.querySelector('#metadata').clientWidth,
      editorFits:document.querySelector('.score-editor__bar').scrollWidth===document.querySelector('.score-editor__bar').clientWidth,
      viewportHeight:document.querySelector('.score-editor__viewport').clientHeight,
    };
  });
  assert.deepEqual(appearance.fonts,Array(5).fill('Pretendard Variable'));
  assert.deepEqual(appearance.bundled,['45 920']);
  const [headingSize,labelSize,inputSize]=appearance.sizes;
  assert.ok(headingSize>inputSize&&inputSize>labelSize);
  assert.deepEqual(appearance.weights,[700,700]);
  assert.deepEqual([appearance.markFont,appearance.markSize],[legacyMark.font,legacyMark.size]);
  assert.ok(appearance.shellFits&&appearance.actionsFit&&appearance.metadataFits&&appearance.editorFits);
  assert.ok(appearance.viewportHeight>=120,`작은 창의 악보 캔버스 높이: ${appearance.viewportHeight}px`);
  const screenshot=await app.evaluate(async({BrowserWindow})=>{
    const [win]=BrowserWindow.getAllWindows();
    return (await win.webContents.capturePage()).toPNG().toString('base64');
  });
  const output=process.env.SCOREFOLIO_QA_OUTPUT??folder;
  await fs.mkdir(output,{recursive:true});
  await fs.writeFile(path.join(output,'editor-small-window.png'),Buffer.from(screenshot,'base64'));
  const fit=btn('화면 맞춤');
  await fit.focus();
  assert.equal(await fit.evaluate(button=>document.activeElement===button
    &&button.getBoundingClientRect().bottom<=document.querySelector('#service-view').getBoundingClientRect().bottom),true);

  await btn('텍스트').click();
  const font=win.locator('[data-opt=font]');
  const viewport=win.locator('.score-editor__viewport');
  const windows=[
    {size:[920,980],zoom:1.5,width:[580,620],height:[620,650],metadataScroll:true},
    {size:[920,819],zoom:1.25,width:[700,745],height:[620,650],metadataScroll:true},
    {size:[1360,900],zoom:1,width:[1320,1370],height:[845,900],metadataScroll:false},
  ];
  const layouts=[];
  for(const configuration of windows){
    await app.evaluate(({BrowserWindow},{size,zoom})=>{
      const [win]=BrowserWindow.getAllWindows();
      win.setSize(...size);
      win.webContents.setZoomFactor(zoom);
    },configuration);
    await win.waitForFunction(({width:[left,right],height:[top,bottom]})=>
      innerWidth>=left&&innerWidth<=right&&innerHeight>=top&&innerHeight<=bottom,configuration);
    await field('라벨').focus();
    assert.equal(await field('라벨').evaluate(node=>{
      const bounds=node.getBoundingClientRect(),area=document.querySelector('#metadata').getBoundingClientRect();
      return document.activeElement===node && bounds.top>=area.top && bounds.bottom<=area.bottom;
    }),true);
    await font.focus();
    await win.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    layouts.push(await win.evaluate(()=>{
      const workspace=document.querySelector('#service-view');
      const metadata=document.querySelector('#metadata');
      const editor=document.querySelector('.score-editor');
      const viewport=document.querySelector('.score-editor__viewport');
      const paper=viewport.querySelector('.score-editor__paper'),sheet=paper.getBoundingClientRect();
      const outline=document.querySelector('.outline');
      const font=document.querySelector('[data-opt=font]');
      const options=document.querySelector('.score-editor__bar--options');
      return {
        innerWidth,innerHeight,
        detailsOpen:metadata.querySelector('details').open,
        canvasHeight:viewport.clientHeight,
        optionsFit:document.activeElement===font
          &&font.getBoundingClientRect().top>=options.getBoundingClientRect().top
          &&font.getBoundingClientRect().bottom<=viewport.getBoundingClientRect().top
          &&viewport.getBoundingClientRect().bottom-editor.getBoundingClientRect().bottom<1,
        metadataScroll:metadata.scrollHeight>metadata.clientHeight,
        workspaceScroll:workspace.scrollHeight>workspace.clientHeight,
        paperFits:[sheet.left+1,sheet.right-1].every(x=>[sheet.top+1,sheet.bottom-1].every(y=>
          paper.contains(document.elementFromPoint(x,y)))),
        outlineScrolls:outline.scrollHeight>outline.clientHeight,
      };
    }));
    await win.keyboard.press('Tab');
    assert.equal(await viewport.evaluate(canvas=>document.activeElement===canvas),true);
    await win.locator('.score-editor__paper').click();
    await win.locator('.score-editor__input').press('Escape');
  }
  assert.ok(layouts.every((layout,i)=>layout.detailsOpen&&layout.canvasHeight>=180&&layout.optionsFit&&layout.outlineScrolls
    &&layout.paperFits&&!layout.workspaceScroll&&layout.metadataScroll===windows[i].metadataScroll),JSON.stringify(layouts));
  console.log('Windows 악보집 분류·초안 복구·라벨 검색·복제·PDF 파일명·작은 창 배율 검증 통과',folder);
  await verifyMovementMargins(win);
  }
  await verifyEntryOutline(win);
  console.log('Windows 곡 목록 제자리 이름 편집·메뉴·키보드·드래그·메들리 삭제 복구 검증 통과');
} finally {await app.close();}
