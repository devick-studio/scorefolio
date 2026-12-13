import * as pdfjs from '../node_modules/pdfjs-dist/build/pdf.mjs';
import {
  A4, bookPageLayout,
  FONTS,
  HEADER_FONT,
  headerStyle,
  headerBottom,
  headerBand,
  headerBox,
  usableArea,
  itemCrop,
  itemMatrix,
  pageLabels,
  fontName,
  markStyle,
  partStampLayout,
  pageLayers,
  sourceCrop,
  strokePoints,
  hasTextBox,
  isBoxText,
  textBoxGeometry,
  textLines,
  TEXT_BOX_BORDER
} from '../domain/geometry.mjs';
import { richLines } from '../domain/rich-text.mjs';

const svgNS = 'http://www.w3.org/2000/svg';
const pdfDir = new URL('../node_modules/pdfjs-dist/', import.meta.url);
pdfjs.GlobalWorkerOptions.workerSrc = new URL('build/pdf.worker.mjs', pdfDir).href;
const pendingRender = new WeakMap();
const previewCaches = new WeakMap();
const revokeDelay = 5000;
const loadedFonts = new Map();
const readyFonts = new Set();
let nextClip = 0;

const protectedPdfMessage = '암호화된 PDF입니다. 보호 설정이 없는 원본을 선택하세요.';

async function openPdf(bytes) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: new URL('cmaps/', pdfDir).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', pdfDir).href,
    wasmUrl: new URL('wasm/', pdfDir).href,
    iccUrl: new URL('iccs/', pdfDir).href,
    isEvalSupported: false
  });
  try {
    return await task.promise;
  } catch (error) {
    await task.destroy();
    if (error instanceof pdfjs.PasswordException) throw new Error(protectedPdfMessage,{cause:error});
    throw error;
  }
}

function imageType(mime) {
  if (mime !== 'image/png' && mime !== 'image/jpeg') throw new Error('지원하는 원본은 PDF, PNG, JPEG입니다.');
}

export async function inspectAsset(bytes, mime) {
  if (mime !== 'application/pdf') {
    imageType(mime);
    const image = await createImageBitmap(new Blob([bytes], { type: mime }));
    try {
      return [{ width: image.width, height: image.height }];
    } finally {
      image.close();
    }
  }
  const document = await openPdf(bytes);
  try {
    const { info } = await document.getMetadata();
    if (info.EncryptFilterName) throw new Error(protectedPdfMessage);
    const pages = [];
    for (let i = 1; i <= document.numPages; i++) {
      const page = await document.getPage(i);
      const { width, height } = page.getViewport({ scale: 1 });
      pages.push({ width, height });
      page.cleanup();
    }
    return pages;
  } finally {
    await document.loadingTask.destroy();
  }
}

