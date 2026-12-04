export const $=id=>document.getElementById(id);
export function el(tag,text,cls) {
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
// 오류 문구는 다음 사용자 입력(포인터·키)까지 유지해 뒤따르는 일반 상태 문구가 덮지 않게 한다.
let errorShown=false,errorWatch=false;
// 진행 표시(busy)는 실행 중인 작업이 있는 동안 오류가 아닌 문구에도 유지한다.
export function status(text,error=false) {
  if(!error&&errorShown)return;
  if(error&&!errorWatch){
    errorWatch=true;
    for(const type of ['pointerdown','keydown'])document.addEventListener(type,()=>{errorShown=false;},true);
  }
  errorShown=error;
  $('status').textContent=text; $('status').classList.toggle('error',error);
  if(error||!busyCommands.size)$('status').classList.remove('busy');
}
// 실행 중인 명령. 같은 data-command를 가진 메뉴·버튼은 이 동안 비활성화한다.
const busyCommands=new Set();
export const isCommandBusy=command=>busyCommands.has(command);
// 실행 중인 명령 때문에 잠근 버튼에만 표시를 남겨, 끝날 때 다른 이유로 비활성화된 버튼을 열지 않는다.
export function lockCommand(control) {
  if(!isCommandBusy(control.dataset.command)||control.disabled)return;
  control.disabled=true;control.dataset.busyLock='';
}
export function setCommandBusy(command,busy) {
  if(busy)busyCommands.add(command);else busyCommands.delete(command);
  for(const control of document.querySelectorAll(`[data-command="${command}"]`)){
    if(busy)lockCommand(control);
    else if('busyLock' in control.dataset){delete control.dataset.busyLock;control.disabled=false;}
  }
}
let pendingActions=0;
export function isActionPending(){return pendingActions>0;}
export function handle(fn) {
  return async event=>{
    pendingActions++;
    try {await fn(event);}catch(e){status(e.message,true);}
    finally{pendingActions--;}
  };
}
export function button(text,fn,cls) {const b=el('button',text,cls);b.onclick=handle(fn);return b;}
export function field(labelText,value='',options={}) {
  const wrap=el('label',null,'field');
  wrap.append(el('span',labelText));
  const control=el(options.choices?'select':options.multi?'textarea':'input');
  if(options.choices) for(const choice of options.choices) {
    const opt=el('option',choice);opt.value=choice;control.append(opt);
  } else if (!options.multi) control.type=options.type||'text';
  control.value=value??'';wrap.append(control);
  if(options.oninput)control.oninput=()=>options.oninput(control.value);
  return {wrap,control};
}
export function closeDialog(){if($('modal').open)$('modal').close();}
export function dialog(title,{showClose=true}={}) {
  const box=$('modal-body');box.onkeydown=null;box.replaceChildren();
  const top=el('div',null,'row');top.style.justifyContent='space-between';
  const heading=el('h2',title);heading.id='modal-heading';top.append(heading);
  if(showClose)top.append(button('닫기',closeDialog));
  box.append(top);
  if(!$('modal').open)$('modal').showModal();
  return box;
}
// #modal이 닫혔을 때 handler를 한 번 부르고, 해제 함수를 돌려준다.
// close 이벤트는 닫은 뒤 비동기로 오므로, 그사이 창이 다시 열렸으면 이전 창의 늦은 이벤트로 보고 무시한 채 다음 close를 기다린다.
export function onModalClose(handler){
  const modal=$('modal');
  const close=()=>{
    if(modal.open)return;
    modal.removeEventListener('close',close);
    handler();
  };
  modal.addEventListener('close',close);
  return ()=>modal.removeEventListener('close',close);
}
// #modal이 열린 동안 Esc를 문서 단계에서 받아 handler에 넘기고, 해제 함수를 돌려준다.
// Chromium은 사용자 활성화 없이 거듭된 Esc에서 취소할 수 없는 cancel을 보내고 바로 닫는데, 초점이 body나 방금 닫힌 확인 창에 남으면
// #modal의 keydown으로는 그 Esc를 받지 못한다. 확인 창처럼 위에 열린 다른 대화상자의 Esc와 창 안에서 이미 처리한 Esc(페이지 번호 입력 등)는 둔다.
export function onModalEscape(handler){
  const keydown=event=>{
    if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||document.querySelector('dialog[open]:not(#modal)'))return;
    handler(event);
  };
  document.addEventListener('keydown',keydown);
  return ()=>document.removeEventListener('keydown',keydown);
}
// 대화상자의 저장 동작 동안 창 내용을 잠그고 Esc 닫기를 막는다. 끝나면 창이 열려 있을 때 이전 초점으로 돌린다.
// 거듭된 Esc의 cancel은 취소할 수 없으므로 Esc 키 자체도 막아, 저장 실패 오류와 편집 내용이 닫힌 창과 함께 사라지지 않게 한다.
export async function withDialogSave(panel,action) {
  const modal=$('modal'),focused=document.activeElement;
  const preventCancel=event=>event.preventDefault();
  panel.inert=true;panel.setAttribute('aria-busy','true');
  modal.addEventListener('cancel',preventCancel);
  const stopEscape=onModalEscape(preventCancel);
  try {
    return await action();
  } finally {
    panel.inert=false;panel.removeAttribute('aria-busy');
    modal.removeEventListener('cancel',preventCancel);
    stopEscape();
    if(modal.open)focused?.focus();
  }
}
// 여러 필드를 입력하는 창에서 입력을 바꾼 뒤 취소·Esc·창 닫기를 하면 버릴지 묻는다. 되돌린 입력은 바뀌지 않은 것으로 본다.
// panel의 입력 요소를 모두 채운 뒤 부른다. closeGuards: 창 닫기 요청이 먼저 거치는 확인 목록.
export function guardModalInput({panel,closeGuards,title,message}){
  const modal=$('modal');
  const values=()=>JSON.stringify([...panel.querySelectorAll('input,textarea,select')].map(control=>control.value));
  const initial=values();
  const discard=async()=>values()===initial||await confirmDialog({title,message,confirm:'버리기',cancel:'계속 편집',danger:true});
  const cancel=async()=>{if(await discard())closeDialog();};
  // 저장 중(panel.inert)에는 withDialogSave가 Esc를 막으므로 여기서는 묻지 않는다.
  const cancelKey=event=>{if(values()!==initial&&!panel.inert){event.preventDefault();void cancel();}};
  // Chromium은 거듭된 Esc에서 cancel을 막을 수 없게 보내고 바로 닫으므로 Esc 키를 먼저 막고 묻는다. 창 안에서 이미 처리한 Esc는 둔다.
  const stopEscape=onModalEscape(cancelKey);
  modal.addEventListener('cancel',cancelKey);
  closeGuards.push(discard);
  onModalClose(()=>{
    modal.removeEventListener('cancel',cancelKey);
    stopEscape();
    closeGuards.splice(closeGuards.indexOf(discard),1);
  });
  return {cancel,discard};
}
export function pagePreviewKeys(box,previous,next){
  box.onkeydown=event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    const target={ArrowLeft:previous,ArrowUp:previous,ArrowRight:next,ArrowDown:next}[event.key];
    if(target){
      event.preventDefault();
      if(!target.disabled)target.click();
    }
  };
  box.querySelector('button').focus({preventScroll:true});
}
export function row(...children){const r=el('div',null,'row');r.append(...children);return r;}
export function tags(text){return [...new Set(text.split(',').map(x=>x.trim()).filter(Boolean))];}
export function svg(){return document.createElementNS('http://www.w3.org/2000/svg','svg');}
// 모든 더보기 버튼이 쓰는 16px 가로 점 세 개 아이콘.
export function moreIcon(){
  const node=svg();
  node.setAttribute('viewBox','0 0 16 16');node.setAttribute('width','16');node.setAttribute('height','16');
  node.setAttribute('aria-hidden','true');node.classList.add('more-icon');
  for(const cx of [3,8,13]){
    const dot=document.createElementNS(node.namespaceURI,'circle');
    dot.setAttribute('cx',String(cx));dot.setAttribute('cy','8');dot.setAttribute('r','1.5');dot.setAttribute('fill','currentColor');
    node.append(dot);
  }
  return node;
}

