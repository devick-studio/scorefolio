import test from 'node:test';
import assert from 'node:assert/strict';
import { itemBounds, liftIntoPage, reorderItems, canChangeParent, cropScore, cropScoreHandle, editorHistory, handleCursor, moveItem, pagePoint, pasteItems, prepareSelectionMove, resizeMask, resizeScore, resizeTextBox, scoreAt, scoreOverlapsPage, sharedProperties, stampPoints, switchParent } from '../domain/editor.mjs';
import { inversePoint, itemCrop, itemMatrix, markingScale, pageLabels, scoreMatrix, isBoxText, strokePoints, textBoxGeometry, textLines, toScoreSpace, transformPoint } from '../domain/geometry.mjs';

const score={id:'score',kind:'score',nativeWidth:120,nativeHeight:100,x:30,y:20,w:100,h:80,angle:90,crop:{x:10,y:20,w:100,h:80}};
const line={id:'line',kind:'line',parentId:'score',points:[[20,30],[50,50]],size:3};
const text={id:'text',kind:'text',parentId:null,x:75,y:56,text:'둘째 절',size:13};
const items=[score,line,text];
const start={x:0,y:0};
const measureText=()=>({width:48,actualBoundingBoxLeft:2,actualBoundingBoxRight:49,
  actualBoundingBoxAscent:12,actualBoundingBoxDescent:3});

function near(actual,expected) {
  assert.ok(Math.hypot(actual.x-expected.x,actual.y-expected.y)<1e-8,
    JSON.stringify({actual,expected}));
}

function position(piece,x,y) { return transformPoint(scoreMatrix(piece),x,y); }

function moveSelection(items,ids,from,to,measure) {
  return prepareSelectionMove(items,ids,from,measure).apply(to);
}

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

test('변 핸들 자르기는 한 축만 변경하며 남기는 변과 최소 표시 폭을 유지한다',()=>{
  const cropped=cropScoreHandle(score,'e',position(score,80,40));
  assert.deepEqual(cropped.crop,{x:10,y:20,w:70,h:80});
  const minimum=cropScoreHandle(score,'w',position(score,120,60));
  assert.equal(minimum.w,4);
  near(position(minimum,110,60),position(score,110,60));
});

test('Shift 핸들로 자른 변과 모서리를 원본 범위까지 복구해도 회전된 원본 좌표가 고정된다',()=>{
  const cut={...score,angle:33,w:150,h:100,crop:{x:22,y:17,w:75,h:67}};
  const cases=[
    ['w',-5,50,{x:0,y:17,w:97,h:67}],['e',140,50,{x:22,y:17,w:98,h:67}],
    ['n',50,-5,{x:22,y:0,w:75,h:84}],['s',50,120,{x:22,y:17,w:75,h:83}],
    ['nw',-5,-5,{x:0,y:0,w:97,h:84}],['se',140,120,{x:22,y:17,w:98,h:83}],
    ['ne',140,-5,{x:22,y:0,w:98,h:84}],['sw',-5,120,{x:0,y:17,w:97,h:83}],
  ];
  for (const [handle,x,y,bounds] of cases) {
    const restored=cropScoreHandle(cut,handle,position(cut,x,y));
    assert.deepEqual(restored.crop,bounds,handle);
    assert.equal(restored.angle,cut.angle);
    for(const [px,py] of [[0,0],[22,17],[97,84],[120,100]])near(position(restored,px,py),position(cut,px,py));
  }
  const corner=cropScoreHandle(cut,'nw',position(cut,-5,-5));
  const full=cropScoreHandle(corner,'se',position(corner,140,120));
  assert.deepEqual(full.crop,{x:0,y:0,w:120,h:100});
  assert.equal(cropScoreHandle(full,'se',position(full,140,120)),full);
  const halfway=cropScoreHandle(cut,'e',position(cut,108,60));
  near(halfway.crop,{x:22,y:17});
  near({x:halfway.crop.w,y:halfway.crop.h},{x:86,y:67});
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
  const [moved,child,unchanged,indirect,free]=moveSelection([score,line,other,another,text],
    new Set([score.id,line.id,another.id,text.id]),from,to,measureText);
  assert.deepEqual(child,line);
  near(moved,{x:39,y:18});
  assert.equal(unchanged,other);
  const start=position(other,...another.points[0]);
  near(position(other,...indirect.points[0]),{x:start.x+9,y:start.y-2});
  near(free,{x:text.x+9,y:text.y-2});
});

test('페이지 한참 밖으로 끌어도 회전한 악보와 연결 마킹은 가장자리에서 멈춘다',()=>{
  const result=moveSelection([score,line],new Set([score.id]),start,{x:-800,y:1200},measureText);
  assert.equal(result.length,2);
  near(result[0],{x:-10,y:751.89});
  assert.equal(result[1],line);
});

test('악보와 함께 이동하는 부모 경계 밖 파트 도장이 그룹 이동을 제한한다',()=>{
  const owner={...score,angle:0};
  const part={id:'part',kind:'part',parentId:owner.id,x:125,y:40,text:'V1',size:20,stampStyle:'outline'};
  const result=moveSelection([owner,part],new Set([owner.id]),start,{x:900,y:0},measureText);
  assert.equal(result.length,2);
  // 도장의 표시 오른쪽 끝은 30 + (125 - 10) + 48 + 20 * 0.6이다.
  near(result[0],{x:420.28,y:20});
  assert.equal(result[1],part);
});

test('선 두께를 포함한 가장 바깥 객체가 다중 선택 이동 거리를 제한한다',()=>{
  const pen={id:'pen',kind:'pen',points:[[564,200],[580,205]],size:12};
  const mask={id:'mask',kind:'mask',x:200,y:200,w:30,h:20};
  const result=moveSelection([pen,mask],new Set(['pen','mask']),start,{x:35,y:10});
  const [x,y]=result[0].points[1];
  near({x,y},{x:589.28,y:215});
  near(result[1],{x:209.28,y:210});
});

