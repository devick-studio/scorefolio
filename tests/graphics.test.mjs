import { readFile } from 'node:fs/promises';
import { exportPdf } from '../app/pdf.mjs';
import { inversePoint, scoreMatrix, transformPoint } from '../domain/geometry.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, degrees, rgb } from 'pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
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

test('악보집 PDF 여백은 모든 장의 원본 좌표를 동일하게 축소하고 네 변 여백을 같게 둔다',async()=>{
  const pages=[{form:'A',items:[]},{items:[{kind:'text',text:'B',size:18,x:60,y:180}]}];
  async function positions(mm) {
    const loading=getDocument({data:(await exportPdf(pages,()=>{},mm)).bytes});
    const pdf=await loading.promise;
    try {
      return await Promise.all([1,2].map(async n=>{
        const items=(await (await pdf.getPage(n)).getTextContent()).items;
        return items.find(item=>item.str===['A','B'][n-1]).transform;
      }));
    } finally {await loading.destroy();}
  }
  const original=await positions(0), inset=await positions(18);
  const scale=1-2*(18*72/25.4)/595.28;
  for(const [i,t] of original.entries()){
    assert.ok(Math.abs(inset[i][0]-t[0]*scale)<0.001);
    assert.ok(Math.abs(inset[i][4]-(595.28/2+(t[4]-595.28/2)*scale))<0.001);
    // 위 여백도 좌우와 같은 18mm다. PDF y는 아래에서 위로 센다.
    assert.ok(Math.abs(inset[i][5]-(841.89-18*72/25.4-(841.89-t[5])*scale))<0.001);
  }
});

test('송폼과 표시 키의 서로 다른 글꼴·크기·색을 PDF에 보존한다', async () => {
  const scene = { items: [], form: '후렴', key: 'D♭', headerStyles: {
    form: { font: '나눔명조', size: 32, color: '#cc0000' },
    key: { font: '나눔고딕', size: 10, color: '#0000cc' }
  } };
  const {bytes}=await exportPdf([scene], async () => { throw new Error('빈 악보'); });
  const pdf = await getDocument({ data: bytes }).promise;
  try {
    const page = await pdf.getPage(1);
    const { items } = await page.getTextContent();
    const form = items.find(i => i.str === scene.form), key = items.find(i => i.str === scene.key);
    assert.equal(form.height, 32);
    assert.equal(key.height, 10);
    assert.notEqual(form.fontName, key.fontName);
    const viewport = page.getViewport({ scale: 1 });
    const ctx = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)).getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    const pixels = ctx.getImageData(0, 0, Math.ceil(viewport.width), 100).data;
    for (const [channel, other] of [[0, 2], [2, 0]]) {
      assert.ok(pixels.some((value, i) => i % 4 === channel && value - pixels[i - channel + other] > 80));
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
});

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

test('형광펜의 획과 점은 출력 PDF의 검은 악보 잉크를 보존한다', async () => {
  const raster = createCanvas(100, 100), ink = raster.getContext('2d');
  ink.fillStyle = 'white';
  ink.fillRect(0, 0, 100, 100);
  ink.fillStyle = 'black';
  ink.fillRect(20, 0, 5, 100);
  const source = {...score, x:0, y:0, w:100, h:100, nativeWidth:100, nativeHeight:100, crop:{x:0,y:0,w:100,h:100}};
  const highlight = {kind:'highlight', parentId:score.id, color:'#ffff00', size:12, opacity:.7};
  const items = [source, {...highlight, points:[[8,30],[90,30]]}, {...highlight, points:[[23,50]]},
    {...highlight, kind:'pen', points:[[8,70],[90,70]]}];
  const {bytes}=await exportPdf([{items}], async()=>({bytes:raster.toBuffer('image/png'), mime:'image/png'}));
  const pdf = await getDocument({data:bytes}).promise;
  try {
    const page = await pdf.getPage(1), ctx = createCanvas(596,842).getContext('2d');
    await page.render({canvasContext:ctx,viewport:page.getViewport({scale:1})}).promise;
    const pixel = (x,y)=>[...ctx.getImageData(x,y,1,1).data].slice(0,3);
    assert.deepEqual(pixel(22,30),[0,0,0]);
    assert.deepEqual(pixel(22,50),[0,0,0]);
    assert.ok(pixel(55,30)[2]<100);
    assert.ok(pixel(22,70)[0]>150);
  } finally {await pdf.loadingTask.destroy();}
});

