import test from 'node:test';
import assert from 'node:assert/strict';
import {checkDocument} from '../domain/store-document.mjs';
import {createCover,createEntry,emptyPage,newService,sourcePages} from '../domain/document.mjs';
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

test('곡을 선택하면 표지를 제외한 곡의 장을 모두 선택하고 빈 곡에서는 장 선택을 해제한다',()=>{
  const {doc,ids,nav,a,b}=fixture();
  const cover=createCover(doc),blank={...emptyPage(),entryId:a.id};
  const empty=createEntry('빈 곡','asset-c');
  doc.entries.push(empty);doc.pages.unshift(cover);doc.pages.push(blank);
  nav.sync(doc,cover.id,b.id);
  nav.selectEntry(a.id);
  assert.deepEqual([...nav.selected],[...ids.slice(0,3),blank.id]);
  assert.equal(nav.pageId,ids[0]);
  nav.selectEntry(empty.id);
  assert.deepEqual([...nav.selected],[]);
  assert.equal(nav.pageId,undefined);
  assert.equal(nav.entryId,empty.id);
});

test('떨어진 장을 새 곡으로 이동하면 장과 악보의 연결 정보가 한 단계로 복구된다',()=>{
  const {doc,ids:[first,second,third,last],nav,b}=fixture();
  const original=structuredClone(doc);
  const title=createEntry('제목 없는 곡','asset-a');
  nav.select(second);nav.select(first,{ctrlKey:true});
  assert.ok(nav.moveToEntry(title,{create:true}));
  assert.deepEqual(doc.pages.map(page=>page.id),[third,last,first,second]);
  assert.equal(doc.entries.at(-1),title);
  assert.equal(nav.entryId,title.id);
  assert.equal(nav.pageId,first);
  assert.deepEqual(doc.pages[3].items.map(item=>item.kind==='score'?item.entryId:item.parentId),[title.id,title.id,original.pages[1].items[1].id]);
  checkDocument(doc);
  doc.pages[3]={...doc.pages[3],form:'합창'};
  assert.ok(nav.replay('undo'));
  assert.deepEqual(doc.entries,original.entries);
  assert.deepEqual(doc.pages[1],{...original.pages[1],form:'합창'});
  assert.equal(doc.pages[1].items[1].entryId,b.id);
  assert.deepEqual([...nav.selected],[second,first]);
  assert.ok(nav.replay('redo'));
  assert.equal(doc.entries.at(-1),title);
  assert.equal(doc.pages[3].form,'합창');
  checkDocument(doc);
});

test('빈 기존 곡은 다음 곡 앞에서 장을 받고 표지는 곡으로 이동하지 않는다',()=>{
  const {doc,ids:[first,second,third,last],nav,a}=fixture();
  const cover=createCover(doc),target=createEntry('빈 곡','asset-c');
  doc.entries.unshift(target);doc.pages.unshift(cover);
  nav.sync(doc,cover.id,a.id);
  nav.select(last,{ctrlKey:true});
  assert.ok(nav.moveToEntry(target));
  assert.deepEqual(doc.pages.map(page=>page.id),[cover.id,last,first,second,third]);
  assert.ok(!Object.hasOwn(doc.pages[0],'entryId'));
  assert.equal(doc.pages[1].entryId,target.id);
  assert.deepEqual([...nav.selected],[last]);
  assert.ok(nav.replay('undo'));
  assert.deepEqual(doc.pages.map(page=>page.id),[cover.id,first,second,third,last]);
  assert.ok(!Object.hasOwn(doc.pages.at(-1),'entryId'));
  checkDocument(doc);
});

test('선택한 여러 장은 우클릭한 장에 합쳐지고 실행 취소해도 대상 장의 후속 편집을 유지한다',()=>{
  const {doc,ids:[first,second,third,last],nav}=fixture();
  nav.select(third,{shiftKey:true});
  nav.context(second);
  assert.deepEqual([...nav.selected],[first,second,third]);
  assert.equal(nav.pageId,second);
  assert.ok(nav.merge());
  assert.deepEqual(doc.pages.map(page=>page.id),[second,last]);
  const merged=doc.pages[0];
  assert.equal(merged.items.filter(item=>item.kind==='score').length,4);
  assert.equal(merged.form,'A → B');
  checkDocument(doc);
  const mark={id:'after-merge',kind:'text',parentId:merged.items.at(-1).id,x:60,y:30,text:'후속 가사'};
  doc.pages[0]={...merged,form:'편집된 송폼',items:[...merged.items,mark]};
  assert.ok(nav.replay('undo'));
  assert.deepEqual(doc.pages.map(page=>page.id),[first,second,third,last]);
  assert.equal(doc.pages[1].items.length,3);
  assert.equal(doc.pages[1].form,'편집된 송폼');
  assert.deepEqual([...nav.selected],[first,second,third]);
  assert.ok(nav.replay('redo'));
  assert.deepEqual(doc.pages[0].items,[...merged.items,mark]);
  checkDocument(doc);
});

test('병합을 취소한 뒤 복원한 장을 편집하면 병합 다시 실행만 지운다',()=>{
  const {doc,ids:[first,second,third,last],nav,b}=fixture();
  const newPage={...emptyPage(),entryId:b.id};
  nav.insert(4,[newPage],b.id);
  nav.select(first);nav.select(second,{ctrlKey:true});
  assert.ok(nav.merge());
  assert.ok(nav.replay('undo'));
  const pen={id:'after-undo',kind:'pen',points:[[15,20],[60,70]],size:2};
  doc.pages[0]={...doc.pages[0],items:[...doc.pages[0].items,pen]};
  assert.equal(nav.replay('redo'),false);
  assert.deepEqual(doc.pages.map(page=>page.id),[first,second,third,last,newPage.id]);
  assert.equal(doc.pages[0].items.at(-1),pen);
  assert.ok(nav.replay('undo'));
  assert.ok(nav.replay('redo'));
  assert.equal(nav.replay('redo'),false);
  assert.equal(doc.pages[0].items.at(-1),pen);
  checkDocument(doc);
});

test('병합을 취소한 뒤 복원한 장의 송폼만 편집해도 다시 실행에서 보존한다',()=>{
  const {doc,ids:[first,second],nav}=fixture();
  nav.select(first);nav.select(second,{ctrlKey:true});
  assert.ok(nav.merge());
  assert.ok(nav.replay('undo'));
  doc.pages[0].form='간주 → 후렴';
  assert.equal(nav.replay('redo'),false);
  assert.equal(doc.pages[0].id,first);
  assert.equal(doc.pages[0].form,'간주 → 후렴');
});
