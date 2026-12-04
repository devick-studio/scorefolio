import {button,el,finishOutsideAppMenu,handle,createContextMenu,hideContextMenu,moreIcon} from './controls.mjs';
import {versionKey} from '../domain/library-metadata.mjs';
import {createPageDropPreview,pageDragType} from './page-list.mjs';

const dragType='application/x-scorefolio-entry';

export function mountEntryList(host,{onSelect,onRename,onSettings,onMove,onRemove,onUndo,canSwitch,onSwitch,canMovePages,onMovePages}) {
  let rows=[],selected,dragged,marker;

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
    // 다른 곳으로 초점이 옮겨 가면 입력한 이름을 적용한다. 취소는 Esc만 한다. 비운 이름은 적용하지 않는다.
    // 목록을 다시 그리는 중에 입력란이 빠져도 blur가 오므로, 그리기가 끝난 뒤 적용해 목록을 겹쳐 그리지 않는다.
    // 다른 곡 행을 눌러서 빠진 경우 목록을 다시 그리면 mouseup 전에 그 행이 사라져 click이 유실되므로, 이 행의 라벨만 갱신한다(redraw:false).
    input.onblur=event=>finishOutsideAppMenu(event,()=>{
      const title=input.value.trim();
      finish();
      if(title)queueMicrotask(()=>onRename(row.entry.id,title,{focus:false,redraw:false}));
    });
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

  // 곡 메뉴는 열 때마다 항목을 만들고, 실행·Esc·Tab 뒤에는 곡 행으로 초점을 돌린다.
  function openMenu(row,event){
    selectRow(row);
    createContextMenu(row.more,[
      {label:'이름 변경',action:()=>rename(row)},
      {label:'곡 설정',action:()=>onSettings(row)},
      {label:'버전 선택',action:()=>onSwitch(row.entry),hidden:!canSwitch(row.entry),haspopup:'dialog'},
      {label:'제거',action:()=>onRemove(row.entry.id),style:'danger'}
    ],{returnFocus:row.select,label:'곡 작업',event});
  }

  // 곡명 변경을 목록 전체를 다시 그리지 않고 해당 행의 라벨에만 반영한다.
  function relabel(id){
    const row=rows.find(row=>row.entry.id===id);
    if(!row)return;
    const index=rows.indexOf(row),title=(index+1)+'. '+row.entry.title;
    row.select.firstChild.textContent=title;
    row.select.setAttribute('aria-label',title);
    row.more.setAttribute('aria-label',row.entry.title+' 더보기');
  }

  function draw(entries,id){
    const focused=host.contains(document.activeElement)?document.activeElement.closest('.entry-row')?.dataset.entryId:null;
    hideContextMenu(host);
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
      const more=button('',event=>openMenu(row,event),'entry-more');
      more.setAttribute('aria-label',entry.title+' 더보기');more.append(moreIcon());
      more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-expanded','false');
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
  return {draw,select,focus,startRename,relabel};
}
