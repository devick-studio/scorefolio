export const $=id=>document.getElementById(id);
export function el(tag,text,cls) {
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
export function status(text,error=false) { $('status').textContent=text; $('status').classList.toggle('error',error); }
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
