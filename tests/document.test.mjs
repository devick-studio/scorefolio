import test from 'node:test';
import assert from 'node:assert/strict';
import {newService,createEntry,sourcePages,attachVersion,duplicateService,clonePage,applyForm} from '../domain/document.mjs';
import {fitDefaultScoreBelowHeader} from '../domain/document.mjs';
import {restoreScore} from '../domain/editor.mjs';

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
  assert.equal(copy.status,'준비 중');
  assert.notEqual(clonePage(pages[0]).id,pages[0].id);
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