test('PDF로 출력한 새 연결 마킹은 악보 위치를 따르고 글자 비율과 자르기 경계를 보존한다',async()=>{
  const source={...score,x:100,y:100,w:200,h:100,nativeWidth:100,nativeHeight:100,crop:{x:0,y:0,w:100,h:100}};
  const text={kind:'text',x:0,y:0,text:'비율 유지',size:20/Math.SQRT2};
  const items=[source,{...text,anchor:{x:20,y:30},parentId:source.id},
    {...text,x:140,y:230,size:20},
    {kind:'pen',parentId:source.id,anchor:{x:90,y:85},points:[[0,0],[40,0]],size:5,color:'#ff0000'}];
  const raster=createCanvas(100,100);
  const context=raster.getContext('2d');
  context.fillStyle='white';
  context.fillRect(0,0,100,100);
  const {bytes}=await exportPdf([{items}],async()=>({bytes:raster.toBuffer('image/png'),mime:'image/png'}));
  const pdf=await getDocument({data:bytes}).promise;
  try {
    const page=await pdf.getPage(1);
    const [linked,free]=(await page.getTextContent()).items.filter(item=>item.str===text.text);
    assert.ok(Math.abs(linked.transform[4]-140)<0.01);
    assert.ok(Math.abs(linked.height-free.height)<0.01 && Math.abs(linked.width-free.width)<0.01);
    const ctx=createCanvas(596,842).getContext('2d');
    await page.render({canvasContext:ctx,viewport:page.getViewport({scale:1})}).promise;
    const pixel=x=>[...ctx.getImageData(x,185,1,1).data].slice(0,3);
    assert.deepEqual(pixel(295),[255,0,0]);
    assert.deepEqual(pixel(302),[255,255,255]);
  } finally {await pdf.loadingTask.destroy();}
});

