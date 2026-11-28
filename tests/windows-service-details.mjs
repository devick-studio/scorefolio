import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
import {emptyPage,newService,today} from '../domain/document.mjs';

const folder=await fs.mkdtemp(path.join(tmpdir(),'ScoreFolio-예배정보-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:path.join(folder,'data')};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
try {
  const win=await app.firstWindow();win.setDefaultTimeout(12000);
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
  assert.equal(await field('악보집 이름').getAttribute('placeholder'),'예: 주일 2부, 합창 연습');
  assert.equal(await serviceStatus.count(),0);
  assert.equal(await details.getAttribute('open'),null);
  assert.equal(await field('시간').isVisible(),false);
  const date='2024-12-01';
  await field('날짜').fill(date);
  await save(date+' 악보집');
  await btn('페이지 관리').click();
  await btn('빈 페이지 추가').click();
  await status.getByText('초안 자동 저장됨',{exact:true}).waitFor();
  await save(date+' 악보집');
  await btn('PDF 내보내기').click();
  await status.getByText('PDF 내보내기 완료',{exact:true}).waitFor();
  await btn('악보집').click();
  await search.fill(date);
  await open(date+' 악보집').waitFor();
  await search.fill('');
  await open(date+' 악보집').click();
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

  await btn('악보집').click();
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
  await btn('악보집').click();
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
  await btn('악보집').click();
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
    {size:[920,980],zoom:1.5,width:[580,620],height:[620,650],scroll:true},
    {size:[920,819],zoom:1.25,width:[700,745],height:[620,650],scroll:true},
    {size:[1360,900],zoom:1,width:[1320,1370],height:[845,900],scroll:false},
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
    await font.focus();
    layouts.push(await win.evaluate(()=>{
      const workspace=document.querySelector('#service-view');
      const editor=document.querySelector('.score-editor');
      const viewport=document.querySelector('.score-editor__viewport');
      const outline=document.querySelector('.outline');
      const font=document.querySelector('[data-opt=font]');
      const options=document.querySelector('.score-editor__bar--options');
      return {
        innerWidth,innerHeight,
        detailsOpen:document.querySelector('#metadata details').open,
        canvasHeight:viewport.clientHeight,
        optionsFit:document.activeElement===font
          &&font.getBoundingClientRect().top>=options.getBoundingClientRect().top
          &&font.getBoundingClientRect().bottom<=viewport.getBoundingClientRect().top
          &&viewport.getBoundingClientRect().bottom-editor.getBoundingClientRect().bottom<1,
        scroll:workspace.scrollHeight>workspace.clientHeight,
        outlineScrolls:outline.scrollHeight>outline.clientHeight,
      };
    }));
    await win.keyboard.press('Tab');
    assert.equal(await viewport.evaluate(canvas=>document.activeElement===canvas),true);
    await win.locator('.score-editor__paper').click();
    await win.locator('.score-editor__input').press('Escape');
  }
  assert.ok(layouts.every((layout,i)=>layout.detailsOpen&&layout.canvasHeight>=180&&layout.optionsFit&&layout.outlineScrolls
    &&layout.scroll===windows[i].scroll),JSON.stringify(layouts));
  console.log('Windows 악보집 분류·초안 복구·라벨 검색·복제·PDF 파일명·작은 창 배율 검증 통과',folder);
} finally {await app.close();}
