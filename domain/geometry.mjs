import { richLines, wrapRichLines } from './rich-text.mjs';
export const A4 = Object.freeze({ width: 595.28, height: 841.89 });
export const MAX_HEADER_BOTTOM = A4.height - 96;
// 기존 문서의 송폼·키 고정 배치와 같은 기본 블록이다.
export const DEFAULT_HEADER_LAYOUT = Object.freeze({ x: 24, y: 28, w: A4.width - 48 });
// 키 최대 폭 105pt, 간격 14pt, 송폼 최소 폭을 담는 블록 폭이다.
export const MIN_HEADER_WIDTH = 160;
const MIN_HEADER_SIZE = 6;

export function bookPageLayout(millimetres=0) {
  if (!Number.isFinite(millimetres) || millimetres<0 || millimetres>60)
    throw new Error('악보집 여백은 0~60 mm로 입력하세요.');
  const x=millimetres*72/25.4;
  const scale=1-2*x/A4.width;
  // 네 변 여백을 같게 두려고 배율은 너비로 정하고, 남는 세로 공간만큼 논리 페이지 높이를 늘린다.
  return {scale,x,y:x,height:(A4.height-2*x)/scale};
}

// 악보 항목이 한 곡에만 속하면 그 곡, 여러 곡(메들리)이거나 없으면 undefined다.
function scoreOwner(page) {
  const owners = new Set((page.items ?? []).filter(item => item.kind === 'score' && item.entryId).map(item => item.entryId));
  return owners.size === 1 ? [...owners][0] : undefined;
}

// 두 쪽 모아찍기용 장 구성이다. 표지·공용(shared)·곡 정보 없는 쪽은 다른 쪽과 묶이지 않는 단위다.
export function spreadSheets(pages) {
  const units = [];
  let last;
  pages.forEach((page, index) => {
    const owner = page.kind === 'cover' || page.shared
      ? undefined
      : page.entryId ?? scoreOwner(page);
    if (owner !== undefined && owner === last) units.at(-1).push(index);
    else units.push([index]);
    last = owner;
  });
  const sheets = [];
  let sheet = [];
  for (const unit of units) {
    // 2쪽 이상 곡은 왼쪽이 차 있으면 새 장에서 시작해 곡의 첫 쪽이 왼쪽에 놓이게 한다.
    if (unit.length > 1 && sheet.length === 1) { sheets.push(sheet); sheet = []; }
    for (const index of unit) {
      sheet.push(index);
      if (sheet.length === 2) { sheets.push(sheet); sheet = []; }
    }
  }
  if (sheet.length) sheets.push(sheet);
  return sheets;
}

export function sourceCrop(score) {
  return score.crop ?? { x: 0, y: 0, w: score.nativeWidth, h: score.nativeHeight };
}

export function scoreMatrix(score) {
  const crop = sourceCrop(score);
  if (!(crop.w > 0 && crop.h > 0 && score.w > 0 && score.h > 0)) {
    throw new Error('악보의 크기와 자르기 영역을 확인하세요.');
  }
  const radians = ((score.angle || 0) * Math.PI) / 180;
  const cos = Math.cos(radians),
    sin = Math.sin(radians);
  const a = (cos * score.w) / crop.w,
    b = (sin * score.w) / crop.w;
  const c = (-sin * score.h) / crop.h,
    d = (cos * score.h) / crop.h;
  const cx = crop.x + crop.w / 2,
    cy = crop.y + crop.h / 2;
  return [a, b, c, d, score.x + score.w / 2 - a * cx - c * cy, score.y + score.h / 2 - b * cx - d * cy];
}

export function transformPoint([a, b, c, d, e, f], x, y) {
  return { x: a * x + c * y + e, y: b * x + d * y + f };
}

export function inversePoint([a, b, c, d, e, f], x, y) {
  const det = a * d - b * c;
  return { x: (d * (x - e) - c * (y - f)) / det, y: (a * (y - f) - b * (x - e)) / det };
}

export function markingScale(score) {
  if (!score) return 1;
  const crop = sourceCrop(score);
  return Math.sqrt(score.w * score.h / (crop.w * crop.h));
}

export function itemMatrix(score, item) {
  const matrix = scoreMatrix(score);
  if (!item?.anchor) return matrix;
  const { x, y } = transformPoint(matrix, item.anchor.x, item.anchor.y);
  // scoreSpace 가림·형광펜은 원본 영역을 덮도록 악보의 비균등 배율까지 그대로 따른다.
  if (item.scoreSpace) return [...matrix.slice(0, 4), x, y];
  // 기준점은 악보의 원본 위치에 고정하고, 마킹 자체에는 회전과 균일 배율을 적용한다.
  const [a, b] = matrix;
  const scale = markingScale(score) / Math.hypot(a, b);
  return [a * scale, b * scale, -b * scale, a * scale, x, y];
}