test('파트 도장 세 모양의 텍스트와 악보 여백의 테두리를 PDF에 보존한다', async () => {
  const item={kind:'part',stampStyle:'outline',notation:'letters',text:'A',x:0,y:0,parentId:score.id};
  const pages=[{key:'D',items:[score,item,
    {...item,parentId:null,x:50,y:200,text:'후렴 2',color:'#fff8dc',stampStyle:'filled'},
    {...item,parentId:null,x:50,y:250,text:'V',color:'#12356b',stampStyle:'filled'},
    {...item,parentId:null,x:50,y:300,text:'C',stampStyle:'plain'}]}];
  const {bytes}=await exportPdf(pages,async()=>({bytes:await samplePdf(),mime:'application/pdf'}));
  const pdf=await getDocument({data:bytes}).promise;
  try {
    const page=await pdf.getPage(1);
    const labels=(await page.getTextContent()).items.filter(i=>i.str.trim());
    assert.deepEqual(labels.map(i=>i.str),['A','후렴 2','V','C','D']);
    assert.ok(labels.every(i=>i.fontName===labels.at(-1).fontName));
    assert.deepEqual(labels.map(i=>i.height),[36,18,18,18,14]);
    const ctx=createCanvas(596,842).getContext('2d');
    await page.render({canvasContext:ctx,viewport:page.getViewport({scale:1})}).promise;
    const rgbAt=(x,y)=>[...ctx.getImageData(x,y,1,1).data].slice(0,3);
    assert.deepEqual(rgbAt(50,41),[30,58,138]);
    assert.deepEqual(rgbAt(52,202),[255,248,220]);
    assert.deepEqual(rgbAt(52,252),[18,53,107]);
    assert.deepEqual(rgbAt(52,302),[255,255,255]);
    const glyphPixels=(x,y)=>ctx.getImageData(x,y,19,19).data;
    assert.ok(glyphPixels(54,204).some((v,i)=>i%4===0 && v<30),'밝은 배경에 어두운 글자');
    assert.ok(glyphPixels(54,254).some((v,i)=>i%4===0 && v>245),'어두운 배경에 밝은 글자');
  } finally { await pdf.loadingTask.destroy(); }
});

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
  const {bytes}=await exportPdf(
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
  const { bytes: ok } = await exportPdf(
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
  const { bytes: out } = await exportPdf([{ items: [item] }], async () => ({ bytes: oriented, mime: 'image/jpeg' }));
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
  const { bytes: out } = await exportPdf([{ items: [item] }], async () => ({ bytes, mime: 'application/pdf' }));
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
test('긴 송폼의 모든 음절이 키와 구분된 20pt 굵은 여러 줄로 A4 안에 출력된다', async () => {
  const form = '전주 → 1절 → 후렴 [피아노와 함께] → 2절 → 후렴 [목소리만] → 브리지 → 후렴 → 마지막 종지';
  const {bytes}=await exportPdf([{ items: [], key: 'D♭', form }], async () => {
    throw new Error();
  });
  const doc = await getDocument({ data: bytes.slice() }).promise;
  try {
    const page = await doc.getPage(1),
      text = await page.getTextContent();
    const items = text.items.filter(i => i.str.trim()),
      lines = items.filter(i => i.str !== 'D♭');
    assert.ok(lines.length > 1, '긴 송폼은 줄바꿈');
    assert.equal(
      lines
        .map(i => i.str)
        .join('')
        .replaceAll(' ', ''),
      form.replaceAll(' ', '')
    );
    assert.ok(lines.every(i => Math.abs(i.height - 20) < 0.1 && i.transform[4] + i.width <= 571.5));
    assert.ok(Math.abs(841.89 - lines[0].transform[5] - 48) < 0.1);
    const key = items.find(i => i.str === 'D♭');
    assert.ok(key && key.transform[4] + key.width + 10 < lines[0].transform[4]);
    const { PDFName, PDFDict } = await import('pdf-lib');
    const writable = await PDFDocument.load(bytes);
    assert.ok(
      writable.context
        .enumerateIndirectObjects()
        .some(
          ([, object]) =>
            object instanceof PDFDict && object.get(PDFName.of('BaseFont'))?.toString().includes('Bold')
        ),
      '실제 굵은 글꼴을 내장'
    );
  } finally {
    await doc.loadingTask.destroy();
  }
});
test('31줄 송폼을 모두 담고 악보 기본 배치의 최상단 한계를 지킨다', async () => {
  const { headerBottom, pageLabels, A4 } = await import('../domain/geometry.mjs');
  const form = Array.from({ length: 31 }, (_, i) => String(i + 1) + '절').join('\n');
  const labels = pageLabels({ form }, (text, size) => text.length * size);
  assert.equal(labels[0].text, form);
  assert.ok(headerBottom(labels) <= A4.height - 96, '악보용 96pt를 남겨야 한다');
});
test('과거 콘티의 암호화된 원본은 한국어로 이유를 안내하고 출력을 중단한다', async () => {
  for (const file of ['owner-protected.pdf', 'open-protected.pdf']) {
    const bytes = await readFile(new URL('./fixtures/' + file, import.meta.url));
    await assert.rejects(
      exportPdf([{ items: [score] }], async () => ({ bytes, mime: 'application/pdf' })),
      /암호화된 PDF/
    );
  }
});
test('PDF 출력은 글꼴에 없는 글자와 위치를 보고한다', async () => {
  const text = { kind: 'text', text: 'CΔ7 ✓', size: 18, x: 40, y: 60 };
  const pages = [
    { entryId: 'e1', items: [{ ...text }] },
    { entryId: 'e2', items: [{ ...text, text: '✓😀😀' }] },
    { items: [{ ...text, text: 'A\nB\t' }] }
  ];
  const { missingGlyphs } = await exportPdf(pages, async () => { throw new Error(); });
  assert.deepEqual(missingGlyphs, [
    { char: '✓', code: 'U+2713', pages: [{ index: 0, entryId: 'e1' }, { index: 1, entryId: 'e2' }] },
    { char: '😀', code: 'U+1F600', pages: [{ index: 1, entryId: 'e2' }] }
  ]);
});
test('Δ는 ∆로 대체되어 PDF 텍스트에 포함된다', async () => {
  const { bytes, missingGlyphs } = await exportPdf(
    [{ items: [{ kind: 'text', text: 'CΔ7', size: 18, x: 40, y: 60 }] }],
    async () => { throw new Error(); }
  );
  assert.deepEqual(missingGlyphs, []);
  const doc = await getDocument({ data: bytes }).promise;
  try {
    const { items } = await (await doc.getPage(1)).getTextContent();
    assert.ok(items.some(i => i.str.includes('C∆7')));
  } finally { await doc.loadingTask.destroy(); }
});

test('PDF에서 늘린 악보의 scoreSpace 가림이 원본 영역을 덮는다', async () => {
  const raster = createCanvas(100, 100), ink = raster.getContext('2d');
  ink.fillStyle = 'white';
  ink.fillRect(0, 0, 100, 100);
  ink.fillStyle = 'black';
  ink.fillRect(30, 20, 30, 20);
  ink.fillRect(70, 70, 10, 10);
  const source = {...score, x:100, y:100, w:200, h:200, nativeWidth:100, nativeHeight:100, crop:{x:0,y:0,w:100,h:100}};
  const mask = {id:'cover', kind:'mask', parentId:source.id, scoreSpace:true, anchor:{x:30,y:20}, x:0, y:0, w:30, h:20};
  // 가림을 그린 뒤 악보를 세로로 2배 늘린다.
  const items = [{...source, h:400}, mask];
  const {bytes}=await exportPdf([{items}], async()=>({bytes:raster.toBuffer('image/png'), mime:'image/png'}));
  const pdf = await getDocument({data:bytes}).promise;
  try {
    const page = await pdf.getPage(1), ctx = createCanvas(596,842).getContext('2d');
    await page.render({canvasContext:ctx,viewport:page.getViewport({scale:1})}).promise;
    // 원본 (30,20)-(60,40)은 페이지 (160,180)-(220,260)에 놓인다. 경계의 보간 화소는 제외한다.
    const covered = ctx.getImageData(162, 182, 56, 76).data;
    assert.ok(!covered.some((value, i) => i % 4 === 0 && value < 128), '가림 아래에 검은 화소가 보인다');
    assert.deepEqual([...ctx.getImageData(250, 400, 1, 1).data].slice(0, 3), [0, 0, 0]);
  } finally {await pdf.loadingTask.destroy();}
});

test('두 쪽 모아찍기는 A4 가로 장 하나에 두 쪽을 70.71%로 배치한다', async () => {
  const text = (str, x) => ({ kind: 'text', text: str, size: 18, x, y: 180 });
  const pages = [
    { entryId: 'a', items: [text('P1', 60)] },
    { entryId: 'a', items: [text('P2', 80)] },
    { entryId: 'b', items: [text('P3', 100)] }
  ];
  async function read(options, mm) {
    const progress = [];
    const { bytes } = await exportPdf(pages, () => {}, mm, { ...options, onProgress: p => progress.push(p) });
    const loading = getDocument({ data: bytes });
    const pdf = await loading.promise;
    try {
      const sheets = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const [, , width, height] = page.view;
        const found = {};
        for (const item of (await page.getTextContent()).items) if (item.str) found[item.str] = item.transform;
        sheets.push({ width, height, found });
      }
      return { sheets, progress };
    } finally { await loading.destroy(); }
  }
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, actual + ' != ' + expected);
  const ratio = 595.28 / 841.89;
  for (const mm of [0, 18]) {
    const single = (await read({ layout: 'single' }, mm)).sheets;
    const { sheets, progress } = await read({ layout: 'spread' }, mm);
    assert.equal(sheets.length, 2);
    for (const sheet of sheets) { near(sheet.width, 841.89); near(sheet.height, 595.28); }
    const left = single[0].found.P1, right = single[1].found.P2, lone = single[2].found.P3;
    near(sheets[0].found.P1[4], left[4] * ratio);
    near(sheets[0].found.P1[5], left[5] * ratio);
    near(sheets[0].found.P2[4], 420.945 + right[4] * ratio);
    near(sheets[0].found.P2[5], right[5] * ratio);
    near(sheets[1].found.P3[4], lone[4] * ratio);
    assert.deepEqual(progress.at(-1), { done: 3, total: 3 });
  }
});

