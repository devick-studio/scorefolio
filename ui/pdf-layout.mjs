import {el,row,button} from './controls.mjs';

const KEY='scorefolio.pdfLayout';
const OPTIONS=[['single','한 쪽씩 (A4 세로)'],['spread','두 쪽씩 (A4 가로)']];

// 저장소 접근이 막히거나 값이 손상돼도 내보내기가 멈추지 않도록 항상 한 쪽씩으로 되돌린다.
export function readPdfLayout(){
  try {return localStorage.getItem(KEY)==='spread'?'spread':'single';}
  catch {return 'single';}
}

// PDF 미리보기 창 위에서도 열 수 있어야 하므로 #modal을 교체하지 않고 별도 dialog를 겹쳐 연다.
export function openPdfLayoutSettings(){
  let box=document.getElementById('pdf-layout-modal');
  if(!box){
    box=el('dialog',null,'confirm-dialog');
    box.id='pdf-layout-modal';box.setAttribute('aria-labelledby','pdf-layout-heading');
    document.body.append(box);
  }
  const heading=el('h2','PDF 내보내기 설정');heading.id='pdf-layout-heading';
  const group=el('fieldset',null,'pdf-layout-options');
  group.append(el('legend','페이지 배치'));
  const current=readPdfLayout();
  for(const [value,text] of OPTIONS){
    const label=el('label',null,'pdf-layout-option'),input=el('input');
    input.type='radio';input.name='pdf-layout';input.value=value;input.checked=value===current;
    // 고르는 즉시 저장한다. 저장하지 못하면 다음 읽기에서 한 쪽씩으로 처리된다.
    input.onchange=()=>{try {localStorage.setItem(KEY,value);}catch {/* 기본 배치를 쓴다. */}};
    label.append(input,el('span',text));
    group.append(label);
  }
  const actions=row(button('닫기',()=>box.close(),'primary'));
  actions.classList.add('confirm-actions');
  box.replaceChildren(heading,group,actions);
  if(!box.open)box.showModal();
  group.querySelector('input:checked').focus();
}
