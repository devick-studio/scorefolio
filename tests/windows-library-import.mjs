import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';
import {PDFDocument} from 'pdf-lib';
import {createEntry,emptyPage,newService,sourcePages} from '../domain/document.mjs';

const dir=await mkdtemp(join(tmpdir(),'scorefolio-library-import-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:dir,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
let app;
try {
  const pdf=async(path,sizes)=>{
    const document=await PDFDocument.create();
    for(const size of sizes)document.addPage(size);
    const bytes=await document.save();
    await writeFile(path,bytes);
    return bytes;
  };
  const first=join(dir,'주일 찬양.pdf'),second=join(dir,'성가대.pdf'),newVersion=join(dir,'합창 스캔.pdf');
  const invalid=join(dir,'손상.pdf'),unpublished=join(dir,'미등록 곡.pdf');
  const firstBytes=await pdf(first,[[240,380],[350,420]]);
  await pdf(second,[[310,430]]);
  await pdf(newVersion,[[440,520]]);
  await pdf(unpublished,[[600,615]]);
  await writeFile(invalid,'손상된 악보');
  const otherDir=join(dir,'다른 키');
  await mkdir(otherDir);
  const sameTitle=join(otherDir,'주일 찬양.pdf');
  await pdf(sameTitle,[[390,430]]);
  app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env});
  const win=await app.firstWindow();win.setDefaultTimeout(5500);
  const button=name=>win.getByRole('button',{name,exact:true});
  const pick=paths=>app.evaluate(({dialog},filePaths)=>{
    dialog.showOpenDialog=async()=>({canceled:!filePaths.length,filePaths});
  },paths);
  const draft={...newService(),title:'작성 중인 악보집',pages:[emptyPage(),emptyPage()]};
  const secondPage=win.locator('#pages [data-page-id="'+draft.pages[1].id+'"]');
  await win.getByRole('status').filter({hasText:'준비됨'}).waitFor();
  const asset=await win.evaluate(bytes=>window.folio.putAsset(new Uint8Array(bytes),'application/pdf'),[...firstBytes]);
  const savedEntry=createEntry('지난 예배 곡',asset.id);
  const saved={...newService(),title:'지난 예배',entries:[savedEntry],pages:sourcePages(savedEntry,[{width:240,height:380}])};
  await win.evaluate(async({saved,draft})=>{await window.folio.saveService(saved);await window.folio.saveDraft(draft);},{saved,draft});
  await win.reload();
  await win.getByRole('status').filter({hasText:'초안을 복구했습니다'}).waitFor();
  await secondPage.click();
  await button('곡 라이브러리').click();
  await button('즐겨찾기').click();
  await pick([first,second]);
  await button('파일 가져오기').click();
  // 파일이 여럿이면 묶는 방법을 묻고, 기본값은 파일마다 새 곡이다.
  assert.equal(await win.getByLabel(/파일마다 새 곡으로/).isChecked(),true);
  // 합치기에서 이름을 비운 뒤 파일마다로 돌아가도 숨은 이름 칸이 가져오기를 막지 않는다.
  await win.getByLabel(/한 곡으로 합치기/).check();
  await win.getByLabel('곡 이름',{exact:true}).fill('');
  await win.getByLabel(/파일마다 새 곡으로/).check();
  await button('가져오기').click();
  await button('곡 선택 성가대').waitFor();
  assert.equal(await win.locator('#library-view').isVisible(),true);
  assert.equal(await button('모든 곡').getAttribute('aria-pressed'),'true');
  assert.equal(await button('곡 선택 성가대').getAttribute('aria-current'),'true');
  const state=()=>win.evaluate(async id=>({list:await window.folio.list(),draft:await window.folio.loadDraft(),book:await window.folio.service(id)}),saved.id);
  let current=await state();
  assert.deepEqual(current.draft,draft);
  assert.deepEqual(current.book,saved);
  assert.equal(current.list.services.length,1);
  const firstSong=current.list.songs.find(song=>song.title==='주일 찬양');
  assert.equal(firstSong.sources[0].assetId,asset.id);
  assert.deepEqual(firstSong.arrangements[0].versions[0].pages.map(page=>page.items[0].nativeWidth),[240,350]);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(920,640));
  await win.waitForFunction(()=>innerWidth<=920);
  await button('곡 선택 주일 찬양').click();
  const compactPreview=await win.locator('.library-preview image').getAttribute('href');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(2480,1320));
  await win.waitForFunction(()=>innerWidth===2480);
  await win.waitForFunction(href=>{
    const current=document.querySelector('.library-preview image')?.getAttribute('href');
    return current&&current!==href;
  },compactPreview);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1280,840));
  await win.waitForFunction(()=>innerWidth===1280);

  await pick([sameTitle]);
  await button('파일 가져오기').click();
  await button('버전 선택 버전 2').waitFor();
  await button('곡 선택 주일 찬양').click({button:'right'});
  await pick([newVersion]);
  await win.getByRole('menuitem',{name:'버전 가져오기',exact:true}).click();
  await button('버전 선택 버전 3').waitFor();
  assert.equal(await button('버전 선택 버전 3').getAttribute('aria-current'),'true');
  current=await state();
  const imported=current.list.songs.filter(song=>song.title==='주일 찬양');
  assert.equal(imported.length,1);
  assert.equal(imported[0].sources.length,3);
  assert.equal(current.list.songs.some(song=>song.title==='합창 스캔'),false);

  const firstVersion=button('버전 선택 버전 1');
  await firstVersion.click({button:'right'});
  await win.getByRole('menuitem',{name:'버전 휴지통으로',exact:true}).click();
  await firstVersion.waitFor({state:'hidden'});
  assert.equal(await button('버전 선택 버전 3').getAttribute('aria-current'),'true');
  await button('휴지통').click();
  await win.locator('.library-trash-item').filter({hasText:'버전 1'}).getByRole('button',{name:'복구',exact:true}).click();
  await win.getByRole('status').getByText('휴지통에서 복구했습니다.',{exact:true}).waitFor();
  await button('모든 곡').click();
  await button('곡 선택 주일 찬양').click();
  await firstVersion.waitFor();
  assert.deepEqual(await state(),current);

  await pick([unpublished,invalid]);
  await button('파일 가져오기').click();
  await win.getByRole('status').getByText('PDF, PNG 또는 JPEG 파일을 선택하세요.',{exact:true}).waitFor();
  assert.deepEqual(await state(),current);
  await pick([]);
  await button('파일 가져오기').click();
  assert.deepEqual(await state(),current);

  const busy='가져오기 또는 복원이 진행 중입니다. 완료 후 다시 시도해 주세요.';
  await app.evaluate(({ipcMain})=>{
    const write=ipcMain._invokeHandlers.get('folio:importLibrary');
    const importGate=new Promise(resolve=>{globalThis.finishImport=resolve;});
    const restoreGate=new Promise(resolve=>{globalThis.finishRestore=resolve;});
    let importStarted,restoreStarted;
    globalThis.importStarted=new Promise(resolve=>{importStarted=resolve;});
    globalThis.restoreStarted=new Promise(resolve=>{restoreStarted=resolve;});
    globalThis.libraryOperations={imports:0,restores:0};
    ipcMain.removeHandler('folio:importLibrary');
    ipcMain.handle('folio:importLibrary',async(event,...args)=>{
      globalThis.libraryOperations.imports++;
      importStarted();
      await importGate;
      return write(event,...args);
    });
    ipcMain.removeHandler('folio:restore');
    ipcMain.handle('folio:restore',async()=>{
      globalThis.libraryOperations.restores++;
      restoreStarted();
      await restoreGate;
      return false;
    });
  });
  const openBackup=async()=>{
    await button('파일').click();
    await win.getByRole('menuitem',{name:'백업 및 복원',exact:true}).click();
    return win.getByRole('dialog',{name:'백업 및 복원',exact:true});
  };
  const counts=()=>app.evaluate(()=>globalThis.libraryOperations);
  // app.evaluate에는 시간 제한이 없으므로 작업 시작을 기다릴 때 제한을 둔다.
  const started=name=>Promise.race([app.evaluate((_electron,name)=>globalThis[name],name),
    new Promise((_,reject)=>setTimeout(()=>reject(new Error(name+' 대기 시간 초과')),5500).unref())]);
  await pick([unpublished]);
  await button('파일 가져오기').click();
  await started('importStarted');
  let backup=await openBackup();
  await backup.getByRole('button',{name:'다른 폴더로 복원',exact:true}).click();
  await backup.getByRole('alert').getByText(busy,{exact:true}).waitFor();
  assert.deepEqual(await counts(),{imports:1,restores:0});
  await backup.getByRole('button',{name:'닫기',exact:true}).click();
  await app.evaluate(()=>globalThis.finishImport());
  await button('곡 선택 미등록 곡').waitFor();
  assert.deepEqual((await state()).draft,draft);

  backup=await openBackup();
  await backup.getByRole('button',{name:'다른 폴더로 복원',exact:true}).click();
  // 복원은 열린 악보집을 바꾸므로 저장하지 않은 초안을 먼저 저장한다.
  await win.getByRole('dialog',{name:'악보집을 저장할까요?',exact:true}).getByRole('button',{name:'저장',exact:true}).click();
  await started('restoreStarted');
  // 저장한 악보집을 닫으면 악보집 목록으로 돌아가므로 라이브러리에서 다시 가져오기를 시도한다.
  await button('곡 라이브러리').click();
  await button('파일 가져오기').click();
  await win.getByRole('status').getByText(busy,{exact:true}).waitFor();
  assert.deepEqual(await counts(),{imports:1,restores:1});
  await app.evaluate(()=>globalThis.finishRestore());
  await button('악보집').click();
  await button('작성 중인 악보집 열기').waitFor();
  const restoreState=await state();
  assert.equal(restoreState.draft,null);
  assert.ok(restoreState.list.services.some(book=>book.id===draft.id&&book.title===draft.title),'복원 전에 초안을 저장했습니다.');
  console.log('Windows 곡 라이브러리 직접 가져오기 검증 · 파일명, 다중 PDF 쪽 순서, 기존 곡 새 버전, 오류·취소, 열린 악보집 유지, 복원 경합 방지');
} finally {
  await app?.close();
  await rm(dir,{recursive:true,force:true,maxRetries:4});
}
