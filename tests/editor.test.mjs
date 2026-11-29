import test from 'node:test';
import assert from 'node:assert/strict';
import { canChangeParent, cropScore, cropScoreHandle, editorHistory, moveItem, moveSelection, pagePoint, pasteItems, resizeMask, resizeScore, scoreAt, scoreOverlapsPage, stampPoints, switchParent } from '../domain/editor.mjs';
import { scoreMatrix, strokePoints, transformPoint } from '../domain/geometry.mjs';

const score={id:'score',kind:'score',nativeWidth:120,nativeHeight:100,x:30,y:20,w:100,h:80,angle:90,crop:{x:10,y:20,w:100,h:80}};
const line={id:'line',kind:'line',parentId:'score',points:[[20,30],[50,50]],size:3};
const text={id:'text',kind:'text',parentId:null,x:75,y:56,text:'둘째 절',size:13};
const items=[score,line,text];

function near(actual,expected) {
  assert.ok(Math.hypot(actual.x-expected.x,actual.y-expected.y)<1e-8,
    JSON.stringify({actual,expected}));
}

function position(piece,x,y) { return transformPoint(scoreMatrix(piece),x,y); }

test('회전된 악보를 자른 뒤 연결 마킹은 기존 원본 위치에 남는다',()=>{
  const cropped=cropScore(score,position(score,80,95),position(score,25,35));
  assert.deepEqual(cropped.crop,{x:25,y:35,w:55,h:60});
  near(position(cropped,50,50),position(score,50,50));
  assert.equal(scoreAt([cropped],position(score,20,30)),undefined);
  assert.equal(scoreAt([cropped],position(score,55,50)).id,score.id);
});

test('회전된 악보의 모서리 핸들 자르기는 반대편과 원본 좌표를 고정한다',()=>{
  const cropped=cropScoreHandle(score,'ne',position(score,90,40));
  near(cropped.crop,{x:10,y:40});
  near({x:cropped.crop.w,y:cropped.crop.h},{x:80,y:60});
  near(position(cropped,20,50),position(score,20,50));
  near(position(cropped,10,100),position(score,10,100));
});

test('변 핸들 자르기는 한 축만 변경하고 현재 자르기 바깥으로 확장하지 않는다',()=>{
  const cropped=cropScoreHandle(score,'e',position(score,80,40));
  assert.deepEqual(cropped.crop,{x:10,y:20,w:70,h:80});
  assert.equal(cropScoreHandle(score,'w',position(score,0,60)),score);
  const minimum=cropScoreHandle(score,'w',position(score,120,60));
  assert.equal(minimum.w,4);
  near(position(minimum,110,60),position(score,110,60));
});

test('자르기 영역을 회전해 표시한 악보와 A4가 면적으로 겹치는지 판단한다',()=>{
  const cropped={...score,angle:0,crop:{x:20,y:25,w:30,h:40}};
  const cases=[
    ['왼쪽에서 1pt 겹침',{x:-99},true],
    ['왼쪽 변에 접촉',{x:-100},false],
    ['오른쪽 변에 접촉',{x:595.28},false],
    ['위쪽 변에 접촉',{y:-80},false],
    ['아래쪽 변에 접촉',{y:841.89},false],
    ['직각 회전하면 페이지에 들어옴',{x:-80,w:40,h:160,angle:90},true],
    ['직각 회전하여 변에 접촉',{x:-100,w:40,h:160,angle:90},false],
    ['15도 회전하여 왼쪽 변에 접촉',{x:-108.64905311855424,y:200,angle:15},false],
    ['회전된 바깥 사각형만 원점에 걸침',{x:-115,y:-61,w:150,h:20,angle:-45},false],
    ['회전된 모서리 근처에서 원점만 접촉',{x:-2-Math.SQRT2,y:-2-Math.SQRT2,w:4,h:4,angle:45},false],
    ['회전된 모서리 근처에서 원점과 1pt 안쪽으로 겹침',{x:-1-Math.SQRT2,y:-1-Math.SQRT2,w:4,h:4,angle:45},true],
  ];
  for (const [name,placement,expected] of cases) {
    assert.equal(scoreOverlapsPage({...cropped,...placement}),expected,name);
  }
});

test('회전된 크기 조절에서 반대쪽 고정점과 비율을 유지한다',()=>{
  const fixed=position(score,score.crop.x,score.crop.y);
  const resized=resizeScore(score,'se',{x:fixed.x-140,y:fixed.y+160},true);
  assert.equal(resized.w/resized.h,score.w/score.h);
  near(position(resized,score.crop.x,score.crop.y),fixed);
  const free=resizeScore(score,'se',{x:fixed.x-140,y:fixed.y+160},false);
  assert.ok(Math.abs(free.w-160)<1e-8 && Math.abs(free.h-140)<1e-8);
  const reflected=resizeScore(score,'se',{x:fixed.x+20,y:fixed.y-20},false);
  assert.ok(reflected.w>0 && reflected.h>0);
});

