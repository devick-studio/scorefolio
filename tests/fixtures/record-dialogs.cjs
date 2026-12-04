// 시험 전용 preload: 시작 흐름의 메시지 상자를 실제로 띄우지 않고 호출만 기록한 뒤, 시험이 답할 때까지 기다리게 한다.
// 같은 답을 즉시 돌려주면 다시 시도 루프가 이벤트 루프에 양보하지 않아 메인 프로세스가 멈추므로, 답은 __answerDialog(n)으로만 준다.
const {app,dialog}=require('electron');
globalThis.__dialogs=[];
const pending=[];
globalThis.__answerDialog=response=>{
  const resolve=pending.shift();
  if(!resolve) return false;
  resolve({response});
  return true;
};
// (options)와 (window, options) 두 호출 형태를 모두 받는다.
dialog.showMessageBox=(first,second)=>{
  const options=second ?? first;
  globalThis.__dialogs.push({message:options.message,detail:options.detail,buttons:options.buttons});
  return new Promise(resolve=>pending.push(resolve));
};
// 시작 오류 상자는 메인 스레드를 막는 모달이므로 기록만 한다.
globalThis.__errors=[];
dialog.showErrorBox=(title,message)=>{globalThis.__errors.push(title+': '+message);};
// 종료 선택 뒤 app.quit()으로 프로세스가 사라지면 기록을 읽을 수 없으므로 호출만 기록한다.
app.quit=()=>{globalThis.__quits=(globalThis.__quits||0)+1;};
