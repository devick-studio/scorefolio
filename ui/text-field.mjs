import { fromPieces, richLines } from '../domain/rich-text.mjs';

// 텍스트 마킹 편집 상자(contenteditable)와 text·formats 사이의 변환이다.
// 내용은 <br>로 줄을 나누고 굵게는 <b>, 기울임은 <i>로 감싼다. 읽을 때는 DOM 구조 대신 계산된 스타일로 서식을 판정한다.
const BLOCKS = new Set(['DIV', 'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE']);

export function fillField(field, { text, formats }) {
  const nodes = [];
  const lines = richLines(text, formats);
  for (const [index, { pieces }] of lines.entries()) {
    if (index) nodes.push(document.createElement('br'));
    for (const { text: part, bold, italic } of pieces) {
      let node = document.createTextNode(part);
      for (const [on, tag] of [[italic, 'i'], [bold, 'b']]) {
        if (!on) continue;
        const wrap = document.createElement(tag);
        wrap.append(node);
        node = wrap;
      }
      nodes.push(node);
    }
  }
  // 끝 줄바꿈 뒤의 빈 줄은 자리표시자 <br>이 있어야 보인다.
  if (lines.length > 1 && !lines.at(-1).pieces.length) nodes.push(document.createElement('br'));
  field.replaceChildren(...nodes);
}

function styleOf(node) {
  const style = getComputedStyle(node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
  return { bold: Number(style.fontWeight) >= 600, italic: style.fontStyle === 'italic' || style.fontStyle.startsWith('oblique') };
}

// DOM을 읽어 조각 목록을 만든다. marks의 {node,offset} 위치는 글자 위치로 바꿔 함께 돌려준다.
function scan(field, marks = []) {
  const pieces = [];
  const positions = marks.map(() => null);
  let length = 0, started = false, breakNeeded = false, tail = null;
  const resolve = (node, offset, extra = 0) => marks.forEach((mark, i) => {
    if (positions[i] === null && mark.node === node && mark.offset === offset) positions[i] = length + extra;
  });
  const emit = (text, style) => {
    if (breakNeeded) {
      breakNeeded = false;
      pieces.push({ text: '\n', ...style });
      length++;
    }
    started = true;
    const piece = { text, ...style };
    pieces.push(piece);
    length += text.length;
    // 줄바꿈으로 끝나는 마지막 내용은 끝 빈 줄을 보이려는 자리표시자를 포함한다.
    tail = text.endsWith('\n') ? piece : null;
  };
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.data.replaceAll(' ', ' ');
      for (const [i, mark] of marks.entries()) {
        if (positions[i] === null && mark.node === node) positions[i] = length + (breakNeeded ? 1 : 0) + Math.min(mark.offset, text.length);
      }
      if (text) emit(text, styleOf(node));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.nodeName === 'BR') {
      const parent = node.parentElement;
      // 블록 안에 <br> 하나만 있으면 빈 줄을 보이려는 자리표시자라 블록 시작의 줄바꿈만 남긴다.
      if (parent !== field && BLOCKS.has(parent.nodeName) && parent.childNodes.length === 1) return;
      emit('\n', styleOf(node));
      return;
    }
    const block = BLOCKS.has(node.nodeName);
    if (block) {
      if (started) {
        pieces.push({ text: '\n', ...styleOf(node) });
        length++;
      }
      started = true;
      breakNeeded = false;
      tail = null;
    }
    for (const [i, child] of [...node.childNodes].entries()) {
      resolve(node, i);
      visit(child);
    }
    resolve(node, node.childNodes.length);
    if (block) breakNeeded = true;
  }
  visit(field);
  // Chromium은 끝 빈 줄을 보이려고 줄바꿈 하나(<br> 또는 글자 \n)를 더 두므로 글자로 세지 않는다.
  if (tail) {
    tail.text = tail.text.slice(0, -1);
    length--;
  }
  return { pieces: pieces.filter(piece => piece.text), positions: positions.map(value => value === null ? null : Math.min(value, length)) };
}

export function readField(field) {
  return fromPieces(scan(field).pieces);
}

// 현재 선택을 글자 위치 {start,end}로 돌려준다. 편집 상자 밖이면 null이다.
export function fieldSelection(field) {
  const selection = field.ownerDocument.getSelection();
  if (!selection?.rangeCount || !field.contains(selection.anchorNode) || !field.contains(selection.focusNode)) return null;
  const { positions: [anchor, focus] } = scan(field, [
    { node: selection.anchorNode, offset: selection.anchorOffset }, { node: selection.focusNode, offset: selection.focusOffset }
  ]);
  return anchor === null || focus === null ? null : { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
}

// 붙여 넣기와 끌어 놓기는 서식 없는 글자만 받는다.
export function acceptPlainText(field) {
  field.addEventListener('beforeinput', event => {
    if (!['insertFromPaste', 'insertFromPasteAsQuotation', 'insertFromDrop'].includes(event.inputType)) return;
    event.preventDefault();
    const text = event.dataTransfer?.getData('text/plain').replace(/\r\n?/g, '\n');
    if (text) field.ownerDocument.execCommand('insertText', false, text);
  });
}

// 화살표 변환(enableArrowInput)이 편집 상자의 글자와 선택을 다루는 방법이다.
export function editableAccess(field) {
  const selection = () => field.ownerDocument.getSelection();
  return {
    value: () => readField(field).text,
    selection: () => fieldSelection(field) ?? { start: null, end: null },
    selectBack: () => selection().modify('extend', 'backward', 'character'),
    restore: () => selection().collapseToEnd(),
    watch: handler => {
      const doc = field.ownerDocument;
      const listener = () => {
        if (field.isConnected) handler();
        else doc.removeEventListener('selectionchange', listener);
      };
      doc.addEventListener('selectionchange', listener);
    }
  };
}