// 연결된 텍스트와 파트 도장은 입력할 때 보이던 모양이 사라지지 않도록 자르기 영역으로 잘라내지 않는다.
export function itemCrop(score, item) {
  if (item.kind === 'text' || item.kind === 'part') return null;
  const crop = sourceCrop(score);
  if (!item.anchor) return crop;
  if (item.scoreSpace) return { x: crop.x - item.anchor.x, y: crop.y - item.anchor.y, w: crop.w, h: crop.h };
  const scale = markingScale(score);
  const sx = score.w / crop.w / scale, sy = score.h / crop.h / scale;
  return {
    x: (crop.x - item.anchor.x) * sx, y: (crop.y - item.anchor.y) * sy,
    w: crop.w * sx, h: crop.h * sy
  };
}

// 표시 없이 저장된 연결 가림·형광펜을 같은 페이지 위치의 scoreSpace 좌표로 바꾼다.
// 두 행렬은 같은 회전을 공유해 변환이 축별 양수 배율이 되므로 사각형과 점이 정확히 보존된다.
// 형광펜 굵기는 두 축 배율의 기하 평균이 기존 균일 배율과 같아 그대로 둔다.
export function toScoreSpace(score, item) {
  if (item.scoreSpace || !item.anchor || (item.kind !== 'mask' && item.kind !== 'highlight')) return item;
  const converted = { ...item, scoreSpace: true };
  const from = itemMatrix(score, item), to = itemMatrix(score, converted);
  const convert = (x, y) => {
    const page = transformPoint(from, x, y);
    const local = inversePoint(to, page.x, page.y);
    return [local.x, local.y];
  };
  if (item.points?.length) converted.points = item.points.map(([x, y]) => convert(x, y));
  else {
    const [x, y] = convert(item.x, item.y), [right, bottom] = convert(item.x + (item.w || 0), item.y + (item.h || 0));
    Object.assign(converted, { x, y, w: right - x, h: bottom - y });
  }
  return converted;
}

export const HEADER_FONT = '나눔고딕 굵게';
export const FONTS = Object.freeze({
  [HEADER_FONT]: 'NanumGothic-Bold.ttf',
  나눔고딕: 'NanumGothic-Regular.ttf',
  나눔명조: 'NanumMyeongjo-Regular.ttf'
});

export function fontName(item) {
  return Object.hasOwn(FONTS, item.font) ? item.font : '나눔고딕';
}

export function headerStyle(page, part) {
  const style = page.headerStyles?.[part] ?? {};
  const defaultSize = part === 'key' ? 14 : 20;
  return {
    font: Object.hasOwn(FONTS, style.font) ? style.font : HEADER_FONT,
    size: Number.isFinite(style.size) && style.size >= 6 && style.size <= 96 ? style.size : defaultSize,
    color: /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : '#111111',
    align: TEXT_ALIGNS.includes(style.align) ? style.align : 'left'
  };
}

export const TEXT_ALIGNS = ['left', 'center', 'right'];

// 여러 줄 글자의 줄별 x 오프셋이다. 상자 폭은 boxWidth가 없으면 가장 긴 줄이라 왼쪽 끝(x)은 정렬과 무관하게 유지된다.
export function alignedLineOffsets(align, widths, boxWidth = Math.max(0, ...widths)) {
  const ratio = align === 'center' ? 0.5 : align === 'right' ? 1 : 0;
  return widths.map(width => (boxWidth - width) * ratio);
}

// 텍스트 마킹의 줄 목록이다. width가 있으면 그 너비로 줄바꿈하지만, 머리글 라벨(prewrapped)은 이미 나눈 줄을 그대로 쓴다.
// measure(piece)는 {text,bold,italic} 조각의 글자 폭이다.
export function textLines(item, measure) {
  return item.width > 0 && !item.prewrapped ? wrapRichLines(item.text, item.formats, item.width, measure) : richLines(item.text, item.formats);
}

export const TEXT_BOX_BORDER = 1;

