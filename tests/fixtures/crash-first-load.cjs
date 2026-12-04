// 시험 전용 preload: 첫 로드의 탐색이 확정되는 시점(did-navigate, 로드 완료 전)에 렌더러를 강제로 중단시켜 시작 오류 경로를 검증한다.
// 오류 상자와 종료는 fail-first-load.cjs와 같은 방식으로 기록만 한다.
const {app,dialog}=require('electron');
globalThis.__errors=[];
dialog.showErrorBox=(title,message)=>{globalThis.__errors.push(title+': '+message);};
app.quit=()=>{globalThis.__quits=(globalThis.__quits||0)+1;};
app.on('web-contents-created',(_event,contents)=>contents.once('did-navigate',()=>contents.forcefullyCrashRenderer()));
