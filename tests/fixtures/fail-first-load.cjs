// 시험 전용 preload: 앱 코드 변경 없이 scorefolio 프로토콜 핸들러가 항상 예외를 던지게 해 첫 로드를 실패시킨다.
// 시작 실패는 시험이 개입하기 전에 일어날 수 있으므로 오류 상자 기록도 여기서 대신한다(실제 모달은 띄우지 않음).
const {app,protocol,dialog}=require('electron');
globalThis.__errors=[];
dialog.showErrorBox=(title,message)=>{globalThis.__errors.push(title+': '+message);};
// 시작 오류 뒤 호출되는 app.quit()으로 프로세스가 사라지면 기록을 읽을 수 없으므로 종료도 막고 호출만 기록한다.
app.quit=()=>{globalThis.__quits=(globalThis.__quits||0)+1;};
const handle=protocol.handle.bind(protocol);
protocol.handle=(scheme,handler)=>handle(scheme,()=>{throw new Error('시험용 로드 실패');});