// 텍스트 상자 기하다. 화면·PDF·경계 계산이 공유한다. 내용 영역은 x,y에서 시작하고, 틀(box)은 사방 size/4를 넓힌다.
// lineWidths는 줄별 글자 폭이다. 너비는 width가 없으면 가장 긴 줄 폭이고, 높이는 height(최소값)와 글자 블록 높이 중 큰 값이다.
// textOffset은 내용 영역 위에서 글자 블록까지의 거리로, valign(top·middle·bottom)이 정한다.
export function textBoxGeometry(item, lineWidths) {
  const size = item.size ?? 16, pad = size * 0.25;
  const textHeight = lineWidths.length * size * 1.25;
  const width = item.width ?? Math.max(0, ...lineWidths), height = Math.max(item.height ?? 0, textHeight);
  const free = height - textHeight;
  return {
    content: { x: item.x, y: item.y, width, height },
    box: { x: item.x - pad, y: item.y - pad, width: width + 2 * pad, height: height + 2 * pad },
    textOffset: item.valign === 'middle' ? free / 2 : item.valign === 'bottom' ? free : 0
  };
}

export const TEXT_VALIGNS = ['top', 'middle', 'bottom'];

export const hasTextBox = item => Boolean(item.boxStroke || item.boxFill);

// 틀(box)을 선택 윤곽·손잡이·경계에 쓰는 텍스트다. 아니면 글자 경계를 쓴다. 송폼·키 라벨(prewrapped)은 편집 대상이 아니라 제외한다.
export const isBoxText = item => !item.prewrapped && (item.width > 0 || item.height > 0 || hasTextBox(item));

export function markStyle(item) {
  if (item.kind === 'part') return { color: item.color ?? '#1e3a8a', opacity: item.opacity ?? 1, size: item.size ?? 18 };
  const highlighter = item.kind === 'highlight';
  return {
    color: item.color ?? (item.kind === 'mask' ? '#ffffff' : highlighter ? '#fff000' : '#111111'),
    opacity: item.opacity ?? (highlighter ? 0.4 : 1),
    size: item.size ?? (highlighter ? 14 : item.kind === 'text' ? 16 : 2)
  };
}

export function validPartText(text) {
  return typeof text === 'string' && text.length > 0 && text === text.trim() &&
    [...text].length <= 12 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text);
}

