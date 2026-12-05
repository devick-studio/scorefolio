// 텍스트 마킹의 굵게·기울임. text는 순수 문자열로 두고, 서식은 formats: [{from,to,bold?,italic?}]로 따로 둔다.
// 위치는 text의 UTF-16 위치다.
const KEYS = ['bold', 'italic'];
const isBreak = char => char === '\n' || char === '\r';

function flagsOf(text, formats) {
  const flags = Array.from({ length: text.length }, () => ({ bold: false, italic: false }));
  if (!Array.isArray(formats)) return flags;
  for (const format of formats) {
    const from = Math.max(0, Math.trunc(Number(format?.from)));
    const to = Math.min(text.length, Math.trunc(Number(format?.to)));
    for (let i = from; i < to; i++) for (const key of KEYS) if (format[key] === true) flags[i][key] = true;
  }
  return flags;
}

// 줄바꿈 글자는 양옆 글자의 서식이 같을 때만 그 서식을 이어받는다. 같은 글자가 여러 표기를 갖지 않게 하는 정규형이다.
function settleBreaks(text, flags) {
  const side = (from, step) => {
    for (let i = from; i >= 0 && i < text.length; i += step) if (!isBreak(text[i])) return flags[i];
  };
  for (let i = 0; i < text.length; i++) {
    if (!isBreak(text[i])) continue;
    const before = side(i - 1, -1), after = side(i + 1, 1);
    const near = [before ?? after, after ?? before];
    for (const key of KEYS) flags[i][key] = Boolean(near[0]?.[key] && near[1]?.[key]);
  }
  return flags;
}

function runs(flags) {
  const result = [];
  for (let i = 0; i < flags.length; i++) {
    const last = result.at(-1);
    if (last && last.to === i && KEYS.every(key => last[key] === flags[i][key])) last.to = i + 1;
    else result.push({ from: i, to: i + 1, ...flags[i] });
  }
  return result;
}

function compact(flags) {
  const formats = runs(flags).filter(run => run.bold || run.italic).map(({ from, to, bold, italic }) => ({
    from, to, ...(bold && { bold: true }), ...(italic && { italic: true })
  }));
  return formats.length ? formats : undefined;
}

// 범위를 글자 길이에 맞춰 자르고 겹침을 합친 정규형을 돌려준다. 서식이 없으면 undefined다.
export function normalizeFormats(text, formats) {
  const value = String(text ?? '');
  return compact(settleBreaks(value, flagsOf(value, formats)));
}

// 줄마다 시작 위치와 서식이 같은 조각 목록을 돌려준다. 줄바꿈 글자는 어느 조각에도 넣지 않는다.
export function richLines(text, formats) {
  const value = String(text ?? '');
  const flags = flagsOf(value, formats);
  const lines = [];
  let start = 0;
  const push = end => {
    const pieces = [];
    for (let i = start; i < end; i++) {
      const last = pieces.at(-1);
      const { bold, italic } = flags[i];
      if (last && last.bold === bold && last.italic === italic) last.text += value[i];
      else pieces.push({ text: value[i], bold, italic });
    }
    lines.push({ start, pieces });
  };
  for (const match of value.matchAll(/\r\n|\r|\n/g)) {
    push(match.index);
    start = match.index + match[0].length;
  }
  push(value.length);
  return lines;
}

// 글자 폭 측정 함수 measure(piece)로 상자 너비 안에서 줄을 나눈다. 규칙은 머리글 줄바꿈과 같다.
// 어절 단위로 넘기고, 너비보다 긴 어절은 글자(코드 포인트) 단위로 끊는다. 문단 첫 공백(들여쓰기)은 유지하고 자동 줄바꿈 위치의 공백은 버리며 사용자 줄바꿈은 유지한다.
// 결과는 richLines와 같은 [{start,pieces}]이며 start는 text 안 줄 첫 글자 위치다.
export function wrapRichLines(text, formats, width, measure) {
  const result = [];
  const merge = chars => {
    const pieces = [];
    for (const { char, bold, italic } of chars) {
      const last = pieces.at(-1);
      if (last && last.bold === bold && last.italic === italic) last.text += char;
      else pieces.push({ text: char, bold, italic });
    }
    return pieces;
  };
  const widthOf = chars => merge(chars).reduce((sum, piece) => sum + measure(piece), 0);
  for (const { start, pieces } of richLines(text, formats)) {
    const chars = [];
    let index = start;
    for (const { text: part, bold, italic } of pieces) {
      for (const char of part) {
        chars.push({ char, bold, italic, index });
        index += char.length;
      }
    }
    let line = [];
    let wrapped = false;
    const flush = () => {
      while (line.length && !line.at(-1).char.trim()) line.pop();
      result.push({ start: line[0]?.index ?? start, pieces: merge(line) });
      line = [];
      wrapped = true;
    };
    // 어절과 공백을 번갈아 묶는다.
    const tokens = [];
    for (const item of chars) {
      const space = !item.char.trim();
      if (tokens.length && tokens.at(-1).space === space) tokens.at(-1).chars.push(item);
      else tokens.push({ space, chars: [item] });
    }
    for (const { space, chars: token } of tokens) {
      if (line.some(item => item.char.trim()) && widthOf([...line, ...token]) > width) flush();
      if (!line.length && space && wrapped) continue;
      for (const item of token) {
        if (line.length && widthOf([...line, item]) > width) {
          // 공백만 있는 줄(상자보다 넓은 들여쓰기)은 빈 줄로 내보내지 않고 넘치는 들여쓰기를 버린다.
          if (line.some(other => other.char.trim())) flush();
          else if (!item.char.trim()) continue;
          else line = [];
        }
        line.push(item);
      }
    }
    flush();
  }
  return result;
}

// 편집 상자에서 읽은 조각 목록을 text와 formats로 합친다.
export function fromPieces(pieces) {
  const text = pieces.map(piece => piece.text).join('');
  const flags = [];
  for (const { text: part, bold, italic } of pieces) for (let i = 0; i < part.length; i++) flags.push({ bold: Boolean(bold), italic: Boolean(italic) });
  const formats = compact(settleBreaks(text, flags));
  return formats ? { text, formats } : { text };
}

const visible = (text, flags) => flags.filter((_, i) => !isBreak(text[i]));

// 'all' 모두 켜짐, 'none' 모두 꺼짐, 'mixed' 섞임. 줄바꿈은 판정에서 제외한다.
export function formatState(text, formats, key) {
  const value = String(text ?? '');
  const states = visible(value, flagsOf(value, formats)).map(flag => flag[key]);
  if (states.length && states.every(Boolean)) return 'all';
  return states.some(Boolean) ? 'mixed' : 'none';
}

// 모든 글자의 서식을 켜거나 끈다. 여러 텍스트를 함께 바꿀 때 켜짐 여부를 한 번에 정하려고 따로 둔다.
export function setFormat(text, formats, key, on) {
  const value = String(text ?? '');
  const flags = flagsOf(value, formats);
  if (!visible(value, flags).length) return normalizeFormats(value, formats);
  for (const flag of flags) flag[key] = on;
  return compact(settleBreaks(value, flags));
}

// 모든 글자에 켜져 있으면 끄고, 아니면 모두 켠다.
export function toggleFormat(text, formats, key) {
  return setFormat(text, formats, key, formatState(text, formats, key) !== 'all');
}
