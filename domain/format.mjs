import { FONTS, TEXT_ALIGNS, TEXT_VALIGNS, bookPageLayout, headerStyle, headerLayout, pageLabels } from './geometry.mjs';

export const fields={form:'송폼',key:'키',text:'텍스트',title:'곡명',bpm:'BPM',book:'악보집 이름',date:'날짜',number:'페이지 번호'};

export function formatBox(field,x=30,y=90,width=160,size=16){
  return {id:field==='text'?crypto.randomUUID():field,field,x,y,width,height:size*1.25,
    ...headerStyle({},field),size,valign:'top',...(field==='text'?{text:'문구 입력'}:{})};
}

export const examples=[
  {name:'상단 한 줄',boxes:[formatBox('key',30,32,62,16),formatBox('form',106,28,455,20)]},
  {name:'상하 분리',boxes:[formatBox('form',30,26,535,20),formatBox('key',30,784,90,18),
    {...formatBox('number',491,786,70,14),align:'right'}]},
  {name:'송폼 강조',boxes:[{...formatBox('form',32,28,530,24),align:'center',boxFill:'#eef2ff',bold:true},
    formatBox('key',32,76,85,16),formatBox('title',133,76,429,16)]}
];

function requireFormat(ok){
  if(!ok)throw new Error('악보집 서식의 항목과 기본 지정을 확인해 주세요.');
}
const validId=id=>typeof id==='string' && id.trim().length>0;
const allowed=new Set(['id','field','x','y','width','height','size','color','boxFill','boxStroke','align','valign','font','bold','italic','hidden','text']);

