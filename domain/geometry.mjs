export const A4 = Object.freeze({ width: 595.28, height: 841.89 });
export const MAX_HEADER_BOTTOM = A4.height - 96;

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

export const HEADER_FONT = '나눔고딕 굵게';
export const FONTS = Object.freeze({
  [HEADER_FONT]: 'NanumGothic-Bold.ttf',
  나눔고딕: 'NanumGothic-Regular.ttf',
  나눔명조: 'NanumMyeongjo-Regular.ttf'
});

export function fontName(item) {
  return Object.hasOwn(FONTS, item.font) ? item.font : '나눔고딕';
}

export function markStyle(item) {
  const highlighter = item.kind === 'highlight';
  return {
    color: item.color ?? (item.kind === 'mask' ? '#ffffff' : highlighter ? '#fff000' : '#111111'),
    opacity: item.opacity ?? (highlighter ? 0.4 : 1),
    size: item.size ?? (highlighter ? 14 : item.kind === 'text' ? 16 : 2)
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
  const keyWidth = page.key && page.form ? Math.min(105, Math.max(40, measure(page.key, 14))) : right - left;
  const formX = page.key ? left + keyWidth + 14 : left;
  function add(text, x, y, width, initialSize) {
    if (!text) return;
    let size = initialSize,
      lines = wrapHeader(text, width, size, measure);
    // 한 페이지보다 긴 지시는 모든 줄이 들어갈 때만 글자 크기를 줄인다.
    while (y + size + (lines.length - 1) * size * 1.25 + 12 > MAX_HEADER_BOTTOM) {
      size *= 0.9;
      lines = wrapHeader(text, width, size, measure);
    }
    labels.push({ kind: 'text', text: lines.join('\n'), x, y, size, font: HEADER_FONT });
  }
  add(page.key, left, top + (page.form ? 6 : 0), keyWidth, 14);
  add(page.form, formX, top, right - formX, 20);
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
