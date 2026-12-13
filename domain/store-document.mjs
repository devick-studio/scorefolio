import { checkFormat, checkPageFormat, versionPage } from './format.mjs';
import { checkVersionFields } from './library-metadata.mjs';
import { A4, TEXT_ALIGNS, TEXT_VALIGNS, bookPageLayout, sourceCrop, validPartText } from './geometry.mjs';

const idPresent = id => typeof id === 'string' && id.length > 0;
const positive = number => Number.isFinite(number) && number > 0;

function withinSource(offset, length, limit) {
  // 자르기 도구가 두 좌표의 차로 폭을 계산할 때 생기는 가장자리 반올림을 허용한다.
  return Number.isFinite(offset) && offset >= 0 && offset < limit && positive(length) &&
    offset + length - limit <= Number.EPSILON * limit;
}

function validScore(item) {
  const crop = sourceCrop(item);
  return Number.isSafeInteger(item.sourcePage) && item.sourcePage >= 0 &&
    [item.x, item.y].every(Number.isFinite) && (item.angle === undefined || Number.isFinite(item.angle)) &&
    [item.w, item.h, item.nativeWidth, item.nativeHeight].every(positive) &&
    withinSource(crop.x, crop.w, item.nativeWidth) && withinSource(crop.y, crop.h, item.nativeHeight);
}