function contrastInk(color) {
  const hex = color.length === 4 ? [...color.slice(1)].map(c => c + c).join('') : color.slice(1);
  const [r, g, b] = hex.match(/../g).map(pair => {
    const value = Number.parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 > 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff';
}

export function partStampLayout(item, textWidth) {
  const { color, size } = markStyle(item);
  const filled = item.stampStyle === 'filled';
  const strokeWidth = item.stampStyle === 'outline' ? size / 10 : 0;
  const height = size * 1.5, width = Math.max(height, textWidth + size * 0.6);
  return {
    x: item.x + strokeWidth / 2, y: item.y + strokeWidth / 2,
    width: width - strokeWidth, height: height - strokeWidth, strokeWidth,
    fill: filled ? color : undefined, stroke: strokeWidth ? color : undefined,
    textColor: filled ? contrastInk(color) : color,
    textX: item.x + (width - textWidth) / 2, baseline: item.y + size * 1.1
  };
}

export function strokePoints(item) {
  return item.points?.length
    ? item.points
    : [
        [item.x, item.y],
        [item.x + (item.w || 0), item.y + (item.h || 0)]
      ];
}

function wrapHeader(text, width, size, measure) {
  const lines = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    let line = '';
    for (const token of paragraph.match(/\S+|[^\S\n]+/gu) ?? []) {
      if (line.trim() && measure(line + token, size) > width) {
        lines.push(line.trimEnd());
        line = '';
      }
      if (!line && !token.trim()) continue;
      for (const letter of token) {
        if (line && measure(line + letter, size) > width) {
          lines.push(line.trimEnd());
          line = '';
        }
        line += letter;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export function headerLayout(page) {
  const layout = page.headerLayout ?? DEFAULT_HEADER_LAYOUT;
  return { x: layout.x, y: layout.y, w: layout.w };
}

// 블록은 내용 영역 안에 두고, 6pt 한 줄과 아래 여유 12pt가 들어가는 위치까지만 내린다.
// pageHeight는 여백에 따라 늘어난 논리 페이지 높이다(bookPageLayout().height).
export function clampHeaderLayout({ x, y, w }, pageHeight = A4.height) {
  const width = Math.min(A4.width, Math.max(MIN_HEADER_WIDTH, w));
  return {
    x: Math.min(A4.width - width, Math.max(0, x)),
    y: Math.min(pageHeight - MIN_HEADER_SIZE - 12, Math.max(0, y)),
    w: width
  };
}

// 송폼·키 블록을 내용 영역의 가장자리나 가운데로 옮긴다. h는 편집 상자 높이다.
export function alignHeaderLayout(layout, h, command, pageHeight = A4.height) {
  const next = { ...layout };
  if (command === 'left') next.x = 0;
  else if (command === 'hcenter') next.x = (A4.width - layout.w) / 2;
  else if (command === 'right') next.x = A4.width - layout.w;
  else if (command === 'top') next.y = 0;
  else if (command === 'vcenter') next.y = (pageHeight - h) / 2;
  else if (command === 'bottom') next.y = pageHeight - h;
  return clampHeaderLayout(next, pageHeight);
}

export function formatLabel(page, box) {
  const { id, field, hidden, ...style } = box;
  const text = field === 'text' ? box.text : (page[field] ?? page.formatValues?.[field] ?? '');
  const item = { ...style, kind: 'text', text, formatId: id };
  if (box.bold || box.italic) item.formats = [{ from: 0, to: text.length, bold: box.bold, italic: box.italic }];
  return item;
}

export function pageLabels(page, measure, pageHeight = A4.height) {
  if (page.format && !page.formatLegacy) return page.format.filter(box => !box.hidden)
    .map(box => formatLabel(page, box)).filter(item => item.text.trim());
  const labels = [];
  const block = headerLayout(page);
  const left = block.x,
    top = block.y,
    right = block.x + block.w;
  // 블록이 쓸 수 있는 높이는 기본 위치와 같게 두되 내용 영역 아래 끝을 넘지 않는다.
  const limit = Math.min(pageHeight, top + (MAX_HEADER_BOTTOM - DEFAULT_HEADER_LAYOUT.y));
  const key = headerStyle(page, 'key'), form = headerStyle(page, 'form');
  const keyWidth = page.key && page.form ? Math.min(105, Math.max(40, measure(page.key, key.size, key.font))) : right - left;
  const formX = page.key ? left + keyWidth + 14 : left;
  function add(text, x, y, width, style) {
    if (!text) return;
    const measureText = (value, size) => measure(value, size, style.font);
    let size = style.size,
      lines = wrapHeader(text, width, size, measureText);
    // 한 페이지보다 긴 지시는 모든 줄이 들어갈 때만 글자 크기를 줄이고, 6pt에서 멈춘다.
    while (size > MIN_HEADER_SIZE && y + size + (lines.length - 1) * size * 1.25 + 12 > limit) {
      size = Math.max(MIN_HEADER_SIZE, size * 0.9);
      lines = wrapHeader(text, width, size, measureText);
    }
    // width는 송폼·키 칸의 폭이라 글자 정렬이 칸 안에서 일어난다. prewrapped는 저장하지 않는 표시로, 이미 나눈 줄을 다시 나누지 않게 한다.
    labels.push({ kind: 'text', text: lines.join('\n'), x, y, ...style, size, width, prewrapped: true });
  }
  add(page.key, left, top + (page.form ? Math.max(0, form.size - key.size) : 0), keyWidth, key);
  add(page.form, formX, top + (page.key ? Math.max(0, key.size - form.size) : 0), right - formX, form);
  return labels;
}

export function headerBottom(labels) {
  return labels.reduce(
    (bottom, item) =>
      Math.max(bottom, item.y + item.size + (item.text.split('\n').length - 1) * item.size * 1.25 + 12),
    0
  );
}

// 송폼·키가 차지하는 세로 범위다. 글자가 없으면 띠도 없다.
export function headerBand(page, labels) {
  return labels.length ? { top: headerLayout(page).y, bottom: headerBottom(labels) } : null;
}

// 편집 모드에 보일 블록 상자다. 글자가 없어도 위치를 잡을 수 있게 송폼 한 줄 높이를 준다.
export function headerBox(page, labels) {
  const { x, y, w } = headerLayout(page);
  return { x, y, w, h: labels.length ? headerBottom(labels) - y : headerStyle(page, 'form').size + 12 };
}

// 내용 영역에서 송폼·키 띠를 뺀 위·아래 중 높이가 큰 쪽이다(같으면 아래쪽).
export function usableArea(band, pageHeight = A4.height) {
  if (!band) return { top: 0, bottom: pageHeight };
  return pageHeight - band.bottom >= band.top ? { top: band.bottom, bottom: pageHeight } : { top: 0, bottom: band.top };
}

export function* pageLayers(page, labels) {
  const scores = new Map(page.items.filter(i => i.kind === 'score').map(i => [i.id, i]));
  for (const item of page.items) {
    const owner = item.kind === 'score' ? item : scores.get(item.parentId);
    if (item.parentId && !owner) throw new Error('마킹이 참조하는 악보를 찾을 수 없습니다.');
    yield { item, owner };
  }
  for (const item of labels) yield { item, owner: null };
}
