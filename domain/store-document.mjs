const idPresent = id => typeof id === 'string' && id.length > 0;

function requireValue(condition) {
  if (!condition) throw new Error('문서에 존재하지 않거나 중복된 항목이 있습니다.');
}

export function checkDocument(doc) {
  requireValue(doc && idPresent(doc.id) && Array.isArray(doc.entries) && Array.isArray(doc.pages));
  const entries = new Map();
  for (const entry of doc.entries) {
    requireValue([entry.id, entry.songId, entry.arrangementId, entry.versionId, entry.assetId].every(idPresent));
    requireValue(!entries.has(entry.id) && (entry.tags == null || validTags(entry.tags)));
    entries.set(entry.id, entry);
  }
  const pageIds = new Set();
  for (const page of doc.pages) {
    requireValue(idPresent(page.id) && !pageIds.has(page.id) && Array.isArray(page.items));
    pageIds.add(page.id);
    const itemIds = new Set();
    const scores = new Set();
    for (const item of page.items) {
      requireValue(idPresent(item.id) && !itemIds.has(item.id));
      itemIds.add(item.id);
      if (item.kind === 'score') {
        requireValue(entries.has(item.entryId) && entries.get(item.entryId).assetId === item.assetId);
        scores.add(item.id);
      }
    }
    for (const item of page.items) {
      if (item.parentId != null) requireValue(scores.has(item.parentId));
    }
  }
}

export function validTags(tags) {
  return Array.isArray(tags) && tags.every(tag => typeof tag === 'string');
}

export function extractPages(doc, entryId) {
  const pages = [];
  for (const page of doc.pages) {
    const scores = page.items.filter(item => item.kind === 'score');
    const selected = new Set(scores.filter(item => item.entryId === entryId).map(item => item.id));
    if (selected.size === 0 && (scores.length > 0 || doc.entries.length !== 1)) continue;
    if (scores.length === selected.size) {
      pages.push(page);
    } else {
      // 메들리의 공통 지시와 페이지에 직접 놓은 객체는 예배에 속한다.
      pages.push({...page, form:'', key:'', items:page.items.filter(item => selected.has(item.id) || selected.has(item.parentId))});
    }
  }
  return pages;
}