test('layout을 생략하면 쪽마다 A4 세로 장을 만든다', async () => {
  const pages = [{ entryId: 'a', items: [] }, { entryId: 'a', items: [] }, { entryId: 'b', items: [] }];
  const pdf = await PDFDocument.load((await exportPdf(pages, () => {})).bytes);
  assert.equal(pdf.getPageCount(), 3);
  const { width, height } = pdf.getPage(0).getSize();
  assert.ok(Math.abs(width - 595.28) < 0.01 && Math.abs(height - 841.89) < 0.01);
});

test('두 쪽 모드에서도 누락 글자 기록은 원래 쪽 번호를 쓴다', async () => {
  // 장 1의 오른쪽 칸(칸 번호 1)이 원래 쪽 2다. 칸 번호를 기록하면 index 1이 되어 실패한다.
  const pages = [
    { entryId: 'a', items: [] },
    { entryId: 'b', items: [] },
    { entryId: 'b', items: [{ kind: 'text', text: '✓', size: 18, x: 40, y: 60 }] }
  ];
  const { missingGlyphs } = await exportPdf(pages, () => {}, 0, { layout: 'spread' });
  assert.deepEqual(missingGlyphs, [{ char: '✓', code: 'U+2713', pages: [{ index: 2, entryId: 'b' }] }]);
});

