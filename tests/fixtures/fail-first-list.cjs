// 시험 전용 preload: 첫 folio:list 호출만 실패시켜 시작 실패 화면([백업에서 복원])을 띄운다.
const {ipcMain}=require('electron');
const handle=ipcMain.handle.bind(ipcMain);
let failed=false;
ipcMain.handle=(channel,listener)=>handle(channel,channel==='folio:list'
  ?(...args)=>{if(!failed){failed=true;throw new Error('시험용 목록 실패');}return listener(...args);}
  :listener);
