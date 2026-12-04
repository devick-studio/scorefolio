import {DatabaseSync} from 'node:sqlite';

// 라이브러리 DB 자체는 WAL을 쓰므로 DB에 잠금을 걸면 읽기 연결과 섞인다.
// 그래서 <라이브러리>.lock 이라는 별도 SQLite 파일에 BEGIN EXCLUSIVE를 걸어 프로세스 간 상호 배제만 맡긴다.
// - journal은 기본 DELETE를 유지한다(WAL로 바꾸면 -wal/-shm 파일과 공유 메모리가 생겨 판 사이 잠금이 흐려진다).
// - timeout 0: 다른 인스턴스가 쥐고 있으면 기다리지 않고 즉시 busy로 알려야 시작 흐름이 멈추지 않는다.
// - 연결은 release() 클로저가 붙들고 있어야 한다. 가비지 컬렉션으로 닫히면 잠금이 조용히 풀린다.
// - 프로세스가 강제 종료돼도 OS가 파일 잠금을 회수하므로 다음 실행은 바로 성공한다.
// - .lock 파일은 지우지 않는다. 지우는 순간 다른 인스턴스가 새 파일을 만들어 잠금이 이중으로 잡힐 수 있다.
const SQLITE_BUSY=5;

export function acquireLibraryLock(dbPath) {
  let db;
  try {
    db=new DatabaseSync(dbPath+'.lock',{timeout:0});
    db.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    try {db?.close();} catch {/* 이미 닫혔거나 열리지 않은 연결이다. */}
    // node:sqlite는 확장 결과 코드를 그대로 내므로 하위 8비트로 기본 코드를 비교한다.
    if (typeof error?.errcode==='number' && (error.errcode&0xff)===SQLITE_BUSY) return {status:'busy'};
    return {status:'error',error};
  }
  let held=db;
  return {status:'locked',release() {
    if (!held) return;
    const target=held;
    held=null;
    target.close();
  }};
}
