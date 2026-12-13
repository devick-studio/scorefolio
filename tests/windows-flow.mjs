import {confirmSongSave,command,importSong,outline,inspector} from './windows-redesign-helpers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {_electron as electron} from 'playwright-core';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';

async function pageHashes(file){
  const standardFontDataUrl=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url)).split(path.sep).join('/');
  const pdf=await getDocument({data:new Uint8Array(await fs.readFile(file)),standardFontDataUrl}).promise;
  const hashes=[];
  try {
    for(let i=1;i<=pdf.numPages;i++){
      const page=await pdf.getPage(i), viewport=page.getViewport({scale:1});
      const surface=pdf.canvasFactory.create(Math.ceil(viewport.width),Math.ceil(viewport.height));
      try {
        await page.render({canvasContext:surface.context,viewport}).promise;
        const pixels=surface.context.getImageData(0,0,surface.canvas.width,surface.canvas.height);
        hashes.push(createHash('sha256').update(pixels.data).digest('hex'));
      } finally {pdf.canvasFactory.destroy(surface);}
    }
    return hashes;
  } finally {await pdf.loadingTask.destroy();}
}

const folder=await fs.mkdtemp(path.join(tmpdir(),'ScoreFolio-통합-'));
const data=path.join(folder,'data'), pdfPath=path.join(folder,'input.pdf'), output=path.join(folder,'output.pdf'), backup=path.join(folder,'backup.sqlite');
const input=await PDFDocument.create(), font=await input.embedFont(StandardFonts.Helvetica);
for(const text of ['Verse 1 C G/B Am F','Chorus Gsus4'])input.addPage([420,610]).drawText(text,{font,x:40,y:450});
await fs.writeFile(pdfPath,await input.save());
const env={...process.env,SCOREFOLIO_DATA_DIR:data,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const launch=(profile=data)=>electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env:{...env,SCOREFOLIO_DATA_DIR:profile},timeout:30000});
let catalogAtBackup,foldersAtBackup;
const app=await launch();
try {
  const win=await app.firstWindow();win.setDefaultTimeout(15000);
  win.on('dialog',d=>d.accept());
  win.on('pageerror',e=>console.error('화면 오류',e.message));
  win.on('console',m=>{if(m.type()==='error')console.error('콘솔',m.text());});
  await app.evaluate(({dialog},p)=>{
    dialog.showOpenDialog=async (_win,opts)=>({canceled:false,filePaths:[opts.properties.includes('openDirectory')?p.folder:opts.title?.includes('백업')?p.backup:p.pdfPath]});
    dialog.showSaveDialog=async (_win,opts)=>({canceled:false,filePath:opts.filters[0].extensions[0]==='pdf'?p.output:p.backup});
  },{folder,backup,pdfPath,output});
  const btn=s=>win.getByRole('button',{name:s,exact:true});
  for(const name of ['다음 달 자료','주일 자료']){
    await btn('새 폴더').click();
    const dialog=win.getByRole('dialog',{name:'새 폴더',exact:true});
    await dialog.getByLabel('폴더 이름',{exact:true}).fill(name);
    await btn('만들기').click();
    await dialog.waitFor({state:'hidden'});
  }
  await btn('새 악보집').click();await btn('악보집 정보').click();// 편집 메뉴의 붙여넣기가 클립보드 권한 검사를 통과하는지 확인한다.
  await app.evaluate(({clipboard})=>clipboard.writeText('주일 통합예배'));
  const nameField=win.getByLabel('악보집 이름',{exact:true});
  await nameField.fill('임시');await nameField.press('Control+A');
  await command(win,'편집',/^붙여넣기/);
  // 붙여넣기는 클립보드를 비동기로 읽은 뒤 입력하므로 반영될 때까지 기다린다.
  await win.waitForFunction(node=>node.value==='주일 통합예배',await nameField.elementHandle()).catch(()=>{});
  assert.equal(await nameField.inputValue(),'주일 통합예배');
  await command(win,'파일','PDF 내보내기');
  await win.getByRole('status').getByText('내보낼 페이지를 추가하세요.').waitFor();
  const warning=await win.locator('#status').evaluate(node=>getComputedStyle(node).color);
  await importSong(win);
  await outline(win,'페이지');
  await win.locator('#pages button').nth(1).waitFor();
  await win.locator('.score-editor__art image').waitFor();
  const select=btn('선택');
  await select.hover();
  await select.press('Tab');
  const appearance=await win.evaluate(()=>{
    const style=selector=>getComputedStyle(document.querySelector(selector));
    const rail=style('#workspace-outline'), save=style('#save'), focus=style('.score-editor :focus-visible');
    const paper=style('.score-editor__paper');
    const selection=['#entries .current','#pages .current','[data-tool][aria-pressed=true]']
      .map(style).map(({backgroundColor,color,borderLeftColor})=>({backgroundColor,color,borderLeftColor}));
    return {
      rail:rail.backgroundColor,
      railTitle:style('#workspace-outline').color,
      workbench:style('.score-editor__viewport').backgroundColor,
      save:save.backgroundColor,
      saveText:save.color,
      toolbar:style('.score-editor__bar').backgroundColor,
      selection,
      focus:{color:focus.outlineColor,width:parseFloat(focus.outlineWidth)},
      paper:paper.backgroundColor,
      paperShadow:paper.boxShadow,
    };
  });
  const channels=color=>color.match(/\d+/g).slice(0,3).map(Number);
  const inkBlue=color=>{const [r,g,b]=channels(color);return b>g&&g>r;};
  const lightNeutral=color=>{
    const rgb=channels(color);
    return Math.min(...rgb)>=225&&Math.max(...rgb)-Math.min(...rgb)<=8;
  };
  const brightness=color=>channels(color).reduce((sum,channel,index)=>{
    const value=channel/255;
    return sum+[.2126,.7152,.0722][index]*(value<=.04045?value/12.92:((value+.055)/1.055)**2.4);
  },.05);
  const contrast=(a,b)=>Math.max(brightness(a),brightness(b))/Math.min(brightness(a),brightness(b));
  assert.ok(lightNeutral(appearance.rail)&&lightNeutral(appearance.workbench),
    `탐색과 작업대의 바탕은 밝은 중립색이어야 합니다: ${appearance.rail}, ${appearance.workbench}`);
  assert.ok(appearance.save==='rgb(70, 91, 117)'&&appearance.saveText==='rgb(255, 255, 255)'&&contrast(appearance.saveText,appearance.save)>=4.5,
    `저장 버튼은 흰 글자가 읽히는 잉크 블루여야 합니다: ${appearance.save} / ${appearance.saveText}`);
  assert.ok(contrast(appearance.railTitle,appearance.rail)>=4.5);
  for(const {backgroundColor,color,borderLeftColor} of appearance.selection){
    assert.ok(inkBlue(backgroundColor)&&inkBlue(borderLeftColor)&&contrast(borderLeftColor,backgroundColor)>=3
      &&contrast(color,backgroundColor)>=4.5,`현재 선택의 배경과 글자, 선택선이 구분되어야 합니다: ${color} / ${backgroundColor} / ${borderLeftColor}`);
  }
  assert.ok(inkBlue(appearance.focus.color)&&appearance.focus.width>=2&&contrast(appearance.focus.color,appearance.toolbar)>=3);
  assert.deepEqual([appearance.paper,appearance.toolbar],['rgb(255, 255, 255)','rgb(255, 255, 255)']);
  assert.equal(appearance.paperShadow,'none');
  const [red,green,blueChannel]=channels(warning);
  assert.ok(red>green&&red>blueChannel,`오류는 경고색으로 표시되어야 합니다: ${warning}`);
  await btn('악보집').press('Tab');
  const railFocus=await btn('곡 라이브러리').evaluate(node=>{
    const style=getComputedStyle(node);
    return {visible:node.matches(':focus-visible'),color:style.outlineColor,width:parseFloat(style.outlineWidth)};
  });
  assert.ok(railFocus.visible&&railFocus.width>=2&&inkBlue(railFocus.color)&&contrast(railFocus.color,appearance.rail)>=3);
  await btn('펜').click();
  const paletteTrigger=win.locator('#editor-options').getByRole('group',{name:'빠른 색상',exact:true})
    .getByRole('button',{pressed:true});
  await paletteTrigger.click();
  const chooseColors=win.getByRole('dialog',{name:'빠른 색상 바꾸기',exact:true});
  const leaked=await chooseColors.evaluate(async picker=>{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=8;
    const image=await new Promise(resolve=>canvas.toBlob(resolve));
    const transfer=new DataTransfer();
    transfer.items.add(new File([image],'색상표에 붙여넣은 이미지.png',{type:'image/png'}));
    const types=['copy','paste','dragover','drop'];
    const seen=[];
    const record=event=>seen.push(event.type);
    for (const type of types) window.addEventListener(type,record);
    try {
      const target=picker.querySelector('button');
      for (const type of types) {
        const options={bubbles:true,cancelable:true};
        target.dispatchEvent(type.startsWith('drag') || type==='drop'
          ?new DragEvent(type,{...options,dataTransfer:transfer})
          :new ClipboardEvent(type,{...options,clipboardData:transfer}));
      }
    } finally {
      for (const type of types) window.removeEventListener(type,record);
    }
    return seen;
  });
  assert.deepEqual(leaked,[],'색상표의 복사·붙여넣기·파일 끌어놓기는 뒤의 악보에 전달하지 않습니다.');
  await win.keyboard.press('t');
  await win.keyboard.press('Escape');
  await chooseColors.waitFor({state:'hidden'});
  assert.equal(await paletteTrigger.evaluate(node=>document.activeElement===node),true);
  assert.equal(await btn('펜').getAttribute('aria-pressed'),'true');
  assert.equal(await win.locator('#editor svg image').count(),1);
  await btn('선택').click();
  await win.getByLabel('이 페이지 송폼').fill('A×2 → C');
  await btn('곡 전체에 적용').click();await btn('2페이지 · A×2 → C').click();
  await win.getByLabel('이 페이지 송폼').fill('C [목소리로]');
  await btn('악보집 서식 편집').click();
  const formStyle=win.getByRole('group',{name:'송폼 서식',exact:true});
  const keyStyle=win.getByRole('group',{name:'키 서식',exact:true});
  const swatches=group=>group.getByRole('group',{name:'빠른 색상',exact:true});
  assert.equal(await swatches(formStyle).count(),1,'송폼 색상을 한 번에 고를 수 있어야 합니다.');
  const formBlue=swatches(formStyle).getByRole('button',{name:'진한 파랑',exact:true});
  await formBlue.click();
  assert.equal(await formBlue.getAttribute('aria-pressed'),'true');
  const blueInk='#1e3a8a';
  const formatDialog=win.locator('.header-style-fields');
  const formSize=formStyle.getByLabel('크기 (pt)');
  await formBlue.click();
  await formSize.click();
  await chooseColors.waitFor({state:'hidden'});
  assert.equal(await formSize.evaluate(node=>document.activeElement===node),true);
  const formGray=swatches(formStyle).getByRole('button',{name:'진회색',exact:true});
  await formGray.click();
  await formGray.click();
  await chooseColors.getByRole('button',{name:'자두색',exact:true}).click();
  const formRed=swatches(formStyle).getByRole('button',{name:'진한 빨강',exact:true});
  await formRed.click();
  await formRed.click();
  await chooseColors.getByRole('button',{name:'베이지',exact:true}).click();
  await swatches(formStyle).getByRole('button',{name:'베이지',exact:true}).click();
  await chooseColors.getByRole('button',{name:'이 칸 초기화',exact:true}).click();
  assert.equal(await formRed.getAttribute('aria-pressed'),'true');
  await formRed.click();
  await win.keyboard.press('Escape');
  await chooseColors.waitFor({state:'hidden'});
  assert.equal(await formatDialog.isVisible(),true);
  assert.equal(await formRed.evaluate(node=>document.activeElement===node),true);
  await formBlue.click();
  assert.equal(await formBlue.getAttribute('aria-pressed'),'true');
  assert.equal(await swatches(formStyle).getByRole('button',{name:'자두색',exact:true}).isVisible(),true);
  assert.equal(await swatches(keyStyle).getByRole('button',{name:'자두색',exact:true}).count(),0);
  assert.equal(await swatches(keyStyle).getByRole('button',{name:'검정',exact:true}).getAttribute('aria-pressed'),'true');
  await formStyle.getByLabel('글꼴').selectOption('나눔명조');
  // 악보집 공통 서식은 모든 페이지에, 이 페이지만 다르게 켠 뒤의 서식은 이 페이지에만 적용된다.
  await formStyle.getByLabel('크기 (pt)').fill('28');
  await formStyle.getByLabel('크기 (pt)').press('Tab');
  await keyStyle.getByLabel('크기 (pt)').fill('16');
  await keyStyle.getByLabel('크기 (pt)').press('Tab');
  await win.locator('#editor svg text[font-family="나눔명조"][font-size="28"]').waitFor();
  await win.getByLabel('이 페이지만 다르게',{exact:true}).check();
  await formStyle.getByLabel('크기 (pt)').fill('30');
  await formStyle.getByLabel('크기 (pt)').press('Tab');
  await win.locator('#editor svg text[font-family="나눔명조"][font-size="30"]').waitFor();
  const formPlum=swatches(formStyle).getByRole('button',{name:'자두색',exact:true});
  await formPlum.click();
  if(process.env.SCOREFOLIO_QA_OUTPUT){
    await formPlum.click();
    await chooseColors.screenshot({path:path.join(process.env.SCOREFOLIO_QA_OUTPUT,'palette-color.png')});
    await win.keyboard.press('Escape');
  }
  assert.equal(await formPlum.getAttribute('aria-pressed'),'true');
  await win.locator('#editor svg text[fill="#703050"]').waitFor();
  await btn('편집 닫기').click();
  await win.evaluate(()=>{
    document.querySelector('#save').click();
  });
  await confirmSongSave(win);
  await win.waitForFunction(()=>document.getElementById('status').textContent.startsWith('악보집 저장됨'));
  await win.evaluate(()=>{
    document.querySelector('#entries button').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}));
  });
  await win.waitForFunction(()=>document.getElementById('status').textContent.startsWith('악보집 저장됨'));
  await win.getByLabel('곡명',{exact:true}).fill('사랑의 노래');
  await btn('악보집에 적용').click();
  await win.waitForFunction(()=>document.getElementById('status').textContent.includes('초안 자동 저장됨'));
  const styledDraft=await win.evaluate(()=>window.folio.loadDraft());
  assert.equal(styledDraft.entries[0].title,'사랑의 노래');
  assert.deepEqual(styledDraft.pages.map(page=>[page.headerStyles.form.size,page.headerStyles.key.size]),[[28,16],[30,16]]);
  assert.deepEqual(styledDraft.pages.map(page=>page.headerStyles.form.color),[blueInk,'#703050']);
  await btn('악보집 저장').click();
  await confirmSongSave(win);
  await win.waitForFunction(()=>document.getElementById('status').textContent.startsWith('악보집 저장됨'));
  await btn('악보집 목록으로').click();
  await btn('주일 통합예배 열기').click();
  // 저장 위치 대화상자에서 멈춰 두고 진행 중 상태와 모든 내보내기 진입점의 잠금을 확인한다.
  await app.evaluate(({dialog})=>{
    const choose=dialog.showSaveDialog;
    globalThis.exportGate=new Promise(resolve=>{globalThis.releaseExport=resolve;});
    dialog.showSaveDialog=async(owner,options)=>{
      if(options.filters[0].extensions[0]==='pdf'){await globalThis.exportGate;dialog.showSaveDialog=choose;}
      else if(globalThis.cancelBackup){globalThis.cancelBackup=false;return {canceled:true};}
      return choose(owner,options);
    };
  });
  await win.evaluate(()=>{
    const node=document.getElementById('status');
    window.statusLog=[];
    new MutationObserver(()=>window.statusLog.push(node.textContent)).observe(node,{childList:true,characterData:true,subtree:true});
  });
  const exportMenu=win.locator('#file-menu [data-command=export]');
  await command(win,'파일','PDF 내보내기');
  await win.waitForFunction(()=>document.getElementById('status').textContent==='PDF 만드는 중…');
  assert.equal(await exportMenu.isDisabled(),true,'내보내기 중 파일 메뉴의 PDF 내보내기는 비활성화됩니다.');
  await btn('PDF 미리보기').click();
  const preview=win.getByRole('dialog');
  assert.equal(await preview.getByRole('button',{name:'PDF 내보내기',exact:true}).isDisabled(),true,'미리보기의 PDF 내보내기도 잠급니다.');
  await win.keyboard.press('Escape');await preview.waitFor({state:'hidden'});
  // 다른 작업(취소한 백업)이 끝나도 진행 중인 내보내기의 문구와 잠금은 그대로다.
  await app.evaluate(()=>{globalThis.cancelBackup=true;});
  await command(win,'파일','백업 및 복원');
  await btn('전체 라이브러리 백업').click();
  await win.waitForFunction(()=>window.statusLog.includes('백업 중…')&&document.getElementById('status').textContent==='PDF 만드는 중…');
  assert.equal(await win.locator('#status').evaluate(node=>node.classList.contains('busy')),true);
  assert.equal(await exportMenu.isDisabled(),true);
  assert.equal(await btn('전체 라이브러리 백업').isDisabled(),false);
  await btn('닫기').click();
  await btn('곡 라이브러리').click();await btn('곡 선택 input').click();
  const versionPdf=win.locator('#library-view').getByRole('button',{name:'버전 PDF',exact:true});
  assert.ok(await versionPdf.count()>0);
  for(const control of await versionPdf.all())assert.equal(await control.isDisabled(),true,'라이브러리의 버전 PDF도 잠급니다.');
  await btn('버전 작업').click();
  assert.equal(await win.getByRole('menuitem',{name:'버전 PDF',exact:true}).isDisabled(),true);
  await win.keyboard.press('Escape');
  await btn('악보집').click();
  await app.evaluate(()=>globalThis.releaseExport());
  await win.waitForFunction(()=>document.getElementById('status').textContent.includes('PDF 내보내기 완료'));
  assert.ok((await win.evaluate(()=>window.statusLog)).some(text=>/^PDF 만드는 중… \d+ \/ 2페이지$/.test(text)),'다른 작업이 끝난 뒤에도 쪽 진행을 표시합니다.');
  assert.equal(await exportMenu.isDisabled(),false);
  assert.equal((await PDFDocument.load(await fs.readFile(output))).getPageCount(),2);
  await btn('곡 라이브러리').click();await btn('곡 선택 input').click();
  for(const control of await versionPdf.all())assert.equal(await control.isDisabled(),false);
  await btn('버전 작업').click();
  await win.getByRole('menuitem',{name:'버전 설정',exact:true}).click();
  await win.getByLabel('버전 이름').fill('첫 예배');await btn('변경 저장').click();
  await btn('버전 작업').click();await win.getByRole('menuitem',{name:'우선 버전 지정',exact:true}).click();
  await win.locator('#songs .library-arrangement-title').filter({hasText:'*'}).waitFor();
  await btn('악보 미리보기').click();await btn('다음 페이지').click();await btn('닫기').click();
  await btn('악보집').click();await btn('악보집 목록으로').click();await btn('주일 통합예배 더보기').click();await btn('악보집 복제').click();
  await win.getByLabel('악보집 이름',{exact:true}).fill('다음 예배');
  await btn('악보집 저장').click();
  await confirmSongSave(win);await win.waitForFunction(()=>document.getElementById('status').textContent.includes('악보집 저장됨'));
  await command(win,'도구','조옮김 계산기');await win.getByLabel('코드 진행').fill('C G/B Am F');
  assert.equal(await win.getByLabel('계산 결과').inputValue(),'D A/C♯ Bm G');
  await win.getByRole('dialog',{name:'조옮김 계산기',exact:true}).getByRole('button',{name:'닫기',exact:true}).click();
  await command(win,'파일','백업 및 복원');await btn('전체 라이브러리 백업').click();await win.waitForFunction(()=>document.getElementById('status').textContent.includes('백업 및 무결성'));
  catalogAtBackup=await win.evaluate(()=>window.folio.list());
  foldersAtBackup=await win.evaluate(()=>window.folio.listFolders());
  assert.deepEqual(foldersAtBackup.map(folder=>folder.name),['다음 달 자료','주일 자료']);
  assert.ok(catalogAtBackup.services.every(book=>book.folderId===foldersAtBackup[1].id));
  await btn('다른 폴더로 복원').click();await win.waitForFunction(()=>document.getElementById('status').textContent==='검증된 라이브러리로 전환했습니다. 이전 라이브러리 파일은 그대로 남아 있습니다.');
  await btn('악보집').click();
  assert.equal(await win.locator('.book-results .book-open').count(),2);
  await btn('표지 보기').click();
  await btn('다음 예배 더보기').click();await btn('악보집 삭제').click();
  await win.getByRole('dialog',{name:/다음 예배」 악보집을 삭제할까요\?$/}).getByRole('button',{name:'삭제',exact:true}).click();
  await btn('다음 예배 열기').waitFor({state:'hidden'});
  await win.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='주일 통합예배 열기');
  await btn('곡 라이브러리').click();assert.equal(await win.locator('#songs .library-song').count(),1);
  await btn('곡 선택 input').click();
  const thumbnail=win.locator('#songs .library-preview svg');
  await thumbnail.locator('image').waitFor();
  await win.screenshot({path:path.join(folder,'library.png')});
  await thumbnail.locator('..').focus();
  await win.keyboard.press('Tab');
  await win.keyboard.press('Shift+Tab');
  const thumbFocus=await thumbnail.locator('..').evaluate(node=>{
    const style=getComputedStyle(node);
    return {visible:node.matches(':focus-visible'),color:style.outlineColor,
      width:parseFloat(style.outlineWidth),shadow:style.boxShadow};
  });
  assert.ok(thumbFocus.visible&&thumbFocus.width>=2&&inkBlue(thumbFocus.color)&&thumbFocus.shadow==='none',
    `확대 썸네일의 키보드 초점이 보여야 합니다: ${JSON.stringify(thumbFocus)}`);
  await command(win,'파일',/^새 악보집/);
  await btn('악보집 정보').click();
  await win.getByLabel('악보집 이름',{exact:true}).fill('저장할 이름');
  const savePending=await win.evaluate(()=>{
    const save=document.querySelector('#save');
    save.click();
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}));
    const title=document.querySelector('#metadata input');
    title.value='저장 직후 계속 입력한 이름';
    title.dispatchEvent(new Event('input'));
    return save.disabled;
  });
  assert.ok(savePending,'같은 편집 내용을 저장하는 동안 저장 버튼을 잠급니다.');
  await win.waitForFunction(()=>document.getElementById('status').textContent.includes('초안 자동 저장됨'));
  assert.equal(await win.getByLabel('악보집 이름',{exact:true}).inputValue(),'저장 직후 계속 입력한 이름');
  const result=await win.evaluate(async()=>({catalog:await window.folio.list(),draft:await window.folio.loadDraft()}));
  assert.ok(result.catalog.services.some(s=>s.title==='저장할 이름'));
  assert.equal(result.draft?.title,'저장 직후 계속 입력한 이름');
  console.log('Windows 악보집·두 페이지 PDF·송폼·미리보기·라벨·우선표시·복제·코드·백업·복원·삭제 검증 통과',folder);
 } catch(error) {
  const win=await app.firstWindow();
  console.error((await win.locator('body').innerText()).slice(-2200));
  throw error;
} finally {await app.close();}