test('이동을 준비한 뒤 선택을 바꿔도 계산한 경계와 이동 대상이 일치한다',()=>{
  const selected={id:'selected',kind:'mask',x:20,y:200,w:20,h:30};
  const other={...selected,id:'other',x:500};
  const ids=new Set([selected.id]);
  const movement=prepareSelectionMove([selected,other],ids,start);
  ids.delete(selected.id);
  ids.add(other.id);
  const [moved,unchanged]=movement.apply({x:-200,y:0});
  near(moved,{x:0,y:200});
  assert.equal(unchanged,other);
});

test('페이지 높이가 줄면 아래로 넘친 내용을 위쪽 여유만큼 함께 올린다',()=>{
  const low={id:'low',kind:'mask',x:20,y:860,w:20,h:30};
  const high={id:'high',kind:'mask',x:80,y:100,w:20,h:30};
  const child={id:'child',kind:'mask',parentId:'s',x:5,y:5,w:5,h:5};
  const [a,b]=liftIntoPage([low,high],841.89);
  near(a,{x:20,y:841.89-30});
  near(b,{x:80,y:100-(890-841.89)});
  const fits=[high];
  assert.equal(liftIntoPage(fits,841.89),fits,'넘치지 않으면 그대로 둔다');
  const [top]=liftIntoPage([{...low,y:10,h:900}],841.89);
  near(top,{x:20,y:0});
  assert.equal(liftIntoPage([high,child],841.89)[1],child);
});

test('여백으로 늘어난 페이지 높이까지 이동하고 그 경계에서 멈춘다',()=>{
  const mask={id:'mask',kind:'mask',x:20,y:800,w:20,h:30};
  const height=900;
  near(prepareSelectionMove([mask],new Set(['mask']),start,undefined,height).apply({x:start.x,y:start.y+200})[0],{x:20,y:height-30});
  near(prepareSelectionMove([mask],new Set(['mask']),start).apply({x:start.x,y:start.y+200})[0],{x:20,y:841.89-30});
  const below={...score,angle:0,x:100,y:850,w:100,h:40};
  assert.equal(scoreOverlapsPage(below),false);
  assert.equal(scoreOverlapsPage(below,height),true);
});

test('비균등하게 확대한 악보에 연결된 점은 화면에 보이는 획 너비로 멈춘다',()=>{
  const owner={...score,angle:0,x:400,w:300,h:40};
  const pen={id:'pen',kind:'pen',parentId:owner.id,points:[[55,60]],size:10};
  const result=moveSelection([owner,pen],new Set(['pen']),start,{x:100,y:0});
  // 좌우 반지름은 점의 크기 절반 5pt에 악보의 가로 배율 3을 곱한 값이다.
  const [x,y]=result[1].points[0];
  near(position(owner,x,y),{x:580.28,y:40});
});

test('여러 줄 텍스트의 글리프 돌출과 마지막 줄 아래쪽이 이동 경계를 제한한다',()=>{
  const item={...text,text:'첫 줄\n둘째 절',size:20};
  const result=moveSelection([item],new Set([item.id]),start,{x:-500,y:1200},measureText);
  near(result[0],{x:2,y:793.89});
});

test('기존 빈 텍스트는 기준점도 페이지 밖으로 옮기지 않는다',()=>{
  const item={...text,text:' \n '};
  const result=moveSelection([item],new Set([item.id]),start,{x:-500,y:1200});
  near(result[0],{x:0,y:841.89});
});

test('기존 범위 초과를 더 키우지 않으며 페이지 안으로 옮길 수 있다',()=>{
  const mask={id:'mask',kind:'mask',x:-30,y:50,w:100,h:20};
  const masks=[mask];
  const ids=new Set([mask.id]);
  const blocked=moveSelection(masks,ids,start,{x:-100,y:0});
  assert.equal(blocked,masks);
  near(moveSelection(masks,ids,start,{x:55,y:0})[0],{x:25,y:50});
});

