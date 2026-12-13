import {A4,MAX_HEADER_BOTTOM,bookPageLayout,clampHeaderLayout,headerLayout,headerStyle,sourceCrop} from './geometry.mjs';
import {scoreRect} from './format.mjs';
import {extractPages} from './store-document.mjs';

const uid = () => crypto.randomUUID();
export function today() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
}
export function newService() {
  const date=today();
  return {id:uid(),title:defaultServiceTitle(date),date,time:'',type:'',entries:[],pages:[]};
}
// 새 악보집 이름의 기본값. 이름 칸을 비우면 이 값으로 돌아간다.
export function defaultServiceTitle(date) {
  return [date,'악보집'].filter(Boolean).join(' ');
}
export function bookLabels(doc) {
  if(Array.isArray(doc.labels))return doc.labels;
  const type=typeof doc.type==='string'?doc.type.trim():'';
  return type?[type]:[];
}
export function serviceDisplayName(doc) {
  if(doc.title?.trim())return doc.title;
  return [doc.date,bookLabels(doc)[0]||'악보집'].filter(Boolean).join(' ');
}
export function servicePdfName(doc) {
  if(!doc.title?.trim())return serviceDisplayName(doc);
  // 기본 이름처럼 이미 날짜로 시작하는 이름에는 날짜를 다시 붙이지 않는다.
  return doc.date&&!titleHasDate(doc)?doc.date+' '+doc.title:doc.title;
}
export function titleHasDate(doc) {
  return Boolean(doc.date)&&(doc.title===doc.date||doc.title?.startsWith(doc.date+' '));
}
export function refreshFormatValues(doc){
  if(!doc?.format)return;
  const entries=new Map(doc.entries.map(entry=>[entry.id,entry]));
  for(const [index,page] of doc.pages.entries()){
    if(page.kind==='cover')continue;
    page.format ??= structuredClone(doc.format);
    const owners=new Set(page.items.filter(item=>item.kind==='score').map(item=>item.entryId));
    const owner=page.entryId ?? (!page.shared && owners.size===1?[...owners][0]:undefined);
    const entry=entries.get(owner);
    page.formatValues={title:entry?.title ?? '',bpm:String(entry?.bpm ?? ''),book:serviceDisplayName(doc),
      date:doc.date ?? '',number:String(index+1)};
  }
}
export function emptyPage() { return {id:uid(),form:'',key:'',items:[]}; }
export function createCover(doc) {
  const page={...emptyPage(),kind:'cover'};
  const title=doc.title?.trim() || '악보집';
  page.items.push({id:uid(),kind:'text',x:48,y:230,size:30,font:'나눔고딕 굵게',color:'#29364b',text:title});
  if(doc.date&&!titleHasDate(doc))page.items.push({id:uid(),kind:'text',x:50,y:302,size:16,color:'#56647a',text:doc.date});
  return page;
}
export function createEntry(title,assetId,songId=uid()) {
  return {id:uid(),songId,assetId,title,tags:[],label:'',key:'',originalKey:'',endKey:'',modulations:'',arrangementId:uid(),versionId:uid()};
}
// area는 송폼 아래 경계 숫자(기존 저장값) 또는 사용 가능 영역 {top,bottom}이다. 숫자의 아래 경계는 페이지 끝이다.
// pageHeight는 여백에 따라 늘어난 논리 페이지 높이다(bookPageLayout().height).
export function defaultPlacement(width,height,area=0,pageHeight=A4.height) {
  const range=typeof area==='number'?{top:area,bottom:pageHeight}:area;
  const top=Math.max(48,Math.min(range.top,MAX_HEADER_BOTTOM));
  // 숫자(기존 저장값) 영역은 이전 식과 같은 결과를 내도록 최소 높이를 기존 하한(48pt)으로 둔다.
  const areaHeight=Math.max(48,Math.min(pageHeight-48,range.bottom)-top);
  const scale=Math.min((A4.width-48)/width,areaHeight/height);
  const w=width*scale,h=height*scale;
  return {x:(A4.width-w)/2,y:top+(areaHeight-h)/2,w,h};
}

