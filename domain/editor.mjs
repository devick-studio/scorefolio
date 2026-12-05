import { A4, alignedLineOffsets, hasTextBox, inversePoint, isBoxText, itemMatrix, markingScale, markStyle, partStampLayout, sourceCrop, strokePoints, textBoxGeometry, textLines, TEXT_BOX_BORDER, transformPoint } from './geometry.mjs';
import {defaultPlacement} from './document.mjs';

export { markingScale } from './geometry.mjs';

const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const points=(item,convert)=>item.points.map(([x,y])=>{
  const p=convert({x,y});
  return [p.x,p.y];
});

export function localPoint(score,point,item) {
  return score ? inversePoint(itemMatrix(score,item),point.x,point.y) : point;
}

export function pagePoint(score,point,item) {
  return score ? transformPoint(itemMatrix(score,item),point.x,point.y) : point;
}

export function scoreAt(items,point,proximity=0,pageHeight=A4.height) {
  let nearest, best=Infinity;
  for (let i=items.length-1;i>=0;i--) {
    const item=items[i];
    if (item.kind!=='score') continue;
    const p=localPoint(item,point);
    const {x,y,w,h}=sourceCrop(item);
    if (p.x>=x-1e-7 && p.y>=y-1e-7 && p.x<=x+w+1e-7 && p.y<=y+h+1e-7) return item;
    if (proximity<=0) continue;
    const dx=Math.max(x-p.x,p.x-x-w,0)*item.w/w;
    const dy=Math.max(y-p.y,p.y-y-h,0)*item.h/h;
    const distance=Math.hypot(dx,dy);
    if (distance<=proximity && distance<best && scoreOverlapsPage(item,pageHeight)) {
      best=distance;
      nearest=item;
    }
  }
  return nearest;
}

function applyCrop(score,left,top,right,bottom) {
  const {x,y,w,h}=sourceCrop(score);
  if (left===x && top===y && right===x+w && bottom===y+h) return score;
  const width=(right-left)*score.w/w;
  const height=(bottom-top)*score.h/h;
  // 자르거나 가려진 영역을 복원해도 원본 픽셀의 페이지 위치를 보존한다.
  const center=pagePoint(score,{x:(left+right)/2,y:(top+bottom)/2});
  return {...score,x:center.x-width/2,y:center.y-height/2,w:width,h:height,
    crop:{x:left,y:top,w:right-left,h:bottom-top}};
}

export function cropScore(score,from,to) {
  const first=localPoint(score,from);
  const last=localPoint(score,to);
  const {x,y,w,h}=sourceCrop(score);
  const left=clamp(Math.min(first.x,last.x),x,x+w);
  const right=clamp(Math.max(first.x,last.x),x,x+w);
  const top=clamp(Math.min(first.y,last.y),y,y+h);
  const bottom=clamp(Math.max(first.y,last.y),y,y+h);
  if ((right-left)*score.w/w<4 || (bottom-top)*score.h/h<4) return score;
  return applyCrop(score,left,top,right,bottom);
}

export function cropScoreHandle(score,handle,to) {
  const target=localPoint(score,to);
  const {x,y,w,h}=sourceCrop(score);
  const minWidth=Math.min(w,4*w/score.w);
  const minHeight=Math.min(h,4*h/score.h);
  const left=handle.includes('w')?clamp(target.x,0,x+w-minWidth):x;
  const right=handle.includes('e')?clamp(target.x,x+minWidth,score.nativeWidth):x+w;
  const top=handle.includes('n')?clamp(target.y,0,y+h-minHeight):y;
  const bottom=handle.includes('s')?clamp(target.y,y+minHeight,score.nativeHeight):y+h;
  return applyCrop(score,left,top,right,bottom);
}

