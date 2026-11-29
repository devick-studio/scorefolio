import {editorHistory} from './editor.mjs';
import {clonePage,pageHasEntry} from './document.mjs';

const ids=items=>items.map(item=>item.id);
const sameOrder=(a,b)=>a.length===b.length && a.every((id,i)=>id===b[i]);
const scores=page=>page.items.filter(item=>item.kind==='score');
const owners=page=>({entryId:page.entryId,shared:page.shared,scores:new Map(scores(page).map(item=>[item.id,item.entryId]))});
const onlyOwnedBy=(page,id)=>!page.shared&&(!page.entryId||page.entryId===id)&&
  pageHasEntry(page,id)&&scores(page).every(item=>item.entryId===id);

function setOptional(target,key,value) {
  if(value===undefined)delete target[key];
  else target[key]=value;
}

function withOwners(page,ownership,fallback) {
  const next={...page,items:page.items.map(item=>{
    if(item.kind!=='score')return item;
    const score={...item};
    const owner=ownership.scores.has(item.id)?ownership.scores.get(item.id):item.entryId;
    setOptional(score,'entryId',!ownership.scores.has(item.id)&&owner===fallback?ownership.entryId:owner);
    return score;
  })};
  setOptional(next,'entryId',ownership.entryId);
  setOptional(next,'shared',ownership.shared);
  return next;
}

export class PageSequence {
  selected=new Set();
  #order=[];
  #entries=[];
  #history=editorHistory();
  #anchor;

  sync(doc,pageId,entryId,{opening=false}={}) {
    const order=ids(doc.pages),entries=ids(doc.entries);
    const reset=opening || doc.id!==this.doc?.id || !sameOrder(order,this.#order) || !sameOrder(entries,this.#entries);
    this.doc=doc;
    if(reset)this.#history=editorHistory();
    if(reset || pageId!==this.pageId)this.#single(pageId);
    this.entryId=entryId;
    if(opening)this.#followPage();
    this.#entries=entries;
    this.#order=order;
  }

  #single(id) {
    this.pageId=this.#anchor=id;
    this.selected=new Set(id?[id]:[]);
  }

