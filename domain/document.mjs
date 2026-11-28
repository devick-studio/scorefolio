const uid = () => crypto.randomUUID();
export function today() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
}
export function newService() {
  return {id:uid(),title:'새 예배',date:today(),time:'',type:'',status:'준비 중',entries:[],pages:[]};
}
export function emptyPage() { return {id:uid(),form:'',key:'',items:[]}; }
export function createEntry(title,assetId,songId=uid()) {
  return {id:uid(),songId,assetId,title,tags:[],label:'',key:'',originalKey:'',endKey:'',modulations:'',arrangementId:uid(),versionId:uid()};
}
export function sourcePages(entry,sizes) {
  return sizes.map(({width,height},sourcePage)=>{
    const scale=Math.min(547.28/width,745.89/height);
    const w=width*scale, h=height*scale;
    return {...emptyPage(),items:[{id:uid(),kind:'score',entryId:entry.id,assetId:entry.assetId,sourcePage,
      nativeWidth:width,nativeHeight:height,x:(595.28-w)/2,y:(841.89-h)/2,w,h,angle:0,
      crop:{x:0,y:0,w:width,h:height}}]};
  });
}
export function clonePage(page,entries=new Map()) {
  const copy=structuredClone(page);
  copy.id=uid();
  const ids=new Map(copy.items.map(obj=>[obj.id,uid()]));
  for (const obj of copy.items) {
    obj.id=ids.get(obj.id);
    if (obj.parentId) obj.parentId=ids.get(obj.parentId);
    if (entries.has(obj.entryId)) obj.entryId=entries.get(obj.entryId);
  }
  return copy;
}
export function attachVersion(doc,version) {
  const entry={...structuredClone(version.entry),id:uid(),versionId:version.id};
  const ids=new Map([[version.entry.id,entry.id]]);
  doc.entries.push(entry);
  doc.pages.push(...version.pages.map(p=>clonePage(p,ids)));
  return entry;
}
export function duplicateService(source) {
  const doc={...structuredClone(source),id:uid(),title:source.title+' 복제',date:today(),status:'준비 중'};
  const ids=new Map();
  for (const entry of doc.entries) {
    const id=uid(); ids.set(entry.id,id); entry.id=id;
  }
  doc.pages=source.pages.map(p=>clonePage(p,ids));
  return doc;
}
export function applyForm(doc,page,entryId,value,all) {
  for (const p of doc.pages) {
    if (p.id===page.id || (all && entryId && p.items.some(o=>o.kind==='score' && o.entryId===entryId))) p.form=value;
  }
}
