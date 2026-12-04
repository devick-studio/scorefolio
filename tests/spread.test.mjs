import test from 'node:test';
import assert from 'node:assert/strict';
import { spreadSheets } from '../domain/geometry.mjs';

function pagesOf(spec) {
  return spec.flatMap(([entryId, count]) => Array.from({ length: count }, () => entryId === 'cover'
    ? { kind: 'cover', items: [] }
    : entryId === 'shared' ? { shared: true, items: [] } : entryId ? { entryId, items: [] } : { items: [] }));
}

test('같은 곡이 연속한 쪽은 장 하나에 모이고 2쪽 이상 곡은 새 장에서 시작한다', () => {
  assert.deepEqual(spreadSheets(pagesOf([['A', 1], ['B', 1], ['C', 2], ['D', 3], ['E', 1], ['F', 2]])), [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]]);
  assert.deepEqual(spreadSheets(pagesOf([['A', 1], ['B', 2]])), [[0], [1, 2]]);
  assert.deepEqual(spreadSheets(pagesOf([['A', 3], ['B', 2]])), [[0, 1], [2], [3, 4]]);
  assert.deepEqual(spreadSheets(pagesOf([['A', 3], ['B', 1], ['C', 1]])), [[0, 1], [2, 3], [4]]);
});

test('빈 배열과 곡 정보 없는 쪽을 처리한다', () => {
  assert.deepEqual(spreadSheets([]), []);
  assert.deepEqual(spreadSheets(pagesOf([[null, 5]])), [[0, 1], [2, 3], [4]]);
});

test('표지와 shared 쪽은 혼자인 단위다', () => {
  assert.deepEqual(spreadSheets(pagesOf([['cover', 1], ['A', 2]])), [[0], [1, 2]]);
  assert.deepEqual(spreadSheets(pagesOf([['cover', 1], ['A', 1]])), [[0, 1]]);
  assert.deepEqual(spreadSheets([{ entryId: 'A', items: [] }, { shared: true, items: [] }, { entryId: 'A', items: [] }]), [[0, 1], [2]]);
});

test('쪽의 곡은 page.entryId, 없으면 첫 악보 항목의 entryId다', () => {
  const page = { items: [{ kind: 'score', entryId: 'a' }] };
  assert.deepEqual(spreadSheets([page, page]), [[0, 1]]);
  assert.deepEqual(spreadSheets([{ entryId: 'x', items: [] }, page, page]), [[0], [1, 2]]);
});

test('서로 다른 곡의 악보가 함께 있는 메들리 쪽은 shared가 없어도 혼자인 단위이고 항목 순서와 무관하다', () => {
  const score = entryId => ({ kind: 'score', entryId });
  const single = entryId => ({ entryId, items: [] });
  // 한 쪽짜리 단위 셋이 차례로 칸을 채운다.
  assert.deepEqual(spreadSheets([single('A'), { items: [score('B'), score('A')] }, single('B')]), [[0, 1], [2]]);
  assert.deepEqual(spreadSheets([single('A'), { items: [score('A'), score('B')] }, single('B')]), [[0, 1], [2]]);
});
