import test from 'node:test';
import assert from 'node:assert/strict';
import { fromPieces, formatState, normalizeFormats, richLines, toggleFormat, wrapRichLines } from '../domain/rich-text.mjs';

test('정규화는 범위를 글자 길이에 맞춰 자르고 정렬·병합하며 서식 없는 범위를 버린다', () => {
  assert.equal(normalizeFormats('abc', undefined), undefined);
  assert.equal(normalizeFormats('abc', [{ from: 0, to: 2 }]), undefined);
  assert.deepEqual(normalizeFormats('abcdef', [{ from: 3, to: 99, italic: true }, { from: 0, to: 2, bold: true }]),
    [{ from: 0, to: 2, bold: true }, { from: 3, to: 6, italic: true }]);
  assert.deepEqual(normalizeFormats('abcdef', [{ from: 0, to: 3, bold: true }, { from: 3, to: 5, bold: true }]),
    [{ from: 0, to: 5, bold: true }], '서식이 같은 이웃 범위는 합친다');
  assert.deepEqual(normalizeFormats('abcdef', [{ from: 0, to: 4, bold: true }, { from: 2, to: 6, italic: true }]),
    [{ from: 0, to: 2, bold: true }, { from: 2, to: 4, bold: true, italic: true }, { from: 4, to: 6, italic: true }],
    '겹치는 범위는 겹치지 않게 나눈다');
  assert.equal(normalizeFormats('ab', [{ from: 5, to: 9, bold: true }]), undefined, '글자 밖 범위는 버린다');
});

test('줄바꿈은 양쪽 서식이 같을 때만 이어지고 줄바꿈만 있는 범위는 남기지 않는다', () => {
  assert.deepEqual(normalizeFormats('a\nb', [{ from: 0, to: 3, bold: true }]), [{ from: 0, to: 3, bold: true }]);
  assert.deepEqual(normalizeFormats('a\nb', [{ from: 0, to: 1, bold: true }]), [{ from: 0, to: 1, bold: true }]);
  assert.deepEqual(normalizeFormats('a\nb', [{ from: 0, to: 1, bold: true }, { from: 2, to: 3, italic: true }]),
    [{ from: 0, to: 1, bold: true }, { from: 2, to: 3, italic: true }]);
  assert.equal(normalizeFormats('a\n', [{ from: 1, to: 2, bold: true }]), undefined);
});

test('줄과 조각으로 나누고 줄 시작 위치를 함께 돌려준다', () => {
  assert.deepEqual(richLines('ab\ncd', [{ from: 1, to: 4, bold: true }]), [
    { start: 0, pieces: [{ text: 'a', bold: false, italic: false }, { text: 'b', bold: true, italic: false }] },
    { start: 3, pieces: [{ text: 'c', bold: true, italic: false }, { text: 'd', bold: false, italic: false }] }
  ]);
  assert.deepEqual(richLines('a\r\n\nb'), [
    { start: 0, pieces: [{ text: 'a', bold: false, italic: false }] },
    { start: 3, pieces: [] },
    { start: 4, pieces: [{ text: 'b', bold: false, italic: false }] }
  ], '\\r\\n도 한 줄바꿈이고 빈 줄과 서식이 없는 글자도 다룬다');
  assert.deepEqual(richLines(undefined), [{ start: 0, pieces: [] }]);
  assert.deepEqual(richLines('a\n'), [
    { start: 0, pieces: [{ text: 'a', bold: false, italic: false }] },
    { start: 2, pieces: [] }
  ], '끝 줄바꿈은 빈 줄로 남는다');
});

test('조각 목록에서 글자와 정규화된 서식을 만든다', () => {
  assert.deepEqual(fromPieces([{ text: 'a', bold: false, italic: false }, { text: 'b\nc', bold: true, italic: false },
    { text: 'd', bold: true, italic: true }]), { text: 'ab\ncd', formats: [{ from: 1, to: 4, bold: true }, { from: 4, to: 5, bold: true, italic: true }] });
  assert.deepEqual(fromPieces([{ text: 'abc' }]), { text: 'abc' });
  assert.deepEqual(fromPieces([]), { text: '' });
});

test('전체 토글은 모든 글자가 켜져 있으면 끄고 아니면 모두 켠다', () => {
  assert.deepEqual(toggleFormat('abc', undefined, 'bold'), [{ from: 0, to: 3, bold: true }]);
  assert.deepEqual(toggleFormat('abc', [{ from: 0, to: 1, bold: true }], 'bold'), [{ from: 0, to: 3, bold: true }]);
  assert.equal(toggleFormat('abc', [{ from: 0, to: 3, bold: true }], 'bold'), undefined);
  assert.deepEqual(toggleFormat('abc', [{ from: 0, to: 3, bold: true }], 'italic'), [{ from: 0, to: 3, bold: true, italic: true }]);
  assert.deepEqual(toggleFormat('abc', [{ from: 0, to: 3, bold: true, italic: true }], 'bold'), [{ from: 0, to: 3, italic: true }]);
  assert.deepEqual(toggleFormat('a\nb', [{ from: 0, to: 1, bold: true }, { from: 2, to: 3, bold: true }], 'bold'), undefined,
    '줄바꿈은 켜짐 판정에서 제외한다');
  assert.equal(toggleFormat('\n', undefined, 'bold'), undefined, '글자가 없으면 서식을 만들지 않는다');
});