test('두 쪽 모드에서 오른쪽 칸 쪽의 넘침은 왼쪽 칸을 침범하지 않는다', async () => {
  const raster = createCanvas(100, 100), ink = raster.getContext('2d');
  ink.fillStyle = 'black';
  ink.fillRect(0, 0, 100, 100);
  // 오른쪽 칸 쪽의 악보가 x<0까지 넘친다.
  const wide = { ...score, x: -300, y: 100, w: 700, h: 200, nativeWidth: 100, nativeHeight: 100, crop: { x: 0, y: 0, w: 100, h: 100 } };
  const pages = [{ entryId: 'a', items: [] }, { entryId: 'b', items: [] }, { entryId: 'b', items: [wide] }];
  // 장 1은 [a|빈칸], 장 2가 [b1|b2]이며 넘치는 쪽 b2가 오른쪽 칸이다.
  const { bytes } = await exportPdf(pages, async () => ({ bytes: raster.toBuffer('image/png'), mime: 'image/png' }), 0, { layout: 'spread' });
  const pdf = await getDocument({ data: bytes }).promise;
  try {
    const page = await pdf.getPage(2), ctx = createCanvas(842, 596).getContext('2d');
    await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: 1 }) }).promise;
    const white = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3).every(v => v > 250);
    assert.ok(white(415, 100) && white(380, 100), '오른쪽 칸 내용이 왼쪽 칸으로 넘어왔다');
    assert.ok(!white(430, 100), '오른쪽 칸에 악보가 그려지지 않았다');
  } finally { await pdf.loadingTask.destroy(); }
});
test('기본 블록의 송폼 배치는 headerLayout이 없을 때와 같다', async () => {
  const { pageLabels, A4 } = await import('../domain/geometry.mjs');
  const measure = (text, size) => text.length * size;
  const plain = pageLabels({ form: 'A', key: 'G' }, measure);
  assert.deepEqual(pageLabels({ form: 'A', key: 'G', headerLayout: { x: 24, y: 28, w: A4.width - 48 } }, measure), plain);
  assert.equal(plain[0].x, 24);
});
test('블록을 옮기면 키는 블록 왼쪽, 송폼은 키 뒤에서 시작한다', async () => {
  const { pageLabels } = await import('../domain/geometry.mjs');
  const widths = [];
  const measure = (text, size) => { widths.push(text); return text.length * size; };
  const labels = pageLabels({ form: '1절 '.repeat(40), key: 'G', headerLayout: { x: 100, y: 400, w: 300 } }, measure);
  assert.equal(labels[0].x, 100);
  assert.equal(labels[1].x, 154);
  // 송폼 줄은 블록 오른쪽 끝(400)을 넘지 않는다.
  for (const line of labels[1].text.split('\n')) assert.ok(154 + line.length * labels[1].size <= 400 + 1e-9);
  assert.ok(labels[0].y >= 400 && labels[1].y >= 400);
});
test('키가 없으면 송폼이 블록 전체 폭을 쓴다', async () => {
  const { pageLabels } = await import('../domain/geometry.mjs');
  const labels = pageLabels({ form: '후렴', headerLayout: { x: 60, y: 300, w: 200 } }, (t, s) => t.length * s);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].x, 60);
});
test('블록을 맨 아래에 두면 긴 송폼도 끝나고 6pt 아래로 줄지 않는다', async () => {
  const { pageLabels, A4 } = await import('../domain/geometry.mjs');
  const form = Array.from({ length: 200 }, (_, i) => String(i + 1) + '절').join('\n');
  const labels = pageLabels({ form, headerLayout: { x: 24, y: A4.height - 18, w: 200 } }, (t, s) => t.length * s);
  assert.ok(labels[0].size >= 6);
});
test('usableArea는 송폼 띠 위아래 중 큰 쪽을 고른다', async () => {
  const { usableArea, A4 } = await import('../domain/geometry.mjs');
  assert.deepEqual(usableArea(null), { top: 0, bottom: A4.height });
  assert.deepEqual(usableArea({ top: 28, bottom: 80 }), { top: 80, bottom: A4.height });
  assert.deepEqual(usableArea({ top: 700, bottom: 760 }), { top: 0, bottom: 700 });
});
test('clampHeaderLayout는 블록을 내용 영역 안으로 맞춘다', async () => {
  const { clampHeaderLayout, A4 } = await import('../domain/geometry.mjs');
  assert.deepEqual(clampHeaderLayout({ x: -10, y: 900, w: 50 }), { x: 0, y: A4.height - 18, w: 160 });
  assert.equal(clampHeaderLayout({ x: 500, y: 10, w: 300 }).x, A4.width - 300);
});
test('headerBand와 headerBox는 블록 위치와 라벨 아래 끝을 쓴다', async () => {
  const { pageLabels, headerBand, headerBox, headerBottom } = await import('../domain/geometry.mjs');
  const page = { form: '후렴', headerLayout: { x: 60, y: 300, w: 200 } };
  const labels = pageLabels(page, (t, s) => t.length * s);
  assert.deepEqual(headerBand(page, labels), { top: 300, bottom: headerBottom(labels) });
  assert.deepEqual(headerBox(page, labels), { x: 60, y: 300, w: 200, h: headerBottom(labels) - 300 });
  assert.equal(headerBand({}, []), null);
  assert.deepEqual(headerBox({}, []), { x: 24, y: 28, w: 595.28 - 48, h: 32 });
});
test('alignedLineOffsets는 상자 폭 안에서 줄을 왼쪽·가운데·오른쪽으로 맞춘다', async () => {
  const { alignedLineOffsets } = await import('../domain/geometry.mjs');
  assert.deepEqual(alignedLineOffsets(undefined, [40, 20]), [0, 0]);
  assert.deepEqual(alignedLineOffsets('center', [40, 20]), [0, 10]);
  assert.deepEqual(alignedLineOffsets('right', [40, 20]), [0, 20]);
  assert.deepEqual(alignedLineOffsets('right', [40, 20], 100), [60, 80]);
});
test('송폼·키 서식의 글자 정렬은 라벨과 칸 폭으로 전달되고 잘못된 값은 왼쪽이다', async () => {
  const { headerStyle, pageLabels } = await import('../domain/geometry.mjs');
  assert.equal(headerStyle({ headerStyles: { form: { align: 'center' } } }, 'form').align, 'center');
  assert.equal(headerStyle({ headerStyles: { form: { align: 'justify' } } }, 'form').align, 'left');
  const labels = pageLabels({ form: '후렴', headerStyles: { form: { align: 'right' } }, headerLayout: { x: 60, y: 300, w: 200 } },
    (t, s) => t.length * s);
  assert.equal(labels[0].align, 'right');
  assert.equal(labels[0].width, 200);
});
test('alignHeaderLayout은 블록을 내용 영역 가장자리와 가운데에 맞춘다', async () => {
  const { alignHeaderLayout, A4 } = await import('../domain/geometry.mjs');
  const layout = { x: 24, y: 28, w: 300 };
  assert.deepEqual(alignHeaderLayout(layout, 40, 'left'), { x: 0, y: 28, w: 300 });
  assert.deepEqual(alignHeaderLayout(layout, 40, 'hcenter'), { x: (A4.width - 300) / 2, y: 28, w: 300 });
  assert.deepEqual(alignHeaderLayout(layout, 40, 'right'), { x: A4.width - 300, y: 28, w: 300 });
  assert.deepEqual(alignHeaderLayout(layout, 40, 'top'), { x: 24, y: 0, w: 300 });
  assert.deepEqual(alignHeaderLayout(layout, 40, 'vcenter'), { x: 24, y: (A4.height - 40) / 2, w: 300 });
  assert.deepEqual(alignHeaderLayout(layout, 40, 'bottom'), { x: 24, y: A4.height - 40, w: 300 });
});
test('PDF는 텍스트 마킹과 송폼의 글자 정렬을 보존한다', async () => {
  const items = [{ kind: 'text', x: 100, y: 100, text: '가나다라마\n가', size: 20, align: 'right' }];
  const { bytes } = await exportPdf([{ form: '후렴', headerStyles: { form: { align: 'center' } }, items }], async () => null);
  const pdf = await getDocument({ data: bytes }).promise;
  try {
    const found = (await (await pdf.getPage(1)).getTextContent()).items.filter(i => i.str.trim());
    const right = i => i.transform[4] + i.width;
    const [long, short] = ['가나다라마', '가'].map(s => found.find(i => i.str === s));
    assert.ok(short.transform[4] > long.transform[4] + 1, '짧은 줄이 오른쪽으로 밀린다');
    assert.ok(Math.abs(right(long) - right(short)) < 0.5, '두 줄의 오른쪽 끝이 같다');
    const form = found.find(i => i.str === '후렴');
    assert.ok(Math.abs(form.transform[4] + form.width / 2 - 595.28 / 2) < 0.5, '송폼이 블록 가운데에 놓인다');
  } finally { await pdf.loadingTask.destroy(); }
});
test('PDF는 CRLF로 나뉜 텍스트도 화면처럼 줄을 나누고 정렬한다', async () => {
  const items = [{ kind: 'text', x: 100, y: 100, text: '가나다라마\r\n가', size: 20, align: 'right' }];
  const { bytes } = await exportPdf([{ items }], async () => null);
  const pdf = await getDocument({ data: bytes }).promise;
  try {
    const found = (await (await pdf.getPage(1)).getTextContent()).items.filter(i => i.str.trim());
    const [long, short] = ['가나다라마', '가'].map(s => found.find(i => i.str === s));
    assert.ok(long && short, '두 줄이 따로 그려진다');
    assert.ok(Math.abs(long.transform[4] + long.width - short.transform[4] - short.width) < 0.5, '두 줄의 오른쪽 끝이 같다');
  } finally { await pdf.loadingTask.destroy(); }
});
test('PDF는 굵은 조각을 굵은 글꼴로, 기울임 조각을 기울기 행렬로 그린다', async () => {
  const items = [
    { kind: 'text', x: 60, y: 100, text: 'BbCcDd', size: 20, formats: [{ from: 0, to: 2, bold: true }, { from: 2, to: 4, italic: true }, { from: 4, to: 6, bold: true }] },
    { kind: 'text', x: 60, y: 200, text: 'Zz', size: 20 }
  ];
  const { bytes } = await exportPdf([{ items }], async () => null);
  const pdf = await getDocument({ data: bytes }).promise;
  try {
    const found = (await (await pdf.getPage(1)).getTextContent()).items.filter(i => i.str.trim());
    const [bold, italic, bold2, plain] = ['Bb', 'Cc', 'Dd', 'Zz'].map(s => found.find(i => i.str === s));
    assert.ok(bold && italic && bold2 && plain, '조각마다 따로 그려진다');
    assert.equal(bold.fontName, bold2.fontName);
    assert.notEqual(bold.fontName, plain.fontName, '굵은 조각은 굵은 글꼴 파일을 쓴다');
    assert.equal(italic.fontName, plain.fontName, '기울임만 있는 조각은 같은 글꼴이다');
    const slant = i => i.transform[1] / i.transform[0];
    assert.ok(Math.abs(Math.abs(slant(italic)) - 0.25) < 0.01, '기울기 0.25 행렬로 그린다');
    assert.ok(Math.abs(slant(plain)) < 1e-6 && Math.abs(slant(bold)) < 1e-6, '기울임이 아닌 조각은 기울지 않는다');
    assert.ok(Math.abs(bold2.transform[4] - italic.transform[4] - italic.width) < 1, '조각이 이어서 놓인다');
  } finally { await pdf.loadingTask.destroy(); }
});
test('PDF는 굵은 글꼴이 없는 나눔명조 굵게를 채우기와 외곽선으로 합성한다', async () => {
  const modes = async items => {
    const { bytes } = await exportPdf([{ items }], async () => null);
    const pdf = await getDocument({ data: bytes }).promise;
    try {
      const { fnArray, argsArray } = await (await pdf.getPage(1)).getOperatorList();
      return argsArray.filter((_, i) => fnArray[i] === OPS.setTextRenderingMode).map(args => args[0]);
    } finally { await pdf.loadingTask.destroy(); }
  };
  const base = { kind: 'text', x: 60, y: 100, text: 'Bold', size: 20, font: '나눔명조' };
  assert.deepEqual(await modes([base]), []);
  assert.deepEqual(await modes([{ ...base, formats: [{ from: 0, to: 2, bold: true }] }]), [2]);
  assert.deepEqual(await modes([{ ...base, font: '나눔고딕', formats: [{ from: 0, to: 2, bold: true }] }]), [], '나눔고딕은 합성하지 않는다');
});
test('PDF는 서식 있는 줄도 조각 너비의 합으로 정렬한다', async () => {
  const items = [{ kind: 'text', x: 100, y: 100, text: '가나다라마\n가', size: 20, align: 'right', formats: [{ from: 0, to: 5, bold: true }] }];
  const { bytes } = await exportPdf([{ items }], async () => null);
  const pdf = await getDocument({ data: bytes }).promise;
  try {
    const found = (await (await pdf.getPage(1)).getTextContent()).items.filter(i => i.str.trim());
    const [long, short] = ['가나다라마', '가'].map(s => found.find(i => i.str === s));
    assert.ok(Math.abs(long.transform[4] + long.width - short.transform[4] - short.width) < 0.5, '두 줄의 오른쪽 끝이 같다');
  } finally { await pdf.loadingTask.destroy(); }
});