// 굵게·기울임 범위는 형태만 검사한다. 이전 앱이 글자만 고쳐 범위가 글자 길이를 넘거나 겹칠 수 있는데,
// 이를 거절하면 라이브러리 전체를 열 수 없다. 그리기·측정·편집은 normalizeFormats와 같은 규칙으로 범위를 잘라 쓴다.
function validFormats(formats) {
  if (formats === undefined) return true;
  if (!Array.isArray(formats)) return false;
  return formats.every(format => format && Number.isInteger(format.from) && Number.isInteger(format.to) &&
    ['bold', 'italic'].every(key => format[key] === undefined || format[key] === true));
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function validMark(item) {
  if (item.anchor !== undefined &&
      !(item.parentId && item.anchor && Number.isFinite(item.anchor.x) && Number.isFinite(item.anchor.y))) return false;
  if (item.size != null && !positive(item.size)) return false;
  if (item.opacity != null && !(Number.isFinite(item.opacity) && item.opacity >= 0 && item.opacity <= 1)) return false;
  if (item.color != null && !(typeof item.color === 'string' && HEX_COLOR.test(item.color))) return false;
  if ([item.x, item.y, item.w, item.h].some(value => value !== undefined && !Number.isFinite(value))) return false;
  // scoreSpace는 악보의 비균등 배율을 그대로 따르므로 원본 영역을 덮는 가림·형광펜에만 허용한다.
  if (item.scoreSpace !== undefined && !(item.scoreSpace === true && (item.kind === 'mask' || item.kind === 'highlight'))) return false;
  const positioned = Number.isFinite(item.x) && Number.isFinite(item.y);
  if (item.kind === 'part') return positioned && item.points == null && validPartText(item.text) &&
    ['outline','filled','plain'].includes(item.stampStyle) && ['letters','sections'].includes(item.notation);
  if (item.kind === 'text') return positioned && (item.text == null || typeof item.text === 'string') &&
    (item.align === undefined || TEXT_ALIGNS.includes(item.align)) && validFormats(item.formats) &&
    (item.width == null || positive(item.width)) && (item.height == null || positive(item.height)) &&
    (item.valign == null || TEXT_VALIGNS.includes(item.valign)) &&
    [item.boxStroke, item.boxFill].every(color => color == null || (typeof color === 'string' && HEX_COLOR.test(color)));
  if (item.kind === 'mask') return positioned && positive(item.w) && positive(item.h);
  if (!['line', 'pen', 'highlight'].includes(item.kind)) return false;
  if (item.points == null) return positioned;
  if (!Array.isArray(item.points)) return false;
  if (item.points.length === 0) return positioned;
  for (const point of item.points) {
    if (!Array.isArray(point) || point.length !== 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return false;
  }
  return true;
}

function validHeaderLayout(layout) {
  return layout === undefined || (layout !== null && [layout.x, layout.y, layout.w].every(Number.isFinite) && layout.w > 0);
}

function requireValue(condition) {
  if (!condition) throw new Error('문서에 존재하지 않거나 중복된 항목이 있습니다.');
}

// 저장 선택이 현재 라이브러리 상태와 맞지 않을 때 저장소가 던지는 오류의 머리말. 호출부가 재확인 창을 다시 띄우는 기준이다.
export const reconfirmSaveMessage = '저장 방식을 다시 확인해 주세요.';
// keep은 악보집 삭제를 되돌릴 때처럼 라이브러리를 건드리지 않고 저장본의 연결을 그대로 두는 선택이다.
export const saveChoiceModes = ['new', 'version', 'bookOnly', 'keep'];

// 수록곡을 악보집에만 저장할 때는 bookOnly만 두고 곡·편곡·버전 연결 ID를 두지 않는다. 둘이 섞인 문서는 어느 쪽이 맞는지 알 수 없다.
function checkEntryLinks(entry, allowBookOnly, libraryVersion) {
  if (entry.bookOnly !== undefined) {
    requireValue(allowBookOnly && !libraryVersion && entry.bookOnly === true &&
      [entry.id, entry.assetId].every(idPresent) &&
      [entry.songId, entry.arrangementId, entry.versionId].every(id => id == null));
    return;
  }
  requireValue([entry.id, entry.songId, entry.arrangementId, entry.versionId, entry.assetId].every(idPresent));
}

export function checkDocument(doc, {libraryVersion=false,legacy=false,allowBookOnly=true}={}) {
  requireValue(doc && idPresent(doc.id) && Array.isArray(doc.entries) && Array.isArray(doc.pages));
  if (doc.marginMm !== undefined) bookPageLayout(doc.marginMm);
  // 날짜 입력을 비우면 빈 문자열이 저장된다.
  if (['title','date','time','type','status'].some(field => doc[field] != null && typeof doc[field] !== 'string') ||
      (doc.date && !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(doc.date))) {
    throw new Error('악보집 정보를 확인해 주세요.');
  }
  if (doc.folderId != null && !idPresent(doc.folderId)) throw new Error('악보집 폴더를 확인해 주세요.');
  if (doc.labels !== undefined && !validTags(doc.labels)) throw new Error('악보집 라벨은 문자열 목록이어야 합니다.');
  if (doc.format !== undefined) {
    requireValue(allowBookOnly && !libraryVersion);
    checkFormat(doc.format);
  }
  const headerError = () => new Error('송폼·키 위치를 확인해 주세요.');
  if (doc.header !== undefined && !(doc.header && validHeaderLayout(doc.header.layout))) throw headerError();
  const entries = new Map();
  for (const entry of doc.entries) {
    requireValue(entry && typeof entry === 'object');
    checkEntryLinks(entry, allowBookOnly, libraryVersion);
    requireValue(!entries.has(entry.id) && (entry.tags == null || validTags(entry.tags)));
    checkVersionFields(entry);
    entries.set(entry.id, entry);
  }
  const pageIds = new Set();
  for (const page of doc.pages) {
    requireValue(idPresent(page.id) && !pageIds.has(page.id) && Array.isArray(page.items));
    pageIds.add(page.id);
    if (doc.format && page.kind !== 'cover') checkPageFormat(page);
    else requireValue(['format','formatValues','formatLegacy','formatFit','formatSource'].every(key => page[key] === undefined));
    if (!validHeaderLayout(page.headerLayout) || (page.headerCustom !== undefined && typeof page.headerCustom !== 'boolean')) {
      throw headerError();
    }
    const itemIds = new Set();
    const scores = new Set();
    for (const item of page.items) {
      requireValue(idPresent(item.id) && !itemIds.has(item.id));
      itemIds.add(item.id);
      if (item.kind === 'score') {
        requireValue(idPresent(item.assetId));
        if(item.entryId===undefined)requireValue(!libraryVersion && !legacy);
        else requireValue(entries.has(item.entryId));
        if(legacy)requireValue(entries.get(item.entryId).assetId===item.assetId);
        if (!validScore(item)) throw new Error('악보의 페이지 번호, 배치 또는 자르기 영역을 확인해 주세요.');
        scores.add(item.id);
      } else if (!validMark(item)) {
        throw new Error('마킹의 종류, 좌표 또는 스타일을 확인해 주세요.');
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

// 문서가 참조하는 모든 원본 id. extra를 주면 곡 기준 원본이 아닌, 페이지에 따로 놓은 원본을 모은다.
// 악보집 삭제 되돌리기도 이 목록으로 원본을 보류하므로 렌더러와 저장소가 함께 쓴다.
export function documentAssets(doc,extra) {
  const sources=new Map(doc.entries.map(entry=>[entry.id,entry.assetId]));
  const ids=new Set(sources.values());
  for(const page of doc.pages){
    for(const item of page.items){
      if(item.kind!=='score')continue;
      ids.add(item.assetId);
      if(extra && item.assetId!==sources.get(item.entryId))extra.add(item.assetId);
    }
  }
  return ids;
}

// 여백 악보집은 논리 페이지가 A4보다 길다. 곡 버전(여백 없는 A4)으로 꺼낼 때 A4 아래로 넘친 만큼 위쪽 여유 안에서 올린다.
// 경계는 악보로만 잰다. 악보에 연결된 마킹은 악보 좌표라 함께 따라오고, 페이지에 놓인 객체는 같은 만큼 옮긴다.
function liftScores(page) {
  const bounds = page.items.filter(item => item.kind === 'score').map(scoreBounds);
  if (!bounds.length) return page;
  const dy = Math.min(Math.max(...bounds.map(b => b.bottom)) - A4.height, Math.min(...bounds.map(b => b.top)));
  if (!(dy > 0)) return page;
  const items = page.items.map(item => {
    if (item.parentId) return item;
    if (item.points) return { ...item, points: item.points.map(([x, y, ...rest]) => [x, y - dy, ...rest]) };
    if (item.anchor) return { ...item, anchor: { ...item.anchor, y: item.anchor.y - dy } };
    return { ...item, y: item.y - dy };
  });
  return { ...page, items };
}
function scoreBounds(item) {
  const theta=(item.angle||0)*Math.PI/180, c=Math.abs(Math.cos(theta)), s=Math.abs(Math.sin(theta));
  const cx=item.x+item.w/2,cy=item.y+item.h/2,rx=(c*item.w+s*item.h)/2,ry=(s*item.w+c*item.h)/2;
  return {left:cx-rx,right:cx+rx,top:cy-ry,bottom:cy+ry};
}

export function extractPages(doc, entryId) {
  const pages = [];
  for (const page of doc.pages) {
    if (page.kind === 'cover') continue;
    const scores = page.items.filter(item => item.kind === 'score');
    const selected = new Set(scores.filter(item => item.entryId === entryId).map(item => item.id));
    if (!selected.size) {
      if(scores.length||page.shared)continue;
      if(page.entryId ? page.entryId!==entryId : doc.entries.length!==1)continue;
    }
    if (scores.length === selected.size && !page.shared) {
      // 예외 표시는 악보집 맥락이라 버전에 저장하지 않는다.
      pages.push(liftScores(page.format || Object.hasOwn(page, 'headerCustom') ? versionPage(page) : page));
    } else {
      // 메들리의 공통 지시와 페이지에 직접 놓은 객체는 예배에 속한다.
      const items=structuredClone(page.items.filter(item=>selected.has(item.id)||selected.has(item.parentId)));
      const group=items.filter(item=>item.kind==='score');
      const bounds=group.map(scoreBounds);
      const dx=(A4.width-Math.min(...bounds.map(b=>b.left))-Math.max(...bounds.map(b=>b.right)))/2;
      const dy=(A4.height-Math.min(...bounds.map(b=>b.top))-Math.max(...bounds.map(b=>b.bottom)))/2;
      for(const item of group){item.x+=dx;item.y+=dy;}
      pages.push({id:page.id, form:'', key:'', items});
    }
  }
  return pages;
}