export function resizeScore(score,handle,to,proportional) {
  const widthSign=handle.includes('e')?1:handle.includes('w')?-1:0;
  const heightSign=handle.includes('s')?1:handle.includes('n')?-1:0;
  const {x,y,w,h}=sourceCrop(score);
  const anchor=pagePoint(score,{x:x+w*(1-widthSign)/2,y:y+h*(1-heightSign)/2});
  const radians=(score.angle || 0)*Math.PI/180;
  const c=Math.cos(radians);
  const s=Math.sin(radians);
  const dx=to.x-anchor.x;
  const dy=to.y-anchor.y;
  let width=widthSign?(dx*c+dy*s)*widthSign:score.w;
  let height=heightSign?(-dx*s+dy*c)*heightSign:score.h;

  if (proportional && widthSign && heightSign) {
    const scale=Math.max((width*score.w+height*score.h)/(score.w**2+score.h**2),4/Math.min(score.w,score.h));
    width=score.w*scale;
    height=score.h*scale;
  } else {
    if (widthSign) width=Math.max(4,width);
    if (heightSign) height=Math.max(4,height);
  }
  const offsetX=width*widthSign/2;
  const offsetY=height*heightSign/2;
  const centerX=anchor.x+offsetX*c-offsetY*s;
  const centerY=anchor.y+offsetX*s+offsetY*c;
  return {...score,x:centerX-width/2,y:centerY-height/2,w:width,h:height};
}

export function resizeMask(item,parent,corner,to) {
  const east=corner.includes('e');
  const south=corner.includes('s');
  const target=localPoint(parent,to,item);
  const min=4/markingScale(parent);
  const right=item.x+item.w;
  const bottom=item.y+item.h;
  const x=east?item.x:Math.min(target.x,right-min);
  const y=south?item.y:Math.min(target.y,bottom-min);
  return {...item,x,y,w:east?Math.max(target.x-x,min):right-x,h:south?Math.max(target.y-y,min):bottom-y};
}

// 텍스트 틀(손잡이가 놓인 바깥 상자)을 끌어 내용 너비·높이를 바꾼다. start는 끌기 시작 때의 textLayout 결과(content·box)이고,
// 손잡이 위치 to는 틀 가장자리다. 반대쪽 가장자리를 고정하고, 내용 너비는 글자 크기, 내용 높이는 그 너비에서의 줄 높이 아래로 줄지 않는다.
// countLines(후보)는 후보 마킹의 줄 수다. e·w만 끌면 높이는 그대로 두고 n·s만 끌면 너비는 그대로 둔다.
export function resizeTextBox(item,parent,handle,to,start,countLines) {
  const target=localPoint(parent,to,item);
  const size=markStyle(item).size,pad=size*0.25;
  let {x:left,y:top}=start.box;
  let right=left+start.box.width,bottom=top+start.box.height;
  if (handle.includes('e')) right=Math.max(target.x,left+size+2*pad);
  if (handle.includes('w')) left=Math.min(target.x,right-size-2*pad);
  const next={...item};
  if (handle.includes('e') || handle.includes('w')) Object.assign(next,{x:left+pad,width:right-left-2*pad});
  if (handle.includes('n') || handle.includes('s')) {
    const minHeight=countLines(next)*size*1.25;
    if (handle.includes('s')) bottom=Math.max(target.y,top+2*pad+minHeight);
    if (handle.includes('n')) top=Math.min(target.y,bottom-2*pad-minHeight);
    Object.assign(next,{y:top+pad,height:bottom-top-2*pad});
  }
  return next;
}

export function restoreScore(score,area=0,pageHeight) {
  const {nativeWidth,nativeHeight}=score;
  return {...score,...defaultPlacement(nativeWidth,nativeHeight,area,pageHeight),angle:0,
    crop:{x:0,y:0,w:nativeWidth,h:nativeHeight}};
}

export function scoreOverlapsPage(score,fullHeight=A4.height) {
  const pageWidth=A4.width/2;
  const pageHeight=fullHeight/2;
  // w와 h는 원본 크기가 아닌 자르기 영역의 표시 크기다.
  const width=score.w/2;
  const height=score.h/2;
  const dx=score.x+width-pageWidth;
  const dy=score.y+height-pageHeight;
  const radians=(score.angle || 0)*Math.PI/180;
  const c=Math.cos(radians);
  const s=Math.sin(radians);
  const cos=Math.abs(c);
  const sin=Math.abs(s);
  // 네 축에서 실제로 겹쳐야 하며, 경계 접촉 시 생기는 반올림 오차는 제외한다.
  const overlaps=(distance,extent)=>Math.abs(distance)<extent-2*Number.EPSILON*extent;
  return overlaps(dx,pageWidth+cos*width+sin*height) &&
    overlaps(dy,pageHeight+sin*width+cos*height) &&
    overlaps(dx*c+dy*s,width+pageWidth*cos+pageHeight*sin) &&
    overlaps(-dx*s+dy*c,height+pageWidth*sin+pageHeight*cos);
}