// 위험 동작 확인. #modal 위에도 겹쳐 열 수 있도록 별도 dialog를 쓰고, 새 확인이 오면 이전 확인은 그때까지의 선택(accepted)으로 끝낸다.
let confirmState;
function confirmElement(){
  let node=document.getElementById('confirm-modal');
  if(node)return node;
  node=el('dialog',null,'confirm-dialog');
  node.id='confirm-modal';node.setAttribute('aria-labelledby','confirm-heading');node.setAttribute('aria-describedby','confirm-message');
  // close 이벤트는 닫은 뒤 비동기로 오므로, 그사이 새 확인이 열렸으면 이전 확인의 늦은 이벤트로 보고 새 확인을 건드리지 않는다.
  node.addEventListener('close',()=>{if(node.open)return;const state=confirmState;confirmState=null;state?.resolve(state.accepted);});
  document.body.append(node);
  return node;
}
export function confirmDialog({title,message,confirm,cancel='취소',danger=false}){
  const node=confirmElement(),state={accepted:false};
  const result=new Promise(resolve=>{state.resolve=resolve;});
  // 이전 확인이 이미 [확인]으로 닫혔지만 close 이벤트가 아직 오지 않았으면 그 선택을 지킨다.
  confirmState?.resolve(confirmState.accepted);
  confirmState=state;
  const heading=el('h2',title);heading.id='confirm-heading';
  const dismiss=button(cancel,()=>node.close());
  const accept=button(confirm,()=>{state.accepted=true;node.close();},danger?'danger-fill':'primary');
  const actions=row(dismiss,accept);actions.classList.add('confirm-actions');
  const body=el('p',message);body.id='confirm-message';
  node.replaceChildren(heading,body,actions);
  if(!node.open)node.showModal();
  dismiss.focus();
  return result;
}
// 창 닫기처럼 다른 흐름이 앞서야 할 때 열린 확인을 취소로 끝내고, 그 결과 처리가 시작된 뒤 돌아온다.
export function dismissConfirmDialog(){
  const node=document.getElementById('confirm-modal');
  if(!node?.open)return Promise.resolve();
  const closed=new Promise(resolve=>node.addEventListener('close',resolve,{once:true}));
  node.close();
  return closed;
}