test('PDF는 텍스트 너비 안에서 줄바꿈하고 정렬 상자 기준으로 놓는다', async () => {
  const text = '가나다라마바사아자차카타파하';
  const lines = async extra => {
    const { bytes } = await exportPdf([{ items: [{ kind: 'text', x: 100, y: 100, text, size: 20, ...extra }] }], async () => null);
    const pdf = await getDocument({ data: bytes }).promise;
    try {
      return (await (await pdf.getPage(1)).getTextContent()).items.filter(i => i.str.trim());
    } finally { await pdf.loadingTask.destroy(); }
  };
  assert.equal((await lines({})).length, 1, '너비가 없으면 한 줄이다');
  const wrapped = await lines({ width: 110 });
  assert.ok(wrapped.length >= 3, '너비 110에는 한 줄에 다섯 글자 정도만 들어간다: ' + wrapped.map(i => i.str));
  assert.equal(wrapped.map(i => i.str).join(''), text, '글자를 잃지 않는다');
  assert.ok(wrapped.every(i => i.width <= 110 + 0.01), '모든 줄이 너비 안에 있다');
  const ys = wrapped.map(i => i.transform[5]);
  assert.ok(ys.every((y, i) => i === 0 || Math.abs(ys[i - 1] - y - 25) < 0.01), '줄 간격은 글자 크기의 1.25배다');
  const right = await lines({ width: 110, align: 'right' });
  assert.ok(right.every(i => Math.abs(i.transform[4] + i.width - 210) < 0.5), '정렬 상자 오른쪽 끝(x+width)에 맞춘다');
});

