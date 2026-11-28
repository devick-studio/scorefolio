import { exportPdf } from '../app/pdf.mjs';
import { inversePoint, scoreMatrix, transformPoint } from '../domain/geometry.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, degrees, rgb } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';

const score = {
  id: 'score',
  kind: 'score',
  assetId: 'pdf',
  sourcePage: 0,
  nativeWidth: 100,
  nativeHeight: 80,
  x: 40,
  y: 60,
  w: 120,
  h: 80,
  angle: 0,
  crop: { x: 10, y: 10, w: 60, h: 40 }
};
const layer = { id: 'layer', kind: 'mask', x: 45, y: 65, w: 110, h: 70, color: '#0000ff' };
const marking = {
  id: 'mark',
  kind: 'mask',
  parentId: 'score',
  x: 0,
  y: 0,
  w: 30,
  h: 25,
  color: '#ffff00',
  opacity: 0.5
};

async function samplePdf() {
  const document = await PDFDocument.create();
  const page = document.addPage([150, 140]);
  page.setCropBox(12, 18, 80, 100);
  page.setRotation(degrees(90));
  page.drawRectangle({ x: 12, y: 18, width: 80, height: 100, color: rgb(1, 0, 0) });
  page.drawRectangle({ x: 37, y: 48, width: 8, height: 12, color: rgb(0, 1, 0) });
  document.addPage([72, 50]);
  return document.save();
}

test('잘린 원본의 중심 회전과 비균등 크기에서 마킹의 위치가 왕복한다', async () => {
  const matrix = scoreMatrix({ ...score, angle: 90 });
  const corner = transformPoint(matrix, 10, 10);
  assert.ok(Math.abs(corner.x - 140) < 1e-8 && Math.abs(corner.y - 40) < 1e-8);
  const point = inversePoint(matrix, 100, 100);
  assert.ok(Math.abs(point.x - 40) < 1e-8 && Math.abs(point.y - 30) < 1e-8);
});

test('원본 회전·클립과 단일 그리기 순서를 출력 픽셀에서 보존한다', async () => {
  const asset = { bytes: await samplePdf(), mime: 'application/pdf' };
  const text = {
    kind: 'text',
    id: 'lyric',
    x: 45,
    y: 200,
    size: 28,
    text: '한글 가사 ♯ ♭ →',
    color: '#000000'
  };
  const bytes = await exportPdf(
    [{ items: [score, layer, marking, text], form: '후렴', key: 'D' }],
    async () => asset
  );
  const document = await getDocument({ data: bytes.slice() }).promise;
  try {
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    const sample = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
    assert.deepEqual(sample(38, 68), [255, 255, 255]);
    assert.deepEqual(sample(150, 100), [0, 0, 255]);
    const blended = sample(53, 72);
    assert.ok(
      blended.every(v => Math.abs(v - 128) <= 1),
      JSON.stringify(blended)
    );
    assert.deepEqual(sample(158, 100), [255, 0, 0]);
    const extracted = (await page.getTextContent()).items.map(i => i.str).join(' ');
    for (const string of [text.text, '후렴', 'D']) assert.ok(extracted.includes(string));
    for (const [left, right] of [
      [46, 71],
      [72, 97],
      [107, 132],
      [133, 158],
      [172, 187],
      [203, 212],
      [223, 248]
    ]) {
      const ink = ctx.getImageData(left, 200, right - left, 35).data;
      assert.ok(
        ink.some((channel, index) => index % 4 === 0 && channel < 150),
        '글리프 영역 ' + left
      );
    }
  } finally {
    await document.loadingTask.destroy();
  }
});

test('빈 원본 페이지를 온전한 빈 페이지로 내보내고 깨진 원본은 오류로 알린다', async () => {
  const ok = await exportPdf(
    [{ items: [{ ...score, sourcePage: 1, nativeWidth: 72, nativeHeight: 50 }] }],
    async () => ({ bytes: await samplePdf(), mime: 'application/pdf' })
  );
  assert.equal((await PDFDocument.load(ok)).getPageCount(), 1);
  await assert.rejects(
    exportPdf([{ items: [score] }], async () => ({
      bytes: new Uint8Array([1, 2, 3]),
      mime: 'application/pdf'
    }))
  );
});
test('EXIF로 세로 회전된 JPEG의 화면과 출력 원점이 일치한다', async () => {
  const canvas = createCanvas(80, 40),
    c = canvas.getContext('2d');
  c.fillStyle = '#ff0000';
  c.fillRect(0, 0, 40, 40);
  c.fillStyle = '#0000ff';
  c.fillRect(40, 0, 40, 40);
  const bytes = canvas.toBuffer('image/jpeg');
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  const oriented = Buffer.concat([bytes.subarray(0, 2), exif, bytes.subarray(2)]);
  const item = {
    ...score,
    x: 20,
    y: 20,
    w: 40,
    h: 80,
    nativeWidth: 40,
    nativeHeight: 80,
    crop: { x: 0, y: 0, w: 40, h: 80 }
  };
  const out = await exportPdf([{ items: [item] }], async () => ({ bytes: oriented, mime: 'image/jpeg' }));
  const doc = await getDocument({ data: out.slice() }).promise;
  try {
    const pp = await doc.getPage(1),
      cv = createCanvas(596, 842),
      ctx = cv.getContext('2d');
    await pp.render({ canvasContext: ctx, viewport: pp.getViewport({ scale: 1 }) }).promise;
    const top = ctx.getImageData(40, 40, 1, 1).data,
      bottom = ctx.getImageData(40, 80, 1, 1).data;
    assert.ok(top[0] > 230 && top[2] < 30 && bottom[2] > 230 && bottom[0] < 30);
  } finally {
    await doc.loadingTask.destroy();
  }
});
test('원본 PDF의 주석 외형과 외형 없는 잉크를 시각적으로 보존한다', async () => {
  const { PDFName } = await import('pdf-lib');
  const src = await PDFDocument.create(),
    ctx = src.context,
    page = src.addPage([100, 100]);
  page.drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 1, 1) });
  const form = ctx.register(
    ctx.flateStream('1 0 0 rg 0 0 20 10 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 20, 10] })
  );
  const stamp = ctx.register(
    ctx.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [10, 60, 50, 80], AP: { N: form }, F: 4 })
  );
  const line = ctx.register(
    ctx.obj({
      Type: 'Annot',
      Subtype: 'Ink',
      Rect: [10, 10, 85, 30],
      InkList: [[15, 20, 80, 20]],
      C: [0, 0, 1],
      Border: [0, 0, 8],
      F: 4
    })
  );
  page.node.set(PDFName.of('Annots'), ctx.obj([stamp, line]));
  const bytes = await src.save();
  const item = {
    ...score,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    nativeWidth: 100,
    nativeHeight: 100,
    crop: { x: 0, y: 0, w: 100, h: 100 }
  };
  const out = await exportPdf([{ items: [item] }], async () => ({ bytes, mime: 'application/pdf' }));
  const doc = await getDocument({ data: out.slice() }).promise;
  try {
    const p = await doc.getPage(1),
      canvas = createCanvas(596, 842),
      context = canvas.getContext('2d');
    await p.render({ canvasContext: context, viewport: p.getViewport({ scale: 1 }) }).promise;
    const stampColor = context.getImageData(26, 29, 1, 1).data,
      inkColor = context.getImageData(35, 80, 1, 1).data;
    assert.ok(stampColor[0] > 230 && stampColor[2] < 30, '도장 주석');
    assert.ok(inkColor[2] > 230 && inkColor[0] < 30, '잉크 주석');
  } finally {
    await doc.loadingTask.destroy();
  }
});