// 되돌리기 알림. #status와 별도 자리에 하나만 두고, 새 알림·시간 초과·되돌리기로만 사라진다.
// 포인터나 초점이 알림 안에 있으면 남은 시간을 멈춘다. 사라질 때 되돌리지 않았으면 onExpire를 부른다.
let undoState;
function undoElement(){
  const node=$('undo-notice');
  if(!node.dataset.ready){
    node.dataset.ready='';
    const hold=()=>{
      const state=undoState;
      if(!state)return;
      const held=node.matches(':hover')||node.contains(document.activeElement);
      if(held&&state.timer){clearTimeout(state.timer);state.timer=null;state.left-=Date.now()-state.started;}
      else if(!held&&!state.timer)startUndoTimer(state);
    };
    for(const type of ['pointerenter','pointerleave','focusin','focusout'])node.addEventListener(type,()=>queueMicrotask(hold));
    node.querySelector('button').onclick=handle(runUndoNotice);
  }
  return node;
}
function startUndoTimer(state){
  state.started=Date.now();
  state.timer=setTimeout(()=>{if(undoState===state)endUndoNotice(true);},Math.max(0,state.left));
}
function endUndoNotice(expired){
  const state=undoState;
  if(!state)return null;
  undoState=null;clearTimeout(state.timer);
  const node=$('undo-notice');
  if(node.contains(document.activeElement))document.activeElement.blur();
  node.hidden=true;
  node.dispatchEvent(new Event('undochange'));
  if(expired)state.onExpire?.();
  return state;
}
export function undoNotice(message,onUndo,{timeout=10000,onExpire}={}){
  endUndoNotice(true);
  const node=undoElement();
  undoState={onUndo,onExpire,left:timeout};
  node.querySelector('span').textContent=message;
  node.hidden=false;
  node.dispatchEvent(new Event('undochange'));
  startUndoTimer(undoState);
}
export const hasUndoNotice=()=>Boolean(undoState);
export async function runUndoNotice(){
  const state=endUndoNotice(false);
  if(!state)return false;
  await state.onUndo();
  return true;
}
// onUndo가 주어지면 그 되돌리기의 알림일 때만 지운다.
export function dismissUndoNotice(onUndo){
  if(undoState&&(!onUndo||undoState.onUndo===onUndo))endUndoNotice(true);
}

