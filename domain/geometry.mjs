export const A4 = Object.freeze({ width: 595.28, height: 841.89 });
export const MAX_HEADER_BOTTOM = A4.height - 96;

export function bookPageLayout(millimetres=0) {
  if (!Number.isFinite(millimetres) || millimetres<0 || millimetres>60)
    throw new Error('악보집 여백은 0~60 mm로 입력하세요.');
  const x=millimetres*72/25.4;
  const scale=1-2*x/A4.width;
  return {scale,x,y:A4.height*(1-scale)/2};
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
  // 기준점은 악보의 원본 위치에 고정하고, 마킹 자체에는 회전과 균일 배율을 적용한다.
  const { x, y } = transformPoint(matrix, item.anchor.x, item.anchor.y);
  const [a, b] = matrix;
  const scale = markingScale(score) / Math.hypot(a, b);
  return [a * scale, b * scale, -b * scale, a * scale, x, y];
}

export function itemCrop(score, item) {
  const crop = sourceCrop(score);
  if (!item.anchor) return crop;
  const scale = markingScale(score);
  const sx = score.w / crop.w / scale, sy = score.h / crop.h / scale;
  return {
    x: (crop.x - item.anchor.x) * sx, y: (crop.y - item.anchor.y) * sy,
    w: crop.w * sx, h: crop.h * sy
  };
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
    color: /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : '#111111'
  };
}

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

export function pageLabels(page, measure) {
  const labels = [];
  const left = 24,
    top = 28,
    right = A4.width - 24;
  const key = headerStyle(page, 'key'), form = headerStyle(page, 'form');
  const keyWidth = page.key && page.form ? Math.min(105, Math.max(40, measure(page.key, key.size, key.font))) : right - left;
  const formX = page.key ? left + keyWidth + 14 : left;
  function add(text, x, y, width, style) {
    if (!text) return;
    const measureText = (value, size) => measure(value, size, style.font);
    let size = style.size,
      lines = wrapHeader(text, width, size, measureText);
    // 한 페이지보다 긴 지시는 모든 줄이 들어갈 때만 글자 크기를 줄인다.
    while (y + size + (lines.length - 1) * size * 1.25 + 12 > MAX_HEADER_BOTTOM) {
      size *= 0.9;
      lines = wrapHeader(text, width, size, measureText);
    }
    labels.push({ kind: 'text', text: lines.join('\n'), x, y, ...style, size });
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

export function* pageLayers(page, labels) {
  const scores = new Map(page.items.filter(i => i.kind === 'score').map(i => [i.id, i]));
  for (const item of page.items) {
    const owner = item.kind === 'score' ? item : scores.get(item.parentId);
    if (item.parentId && !owner) throw new Error('마킹이 참조하는 악보를 찾을 수 없습니다.');
    yield { item, owner };
  }
  for (const item of labels) yield { item, owner: null };
}
