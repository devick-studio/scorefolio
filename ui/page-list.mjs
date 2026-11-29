import {button,el,handle,svg} from './controls.mjs';
import {renderPage} from './scene.mjs';

export const pageDragType='application/x-scorefolio-pages';

export function mountPageList(host,{sequence,getAsset,onSelect,onAction,onContext,onError,insertPage,managePages}) {
  const rows=new Map();
  let dragging=false,marker,menuSource,menuPosition;
  const menu=el('div',null,'entry-menu');
  menu.id='page-menu';menu.popover='auto';menu.setAttribute('role','menu');menu.setAttribute('aria-label','페이지 작업');
  host.after(menu);
  function addMenuItem(label,action,style) {
    const item=button(label,()=>{
      const source=menuSource;
      menu.hidePopover();source.focus({preventScroll:true});
      return action();
    },style);
    item.setAttribute('role','menuitem');item.tabIndex=-1;menu.append(item);
    return item;
  }
  const add=addMenuItem('새 페이지',()=>insertPage());
  const here=addMenuItem('여기에 새 페이지 추가',()=>insertPage(menuPosition));
  const before=addMenuItem('앞에 새 페이지',()=>insertPage({after:false}));
  const after=addMenuItem('뒤에 새 페이지',()=>insertPage());
  const merge=addMenuItem('선택한 페이지 합치기',()=>{
    if(sequence.selected.size>1)return onAction(()=>sequence.merge());
    return managePages({merge:true});
  });
  const remove=addMenuItem('페이지 삭제',()=>onAction(()=>sequence.remove()),'danger');
  const manage=addMenuItem('페이지 관리',()=>managePages());
  menu.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      event.preventDefault();
      const source=menuSource;
      menu.hidePopover();source.focus({preventScroll:true});
      return;
    }
    const items=[...menu.children].filter(item=>!item.hidden),index=items.indexOf(document.activeElement);
    const next={ArrowDown:(index+1)%items.length,ArrowUp:(index+items.length-1)%items.length,Home:0,End:items.length-1}[event.key];
    if(next!==undefined){event.preventDefault();items[next].focus();}
    if(event.key==='Tab')menu.hidePopover();
  });
  function openContext(event,id,source,position) {
    event.preventDefault();
    if(menu.matches(':popover-open'))menu.hidePopover();
    if(id)onContext(id);
    menuSource=source;menuPosition=position;
    const hasPage=!position&&Boolean(sequence.pageId);
    add.hidden=hasPage||Boolean(position);
    here.hidden=!position;
    before.hidden=after.hidden=remove.hidden=manage.hidden=!hasPage;
    const count=sequence.selected.size;
    remove.textContent=count>1?'선택한 페이지 '+count+'장 삭제':'페이지 삭제';
    merge.hidden=!hasPage||sequence.doc.pages.length<2;
    menu.showPopover({source});
    const anchor=source.getBoundingClientRect(),point=event.type==='contextmenu'&&event.button===2;
    menu.style.left=Math.max(4,Math.min(point?event.clientX:anchor.left,innerWidth-menu.offsetWidth-4))+'px';
    menu.style.top=Math.max(4,Math.min(point?event.clientY:anchor.bottom,innerHeight-menu.offsetHeight-4))+'px';
    menu.querySelector('button:not([hidden])').focus();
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

  function refreshPage(page) {
    const row=rows.get(page.id);
    if(!row)return;
    const signature=JSON.stringify([sequence.doc.marginMm,page]);
    if(row.signature!==signature) {
      row.signature=signature;row.page=page;row.dirty=true;
      paint(row);
    }
  }
  function draw() {
    const pages=sequence.doc.pages;
    const remaining=new Set(pages.map(p=>p.id));
    for(const [id,row] of rows)if(!remaining.has(id)) {
      observer.unobserve(row.button);row.button.remove();rows.delete(id);
    }
    pages.forEach((page,index)=>{
      let row=rows.get(page.id);
      if(!row) {
        const button=el('button',null,'list-btn page-thumb'),sheet=svg(),label=el('span');
        button.draggable=true;button.dataset.pageId=page.id;
        button.setAttribute('aria-haspopup','menu');
        button.setAttribute('aria-controls',menu.id);
        button.setAttribute('aria-keyshortcuts','Shift+F10');
        sheet.setAttribute('aria-hidden','true');button.append(label,sheet);
        row={button,sheet,label};rows.set(page.id,row);
        observer.observe(button);
      }
      const {button,label}=row;
      label.textContent=(index+1)+'쪽'+(page.kind==='cover'?' · 표지':'');
      button.setAttribute('aria-label',label.textContent+(page.form?' · '+page.form:''));
      button.setAttribute('aria-pressed',String(sequence.selected.has(page.id)));
      if(page.id===sequence.pageId)button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
      button.classList.toggle('current',sequence.selected.has(page.id));
      if(host.children[index]!==button)host.insertBefore(button,host.children[index]??null);
      refreshPage(page);
    });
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
  function thumbnailPosition(row,y) {
    const rect=row.getBoundingClientRect();
    return {pageId:row.dataset.pageId,after:y>=rect.top+rect.height/2};
  }
  function fileDropPosition(event) {
    const row=target(event);
    if(row)return thumbnailPosition(row,event.clientY);
    const pages=sequence.doc.pages;
    if(!pages.length)return {pageId:null,after:true};
    const next=pages.findIndex(page=>rows.get(page.id).button.getBoundingClientRect().top>event.clientY);
    if(next===0)return {pageId:pages[0].id,after:false};
    return {pageId:pages.at(next<0?-1:next-1).id,after:true};
  }
  function dropTarget(e) {
    if(!dragging||!e.dataTransfer.types.includes(pageDragType))return;
    const row=target(e);
    if(row)return thumbnailPosition(row,e.clientY);
  }
  host.addEventListener('dragover',e=>{
    const position=dropTarget(e);
    if(!position)return;
    e.preventDefault();e.dataTransfer.dropEffect='move';
    markDrop(position);
  });
  host.addEventListener('dragleave',e=>{if(!host.contains(e.relatedTarget))clearMarker();});
  host.addEventListener('dragend',()=>{dragging=false;clearMarker();});
  host.addEventListener('drop',handle(e=>{
    const position=dropTarget(e);
    if(!position)return;
    e.preventDefault();dragging=false;clearMarker();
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
  return {draw,refreshPage,focus,fileDropPosition,markDrop,bindCanvas};
}