const reopened=await launch();
try {
  const win=await reopened.firstWindow();
  const btn=s=>win.getByRole('button',{name:s,exact:true});
  win.on('dialog',modal=>modal.accept());
  await win.getByRole('button',{name:'악보집 목록으로',exact:true}).click();
  await win.getByRole('dialog',{name:'악보집을 저장할까요?',exact:true}).getByRole('button',{name:'저장 안 함',exact:true}).click();
  await win.getByRole('button',{name:'주일 자료',exact:true}).click();
  await win.getByRole('button',{name:'주일 통합예배 열기',exact:true}).click();
  await reopened.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(920,640));
  await win.waitForFunction(()=>innerWidth<=920);
  await inspector(win);
  await win.getByRole('button',{name:'악보집 서식 편집',exact:true}).click();
  const form=win.getByRole('group',{name:'송폼 서식',exact:true});
  const key=win.getByRole('group',{name:'키 서식',exact:true});
  assert.equal(await form.getByRole('button',{name:'자두색',exact:true}).isVisible(),true);
  assert.equal(await form.getByRole('button',{name:'진한 빨강',exact:true}).isVisible(),true);
  assert.equal(await key.getByRole('button',{name:'자두색',exact:true}).count(),0);
  // 송폼 서식에는 눌린 글자 정렬 버튼도 있으므로 빠른 색상 묶음 안에서 고른다.
  await form.getByRole('group',{name:'빠른 색상',exact:true}).getByRole('button',{pressed:true}).click();
  const picker=win.getByRole('dialog',{name:'빠른 색상 바꾸기',exact:true});
  assert.ok(await picker.evaluate(node=>{
    const box=node.getBoundingClientRect();
    return box.left>=0 && box.right<=innerWidth && box.top>=0 && box.bottom<=innerHeight &&
      node.scrollWidth===node.clientWidth;
  }));
  if(process.env.SCOREFOLIO_QA_OUTPUT){
    await picker.screenshot({path:path.join(process.env.SCOREFOLIO_QA_OUTPUT,'palette-slots-small.png')});
  }
  await win.keyboard.press('Escape');
  await win.keyboard.press('Escape');
  await command(win,'파일',/^새 악보집/);
  await outline(win,'페이지');
  await win.locator('#pages').click({button:'right'});
  await win.getByRole('menuitem',{name:'새 페이지 추가',exact:true}).click();
  await inspector(win);
  await btn('악보집 서식 편집').click();
  assert.equal(await form.getByRole('button',{name:'자두색',exact:true}).isVisible(),true);
  assert.equal(await form.getByRole('button',{name:'진한 빨강',exact:true}).isVisible(),true);
  assert.equal(await key.getByRole('button',{name:'자두색',exact:true}).count(),0);
  console.log('Windows 앱 다시 실행 · 새 악보집과 페이지에서 송폼 빠른 색상 유지 · 표시 키와 분리 · 920×640 색상표 확인');
} finally {await reopened.close();}