export function canChangeParent(item,score) {
  if (!score || !['text','mask','part'].includes(item.kind)) return true;
  const [a,b,c,d]=itemMatrix(score,item);
  const tolerance=Math.max(Math.abs(a),Math.abs(b),Math.abs(c),Math.abs(d))*1e-7;
  const zero=value=>Math.abs(value)<=tolerance;
  const unrotated=zero(b) && zero(c);
  if (item.kind==='mask') return unrotated || (zero(a) && zero(d));
  // 새로 연결하는 마킹은 기준점을 두어 비균등 배율도 보정할 수 있다.
  return unrotated && a>0 && d>0 && (!item.parentId || zero(a-d));
}

export function switchParent(item,previous,next) {
  if (item.parentId===(next?.id ?? null)) return item;
  const converted={...item,parentId:next?.id ?? null};
  delete converted.anchor;
  delete converted.scoreSpace;
  if (next && (item.kind==='mask' || item.kind==='highlight')) converted.scoreSpace=true;
  if (next) {
    const point=item.points?.length?{x:item.points[0][0],y:item.points[0][1]}:item;
    converted.anchor=localPoint(next,pagePoint(previous,point,item));
  }
  const convert=point=>localPoint(next,pagePoint(previous,point,item),converted);
  const size=item.kind==='mask'?item.size:markStyle(item).size;
  if (size!==undefined) converted.size=size*markingScale(previous)/markingScale(next);
  // 텍스트 상자 너비·높이는 글자 크기와 같은 좌표계라 같은 비율로 바꿔야 줄바꿈이 유지된다.
  for (const key of ['width','height']) if (item[key]>0) converted[key]=item[key]*markingScale(previous)/markingScale(next);
  if (item.points?.length) {
    converted.points=points(item,convert);
    return converted;
  }
  if (['line','pen','highlight'].includes(item.kind)) {
    const [[x,y],[endX,endY]]=strokePoints(item);
    const start=convert({x,y}),end=convert({x:endX,y:endY});
    return {...converted,...start,w:end.x-start.x,h:end.y-start.y};
  }
  if (item.kind==='mask') {
    const xs=[item.x,item.x+item.w];
    const ys=[item.y,item.y+item.h];
    const corners=xs.flatMap(x=>ys.map(y=>convert({x,y})));
    const left=Math.min(...corners.map(point=>point.x));
    const top=Math.min(...corners.map(point=>point.y));
    const right=Math.max(...corners.map(point=>point.x));
    const bottom=Math.max(...corners.map(point=>point.y));
    return {...converted,x:left,y:top,w:right-left,h:bottom-top};
  }
  return {...converted,...convert(item)};
}

export function moveItem(item,parent,from,to) {
  const first=localPoint(parent,from);
  const last=localPoint(parent,to);
  const dx=last.x-first.x;
  const dy=last.y-first.y;
  const translate=({x,y})=>({x:x+dx,y:y+dy});
  if (item.anchor) return {...item,anchor:translate(item.anchor)};
  if (item.points?.length) return {...item,points:points(item,translate)};
  return {...item,...translate(item)};
}