test('연결 마킹의 위치 변환과 페이지 좌표 이동이 원본 회전에 일치한다',()=>{
  const detached=switchParent(line,score);
  const p=position(score,20,30);
  near({x:detached.points[0][0],y:detached.points[0][1]},p);
  const reattached=switchParent(detached,null,score);
  assert.equal(reattached.parentId,score.id);
  for (let i=0;i<line.points.length;i++) {
    const [x,y]=reattached.points[i];
    near(pagePoint(score,{x,y},reattached),position(score,...line.points[i]));
  }
  const moved=moveItem(line,score,{x:20,y:10},{x:23,y:21});
  near(position(score,...moved.points[0]),{x:p.x+3,y:p.y+11});
  const movedText=moveItem(text,null,{x:20,y:10},{x:23,y:21});
  near(movedText,{x:text.x+3,y:text.y+11});
});

test('붙여 넣은 악보와 연결 마킹은 새 식별자로 함께 이동한다',()=>{
  let seq=0;
  const generate=()=>String(++seq);
  const copies=pasteItems({items:[score,line],parent:null},items,generate);
  assert.equal(copies[0].id,'1');
  assert.equal(copies[1].id,'2');
  assert.equal(copies[1].parentId,copies[0].id);
  assert.deepEqual(copies[1].points,line.points);
  assert.ok(copies[0].x>score.x && copies[0].y>score.y);
  const [orphan]=pasteItems({items:[line],parent:score},[],generate);
  assert.equal(orphan.parentId,null);
  const p=position(score,...line.points[0]);
  assert.ok(orphan.points[0][0]>p.x && orphan.points[0][1]>p.y);
});

test('다중 이동은 부모의 이동과 자식의 원본 좌표 이동을 중복 적용하지 않는다',()=>{
  const other={...score,id:'other',w:200,h:40,angle:-15};
  const another={...line,id:'another',parentId:other.id};
  const from={x:24,y:20},to={x:33,y:18};
  const result=moveSelection([score,line,other,another,text],new Set([score.id,line.id,another.id,text.id]),from,to,true);
  const [moved,child,unchanged,indirect,free]=result.items;
  assert.deepEqual(child,line);
  near(moved,{x:39,y:18});
  assert.equal(unchanged,other);
  const start=position(other,...another.points[0]);
  near(position(other,...indirect.points[0]),{x:start.x+9,y:start.y-2});
  near(free,{x:text.x+9,y:text.y-2});
});

test('서로 다른 악보의 마킹을 다른 페이지에 붙이면 각 원본의 변환을 보존한다',()=>{
  const other={...score,id:'other',w:80,h:110,angle:-40};
  const another={...line,id:'another',parentId:other.id};
  const copies=pasteItems({items:[line,another],parents:[score,other]},[]);
  for (const [index,parent] of [score,other].entries()) {
    const original=position(parent,...line.points[0]);
    assert.equal(copies[index].parentId,null);
    near({x:copies[index].points[0][0],y:copies[index].points[0][1]},{x:original.x+9,y:original.y+9});
  }
});

test('구형 선의 시작점과 끝점이 그룹 이동 및 다른 장 붙이기에서 같은 변환을 따른다',()=>{
  const owner={...score,w:200,h:160};
  for(const shape of [{},{points:[]}]){
    const old={id:'old',kind:'line',x:10,y:20,w:30,h:0,parentId:owner.id,...shape};
    const [copy]=pasteItems({items:[old],parents:[owner]},[]);
    const moved=moveSelection([owner,old],new Set(['old']),{x:0,y:0},{x:9,y:9},true).items[1];
    assert.equal(copy.size,4);
    for(const [i,[x,y]] of strokePoints(old).entries()){
      const original=position(owner,x,y),expected={x:original.x+9,y:original.y+9};
      const [px,py]=strokePoints(copy)[i];
      near({x:px,y:py},expected);
      near(position(owner,...strokePoints(moved)[i]),expected);
    }
  }
});

test('여러 장 파일 삽입의 후속 작업은 해당 편집을 취소하거나 복원할 때 함께 실행된다',()=>{
  const history=editorHistory(),calls=[];
  history.record([],direction=>calls.push(direction));
  history.record(['악보']);
  history.undo(['악보','가사']);assert.deepEqual(calls,[]);
  history.undo(['악보']);history.redo([]);
  assert.deepEqual(calls,['undo','redo']);
});

test('실행 취소와 다시 실행은 객체 목록을 복구하고 새 분기에서 다시 실행을 비운다',()=>{
  const history=editorHistory();
  history.record(items);
  assert.deepEqual(history.undo([text]),items);
  assert.deepEqual(history.redo(items),[text]);
  history.undo([text]);
  history.record(items);
  assert.equal(history.canRedo,false);
  assert.deepEqual(history.undo([]),items);
});

