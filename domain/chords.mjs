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
    return letters[letter] + (accidental < 0 ? '♭' : '♯').repeat(Math.abs(accidental));
  }
  return source.split(/(\s+|[,|→]+)/u).map(token => {
    if (!token || /^[\s,|→]+$/u.test(token)) return token;
    const chord = /^([A-G][#♯b♭]?)((?:(?:maj|min|dim|aug|sus|add|omit|no|m|M|Δ|ø|°|[0-9+#♯b♭()\-]))*)(?:\/([A-G][#♯b♭]?))?$/u.exec(token);
    if (!chord) throw new Error('코드 표기를 확인하세요: ' + token);
    return convert(chord[1]) + chord[2] + (chord[3] ? '/' + convert(chord[3]) : '');
  }).join('');
}