// 아래쪽 영역은 기존 문서와 같은 숫자로 저장해 송폼이 위에 있는 페이지의 저장값을 바꾸지 않는다.
function storedArea(area,pageHeight) {
  if(typeof area==='number')return area;
  return area.bottom>=pageHeight?area.top:{top:area.top,bottom:area.bottom};
}

// previousHeight는 지금 배치를 정할 때의 페이지 높이다. 여백을 바꿀 때 이전 높이를 넘긴다.
export function fitDefaultScoreBelowHeader(page,area,pageHeight=A4.height,previousHeight=pageHeight) {
  const previousHeader=page.defaultHeaderBottom;
  const headerBottom=storedArea(area,pageHeight);
  page.defaultHeaderBottom=headerBottom;
  const scores=page.items.filter(item=>item.kind==='score');
  if(scores.length!==1)return;
  const [score]=scores;
  const crop=sourceCrop(score);
  if(crop.x||crop.y||crop.w!==score.nativeWidth||crop.h!==score.nativeHeight)return;
  // 여백과 무관하게 A4 높이로 배치한 이전 문서·새로 가져온 페이지의 기본 배치도 기본 배치로 본다.
  const isDefault=[...new Set([previousHeight,A4.height])].some(h=>{
    const previous=defaultPlacement(score.nativeWidth,score.nativeHeight,previousHeader,h);
    return Object.keys(previous).every(key=>Math.abs(score[key]-previous[key])<=1e-6);
  });
  if(score.angle||!isDefault)return;
  const placement=defaultPlacement(score.nativeWidth,score.nativeHeight,headerBottom,pageHeight);
  if(page.format){
    page.formatFit ??= {base:scoreRect(score),area:previousHeader};
    page.formatFit.auto=placement;
  }
  Object.assign(score,placement);
  page.defaultHeaderBottom=headerBottom;
}

export function sourcePages(entry,sizes) {
  return sizes.map(({width,height},sourcePage)=>{
    return {...emptyPage(),items:[{id:uid(),kind:'score',entryId:entry.id,assetId:entry.assetId,sourcePage,
      nativeWidth:width,nativeHeight:height,...defaultPlacement(width,height),angle:0,
      crop:{x:0,y:0,w:width,h:height}}]};
  });
}
export function pageAfterEditingItems(page,items) {
  const next={...page,items};
  if(page.entryId||page.shared||page.kind==='cover'||items.some(item=>item.kind==='score'))return next;
  const owners=new Set(page.items.filter(item=>item.kind==='score').map(item=>item.entryId));
  if(owners.size===1){
    const [owner]=owners;
    if(owner)next.entryId=owner;
  }
  return next;
}

export function importOwner(page,selectedEntryId) {
  if(!page||page.kind==='cover')return undefined;
  const owners=page.items.filter(item=>item.kind==='score'&&item.entryId).map(item=>item.entryId);
  return owners.includes(selectedEntryId)?selectedEntryId:page.entryId??owners[0];
}

export function pageImportTarget(doc,{pageId,after},selectedEntryId) {
  const owner=pageId===null
    ?doc.entries.find(entry=>entry.id===selectedEntryId)?.id
    :importOwner(doc.pages.find(page=>page.id===pageId),selectedEntryId);
  return {pageId,after,owner};
}

export function pageImportIndex(doc,{pageId,after,owner}) {
  if(owner===undefined||doc.entries.some(entry=>entry.id===owner)){
    if(pageId===null && !doc.pages.length)return 0;
    const index=doc.pages.findIndex(page=>page.id===pageId);
    if(index>=0 && importOwner(doc.pages[index],owner)===owner)return index+Number(after);
  }
  throw new Error('편집 위치가 바뀌었습니다. 파일을 넣을 위치에서 다시 시도하세요.');
}

function importedSourcePages(entryId,assetId,sizes) {
  const pages=sourcePages({id:entryId,assetId},sizes);
  for(const page of pages){
    if(entryId)page.entryId=entryId;
    else {
      delete page.items[0].entryId;
      page.shared=true;
    }
  }
  return pages;
}

