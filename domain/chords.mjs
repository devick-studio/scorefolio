const letters = 'CDEFGAB';
const naturals = [0, 2, 4, 5, 7, 9, 11];
const mod = (value, base) => ((value % base) + base) % base;

function note(value) {
  const match = /^([A-G])([#♯b♭]?)$/.exec(value);
  if (!match) throw new Error('조와 음이름을 확인하세요.');
  const letter = letters.indexOf(match[1]);
  const offset = match[2] ? ('#♯'.includes(match[2]) ? 1 : -1) : 0;
  return { letter, pitch: naturals[letter] + offset };
}

export function transpose(source, from, to) {
  const start = note(from.trim().replace(/m$/, ''));
  const end = note(to.trim().replace(/m$/, ''));
  if (!source.trim()) throw new Error('계산할 코드를 입력하세요.');
  function convert(value) {
    const original = note(value);
    const letter = mod(original.letter + end.letter - start.letter, 7);
    const accidental = mod(original.pitch + end.pitch - start.pitch - naturals[letter] + 6, 12) - 6;
    const spelled = letters[letter] + (accidental < 0 ? '♭' : '♯').repeat(Math.abs(accidental));
    // 이중 변화표와 E♯·B♯·C♭·F♭는 같은 소리의 단순한 표기로 바꾼다.
    if (Math.abs(accidental) < 2 && !['E♯', 'B♯', 'C♭', 'F♭'].includes(spelled)) return spelled;
    const pitch = mod(naturals[letter] + accidental, 12);
    const natural = naturals.indexOf(pitch);
    if (natural >= 0) return letters[natural];
    return letters[naturals.indexOf(mod(pitch - 1, 12))] + '♯';
  }
  const suffix = /^(?:maj|min|dim|aug|m|M|Δ|ø|°|\+|-)?(?:6\/9|13|11|9|7|6|5|2|4)?(?:sus[24]?)?(?:(?:add|omit|no|[#♯b♭])(?:13|11|9|7|6|5|4|3|2))*(?:\((?:maj7|(?:add|omit|no)?[#♯b♭]?(?:13|11|9|7|6|5|4|3|2))(?:,(?:maj7|(?:add|omit|no)?[#♯b♭]?(?:13|11|9|7|6|5|4|3|2)))*\))?$/u;
  let count = 0;
  const result = source.split(/(\s+|[|→]+|,(?![^()]*\)))/u).map(token => {
    if (!token || /^[\s,|→]+$/u.test(token)) return token;
    const chord = /^([A-G][#♯b♭]?)(.*?)(?:\/([A-G][#♯b♭]?))?$/u.exec(token);
    if (!chord || !suffix.test(chord[2])) throw new Error('해석할 수 없는 코드: ' + token + '. 근음은 C D E F G A B와 #, b로 적으세요.');
    count++;
    return convert(chord[1]) + chord[2].replace(/#/g, '♯').replace(/b/g, '♭') + (chord[3] ? '/' + convert(chord[3]) : '');
  }).join('');
  if (!count) throw new Error('계산할 코드를 입력하세요.');
  return result;
}

export function isMinorKey(key) {
  const value = key.trim();
  note(value.replace(/m$/, ''));
  return value.endsWith('m');
}

export function keyModeMismatch(from, to) {
  return isMinorKey(from) !== isMinorKey(to);
}