test('PDF는 텍스트 상자 채우기·테두리를 글자 아래에 사각형으로 그린다', async () => {
  const run = async extra => {
    const items = [{ kind: 'text', x: 100, y: 100, text: '가나', size: 20, width: 200, ...extra }];
    const { bytes } = await exportPdf([{ items }], async () => null);
    const pdf = await getDocument({ data: bytes }).promise;
    try {
      const { fnArray, argsArray } = await (await pdf.getPage(1)).getOperatorList();
      const path = fnArray.indexOf(OPS.constructPath);
      const moved = argsArray.slice(0, path).findLast((args, i) => fnArray[i] === OPS.transform && args[4] > 0);
      return { path, moved, size: argsArray[path]?.[2], paint: argsArray[path]?.[0], text: fnArray.findIndex(op => op === OPS.showText) };
    } finally { await pdf.loadingTask.destroy(); }
  };
  assert.equal((await run({})).path, -1, '상자 색이 없으면 사각형을 그리지 않는다');
  const boxed = await run({ boxFill: '#ffeeaa', boxStroke: '#112233' });
  assert.ok(boxed.path >= 0 && boxed.path < boxed.text, '사각형이 글자보다 먼저 그려진다');
  assert.deepEqual(boxed.moved.slice(4), [95, 95], '내용 영역에서 size/4만큼 넓힌 왼쪽 위다');
  assert.deepEqual([boxed.size[2], boxed.size[3]], [210, 35], '너비 200과 한 줄 높이 25에 사방 5를 더한다');
  assert.equal(boxed.paint, OPS.fillStroke);
  assert.equal((await run({ boxFill: '#ffeeaa' })).paint, OPS.fill);
  assert.equal((await run({ boxStroke: '#112233' })).paint, OPS.stroke);
});