// 메뉴 안의 화살표·Home·End 이동. 숨김·비활성 항목은 건너뛴다.
export function moveMenuFocus(menu,event){
  const items=[...menu.querySelectorAll('button')].filter(item=>!item.hidden&&!item.disabled);
  const index=items.indexOf(document.activeElement);
  const next={ArrowDown:(index+1)%items.length,ArrowUp:(index+items.length-1)%items.length,Home:0,End:items.length-1}[event.key];
  if(next===undefined)return false;
  event.preventDefault();items[next]?.focus();
  return true;
}
export function placeMenu(menu,x,y){
  menu.style.left=Math.max(4,Math.min(x,innerWidth-menu.offsetWidth-4))+'px';
  menu.style.top=Math.max(4,Math.min(y,innerHeight-menu.offsetHeight-4))+'px';
}
// 공용 컨텍스트 메뉴. 한 번에 하나만 열리고, 항목 실행·Esc·Tab으로 닫으면 returnFocus로 초점을 돌린다.
// submenu가 있는 항목은 → 또는 클릭으로 하위 목록을 열고, 하위 목록에서 ←·Esc는 상위 목록으로 돌아간다.
let contextMenu,menuState;
function contextMenuElement(){
  if(contextMenu)return contextMenu;
  contextMenu=el('div',null,'entry-menu context-menu');
  contextMenu.id='context-menu';contextMenu.popover='auto';contextMenu.setAttribute('role','menu');
  contextMenu.addEventListener('beforetoggle',event=>{
    if(event.newState!=='closed'||!menuState)return;
    if(menuState.anchor.hasAttribute('aria-expanded'))menuState.anchor.setAttribute('aria-expanded','false');
    menuState=null;
  });
  contextMenu.addEventListener('keydown',event=>{
    const state=menuState;
    if(!state||event.isComposing||event.keyCode===229||event.ctrlKey||event.altKey||event.metaKey)return;
    if(state.parent&&(event.key==='Escape'||event.key==='ArrowLeft')){event.preventDefault();showMenuLevel(state.parent);return;}
    if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();closeContextMenu();return;}
    if(event.key==='ArrowRight'){
      const item=state.items[[...contextMenu.children].indexOf(event.target)];
      if(item?.submenu&&!item.disabled){event.preventDefault();openSubmenu(item);}
      return;
    }
    moveMenuFocus(contextMenu,event);
  });
  document.body.append(contextMenu);
  return contextMenu;
}
function closeContextMenu(){
  const target=menuState?.returnFocus;
  contextMenu.hidePopover();
  if(target?.isConnected)target.focus({preventScroll:true});
}
// level: {items,label,parent,focusIndex}. parent가 있으면 하위 목록이다.
function showMenuLevel(level){
  menuState.items=level.items;menuState.parent=level.parent;
  contextMenu.setAttribute('aria-label',level.label??'');
  contextMenu.replaceChildren(...level.items.map(item=>{
    const node=button(item.label,()=>{
      if(item.back)return showMenuLevel(menuState.parent);
      if(item.submenu)return openSubmenu(item);
      closeContextMenu();
      return item.action();
    },item.style);
    node.setAttribute('role','menuitem');node.tabIndex=-1;
    node.disabled=Boolean(item.disabled);node.hidden=Boolean(item.hidden);
    if(item.submenu||item.haspopup)node.setAttribute('aria-haspopup',item.submenu?'menu':item.haspopup);
    if(item.command){node.dataset.command=item.command;lockCommand(node);}
    return node;
  }));
  placeMenu(contextMenu,menuState.x,menuState.y);
  const nodes=[...contextMenu.children];
  (nodes[level.focusIndex]??nodes.find(node=>!node.hidden&&!node.disabled))?.focus();
}
// 하위 목록 첫 줄은 '뒤로'이고, 상위 목록으로 돌아가면 하위 목록을 연 항목에 초점을 둔다.
function openSubmenu(item){
  const parent={items:menuState.items,label:contextMenu.getAttribute('aria-label'),parent:null,focusIndex:menuState.items.indexOf(item)};
  const {label,items}=item.submenu();
  showMenuLevel({items:[{label:'뒤로',back:true},...items],label,parent,focusIndex:1});
}
// 목록을 다시 그려 호출 위치가 바뀌면 그 안에서 연 메뉴를 닫는다.
export function hideContextMenu(container){
  if(!contextMenu?.matches(':popover-open')||!container.contains(menuState?.anchor))return;
  contextMenu.hidePopover();
}
export function createContextMenu(anchor,items,{returnFocus=anchor,label,event}={}){
  const menu=contextMenuElement();
  if(menu.matches(':popover-open')){
    // 열린 메뉴의 단추를 다시 누르면 메뉴를 닫기만 한다.
    if(menuState?.anchor===anchor&&event?.type==='click'){closeContextMenu();return;}
    menu.hidePopover();
  }
  const box=anchor.getBoundingClientRect(),point=event?.type==='contextmenu'&&event.button===2;
  menuState={anchor,returnFocus,x:point?event.clientX:box.left,y:point?event.clientY:box.bottom};
  returnFocus.focus({preventScroll:true});
  if(anchor.hasAttribute('aria-haspopup')){anchor.setAttribute('aria-controls',menu.id);anchor.setAttribute('aria-expanded','true');}
  menu.showPopover({source:anchor});
  showMenuLevel({items,label,parent:null});
}

export function finishOutsideAppMenu(event,finish){
  const inMenu=node=>node instanceof Element&&Boolean(node.closest('#app-menu [data-menu],#app-menu .app-commands'));
  if(!inMenu(event.relatedTarget)){finish();return;}
  const field=event.currentTarget;
  const wait=new AbortController();
  const resume=next=>{
    if(inMenu(next.target))return;
    wait.abort();
    if(next.target!==field&&field.isConnected)finish();
  };
  const options={capture:true,signal:wait.signal};
  document.addEventListener('focusin',resume,options);
  document.addEventListener('pointerdown',resume,options);
}