test('페이지보다 큰 객체는 새로 반대쪽 경계를 넘지 않는 거리까지 움직인다',()=>{
  const mask={id:'mask',kind:'mask',x:-160,y:50,w:700,h:20};
  const result=moveSelection([mask],new Set([mask.id]),start,{x:300,y:0});
  near(result[0],{x:-104.72,y:50});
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
    const moved=moveSelection([owner,old],new Set(['old']),start,{x:9,y:9})[1];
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

const boxCorners=({x,y,w,h})=>[{x,y},{x:x+w,y},{x,y:y+h},{x:x+w,y:y+h}];
function close(actual,expected) {
  assert.ok(Math.hypot(actual.x-expected.x,actual.y-expected.y)<1e-6,JSON.stringify({actual,expected}));
}
// 연결 마킹의 페이지 점을 악보 원본 좌표로 되돌린다.
const sourceOf=(piece,item,point)=>{
  const page=pagePoint(piece,point,item);
  return inversePoint(scoreMatrix(piece),page.x,page.y);
};

test('scoreSpace 가림은 악보의 비균등 확대를 따라 원본 영역을 덮는다',()=>{
  const flat={...score,angle:0};
  const mask={kind:'mask',parentId:score.id,scoreSpace:true,anchor:{x:40,y:50},x:-5,y:-4,w:20,h:12};
  const tall={...flat,h:flat.h*2};
  for (const corner of boxCorners(mask)) close(sourceOf(tall,mask,corner),sourceOf(flat,mask,corner));
});

test('90도 회전한 악보에서도 scoreSpace 가림이 원본 영역을 덮는다',()=>{
  const mask={kind:'mask',parentId:score.id,scoreSpace:true,anchor:{x:40,y:50},x:-5,y:-4,w:20,h:12};
  const stretched={...score,w:score.w*1.5};
  for (const corner of boxCorners(mask)) {
    close(sourceOf(stretched,mask,corner),sourceOf(score,mask,corner));
    close(sourceOf(score,mask,corner),{x:mask.anchor.x+corner.x,y:mask.anchor.y+corner.y});
  }
});

test('플래그 없는 기존 연결 가림의 페이지 좌표는 바뀌지 않는다',()=>{
  const mask={kind:'mask',parentId:score.id,anchor:{x:40,y:50},x:-5,y:-4,w:20,h:12};
  // 기존 해석: 기준점은 악보 원본 위치에 고정하고 회전과 균일 배율만 적용한다.
  const legacy=(piece,{x,y})=>{
    const anchor=position(piece,mask.anchor.x,mask.anchor.y);
    const k=markingScale(piece),r=piece.angle*Math.PI/180;
    return {x:anchor.x+k*(x*Math.cos(r)-y*Math.sin(r)),y:anchor.y+k*(x*Math.sin(r)+y*Math.cos(r))};
  };
  for (const piece of [score,{...score,angle:0},{...score,w:150},{...score,angle:0,h:200}]) {
    for (const corner of boxCorners(mask)) close(pagePoint(piece,corner,mask),legacy(piece,corner));
    const crop=itemCrop(piece,mask);
    for (const [index,corner] of boxCorners(crop).entries()) {
      close(pagePoint(piece,corner,mask),position(piece,...Object.values(boxCorners(piece.crop)[index])));
    }
  }
});

test('toScoreSpace는 페이지 위치를 보존한다',()=>{
  const stretched={...score,w:150};
  const mask={id:'mask',kind:'mask',parentId:score.id,anchor:{x:40,y:50},x:-5,y:-4,w:20,h:12};
  const converted=toScoreSpace(stretched,mask);
  assert.equal(converted.scoreSpace,true);
  assert.equal(mask.scoreSpace,undefined);
  for (const [index,corner] of boxCorners(mask).entries()) {
    close(pagePoint(stretched,boxCorners(converted)[index],converted),pagePoint(stretched,corner,mask));
  }
  const highlight={id:'highlight',kind:'highlight',parentId:score.id,anchor:{x:30,y:40},points:[[0,0],[12,-3],[25,6]],size:9};
  const marked=toScoreSpace(stretched,highlight);
  assert.equal(marked.scoreSpace,true);
  assert.equal(marked.size,highlight.size);
  for (const [index,[x,y]] of highlight.points.entries()) {
    const [px,py]=marked.points[index];
    close(pagePoint(stretched,{x:px,y:py},marked),pagePoint(stretched,{x,y},highlight));
  }
  assert.equal(toScoreSpace(stretched,converted),converted);
});

test('toScoreSpace는 점 없이 저장된 선분형 형광펜의 페이지 위치를 보존한다',()=>{
  const stretched={...score,w:150,angle:90};
  const highlight={kind:'highlight',parentId:score.id,anchor:{x:30,y:40},x:2,y:3,w:20,h:0,size:9};
  const converted=toScoreSpace(stretched,highlight);
  assert.equal(converted.size,9);
  assert.equal(converted.scoreSpace,true);
  const ends=({x,y,w,h})=>[{x,y},{x:x+w,y:y+h}];
  for (const [index,end] of ends(highlight).entries()) {
    close(pagePoint(stretched,ends(converted)[index],converted),pagePoint(stretched,end,highlight));
  }
});

test('연결된 텍스트는 자르기 경계로 잘리지 않는다',()=>{
  assert.equal(itemCrop(score,{kind:'text',anchor:{x:40,y:50},x:0,y:0}),null);
});

test('글자·도장은 비균등 확대에도 균일 배율을 유지한다',()=>{
  const stretched={...score,angle:0,w:400};
  const anchor={x:40,y:50};
  const marks=[
    {kind:'text',parentId:score.id,anchor,x:0,y:0,text:'가사',size:10},
    {kind:'part',parentId:score.id,anchor,x:0,y:0,text:'V1',notation:'sections',stampStyle:'outline'},
    {kind:'pen',parentId:score.id,anchor,points:[[0,0],[10,0]],size:2},
    {kind:'line',parentId:score.id,anchor,points:[[0,0],[10,0]],size:2},
  ];
  for (const mark of marks) {
    const [a,b,c,d]=itemMatrix(stretched,mark);
    assert.ok(Math.abs(Math.hypot(a,b)-Math.hypot(c,d))<1e-9,mark.kind);
    assert.equal(toScoreSpace(stretched,mark),mark,mark.kind);
  }
});

test('악보에 연결하는 가림·형광펜은 scoreSpace로 저장하고 해제하면 표시를 지운다',()=>{
  const stretched={...score,angle:0,w:300};
  const mask={id:'mask',kind:'mask',parentId:null,x:60,y:50,w:30,h:20};
  const linked=switchParent(mask,null,stretched);
  assert.equal(linked.scoreSpace,true);
  for (const [index,corner] of boxCorners(mask).entries()) close(pagePoint(stretched,boxCorners(linked)[index],linked),corner);
  const detached=switchParent(linked,stretched);
  assert.equal('scoreSpace' in detached,false);
  for (const [index,corner] of boxCorners(mask).entries()) close(boxCorners(detached)[index],corner);
  const highlight={id:'highlight',kind:'highlight',parentId:null,points:[[60,50],[90,55]],size:8};
  assert.equal(switchParent(highlight,null,stretched).scoreSpace,true);
  assert.equal('scoreSpace' in switchParent(text,null,{...score,angle:0}),false);
});

test('붙여넣기 횟수만큼 오프셋이 누적된다',()=>{
  const free={id:'free',kind:'mask',parentId:null,x:10,y:20,w:5,h:5};
  const offsets=[1,2,3].map(count=>pasteItems({items:[free]},[],()=>'copy',count)[0]);
  assert.deepEqual(offsets.map(item=>[item.x,item.y]),[[19,29],[28,38],[37,47]]);
});

test('악보 각도에 맞춰 45도 단위로 회전한 크기 조절 커서를 고른다',()=>{
  const cursors=angle=>['e','se','s','sw'].map(handle=>handleCursor(handle,angle));
  assert.deepEqual(cursors(0),['ew','nwse','ns','nesw']);
  assert.deepEqual(cursors(45),['nwse','ns','nesw','ew']);
  assert.deepEqual(cursors(90),['ns','nesw','ew','nwse']);
  assert.deepEqual(cursors(-45),['nesw','ew','nwse','ns']);
  assert.deepEqual(cursors(20),cursors(0));
  assert.deepEqual(cursors(30),cursors(45));
  assert.equal(handleCursor('w',180),'ew');
  assert.equal(handleCursor('nw',0),'nwse');
});

const A4W=595.28,A4H=841.89;
const plainScore=(id,props)=>({id,kind:'score',sourcePage:0,assetId:'a',nativeWidth:150,nativeHeight:200,
  x:0,y:0,w:150,h:200,angle:0,crop:{x:0,y:0,w:150,h:200},...props});
const stamp=(id,x,y,props)=>({id,kind:'part',parentId:null,x,y,text:'A',size:18,stampStyle:'outline',notation:'letters',...props});

test('limitResize는 비율 유지 모서리 확대를 내용 영역 경계에서 멈춘다',async()=>{
  const {limitResize,itemBounds}=await import('../domain/editor.mjs');
  const piece=plainScore('s',{x:400,y:600});
  const result=limitResize(piece,undefined,to=>resizeScore(piece,'se',to,true),{x:550,y:800},{x:700,y:900});
  const box=itemBounds(result);
  assert.ok(box.right<=A4W+1e-6 && box.bottom<=A4H+1e-6,JSON.stringify(box));
  assert.ok(result.w>150);
  assert.ok(Math.abs(result.w/result.h-150/200)<1e-6);
});

test('이미 넘친 악보는 넘친 방향으로만 막히고 다른 방향 조절은 허용한다',async()=>{
  const {limitResize}=await import('../domain/editor.mjs');
  const piece=plainScore('s',{x:500,y:100});
  const result=limitResize(piece,undefined,to=>resizeScore(piece,'sw',to,false),{x:500,y:300},{x:400,y:400});
  assert.ok(Math.abs(result.x+result.w-650)<1e-6);
  assert.ok(Math.abs(result.x-400)<1e-6);
});

test('자유 조절은 넘친 축만 멈추고 다른 축은 끝까지 따른다',async()=>{
  const {limitResize}=await import('../domain/editor.mjs');
  const piece=plainScore('s',{x:400,y:100});
  const result=limitResize(piece,undefined,to=>resizeScore(piece,'se',to,false),{x:550,y:300},{x:800,y:500});
  assert.ok(Math.abs(result.x+result.w-A4W)<1e-3);
  assert.ok(Math.abs(result.y+result.h-500)<1e-6);
});

test('회전한 악보도 실제 모서리로 판정한다',async()=>{
  const {limitResize,itemBounds}=await import('../domain/editor.mjs');
  const piece=plainScore('s',{x:350,y:300,angle:30});
  const from=pagePoint(piece,{x:150,y:200});
  const result=limitResize(piece,undefined,to=>resizeScore(piece,'se',to,true),from,{x:900,y:900});
  assert.ok(itemBounds(result).right<=A4W+1e-6);
  assert.ok(result.w>150);
});

test('limitResize는 가림 상자와 Shift 자르기 복원에도 쓰인다',async()=>{
  const {limitResize,itemBounds}=await import('../domain/editor.mjs');
  const mask={id:'m',kind:'mask',x:500,y:700,w:50,h:50};
  const grown=limitResize(mask,undefined,to=>resizeMask(mask,undefined,'se',to),{x:550,y:750},{x:800,y:1000});
  assert.ok(grown.x+grown.w<=A4W+1e-6 && grown.y+grown.h<=A4H+1e-6);
  const cropped=plainScore('c',{nativeWidth:200,x:480,y:100,w:100,crop:{x:0,y:0,w:100,h:200}});
  const restored=limitResize(cropped,undefined,to=>cropScoreHandle(cropped,'e',to),{x:580,y:200},{x:700,y:200});
  const box=itemBounds(restored);
  assert.ok(box.right<=A4W+1e-6 && box.right>580);
});

test('선택한 객체끼리 왼쪽 정렬은 가장 왼쪽 경계에, 가로 가운데 정렬은 전체 가운데에 맞춘다',async()=>{
  const {alignItems,itemBounds}=await import('../domain/editor.mjs');
  const stamps=[stamp('a',50,100),stamp('b',80,150),stamp('c',120,200,{text:'C'})];
  const ids=new Set(['a','b','c']);
  const left=alignItems(stamps,ids,'left','selection',{top:0,bottom:A4H},measureText).items;
  const lefts=left.map(item=>itemBounds(item,undefined,measureText).left);
  assert.ok(lefts.every(value=>Math.abs(value-lefts[0])<1e-9));
  assert.ok(Math.abs(lefts[0]-itemBounds(stamps[0],undefined,measureText).left)<1e-9);
  assert.deepEqual(left.map(item=>item.y),[100,150,200]);
  const before=stamps.map(item=>itemBounds(item,undefined,measureText));
  const middle=(Math.min(...before.map(b=>b.left))+Math.max(...before.map(b=>b.right)))/2;
  const centered=alignItems(stamps,ids,'hcenter','selection',{top:0,bottom:A4H},measureText).items;
  for(const item of centered){
    const b=itemBounds(item,undefined,measureText);
    assert.ok(Math.abs((b.left+b.right)/2-middle)<1e-9);
  }
});

test('페이지 위쪽 정렬은 사용 가능 영역 위에 붙이고 묶음의 상대 위치를 유지한다',async()=>{
  const {alignItems,itemBounds}=await import('../domain/editor.mjs');
  const pieces=[plainScore('s1',{x:40,y:300,w:150,h:200}),plainScore('s2',{x:250,y:350,w:150,h:200})];
  const result=alignItems(pieces,new Set(['s1','s2']),'top','page',{top:80,bottom:A4H},measureText).items;
  assert.ok(Math.abs(Math.min(...result.map(item=>itemBounds(item).top))-80)<1e-9);
  assert.ok(Math.abs((result[1].y-result[0].y)-50)<1e-9);
  assert.deepEqual(result.map(item=>item.x),[40,250]);
  const centered=alignItems(pieces,new Set(['s1','s2']),'hcenter','page',{top:80,bottom:A4H},measureText).items;
  const boxes=centered.map(item=>itemBounds(item));
  assert.ok(Math.abs((Math.min(...boxes.map(b=>b.left))+Math.max(...boxes.map(b=>b.right)))/2-A4W/2)<1e-9);
});

test('연결 도장은 부모가 선택되면 따라가고, 아니면 스스로 정렬한다',async()=>{
  const {alignItems,itemBounds}=await import('../domain/editor.mjs');
  const parent=plainScore('s',{nativeWidth:100,nativeHeight:100,x:200,y:200,w:100,h:100,crop:{x:0,y:0,w:100,h:100}});
  const child=stamp('p',0,0,{parentId:'s',anchor:{x:30,y:20}});
  const free=stamp('q',60,500);
  const items=[parent,child,free];
  const followed=alignItems(items,new Set(['s','p','q']),'left','selection',{top:0,bottom:A4H},measureText).items;
  assert.deepEqual(followed[1],child);
  const own=alignItems(items,new Set(['p','q']),'left','selection',{top:0,bottom:A4H},measureText).items;
  assert.notDeepEqual(own[1].anchor,child.anchor);
  assert.ok(Math.abs(itemBounds(own[1],parent,measureText).left-itemBounds(free,undefined,measureText).left)<1e-9);
  assert.deepEqual(own[0],parent);
});

test('사용 가능 영역보다 큰 묶음은 세로 정렬을 거부하고 가로 정렬은 한다',async()=>{
  const {alignItems}=await import('../domain/editor.mjs');
  const pieces=[plainScore('s1',{x:40,y:100,h:300}),plainScore('s2',{x:40,y:450,h:300})];
  const ids=new Set(['s1','s2']);
  assert.deepEqual(alignItems(pieces,ids,'top','page',{top:200,bottom:A4H},measureText),
    {error:'송폼·키 영역을 피해 놓을 공간보다 큽니다. 크기를 줄인 뒤 정렬하세요.'});
  assert.ok(alignItems(pieces,ids,'left','page',{top:200,bottom:A4H},measureText).items);
});

test('범위 선택은 악보를 완전히 담을 때만, 도장은 겹치면 고른다',async()=>{
  const {marqueeSelection}=await import('../domain/editor.mjs');
  const inside=plainScore('in',{x:100,y:100,w:100,h:100});
  const partial=plainScore('part',{x:250,y:100,w:100,h:100});
  const touched=stamp('st',290,280);
  const away=stamp('far',500,700);
  const hits=marqueeSelection([inside,partial,touched,away],{left:90,top:90,right:300,bottom:290},measureText);
  assert.deepEqual([...hits].sort(),['in','st']);
});

test('limitResize는 악보에 연결된 바깥 객체도 내용 영역 안에 둔다',async()=>{
  const {limitResize,itemBounds}=await import('../domain/editor.mjs');
  const piece=plainScore('s',{x:100,y:100});
  const badge=stamp('b',0,0,{parentId:'s',anchor:{x:-80,y:0}});
  const measure=()=>({width:12,actualBoundingBoxLeft:0,actualBoundingBoxRight:12,actualBoundingBoxAscent:13,actualBoundingBoxDescent:0});
  const result=limitResize(piece,undefined,to=>resizeScore(piece,'se',to,true),{x:250,y:300},{x:450,y:566},measure,[badge]);
  assert.ok(itemBounds(badge,result,measure).left>=-1e-6,JSON.stringify(itemBounds(badge,result,measure)));
  assert.ok(result.w>150);
});

test('snapAngle은 직선을 15도 단위 방향으로 맞추고 끝점을 그 방향에 투영한다',async()=>{
  const {snapAngle}=await import('../domain/editor.mjs');
  const near=(a,b)=>assert.ok(Math.abs(a.x-b.x)<1e-9 && Math.abs(a.y-b.y)<1e-9,JSON.stringify([a,b]));
  near(snapAngle({x:0,y:0},{x:100,y:6}),{x:100,y:0});
  near(snapAngle({x:10,y:10},{x:13,y:-90}),{x:10,y:-90});
  const diagonal=snapAngle({x:0,y:0},{x:100,y:90});
  near(diagonal,{x:95,y:95});
  const fifteen=snapAngle({x:0,y:0},{x:100,y:30});
  assert.ok(Math.abs(Math.atan2(fifteen.y,fifteen.x)*180/Math.PI-15)<1e-9);
  near(snapAngle({x:5,y:5},{x:5,y:5}),{x:5,y:5});
});

test('constrainAxis는 더 많이 움직인 축으로만 이동을 남긴다',async()=>{
  const {constrainAxis}=await import('../domain/editor.mjs');
  assert.deepEqual(constrainAxis({x:10,y:10},{x:60,y:30}),{x:60,y:10});
  assert.deepEqual(constrainAxis({x:10,y:10},{x:20,y:-50}),{x:10,y:-50});
});

test('placementOrigin은 텍스트 첫 줄의 세로 가운데와 도장의 가운데를 클릭점에 맞춘다',async()=>{
  const {placementOrigin}=await import('../domain/editor.mjs');
  assert.deepEqual(placementOrigin('text',{x:100,y:200},16),{x:100,y:190});
  // 도장 폭은 높이(1.5×크기)와 글자 폭+여백 중 큰 값이다.
  assert.deepEqual(placementOrigin('part',{x:100,y:200},20,10),{x:85,y:185});
  assert.deepEqual(placementOrigin('part',{x:100,y:200},20,40),{x:74,y:185});
  assert.deepEqual(placementOrigin('pen',{x:100,y:200},20),{x:100,y:200});
});

test('stampPoints는 클릭만 한 기호를 클릭점 가운데에 놓고 끌면 시작점부터 그린다',()=>{
  const center=points=>{
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    return [(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2];
  };
  for (const kind of ['slash','cross','arrow']) assert.deepEqual(center(stampPoints(kind,{x:50,y:60},{x:51,y:61})),[50,60],kind);
  // 끈 슬래시는 방향과 관계없이 누른 점에서 시작한다.
  assert.deepEqual(stampPoints('slash',{x:50,y:60},{x:70,y:90}),[[50,60],[70,90]]);
  assert.deepEqual(stampPoints('slash',{x:50,y:60},{x:30,y:40}),[[50,60],[30,40]]);
  // 한 번 끌기 시작하면 시작점 가까이 돌아와도 기본 크기로 바꾸지 않는다.
  assert.deepEqual(stampPoints('slash',{x:50,y:60},{x:51,y:61},false),[[50,60],[51,61]]);
  assert.deepEqual(stampPoints('arrow',{x:50,y:60},{x:51,y:60},false).slice(0,2),[[50,60],[51,60]]);
  // X 표시는 범위 기호라 클릭 판정을 좌표로 한다. 조금 흔들려도 클릭점 가운데에 놓는다.
  assert.deepEqual(center(stampPoints('cross',{x:50,y:60},{x:52,y:61})),[50,60]);
  assert.deepEqual(stampPoints('arrow',{x:50,y:60},{x:90,y:60}).slice(0,2),[[50,60],[90,60]]);
});

test('sharedProperties는 고른 마킹 모두에 있는 속성 키만 돌려준다',()=>{
  const keys=kinds=>[...sharedProperties(kinds.map(kind=>({kind})))].sort();
  assert.deepEqual(keys(['text','text']),['align','bold','boxFill','boxStroke','color','font','fontSize','italic','opacity','valign']);
  assert.deepEqual(keys(['text','part']),['color','fontSize','opacity']);
  // 글자 크기와 선 굵기는 다른 속성이라 함께 고르면 크기를 편집하지 않는다.
  assert.deepEqual(keys(['text','pen']),['color','opacity']);
  assert.deepEqual(keys(['part','part']),['color','fontSize','notation','opacity','partText','stampStyle']);
  assert.deepEqual(keys(['pen','highlight','line']),['color','opacity','strokeWidth']);
  assert.deepEqual(keys(['mask','text']),['color','opacity']);
  assert.deepEqual(keys([]),[]);
});

test('텍스트 경계 측정은 줄마다 줄 시작 위치를 함께 받는다',()=>{
  const calls=[];
  const item={id:'t',kind:'text',x:10,y:10,size:10,text:'ab\n\ncd',formats:[{from:4,to:6,bold:true}]};
  itemBounds(item,undefined,(target,line,start)=>{calls.push([line,start]);return measureText();});
  assert.deepEqual(calls,[['ab',0],['cd',4]],'빈 줄은 재지 않고 둘째 줄은 글자 위치 4에서 시작한다');
});

const reorderIt=(id,parentId)=>({id,parentId});
const reorderOrder=(items)=>items.map(item=>item.id).join();

test('reorderItems는 선택한 객체만 움직이고 부모는 자식 위치를 따라가며 보정한다',()=>{
  const list=[reorderIt('A'),reorderIt('a1','A'),reorderIt('a2','A'),reorderIt('B'),reorderIt('b1','B'),reorderIt('C')];
  assert.equal(reorderOrder(reorderItems(list,['A'],'forward')),'B,A,a1,a2,b1,C');
  assert.equal(reorderOrder(reorderItems(list,['A'],'front')),'B,b1,C,A,a1,a2');
  assert.equal(reorderOrder(reorderItems(list,['C'],'backward')),'A,a1,a2,B,C,b1');
  assert.equal(reorderOrder(reorderItems(list,['C'],'back')),'C,A,a1,a2,B,b1');
  assert.equal(reorderOrder(reorderItems([reorderIt('A'),reorderIt('t','A'),reorderIt('B')],['A'],'forward')),'B,A,t');
  assert.equal(reorderOrder(reorderItems([reorderIt('A'),reorderIt('B'),reorderIt('t','A')],['A'],'front')),'B,A,t');
});

test('reorderItems는 새 마킹이 맨 뒤에 붙은 배열에서 자식을 건드리지 않는다',()=>{
  const list=[reorderIt('A'),reorderIt('B'),reorderIt('t','A')];
  assert.equal(reorderItems(list,['t'],'front'),list);
  assert.equal(reorderItems(list,['t'],'forward'),list);
  assert.equal(reorderOrder(reorderItems(list,['t'],'backward')),'A,t,B');
  assert.equal(reorderOrder(reorderItems(list,['t'],'back')),'A,t,B');
  assert.equal(reorderOrder(reorderItems(list,['B'],'front')),'A,t,B');
  const pen=[reorderIt('A'),reorderIt('pen'),reorderIt('t','A')];
  assert.equal(reorderOrder(reorderItems(pen,['pen'],'front')),'A,t,pen');
});

test('reorderItems는 여러 객체의 상대 순서를 유지한 채 서로 넘지 않고 함께 옮긴다',()=>{
  const list=['A','B','C','D'].map(id=>({id}));
  const order=(items)=>items.map(item=>item.id).join('');
  assert.equal(order(reorderItems(list,['A','C'],'forward')),'BADC');
  assert.equal(order(reorderItems(list,['B','C'],'forward')),'ADBC');
  assert.equal(order(reorderItems(list,['B','D'],'backward')),'BADC');
  assert.equal(order(reorderItems(list,['A','C'],'front')),'BDAC');
  assert.equal(order(reorderItems(list,['B','D'],'back')),'BDAC');
});

test('reorderItems는 자식이 부모 아래로 내려가지 않게 한다',()=>{
  const list=[reorderIt('A'),reorderIt('a1','A'),reorderIt('a2','A'),reorderIt('B'),reorderIt('b1','B')];
  assert.equal(reorderOrder(reorderItems(list,['a1'],'forward')),'A,a2,a1,B,b1');
  assert.equal(reorderOrder(reorderItems(list,['a2'],'backward')),'A,a2,a1,B,b1');
  assert.equal(reorderItems(list,['a1'],'backward'),list,'맨 아래 자식은 부모 아래로 내려가지 않는다');
  assert.equal(reorderItems(list,['b1'],'back'),list);
  assert.equal(reorderOrder(reorderItems(list,['a1','a2'],'back')),'A,a1,a2,B,b1');
});

test('reorderItems는 바뀐 것이 없으면 원래 배열을 돌려준다',()=>{
  const list=['A','B','C'].map(id=>({id}));
  assert.equal(reorderItems(list,['C'],'front'),list);
  assert.equal(reorderItems(list,['C'],'forward'),list);
  assert.equal(reorderItems(list,['A'],'backward'),list);
  assert.equal(reorderItems(list,['A'],'back'),list);
  assert.equal(reorderItems(list,['A','B','C'],'forward'),list);
  assert.equal(reorderItems(list,[],'front'),list);
  const own=[reorderIt('A'),reorderIt('t','A')];
  assert.equal(reorderItems(own,['A'],'front'),own,'자신의 자식만 위에 있으면 앞으로 보내도 그대로다');
});

// 글자 폭이 10인 측정이다. 줄바꿈 조각은 pieces로 받는다.
const tenPerChar=(item,line,start,pieces)=>({width:[...(pieces?pieces.map(piece=>piece.text).join(''):line)].length*10,
  actualBoundingBoxLeft:0,actualBoundingBoxRight:[...line].length*10,actualBoundingBoxAscent:10,actualBoundingBoxDescent:2});
const pieceWidth=piece=>[...piece.text].length*10;

test('textLines는 width가 있는 텍스트만 줄바꿈하고 머리글 라벨은 다시 나누지 않는다',()=>{
  const lines=item=>textLines(item,pieceWidth).map(({pieces})=>pieces.map(piece=>piece.text).join(''));
  assert.deepEqual(lines({text:'aa bb cc'}),['aa bb cc']);
  assert.deepEqual(lines({text:'aa bb cc',width:50}),['aa bb','cc']);
  const [label]=pageLabels({form:'aa bb',headerLayout:{x:0,y:0,w:1000}},text=>text.length*10);
  assert.equal(label.width,1000);
  assert.deepEqual(lines({...label,width:10}),['aa bb'],'라벨은 너비가 좁아도 이미 나눈 줄을 그대로 쓴다');
});

test('textBoxGeometry는 내용 영역과 사방 size/4를 넓힌 상자를 계산한다',()=>{
  const item={x:100,y:50,size:20};
  assert.deepEqual(textBoxGeometry(item,[30,80]),{content:{x:100,y:50,width:80,height:50},box:{x:95,y:45,width:90,height:60},textOffset:0});
  assert.equal(textBoxGeometry({...item,width:200},[30,80]).content.width,200,'width가 있으면 그 값이 상자 너비다');
});

test('textBoxGeometry의 height는 최소 높이이고 valign은 글자 블록 시작 위치를 정한다',()=>{
  const item={x:100,y:50,size:20,height:100};
  const geometry=extra=>textBoxGeometry({...item,...extra},[30,80]);
  assert.deepEqual(geometry({}).content,{x:100,y:50,width:80,height:100});
  assert.deepEqual(geometry({}).box,{x:95,y:45,width:90,height:110},'틀은 내용 영역에 사방 size/4를 더한다');
  assert.equal(geometry({}).textOffset,0,'기본 세로 정렬은 위다');
  assert.equal(geometry({valign:'top'}).textOffset,0);
  assert.equal(geometry({valign:'middle'}).textOffset,25,'(내용 높이 100 - 줄 높이 50) / 2');
  assert.equal(geometry({valign:'bottom'}).textOffset,50);
  assert.equal(geometry({height:30,valign:'bottom'}).content.height,50,'글이 height를 넘으면 상자가 자란다');
  assert.equal(geometry({height:30,valign:'bottom'}).textOffset,0);
  assert.equal(geometry({height:null}).content.height,50);
});

test('isBoxText는 width·height·상자 색 중 하나가 있는 텍스트다',()=>{
  assert.equal(isBoxText({}),false);
  for (const extra of [{width:50},{height:30},{boxFill:'#fff'},{boxStroke:'#000'}]) assert.equal(isBoxText(extra),true,JSON.stringify(extra));
  assert.equal(isBoxText({width:null,height:null}),false);
  assert.equal(isBoxText({width:50,prewrapped:true}),false,'송폼·키 라벨은 상자가 아니다');
});

test('고정 너비 텍스트의 경계는 줄바꿈과 정렬 상자를 따르고, 상자 색이 있으면 테두리 바깥까지 넓다',()=>{
  const base={id:'t',kind:'text',x:100,y:50,size:20,text:'aa bb cc',width:50};
  const bounds=item=>itemBounds(item,undefined,tenPerChar);
  assert.deepEqual(bounds(base),{left:95,right:155,top:45,bottom:105},'상자 텍스트는 상자 색이 없어도 틀이 경계다');
  assert.deepEqual(bounds({...base,boxFill:'#ffffff'}),{left:94.5,right:155.5,top:44.5,bottom:105.5});
  assert.deepEqual(bounds({...base,boxStroke:'#000000'}),bounds({...base,boxFill:'#ffffff'}));
  assert.equal(bounds({...base,width:undefined}).right,180,'자동 너비는 가장 긴 줄 폭이다');
  assert.equal(bounds({...base,width:undefined,boxFill:'#fff'}).right,185.5);
  assert.equal(itemBounds(base,undefined,()=>undefined),undefined,'잴 수 없으면 경계도 없다');
});

test('높이와 세로 정렬은 글자 위치와 틀 경계에 반영된다',()=>{
  const base={id:'t',kind:'text',x:100,y:50,size:20,text:'aa',height:120,valign:'bottom'};
  const bounds=item=>itemBounds(item,undefined,tenPerChar);
  assert.deepEqual(bounds({...base,valign:'top'}),{left:95,right:125,top:45,bottom:175},'틀은 높이 120에 사방 5');
  const bottom=bounds(base);
  assert.deepEqual([bottom.top,bottom.bottom],[45,175],'세로 정렬은 틀을 바꾸지 않는다');
  assert.equal(bounds({...base,height:undefined,boxFill:'#fff'}).bottom,80.5,'height가 없으면 한 줄 높이에 테두리 절반을 더한다');
});

test('resizeTextBox는 틀 가장자리를 끌어 내용 너비·높이를 정하고 글자보다 작아지지 않는다',()=>{
  const item={id:'t',kind:'text',x:100,y:50,size:20,text:'aa bb cc'};
  const layout={content:{x:100,y:50,width:80,height:25},box:{x:95,y:45,width:90,height:35}};
  const lines=candidate=>Math.max(1,Math.ceil(80/Math.max(candidate.width??80,1)));
  const resize=(handle,to,from=layout)=>resizeTextBox(item,undefined,handle,to,from,lines);
  const east=resize('e',{x:300,y:0});
  assert.equal(east.width,195,'e: 틀 오른쪽 끝 300 -> 내용 오른쪽 295 - 100');
  assert.equal(east.height,undefined,'변 가운데 e는 높이를 건드리지 않는다');
  const west=resize('w',{x:55,y:0});
  assert.deepEqual([west.x,west.width],[60,120],'w는 오른쪽 끝(180)을 고정한다');
  assert.equal(resize('w',{x:400,y:0}).width,20,'최소 내용 너비는 글자 크기다');
  const south=resize('s',{x:0,y:200});
  assert.deepEqual([south.y,south.height],[50,145],'s: 틀 아래 200 -> 내용 아래 195 - 50');
  assert.equal(south.width,undefined,'n·s는 자동 너비를 고정하지 않는다');
  const north=resize('n',{x:0,y:20});
  assert.deepEqual([north.y,north.height],[25,50],'n은 아래 변(내용 아래 75)을 고정한다');
  assert.equal(resize('s',{x:0,y:0}).height,25,'최소 내용 높이는 줄 높이다');
  const corner=resize('se',{x:300,y:200});
  assert.deepEqual([corner.width,corner.height],[195,145]);
  const narrow=resize('se',{x:100,y:200});
  assert.equal(narrow.width,20);
  assert.equal(narrow.height,145,'너비가 줄어 줄이 늘어도 요청 높이가 더 크면 그대로다');
  assert.equal(resize('se',{x:100,y:0}).height,100,'너비 20이면 네 줄(80/20)이라 최소 높이 4*25=100');
});

test('MARK_PROPERTIES.text에 boxStroke·boxFill이 있다',()=>{
  const shared=sharedProperties([{kind:'text'},{kind:'text'}]);
  assert.ok(shared.has('boxStroke')&&shared.has('boxFill'));
  assert.ok(!sharedProperties([{kind:'text'},{kind:'pen'}]).has('boxFill'));
});

test('switchParent는 텍스트 높이도 너비와 같은 비율로 바꾼다',()=>{
  const scaled={...score,angle:0,crop:{x:0,y:0,w:100,h:80},w:200,h:160};
  const moved=switchParent({id:'t',kind:'text',x:10,y:10,size:10,width:60,height:40,text:'가'},undefined,scaled);
  assert.ok(Math.abs(moved.height/40-moved.size/10)<1e-9);
});

test('switchParent는 텍스트 너비도 글자 크기와 같은 비율로 바꿔 줄바꿈이 유지된다',()=>{
  const scaled={...score,angle:0,crop:{x:0,y:0,w:100,h:80},w:200,h:160};
  const moved=switchParent({id:'t',kind:'text',x:10,y:10,size:10,width:60,text:'가'},undefined,scaled);
  assert.equal(moved.size/10,moved.width/60);
  assert.notEqual(moved.width,60);
});
