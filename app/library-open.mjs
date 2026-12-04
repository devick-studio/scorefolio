import fs from 'node:fs';
import path from 'node:path';
import {Store,newerLibraryMessage} from '../domain/store.mjs';
import {acquireLibraryLock} from './library-lock.mjs';
import {locateLibrary} from './main-helpers.mjs';

const unreachable={home:'사용자 폴더 위치를 확인할 수 없습니다.',unc:'네트워크 경로에는 라이브러리를 둘 수 없습니다.'};
const locationGuide='폴더 권한, Windows 보안의 랜섬웨어 방지(제어된 폴더 액세스), 네트워크·동기화 폴더인지 확인한 뒤 다시 시도하세요.';
const busy={message:'다른 ScoreFolio가 이 라이브러리를 사용 중입니다.',detail:'다른 창을 닫은 뒤 다시 시도하세요.'};
const newer={message:'라이브러리를 열 수 없습니다.',detail:newerLibraryMessage};

// 원인 오류는 friendlyFsError를 거치지 않고 message를 그대로 보인다. 제어된 폴더 액세스 차단은 EPERM으로 오는데
// friendlyFsError는 이를 "다른 프로그램이 사용 중"으로 바꿔 틀린 안내가 된다. 이 대화상자는 원인 진단용이라 날 메시지를 쓰는 예외로 둔다.
function locationProblem(where,error) {
  return {message:'라이브러리를 열 수 없습니다.',detail:[where,error?.message,locationGuide].filter(Boolean).join('\n\n')};
}

// 한 번 시도한다. 성공하면 {opened}, 실패하면 보일 대화상자 내용을 {problem}으로 돌려준다.
function attempt({chosen,defaultLibrary,acquireLock,openStore,mkdir}) {
  const isDefault=chosen===defaultLibrary;
  if(isDefault && !defaultLibrary.ok) return {problem:locationProblem(unreachable[defaultLibrary.reason])};
  const p=isDefault ? defaultLibrary.path : chosen;
  // 위치 파일이 가리키는 경로는 사용자가 고른 곳이므로 폴더를 새로 만들지 않는다.
  if(isDefault) {
    try {mkdir(path.dirname(p));} catch(error) {return {problem:locationProblem(p,error)};}
  }
  const lock=acquireLock(p);
  if(lock.status==='busy') return {problem:busy};
  // 잠금 파일이 손상된 경우 라이브러리 경로를 보이면 멀쩡한 라이브러리를 지우게 만들 수 있어 .lock 경로를 보인다.
  if(lock.status!=='locked') return {problem:locationProblem(p+'.lock',lock.error)};
  try {return {opened:{store:openStore(p),dbPath:p,lock}};}
  catch(error) {
    // 대화상자를 보이는 동안 다른 창이 이 라이브러리를 열 수 있도록 잠금을 먼저 푼다.
    lock.release();
    return {problem:error?.message===newerLibraryMessage ? newer : locationProblem(p,error)};
  }
}

// 반환: 열기에 성공하면 {store, dbPath, lock}, 사용자가 [종료]를 고르면 null.
export async function openLibrary({pointer,defaultLibrary,ask,confirmRetry,
  acquireLock=acquireLibraryLock,openStore=p=>new Store(p),
  mkdir=dir=>fs.mkdirSync(dir,{recursive:true})}) {
  for(;;) {
    // locateLibrary에는 defaultLibrary 객체를 fallback으로 그대로 넘긴다. 돌려받은 값이 문자열이면 위치 파일의 경로이고,
    // defaultLibrary 객체 자체면 기본 라이브러리를 고른 것이다. 기본 위치를 얻지 못했을 때 다른 경로로 대신 열지 않기 위해서다.
    const chosen=await locateLibrary({pointer,fallback:defaultLibrary,ask});
    if(chosen===null) return null;
    const {opened,problem}=attempt({chosen,defaultLibrary,acquireLock,openStore,mkdir});
    if(opened) return opened;
    if(!await confirmRetry(problem)) return null;
  }
}
