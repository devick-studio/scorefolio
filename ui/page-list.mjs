import {el,handle,svg} from './controls.mjs';
import {renderPage} from './scene.mjs';

const dragType='application/x-scorefolio-pages';

export function mountPageList(host,{sequence,getAsset,onSelect,onAction,onError}) {
  const rows=new Map();
  let dragging=false,marker;
  function paint(row) {
    if(row.visible && row.dirty) {
      row.dirty=false;
      renderPage(row.sheet,row.page,getAsset).catch(error=>onError(error.message,true));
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
    const signature=JSON.stringify(page);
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
  host.addEventListener('keydown',handle(e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.metaKey||e.altKey)return;
    const key=e.key.toLowerCase();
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
  host.addEventListener('dragstart',handle(e=>{
    const row=target(e);
    if(!row)return;
    if(!sequence.selected.has(row.dataset.pageId))onSelect(row.dataset.pageId,{});
    dragging=true;
    e.dataTransfer.setData(dragType,'pages');
    e.dataTransfer.effectAllowed='move';
  }));
  function dropTarget(e) {
    if(!dragging||!e.dataTransfer.types.includes(dragType))return;
    const row=target(e);
    if(!row)return;
    const rect=row.getBoundingClientRect();
    return {row,after:e.clientY>=rect.top+rect.height/2};
  }
  host.addEventListener('dragover',e=>{
    const position=dropTarget(e);
    if(!position)return;
    e.preventDefault();e.dataTransfer.dropEffect='move';
    clearMarker();marker=position.row;marker.dataset.drop=position.after?'after':'before';
  });
  host.addEventListener('dragleave',e=>{if(!host.contains(e.relatedTarget))clearMarker();});
  host.addEventListener('dragend',()=>{dragging=false;clearMarker();});
  host.addEventListener('drop',handle(e=>{
    const position=dropTarget(e);
    if(!position)return;
    e.preventDefault();dragging=false;clearMarker();
    const index=sequence.doc.pages.findIndex(p=>p.id===position.row.dataset.pageId);
    onAction(()=>sequence.move(index+Number(position.after)));
  }));
  return {draw,refreshPage,focus};
}
