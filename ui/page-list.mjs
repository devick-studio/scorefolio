import {importOwner,pageHasEntry} from '../domain/document.mjs';
import {button,el,handle,svg} from './controls.mjs';
import {renderPage} from './scene.mjs';

export const pageDragType='application/x-scorefolio-pages';

export function createPageDropPreview() {
  const hint=el('div',null,'outline-drop-preview');
  hint.hidden=true;hint.setAttribute('aria-hidden','true');document.body.append(hint);
  return {
    show(message,event){
      if(hint.textContent!==message)hint.textContent=message;
      hint.hidden=false;
      hint.style.left=Math.max(8,Math.min(event.clientX+14,innerWidth-hint.offsetWidth-8))+'px';
      hint.style.top=Math.max(8,Math.min(event.clientY+14,innerHeight-hint.offsetHeight-8))+'px';
    },
    clear(){hint.hidden=true;},
  };
}

export function mountPageList(host,{sequence,getAsset,onSelect,onAction,onContext,onError,insertPage,managePages,canMovePages,onMovePages}) {
  const rows=new Map();
  const preview=createPageDropPreview();
  let dragging=false,marker,menuSource,menuPosition,menuAnchor,choosingDestination=false;
  let destinations=[];
  const menu=el('div',null,'entry-menu');
  menu.id='page-menu';menu.popover='auto';menu.setAttribute('role','menu');menu.setAttribute('aria-label','페이지 작업');
  document.body.append(menu);
  function closeMenu(){
    menu.hidePopover();menuSource.focus({preventScroll:true});
  }
  function menuItem(label,action,{style,keepOpen=false}={}) {
    const item=button(label,()=>{
      if(!keepOpen)closeMenu();
      return action();
    },style);
    item.setAttribute('role','menuitem');item.tabIndex=-1;
    return item;
  }
  const add=menuItem('새 페이지 추가',()=>insertPage(menuPosition));
  const before=menuItem('앞에 새 페이지',()=>insertPage({after:false}));
  const after=menuItem('뒤에 새 페이지',()=>insertPage());
  const newSong=menuItem('새 곡으로 만들기',()=>onMovePages());
  const existingSong=menuItem('기존 곡으로 이동',showDestinations,{keepOpen:true});
  const merge=menuItem('선택한 페이지 합치기',()=>{
    if(sequence.selected.size>1)return onAction(()=>sequence.merge());
    return managePages({merge:true});
  });
  const remove=menuItem('페이지 삭제',()=>onAction(()=>sequence.remove()),{style:'danger'});
  const manage=menuItem('페이지 관리',()=>managePages());
  const back=menuItem('뒤로',showPageActions,{keepOpen:true});
  const actions=[add,before,after,newSong,existingSong,merge,remove,manage];

  function placeMenu(){
    menu.style.left=Math.max(4,Math.min(menuAnchor.x,innerWidth-menu.offsetWidth-4))+'px';
    menu.style.top=Math.max(4,Math.min(menuAnchor.y,innerHeight-menu.offsetHeight-4))+'px';
  }
  function showPageActions(){
    choosingDestination=false;
    menu.setAttribute('aria-label','페이지 작업');
    menu.replaceChildren(...actions);
    if(menu.matches(':popover-open')){placeMenu();existingSong.focus();}
  }
  function showDestinations(){
    choosingDestination=true;
    menu.setAttribute('aria-label','이동할 곡');
    const items=destinations.map(({entry,index})=>menuItem((index+1)+'. '+entry.title,()=>onMovePages(entry)));
    menu.replaceChildren(back,...items);
    placeMenu();items[0].focus();
  }
  menu.addEventListener('keydown',event=>{
    if(event.isComposing||event.keyCode===229||event.ctrlKey||event.altKey||event.metaKey)return;
    if(choosingDestination&&(event.key==='Escape'||event.key==='ArrowLeft')){
      event.preventDefault();showPageActions();return;
    }
    if(event.key==='Escape'){
      event.preventDefault();closeMenu();return;
    }
    if(event.key==='ArrowRight'&&event.target===existingSong&&!existingSong.disabled){
      event.preventDefault();
      showDestinations();
      return;
    }
    const items=[...menu.children].filter(item=>!item.hidden&&!item.disabled),index=items.indexOf(document.activeElement);
    const next={ArrowDown:(index+1)%items.length,ArrowUp:(index+items.length-1)%items.length,Home:0,End:items.length-1}[event.key];
    if(next!==undefined){event.preventDefault();items[next].focus();}
    if(event.key==='Tab')menu.hidePopover();
  });
  function openContext(event,id,source,position) {
    event.preventDefault();
    if(menu.matches(':popover-open'))menu.hidePopover();
    if(id)onContext(id);
    menuSource=source;menuPosition=position;
    const hasPage=!position&&source!==host&&Boolean(sequence.pageId);
    add.hidden=hasPage;
    before.hidden=after.hidden=newSong.hidden=existingSong.hidden=remove.hidden=manage.hidden=!hasPage;
    const movable=hasPage&&canMovePages();
    destinations=movable?sequence.doc.entries.map((entry,index)=>({entry,index})).filter(({entry})=>sequence.canChangeEntry(entry)):[];
    newSong.disabled=!movable;
    existingSong.disabled=!destinations.length;
    const count=sequence.selected.size;
    remove.textContent=count>1?'선택한 페이지 '+count+'장 삭제':'페이지 삭제';
    merge.hidden=!hasPage||sequence.doc.pages.length<2;
    const anchor=source.getBoundingClientRect(),point=event.type==='contextmenu'&&event.button===2;
    menuAnchor={x:point?event.clientX:anchor.left,y:point?event.clientY:anchor.bottom};
    showPageActions();
    menu.showPopover({source});
    placeMenu();
    menu.querySelector('button:not([hidden]):enabled').focus();
  }
  function paint(row) {
    if(row.visible && row.dirty) {
      row.dirty=false;
      renderPage(row.sheet,row.page,getAsset,{marginMm:sequence.doc.marginMm}).catch(error=>onError(error.message,true));
    }
  }
  const observer=new IntersectionObserver(changes=>{
    for(const change of changes) {
      const row=rows.get(change.target.dataset.pageId);
      if(row?.button!==change.target)continue;
      row.visible=change.isIntersecting;
      paint(row);
    }
  },{root:host.closest('.outline'),rootMargin:'100px'});

  function drawBoundary(index) {
    const pages=sequence.doc.pages,page=pages[index];
    if(!page)return;
    rows.get(page.id)?.button.toggleAttribute('data-owner-boundary',
      index>0&&importOwner(pages[index-1],sequence.entryId)!==importOwner(page,sequence.entryId));
  }
  function pageOwnership(page) {
    if(page.kind==='cover')return '표지';
    const songs=sequence.doc.entries.filter(entry=>pageHasEntry(page,entry.id));
    const owner=sequence.doc.entries.find(entry=>entry.id===page.entryId);
    const related=songs.filter(entry=>entry!==owner).map(entry=>entry.title);
    if(page.shared)return ['공용 페이지',...songs.map(entry=>entry.title)].join(' · ');
    if(owner)return related.length?owner.title+' · 함께 수록 '+related.join(', '):owner.title;
    if(related.length===1)return related[0];
    if(related.length>1)return '메들리 · '+related.join(', ');
    return '악보집 페이지';
  }
  function refreshLabel(row,page,index){
    const label=(index+1)+'쪽';
    const ownership=pageOwnership(page);
    row.label.textContent=label;
    row.ownership.textContent=ownership;
    row.button.setAttribute('aria-label',label+(page.kind==='cover'?' · 표지':'')+(page.form?' · '+page.form:''));
    row.button.setAttribute('aria-description',ownership);
  }
  function refreshThumbnail(page) {
    const row=rows.get(page.id);
    if(!row)return;
    const signature=JSON.stringify([sequence.doc.marginMm,page]);
    if(row.signature!==signature) {
      row.signature=signature;row.page=page;row.dirty=true;
      paint(row);
    }
  }
  function refreshPage(page) {
    refreshThumbnail(page);
    const index=sequence.doc.pages.findIndex(item=>item.id===page.id);
    const row=rows.get(page.id);
    if(row&&index>=0)refreshLabel(row,page,index);
    drawBoundary(index);
    drawBoundary(index+1);
  }
  function draw() {
    const pages=sequence.doc.pages;
    host.tabIndex=sequence.pageId?-1:0;
    const remaining=new Set(pages.map(p=>p.id));
    for(const [id,row] of rows)if(!remaining.has(id)) {
      observer.unobserve(row.button);row.button.remove();rows.delete(id);
    }
    pages.forEach((page,index)=>{
      let row=rows.get(page.id);
      if(!row) {
        const button=el('button',null,'list-btn page-thumb'),sheet=svg(),label=el('span');
        const details=el('span',null,'page-thumb-details'),ownership=el('span',null,'page-ownership');
        details.append(label,ownership);
        button.draggable=true;button.dataset.pageId=page.id;
        button.setAttribute('aria-haspopup','menu');
        button.setAttribute('aria-controls',menu.id);
        button.setAttribute('aria-keyshortcuts','Shift+F10');
        sheet.setAttribute('aria-hidden','true');button.append(details,sheet);
        row={button,sheet,label,ownership};rows.set(page.id,row);
        observer.observe(button);
      }
      const {button}=row;
      refreshLabel(row,page,index);
      button.setAttribute('aria-pressed',String(sequence.selected.has(page.id)));
      if(page.id===sequence.pageId)button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
      button.classList.toggle('current',sequence.selected.has(page.id));
      if(host.children[index]!==button)host.insertBefore(button,host.children[index]??null);
      drawBoundary(index);
      refreshThumbnail(page);
    });
  }
  function revealCurrent(){
    const current=rows.get(sequence.pageId)?.button;
    if(!current?.getClientRects().length)return;
    const pane=current.closest('#workspace-outline');
    const viewport=pane.dataset.outlineMode==='both'?current.closest('#page-outline'):pane;
    const last=rows.get([...sequence.selected].at(-1))?.button;
    const below=sequence.selected.size>1&&last.getBoundingClientRect().bottom>viewport.getBoundingClientRect().bottom;
    current.scrollIntoView({block:below?'start':'nearest',inline:'nearest'});
  }
  function focus() {
    (rows.get(sequence.pageId)?.button??host).focus();
  }
  const target=e=>e.target.closest?.('button[data-page-id]');
  host.addEventListener('click',handle(e=>{
    const row=target(e);
    if(row)onSelect(row.dataset.pageId,e);
  }));
  host.addEventListener('contextmenu',handle(event=>{
    const row=target(event);
    const position=!row&&event.button===2?fileDropPosition(event):undefined;
    openContext(event,row?.dataset.pageId,row??host,position);
  }));
  host.addEventListener('keydown',handle(e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.metaKey||e.altKey)return;
    const key=e.key.toLowerCase();
    if(key==='contextmenu'||(e.shiftKey&&key==='f10')){
      const row=target(e);
      openContext(e,row?.dataset.pageId,row??host);
      return;
    }
    if((key==='arrowup'||key==='arrowdown')&&!e.ctrlKey) {
      const pages=sequence.doc.pages;
      const index=pages.findIndex(page=>page.id===sequence.pageId);
      const next=pages[index+(key==='arrowdown'?1:-1)];
      e.preventDefault();
      if(next){onSelect(next.id,e);focus();}
      return;
    }
    let action;
    if(key==='delete'&&!e.ctrlKey&&!e.shiftKey)action=()=>sequence.remove();
    if(e.ctrlKey && key==='z')action=()=>sequence.replay(e.shiftKey?'redo':'undo');
    if(e.ctrlKey && key==='y'&&!e.shiftKey)action=()=>sequence.replay('redo');
    if(action){e.preventDefault();onAction(action);}
  }));
  function clearMarker() {
    if(marker)delete marker.dataset.drop;
    marker=null;
  }
  function markDrop(position) {
    const row=position&&(position.pageId===null?host:rows.get(position.pageId)?.button);
    const side=position?.after?'after':'before';
    if(row===marker&&row?.dataset.drop===side)return;
    clearMarker();
    if(row) {
      marker=row;
      marker.dataset.drop=side;
    }
  }
  host.addEventListener('dragstart',handle(e=>{
    const row=target(e);
    if(!row)return;
    if(!sequence.selected.has(row.dataset.pageId))onSelect(row.dataset.pageId,{});
    dragging=true;
    e.dataTransfer.setData(pageDragType,'pages');
    e.dataTransfer.effectAllowed='move';
  }));
  function beforeThumbnail(row) {
    const previous=row.previousElementSibling;
    if(previous&&!row.hasAttribute('data-owner-boundary'))return {pageId:previous.dataset.pageId,after:true};
    return {pageId:row.dataset.pageId,after:false};
  }
  function thumbnailPosition(row,y) {
    const rect=row.getBoundingClientRect();
    return y>=rect.top+rect.height/2?{pageId:row.dataset.pageId,after:true}:beforeThumbnail(row);
  }
  function fileDropPosition(event) {
    const row=target(event);
    if(row)return thumbnailPosition(row,event.clientY);
    const next=[...host.children].find(button=>button.getBoundingClientRect().top>event.clientY);
    if(!next)return {pageId:host.lastElementChild?.dataset.pageId??null,after:true};
    const previous=next.previousElementSibling;
    if(!previous||event.clientY>=(previous.getBoundingClientRect().bottom+next.getBoundingClientRect().top)/2){
      return beforeThumbnail(next);
    }
    return {pageId:previous.dataset.pageId,after:true};
  }
  function dropTarget(e) {
    if(!dragging||!e.dataTransfer.types.includes(pageDragType))return;
    return fileDropPosition(e);
  }
  host.addEventListener('dragover',e=>{
    const position=dropTarget(e);
    if(!position)return;
    e.preventDefault();e.dataTransfer.dropEffect='move';
    markDrop(position);
    const index=sequence.doc.pages.findIndex(page=>page.id===position.pageId);
    const page=sequence.doc.pages[index];
    const side=position.after?' 뒤':' 앞';
    const destination=page?' · '+(index+1)+'쪽'+side+' · '+pageOwnership(page):'';
    preview.show(sequence.selected.size+'장 이동'+destination,e);
  });
  host.addEventListener('dragleave',e=>{if(!host.contains(e.relatedTarget)){clearMarker();preview.clear();}});
  window.addEventListener('dragend',()=>{dragging=false;clearMarker();preview.clear();});
  host.addEventListener('drop',handle(e=>{
    const position=dropTarget(e);
    if(!position)return;
    e.preventDefault();dragging=false;clearMarker();preview.clear();
    const index=sequence.doc.pages.findIndex(p=>p.id===position.pageId);
    onAction(()=>sequence.move(index+Number(position.after)));
  }));
  function bindCanvas(viewport) {
    viewport.addEventListener('contextmenu',handle(event=>{
      if(event.defaultPrevented||event.target.closest('.score-editor__handle,input,textarea,[contenteditable=true]'))return;
      openContext(event,undefined,viewport);
    }));
    viewport.addEventListener('keydown',handle(event=>{
      if(event.target!==viewport||event.defaultPrevented||event.isComposing)return;
      if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))openContext(event,undefined,viewport);
    }));
  }
  return {draw,refreshPage,revealCurrent,focus,fileDropPosition,markDrop,bindCanvas};
}