// 여러 파일을 한 곡으로 합칠 때의 순서. 탐색기처럼 숫자는 크기 순으로 비교한다.
export function sortFilesByName(files) {
  return [...files].sort((a,b)=>String(a.name??'').localeCompare(String(b.name??''),'ko',{numeric:true}));
}

// 한 곡으로 합친 페이지. 첫 파일이 곡의 기준 원본이고, 나머지 파일은 원본만 다른 같은 곡의 페이지가 된다.
export function combinedSourcePages(entry,[first,...rest]) {
  return [...sourcePages(entry,first.sizes),...prepareImportedPages(entry.id,rest)];
}

export function prepareImportedPages(entryId,files) {
  return files.flatMap(({assetId,sizes})=>importedSourcePages(entryId,assetId,sizes));
}

export function preparePageInsertion(page,entryId,files,point,pageHeight=A4.height) {
  const items=[],following=[];
  for(const {assetId,sizes} of files){
    const [first,...rest]=importedSourcePages(entryId,assetId,sizes);
    const score=first.items[0];
    const overlay=page.items.length>0||files.length>1;
    const placement=defaultPlacement(score.nativeWidth,score.nativeHeight,page.defaultHeaderBottom,pageHeight);
    const scale=overlay?0.55:1;
    score.w=placement.w*scale;
    score.h=placement.h*scale;
    const offset=items.length*14;
    const clamp=(v,max)=>Math.max(0,Math.min(max,v));
    const x=point?.x??A4.width/2,y=point?.y??(placement.y+placement.h/2);
    score.x=clamp(clamp(x-score.w/2,A4.width-score.w)+offset,A4.width-score.w);
    score.y=clamp(clamp(y-score.h/2,pageHeight-score.h)+offset,pageHeight-score.h);
    items.push(score);following.push(...rest);
  }
  return {items,following};
}

