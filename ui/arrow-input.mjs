export function enableArrowInput(field) {
  let key=null,dash=null;
  const reset=()=>{key=dash=null;};
  const atDash=()=>dash!==null && field.value===dash.value &&
    field.selectionStart===dash.end && field.selectionEnd===dash.end;
  const typed=(event,text)=>key===text && event.isTrusted && !event.isComposing &&
    event.inputType==='insertText' && event.data===text;

  field.addEventListener('keydown',event=>{
    if (!event.isTrusted || event.isComposing || event.keyCode===229 || event.ctrlKey || event.altKey || event.metaKey) {
      reset();
      return;
    }
    if (event.key==='Shift') return;
    if (event.key!=='>') dash=null;
    key=event.key;
  });
  field.addEventListener('keyup',()=>{key=null;});
  for (const event of ['blur','pointerdown','compositionstart']) field.addEventListener(event,reset);
  field.addEventListener('selectionchange',()=>{if (!atDash()) dash=null;});

  field.addEventListener('beforeinput',event=>{
    if (event.defaultPrevented || !event.cancelable || !typed(event,'>') || !atDash()) return;
    const {end}=dash;
    reset();
    field.setSelectionRange(end-1,end);
    // Chromium의 입력 명령으로 실행 취소 기록과 기존 input 처리를 유지한다.
    if (field.ownerDocument.execCommand('insertText',false,'→')) event.preventDefault();
    else field.setSelectionRange(end,end);
  });
  field.addEventListener('input',event=>{
    const end=field.selectionEnd;
    dash=typed(event,'-') && field.selectionStart===end && field.value[end-1]==='-'
      ?{value:field.value,end}:null;
    key=null;
  });
}
