import test from 'node:test';
import assert from 'node:assert/strict';
import {newService,today,serviceDisplayName,servicePdfName,bookLabels,createEntry,sourcePages,attachVersion,duplicateService,
  clonePage,applyForm,fitDefaultScoreBelowHeader} from '../domain/document.mjs';
import {restoreScore} from '../domain/editor.mjs';
import {extractPages} from '../domain/store-document.mjs';
import {createCover} from '../domain/document.mjs';

test('표지는 편집 가능한 실제 첫 장이고 단일 곡의 라이브러리 버전에는 포함되지 않는다',()=>{
  const doc=newService();
  doc.title='주일 악보집';
  const entry=createEntry('첫 곡','asset');
  doc.entries.push(entry);
  const cover=createCover(doc);
  const pages=sourcePages(entry,[{width:400,height:600}]);
  doc.pages.push(cover,...pages);
  assert.deepEqual(cover.items.map(item=>item.text),[doc.title,doc.date]);
  assert.deepEqual(extractPages(doc,entry.id),pages);
  cover.items.push(...clonePage(pages[0]).items);
  assert.deepEqual(extractPages(doc,entry.id),pages);
});

test('새 악보집 이름은 비어 있고 날짜와 라벨로 기본 표시명과 PDF 이름을 만든다',()=>{
  const doc=newService();
  assert.equal(doc.title,'');
  assert.equal(doc.date,today());
  assert.equal(Object.hasOwn(doc,'status'),false);
  doc.date='2024-12-01';
  assert.equal(serviceDisplayName(doc),'2024-12-01 악보집');
  assert.equal(servicePdfName(doc),'2024-12-01 악보집');
  doc.type='주일예배';
  assert.deepEqual(bookLabels(doc),['주일예배']);
  assert.equal(serviceDisplayName(doc),'2024-12-01 주일예배');
  assert.equal(servicePdfName(doc),'2024-12-01 주일예배');
  doc.labels=['연습','2부'];
  assert.deepEqual(bookLabels(doc),['연습','2부']);
  assert.equal(serviceDisplayName(doc),'2024-12-01 연습');
  assert.equal(servicePdfName(doc),'2024-12-01 연습');
  doc.labels=[];
  assert.deepEqual(bookLabels(doc),[]);
  assert.equal(serviceDisplayName(doc),'2024-12-01 악보집');
  doc.date='';
  assert.equal(serviceDisplayName(doc),'악보집');
  assert.equal(doc.type,'주일예배');
});

test('비어 있는 복제 이름은 새 날짜를 따르고 직접 붙인 이름은 기존 규칙으로 복제한다',()=>{
  const doc={...newService(),date:'2024-12-01',title:'',type:'주일예배',time:'09:30',status:'인도 완료'};
  const copy=duplicateService(doc);
  assert.equal(copy.title,'');
  assert.equal(copy.date,today());
  assert.equal(copy.type,'주일예배');
  assert.equal(copy.time,'09:30');
  assert.equal(Object.hasOwn(copy,'status'),false);
  assert.equal(doc.status,'인도 완료');
  assert.equal(serviceDisplayName(copy),today()+' 주일예배');
  doc.title='주일 2부';
  assert.equal(serviceDisplayName(doc),'주일 2부');
  assert.equal(servicePdfName(doc),'2024-12-01 주일 2부');
  assert.equal(duplicateService(doc).title,'주일 2부 복제');
});

test('악보집을 복제하면 폴더와 라벨을 이어받고 라벨을 독립적으로 수정한다',()=>{
  const doc={...newService(),folderId:'folder',labels:['연습']};
  const copy=duplicateService(doc);
  assert.notEqual(copy.id,doc.id);
  assert.equal(copy.folderId,doc.folderId);
  assert.deepEqual(bookLabels(copy),['연습']);
  copy.labels.pop();
  assert.deepEqual(bookLabels(copy),[]);
  assert.deepEqual(bookLabels(doc),['연습']);
});

test('자른 악보의 외곽이 기본 위치와 같아도 보존하고 원본 복원은 현재 송폼을 따른다',()=>{
  const [p]=sourcePages(createEntry('곡','원본'),[{width:600,height:1000}]);
  const score=p.items[0],before=score.y;
  score.crop.y=100;score.crop.h=900;
  fitDefaultScoreBelowHeader(p,85);
  assert.equal(score.y,before);
  p.items[0]=restoreScore(score,p.defaultHeaderBottom);
  assert.ok(p.items[0].y>=85-1e-6);
  fitDefaultScoreBelowHeader(p,110);
  assert.ok(p.items[0].y>=110-1e-6);
});

