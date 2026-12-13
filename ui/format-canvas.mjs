import { A4, formatLabel } from '../domain/geometry.mjs';
import { textLayout } from './scene.mjs';
import { magnetPoint } from './magnet.mjs';

export function formatBounds(page,box){
  const label=formatLabel(page,box);
  const height=textLayout(label)?.content.height ?? box.height;
  return {left:box.x,right:box.x+box.width,top:box.y,bottom:box.y+height};
}

export function formatHit(page,point){
  return page.format.findLast(box=>{
    if(box.hidden)return false;
    const {left,right,top,bottom}=formatBounds(page,box);
    return point.x>=left && point.x<=right && point.y>=top && point.y<=bottom;
  });
}

export function drawBoxes(page,boxes,ids,svg,overlay,scale){
  for(const box of boxes){
    if(box.hidden)continue;
    const selected=ids.has(box.id);
    const {left,top,right,bottom}=formatBounds(page,box);
    overlay.append(svg('rect',{class:'score-editor__header-box','data-format':box.id,
      x:left,y:top,width:right-left,height:bottom-top,opacity:selected?1:.5,
      style:'pointer-events:all;cursor:move;'+(selected?'stroke-dasharray:none;stroke-width:2px':'')}));
    if(selected && ids.size===1){
      for(const [key,x,y] of [['se',right,bottom],['nw',left,top],['ne',right,top],['sw',left,bottom]]){
        overlay.append(svg('rect',{class:'score-editor__header-handle','data-format':box.id,'data-corner':key,
          x:x-4/scale,y:y-4/scale,width:8/scale,height:8/scale,style:'cursor:'+key+'-resize'}));
      }
    }
  }
}

export function formatDrag(page,ids,from,pointerId,corner){
  const others=[],box={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
  for(const item of page.format){
    if(item.hidden)continue;
    const b=formatBounds(page,item);
    if(!ids.has(item.id)){others.push(b);continue;}
    for(const side of ['left','top'])box[side]=Math.min(box[side],b[side]);
    for(const side of ['right','bottom'])box[side]=Math.max(box[side],b[side]);
  }
  return {type:'format',ids,from,pointerId,box,others,corner};
}

export function moveFormat(boxes,drag,to,layout,options){
  const {box,ids,from,corner}=drag;
  if(!Number.isFinite(box.left))return boxes;
  const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
  let dx=to.x-from.x,dy=to.y-from.y;
  if(!corner){
    dx=clamp(dx,Math.min(0,-box.left),Math.max(0,A4.width-box.right));
    dy=clamp(dy,Math.min(0,-box.top),Math.max(0,layout.height-box.bottom));
    if(options){
      const target=magnetPoint(drag,{x:from.x+dx,y:from.y+dy},layout,options);
      dx=target.x-from.x;dy=target.y-from.y;
    }
  }
  return boxes.map(item=>{
    if(!ids.has(item.id) || item.hidden)return item;
    if(!corner)return {...item,x:item.x+dx,y:item.y+dy};
    const {x,y,width,height}=item;
    const left=corner.endsWith('w'),top=corner.startsWith('n');
    const w=clamp(width+(left?-dx:dx),8,left?x+width:A4.width-x);
    const h=clamp(height+(top?-dy:dy),item.size*1.25,top?y+height:layout.height-y);
    return {...item,x:left?x+width-w:x,y:top?y+height-h:y,width:w,height:h};
  });
}