function extendMoveBounds(bounds,item,parent,measureText) {
  const matrix=item.kind==='score'?itemMatrix(item):parent?itemMatrix(parent,item):[1,0,0,1,0,0];
  function include(x,y,padX=0,padY=0) {
    const p=transformPoint(matrix,x,y);
    bounds.left=Math.min(bounds.left,p.x-padX);
    bounds.right=Math.max(bounds.right,p.x+padX);
    bounds.top=Math.min(bounds.top,p.y-padY);
    bounds.bottom=Math.max(bounds.bottom,p.y+padY);
  }
  function includeBox(left,top,right,bottom) {
    include(left,top);
    include(right,top);
    include(right,bottom);
    include(left,bottom);
  }
  function includeText(x,baseline,metrics) {
    includeBox(x-Math.max(0,metrics.actualBoundingBoxLeft),baseline-metrics.actualBoundingBoxAscent,
      x+Math.max(metrics.width,metrics.actualBoundingBoxRight),baseline+metrics.actualBoundingBoxDescent);
  }
  if (item.kind==='score' || item.kind==='mask') {
    const {x,y,w,h}=item.kind==='score'?sourceCrop(item):item;
    includeBox(x,y,x+w,y+h);
  } else if (item.kind==='part') {
    const metrics=measureText?.(item,item.text);
    if (!metrics) return false;
    const {x,y,width,height,strokeWidth,textX,baseline}=partStampLayout(item,metrics.width);
    const half=strokeWidth/2;
    includeBox(x-half,y-half,x+width+half,y+height+half);
    includeText(textX,baseline,metrics);
  } else if (item.kind==='text') {
    const {size}=markStyle(item);
    const text=String(item.text ?? '');
    if (!text.trim()) include(item.x,item.y);
    // 줄바꿈 조각은 start로 찾을 수 없어 pieces를 함께 넘겨 재게 한다. 하나라도 못 재면 경계를 계산하지 않는다.
    let measurable=true;
    const lines=textLines({...item,text},piece=>{
      const metrics=measureText?.(item,piece.text,0,[piece]);
      if (!metrics) measurable=false;
      return metrics?.width ?? 0;
    });
    if (!measurable) return false;
    const measured=lines.map(({start,pieces})=>{
      const line=pieces.map(piece=>piece.text).join('');
      return {line,metrics:line.trim()?measureText?.(item,line,start,pieces):undefined};
    });
    if (measured.some(({line,metrics})=>line.trim() && !metrics)) return false;
    const widths=measured.map(({metrics})=>metrics?.width ?? 0);
    const offsets=item.width>0?alignedLineOffsets(item.align,widths,item.width):widths.map(()=>0);
    const {box,textOffset}=textBoxGeometry({...item,size},widths);
    for (const [index,{metrics}] of measured.entries()) {
      if (metrics) includeText(item.x+offsets[index],item.y+textOffset+size+index*size*1.25,metrics);
    }
    if (isBoxText(item)) {
      const half=hasTextBox(item)?TEXT_BOX_BORDER/2:0;
      includeBox(box.x-half,box.y-half,box.x+box.width+half,box.y+box.height+half);
    }
  } else {
    const [a,b,c,d]=matrix;
    const radius=markStyle(item).size/2;
    const padX=radius*Math.hypot(a,c), padY=radius*Math.hypot(b,d);
    for (const [x,y] of strokePoints(item)) include(x,y,padX,padY);
  }
  return true;
}

export function prepareSelectionMove(items,ids,from,measureText,pageHeight=A4.height) {
  const selection=new Set(ids);
  const byId=new Map(items.map(item=>[item.id,item]));
  const bounds={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity};
  for (const item of items) {
    const parentMoves=selection.has(item.parentId);
    // 함께 이동하는 마킹은 파트 도장만 악보의 자르기 영역 밖에 표시된다.
    if (parentMoves?item.kind!=='part':!selection.has(item.id)) continue;
    if (!extendMoveBounds(bounds,item,byId.get(item.parentId),measureText)) return;
  }
  // 기존에 범위를 넘은 객체는 초과한 방향으로 더 이동하지 않도록 한다.
  const minX=Math.min(0,-bounds.left),maxX=Math.max(0,A4.width-bounds.right);
  const minY=Math.min(0,-bounds.top),maxY=Math.max(0,pageHeight-bounds.bottom);
  function constrain(to) {
    const dx=clamp(to.x-from.x,minX,maxX);
    const dy=clamp(to.y-from.y,minY,maxY);
    return dx || dy?{x:from.x+dx,y:from.y+dy}:from;
  }
  return {
    constrain,
    apply(to) {
      const target=constrain(to);
      if (target===from || !selection.size) return items;
      return items.map(item=>selection.has(item.id) && !selection.has(item.parentId)
        ?moveItem(item,byId.get(item.parentId),from,target):item);
    },
  };
}

