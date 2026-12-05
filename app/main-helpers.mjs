import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {today} from '../domain/document.mjs';

export const themeModes=['system','light','dark'];
// 저장값이 없거나 손상되면 렌더러의 applyStoredTheme과 같은 'light'로 시작해 첫 실행 화면이 바뀌지 않게 한다(DESIGN.md: 밝은 테마가 기본).
export function readTheme(file) {
  try {const {theme}=JSON.parse(fs.readFileSync(file,'utf8'));return themeModes.includes(theme)?theme:'light';}
  catch {return 'light';}
}

const reserved=/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i;

// Windows 파일 이름 금지 문자·예약어·끝의 점/공백을 정리하고 120 코드 포인트로 제한한다.
export function safeFileName(name) {
  // 제어 문자를 파일 이름 금지 문자로 걸러내는 것이 의도이므로 규칙을 끈다.
  // eslint-disable-next-line no-control-regex
  const replaced=String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_');
  // 서로게이트 쌍이 갈라지지 않도록 코드 포인트 단위로 자른다.
  const safe=Array.from(replaced).slice(0,120).join('').replace(/[. ]+$/,'');
  if(!safe) return 'ScoreFolio';
  // 확장자가 붙어도 첫 점 앞의 줄기가 예약어면 Windows가 장치 이름으로 취급한다.
  const dot=safe.indexOf('.');
  const stem=dot<0 ? safe : safe.slice(0,dot);
  return reserved.test(stem.trimEnd()) ? stem+'_'+safe.slice(stem.length) : safe;
}

// 로컬 시간대 기준 YYYY-MM-DD. 인자가 없으면 문서 모듈의 today()를 그대로 쓴다.
export function localDate(date) {
  if(!date) return today();
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}

export const corruptPointerMessage='라이브러리 위치 파일이 손상되었습니다.';

const busyFileMessage='다른 프로그램이 파일을 사용 중입니다. 파일을 닫은 뒤 다시 시도하세요.';
const fsMessages={
  EPERM:busyFileMessage,
  EBUSY:busyFileMessage,
  ENOSPC:'저장 공간이 부족합니다. 공간을 확보한 뒤 다시 시도하세요.',
  EACCES:'이 위치에 쓸 권한이 없습니다. 다른 위치를 선택하세요.',
  EROFS:'읽기 전용 위치라 쓸 수 없습니다. 다른 위치를 선택하세요.',
  ENOENT:'파일이나 폴더를 찾을 수 없습니다. 위치를 확인한 뒤 다시 시도하세요.',
};

// 날 오류 메시지(경로·영문 설명)를 사용자에게 보이지 않도록 code가 있는 오류는 모두 안내 문구로 감싼다.
// 호출부가 오류 종류를 판별할 수 있게 원래 code는 새 오류에도 남긴다.
export function friendlyFsError(error) {
  const code=error?.code;
  if(typeof code!=='string') return error instanceof Error ? error : new Error(String(error));
  // 백업·복원 워커의 node:sqlite 오류(손상 파일, SQLite가 아닌 파일)는 다시 시도해도 같으므로 파일 자체의 문제로 안내한다.
  const message=Object.hasOwn(fsMessages,code) ? fsMessages[code] :
    code.startsWith('ERR_SQLITE_') ? '라이브러리 파일을 읽지 못했습니다. 손상되었거나 ScoreFolio 라이브러리 파일이 아닙니다.' :
    `파일을 처리하지 못했습니다. 다시 시도하세요. (${code})`;
  return Object.assign(new Error(message),{code});
}

// 포인터 파일이 없으면 null, 형식이 손상되었으면 손상 오류, 그 밖의 읽기 오류는 원인을 알 수 있는 오류를 던진다.
export function readLibraryPointer(file) {
  let text;
  try {text=fs.readFileSync(file,'utf8');}
  catch(e) {
    if(e?.code==='ENOENT') return null;
    throw friendlyFsError(e);
  }
  let value;
  try {value=JSON.parse(text);} catch {throw new Error(corruptPointerMessage);}
  if(typeof value?.path!=='string' || !value.path) throw new Error(corruptPointerMessage);
  return {path:value.path};
}

