import {button,el,finishOutsideAppMenu,handle} from './controls.mjs';
import {versionKey} from '../domain/library-metadata.mjs';
import {createPageDropPreview,pageDragType} from './page-list.mjs';

const dragType='application/x-scorefolio-entry';

export function mountEntryList(host,{onSelect,onRename,onSettings,onMove,onRemove,onUndo,canSwitch,onSwitch,canMovePages,onMovePages}) {
  const menu=el('div',null,'entry-menu');
  menu.id='entry-menu';menu.popover='auto';menu.setAttribute('role','menu');menu.setAttribute('aria-label','곡 작업');
  host.after(menu);
  let rows=[],selected,menuRow,dragged,marker;

  const focus=id=>(rows.find(row=>row.entry.id===id)?.select??host).focus();
  function select(id) {
    selected=id;
    for(const row of rows){
      const active=row.entry.id===id;
      row.select.classList.toggle('current',active);
      row.select.setAttribute('aria-pressed',String(active));
    }
  }
  function selectRow(row){
    const id=row.entry.id;
    if(id!==selected)onSelect(id);
  }
  function rename(row){
    selectRow(row);
    const input=el('input',null,'entry-rename');
    input.type='text';input.setAttribute('aria-label','곡명');input.value=row.entry.title;
    row.select.hidden=true;row.node.insertBefore(input,row.more);
    const finish=()=>{input.onblur=null;input.remove();row.select.hidden=false;};
    let composing=false;
    input.addEventListener('compositionstart',()=>{composing=true;});
    input.addEventListener('compositionend',()=>{composing=false;});
    input.onblur=event=>finishOutsideAppMenu(event,finish);
    input.onkeydown=handle(event=>{
      if(composing||event.isComposing||event.keyCode===229||!['Enter','Escape'].includes(event.key))return;
      event.preventDefault();
      const title=input.value.trim();
      if(event.key==='Enter'&&!title){input.setCustomValidity('곡명을 입력하세요.');input.reportValidity();return;}
      finish();row.select.focus();
      if(event.key==='Enter')onRename(row.entry.id,title);
    });
    input.oninput=()=>input.setCustomValidity('');
    input.focus();input.select();
  }

  function addMenuItem(label,action,style){
    const item=button(label,()=>{
      const row=menuRow;
      menu.hidePopover();row.select.focus();return action(row);
    },style);
    item.setAttribute('role','menuitem');item.tabIndex=-1;menu.append(item);
    return item;
  }
  addMenuItem('이름 변경',rename);
  addMenuItem('곡 설정',onSettings);
  const versionItem=addMenuItem('버전 선택',row=>onSwitch(row.entry));
  versionItem.setAttribute('aria-haspopup','dialog');
  addMenuItem('제거',row=>onRemove(row.entry.id),'danger');
  menu.addEventListener('beforetoggle',event=>{
    if(event.newState==='closed'){
      menuRow?.more.setAttribute('aria-expanded','false');menuRow=null;
    }
  });
  menu.onkeydown=event=>{
    if(event.key==='Escape'){
      event.preventDefault();
      const row=menuRow;
      menu.hidePopover();row.select.focus();
      return;
    }
    const items=[...menu.children].filter(item=>!item.hidden),index=items.indexOf(document.activeElement);
    const next={ArrowDown:(index+1)%items.length,ArrowUp:(index+items.length-1)%items.length,Home:0,End:items.length-1}[event.key];
    if(next!==undefined){event.preventDefault();items[next].focus();}
    if(event.key==='Tab'){
      const row=menuRow;
      menu.hidePopover();row.more.focus();
    }
  };
  function openMenu(row,event){
    if(menu.matches(':popover-open'))menu.hidePopover();
    row.select.focus();selectRow(row);
    const anchor=row.more.getBoundingClientRect(),point=event?.button===2;
    menuRow=row;refreshVersions();menu.showPopover({source:row.more});row.more.setAttribute('aria-expanded','true');
    menu.style.left=Math.max(4,Math.min(point?event.clientX:anchor.left,innerWidth-menu.offsetWidth-4))+'px';
    menu.style.top=Math.max(4,Math.min(point?event.clientY:anchor.bottom,innerHeight-menu.offsetHeight-4))+'px';
    menu.firstElementChild.focus();
  }

  function refreshVersions(){
    if(!menuRow)return;
    const hidden=!canSwitch(menuRow.entry);
    if(hidden&&document.activeElement===versionItem)menu.firstElementChild.focus();
    versionItem.hidden=hidden;
  }

  function draw(entries,id){
    const focused=host.contains(document.activeElement)?document.activeElement.closest('.entry-row')?.dataset.entryId:null;
    if(menu.matches(':popover-open'))menu.hidePopover();
    rows=entries.map((entry,index)=>{
      const title=(index+1)+'. '+entry.title;
      const node=el('div',null,'entry-row');node.dataset.entryId=entry.id;
      const select=button(title,()=>onSelect(entry.id),'list-btn');
      select.dataset.entryId=entry.id;select.draggable=true;
      select.setAttribute('aria-label',title);
      select.setAttribute('aria-keyshortcuts','F2 Shift+F10 ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown Delete Control+Z');
      select.title='더블클릭하여 곡 설정 · F2로 이름 변경 · Alt+↑↓로 순서 변경';
      const key=versionKey(entry,entry.originalKey);
      if(key)select.append(el('span',key,'entry-key'));
      const more=button('…',()=>openMenu(row),'entry-more');
      more.setAttribute('aria-label',entry.title+' 더보기');
      more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-controls',menu.id);more.setAttribute('aria-expanded','false');
      const label=entry.label?.trim();
      if(label){
        const name=el('span',label,'entry-version-name');name.title=label;select.append(name);
      }
      const description=[key&&'키 '+key,label&&'버전 '+label].filter(Boolean).join(', ');
      if(description)select.setAttribute('aria-description',description);
      const row={node,select,more,entry};
      select.ondblclick=handle(()=>{selectRow(row);onSettings();});
      node.oncontextmenu=handle(event=>{
        if(event.target.matches('input'))return;
        event.preventDefault();openMenu(row,event);
      });
      node.append(select,more);
      return row;
    });
    host.replaceChildren(...rows.map(row=>row.node));
    select(id);
    if(focused&&entries.some(entry=>entry.id===focused))focus(focused);
  }

  function rowAt(target){
    const node=target?.closest?.('.entry-row');
    return rows.findIndex(row=>row.node===node);
  }
  host.onkeydown=handle(event=>{
    if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.metaKey||event.target.matches('input'))return;
    if(event.ctrlKey&&!event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='z'){
      event.preventDefault();return onUndo();
    }
    const index=rowAt(event.target),row=rows[index];
    if(!row||event.ctrlKey)return;
    const key=event.key,delta=key==='ArrowUp'?-1:key==='ArrowDown'?1:0;
    if(delta&&!event.shiftKey){
      event.preventDefault();
      const next=rows[index+delta];
      if(!next)return;
      if(event.altKey)onMove(row.entry.id,index+delta);
      else{selectRow(next);next.select.focus();}
    }else if(!event.altKey&&event.shiftKey&&key==='F10'){
      event.preventDefault();openMenu(row);
    }else if(!event.altKey&&!event.shiftKey&&key==='F2'){
      event.preventDefault();rename(row);
    }else if(!event.altKey&&!event.shiftKey&&key==='Delete'){
      event.preventDefault();
      if(!event.repeat)return onRemove(row.entry.id);
    }
  });

  function clearDrop(){
    if(marker)delete marker.dataset.drop;
    marker=null;
  }
  function dropPosition(event){
    const index=rowAt(event.target);
    if(!dragged||index<0||!event.dataTransfer.types.includes(dragType))return;
    const node=rows[index].node,rect=node.getBoundingClientRect();
    const after=event.clientY>=rect.top+rect.height/2;
    return {node,index,after};
  }
  host.ondragstart=event=>{
    const row=rows[rowAt(event.target)];
    if(!row||event.target!==row.select)return;
    dragged=row.entry.id;event.dataTransfer.setData(dragType,dragged);event.dataTransfer.effectAllowed='move';
  };
  host.ondragover=event=>{
    const position=dropPosition(event);
    if(!position)return;
    event.preventDefault();event.dataTransfer.dropEffect='move';
    clearDrop();marker=position.node;marker.dataset.drop=position.after?'after':'before';
  };
  host.ondragleave=event=>{if(!host.contains(event.relatedTarget))clearDrop();};
  host.ondragend=()=>{dragged=null;clearDrop();};
  host.ondrop=handle(event=>{
    const position=dropPosition(event);
    if(!position)return;
    event.preventDefault();clearDrop();
    const id=dragged;dragged=null;
    const boundary=position.index+Number(position.after),from=rows.findIndex(row=>row.entry.id===id);
    onMove(id,boundary-Number(from<boundary));
  });
  const pageDropZone=host.closest('#song-import-zone');
  const pageDropPreview=createPageDropPreview();
  let pageDropMarker;
  function clearPageDrop(){
    if(pageDropMarker)delete pageDropMarker.dataset.pageDrop;
    pageDropMarker=null;pageDropPreview.clear();
  }
  function isPageDrop(event){
    return event.dataTransfer.types.includes(pageDragType)&&canMovePages();
  }
  pageDropZone.addEventListener('dragover',event=>{
    if(!isPageDrop(event))return;
    event.preventDefault();event.dataTransfer.dropEffect='move';
    const row=rows[rowAt(event.target)];
    const target=row?.node??pageDropZone;
    if(target!==pageDropMarker){
      clearPageDrop();pageDropMarker=target;target.dataset.pageDrop='';
    }
    pageDropPreview.show(row?'곡 「'+row.entry.title+'」으로 이동':'새 곡으로 만들기',event);
  });
  pageDropZone.addEventListener('dragleave',event=>{
    if(!pageDropZone.contains(event.relatedTarget))clearPageDrop();
  });
  window.addEventListener('dragend',clearPageDrop);
  pageDropZone.addEventListener('drop',handle(event=>{
    clearPageDrop();
    if(!isPageDrop(event))return;
    event.preventDefault();
    return onMovePages(rows[rowAt(event.target)]?.entry);
  }));
  function startRename(id){
    const row=rows.find(row=>row.entry.id===id);
    if(row)rename(row);
  }
  return {draw,select,focus,refreshVersions,startRename};
}
