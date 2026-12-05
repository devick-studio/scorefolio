import {isMinorKey,keyModeMismatch,transpose} from '../domain/chords.mjs';
import {button,el,field,row} from './controls.mjs';

let panel,returnFocus;

// 조옮김 계산기는 찾기 창처럼 뒤의 화면을 계속 쓸 수 있는 떠 있는 창이다. 닫아도 입력값과 위치를 유지한다.
export function openChordPanel({status}){
  panel??=createPanel(status);
  // 닫을 때 초점을 창을 열기 전 자리로 돌려준다. 이미 열려 있으면 처음 연 자리를 유지한다.
  if(panel.hidden||!panel.isConnected)returnFocus=document.activeElement;
  if(!panel.isConnected)document.body.append(panel);
  panel.hidden=false;
  const collapse=panel.querySelector('[data-collapse]');
  collapse.textContent='접기';collapse.setAttribute('aria-expanded','true');
  panel.querySelector('.floating-panel__body').hidden=false;
  keepInView(panel);
  panel.querySelector('textarea').focus();
}

function keepInView(node){
  const box=node.getBoundingClientRect();
  const left=Math.min(Math.max(0,box.left),Math.max(0,innerWidth-box.width));
  const top=Math.min(Math.max(0,box.top),Math.max(0,innerHeight-box.height));
  if(left!==box.left||top!==box.top)Object.assign(node.style,{left:left+'px',top:top+'px',right:'auto'});
}

function createPanel(status){
  const node=el('section',null,'floating-panel');
  node.setAttribute('role','dialog');node.setAttribute('aria-modal','false');
  node.setAttribute('aria-labelledby','chord-panel-title');
  const header=el('header',null,'floating-panel__header'),title=el('h2','조옮김 계산기');
  title.id='chord-panel-title';
  const collapse=button('접기',()=>{
    const open=body.hidden;
    body.hidden=!open;
    collapse.textContent=open?'접기':'펼치기';
    collapse.setAttribute('aria-expanded',String(open));
    keepInView(node);
  });
  collapse.dataset.collapse='';collapse.setAttribute('aria-expanded','true');
  const hide=()=>{
    node.hidden=true;
    if(returnFocus?.isConnected)returnFocus.focus();
    returnFocus=null;
  };
  const close=button('닫기',hide);
  header.append(title,row(collapse,close));
  const body=el('div',null,'floating-panel__body');
  const from=field('시작 키','C'),to=field('목표 키','D'),input=field('코드 진행','',{multi:true}),output=field('계산 결과','',{multi:true});
  input.control.placeholder='C  G/B  Am  F';output.control.readOnly=true;
  // 경고와 오류는 입력 아래 같은 상자에 보인다. 오류로 결과를 믿을 수 없으면 결과를 비우고 복사를 막는다.
  const message=el('p',null,'dialog-message');message.setAttribute('aria-live','polite');
  const copy=button('결과 복사',async()=>{if(output.control.value){await navigator.clipboard.writeText(output.control.value);status('코드 진행을 복사했습니다.');}});
  const mode=key=>isMinorKey(key)?'단조':'장조';
  const show=()=>{
    const start=from.control.value.trim(),end=to.control.value.trim();
    let result='',notice='';
    try{
      // 코드를 입력하기 전에도 두 키만으로 장·단조 불일치를 알린다. 계산과 복사는 코드가 있을 때만 채운다.
      // 장·단조가 다르면 계산은 하되, 시작 키와 같은 종류의 목표 키를 예로 든다.
      if(keyModeMismatch(start,end))notice='시작 키는 '+mode(start)+', 목표 키는 '+mode(end)+'입니다. 같은 종류의 키를 고르세요. 예: '+
        start+' → '+end.replace(/m$/,'')+(isMinorKey(start)?'m':'');
      if(input.control.value.trim())result=transpose(input.control.value,start,end);
    }catch(e){result='';notice=e.message;}
    output.control.value=result;copy.disabled=!result;message.textContent=notice;
  };
  for(const f of [from,to,input])f.control.oninput=show;
  show();
  body.append(row(from.wrap,to.wrap),input.wrap,message,output.wrap,copy,el('p','계산 결과는 코드에만 적용됩니다. 오선의 음표와 조표는 원본을 유지합니다.','muted'));
  node.append(header,body);
  node.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing)return;
    event.preventDefault();event.stopPropagation();
    hide();
  });
  // 머리글을 끌어 창을 옮긴다. 버튼 위에서 시작한 누름은 버튼 동작에 둔다.
  header.addEventListener('pointerdown',event=>{
    if(event.button!==0||event.target.closest('button'))return;
    const box=node.getBoundingClientRect(),dx=event.clientX-box.left,dy=event.clientY-box.top;
    header.setPointerCapture(event.pointerId);
    const move=next=>{
      Object.assign(node.style,{left:(next.clientX-dx)+'px',top:(next.clientY-dy)+'px',right:'auto'});
      keepInView(node);
    };
    const end=()=>{header.removeEventListener('pointermove',move);header.removeEventListener('pointerup',end);header.removeEventListener('pointercancel',end);};
    header.addEventListener('pointermove',move);
    header.addEventListener('pointerup',end);
    header.addEventListener('pointercancel',end);
  });
  return node;
}