// count번째 붙여넣기는 원본에서 9pt씩 누적해 이동해 앞서 붙여넣은 객체와 겹치지 않게 한다.
export function pasteItems(clipboard,items,generate=()=>crypto.randomUUID(),count=1) {
  const ids=new Map(clipboard.items.map(item=>[item.id,generate()]));
  const from={x:0,y:0};
  const to={x:9*count,y:9*count};
  return clipboard.items.map(item=>{
    let copy={...item,id:ids.get(item.id)};
    if (ids.has(item.parentId)) return {...copy,parentId:ids.get(item.parentId)};
    const parent=items.find(other=>other.id===item.parentId);
    if (item.parentId && !parent) copy=switchParent(copy,clipboard.parents?.find(other=>other.id===item.parentId) ?? clipboard.parent);
    return moveItem(copy,parent,from,to);
  });
}

const handleDirections={e:0,se:45,s:90,sw:135,w:180,nw:225,n:270,ne:315};
const handleCursors=['ew','nwse','ns','nesw'];

// 핸들이 가리키는 방향에 악보 회전각을 더해 45도 단위로 맞춘 크기 조절 커서 종류를 돌려준다.
export function handleCursor(handle,angle=0) {
  const steps=Math.round((handleDirections[handle]+angle)/45);
  return handleCursors[((steps%4)+4)%4];
}

// 끌지 않고 클릭만 하면 기본 크기의 기호를 클릭점 가운데에 놓고, 끌면 시작점부터 그린다.
// clicked는 끌지 않고 클릭만 했는지다. 끄는 중에는 호출하는 쪽이 false로 고정해 시작점 근처에서 기본 크기로 되돌아가지 않게 한다.
export function stampPoints(kind,from,to,clicked) {
  const dx=to.x-from.x;
  const dy=to.y-from.y;
  clicked??=Math.abs(dx)<4 && Math.abs(dy)<4;
  if (kind==='cross') {
    const width=Math.abs(dx)<4?14:dx;
    const height=Math.abs(dy)<4?14:dy;
    const x=clicked?from.x-7:from.x,y=clicked?from.y-7:from.y;
    return [[x,y],[x+width,y+height],[x+width/2,y+height/2],[x+width,y],[x,y+height]];
  }
  // 슬래시는 클릭만 하면 기본 크기를 가운데에 놓고, 끌면 누른 점부터 포인터까지 모든 각도로 긋는다.
  if (kind==='slash') return clicked?[[from.x-6,from.y+9],[from.x+6,from.y-9]]:[[from.x,from.y],[to.x,to.y]];
  const start=clicked?[from.x-13.5,from.y]:[from.x,from.y];
  const end=clicked?[from.x+13.5,from.y]:[to.x,to.y];
  const angle=Math.atan2(end[1]-start[1],end[0]-start[0]);
  const length=Math.min(11,Math.hypot(end[0]-start[0],end[1]-start[1])*0.42);
  const tip=turn=>[end[0]-length*Math.cos(angle+turn),end[1]-length*Math.sin(angle+turn)];
  return [start,end,tip(-Math.PI/6),end,tip(Math.PI/6)];
}

export function stampKind(item) {
  if (item?.kind!=='line') return undefined;
  // 기존 기호는 경로만 저장한다. 화살표는 두 번째와 네 번째 점이 같은 끝점이다.
  const path=strokePoints(item);
  if (path.length===2) return 'slash';
  if (path.length===5) {
    const [,tip,,returnToTip]=path;
    return tip[0]===returnToTip[0] && tip[1]===returnToTip[1]?'arrow':'cross';
  }
}