test('상태 조회는 모두 켜짐, 모두 꺼짐, 섞임을 구분한다', () => {
  assert.equal(formatState('abc', undefined, 'bold'), 'none');
  assert.equal(formatState('abc', [{ from: 0, to: 3, bold: true }], 'bold'), 'all');
  assert.equal(formatState('abc', [{ from: 1, to: 2, bold: true }], 'bold'), 'mixed');
  assert.equal(formatState('abc', [{ from: 0, to: 3, bold: true }], 'italic'), 'none');
  assert.equal(formatState('a\nb', [{ from: 0, to: 1, bold: true }, { from: 2, to: 3, bold: true }], 'bold'), 'all');
  assert.equal(formatState('', undefined, 'bold'), 'none');
});

// 글자 폭이 10(굵게는 20)인 측정이다. 서식 반영을 확인한다.
const measurePiece = piece => [...piece.text].length * (piece.bold ? 20 : 10);
const lineTexts = lines => lines.map(({ pieces }) => pieces.map(piece => piece.text).join(''));

test('줄바꿈은 어절 단위로 넘기고 넘김 위치의 공백을 버린다', () => {
  const lines = wrapRichLines('aa bb cc', undefined, 50, measurePiece);
  assert.deepEqual(lineTexts(lines), ['aa bb', 'cc']);
  assert.deepEqual(lines.map(line => line.start), [0, 6]);
  assert.deepEqual(lineTexts(wrapRichLines('aa   bb', undefined, 20, measurePiece)), ['aa', 'bb']);
});

test('문단 첫 공백(들여쓰기)은 유지하고 자동 줄바꿈 위치의 공백만 버린다', () => {
  const lines = wrapRichLines('  indent here', undefined, 1000, measurePiece);
  assert.deepEqual(lineTexts(lines), ['  indent here']);
  assert.equal(lines[0].start, 0);
  assert.deepEqual(lineTexts(wrapRichLines('a\n  b', undefined, 1000, measurePiece)), ['a', '  b']);
});

test('상자보다 넓은 들여쓰기는 빈 줄을 만들지 않고 버린다', () => {
  assert.deepEqual(lineTexts(wrapRichLines('    abc', undefined, 20, measurePiece)), ['ab', 'c']);
  const lines = wrapRichLines('    abc', undefined, 30, measurePiece);
  assert.deepEqual(lineTexts(lines), ['abc']);
  assert.equal(lines[0].start, 4);
});

test('너비보다 긴 어절은 글자 단위로 끊고 서로게이트 쌍은 나누지 않는다', () => {
  assert.deepEqual(lineTexts(wrapRichLines('abcdefg', undefined, 30, measurePiece)), ['abc', 'def', 'g']);
  assert.deepEqual(lineTexts(wrapRichLines('a😀😀😀', undefined, 10, measurePiece)), ['a', '😀', '😀', '😀']);
  assert.deepEqual(lineTexts(wrapRichLines('abc', undefined, 1, measurePiece)), ['a', 'b', 'c'], '한 줄에는 적어도 한 글자가 들어간다');
});

test('사용자가 넣은 줄바꿈과 빈 줄은 유지한다', () => {
  const lines = wrapRichLines('aa\n\nbb cc', undefined, 50, measurePiece);
  assert.deepEqual(lineTexts(lines), ['aa', '', 'bb cc']);
  assert.deepEqual(lines.map(line => line.start), [0, 3, 4]);
  assert.deepEqual(lineTexts(wrapRichLines('a\r\nb', undefined, 50, measurePiece)), ['a', 'b']);
});

test('줄바꿈 뒤에도 굵게·기울임 조각이 유지되고 굵은 폭으로 잰다', () => {
  // 'ab cd': ab는 굵게(폭 40), cd는 20이라 너비 70이면 한 줄이고 60이면 넘긴다.
  const formats = [{ from: 0, to: 2, bold: true }, { from: 3, to: 5, italic: true }];
  assert.deepEqual(lineTexts(wrapRichLines('ab cd', formats, 70, measurePiece)), ['ab cd']);
  assert.deepEqual(wrapRichLines('ab cd', formats, 60, measurePiece), [
    { start: 0, pieces: [{ text: 'ab', bold: true, italic: false }] },
    { start: 3, pieces: [{ text: 'cd', bold: false, italic: true }] }
  ]);
});