function element(tag, attrs = {}) {
  const node = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

// 나눔고딕은 굵은 글꼴 파일을 같은 패밀리의 굵기 700으로 함께 등록해 font-weight: bold가 실제 굵은 글꼴을 쓰게 한다.
const BOLD_FACES = { 나눔고딕: HEADER_FONT };

function loadFont(name) {
  if (!loadedFonts.has(name)) {
    const url = file => 'url(' + JSON.stringify(new URL('../assets/' + file, import.meta.url).href) + ')';
    const faces = [new FontFace(name, url(FONTS[name]))];
    if (BOLD_FACES[name]) faces.push(new FontFace(name, url(FONTS[BOLD_FACES[name]]), { weight: '700' }));
    const loading = Promise.all(faces.map(face => face.load()))
      .then(fonts => {
        for (const font of fonts) document.fonts.add(font);
        readyFonts.add(name);
      })
      .catch(error => {
        loadedFonts.delete(name);
        throw error;
      });
    loadedFonts.set(name, loading);
  }
  return loadedFonts.get(name);
}

export async function prepareHeaderFont(page = {}) {
  const fonts = new Set(['key', 'form'].map(part => headerStyle(page, part).font));
  for (const box of page.format ?? []) fonts.add(box.font);
  await Promise.all([...fonts].map(loadFont));
}

let measureContext;
function measureText(text, size, font, kerning, style = '') {
  measureContext ??= document.createElement('canvas').getContext('2d');
  measureContext.font = style + size + 'px "' + font + '"';
  measureContext.fontKerning = kerning;
  return measureContext.measureText(text);
}

export function headerMeasure(text, size, font) {
  return measureText(text, size, font, 'none').width;
}

// lineStart는 text 안에서 이 줄이 시작하는 위치로, 서식(굵게·기울임) 조각을 찾는 데 쓴다.
// 줄바꿈된 줄은 lineStart로 찾을 수 없어 호출자가 linePieces를 직접 넘긴다.
export function measureMarkText(item, text, lineStart = 0, linePieces) {
  const stamp = item.kind === 'part';
  const font = stamp ? HEADER_FONT : fontName(item);
  // 새 글꼴이 준비되기 전에는 대체 글꼴로 이동 경계를 계산하지 않는다.
  if (!readyFonts.has(font)) return;
  const { size } = markStyle(item);
  const pieces = linePieces ?? (item.kind === 'text' && item.formats?.length
    ? richLines(item.text, item.formats).find(line => line.start === lineStart)?.pieces : undefined);
  if (!pieces?.some(piece => piece.bold || piece.italic)) return measureText(text, size, font, stamp ? 'none' : 'auto');
  // 조각마다 재서 이어 붙인다. 가장자리 값은 줄 시작 기준으로 합친다.
  const total = { width: 0, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 };
  for (const [index, piece] of pieces.entries()) {
    const metrics = measureText(piece.text, size, font, 'auto', (piece.italic ? 'italic ' : '') + (piece.bold ? 'bold ' : ''));
    if (index === 0) total.actualBoundingBoxLeft = metrics.actualBoundingBoxLeft;
    total.actualBoundingBoxRight = Math.max(total.actualBoundingBoxRight, total.width + metrics.actualBoundingBoxRight);
    total.actualBoundingBoxAscent = Math.max(total.actualBoundingBoxAscent, metrics.actualBoundingBoxAscent);
    total.actualBoundingBoxDescent = Math.max(total.actualBoundingBoxDescent, metrics.actualBoundingBoxDescent);
    total.width += metrics.width;
  }
  return total;
}

const pieceStyle = piece => (piece.italic ? 'italic ' : '') + (piece.bold ? 'bold ' : '');

// 텍스트 마킹의 줄바꿈 결과와 상자 기하다. 화면 그리기와 편집 손잡이가 같은 값을 쓴다. 글꼴이 준비되기 전에는 없다.
export function textLayout(item) {
  const font = fontName(item);
  if (!readyFonts.has(font)) return;
  const { size } = markStyle(item);
  const measure = piece => measureText(piece.text, size, font, 'auto', pieceStyle(piece)).width;
  const lines = textLines(item, measure);
  const widths = lines.map(({ pieces }) => pieces.reduce((sum, piece) => sum + measure(piece), 0));
  return { lines, widths, ...textBoxGeometry({ ...item, size }, widths) };
}

// pageHeight는 여백에 따라 늘어난 논리 페이지 높이다(bookPageLayout().height).
export function pageHeaderBottom(page, pageHeight) {
  return headerBottom(pageLabels(page, headerMeasure, pageHeight));
}

export function pageHeaderBox(page, pageHeight) {
  return headerBox(page, pageLabels(page, headerMeasure, pageHeight));
}

// 송폼·키 띠를 피한 기본 배치·정렬 영역이다.
export function pagePlacementArea(page, pageHeight = A4.height) {
  if (page.format && !page.formatLegacy) {
    let top = 0, bottom = pageHeight;
    for (const item of pageLabels(page, headerMeasure, pageHeight)) {
      const box = textLayout(item)?.box ?? item;
      if (box.y + box.height / 2 < pageHeight / 2) top = Math.max(top, box.y + box.height + 12);
      else bottom = Math.min(bottom, box.y - 12);
    }
    return { top, bottom };
  }
  return usableArea(headerBand(page, pageLabels(page, headerMeasure, pageHeight)), pageHeight);
}

// 상한을 적용한 래스터 배율. 상한에 걸린 요청은 같은 캐시 항목을 공유한다.
function rasterScaleOf(score, scale) {
  const { nativeWidth: w, nativeHeight: h } = score;
  return Math.min(scale, 4096 / Math.max(w, h), Math.sqrt(6e6 / (w * h)));
}

async function readPreview(score, getAsset, rasterScale) {
  const { bytes, mime } = await getAsset(score.assetId);
  if (mime !== 'application/pdf') {
    imageType(mime);
    const blob = new Blob([bytes], { type: mime });
    const img = await createImageBitmap(blob);
    img.close();
    return { href: URL.createObjectURL(blob), image: true };
  }
  const doc = await openPdf(bytes);
  try {
    const page = await doc.getPage(score.sourcePage + 1);
    const viewport = page.getViewport({ scale: rasterScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    return { href: canvas.toDataURL('image/png'), image: false };
  } finally {
    await doc.loadingTask.destroy();
  }
}

// 캐시에서 밀려난 직후에도 화면의 <image>가 아직 읽는 중일 수 있어 해제를 잠시 미룬다.
function releasePreview(entry) {
  entry.then(({ href }) => {
    if (href.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(href), revokeDelay);
  }, () => {});
}

// 미리보기 캐시는 getAsset 함수가 키이므로, 대화상자를 열 때마다 새 함수를 만들면 캐시와 blob URL이 누적된다.
// 같은 api에는 항상 같은 함수를 돌려준다.
const assetReaders = new WeakMap();
export function assetReader(api) {
  if (!assetReaders.has(api)) assetReaders.set(api, id => api.asset(id));
  return assetReaders.get(api);
}

function preview(score, getAsset, scale) {
  let cache = previewCaches.get(getAsset);
  if (!cache) previewCaches.set(getAsset, (cache = { entries: new Map(), images: new Set() }));
  const { entries, images } = cache;
  const rasterScale = rasterScaleOf(score, scale);
  // 이미지 원본은 배율과 무관하게 한 번만 읽는다.
  const imageKey = JSON.stringify([score.assetId, score.sourcePage, 'image']);
  const scaledKey = JSON.stringify([score.assetId, score.sourcePage, rasterScale]);
  const key = images.has(score.assetId) ? imageKey : scaledKey;
  if (entries.has(key)) {
    const found = entries.get(key);
    entries.delete(key);
    entries.set(key, found);
    return found.then(({ href }) => href);
  }
  const entry = readPreview(score, getAsset, rasterScale).then(result => {
    if (result.image && entries.get(scaledKey) === entry) {
      images.add(score.assetId);
      entries.delete(scaledKey);
      if (entries.has(imageKey)) {
        // 같은 이미지를 동시에 읽은 요청이 먼저 등록된 항목을 쓰고 이 URL은 버린다.
        URL.revokeObjectURL(result.href);
        return entries.get(imageKey);
      }
      entries.set(imageKey, entry);
    }
    return result;
  }, error => {
    // 다른 요청이 같은 키에 등록한 성공 항목은 지우지 않는다. 지우면 blob URL을 revoke하지 못하고 잃는다.
    if (entries.get(scaledKey) === entry) entries.delete(scaledKey);
    if (entries.get(imageKey) === entry) entries.delete(imageKey);
    throw error;
  });
  entries.set(key, entry);
  while (entries.size > 8) {
    const [oldKey, old] = entries.entries().next().value;
    entries.delete(oldKey);
    releasePreview(old);
  }
  return entry.then(({ href }) => href);
}

async function paintItem(item, getAsset, screenScale, hitArea) {
  if (item.kind === 'score') {
    const crop = sourceCrop(item);
    const scale = Math.max(1, Math.ceil(screenScale * Math.max(item.w / crop.w, item.h / crop.h)));
    const href = await preview(item, getAsset, scale);
    return element('image', {
      href,
      width: item.nativeWidth,
      height: item.nativeHeight,
      preserveAspectRatio: 'none'
    });
  }
  const { color, opacity, size } = markStyle(item);
  if (item.kind === 'mask')
    return element('rect', { x: item.x, y: item.y, width: item.w, height: item.h, fill: color, opacity });
  if (item.kind === 'part') {
    await loadFont(HEADER_FONT);
    const stamp = partStampLayout(item, headerMeasure(item.text, size, HEADER_FONT));
    const group = element('g');
    group.append(element('rect', {
      x: stamp.x, y: stamp.y, width: stamp.width, height: stamp.height,
      fill: stamp.fill ?? 'transparent', stroke: stamp.stroke ?? 'none', 'stroke-width': stamp.strokeWidth, opacity
    }));
    const text = element('text', {
      x: stamp.textX, y: stamp.baseline, fill: stamp.textColor, opacity,
      'font-size': size, 'font-family': HEADER_FONT, 'font-kerning': 'none', 'xml:space': 'preserve'
    });
    text.textContent = item.text;
    group.append(text);
    return group;
  }
  if (item.kind === 'text') {
    const name = fontName(item);
    await loadFont(name);
    const node = element('text', {
      fill: color,
      opacity,
      'font-size': size,
      'font-family': name,
      'xml:space': 'preserve'
    });
    const { lines, content, box, textOffset } = textLayout(item);
    // 정렬한 글자는 text-anchor로 상자 가운데나 오른쪽 끝에 맞춰 줄마다 다시 재지 않는다.
    let x = item.x;
    if (item.align === 'center' || item.align === 'right') {
      x += item.align === 'center' ? content.width / 2 : content.width;
      node.setAttribute('text-anchor', item.align === 'center' ? 'middle' : 'end');
    }
    for (const [index, { pieces }] of lines.entries()) {
      const span = element('tspan', { x, y: item.y + textOffset + size + index * size * 1.25 });
      if (pieces.some(piece => piece.bold || piece.italic)) {
        for (const piece of pieces) {
          const part = element('tspan');
          if (piece.bold) part.setAttribute('font-weight', 'bold');
          if (piece.italic) part.setAttribute('font-style', 'italic');
          part.textContent = piece.text;
          span.append(part);
        }
      } else span.textContent = pieces.map(piece => piece.text).join('');
      node.append(span);
    }
    // 상자 텍스트는 틀 안 빈 곳도 눌러 고를 수 있도록 편집기에서만 투명 판정 영역을 글자 아래에 둔다.
    const hit = hitArea && isBoxText(item);
    if (!hasTextBox(item) && !hit) return node;
    // 상자는 글자 아래에 그리고 마킹 불투명도를 함께 적용한다.
    const group = element('g');
    if (hit) group.append(element('rect', { x: box.x, y: box.y, width: box.width, height: box.height, fill: 'transparent', 'data-hit-area': '' }));
    if (hasTextBox(item)) group.append(element('rect', {
      x: box.x, y: box.y, width: box.width, height: box.height, opacity,
      fill: item.boxFill ?? 'none', stroke: item.boxStroke ?? 'none', 'stroke-width': TEXT_BOX_BORDER
    }));
    group.append(node);
    return group;
  }
  const points = strokePoints(item);
  if (points.length === 1)
    return element('circle', { cx: points[0][0], cy: points[0][1], r: size / 2, fill: color, opacity });
  return element('polyline', {
    points: points.map(p => p.join(',')).join(' '),
    fill: 'none',
    stroke: color,
    'stroke-width': size,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    opacity
  });
}

export async function renderPage(svg, page, getAsset, options = {}) {
  const revision = Symbol();
  pendingRender.set(svg, revision);
  const fragment = document.createDocumentFragment(),
    defs = element('defs');
  fragment.append(defs);
  const clips = new Map();
  const viewScale = (svg.getBoundingClientRect().width || A4.width) / A4.width;
  const screenScale = (options.scale ?? viewScale) * window.devicePixelRatio;
  if (page.form || page.key || page.format) await prepareHeaderFont(page);
  const layout = bookPageLayout(options.marginMm);
  const labels = pageLabels(page, headerMeasure, layout.height);
  if (page.formatLegacy) {
    const visible = page.format.filter(box => page[box.field]);
    labels.forEach((label, i) => { label.formatId = visible[i]?.id; });
  }
  for (const { item, owner } of pageLayers(page, labels)) {
    if (options.signal?.aborted || pendingRender.get(svg) !== revision) return;
    const group = element('g');
    if (item.kind === 'highlight') group.style.mixBlendMode = 'multiply';
    if (owner) group.setAttribute('transform', 'matrix(' + itemMatrix(owner, item).join(' ') + ')');
    const crop = owner && itemCrop(owner, item);
    if (crop) {
      const key = item.anchor ? item : owner;
      if (!clips.has(key)) {
        const id = 'score-clip-' + ++nextClip;
        const clip = element('clipPath', { id, clipPathUnits: 'userSpaceOnUse' });
        clip.append(element('rect', { x: crop.x, y: crop.y, width: crop.w, height: crop.h }));
        defs.append(clip);
        clips.set(key, id);
      }
      group.setAttribute('clip-path', 'url(#' + clips.get(key) + ')');
    }
    if (item.id) group.dataset.id = item.id;
    if (item.formatId) group.dataset.formatId = item.formatId;
    const painted = await paintItem(item, getAsset, screenScale, options.hitArea);
    group.append(painted);
    // 얇은 선도 화면 기준 10px 폭으로 선택·삭제할 수 있도록 편집기에서만 투명 복제본을 둔다.
    if (options.hitArea && painted.tagName === 'polyline') {
      const [a, b, c, d] = owner ? itemMatrix(owner, item) : [1, 0, 0, 1];
      const unit = Math.sqrt(Math.abs(a * d - b * c)) || 1;
      const width = 10 / ((options.scale ?? viewScale) * unit);
      const area = painted.cloneNode();
      area.setAttribute('stroke', 'transparent');
      area.setAttribute('stroke-width', Math.max(width, Number(painted.getAttribute('stroke-width'))));
      area.setAttribute('pointer-events', 'stroke');
      area.removeAttribute('opacity');
      group.append(area);
    }
    fragment.append(group);
  }
  if (options.signal?.aborted || pendingRender.get(svg) !== revision) return;
  const {scale,x,y,height}=layout;
  // 편집기는 여백 배율을 CSS로 적용하므로 논리 페이지만 그린다(frame:false).
  if(options.frame===false){
    svg.setAttribute('viewBox', [0,0,A4.width,height].join(' '));
    svg.replaceChildren(fragment);
    return;
  }
  svg.setAttribute('viewBox', [-x/scale,-y/scale,A4.width/scale,A4.height/scale].join(' '));
  if(scale===1)svg.replaceChildren(fragment);
  else {
    const content=element('svg',{width:A4.width,height,overflow:'hidden'});
    content.append(fragment);svg.replaceChildren(content);
  }
}