export function editorHistory() {
  const past=[];
  const future=[];
  function replay(from,to,items,direction){
    if(!from.length)return items;
    const step=from.at(-1);
    if(step.onReplay?.(direction)===false&&direction==='redo'){
      future.length=0;
      return items;
    }
    from.pop();
    to.push({items,onReplay:step.onReplay});
    return step.items;
  }
  return {
    get canUndo() { return past.length>0; },
    get canRedo() { return future.length>0; },
    record(items,onReplay) {
      past.push({items,onReplay});
      if (past.length>100) past.shift();
      future.length=0;
    },
    undo(items) {return replay(past,future,items,'undo');},
    redo(items) {return replay(future,past,items,'redo');},
  };
}

// 페이지 높이가 줄었을 때(여백 축소) 아래로 넘친 내용을 위쪽 여유만큼 함께 올린다.
// 악보에 연결된 마킹은 악보 좌표라 악보를 따라간다. 잴 수 없는 객체(글꼴 준비 전)는 경계 계산에서 뺀다.
export function liftIntoPage(items,pageHeight,measureText) {
  const byId=new Map(items.map(item=>[item.id,item]));
  let top=Infinity,bottom=-Infinity;
  for (const item of items) {
    const b=itemBounds(item,byId.get(item.parentId),measureText);
    if (!b) continue;
    top=Math.min(top,b.top);bottom=Math.max(bottom,b.bottom);
  }
  const dy=Math.min(bottom-pageHeight,top);
  if (!(dy>0)) return items;
  return items.map(item=>item.parentId?item:moveItem(item,undefined,{x:0,y:0},{x:0,y:-dy}));
}

// 보이는 모양의 페이지 좌표 경계다. 글꼴이 준비되지 않아 측정할 수 없으면 undefined다.
export function itemBounds(item,parent,measureText) {
  const bounds={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity};
  return extendMoveBounds(bounds,item,parent,measureText)?bounds:undefined;
}

// 끄는 끝점을 from에서 to로 옮기며 apply 결과가 내용 영역을 넘지 않는 가장 먼 지점에서 멈춘다.
// 이동과 같이, 이미 넘친 변은 원래 넘친 만큼까지만 허용한다. 자유 조절은 막힌 뒤 남은 축을 따로 따라간다.
// children은 악보에 연결된 마킹이다. 악보를 키우면 함께 커지거나 밀려나므로 그 외곽도 경계 안에 둔다.
export function limitResize(original,parent,apply,from,to,measureText,children=[],pageHeight=A4.height) {
  // 각 조각이 이미 넘친 만큼은 허용하고 더 넘치지 않게 한다.
  const pieces=item=>[itemBounds(item,parent,measureText),...children.map(child=>itemBounds(child,item,measureText))];
  const before=pieces(original);
  const first=apply(to);
  if (!before[0]) return first;
  const allowed=before.map(b=>b && {left:Math.min(0,b.left),top:Math.min(0,b.top),
    right:Math.max(A4.width,b.right),bottom:Math.max(pageHeight,b.bottom)});
  const tolerance=1e-9;
  function fits(item) {
    return pieces(item).every((b,i)=>!b || !allowed[i] || (b.left>=allowed[i].left-tolerance && b.top>=allowed[i].top-tolerance &&
      b.right<=allowed[i].right+tolerance && b.bottom<=allowed[i].bottom+tolerance));
  }
  if (fits(first)) return first;
  function search(start,end,best) {
    let low=0,high=1,point=start;
    for (let step=0;step<24;step++) {
      const mid=(low+high)/2;
      const candidate={x:start.x+(end.x-start.x)*mid,y:start.y+(end.y-start.y)*mid};
      const result=apply(candidate);
      if (fits(result)) {low=mid;point=candidate;best=result;}
      else high=mid;
    }
    return {point,best};
  }
  let {point,best}=search(from,to,original);
  for (const axis of ['x','y']) {
    const end={...point,[axis]:to[axis]};
    const extended=apply(end);
    if (fits(extended)) ({point,best}={point:end,best:extended});
    else ({point,best}=search(point,end,best));
  }
  return best;
}