// 임시 파일에 쓴 뒤 rename해 포인터가 반쯤 쓰인 상태로 남지 않게 한다.
export function writeLibraryPointer(pointer,target) {
  try {
    fs.writeFileSync(pointer+'.tmp',JSON.stringify({path:target}),{flush:true});
    fs.renameSync(pointer+'.tmp',pointer);
  } catch(e) {throw friendlyFsError(e);}
}

// 위치 파일이 손상되었거나 대상 라이브러리가 없을 때 ask로 복구 방법을 고르게 한다(0 다시 시도, 1 기본 라이브러리, 2 종료). null이면 종료.
export async function locateLibrary({pointer,fallback,ask,exists=fs.existsSync,rename=fs.renameSync,now=()=>new Date()}) {
  for(;;) {
    let problem,readFailed=false;
    try {
      const saved=readLibraryPointer(pointer);
      if(!saved) return fallback;
      if(exists(saved.path)) return saved.path;
      problem='지정한 라이브러리를 찾을 수 없습니다. 데이터 드라이브를 연결한 뒤 다시 시도하세요.';
    } catch(e) {problem=e.message;readFailed=e.message!==corruptPointerMessage;}
    const response=await ask(problem);
    if(response===0) continue;
    if(response===2) return null;
    // 읽기 오류(권한·사용 중 등)는 포인터가 멀쩡할 수 있으므로 건드리지 않아 다음 실행에서 다시 읽게 한다.
    if(readFailed) return fallback;
    // 원래 위치 정보를 복구할 수 있도록 삭제하지 않고 이름만 바꿔 보존한다.
    rename(pointer,pointer+'.broken-'+now().toISOString().replace(/[:.]/g,'-'));
    return fallback;
  }
}

// 호출마다 고유한 임시 파일을 쓰고 promise 체인으로 직렬화해 연속 호출에도 마지막 값이 남게 한다. 한 번 실패해도 다음 쓰기는 이어진다.
export function createPreferenceWriter(file) {
  let chain=Promise.resolve();
  return mode=>{
    const run=async()=>{
      const temp=file+'.'+randomUUID()+'.tmp';
      try {
        await fs.promises.writeFile(temp,JSON.stringify({theme:mode}));
        await fs.promises.rename(temp,file);
      } catch(e) {
        await fs.promises.rm(temp,{force:true}).catch(()=>{});
        throw e;
      }
    };
    const result=chain.then(run);
    chain=result.catch(()=>{});
    return result;
  };
}

export function isWebUrl(text) {
  try {return ['http:','https:'].includes(new URL(text).protocol);} catch {return false;}
}

// 데이터 폴더 지정이 없으면 사용자 폴더 아래 ScoreFolio\library.sqlite를 쓴다. 사용자 폴더를 신뢰할 수 없으면 대체 경로 없이 사유만 돌려준다.
// 네트워크(UNC) 경로는 SQLite 잠금이 신뢰할 수 없어 거부한다.
export function defaultLibraryPath({dataDir,userData,getHome}) {
  if (dataDir) return {ok:true,path:path.join(userData,'library.sqlite')};
  let home;
  try {home=getHome();} catch {return {ok:false,reason:'home'};}
  if (!home || typeof home!=='string') return {ok:false,reason:'home'};
  const target=path.join(home,'ScoreFolio','library.sqlite');
  if (target.startsWith('\\\\')) return {ok:false,reason:'unc'};
  return {ok:true,path:target};
}

// userData를 바꿔야 하면 그 경로를, 기본값을 유지해야 하면 null을 돌려준다.
// Store(MSIX)판은 GitHub판이 만든 %APPDATA%\ScoreFolio를 가상화하지 않고 직접 쓰므로 설정과 단일 인스턴스 잠금이 섞인다.
// 실제 AppData에 없는 새 폴더(ScoreFolioStore)를 써야 패키지 안으로 가상화되어 두 판이 분리된다.
export function userDataOverride({dataDir,windowsStore,appData}) {
  if (dataDir) return path.resolve(dataDir);
  if (windowsStore===true) return path.join(appData,'ScoreFolioStore');
  return null;
}