// 원본과 이전 프로필이 없는 상태에서 백업 한 파일만으로 복원한다.
await fs.rename(pdfPath,pdfPath+'.moved');
const destination=await fs.mkdtemp(path.join(tmpdir(),'ScoreFolio-이전-'));
const portable=path.join(destination,'portable.sqlite'), reprint=path.join(destination,'restored.pdf');
await fs.copyFile(backup,portable);
const fresh=await launch(path.join(destination,'profile'));
try {
  const win=await fresh.firstWindow(),button=name=>win.getByRole('button',{name,exact:true});
  await fresh.evaluate(({dialog},paths)=>{
    dialog.showOpenDialog=async(_w,opts)=>({canceled:false,filePaths:[opts.properties.includes('openDirectory')?paths.destination:paths.portable]});
    dialog.showSaveDialog=async()=>({canceled:false,filePath:paths.reprint});
  },{destination,portable,reprint});
  await button('악보집').click();assert.equal(await win.locator('.book-results .book-open').count(),0);
  await command(win,'파일','백업 및 복원');await button('다른 폴더로 복원').click();
  await win.waitForFunction(()=>document.querySelector('#status').textContent==='검증된 라이브러리로 전환했습니다. 이전 라이브러리 파일은 그대로 남아 있습니다.');
  assert.deepEqual(await win.evaluate(()=>window.folio.list()),catalogAtBackup);
  assert.deepEqual(await win.evaluate(()=>window.folio.listFolders()),foldersAtBackup);
  const source=catalogAtBackup.songs[0].sources[0].assetId;
  const restoredHash=await win.evaluate(async id=>{
    const {bytes}=await window.folio.asset(id);
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
  },source);
  assert.equal(restoredHash,source);
  await button('악보집').click();
  await button('주일 통합예배 열기').click();
  await command(win,'파일','PDF 내보내기');await win.waitForFunction(()=>document.querySelector('#status').textContent.includes('PDF 내보내기 완료'));
  assert.deepEqual(await pageHashes(reprint),await pageHashes(output));
  console.log('독립 Windows 앱 프로필 복원 · 원본 SHA-256, 버전과 악보집, 빈 폴더와 배정, 출력 각 페이지 픽셀 일치');
} finally {await fresh.close();}

