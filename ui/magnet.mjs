import { A4 } from '../domain/geometry.mjs';
import { itemBounds } from '../domain/editor.mjs';
import { snapMove } from '../domain/magnet.mjs';

export function magnetControls(toolbar,iconButton) {
  const key='scorefolio.magnet';
  const options={guides:'안내선 표시',center:'페이지 중앙',edges:'여백',objects:'다른 객체',spacing:'동일 간격'};
  let settings={};
  try {settings=JSON.parse(localStorage.getItem(key)) ?? {};} catch { /* 기본 설정을 쓴다. */ }
  const group=document.createElement('div');
  group.className='score-editor__cluster score-editor__magnet';
  group.innerHTML=iconButton('magnet','자동 맞춤','aria-pressed="true"')+
    iconButton('down','맞춤 설정','aria-expanded="false"')+'<div popover></div>';
  toolbar.append(group);
  const [toggle,more,panel]=group.children;
  const sync=()=>toggle.setAttribute('aria-pressed',settings.snap!==false);
  function change(name,value) {
    settings={...settings,[name]:value};
    try {localStorage.setItem(key,JSON.stringify(settings));} catch { /* 현재 창에만 유지한다. */ }
    sync();
  }
  sync();
  toggle.onclick=()=>change('snap',settings.snap===false);
  more.popoverTargetElement=panel;
  panel.ontoggle=()=>{
    more.setAttribute('aria-expanded',panel.matches(':popover-open'));
    const {bottom,right}=more.getBoundingClientRect();
    panel.style.top=bottom+4+'px';
    panel.style.left=Math.max(0,right-panel.offsetWidth)+'px';
  };
  for (const [name,label] of Object.entries(options)) {
    const row=document.createElement('label'),input=document.createElement('input');
    input.type='checkbox';
    input.checked=settings[name]!==false;
    input.onchange=()=>change(name,input.checked);
    row.append(input,label);
    panel.append(row);
  }
  return ()=>settings;
}

export function moveBoxes(items,ids,measure) {
  const byId=new Map(items.map(item=>[item.id,item]));
  const box={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity},others=[];
  for (const item of items) {
    if(ids.has(item.parentId))continue;
    const bounds=itemBounds(item,byId.get(item.parentId),measure);
    if(!bounds)continue;
    if (!ids.has(item.id)) {others.push(bounds);continue;}
    box.left=Math.min(box.left,bounds.left);
    box.right=Math.max(box.right,bounds.right);
    box.top=Math.min(box.top,bounds.top);
    box.bottom=Math.max(box.bottom,bounds.bottom);
  }
  return {box,others};
}

export function magnetPoint(drag,to,layout,options) {
  const {box,others,from}=drag;
  drag.snap=snapMove(box,others,{x:to.x-from.x,y:to.y-from.y},
    {x:A4.width,y:layout.height},{previous:drag.snap,...options});
  const point={x:from.x+drag.snap.x,y:from.y+drag.snap.y};
  const target=drag.movePlan?.constrain(point) ?? point;
  for (const axis of ['x','y']) {
    if (Math.abs(target[axis]-point[axis])<1e-6)continue;
    drag.snap[axis]=target[axis]-from[axis];
    delete drag.snap.held[axis];
    drag.snap.guides=drag.snap.guides.filter(guide=>guide.axis!==axis);
  }
  return target;
}

export function drawGuides(drag,overlay,svg,layout,zoom) {
  for(const {axis,value,gaps,snapped} of drag?.snap?.guides ?? []) {
    const horizontal=axis==='x', {box,snap}=drag;
    const point=(u,v)=>horizontal?u+' '+v:v+' '+u;
    let d='M'+point(value,0)+'L'+point(value,horizontal?layout.height:A4.width);
    if(gaps){
      const c=horizontal?(box.top+box.bottom)/2+snap.y:(box.left+box.right)/2+snap.x;
      d=gaps.map(([a,b])=>{
        const r=Math.min(4/(zoom*layout.scale),(b-a)/3);
        const arrow=(u,v)=>'M'+point(v,c-r)+'L'+point(u,c)+'L'+point(v,c+r);
        return 'M'+point(a,c)+'L'+point(b,c)+arrow(a,a+r)+arrow(b,b-r);
      }).join('');
    }
    overlay.append(svg('path',{class:'score-editor__guide',d,fill:'none',stroke:'#d83578',
      'vector-effect':'non-scaling-stroke','stroke-dasharray':gaps?'none':'5 3',
      'stroke-width':snapped?1.5:1,opacity:snapped?1:0.55,'pointer-events':'none'}));
  }
}
