import { A4, inversePoint, scoreMatrix, sourceCrop, transformPoint } from './geometry.mjs';
import {defaultPlacement} from './document.mjs';

const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const points=(item,convert)=>item.points.map(([x,y])=>{
  const p=convert({x,y});
  return [p.x,p.y];
});

export function localPoint(score,point) {
  return score ? inversePoint(scoreMatrix(score),point.x,point.y) : point;
}

export function pagePoint(score,point) {
  return score ? transformPoint(scoreMatrix(score),point.x,point.y) : point;
}

export function scoreAt(items,point) {
  return items.findLast(item=>{
    if (item.kind!=='score') return false;
    const p=localPoint(item,point);
    const {x,y,w,h}=sourceCrop(item);
    return p.x>=x-1e-7 && p.y>=y-1e-7 && p.x<=x+w+1e-7 && p.y<=y+h+1e-7;
  });
}

function applyCrop(score,left,top,right,bottom) {
  const {x,y,w,h}=sourceCrop(score);
  if (left===x && top===y && right===x+w && bottom===y+h) return score;
  const width=(right-left)*score.w/w;
  const height=(bottom-top)*score.h/h;
  // 자르기 전후에 남은 원본 픽셀의 페이지 위치를 보존한다.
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
  const left=handle.includes('w')?clamp(target.x,x,x+w-minWidth):x;
  const right=handle.includes('e')?clamp(target.x,x+minWidth,x+w):x+w;
  const top=handle.includes('n')?clamp(target.y,y,y+h-minHeight):y;
  const bottom=handle.includes('s')?clamp(target.y,y+minHeight,y+h):y+h;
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
  const target=localPoint(parent,to);
  const min=4/markingScale(parent);
  const right=item.x+item.w;
  const bottom=item.y+item.h;
  const x=east?item.x:Math.min(target.x,right-min);
  const y=south?item.y:Math.min(target.y,bottom-min);
  return {...item,x,y,w:east?Math.max(target.x-x,min):right-x,h:south?Math.max(target.y-y,min):bottom-y};
}

export function restoreScore(score,headerBottom=0) {
  const {nativeWidth,nativeHeight}=score;
  return {...score,...defaultPlacement(nativeWidth,nativeHeight,headerBottom),angle:0,
    crop:{x:0,y:0,w:nativeWidth,h:nativeHeight}};
}

export function recoverScores(items) {
  const margin=16;
  const centerX=A4.width/2;
  const centerY=A4.height/2;
  const pageWidth=centerX-margin;
  const pageHeight=centerY-margin;
  let changed=false;
  const recovered=items.map(score=>{
    if (score.kind!=='score') return score;
    const width=score.w/2;
    const height=score.h/2;
    const x=score.x+width;
    const y=score.y+height;
    const dx=x-centerX;
    const dy=y-centerY;
    const radians=(score.angle || 0)*Math.PI/180;
    const c=Math.cos(radians);
    const s=Math.sin(radians);
    const cos=Math.abs(c);
    const sin=Math.abs(s);
    const extentX=cos*width+sin*height;
    const extentY=sin*width+cos*height;
    // 페이지와 회전한 악보의 각 축에서 안쪽 여백까지 겹치는지 확인한다.
    if (Math.abs(dx)<pageWidth+extentX && Math.abs(dy)<pageHeight+extentY &&
        Math.abs(dx*c+dy*s)<width+pageWidth*cos+pageHeight*sin &&
        Math.abs(-dx*s+dy*c)<height+pageWidth*sin+pageHeight*cos) return score;
    const insetX=Math.min(centerX,extentX+margin);
    const insetY=Math.min(centerY,extentY+margin);
    changed=true;
    return {...score,x:clamp(x,insetX,A4.width-insetX)-width,
      y:clamp(y,insetY,A4.height-insetY)-height};
  });
  return changed?recovered:items;
}

export function markingScale(score) {
  if (!score) return 1;
  const crop=sourceCrop(score);
  return Math.sqrt(score.w*score.h/(crop.w*crop.h));
}

export function canChangeParent(item,score) {
  if (!score || (item.kind!=='text' && item.kind!=='mask')) return true;
  const [a,b,c,d]=scoreMatrix(score);
  const tolerance=Math.max(Math.abs(a),Math.abs(b),Math.abs(c),Math.abs(d))*1e-7;
  const zero=value=>Math.abs(value)<=tolerance;
  const unrotated=zero(b) && zero(c);
  if (item.kind==='mask') return unrotated || (zero(a) && zero(d));
  return unrotated && a>0 && d>0 && zero(a-d);
}

export function switchParent(item,previous,next) {
  if (item.parentId===(next?.id ?? null)) return item;
  const convert=point=>localPoint(next,pagePoint(previous,point));
  const converted={...item,parentId:next?.id ?? null};
  if (item.size!==undefined) converted.size=item.size*markingScale(previous)/markingScale(next);
  if (item.points) {
    converted.points=points(item,convert);
    return converted;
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
  if (item.points) return {...item,points:points(item,translate)};
  return {...item,...translate(item)};
}

export function pasteItems(clipboard,items,generate=()=>crypto.randomUUID()) {
  const ids=new Map(clipboard.items.map(item=>[item.id,generate()]));
  const from={x:0,y:0};
  const to={x:9,y:9};
  return clipboard.items.map(item=>{
    let copy={...item,id:ids.get(item.id)};
    if (ids.has(item.parentId)) return {...copy,parentId:ids.get(item.parentId)};
    const parent=items.find(other=>other.id===item.parentId);
    if (item.parentId && !parent) copy=switchParent(copy,clipboard.parent);
    return moveItem(copy,parent,from,to);
  });
}

export function stampPoints(kind,from,to) {
  const start=[from.x,from.y];
  const dx=to.x-from.x;
  const dy=to.y-from.y;
  const distance=Math.hypot(dx,dy);
  if (kind==='cross') {
    const width=Math.abs(dx)<4?14:dx;
    const height=Math.abs(dy)<4?14:dy;
    const end=[from.x+width,from.y+height];
    return [start,end,[from.x+width/2,from.y+height/2],[from.x+width,from.y],[from.x,from.y+height]];
  }
  if (kind==='slash') {
    const w=Math.abs(dx)<4?12:Math.abs(dx);
    const h=Math.abs(dy)<4?18:Math.abs(dy);
    const x=Math.min(from.x,to.x);
    const y=Math.min(from.y,to.y);
    return [[x,y+h],[x+w,y]];
  }
  const end=distance<4?[from.x+27,from.y]:[to.x,to.y];
  const angle=Math.atan2(end[1]-from.y,end[0]-from.x);
  const length=Math.min(11,Math.hypot(end[0]-from.x,end[1]-from.y)*0.42);
  const tip=turn=>[end[0]-length*Math.cos(angle+turn),end[1]-length*Math.sin(angle+turn)];
  return [start,end,tip(-Math.PI/6),end,tip(Math.PI/6)];
}

export function editorHistory() {
  const past=[];
  const future=[];
  return {
    get canUndo() { return past.length>0; },
    get canRedo() { return future.length>0; },
    record(items) {
      past.push(items);
      if (past.length>100) past.shift();
      future.length=0;
    },
    undo(items) {
      if (!past.length) return items;
      future.push(items);
      return past.pop();
    },
    redo(items) {
      if (!future.length) return items;
      past.push(items);
      return future.pop();
    },
  };
}
