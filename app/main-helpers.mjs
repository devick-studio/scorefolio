import fs from 'node:fs';
import {today} from '../domain/document.mjs';

export const themeModes=['system','light','dark'];
// 저장값이 없거나 손상되면 렌더러의 applyStoredTheme과 같은 'light'로 시작해 첫 실행 화면이 바뀌지 않게 한다(DESIGN.md: 밝은 테마가 기본).
export function readTheme(file) {
  try {const {theme}=JSON.parse(fs.readFileSync(file,'utf8'));return themeModes.includes(theme)?theme:'light';}
  catch {return 'light';}
}

const reserved=/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// Windows 파일 이름 금지 문자·예약어·끝의 점/공백을 정리하고 120자로 제한한다.
export function safeFileName(name) {
  // 제어 문자를 파일 이름 금지 문자로 걸러내는 것이 의도이므로 규칙을 끈다.
  // eslint-disable-next-line no-control-regex
  let safe=String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,120);
  if(reserved.test(safe)) safe+='_';
  return safe;
}

// 로컬 시간대 기준 YYYY-MM-DD. 인자가 없으면 문서 모듈의 today()를 그대로 쓴다.
export function localDate(date) {
  if(!date) return today();
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}

export const corruptPointerMessage='라이브러리 위치 파일이 손상되었습니다.';

// 포인터 파일이 없으면 null, 손상되었으면 오류를 던진다.
export function readLibraryPointer(file) {
  if(!fs.existsSync(file)) return null;
  let value;
  try {value=JSON.parse(fs.readFileSync(file,'utf8'));} catch {throw new Error(corruptPointerMessage);}
  if(typeof value?.path!=='string' || !value.path) throw new Error(corruptPointerMessage);
  return {path:value.path};
}

export function friendlyFsError(error) {
  if(error?.code==='EPERM' || error?.code==='EBUSY') return new Error('다른 프로그램이 파일을 사용 중입니다. 파일을 닫은 뒤 다시 시도하세요.');
  if(error?.code==='ENOSPC') return new Error('저장 공간이 부족합니다. 공간을 확보한 뒤 다시 시도하세요.');
  if(error?.code==='EACCES') return new Error('이 위치에 쓸 권한이 없습니다. 다른 위치를 선택하세요.');
  return error instanceof Error ? error : new Error(String(error));
}

export function isWebUrl(text) {
  try {return ['http:','https:'].includes(new URL(text).protocol);} catch {return false;}
}
