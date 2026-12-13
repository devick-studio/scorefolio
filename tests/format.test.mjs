import { exportPdf } from '../app/pdf.mjs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCanvas } from '@napi-rs/canvas';
import { Store, validateFile } from '../domain/store.mjs';
import { pageLabels } from '../domain/geometry.mjs';
import { checkDocument, extractPages } from '../domain/store-document.mjs';
import { captureSource, examples, applyFormat, convertFormat } from '../domain/format.mjs';
import { attachVersion,createEntry,newService,sourcePages,createCover,refreshFormatValues,fitDefaultScoreBelowHeader,
  entryMatchesVersion,headerState,restoreHeaderState } from '../domain/document.mjs';

const measure=(text,size)=>text.length*size;
function setup(){
  const doc=newService(),entry=createEntry('새 아침','asset');
  entry.bpm=123;
  const [page,other]=sourcePages(entry,Array(2).fill({width:500,height:800}));
  page.key='D';page.form='A → B';
  other.headerCustom=true;
  doc.entries=[entry];
  doc.pages=[createCover(doc),page,other];
  return {doc,page,other,entry};
}

test('전환과 되돌리기는 기존 페이지와 개별 예외, 출력과 악보 배치를 유지한다',()=>{
  const {doc,page,other}=setup(),old=structuredClone(doc),before=headerState(doc);
  convertFormat(doc,page,measure);
  assert.equal(doc.pages[0].format,undefined);
  assert.equal(other.headerCustom,true);
  assert.ok(other.format.every(box=>box.hidden));
  assert.deepEqual(pageLabels(page,measure),pageLabels(old.pages[1],measure));
  checkDocument(doc);
  restoreHeaderState(doc,before);
  assert.deepEqual(doc,old);
});

test('공통 서식과 자동 항목은 개별 페이지와 곡 버전에 들어가지 않는다',()=>{
  const {doc,page,entry,other}=setup(),version={pages:structuredClone(extractPages(doc,entry.id))};
  convertFormat(doc,page,measure);
  const format=['title','bpm','book','date','number','text'].map((field,i)=>({
    ...examples[0].boxes[0],field,id:String(i),...(field==='text'?{text:'공통 문구'}:{})}));
  applyFormat(doc,page,format);
  fitDefaultScoreBelowHeader(page,{top:150,bottom:700});
  refreshFormatValues(doc);
  checkDocument(doc);
  assert.deepEqual(pageLabels(page,measure).map(b=>b.text),[entry.title,'123',doc.title,doc.date,'2','공통 문구']);
  assert.equal(other.format.length,2);
  assert.ok(entryMatchesVersion(doc,entry.id,version));
  page.items[0].x+=10;
  assert.equal(extractPages(doc,entry.id)[0].items[0].x,page.items[0].x);
  assert.ok(!entryMatchesVersion(doc,entry.id,version));
  doc.pages.reverse();
  doc.pages.unshift(doc.pages.pop());
  page.items.push({...page.items[0],id:'second',entryId:'two'});
  refreshFormatValues(doc);
  assert.deepEqual(pageLabels(page,measure).map(b=>b.text),[doc.title,doc.date,'3','공통 문구']);
  page.format[0].field='bad';
  assert.throws(()=>checkDocument(doc),/서식/);
});

test('한 쪽과 두 쪽 PDF에서 자동 번호와 문구는 악보집에만 출력한다',async()=>{
  const {doc,entry,page,other}=setup();
  for(const p of [page,other]){p.items=[];p.entryId=entry.id;}
  delete other.headerCustom;
  applyFormat(doc,page,[...examples[1].boxes,{...examples[0].boxes[1],id:'t',field:'text',text:'공용 문구',y:135,bold:true}]);
  refreshFormatValues(doc);
  for(const [pages,layout,book] of [[doc.pages,'single',true],[doc.pages,'spread',true],[extractPages(doc,entry.id),'single',false]]){
    const {bytes}=await exportPdf(pages,()=>{},0,{layout});
    const loading=getDocument({data:bytes});
    try{
      const pdf=await loading.promise;
      const output=[];
      for(let i=1;i<=pdf.numPages;i++)output.push(...(await (await pdf.getPage(i)).getTextContent()).items.map(x=>x.str));
      assert.equal(output.join('').includes('공용 문구'),book);
      assert.equal(output.includes('2') && output.includes('3'),book);
    }finally{await loading.destroy();}
  }
});