// 클릭으로 만드는 마킹의 원점(x,y)이다. 텍스트는 I자 커서처럼 첫 줄(줄 높이 1.25배)의 세로 가운데를,
// 파트 도장은 도장 가운데를 클릭점에 맞춘다. size는 페이지 기준 글자 크기, textWidth는 도장 글자 폭이다.
export function placementOrigin(kind,point,size,textWidth=0) {
  if (kind==='text') return {x:point.x,y:point.y-size*0.625};
  if (kind==='part') return {x:point.x-Math.max(size*1.5,textWidth+size*0.6)/2,y:point.y-size*0.75};
  return {...point};
}

// Shift 직선의 방향 단위(도). 수평·수직·45도에 더해 15도 간격으로 완만한 기울기도 그릴 수 있게 한다.
const SNAP_DEGREES=15;

// 시작점에서 끝점 방향을 가장 가까운 단위 각도로 맞추고, 끝점은 그 방향 위의 가장 가까운 점으로 둔다.
export function snapAngle(from,to,step=SNAP_DEGREES) {
  const dx=to.x-from.x,dy=to.y-from.y;
  if (!dx && !dy) return {...to};
  const unit=step*Math.PI/180;
  const angle=Math.round(Math.atan2(dy,dx)/unit)*unit;
  const cos=Math.round(Math.cos(angle)*1e12)/1e12,sin=Math.round(Math.sin(angle)*1e12)/1e12;
  const length=dx*cos+dy*sin;
  return {x:from.x+length*cos,y:from.y+length*sin};
}

// Shift 이동은 더 많이 움직인 축 하나로만 옮긴다.
export function constrainAxis(from,to) {
  return Math.abs(to.x-from.x)>=Math.abs(to.y-from.y)?{x:to.x,y:from.y}:{x:from.x,y:to.y};
}

const ALIGN_SPACE_ERROR='송폼·키 영역을 피해 놓을 공간보다 큽니다. 크기를 줄인 뒤 정렬하세요.';

// 선택한 객체를 서로(selection) 또는 페이지의 사용 가능 영역(page)에 맞춘다.
// 부모 악보가 함께 선택된 연결 마킹은 악보를 따라가므로 따로 옮기지 않는다.
export function alignItems(items,ids,command,reference,area,measureText) {
  const selection=new Set(ids);
  const byId=new Map(items.map(item=>[item.id,item]));
  const units=[];
  for (const item of items) {
    if (!selection.has(item.id) || selection.has(item.parentId)) continue;
    const bounds=itemBounds(item,byId.get(item.parentId),measureText);
    if (!bounds) return {error:'글꼴을 준비하는 중입니다. 잠시 후 다시 시도하세요.'};
    units.push({item,bounds});
  }
  if (!units.length) return {items};
  const group={left:Math.min(...units.map(u=>u.bounds.left)),top:Math.min(...units.map(u=>u.bounds.top)),
    right:Math.max(...units.map(u=>u.bounds.right)),bottom:Math.max(...units.map(u=>u.bounds.bottom))};
  const vertical=['top','vcenter','bottom'].includes(command);
  const target=reference==='page'?{left:0,right:A4.width,top:area.top,bottom:area.bottom}:group;
  if (reference==='page' && vertical && group.bottom-group.top>area.bottom-area.top) return {error:ALIGN_SPACE_ERROR};
  function offset(b) {
    if (command==='left') return {x:target.left-b.left,y:0};
    if (command==='right') return {x:target.right-b.right,y:0};
    if (command==='hcenter') return {x:(target.left+target.right-b.left-b.right)/2,y:0};
    if (command==='top') return {x:0,y:target.top-b.top};
    if (command==='bottom') return {x:0,y:target.bottom-b.bottom};
    return {x:0,y:(target.top+target.bottom-b.top-b.bottom)/2};
  }
  const shared=reference==='page'?offset(group):undefined;
  const moves=new Map(units.map(({item,bounds})=>[item.id,shared ?? offset(bounds)]));
  return {items:items.map(item=>{
    const move=moves.get(item.id);
    return move && (move.x || move.y)?moveItem(item,byId.get(item.parentId),{x:0,y:0},move):item;
  })};
}