export function clonePage(page,entries=new Map()) {
  const copy=structuredClone(page);
  copy.id=uid();
  if(entries.has(copy.entryId))copy.entryId=entries.get(copy.entryId);
  const ids=new Map(copy.items.map(obj=>[obj.id,uid()]));
  for (const obj of copy.items) {
    obj.id=ids.get(obj.id);
    if (obj.parentId) obj.parentId=ids.get(obj.parentId);
    if (entries.has(obj.entryId)) obj.entryId=entries.get(obj.entryId);
  }
  return copy;
}
function cloneVersionPage(original,ids,entryId) {
  const page=clonePage(original,ids);
  if(!page.items.some(item=>item.kind==='score'))page.entryId=entryId;
  return page;
}
export function attachVersion(doc,version) {
  const entry={...structuredClone(version.entry),id:uid(),versionId:version.id};
  const ids=new Map([[version.entry.id,entry.id]]);
  doc.entries.push(entry);
  for(const original of version.pages)doc.pages.push(cloneVersionPage(original,ids,entry.id));
  return entry;
}
export function replaceEntryVersion(doc,entryId,version) {
  const index=doc.entries.findIndex(entry=>entry.id===entryId);
  if(index<0)return;
  const current=doc.entries[index];
  if(current.songId!==version.entry.songId)throw new Error('같은 곡의 버전만 선택할 수 있습니다.');
  if(current.versionId===version.id)return;

  const entry={...structuredClone(version.entry),id:entryId,title:current.title,versionId:version.id};
  if(Object.hasOwn(current,'transition'))entry.transition=current.transition;
  else delete entry.transition;
  const ids=new Map([[version.entry.id,entryId]]);
  const copies=version.pages.map(page=>cloneVersionPage(page,ids,entryId));

  const pages=[];
  const singleEntry=doc.entries.length===1;
  let position;
  for(const page of doc.pages){
    const scores=page.items.filter(item=>item.kind==='score');
    const replaced=new Set(scores.filter(item=>item.entryId===entryId).map(item=>item.id));
    const cover=page.kind==='cover';
    const owned=!cover&&(page.entryId===entryId||(singleEntry&&!page.entryId&&!page.shared&&!scores.length));
    if(!replaced.size&&!owned){pages.push(page);continue;}
    if(!cover)position??=pages.length;
    const otherScores=scores.length>replaced.size;
    const items=page.items.filter(item=>!replaced.has(item.id)&&!replaced.has(item.parentId));
    // 마지막 곡을 교체한 뒤에도 메들리의 공통 지시는 악보집에 남는다.
    const keepCommon=!cover&&(page.shared||otherScores)&&
      (page.form||page.key||items.some(item=>item.kind!=='score'&&!item.parentId));
    if(!cover&&!otherScores&&!keepCommon&&(!page.entryId||owned))continue;
    const kept={...page,items};
    if(owned)delete kept.entryId;
    if(keepCommon)kept.shared=true;
    pages.push(kept);
  }
  if(position===undefined&&copies.length){
    for(const {id} of doc.entries.slice(index+1)){
      const next=pages.findIndex(page=>pageHasEntry(page,id));
      if(next>=0){position=next;break;}
    }
  }
  pages.splice(position??pages.length,0,...copies);
  doc.entries[index]=entry;
  doc.pages=pages;
  return copies[0]?.id;
}
export function duplicateService(source) {
  const doc={...structuredClone(source),id:uid(),date:today()};
  delete doc.status;
  if(source.title===defaultServiceTitle(source.date))doc.title=defaultServiceTitle(doc.date);
  else if(source.title?.trim())doc.title=source.title+' 복제';
  const ids=new Map();
  for (const entry of doc.entries) {
    const id=uid(); ids.set(entry.id,id); entry.id=id;
  }
  doc.pages=source.pages.map(p=>clonePage(p,ids));
  return doc;
}
// 악보집에 담긴 곡 페이지가 버전에서 붙인 그대로인지 비교한다. 붙일 때 id를 새로 만들므로 id와 소속은 빼고,
// 부모 연결은 같은 페이지 안의 순서로 바꿔 비교한다. 메들리처럼 나눠 담긴 장은 다르게 판정해 확인을 받는다.
// 페이지 본문이 없는 이력 요약과는 같다고 증명할 수 없으므로 다르다고 본다.
// normalize를 주면 버전 쪽 페이지에 붙일 때와 같은 처리(악보집 송폼·키 공통값)를 한 뒤 비교한다.
export function entryMatchesVersion(doc,entryId,version,normalize) {
  if(!Array.isArray(version?.pages))return false;
  const versionPages=normalize?version.pages.map(page=>{
    const copy=structuredClone(page);
    normalize(copy);
    return copy;
  }):version.pages;
  return JSON.stringify(versionShape(extractPages(doc,entryId)))===JSON.stringify(versionShape(versionPages));
}

export function versionShape(pages){
  return pages.map(page=>{
    const order=new Map(page.items.map((item,index)=>[item.id,index]));
    return {...page,id:undefined,entryId:undefined,headerCustom:undefined,items:page.items.map(item=>({...item,id:undefined,entryId:undefined,
      parentId:item.parentId==null?item.parentId:order.get(item.parentId)}))};
  });
}
export function pageHasEntry(page,entryId) {
  if(!entryId||page.kind==='cover')return false;
  const scores=page.items.filter(item=>item.kind==='score');
  return scores.length?scores.some(item=>item.entryId===entryId):page.entryId===entryId;
}
export function applyForm(doc,page,entryId,value,all) {
  const affected=doc.pages.filter(p=>p.id===page.id||(all&&pageHasEntry(p,entryId)));
  for(const p of affected)p.form=value;
  return affected;
}

// 송폼·키 서식 해석값과 블록이다. 악보집 공통값의 출발점과 비교 기준으로 쓴다.
export function pageHeaderSettings(page) {
  return {styles:{form:headerStyle(page,'form'),key:headerStyle(page,'key')},layout:headerLayout(page)};
}

function writeHeader(page,{styles,layout}) {
  page.headerStyles=structuredClone(styles);
  page.headerLayout={...layout};
}