test('기존 악보집 블록과 다른 원본 버전의 고유 서식과 좌표는 전환 뒤에도 버전에 남는다',()=>{
  const {doc,page,entry}=setup();
  page.headerLayout={x:10,y:15,w:390};
  const source=structuredClone(page);
  page.headerLayout={x:50,y:80,w:260};
  fitDefaultScoreBelowHeader(page,157);
  convertFormat(doc,page,measure);
  captureSource(page,source);
  applyFormat(doc,page,examples[2].boxes);
  fitDefaultScoreBelowHeader(page,190);
  assert.deepEqual(extractPages(doc,entry.id)[0],source);
  page.items[0].x+=11;
  assert.equal(extractPages(doc,entry.id)[0].items[0].x,page.items[0].x);
});

test('전환 뒤 추가한 페이지도 이전 블록으로 되돌릴 수 있다',()=>{
  const {doc,page,entry}=setup(),before=headerState(doc);
  convertFormat(doc,page,measure);
  doc.pages.push(...sourcePages(entry,[{width:50,height:100}]));
  refreshFormatValues(doc);
  restoreHeaderState(doc,before);
  assert.equal(doc.pages.at(-1).format,undefined);
  checkDocument(doc);
});

test('서식 변경만 되돌리면 악보 위치와 기본 영역도 전환 직후와 같다',()=>{
  const {doc,page}=setup();
  convertFormat(doc,page,measure);
  const before=structuredClone(page),state=headerState(doc);
  applyFormat(doc,page,examples[1].boxes);
  fitDefaultScoreBelowHeader(page,{top:150,bottom:760});
  restoreHeaderState(doc,state);
  assert.deepEqual(page,before);
});

test('라이브러리에서 다시 가져온 곡은 책 서식만 바꿔 업데이트해도 이력을 만들지 않는다',t=>{
  const dir=mkdtempSync(join(tmpdir(),'scorefolio-format-update-'));
  const store=new Store(join(dir,'db.sqlite'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const asset=store.putAsset(createCanvas(50,80).toBuffer('image/png'),'image/png');
  const entry=createEntry('곡',asset.id),doc=newService();
  doc.entries.push(entry);
  doc.pages=sourcePages(entry,[{width:50,height:80}]);
  const {versionId}=store.saveService(doc).entries[0];
  const book=newService(),copy=attachVersion(book,store.version(versionId));
  const page=book.pages[0];
  applyFormat(book,page,examples[2].boxes);
  refreshFormatValues(book);
  fitDefaultScoreBelowHeader(page,{top:166,bottom:800});
  const saved=store.saveVersion(book,copy.id);
  assert.equal(saved.entries[0].versionId,versionId);
  page.form='실제 내용 변경';
  assert.notEqual(store.saveVersion(book,copy.id).entries[0].versionId,versionId);
});

test('내 서식과 기본 지정은 백업에 남고 잘못된 참조와 중복 ID는 거절한다',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'scorefolio-presets-'));
  const store=new Store(join(dir,'db.sqlite'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const preset={id:'a',name:'새 서식',boxes:examples[0].boxes};
  const data={items:[preset],defaultId:'a'};
  store.saveFormats(data);
  assert.throws(()=>store.saveFormats({...data,defaultId:'b'}),/서식/);
  assert.throws(()=>store.saveFormats({...data,items:[preset,preset]}),/서식/);
  const file=join(dir,'backup.sqlite');
  await store.backup(file);
  validateFile(file);
  store.saveFormats({items:[],defaultId:null});
  const restored=new Store(Store.restoreTo(file,join(dir,'restored.sqlite')));
  try {assert.deepEqual(restored.formats(),data);} finally {restored.close();}
});