test('PDF는 텍스트 상자 높이를 반영하고 세로 정렬만큼 글자를 아래로 옮긴다', async () => {
  const run = async extra => {
    const items = [{ kind: 'text', x: 100, y: 100, text: '가나', size: 20, width: 200, boxStroke: '#112233', ...extra }];
    const { bytes } = await exportPdf([{ items }], async () => null);
    const pdf = await getDocument({ data: bytes }).promise;
    try {
      const page = await pdf.getPage(1);
      const { fnArray, argsArray } = await page.getOperatorList();
      const path = fnArray.indexOf(OPS.constructPath);
      const [found] = (await page.getTextContent()).items.filter(i => i.str.trim());
      return { size: argsArray[path][2], y: found.transform[5] };
    } finally { await pdf.loadingTask.destroy(); }
  };
  const top = await run({ height: 100 });
  assert.deepEqual([top.size[2], top.size[3]], [210, 110], '내용 높이 100에 사방 5를 더한다');
  assert.equal(top.y - (await run({ height: 100, valign: 'bottom' })).y, 75, '아래 맞춤은 내용 높이 100 - 줄 높이 25만큼 내려간다');
  assert.equal(top.y - (await run({ height: 100, valign: 'middle' })).y, 37.5);
  assert.deepEqual([...(await run({ height: 10, valign: 'bottom' })).size.slice(2)], [210, 35], '글이 height보다 크면 상자가 글에 맞춘다');
});