// 악보집에 들어오는 페이지에 공통값을 기록한다. 공통값이 없거나 표지면 바꾸지 않는다.
export function applyBookHeader(doc,page) {
  if(page.kind==='cover')return false;
  if(doc.format){
    page.format=structuredClone(doc.format);
    delete page.headerCustom;
    delete page.formatLegacy;
    return true;
  }
  if(!doc.header)return false;
  writeHeader(page,doc.header);
  delete page.headerCustom;
  return true;
}

// 공통값을 바꾸고 표지와 예외가 아닌 모든 페이지에 기록한다. 기록한 페이지를 돌려준다.
export function setBookHeader(doc,activePage,settings) {
  if(!doc.header){
    // 처음 공통값을 정할 때는 편집 중인 페이지를 출발점으로 삼고, 모양이 다른 기존 페이지는 예외로 보존한다.
    const start=pageHeaderSettings(activePage),key=JSON.stringify(start);
    for(const page of doc.pages){
      if(page.kind!=='cover'&&JSON.stringify(pageHeaderSettings(page))!==key)page.headerCustom=true;
    }
  }
  doc.header={styles:structuredClone(settings.styles),layout:clampHeaderLayout(settings.layout,bookPageLayout(doc.marginMm).height)};
  const pages=doc.pages.filter(page=>page.kind!=='cover'&&!page.headerCustom);
  for(const page of pages)writeHeader(page,doc.header);
  return pages;
}

export function setPageHeader(page,{styles,layout},pageHeight=A4.height) {
  writeHeader(page,{styles,layout:clampHeaderLayout(layout,pageHeight)});
}

const HEADER_STATE_KEYS=['headerStyles','headerLayout','headerCustom','format','formatLegacy','formatFit','formatValues','formatSource'];

// 송폼·키 편집 모드 실행 취소용 상태. 글자와 악보 배치는 담지 않는다(복원 뒤 현재 글자 기준으로 다시 맞춘다).
export function headerState(doc) {
  return structuredClone({header:doc.header,...(doc.format?{format:doc.format}:{}),pages:doc.pages.map(page=>Object.fromEntries(
    [['id',page.id],...HEADER_STATE_KEYS.filter(key=>Object.hasOwn(page,key)).map(key=>[key,page[key]])]))});
}

// 상태를 되돌리고 되돌린 페이지를 돌려준다. 호출한 쪽이 기본 배치 악보를 다시 맞춘다.
export function restoreHeaderState(doc,state) {
  if(state.format)doc.format=structuredClone(state.format);else delete doc.format;
  if(state.header)doc.header=structuredClone(state.header);else delete doc.header;
  const restored=[];
  for(const page of doc.pages){
    if(page.kind==='cover' || state.pages.some(saved=>saved.id===page.id))continue;
    if(doc.format)page.format=structuredClone(doc.format);
    else{
      for(const key of HEADER_STATE_KEYS)if(key.startsWith('format'))delete page[key];
      applyBookHeader(doc,page);
    }
  }
  for(const saved of state.pages){
    const page=doc.pages.find(item=>item.id===saved.id);
    if(!page)continue;
    if(page.formatFit && !saved.formatFit){
      const {base,auto,area}=page.formatFit;
      const scores=page.items.filter(item=>item.kind==='score');
      if(scores.length===1 && Object.keys(scoreRect(auto)).every(key=>scores[0][key]===auto[key])){
        Object.assign(scores[0],scoreRect(base));
        if(area===undefined)delete page.defaultHeaderBottom;
        else page.defaultHeaderBottom=area;
      }
    }
    for(const key of HEADER_STATE_KEYS){
      if(Object.hasOwn(saved,key))page[key]=structuredClone(saved[key]);else delete page[key];
    }
    restored.push(page);
  }
  return restored;
}

// 예외를 끄면 악보집 공통값으로 되돌린다.
export function setHeaderCustom(doc,page,custom) {
  if(custom){page.headerCustom=true;return;}
  delete page.headerCustom;
  applyBookHeader(doc,page);
}
