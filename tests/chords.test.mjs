import test from 'node:test';
import assert from 'node:assert/strict';
import { transpose } from '../domain/chords.mjs';

test('조표와 분수 베이스음을 함께 변환한다', () => {
  assert.equal(transpose('C G/B Am F', 'C', 'D'), 'D A/C♯ Bm G');
  assert.equal(transpose('C G/B Am F', 'C', 'F'), 'F C/E Dm B♭');
});
test('단조, 텐션, 구분자와 원문 순서를 유지한다', () => {
  assert.equal(transpose('Am7 | Bdim → E7(♭9)/G#', 'Am', 'Dm'), 'Dm7 | Edim → A7(♭9)/C♯');
  assert.equal(transpose('F#sus4, Badd9 Daug', 'D', 'F'), 'Asus4, Dadd9 Faug');
});
test('알 수 없는 코드와 잘못된 키를 거부한다', () => {
  for (const input of ['C rubbish','C/Z','Cfoo','']) assert.throws(() => transpose(input,'C','D'));
  assert.throws(() => transpose('C','Q','D'));
});

test('분수 텐션과 변형음은 보존하고 깨진 표기는 거부한다',()=>{
  assert.equal(transpose('C6/9 G7(b9,#11)/B','C','D'),'D6/9 A7(b9,#11)/C♯');
  for(const source of ['Cmajmaj','C7(','C#b','C)','|']) assert.throws(()=>transpose(source,'C','D'));
});
