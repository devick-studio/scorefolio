import {editorHistory} from './editor.mjs';

const ids=items=>items.map(item=>item.id);
const sameOrder=(a,b)=>a.length===b.length && a.every((id,i)=>id===b[i]);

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
    const snapshot=this.#history[direction](this.#snapshot());
    // 남은 장의 내용은 현재 편집본을 유지하고 없어진 장만 원래 객체로 복구한다.
    const live=new Map(this.doc.pages.map(p=>[p.id,p]));
    this.doc.pages=snapshot.pages.map(p=>live.get(p.id)??p);
    this.#order=ids(this.doc.pages);
    this.selected=new Set(snapshot.selected);
    this.pageId=snapshot.pageId;this.#anchor=snapshot.anchor;this.entryId=snapshot.entryId;
    return true;
  }
}
