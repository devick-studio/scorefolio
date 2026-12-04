import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFName, rgb } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { exportPdf, openSourcePdf } from '../app/pdf.mjs';
import { backupFile, exclusive, exportPdfFile, restoreFile, terminateWorkers } from '../app/worker.mjs';
import { Store } from '../domain/store.mjs';

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'scorefolio-worker-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 쪽마다 외형 스트림이 있는 도장 주석을 둔 원본 PDF를 만든다.
async function annotatedPdf(count) {
  const src = await PDFDocument.create(), ctx = src.context;
  for (let i = 0; i < count; i++) {
    const page = src.addPage([100, 100]);
    page.drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 1, 1) });
    const form = ctx.register(ctx.flateStream('1 0 0 rg 0 0 20 10 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 20, 10] }));
    const stamp = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [10, 60, 50, 80], AP: { N: form }, F: 4 }));
    page.node.set(PDFName.of('Annots'), ctx.obj([stamp]));
  }
  return src.save();
}

const scene = (assetId, sourcePage) => ({ items: [{
  id: 'score' + sourcePage, kind: 'score', assetId, sourcePage, x: 0, y: 0, w: 100, h: 100, angle: 0,
  nativeWidth: 100, nativeHeight: 100, crop: { x: 0, y: 0, w: 100, h: 100 }
}] });

test('PDF 내보내기 워커는 같은 원본 PDF를 한 번만 연다', async () => {
  const bytes = await annotatedPdf(5);
  let opened = 0, destroyed = 0;
  const openPdf = async data => {
    opened++;
    const doc = await openSourcePdf(data), task = doc.loadingTask, destroy = task.destroy.bind(task);
    task.destroy = () => { destroyed++; return destroy(); };
    return doc;
  };
  const progress = [];
  const pages = [0, 1, 2, 3, 4].map(n => scene('pdf', n));
  const { bytes: out } = await exportPdf(pages, async () => ({ bytes, mime: 'application/pdf' }), 0, { openPdf, onProgress: p => progress.push(p) });
  assert.equal(opened, 1);
  assert.equal(destroyed, 1, '끝나면 캐시한 문서를 닫는다');
  assert.equal((await PDFDocument.load(out)).getPageCount(), 5);
  assert.deepEqual(progress, [1, 2, 3, 4, 5].map(done => ({ done, total: 5 })));
});

test('PDF 내보내기는 원본 문서 정리가 실패해도 결과나 원래 오류를 가리지 않는다', async () => {
  const bytes = await annotatedPdf(2);
  const pages = [0, 1].map(n => scene('pdf', n));
  const getAsset = async () => ({ bytes, mime: 'application/pdf' });
  // 실제 pdfjs 문서를 닫은 뒤 destroy를 거부시켜 정리 실패를 재현한다.
  const opener = failPage => async data => {
    const doc = await openSourcePdf(data), task = doc.loadingTask, destroy = task.destroy.bind(task);
    task.destroy = async () => { await destroy(); throw new Error('정리 오류'); };
    if (failPage) doc.getPage = async () => { throw new Error('원래 오류'); };
    return doc;
  };
  for (const layout of ['single', 'spread']) {
    await assert.rejects(exportPdf(pages, getAsset, 0, { openPdf: opener(true), layout }), { message: '원래 오류' }, layout);
    const { bytes: out } = await exportPdf(pages, getAsset, 0, { openPdf: opener(false), layout });
    assert.equal((await PDFDocument.load(out)).getPageCount(), layout === 'single' ? 2 : 1, layout);
  }
});