test('송폼이 길어지면 기본 악보와 연결 가사를 함께 옮기고 수동 배치는 유지한다',()=>{
  const [p]=sourcePages(createEntry('곡','원본'),[{width:600,height:1000}]);
  const score=p.items[0],initial=structuredClone(score);
  p.items.push({id:'가사',kind:'text',parentId:score.id,x:45,y:260,text:'1절'});
  fitDefaultScoreBelowHeader(p,85);
  assert.ok(score.y>=85-1e-8);
  assert.equal(p.items[1].y,260);
  fitDefaultScoreBelowHeader(p,0);
  assert.ok(Math.abs(score.y-initial.y)<1e-8);
  score.x+=10;
  fitDefaultScoreBelowHeader(p,110);
  assert.equal(score.x,initial.x+10);
  assert.ok(Math.abs(score.y-initial.y)<1e-8);
});

test('가져온 페이지 원본과 곡 연결 및 재사용 ID를 분리한다',()=>{
  const d=newService(), e=createEntry('새 곡','blob');
  const pages=sourcePages(e,[{width:400,height:600},{width:300,height:600}]);
  pages[0].items.push({id:'mark',parentId:pages[0].items[0].id,kind:'text',text:'구절'});
  const v={id:e.versionId,entry:e,pages};
  attachVersion(d,v);
  assert.equal(d.pages.length,2);
  assert.notEqual(d.entries[0].id,e.id);
  assert.equal(d.entries[0].versionId,v.id);
  assert.equal(d.pages[0].items[1].parentId,d.pages[0].items[0].id);
  assert.equal(d.pages[0].items[0].entryId,d.entries[0].id);
  const copy=duplicateService(d);
  assert.notEqual(copy.id,d.id);
  assert.notEqual(copy.entries[0].id,d.entries[0].id);
  assert.equal(copy.entries[0].versionId,v.id);
  assert.notEqual(clonePage(pages[0]).id,pages[0].id);
});
test('버전에 속한 가사 장은 여러 곡에 추가하고 악보집을 복제해도 원래 곡에 남는다',()=>{
  const doc=newService(),e=createEntry('가사 장','asset'),other=createEntry('합창','asset');
  doc.entries.push(other);
  const first={id:'lyrics',items:[{id:'note',kind:'text',x:12,y:50,text:'후렴부터'}]};
  const linked=attachVersion(doc,{id:e.versionId,entry:e,pages:[first,...sourcePages(e,[{width:100,height:150}])]});
  assert.deepEqual(extractPages(doc,linked.id),doc.pages);
  assert.deepEqual(extractPages(doc,other.id),[]);
  const copy=duplicateService(doc);
  assert.deepEqual(extractPages(copy,copy.entries[1].id),copy.pages);
});
test('개별 송폼과 곡 전체 송폼을 구분한다',()=>{
  const d=newService(), e=createEntry('곡','blob'), other=createEntry('다른 곡','blob2');
  d.pages=[...sourcePages(e,[{width:20,height:30},{width:20,height:30}]),...sourcePages(other,[{width:20,height:30}])];
  applyForm(d,d.pages[0],e.id,'A → B',true);
  applyForm(d,d.pages[1],e.id,'C',false);
  assert.deepEqual(d.pages.map(p=>p.form),['A → B','C','']);
});

test('여백을 다시 조정해도 원본 연결 마킹은 움직이지 않고 절대 위치 변환이 누적되지 않는다', async()=>{
  const {setPageMargin}=await import('../domain/document.mjs');
  const [p]=sourcePages(createEntry('곡','blob'),[{width:500,height:600}]);
  p.items.push({id:'m',kind:'highlight',parentId:p.items[0].id,points:[[2,5],[8,6]],size:2});
  p.items.push({id:'s',kind:'text',x:18,y:25,size:18});
  const initial=structuredClone(p);
  setPageMargin(p,10);assert.ok(p.items[0].w<initial.items[0].w);assert.deepEqual(p.items[1],initial.items[1]);
  setPageMargin(p,0);assert.ok(Math.abs(p.items[2].y-25)<1e-8);assert.ok(Math.abs(p.items[0].w-initial.items[0].w)<1e-8);
  assert.throws(()=>setPageMargin(p,300));
});
