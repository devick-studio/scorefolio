export function enableArrowInput(field) {
  let key=null,dash=null,composingKey=false;
  const reset=()=>{key=dash=null;composingKey=false;};
  const atDash=()=>dash!==null && field.value===dash.value &&
    field.selectionStart===dash.end && field.selectionEnd===dash.end;
  const typed=(event,text)=>key===text && event.isTrusted && !event.isComposing &&
    event.inputType==='insertText' && event.data===text;

  field.addEventListener('keydown',event=>{
    // 한글 IME는 '-' 키도 keyCode 229로 전달하므로 직후 input 이벤트만 하이픈 판정에 쓴다.
    const ime=event.isTrusted && (event.isComposing || event.keyCode===229);
    if (!event.isTrusted || event.isComposing || event.keyCode===229 || event.ctrlKey || event.altKey || event.metaKey) {
      reset();
      composingKey=ime;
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
    // 조합 중 '-' 키는 조합 확정 input이 먼저 오므로, 그 뒤의 하이픈 input까지 IME 표시를 유지한다.
    const composing=event.isComposing || event.inputType==='insertCompositionText' || event.inputType==='deleteCompositionText';
    const end=field.selectionEnd;
    const inserted=event.isTrusted && event.inputType==='insertText' && event.data==='-';
    dash=inserted && (key==='-' || composingKey) && field.selectionStart===end && field.value[end-1]==='-'
      ?{value:field.value,end}:null;
    key=null;
    if (!composing) composingKey=false;
  });
}