test('슬래시·교차선·화살촉은 최소 크기의 편집 가능한 선 경로를 만든다',()=>{
  const a={x:10,y:10};
  const slash=stampPoints('slash',a,a);
  assert.ok(slash[0][0]<slash[1][0] && slash[0][1]>slash[1][1]);
  const x=stampPoints('cross',a,{x:40,y:50});
  assert.deepEqual(x[0],[10,10]);
  assert.ok(x.some(p=>p[0]===40 && p[1]===10));
  const arrow=stampPoints('arrow',a,{x:40,y:10});
  assert.deepEqual(arrow[1],[40,10]);
  assert.ok(arrow[2][0]<40 && arrow[2][1]!==10 && arrow[4][1]!==10);
});

test('회전된 악보에 연결된 가림 영역의 반대쪽 모서리를 고정해 조절한다',()=>{
  const mask={kind:'mask',x:20,y:30,w:10,h:15,parentId:score.id};
  const resized=resizeMask(mask,score,'sw',position(score,12,55));
  assert.ok(Math.abs(resized.x-12)<1e-8 && Math.abs(resized.y-30)<1e-8);
  assert.ok(Math.abs(resized.w-18)<1e-8 && Math.abs(resized.h-25)<1e-8);
});

test('악보 중간 핸들은 회전되어도 지정한 축만 조절하고 반대쪽 변을 고정한다',()=>{
  const west=position(score,score.crop.x,score.crop.y+score.crop.h/2);
  const resized=resizeScore(score,'e',{x:west.x+17,y:west.y+140},true);
  assert.ok(Math.abs(resized.w-140)<1e-8);
  assert.equal(resized.h,score.h);
  near(position(resized,score.crop.x,score.crop.y+score.crop.h/2),west);
});

test('연결 상태를 바꿀 때 회전하거나 늘어난 가림·텍스트의 모양을 보존한다',()=>{
  assert.equal(canChangeParent(text,score),false);
  assert.equal(canChangeParent({...text,parentId:score.id},{...score,angle:0,w:120}),false);
  assert.equal(canChangeParent(text,{...score,angle:0,w:120}),true);
  assert.equal(canChangeParent(text,{...score,angle:0}),true);
  const mask={kind:'mask',x:20,y:30,w:10,h:15};
  assert.equal(canChangeParent(mask,score),true);
  assert.equal(canChangeParent(mask,{...score,angle:45}),false);
  assert.equal(canChangeParent(line,{...score,angle:45}),true);
});

test('파트 도장을 연결·해제하거나 복사할 때 글자 크기와 도장 위치를 보존한다',()=>{
  const part={id:'part',kind:'part',text:'V1',notation:'sections',stampStyle:'outline',x:40,y:55,parentId:null};
  assert.equal(canChangeParent(part,score),false);
  assert.equal(canChangeParent(part,{...score,angle:0,w:150}),true);
  const enlarged={...score,angle:0,w:200,h:160};
  assert.equal(canChangeParent(part,enlarged),true);
  const child=switchParent(part,null,enlarged);
  assert.equal(child.size,9);
  near(pagePoint(enlarged,child,child),part);
  const [copy]=pasteItems({items:[child],parent:enlarged},[],()=> 'copy');
  assert.deepEqual(copy,{...part,id:'copy',x:49,y:64,size:18});
});

test('비균등 악보의 새 텍스트와 도장은 크기와 위치를 유지하며 연결·해제·붙여넣기한다',()=>{
  const stretched={...score,w:400,h:80,angle:0};
  const part={...text,id:'part',kind:'part',text:'V1',notation:'sections',stampStyle:'outline'};
  for (const mark of [text,part]) {
    assert.equal(canChangeParent(mark,stretched),true);
    const anchored=switchParent(mark,null,stretched);
    assert.equal(canChangeParent(anchored,stretched),true);
    assert.equal(canChangeParent(anchored,{...stretched,angle:90}),false);
    const detached=switchParent(anchored,stretched);
    assert.equal(detached.parentId,null);
    assert.equal(detached.size,mark.size);
    near(detached,mark);
    const [copied]=pasteItems({items:[anchored],parents:[stretched]},[]);
    assert.equal(copied.parentId,null);
    assert.equal(copied.size,mark.size);
    near(copied,{x:84,y:65});
  }
});

test('파트 도장을 악보 여백에 붙일 때 실제 자르기 사각형과 페이지 거리로 대상을 찾는다',()=>{
  const lower={...score,angle:0,x:40,y:100,w:200,h:40};
  const upper={...lower,id:'upper',y:150};
  assert.equal(scoreAt([lower,upper],{x:80,y:137},24),lower);
  assert.equal(scoreAt([lower,upper],{x:80,y:143},24),lower);
  assert.equal(scoreAt([lower,upper],{x:80,y:145},24),upper);
  assert.equal(scoreAt([lower],{x:240+18,y:140+18},24),undefined);
  assert.equal(scoreAt([{...lower,x:-210}],{x:1,y:120},24),undefined);
  const corner=position(score,10,20);
  const outside={x:corner.x+24,y:corner.y};
  assert.equal(scoreAt([score],outside),undefined);
  assert.equal(scoreAt([score],outside,24),score);
  assert.equal(scoreAt([score],{x:outside.x+1,y:outside.y},24),undefined);
});
