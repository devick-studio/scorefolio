export function normalizeTitle(title) {
  // 눈에 보이지 않는 제로폭 문자와 전각·호환 문자 차이로 같은 곡이 둘로 나뉘지 않게 한다.
  return title.replace(/[\u200B-\u200D\uFEFF]/g,'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
}

export function versionKey(entry, originalKey) {
  if (entry.keyExplicit || entry.key) return entry.key ?? '';
  return originalKey ?? entry.originalKey ?? '';
}

export function checkVersionFields(entry) {
  for (const field of ['key','label','memo','referenceUrl','title','originalKey','endKey','modulations','transition']) {
    if (entry[field] != null && typeof entry[field] !== 'string') throw new Error('버전 정보를 확인해 주세요.');
  }
  if (entry.keyExplicit != null && typeof entry.keyExplicit !== 'boolean') throw new Error('버전 키를 확인해 주세요.');
  if (entry.bpm != null && !(Number.isSafeInteger(entry.bpm) && entry.bpm > 0)) {
    throw new Error('BPM에 양의 정수를 입력해 주세요.');
  }
  if (entry.referenceUrl && (!URL.canParse(entry.referenceUrl) || !['http:','https:'].includes(new URL(entry.referenceUrl).protocol))) {
    throw new Error('레퍼런스 URL은 HTTP 또는 HTTPS 주소여야 합니다.');
  }
}