  #followPage() {
    const page=this.doc.pages.find(p=>p.id===this.pageId);
    const scores=page?.items.filter(item=>item.kind==='score')??[];
    if(scores.length && !scores.some(item=>item.entryId===this.entryId))this.entryId=scores[0].entryId;
    else if(!scores.length&&page?.entryId)this.entryId=page.entryId;
  }

  select(id,{shiftKey,ctrlKey}={}) {
    if(shiftKey && this.#anchor) {
      const a=this.#order.indexOf(this.#anchor),b=this.#order.indexOf(id);
      this.selected=new Set(this.#order.slice(Math.min(a,b),Math.max(a,b)+1));
      this.pageId=id;
    } else if(ctrlKey) {
      if(this.selected.delete(id)) {
        if(this.pageId===id)this.pageId=[...this.selected].at(-1);
      } else {
        this.selected.add(id);this.pageId=id;
      }
      this.#anchor=id;
    } else this.#single(id);
    this.#followPage();
  }

  selectEntry(id) {
    const pages=this.doc.pages.filter(page=>pageHasEntry(page,id));
    this.#single(pages[0]?.id);
    this.selected=new Set(ids(pages));
    this.entryId=id;
  }

  context(id) {
    if(!this.selected.has(id))this.#single(id);
    else this.pageId=id;
    this.#followPage();
  }

  #snapshot() {
    return {pages:[...this.doc.pages],selected:[...this.selected],pageId:this.pageId,anchor:this.#anchor,entryId:this.entryId};
  }

  insert(boundary,pages,entryId) {
    this.#history.record(this.#snapshot());
    const order=this.doc.pages;
    this.doc.pages=[...order.slice(0,boundary),...pages,...order.slice(boundary)];
    this.#order=ids(this.doc.pages);
    this.#single(pages[0].id);
    this.entryId=entryId;
  }

  move(boundary) {
    const pages=this.doc.pages;
    const moving=pages.filter(p=>this.selected.has(p.id));
    const kept=pages.filter(p=>!this.selected.has(p.id));
    const position=pages.slice(0,boundary).filter(p=>!this.selected.has(p.id)).length;
    kept.splice(position,0,...moving);
    const order=ids(kept);
    if(sameOrder(order,this.#order))return false;
    this.#history.record(this.#snapshot());
    this.doc.pages=kept;this.#order=order;
    return true;
  }

  canChangeEntry(entry) {
    return this.doc.pages.some(page=>page.kind!=='cover'&&this.selected.has(page.id)&&!onlyOwnedBy(page,entry.id));
  }

  moveToEntry(entry,{create=false}={}) {
    const moving=this.doc.pages.filter(page=>page.kind!=='cover'&&this.selected.has(page.id));
    if(!moving.length)return false;
    const id=entry.id, originals=new Map(moving.map(page=>[page.id,owners(page)]));
    const next=page=>withOwners(page,{entryId:id,scores:new Map(scores(page).map(item=>[item.id,id]))});
    const kept=this.doc.pages.filter(page=>!originals.has(page.id));
    let position=kept.length;
    if(!create){
      const last=kept.findLastIndex(page=>pageHasEntry(page,id));
      if(last>=0)position=last+1;
      else {
        const index=this.doc.entries.indexOf(entry);
        const following=this.doc.entries.slice(index+1).find(other=>kept.some(page=>pageHasEntry(page,other.id)));
        if(following)position=kept.findIndex(page=>pageHasEntry(page,following.id));
      }
    }
    kept.splice(position,0,...moving.map(next));
    if(!create&&sameOrder(ids(kept),this.#order)&&moving.every(page=>onlyOwnedBy(page,id)))return false;
    let created=entry;
    this.#history.record(this.#snapshot(),direction=>{
      const undo=direction==='undo';
      this.doc.pages=this.doc.pages.map(page=>{
        if(originals.has(page.id))return undo?withOwners(page,originals.get(page.id),id):next(page);
        if(!undo||!create)return page;
        // 새 곡에 연결한 후속 악보 편집도 곡이 사라질 때 유효한 상태로 남긴다.
        const ownership=owners(page);
        if(ownership.entryId!==id&&![...ownership.scores.values()].includes(id))return page;
        if(ownership.entryId===id)delete ownership.entryId;
        for(const [itemId,owner] of ownership.scores)if(owner===id)ownership.scores.set(itemId,undefined);
        return withOwners(page,ownership);
      });
      if(!create)return;
      if(undo){
        created=this.doc.entries.find(item=>item.id===id);
        this.doc.entries=this.doc.entries.filter(item=>item.id!==id);
      }else this.doc.entries.push(created);
    });
    if(create)this.doc.entries.push(entry);
    this.doc.pages=kept;
    this.#order=ids(kept);this.#entries=ids(this.doc.entries);
    this.#single(moving[0].id);
    this.selected=new Set(ids(moving));
    this.entryId=id;
    return true;
  }

  merge(sourceIds=this.selected) {
    const target=this.doc.pages.find(page=>page.id===this.pageId);
    const sources=this.doc.pages.filter(page=>page!==target&&sourceIds.has(page.id));
    if(!target||!sources.length)return false;
    let merged=sources.flatMap(page=>clonePage(page).items);
    const mergedIds=new Set(ids(merged));
    const belongs=item=>mergedIds.has(item.id)||mergedIds.has(item.parentId);
    const sourceContent=new Map(sources.map(page=>[page.id,JSON.stringify(page)]));
    this.#history.record(this.#snapshot(),direction=>{
      if(direction==='redo'&&this.doc.pages.some(page=>sourceContent.has(page.id)&&sourceContent.get(page.id)!==JSON.stringify(page)))return false;
      this.doc.pages=this.doc.pages.map(page=>{
        if(page.id!==target.id)return page;
        if(direction==='redo')return {...page,items:[...page.items,...merged]};
        merged=page.items.filter(belongs);
        return {...page,items:page.items.filter(item=>!belongs(item))};
      });
    });
    const removed=new Set(ids(sources));
    this.doc.pages=this.doc.pages.filter(page=>!removed.has(page.id)).map(page=>page===target?{...page,items:[...page.items,...merged]}:page);
    this.#order=ids(this.doc.pages);
    this.#single(target.id);this.#followPage();
    return true;
  }

  step(delta) {
    const index=delta<0?this.#order.findIndex(id=>this.selected.has(id)):this.#order.findLastIndex(id=>this.selected.has(id));
    if(index<0 || index+delta<0 || index+delta>=this.#order.length)return false;
    return this.move(delta<0?index-1:index+2);
  }

  remove() {
    if(!this.selected.size)return false;
    this.#history.record(this.#snapshot());
    const index=this.#order.findIndex(id=>this.selected.has(id));
    this.doc.pages=this.doc.pages.filter(p=>!this.selected.has(p.id));
    this.#order=ids(this.doc.pages);
    this.#single(this.#order[Math.min(index,this.#order.length-1)]);
    this.#followPage();
    return true;
  }

  replay(direction) {
    if(!(direction==='undo'?this.#history.canUndo:this.#history.canRedo))return false;
    const current=this.#snapshot(),snapshot=this.#history[direction](current);
    if(snapshot===current)return false;
    // 남은 장의 내용은 현재 편집본을 유지하고 없어진 장만 원래 객체로 복구한다.
    const live=new Map(this.doc.pages.map(p=>[p.id,p]));
    this.doc.pages=snapshot.pages.map(p=>live.get(p.id)??p);
    this.#order=ids(this.doc.pages);this.#entries=ids(this.doc.entries);
    this.selected=new Set(snapshot.selected);
    this.pageId=snapshot.pageId;this.#anchor=snapshot.anchor;this.entryId=snapshot.entryId;
    return true;
  }
}
