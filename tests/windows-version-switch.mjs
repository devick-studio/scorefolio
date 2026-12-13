import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PDFDocument} from 'pdf-lib';
import {_electron as electron} from 'playwright-core';
import {attachVersion,createCover,createEntry,newService,sourcePages} from '../domain/document.mjs';
import {Store} from '../domain/store.mjs';

async function fixture(folder){
  const store=new Store(join(folder,'library.sqlite'));
  const scoreSize={width:480,height:620};
  async function arrangement(title,label,key,pageCount,offset){
    const pdf=await PDFDocument.create();
    for(let i=0;i<pageCount;i++){
      const page=pdf.addPage([scoreSize.width,scoreSize.height]);
      page.drawText(title,{x:30,y:560-offset-i*18});
    }
    const asset=store.putAsset(await pdf.save(),'application/pdf');
    const entry={...createEntry(title,asset.id),label,key,bpm:96+offset,
      referenceUrl:`https://example.org/score/${offset}`,memo:label+' 연습용 메모'};
    const doc=newService();
    doc.entries=[entry];doc.pages=sourcePages(entry,Array(pageCount).fill(scoreSize));
    const first=doc.pages[0];
    first.form=label==='합창 버전'?'A → B':'A';
    first.items.push({id:crypto.randomUUID(),kind:'highlight',points:[[0.15,0.23],[0.48,0.23]],
      parentId:first.items[0].id,color:'#fff000',size:14,opacity:.4});
    return store.saveArrangement(doc,entry.id).entries[0];
  }

  try {
    const basic=await arrangement('Evening Song','기본 버전','C',1,0);
    const choir=await arrangement('Evening Song','합창 버전','G',2,20);
    const only=await arrangement('Solo Song','독창 버전','D',1,40);
    const {songs}=store.list();
    const version=id=>songs.flatMap(song=>song.arrangements).flatMap(group=>group.versions).find(item=>item.id===id);
    const original=version(basic.versionId),replacement=version(choir.versionId);
    assert.equal(original.entry.songId,replacement.entry.songId);
    assert.notEqual(original.entry.assetId,replacement.entry.assetId);

    const doc={...newService(),title:'버전 교체 검증'};
    doc.pages=[createCover(doc)];
    const first=attachVersion(doc,original);
    first.title='수록 곡명 별칭';
    doc.pages[1].form='이 악보집에서 편집한 송폼';
    attachVersion(doc,original);
    attachVersion(doc,version(only.versionId));
    const other={...newService(),title:'다른 악보집'};
    attachVersion(other,original);
    return {before:store.saveService(doc),other:store.saveService(other),songs,replacement};
  } finally {store.close();}
}

