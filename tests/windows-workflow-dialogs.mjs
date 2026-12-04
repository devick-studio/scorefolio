import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';

const folder=await mkdtemp(join(tmpdir(),'scorefolio-workflow-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:folder,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
let app;
try {
  app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env});
  const win=await app.firstWindow();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(920,640));
  const dialog=win.locator('#modal');
  const button=name=>dialog.getByRole('button',{name,exact:true});
  await win.evaluate(async()=>{
    const {openSongPicker}=await import('./song-picker.mjs');
    const {openBookPreview}=await import('./book-preview.mjs');
    const trigger=document.createElement('button');
    trigger.textContent='검증 대화상자 열기';
    document.body.append(trigger);
    const page=form=>({items:[],form,key:''});
    const arrangement=(id,label,key,forms,preferred=false)=>({id,label,preferred,assetId:'source',
      versions:[{id:id+'-v',entry:{key},pages:forms.map(page)}]});
    const songs=[
      {id:'a',title:'하늘 노래',tags:[],sources:[{assetId:'source',originalKey:'C'}],
        arrangements:[arrangement('choir','합창','G',['첫 장 합창','둘째 장 합창']),arrangement('base','기본','C',['기본 송폼'],true)]},
      {id:'b',title:'숨긴 노래',deleted:true,tags:[],sources:[{assetId:'source'}],
        arrangements:[arrangement('hidden','숨은 편곡','A',['숨은 송폼'])]}
    ];
    trigger.onclick=()=>openSongPicker({songs,getAsset:()=>{},
      onAdd:(song,group,version)=>{trigger.dataset.result=[song.id,group.id,version.id].join('/');},
      onImport:()=>{trigger.dataset.imported='yes';},
      onBlank:()=>{trigger.dataset.blank='yes';}});
    let exportAttempts=0;
    window.previewWorkflow=()=>openBookPreview({pages:['처음','가운데','마지막'].map(page),index:1,marginMm:10,getAsset:()=>{},
      onExport:()=>{
        if(++exportAttempts===1)throw new Error('저장 실패 검증');
        trigger.dataset.exported='yes';
      }});
  });
  const trigger=win.getByRole('button',{name:'검증 대화상자 열기',exact:true});
  await trigger.click();
  const search=dialog.getByRole('searchbox');
  await search.waitFor();
  assert.equal(await button('버전 선택 기본').getAttribute('aria-current'),'true','우선 버전을 먼저 선택해야 합니다.');
  await search.fill('숨긴');
  await dialog.getByText('검색 결과가 없습니다.',{exact:true}).waitFor();
  assert.equal(await button('악보집에 추가').isDisabled(),true);
  await search.fill('G');
  assert.equal(await button('버전 선택 합창').getAttribute('aria-current'),'true','검색에 맞는 편곡을 선택해야 합니다.');
  await button('다음 페이지').click();
  await dialog.locator('svg text').filter({hasText:'둘째 장 합창'}).waitFor();
  await button('파일 가져오기').click();
  assert.equal(await trigger.getAttribute('data-imported'),'yes');
  assert.equal(await search.inputValue(),'G','파일 선택을 취소하면 검색어를 유지해야 합니다.');
  await button('악보집에 추가').click();
  await dialog.getByText('1곡 추가됨 · 마지막: 하늘 노래',{exact:true}).waitFor();
  assert.equal(await trigger.getAttribute('data-result'),'a/choir/choir-v');
  await button('완료').click();
  await dialog.waitFor({state:'hidden'});

  await trigger.focus();
  await win.evaluate(()=>window.previewWorkflow());
  await dialog.getByText('2 / 3',{exact:true}).waitFor();
  const sheetWidth=()=>dialog.locator('.book-preview-stage > svg').evaluate(node=>node.getBoundingClientRect().width);
  const pageFit=await sheetWidth();
  assert.ok(pageFit>200,'작은 창에서도 페이지 전체가 읽을 수 있는 크기여야 합니다.');
  await button('3페이지').click();
  await dialog.getByText('3 / 3',{exact:true}).waitFor();
  await button('너비 맞춤').click();
  assert.equal(await button('너비 맞춤').getAttribute('aria-pressed'),'true');
  assert.ok(await sheetWidth()>pageFit,'너비 맞춤은 미리보기 너비를 넓혀야 합니다.');
  await win.keyboard.press('ArrowLeft');
  await dialog.getByText('2 / 3',{exact:true}).waitFor();
  await button('PDF 내보내기').click();
  await dialog.getByText('저장 실패 검증',{exact:true}).waitFor();
  await dialog.getByText('2 / 3',{exact:true}).waitFor();
  await button('PDF 내보내기').click();
  assert.equal(await trigger.getAttribute('data-exported'),'yes');
  await win.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await trigger.evaluate(node=>document.activeElement===node),true);
  console.log('곡 선택과 PDF 미리보기를 확인했습니다.');
} finally {
  await app?.close();
  await rm(folder,{recursive:true,force:true});
}