test('백업 워커는 VACUUM INTO 결과를 검증한 뒤 이름을 바꾼다', async t => {
  const dir = folder(t);
  const broken = join(dir, 'broken.sqlite');
  const db = new DatabaseSync(broken);
  db.exec('CREATE TABLE other(x); INSERT INTO other VALUES(1);');
  db.close();
  const target = join(dir, 'backup.sqlite');
  await assert.rejects(backupFile(broken, target), /ScoreFolio|라이브러리|형식/);
  assert.equal(existsSync(target), false);
  assert.deepEqual(readdirSync(dir), ['broken.sqlite']);
  const destination = join(dir, 'restore');
  mkdirSync(destination);
  await assert.rejects(restoreFile(broken, join(destination, 'next.sqlite')), /「broken\.sqlite」 복원 실패 · 지원하는 ScoreFolio 라이브러리 형식이 아닙니다\./);
  assert.deepEqual(readdirSync(destination), []);
  // SQLite가 아닌 파일은 SQLite 오류(ERR_SQLITE_ERROR)가 나므로 영문 날 메시지 대신 라이브러리 파일 안내를 보인다.
  const junk = join(dir, 'junk.sqlite');
  writeFileSync(junk, 'not a database '.repeat(20));
  await assert.rejects(restoreFile(junk, join(destination, 'next.sqlite')),
    { message: '「junk.sqlite」 복원 실패 · 라이브러리 파일을 읽지 못했습니다. 손상되었거나 ScoreFolio 라이브러리 파일이 아닙니다.' });
  assert.deepEqual(readdirSync(destination), []);
  rmSync(junk);
  rmSync(destination, { recursive: true });

  // 앱처럼 WAL 연결이 열려 있고 체크포인트 전 변경이 있어도 별도 읽기 연결로 최신 내용을 백업한다.
  const live = join(dir, 'live.sqlite');
  const store = new Store(live);
  const png = Uint8Array.from(createCanvas(20, 20).toBuffer('image/png'));
  const { id } = store.putAsset(png, 'image/png');
  assert.ok(existsSync(live + '-wal'));
  const copy = join(dir, 'live-backup.sqlite');
  assert.equal(await backupFile(live, copy), copy);
  const restored = join(dir, 'restored.sqlite');
  Store.restoreTo(copy, restored);
  const check = new Store(restored);
  try { assert.equal(check.asset(id).mime, 'image/png'); } finally { check.close(); store.close(); }
  assert.equal(readdirSync(dir).some(name => name.endsWith('.tmp')), false);
});

test('exportPdf 실패 시 임시 파일을 남기지 않는다', async t => {
  const dir = folder(t);
  const file = join(dir, '주일.pdf');
  const getAsset = () => ({ bytes: new Uint8Array([71, 73, 70, 56]), mime: 'image/gif' });
  await assert.rejects(exportPdfFile(file, [scene('gif', 0)], getAsset, 0), error => {
    assert.match(error.message, /주일\.pdf/);
    assert.match(error.message, /지원하는 원본은 PDF, PNG, JPEG입니다\./);
    return true;
  });
  assert.deepEqual(readdirSync(dir), []);

  // 앱을 닫아 워커를 중단해도 임시 파일과 백업 중간 파일을 남기지 않는다.
  const bytes = await annotatedPdf(20);
  let started;
  const running = new Promise(resolve => { started = resolve; });
  const pending = exportPdfFile(file, Array.from({ length: 20 }, (_, n) => scene('pdf', n)), () => ({ bytes, mime: 'application/pdf' }), 0, started);
  const live = join(dir, 'live.sqlite');
  const store = new Store(live);
  const exportStopped = assert.rejects(pending, /중단/);
  await running;
  const backup = backupFile(live, join(dir, 'backup.sqlite'));
  const stopped = Promise.all([exportStopped, assert.rejects(backup, /중단/)]);
  await terminateWorkers();
  await stopped;
  store.close();
  assert.deepEqual(readdirSync(dir).filter(name => !name.startsWith('live.sqlite')), []);
});

test('같은 종류의 작업이 진행 중이면 새 요청을 거절한다', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const exportJob = exclusive('exportPdf', () => gate);
  const backupJob = exclusive('backup', async () => 'backup');
  const restoreJob = exclusive('restore', async () => 'restore');
  const first = exportJob();
  await assert.rejects(exportJob(), { message: '이미 진행 중인 작업이 있습니다.' });
  assert.equal(await backupJob(), 'backup', 'PDF 내보내기는 라이브러리 파일을 쓰지 않으므로 백업과 함께 실행할 수 있다');
  release(true);
  assert.equal(await first, true);
  let finish;
  const slowBackup = exclusive('backup', () => new Promise(resolve => { finish = resolve; }))();
  await assert.rejects(restoreJob(), { message: '이미 진행 중인 작업이 있습니다.' });
  finish('done');
  assert.equal(await slowBackup, 'done');
  assert.equal(await restoreJob(), 'restore');
});