// 두 번째 실행은 기존 창을 복원·활성화하고 스스로 종료한다.
const single=await launch(path.join(folder,'single'));
const singleStart=Date.now();
try {
  await single.firstWindow();
  await single.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].minimize());
  assert.equal(await single.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMinimized()),true);
  const exe=await single.evaluate(()=>process.execPath);
  const secondStart=Date.now();
  const second=spawn(exe,executablePath?[]:['.'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env:{...env,SCOREFOLIO_DATA_DIR:path.join(folder,'single')},stdio:'ignore'});
  const exited=new Promise(resolve=>second.once('exit',resolve));
  let timer;
  const limit=new Promise(resolve=>{timer=setTimeout(()=>resolve('timeout'),15000);});
  const outcome=await Promise.race([exited,limit]);
  clearTimeout(timer);
  console.log('[timing] 두 번째 인스턴스 spawn→exit(ms)',Date.now()-secondStart);
  if(outcome==='timeout'){second.kill();throw new Error('두 번째 인스턴스가 15초 안에 끝나지 않았습니다.');}
  await single.evaluate(({BrowserWindow})=>new Promise((resolve,reject)=>{
    const w=BrowserWindow.getAllWindows()[0],end=Date.now()+10000;
    const check=()=>!w.isMinimized()&&w.isFocused()?resolve():Date.now()>end?reject(new Error('기존 창이 앞으로 오지 않았습니다.')):setTimeout(check,100);
    check();
  }));
  console.log('두 번째 실행 · 기존 창 복원과 활성화');
} finally {
  const closeStart=Date.now();
  console.log('[timing] single.close() 시작',closeStart-singleStart,'ms (launch 이후)');
  await single.close();
  console.log('[timing] single.close() 소요(ms)',Date.now()-closeStart);
}
