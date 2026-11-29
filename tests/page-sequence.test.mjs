import test from 'node:test';
import assert from 'node:assert/strict';
import {checkDocument} from '../domain/store-document.mjs';
import {createEntry,emptyPage,newService,sourcePages} from '../domain/document.mjs';
import * as sequence from '../domain/page-sequence.mjs';

function fixture() {
  const doc=newService(), a=createEntry('첫 곡','asset-a'), b=createEntry('둘째 곡','asset-b');
  doc.entries.push(a,b);
  const pages=sourcePages(a,Array(3).fill({width:400,height:600}));
  const other=sourcePages(b,[{width:350,height:500}])[0];
  pages[1].items.push(...other.items,{id:'mark',kind:'text',parentId:other.items[0].id,x:3,y:9,text:'후렴'});
  pages[1].form='A → B';
  doc.pages.push(...pages,emptyPage());
  const nav=new sequence.PageSequence();
  const ids=doc.pages.map(page=>page.id);
  nav.sync(doc,ids[0],a.id);
  return {doc,ids,nav,a,b};
}

test('Shift는 기준 장부터 범위를 다시 잡고 Ctrl은 한 장씩 선택을 바꾼다',()=>{
  const {ids:[a,b,c,d],nav}=fixture();
  nav.select(c,{shiftKey:true});
  assert.deepEqual([...nav.selected],[a,b,c]);
  nav.select(b,{shiftKey:true});
  assert.deepEqual([...nav.selected],[a,b]);
  nav.select(d,{ctrlKey:true});nav.select(b,{ctrlKey:true});
  assert.deepEqual([...nav.selected],[a,d]);
  assert.equal(nav.pageId,d);
  nav.select(c);
  assert.deepEqual([...nav.selected],[c]);
});

test('떨어진 장을 문서 순서대로 드래그하고 이동 취소·다시 실행 시 다른 장의 후속 수정을 유지한다',()=>{
  const {doc,ids:[a,b,c,d],nav}=fixture();
  nav.select(c);nav.select(a,{ctrlKey:true});
  assert.ok(nav.move(4));
  assert.deepEqual(doc.pages.map(p=>p.id),[b,d,a,c]);
  doc.pages[0]={...doc.pages[0],key:'F'};
  nav.replay('undo');
  assert.deepEqual(doc.pages.map(p=>p.id),[a,b,c,d]);
  assert.equal(doc.pages[1].key,'F');
  assert.deepEqual(new Set(nav.selected),new Set([a,c]));
  nav.replay('redo');
  assert.deepEqual(doc.pages.map(p=>p.id),[b,d,a,c]);
  assert.equal(nav.move(4),false);
  assert.ok(nav.step(-1));
  assert.deepEqual(doc.pages.map(p=>p.id),[b,a,c,d]);
});

test('마지막 장까지 지운 뒤 메들리의 원래 식별자·마킹·내용과 활성 곡을 복구한다',()=>{
  const {doc,ids,nav,b}=fixture();
  const original=structuredClone(doc);
  nav.sync(doc,ids[1],b.id);
  nav.select(ids[0]);nav.select(ids[3],{shiftKey:true});nav.sync(doc,nav.pageId,b.id);
  assert.ok(nav.remove());
  assert.deepEqual(doc.pages,[]);assert.equal(nav.pageId,undefined);
  assert.deepEqual(doc.entries,original.entries);checkDocument(doc);
  assert.ok(nav.replay('undo'));checkDocument(doc);
  assert.deepEqual(doc,original);
  assert.deepEqual([...nav.selected],ids);assert.equal(nav.entryId,b.id);
  assert.ok(nav.replay('redo'));assert.deepEqual(doc.pages,[]);
  assert.ok(nav.replay('undo'));nav.select(ids[2]);nav.remove();
  assert.equal(nav.replay('redo'),false);
  assert.equal(nav.pageId,ids[3]);
});

test('새 콘티나 곡 제거 뒤에는 이전 페이지를 복원하지 않는다',()=>{
  const {doc,nav,ids}=fixture();
  nav.remove();
  doc.entries.pop();
  nav.sync(doc,ids[2],doc.entries[0].id);
  assert.equal(nav.replay('undo'),false);
  nav.remove();
  nav.sync(newService(),undefined,undefined);
  assert.equal(nav.replay('undo'),false);
});

test('편곡 저장 응답의 동일 콘티 복제본은 페이지 이력을 보존한다',()=>{
  const {doc,nav,ids}=fixture(),before=structuredClone(doc.pages);
  nav.remove();
  const response=structuredClone(doc);
  response.entries[0].versionId='new-version';
  nav.sync(response,ids[1],response.entries[0].id);
  assert.ok(nav.replay('undo'));
  assert.deepEqual(response.pages,before);
  assert.equal(response.entries[0].versionId,'new-version');
});

test('새 장을 한 번에 삽입하고 목록에서 실행 취소·다시 실행할 수 있다',()=>{
  const {doc,nav,ids:[first,second,third,last],a,b}=fixture();
  const added=sourcePages(b,[{width:200,height:300},{width:300,height:400}]);
  nav.select(third,{ctrlKey:true});

  nav.insert(1,added,b.id);
  assert.deepEqual(doc.pages.map(page=>page.id),[first,...added.map(page=>page.id),second,third,last]);
  assert.deepEqual([...nav.selected],[added[0].id]);
  assert.equal(nav.entryId,b.id);
  doc.pages[1]={...doc.pages[1],form:'새 장 수정'};
  assert.ok(nav.replay('undo'));
  assert.deepEqual(doc.pages.map(page=>page.id),[first,second,third,last]);
  assert.deepEqual([...nav.selected],[first,third]);
  assert.equal(nav.entryId,a.id);
  assert.ok(nav.replay('redo'));
  assert.deepEqual(doc.pages.map(page=>page.id),[first,...added.map(page=>page.id),second,third,last]);
  assert.equal(doc.pages[1].form,'새 장 수정');
  assert.deepEqual([...nav.selected],[added[0].id]);
  checkDocument(doc);
});
