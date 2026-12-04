import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, rmSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, tempPath, validateFile } from '../domain/store.mjs';
import { friendlyFsError } from './main-helpers.mjs';

// 이 모듈은 메인 프로세스에서 작업을 맡기는 쪽과 워커 스레드에서 실행하는 쪽을 함께 둔다.

const tasks = {
  async exportPdf({ pages, assets, marginMm, layout }) {
    const { exportPdf } = await import('./pdf.mjs');
    const getAsset = id => {
      if (!Object.hasOwn(assets, id)) throw new Error('악보 원본을 찾을 수 없습니다.');
      return assets[id];
    };
    const { bytes, missingGlyphs } = await exportPdf(pages, getAsset, marginMm, {
      layout,
      onProgress: progress => parentPort.postMessage({ type: 'progress', ...progress })
    });
    return { result: { bytes, missingGlyphs }, transfer: [bytes.buffer] };
  },
  backup({ dbPath, stage }) {
    // 앱의 쓰기 연결과 별개인 읽기 연결이다. WAL에 남은 최신 변경도 VACUUM INTO 결과에 포함된다.
    const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
    try { db.prepare('VACUUM INTO ?').run(stage); } finally { db.close(); }
    parentPort.postMessage({ type: 'progress', done: 1, total: 2 });
    validateFile(stage);
    return { result: {} };
  },
  restore({ backupPath, next, stage }) {
    Store.restoreTo(backupPath, next, stage);
    return { result: {} };
  }
};

if (!isMainThread) {
  const { task, payload } = workerData;
  try {
    const { result, transfer = [] } = await tasks[task](payload);
    parentPort.postMessage({ type: 'result', result }, transfer);
  } catch (error) {
    parentPort.postMessage({ type: 'error', message: error?.message ?? String(error), code: error?.code });
  }
}

const busyMessage = '이미 진행 중인 작업이 있습니다.';
const stoppedMessage = '작업이 중단되었습니다. 다시 시도하세요.';
// 백업과 복원은 모두 라이브러리 파일을 다루므로 함께 실행하지 않는다. PDF 내보내기는 원본을 미리 복사해 넘기므로 따로 실행한다.
const lanes = { exportPdf: 'pdf', backup: 'library', restore: 'library' };
const runningLanes = new Set();
// 진행 중인 워커와 중단할 때 메인이 지울 중간 파일. terminate하면 워커의 finally가 실행되지 않는다.
const workers = new Map();

export function exclusive(task, fn) {
  return async (...args) => {
    const lane = lanes[task];
    if (runningLanes.has(lane)) throw new Error(busyMessage);
    runningLanes.add(lane);
    try { return await fn(...args); } finally { runningLanes.delete(lane); }
  };
}

export function runWorker(task, payload, { transferList = [], onProgress, cleanup = [] } = {}) {
  return new Promise((resolve, reject) => {
    // transferList로 넘긴 버퍼는 메인에서 분리되므로 호출자는 이후 다시 쓰지 않는다.
    const worker = new Worker(new URL(import.meta.url), { workerData: { task, payload }, transferList });
    workers.set(worker, cleanup);
    let settled = false;
    const settle = (finish, value) => {
      if (settled) return;
      settled = true;
      workers.delete(worker);
      void worker.terminate();
      finish(value);
    };
    worker.on('message', message => {
      if (message.type === 'progress') onProgress?.({ done: message.done, total: message.total });
      else if (message.type === 'result') settle(resolve, message.result);
      else settle(reject, Object.assign(new Error(message.message), message.code ? { code: message.code } : {}));
    });
    worker.on('error', error => settle(reject, error));
    worker.on('exit', () => settle(reject, new Error(stoppedMessage)));
  });
}

export function hasWorkers() { return workers.size > 0; }

// 앱을 끝낼 때 호출한다. 워커가 멈춘 뒤 남은 중간 파일을 지운다.
export async function terminateWorkers() {
  await Promise.all([...workers].map(async ([worker, cleanup]) => {
    await worker.terminate();
    for (const file of cleanup) {
      try { rmSync(file, { force: true }); } catch { /* 임시 파일 정리 실패는 작업 결과에 영향이 없다 */ }
    }
  }));
}

function failure(file, action, error) {
  const friendly = friendlyFsError(error);
  return new Error('「' + basename(file) + '」 ' + action + ' 실패 · ' + friendly.message);
}

export async function exportPdfFile(file, pages, getAsset, marginMm, onProgress, layout = 'single') {
  try {
    const assets = {}, transferList = [];
    for (const scene of pages) for (const item of scene.items) {
      if (item.kind !== 'score' || Object.hasOwn(assets, item.assetId)) continue;
      const { bytes, mime } = getAsset(item.assetId);
      // 다른 데이터와 공유하는 버퍼는 넘길 수 없으므로 원본만 담은 버퍼를 만든다.
      const own = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
      assets[item.assetId] = { bytes: own, mime };
      transferList.push(own.buffer);
    }
    const { bytes, missingGlyphs } = await runWorker('exportPdf', { pages, assets, marginMm, layout }, { transferList, onProgress });
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, file);
    } finally { await rm(temp, { force: true }); }
    return { file, missingGlyphs };
  } catch (error) { throw failure(file, 'PDF 내보내기', error); }
}

export async function backupFile(dbPath, destination, onProgress) {
  const stage = tempPath(destination);
  try {
    if (existsSync(destination + '-wal') || existsSync(destination + '-journal')) {
      throw new Error('사용 중인 라이브러리와 다른 백업 파일을 선택해 주세요.');
    }
    await runWorker('backup', { dbPath, stage }, { onProgress, cleanup: [stage] });
    await rename(stage, destination);
    return destination;
  } catch (error) {
    throw failure(destination, '백업', error);
  } finally { await rm(stage, { force: true }); }
}

export async function restoreFile(backupPath, next) {
  const stage = tempPath(next);
  try {
    await runWorker('restore', { backupPath, next, stage }, { cleanup: [stage, next] });
    return next;
  } catch (error) {
    // next는 이번 복원을 위해 만든 새 경로이므로 실패하면 워커가 남긴 파일까지 지운다.
    await rm(stage, { force: true });
    await rm(next, { force: true });
    throw failure(backupPath, '복원', error);
  }
}