export function checkFormat(boxes){
  requireFormat(Array.isArray(boxes));
  const ids=new Set(),unique=new Set();
  for(const box of boxes){
    requireFormat(box && validId(box.id) && !ids.has(box.id) && Object.hasOwn(fields,box.field) &&
      Object.keys(box).every(key=>allowed.has(key)) && !unique.has(box.field) &&
      (box.field==='text'?typeof box.text==='string':box.text===undefined) &&
      [box.x,box.y,box.size,box.width,box.height].every(Number.isFinite) &&
      box.size>=6 && box.size<=96 && box.width>0 && box.height>0 &&
      Object.hasOwn(FONTS,box.font) && TEXT_ALIGNS.includes(box.align) && TEXT_VALIGNS.includes(box.valign) &&
      [box.bold,box.italic,box.hidden].every(value=>value===undefined || typeof value==='boolean') &&
      [box.color,box.boxFill ?? '#ffffff',box.boxStroke ?? '#ffffff'].every(color=>/^#[0-9a-f]{6}$/i.test(color)));
    ids.add(box.id);
    if(box.field==='form'||box.field==='key')unique.add(box.field);
  }
}

export function checkPresets(data){
  requireFormat(data && Array.isArray(data.items));
  const ids=new Set(),names=new Set();
  for(const item of data.items){
    requireFormat(item && validId(item.id) && validId(item.name) && !ids.has(item.id) && !names.has(item.name.trim()));
    ids.add(item.id);
    names.add(item.name.trim());
    checkFormat(item.boxes);
  }
  requireFormat(data.defaultId===null || ids.has(data.defaultId));
  return data;
}

export function checkPageFormat(page){
  checkFormat(page.format);
  requireFormat(page.formatLegacy===undefined || page.formatLegacy===true);
  if(page.formatValues!==undefined)requireFormat(page.formatValues && Object.entries(page.formatValues)
    .every(([key,value])=>Object.hasOwn(fields,key) && typeof value==='string'));
  if(page.formatSource!==undefined){
    const source=page.formatSource;
    requireFormat(source && Object.keys(source).every(k=>['headerLayout','headerStyles','defaultHeaderBottom','rect'].includes(k)));
    const layout=source.headerLayout;
    if(layout!==undefined)requireFormat(layout && [layout.x,layout.y,layout.w].every(Number.isFinite) && layout.w>0);
    const rect=source.rect;
    if(rect!==undefined)requireFormat(rect && [rect.x,rect.y,rect.w,rect.h].every(Number.isFinite) && rect.w>0 && rect.h>0);
  }
  if(page.formatFit){
    const {base,auto,area}=page.formatFit;
    requireFormat([base,auto].every(rect=>rect && [rect.x,rect.y,rect.w,rect.h].every(Number.isFinite) && rect.w>0 && rect.h>0)
      && (area===undefined || Number.isFinite(area) || (area && [area.top,area.bottom].every(Number.isFinite))));
  }
}

function converted(page,measure,height){
  const labels=pageLabels(page,measure,height);
  const layout=headerLayout(page);
  return ['key','form'].map(field=>{
    const style=headerStyle(page,field);
    const label=page[field] && labels.shift();
    const {x,y,width,size}=label || {x:layout.x+(field==='form'?65:0),y:layout.y,
      width:field==='key'?51:layout.w-65,size:style.size};
    return {...formatBox(field,x,y,width,size),...style,size,hidden:!label,
      height:size*1.25*(label?label.text.split('\n').length:1)};
  });
}

// 전환 직후에는 종전 줄바꿈을 그대로 그린다. 상자 변경 때부터 새 배치로 계산한다.
export function convertFormat(doc,active,measure){
  const height=bookPageLayout(doc.marginMm).height;
  const signature=p=>JSON.stringify([headerLayout(p),headerStyle(p,'form'),headerStyle(p,'key')]);
  const common=doc.pages.find(p=>p.kind!=='cover' && !p.headerCustom && (doc.header || p===active)) ??
    doc.pages.find(p=>p.kind!=='cover' && !p.headerCustom) ??
    {...active,headerStyles:doc.header?.styles,headerLayout:doc.header?.layout};
  for(const page of doc.pages){
    if(page.kind==='cover')continue;
    if(signature(page)!==signature(common))page.headerCustom=true;
    page.format=converted(page,measure,height);
    page.formatLegacy=true;
  }
  doc.format=structuredClone(common.format ?? converted(common,measure,height));
}

export function applyFormat(doc,active,boxes){
  checkFormat(boxes);
  const pages=active.headerCustom?[active]:doc.pages.filter(p=>p.kind!=='cover' && !p.headerCustom);
  if(!active.headerCustom)doc.format=structuredClone(boxes);
  for(const page of pages){
    page.format=structuredClone(boxes);
    delete page.formatLegacy;
  }
  return pages;
}

export const scoreRect=({x,y,w,h})=>({x,y,w,h});

// 기존 블록으로 덮인 버전의 원래 서식만 보관한다. 곡 제목이나 송폼 내용은 복제하지 않는다.
export function captureSource(page,source){
  const {headerStyles,headerLayout,defaultHeaderBottom}=source;
  const score=source.items.find(item=>item.kind==='score');
  page.formatSource=structuredClone({headerStyles,headerLayout,defaultHeaderBottom,rect:score && scoreRect(score)});
}

// 자동 배치만 떼어 낸다. 사용자가 옮긴 악보는 현재 위치를 유지한다.
export function versionPage(page){
  const {format,formatLegacy,formatValues,formatFit,formatSource,headerCustom,...rest}=page;
  if(formatFit){
    const {base,auto,area}=formatFit;
    if(area===undefined)delete rest.defaultHeaderBottom;
    else rest.defaultHeaderBottom=area;
    const scores=rest.items.filter(item=>item.kind==='score');
    if(scores.length===1 && !scores[0].angle && Object.keys(scoreRect(auto)).every(k=>scores[0][k]===auto[k])){
      rest.items=rest.items.map(item=>item===scores[0]?{...item,...scoreRect(formatSource?.rect ?? base)}:item);
    }
  }
  if(formatSource){
    for(const key of ['headerLayout','headerStyles','defaultHeaderBottom']){
      if(formatSource[key]===undefined)delete rest[key];else rest[key]=formatSource[key];
    }
  }
  return rest;
}