// 레이어 순서 변경. 평면 배열에서 선택한 객체만 옮기고, 자식은 항상 부모보다 위(뒤)에 둔다.
// 부모가 없는 자식은 최상위로 본다. 바뀐 것이 없으면 원래 배열을 그대로 돌려준다.
export function reorderItems(items,ids,command) {
  const selection=new Set(ids);
  const known=new Set(items.map(item=>item.id));
  const isChild=(item)=>Boolean(item.parentId) && known.has(item.parentId);
  const picked=items.filter(item=>selection.has(item.id));
  let list=[...items];
  const parentIndex=(item)=>list.findIndex(other=>other.id===item.parentId);
  // 기준 객체 앞뒤로 옮긴다. 기준 위치는 옮길 객체를 뺀 뒤에 다시 찾는다.
  const moveNear=(item,target,after)=>{
    list.splice(list.indexOf(item),1);
    list.splice(list.indexOf(target)+(after?1:0),0,item);
  };
  if (command==='front') {
    list=[...list.filter(item=>!selection.has(item.id)),...picked];
  } else if (command==='back') {
    const kids=picked.filter(isChild);
    list=[...picked.filter(item=>!isChild(item)),...list.filter(item=>!selection.has(item.id))];
    for (const kid of [...kids].reverse()) list.splice(parentIndex(kid)+1,0,kid);
  } else if (command==='forward') {
    for (const item of [...picked].reverse()) {
      const target=list.slice(list.indexOf(item)+1).find(other=>!selection.has(other.id) && other.parentId!==item.id);
      if (target) moveNear(item,target,true);
    }
  } else if (command==='backward') {
    for (const item of picked) {
      const target=list.slice(0,list.indexOf(item)).reverse().find(other=>!selection.has(other.id));
      if (target && !(isChild(item) && target.id===item.parentId)) moveNear(item,target,false);
    }
  }
  // 부모 아래로 내려간 자식은 부모 바로 뒤로 올린다. 아래쪽 자식부터 처리해 자식끼리의 순서를 유지한다.
  for (let n=0;n<list.length;n++) {
    let index=list.length-1;
    while (index>=0 && !(isChild(list[index]) && parentIndex(list[index])>index)) index--;
    if (index<0) break;
    const [child]=list.splice(index,1);
    list.splice(parentIndex(child)+1,0,child);
  }
  return list.every((item,index)=>item===items[index])?items:list;
}

// 범위 사각형 판정: 악보는 경계 전체가 들어올 때, 나머지 객체는 겹칠 때 고른다.
export function marqueeSelection(items,rect,measureText) {
  const byId=new Map(items.map(item=>[item.id,item]));
  const hits=new Set();
  for (const item of items) {
    const b=itemBounds(item,byId.get(item.parentId),measureText);
    if (!b) continue;
    const hit=item.kind==='score'
      ?b.left>=rect.left && b.right<=rect.right && b.top>=rect.top && b.bottom<=rect.bottom
      :b.left<=rect.right && b.right>=rect.left && b.top<=rect.bottom && b.bottom>=rect.top;
    if (hit) hits.add(item.id);
  }
  return hits;
}

// 속성마다 키를 두고 마킹 종류별로 편집할 수 있는 키를 정한다. 여러 마킹을 고르면 모두에 있는 키만 함께 편집한다.
// 크기는 글자 크기(fontSize)와 선 굵기(strokeWidth)를 나눠, 글자와 선을 함께 골랐을 때 한 값으로 바꾸지 않는다.
const STROKE_PROPERTIES=['color','opacity','strokeWidth'];
export const MARK_PROPERTIES=Object.freeze({
  text:['color','opacity','fontSize','font','align','valign','bold','italic','boxStroke','boxFill'],
  part:['color','opacity','fontSize','partText','notation','stampStyle'],
  pen:STROKE_PROPERTIES,highlight:STROKE_PROPERTIES,line:STROKE_PROPERTIES,
  mask:['color','opacity'],
});

export function sharedProperties(items) {
  if (!items.length) return new Set();
  return new Set(items.map(item=>MARK_PROPERTIES[item.kind] ?? []).reduce((shared,keys)=>shared.filter(key=>keys.includes(key))));
}
