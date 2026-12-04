import test from 'node:test';
import assert from 'node:assert/strict';
import { transpose, keyModeMismatch, isMinorKey } from '../domain/chords.mjs';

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
test('해석할 수 없는 코드는 그 코드와 근음 표기법을 알린다',()=>{
  assert.throws(()=>transpose('C H7','C','D'),{message:'해석할 수 없는 코드: H7. 근음은 C D E F G A B와 #, b로 적으세요.'});
});

test('분수 텐션과 변형음은 보존하고 깨진 표기는 거부한다',()=>{
  assert.equal(transpose('C6/9 G7(b9,#11)/B','C','D'),'D6/9 A7(♭9,♯11)/C♯');
  for(const source of ['Cmajmaj','C7(','C#b','C)','|']) assert.throws(()=>transpose(source,'C','D'));
});

test('이중 변화표와 E♯·B♯·C♭·F♭는 자연음 표기로 단순화한다',()=>{
  assert.equal(transpose('F# D#m','C','C#'),'G Em');
  assert.equal(transpose('G#m','E','C#'),'Fm');
});
test('텐션 기호를 통일하고 (maj7)을 허용한다',()=>{
  assert.equal(transpose('A7(b9,#11)/C#','C','C'),'A7(♭9,♯11)/C♯');
  assert.equal(transpose('Cm(maj7)','C','D'),'Dm(maj7)');
});
test('장조와 단조 키를 섞으면 불일치로 판정한다',()=>{
  assert.equal(keyModeMismatch('Am','C'),true);
  assert.equal(keyModeMismatch('C','D'),false);
  assert.equal(keyModeMismatch('Am','Dm'),false);
  assert.throws(()=>keyModeMismatch('Q','C'));
});

test('isMinorKey는 공백을 무시하고 m으로 끝나는 키를 단조로 본다', () => {
  assert.equal(isMinorKey(' Am '), true);
  assert.equal(isMinorKey('C'), false);
  assert.throws(() => isMinorKey('H'), { message: '조와 음이름을 확인하세요.' });
});
