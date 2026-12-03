export const $=id=>document.getElementById(id);
export function el(tag,text,cls) {
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
// 진행 표시(busy)는 진행 문구에만 붙이므로 다른 상태 문구를 쓰면 뗀다.
export function status(text,error=false) { $('status').textContent=text; $('status').classList.toggle('error',error); $('status').classList.remove('busy'); }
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