const folder=await mkdtemp(join(tmpdir(),'scorefolio-version-switch-'));
const env={...process.env,SCOREFOLIO_DATA_DIR:folder,SCOREFOLIO_TEST_ALLOW_QUIT:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath=process.env.SCOREFOLIO_TEST_EXE;
const launch=()=>electron.launch({...(executablePath?{executablePath,args:[]}:{args:['.']}),env,timeout:30000});
let app,win;
try {
  const {before,other,songs,replacement}=await fixture(folder);
  const errors=[];
  const btn=name=>win.getByRole('button',{name,exact:true});
  const status=()=>win.locator('#status');
  const draft=()=>win.evaluate(()=>window.folio.loadDraft());
  const saved=id=>win.evaluate(docId=>window.folio.service(docId),id);
  const menu=()=>win.getByRole('menu',{name:'곡 작업',exact:true});
  const menuItem=name=>menu().getByRole('menuitem',{name,exact:true});
  const more=()=>btn('수록 곡명 별칭 더보기');
  const versionLabel=(title,label)=>btn(title).getByText(label,{exact:true});
  const firstTitle='1. 수록 곡명 별칭',secondTitle='2. Evening Song',thirdTitle='3. Solo Song';
  async function start(){
    app=await launch();
    win=await app.firstWindow();win.setDefaultTimeout(8000);
    win.on('pageerror',error=>errors.push(error.message));
    await btn(before.title+' 열기').click();
    await btn(firstTitle).waitFor();
  }

  await start();
  assert.equal(await btn('버전 선택').count(),0,'곡 순서에는 별도의 버전 선택 버튼을 표시하지 않습니다.');
  await versionLabel(firstTitle,'기본 버전').waitFor();
  await versionLabel(thirdTitle,'독창 버전').waitFor();
  assert.equal(await btn(firstTitle).getAttribute('aria-description'),'키 C, 버전 기본 버전');

  await btn(thirdTitle).press('Shift+F10');
  await menu().waitFor();
  assert.equal(await menuItem('버전 선택').count(),0);
  await win.keyboard.press('End');
  await win.keyboard.press('ArrowUp');
  assert.equal(await menuItem('현재 버전 업데이트').evaluate(node=>node===document.activeElement),true);
  await win.keyboard.press('ArrowUp');
  assert.equal(await menuItem('기존 곡에 새 버전 추가').evaluate(node=>node===document.activeElement),true);
  await win.keyboard.press('ArrowUp');
  assert.equal(await menuItem('곡 설정').evaluate(node=>node===document.activeElement),true);
  await win.keyboard.press('Escape');
  assert.equal(await btn(thirdTitle).evaluate(node=>node===document.activeElement),true);

  await btn(firstTitle).press('F2');
  const rename=win.getByRole('textbox',{name:'곡명',exact:true});
  assert.equal(await rename.inputValue(),'수록 곡명 별칭');
  await rename.press('Escape');
  await versionLabel(firstTitle,'기본 버전').waitFor();

  await btn(firstTitle).click();
  const score=win.locator(`.score-editor__art [data-id="${before.pages[1].items[0].id}"]`);
  await score.click();
  const paste=btn('붙여넣기');
  assert.equal(await paste.isEnabled(),false);
  const copied=await score.evaluate(node=>{
    const clipboardData=new DataTransfer();
    node.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData}));
    return clipboardData.getData('text/plain');
  });
  assert.ok(copied);
  assert.equal(await paste.isEnabled(),true);

  const chooser=()=>win.getByRole('dialog',{name:'버전 선택',exact:true});
  const select=()=>chooser().getByRole('combobox',{name:'사용할 버전',exact:true});
  const apply=()=>chooser().getByRole('button',{name:'이 버전 적용',exact:true});
  async function cancel(){
    await chooser().getByRole('button',{name:'취소',exact:true}).click();
    await chooser().waitFor({state:'hidden'});
  }
  await more().click();
  await menuItem('버전 선택').click();
  await chooser().waitFor();
  const option=select().getByRole('option',{name:/합창 버전/});
  const optionText=await option.textContent();
  for(const part of [/합창 버전/,/G/,/2\s*페이지/,/A\s*→\s*B/])assert.match(optionText,part);
  await select().selectOption(replacement.id);
  assert.equal(await draft(),null);
  await cancel();
  await versionLabel(firstTitle,'기본 버전').waitFor();
  assert.equal(await draft(),null);
  assert.deepEqual(await saved(before.id),before);

  await versionLabel(firstTitle,'기본 버전').click({button:'right'});
  await menuItem('버전 선택').click();
  await select().selectOption(replacement.id);
  await apply().click();
  // 이 악보집에서 송폼을 고친 곡이므로 바꾸기 전에 확인을 받는다.
  await win.getByRole('dialog',{name:'「수록 곡명 별칭」 버전을 바꿀까요?',exact:true}).getByRole('button',{name:'버전 바꾸기',exact:true}).click();
  await chooser().waitFor({state:'hidden'});
  await status().getByText('초안 자동 저장됨',{exact:true}).waitFor();
  const changed=await draft();
  const [entry,second,third]=changed.entries;
  assert.deepEqual({id:entry.id,songId:entry.songId,title:entry.title},
    {id:before.entries[0].id,songId:before.entries[0].songId,title:'수록 곡명 별칭'});
  for(const key of ['assetId','arrangementId','versionId','label','key','bpm','referenceUrl','memo']){
    assert.equal(entry[key],replacement.entry[key],key);
  }
  assert.deepEqual([second,third],before.entries.slice(1));
  assert.deepEqual([changed.pages[0],...changed.pages.slice(3)],[before.pages[0],...before.pages.slice(2)]);
  for(const [index,page] of changed.pages.slice(1,3).entries()){
    const original=replacement.pages[index];
    assert.ok(!before.pages.some(old=>old.id===page.id));
    assert.notEqual(page.id,original.id);
    assert.equal(page.form,original.form);
    const [image,highlight]=page.items;
    assert.equal(image.entryId,entry.id);
    assert.equal(image.assetId,entry.assetId);
    assert.equal(image.sourcePage,index);
    assert.notEqual(image.id,original.items[0].id);
    if(index===0){
      assert.equal(highlight.kind,'highlight');
      assert.notEqual(highlight.id,original.items[1].id);
      assert.equal(highlight.parentId,image.id);
      assert.deepEqual(highlight.points,original.items[1].points);
    }
  }
  assert.equal(await paste.isEnabled(),false);
  await versionLabel(firstTitle,'합창 버전').waitFor();
  await versionLabel(secondTitle,'기본 버전').waitFor();
  assert.match(await btn(firstTitle).getAttribute('aria-description'),/키 G/);
  assert.deepEqual(await saved(before.id),before);

  await win.reload();
  await status().getByText('편집 중이던 초안을 복구했습니다.',{exact:true}).waitFor();
  await versionLabel(firstTitle,'합창 버전').waitFor();
  await btn('악보집 저장').click();
  await status().getByText('악보집 저장됨 · '+before.title,{exact:true}).waitFor();
  assert.equal(await draft(),null);
  assert.deepEqual(await saved(before.id),changed);

  await app.close();app=null;
  await start();
  await versionLabel(firstTitle,'합창 버전').waitFor();
  await versionLabel(secondTitle,'기본 버전').waitFor();
  assert.deepEqual(await saved(before.id),changed);
  assert.deepEqual(await saved(other.id),other);
  assert.deepEqual(await win.evaluate(async()=>(await window.folio.list()).songs),songs);

  const original=before.entries[0];
  await more().click();
  await menuItem('버전 선택').click();
  await select().selectOption(original.versionId);
  const latest=await win.evaluate(async({removed,kept,songId})=>{
    await window.folio.updateArrangement(removed,{deleted:true});
    await window.folio.updateArrangement(kept,{label:''});
    const {songs}=await window.folio.list();
    return songs.find(song=>song.id===songId).arrangements.find(group=>group.id===kept).headVersionId;
  },{removed:original.arrangementId,kept:replacement.entry.arrangementId,songId:original.songId});
  await apply().click();
  await chooser().getByRole('alert').filter({hasText:'버전 선택을 다시 열어 주세요.'}).waitFor();
  assert.equal(await draft(),null);
  assert.deepEqual(await saved(before.id),changed);
  await cancel();
  await versionLabel(firstTitle,'합창 버전').waitFor();

  await more().click();
  await menuItem('버전 선택').click();
  const options=await select().locator('option').evaluateAll(nodes=>nodes.map(({value,disabled,text})=>({value,disabled,text})));
  assert.deepEqual(options.map(({value,disabled})=>[value,disabled]),[['',true],[latest,false]]);
  assert.notEqual(latest,replacement.id);
  assert.match(options[1].text,/^버전 \d+ · G · 2페이지/);
  await cancel();

  await versionLabel(thirdTitle,'독창 버전').dragTo(btn(firstTitle),{targetPosition:{x:8,y:3}});
  await versionLabel('1. Solo Song','독창 버전').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Windows 곡 버전 선택 검증 통과 · 곡 메뉴, 행 이름과 드래그, 수록행 교체, 마킹, 클립보드, 초안 복구, 휴지통과 최신 버전 반영');
} catch(error) {
  if(win&&!win.isClosed())console.error(await win.locator('#status').textContent());
  throw error;
} finally {
  await app?.close();
  await rm(folder,{recursive:true,force:true});
}
