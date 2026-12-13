import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { Store, libraryObjects } from '../domain/store.mjs';
import { checkDocument, reconfirmSaveMessage } from '../domain/store-document.mjs';
import { versionKey } from '../domain/library-metadata.mjs';

const png = Uint8Array.from(createCanvas(110,220).toBuffer('image/png'));
const other = Uint8Array.from(createCanvas(120,220).toBuffer('image/png'));
const thirdPng = Uint8Array.from(createCanvas(130,220).toBuffer('image/png'));

// 임시 ID만 가진 새 수록곡 하나를 가진 악보집을 만든다. 곡 등록 전 상태다.
function entryOf(id, title, assetId, extra = {}) {
  return {id, songId:'song-'+id, arrangementId:'arr-'+id, versionId:'ver-'+id, title, originalKey:'C', key:'D', tags:[], label:'', assetId, ...extra};
}
function pageOf(id, entryId, assetId) {
  return {id:'page-'+id, form:'', key:'', items:[
    {id:'score-'+id, kind:'score', entryId, assetId, sourcePage:0, x:4, y:9, w:110, h:220, angle:0, nativeWidth:110, nativeHeight:220},
    {id:'ink-'+id, kind:'highlight', parentId:'score-'+id, points:[[2,3],[8,9]]}
  ]};
}
function setup(t, count = 3) {
  const dir = mkdtempSync(join(tmpdir(), 'scorefolio-choices-'));
  const file = join(dir, '라이브러리.db');
  const store = new Store(file);
  t.after(() => { store.close(); rmSync(dir, {recursive:true, force:true}); });
  const bytes = [png, other, thirdPng];
  const assets = bytes.map((data, index) => store.putAsset(data, 'image/png', 'ver-e'+(index+1)).id);
  const entries = Array.from({length:count}, (_, index) => entryOf('e'+(index+1), '곡 '+(index+1), assets[index]));
  const doc = {id:'book', title:'주일 예배', date:'2026-12-13', entries,
    pages:entries.map((entry, index) => pageOf(entry.id, entry.id, assets[index]))};
  return {dir, file, store, doc, assets};
}
// 라이브러리에 이미 있는 곡을 따로 등록하고 그 곡 ID를 돌려준다.
function existingSong(store, title) {
  const assetId = store.putAsset(Uint8Array.from(createCanvas(150,220).toBuffer('image/png')), 'image/png', 'earlier-'+title).id;
  const book = {id:'earlier-'+title, title:'이전', date:'2026-12-06',
    entries:[entryOf('x'+title, title, assetId)], pages:[pageOf('x'+title, 'x'+title, assetId)]};
  return store.saveService(book).entries[0].songId;
}
const rows = (file, sql) => {
  const db = new DatabaseSync(file, {readOnly:true});
  try { return db.prepare(sql).all(); } finally { db.close(); }
};
const sha = text => createHash('sha256').update(text).digest('hex');
const versionOne = file => {
  const db = new DatabaseSync(file);
  try {
    db.exec('DROP TABLE format_presets; PRAGMA user_version=4');
  } finally { db.close(); }
};

test('형식 5 객체 목록은 서식 보관 테이블 하나만 형식 4에 더한다', () => {
  const four = libraryObjects(4).required, five = libraryObjects(5).required;
  assert.deepEqual(five.filter(name => !four.includes(name)), ['table:format_presets']);
});

test('새 라이브러리는 서식 보관 테이블을 슬롯 1 한 줄로 제한한다', t => {
  const {file} = setup(t, 0);
  const db = new DatabaseSync(file);
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
    db.prepare('INSERT INTO format_presets VALUES(1,?,?)').run('{}', sha('{}'));
    assert.throws(() => db.prepare('INSERT INTO format_presets VALUES(2,?,?)').run('{}', sha('{}')));
    assert.throws(() => db.prepare('INSERT INTO format_presets VALUES(1,?,?)').run('{}', sha('{}')));
  } finally { db.close(); }
});

test('형식 4 라이브러리는 이관 전 사본을 남기고 서식 테이블만 추가하며 저장 문서를 그대로 둔다', t => {
  const {store, doc, dir} = setup(t, 1);
  const saved = store.saveService(doc);
  const folder = join(dir, 'v4'), legacy = join(folder, '라이브러리.sqlite');
  mkdirSync(folder);
  store.backup(legacy);
  versionOne(legacy);
  const before = rows(legacy, 'SELECT document,digest FROM services');
  new Store(legacy).close();
  const copies = readdirSync(folder).filter(name => /^라이브러리\.pre-v5-.+\.sqlite$/.test(name));
  assert.equal(copies.length, 1);
  assert.equal(rows(join(folder, copies[0]), 'PRAGMA user_version')[0].user_version, 4);
  assert.deepEqual(rows(join(folder, copies[0]), "SELECT name FROM sqlite_schema WHERE name='format_presets'"), []);
  assert.equal(rows(legacy, 'PRAGMA user_version')[0].user_version, 5);
  assert.deepEqual(rows(legacy, 'SELECT slot FROM format_presets'), []);
  assert.deepEqual(rows(legacy, 'SELECT document,digest FROM services'), before);
  const reopened = new Store(legacy);
  try { assert.deepEqual(reopened.service(doc.id), saved); } finally { reopened.close(); }
});

test('형식 4 백업은 검증을 거쳐 복원하고 열면 형식 5가 된다', t => {
  const {store, doc, dir} = setup(t, 1);
  store.saveService(doc);
  const backup = join(dir, 'v4.sqlite'), target = join(dir, 'restored.sqlite');
  store.backup(backup);
  versionOne(backup);
  Store.restoreTo(backup, target);
  assert.equal(rows(target, 'PRAGMA user_version')[0].user_version, 4);
  const restored = new Store(target);
  try { assert.equal(restored.list().songs.length, 1); } finally { restored.close(); }
  assert.equal(rows(target, 'PRAGMA user_version')[0].user_version, 5);
});

test('이관이 실패하면 형식 4와 데이터를 그대로 두고 사본은 남긴다', t => {
  const {store, doc, dir} = setup(t, 1);
  store.saveService(doc);
  const folder = join(dir, 'broken'), legacy = join(folder, '라이브러리.sqlite');
  mkdirSync(folder);
  store.backup(legacy);
  versionOne(legacy);
  const db = new DatabaseSync(legacy);
  // 같은 이름의 객체가 이미 있으면 서식 테이블 생성이 중간에 실패한다.
  try { db.exec('CREATE TABLE format_presets(value TEXT)'); } finally { db.close(); }
  const before = rows(legacy, 'SELECT document,digest FROM services');
  assert.throws(() => new Store(legacy));
  assert.equal(rows(legacy, 'PRAGMA user_version')[0].user_version, 4);
  assert.deepEqual(rows(legacy, 'SELECT document,digest FROM services'), before);
  assert.equal(readdirSync(folder).filter(name => /\.pre-v5-.+\.sqlite$/.test(name)).length, 1);
});

test('백업 검증은 형식 5의 서식 테이블 누락과 형식 4의 여분 테이블을 거절한다', t => {
  const {store, dir} = setup(t, 0);
  const missing = join(dir, 'missing.sqlite'), extra = join(dir, 'extra.sqlite');
  store.backup(missing);
  store.backup(extra);
  const dropped = new DatabaseSync(missing);
  try { dropped.exec('DROP TABLE format_presets'); } finally { dropped.close(); }
  assert.throws(() => Store.restoreTo(missing, join(dir, 'a.sqlite')), /구조가 예상과 다릅니다/);
  const downgraded = new DatabaseSync(extra);
  try { downgraded.exec('PRAGMA user_version=4'); } finally { downgraded.close(); }
  assert.throws(() => Store.restoreTo(extra, join(dir, 'b.sqlite')), /구조가 예상과 다릅니다/);
});

test('전용 수록곡은 수록곡 ID와 원본만 가지며 연결 ID가 섞이면 거부한다', () => {
  const entry = {id:'e', title:'안내', assetId:'asset', bookOnly:true, originalKey:'G'};
  const doc = extra => ({id:'d', entries:[{...entry, ...extra}], pages:[]});
  checkDocument(doc({}));
  for (const patch of [{songId:'s'}, {arrangementId:'a'}, {versionId:'v'}, {bookOnly:false}, {bookOnly:'true'}, {assetId:''}]) {
    assert.throws(() => checkDocument(doc(patch)), JSON.stringify(patch));
  }
  assert.throws(() => checkDocument(doc({}), {libraryVersion:true}));
  assert.throws(() => checkDocument(doc({}), {allowBookOnly:false}));
  assert.throws(() => checkDocument({id:'d', entries:[{id:'e', title:'안내', assetId:'asset'}], pages:[]}));
});

test('저장 선택 없이 부르던 기존 호출은 이전처럼 곡명으로 자동 등록한다', t => {
  const {store, doc} = setup(t, 2);
  const saved = store.saveService(doc);
  const {songs} = store.list();
  assert.deepEqual(songs.map(song => song.title), ['곡 1', '곡 2']);
  assert.deepEqual(saved.entries.map(entry => entry.songId), songs.map(song => song.id).map(id => id));
  assert.equal(saved.entries.some(entry => entry.bookOnly), false);
});

test('세 가지 저장 방식을 한 번에 섞어 확정하고 다시 열어도 같다', t => {
  const {store, doc, file} = setup(t, 3);
  // 기존 곡 「은혜」를 라이브러리에 준비한다.
  const known = store.putAsset(Uint8Array.from(createCanvas(140,220).toBuffer('image/png')), 'image/png', 'known').id;
  const preset = {id:'earlier', title:'이전', date:'2026-12-06',
    entries:[entryOf('k', '은혜', known)], pages:[pageOf('k', 'k', known)]};
  const earlier = store.saveService(preset);
  const grace = earlier.entries[0].songId;

  doc.entries[1].title = '은혜';
  const saved = store.saveService(doc, {
    e1:{mode:'new'},
    e2:{mode:'version', songId:grace, label:'G키 밴드'},
    e3:{mode:'bookOnly'}
  });
  const {songs} = store.list();
  assert.deepEqual(songs.map(song => song.title), ['은혜', '곡 1']);
  const [first, second, only] = saved.entries;
  const newSong = songs.find(song => song.title === '곡 1');
  assert.equal(first.songId, newSong.id);
  assert.equal(newSong.arrangements.length, 1);
  assert.equal(second.songId, grace);
  assert.equal(second.label, 'G키 밴드');
  const graceSong = songs.find(song => song.id === grace);
  assert.equal(graceSong.arrangements.length, 2);
  assert.equal(only.bookOnly, true);
  for (const key of ['songId', 'arrangementId', 'versionId']) assert.equal(Object.hasOwn(only, key), false);
  assert.equal(only.assetId, doc.entries[2].assetId);
  assert.equal(only.originalKey, 'C');
  assert.deepEqual(store.service('book'), saved);
  assert.deepEqual(store.asset(only.assetId).bytes, thirdPng);
  // 전용 곡은 라이브러리의 곡·원본·버전에 나타나지 않는다.
  assert.equal(songs.flatMap(song => song.sources).some(source => source.assetId === only.assetId), false);
  // 같은 입력을 다시 보내도(응답 유실 후 재시도) 새 곡도 새 버전도 늘지 않는다.
  const again = store.saveService(doc, {
    e1:{mode:'new'},
    e2:{mode:'version', songId:grace, label:'G키 밴드'},
    e3:{mode:'bookOnly'}
  });
  assert.deepEqual(again, saved);
  assert.equal(store.list().songs.length, 2);
  assert.equal(store.list().songs.flatMap(song => song.arrangements).length, 3);
  // 다시 열어 저장해도 연결과 전용 표시가 유지된다.
  const reopened = new Store(file);
  try { assert.deepEqual(reopened.saveService(reopened.service('book'), {}), saved); } finally { reopened.close(); }
});

test('선택하지 않은 미결정 곡이 있으면 아무것도 저장하지 않고 재확인을 요청한다', t => {
  const {store, doc} = setup(t, 2);
  assert.throws(() => store.saveService(doc, {e1:{mode:'new'}}), new RegExp(reconfirmSaveMessage));
  assert.deepEqual(store.list(), {songs:[], services:[], retiredVersionIds:[]});
  assert.throws(() => store.saveService(doc, {}), new RegExp(reconfirmSaveMessage));
  assert.equal(store.service('book'), null);
});

test('모르는 수록곡이나 잘못된 선택 형식은 거부한다', t => {
  const {store, doc} = setup(t, 1);
  assert.throws(() => store.saveService(doc, {missing:{mode:'bookOnly'}}), new RegExp(reconfirmSaveMessage));
  for (const bad of [{e1:{mode:'auto'}}, {e1:{mode:'version'}}, {e1:'new'}, {e1:{mode:'new', title:3}}, null, []]) {
    assert.throws(() => store.saveService(doc, bad), JSON.stringify(bad));
  }
  assert.deepEqual(store.list(), {songs:[], services:[], retiredVersionIds:[]});
});

test('새 곡 이름이 기존 활성 곡과 겹치면 조용히 합치지 않고 재확인을 요청한다', t => {
  const {store, doc} = setup(t, 2);
  existingSong(store, '곡 1');
  assert.throws(() => store.saveService(doc, {e1:{mode:'new'}, e2:{mode:'bookOnly'}}), new RegExp(reconfirmSaveMessage));
  assert.equal(store.list().songs.length, 1);
  assert.equal(store.service('book'), null);
  // 이름을 바꾸면 새 곡으로 등록된다.
  const saved = store.saveService(doc, {e1:{mode:'new', title:'곡 1 (연주)'}, e2:{mode:'bookOnly'}});
  assert.equal(saved.entries[0].title, '곡 1 (연주)');
  assert.deepEqual(store.list().songs.map(song => song.title), ['곡 1', '곡 1 (연주)']);
});

test('같은 배치의 같은 이름 새 곡은 한 곡 아래 별도 버전으로 등록한다', t => {
  const {store, doc} = setup(t, 2);
  doc.entries[1].title = ' 곡 1 ';
  const saved = store.saveService(doc, {e1:{mode:'new'}, e2:{mode:'new', label:'어쿠스틱'}});
  const {songs} = store.list();
  assert.equal(songs.length, 1);
  assert.equal(songs[0].arrangements.length, 2);
  assert.equal(saved.entries[0].songId, saved.entries[1].songId);
  assert.notEqual(saved.entries[0].arrangementId, saved.entries[1].arrangementId);
});

test('없거나 휴지통에 있는 곡에 새 버전으로 저장하려 하면 재확인을 요청한다', t => {
  const {store, doc} = setup(t, 2);
  const target = existingSong(store, '기존 곡');
  assert.throws(() => store.saveService(doc, {e1:{mode:'version', songId:'없음'}, e2:{mode:'bookOnly'}}), new RegExp(reconfirmSaveMessage));
  store.updateSong(target, {deleted:true});
  assert.throws(() => store.saveService(doc, {e1:{mode:'version', songId:target}, e2:{mode:'bookOnly'}}), new RegExp(reconfirmSaveMessage));
  assert.equal(store.service('book'), null);
});

test('도중에 하나가 실패하면 앞선 곡 등록도 남기지 않는다', t => {
  const {store, doc} = setup(t, 3);
  const choices = {e1:{mode:'new'}, e2:{mode:'new'}, e3:{mode:'version', songId:'없음'}};
  assert.throws(() => store.saveService(doc, choices), new RegExp(reconfirmSaveMessage));
  assert.deepEqual(store.list(), {songs:[], services:[], retiredVersionIds:[]});
  assert.equal(store.loadDraft(), null);
});

test('이미 연결된 곡은 선택이 없어도 그대로 두고 새로 만든 곡만 묻는다', t => {
  const {store, doc} = setup(t, 2);
  const first = store.saveService({...doc, id:'old', entries:[doc.entries[0]], pages:[doc.pages[0]]}).entries[0];
  const next = structuredClone(doc);
  Object.assign(next.entries[0], {songId:first.songId, arrangementId:first.arrangementId, versionId:first.versionId});
  const saved = store.saveService(next, {e2:{mode:'bookOnly'}});
  assert.equal(saved.entries[0].versionId, first.versionId);
  assert.equal(saved.entries[1].bookOnly, true);
  assert.equal(store.list().songs[0].arrangements[0].versions.length, 1);
});

test('휴지통이나 영구 삭제로 끊긴 연결은 선택 없이 다시 등록하지 않고 전용으로 바꿀 수 있다', t => {
  const {store, doc} = setup(t, 1);
  const linked = store.saveService(doc, {e1:{mode:'new'}});
  store.updateSong(linked.entries[0].songId, {deleted:true});
  assert.throws(() => store.saveService(linked, {}), new RegExp(reconfirmSaveMessage));
  store.emptyTrash();
  assert.throws(() => store.saveService(linked, {}), new RegExp(reconfirmSaveMessage));
  assert.deepEqual(store.list().songs, []);
  const detached = store.saveService(linked, {e1:{mode:'bookOnly'}});
  assert.equal(detached.entries[0].bookOnly, true);
  assert.equal(Object.hasOwn(detached.entries[0], 'versionId'), false);
  assert.deepEqual(store.list().songs, []);
  // 연결 ID 없이 저장된 전용 곡은 이후 선택 없이도 저장된다.
  assert.deepEqual(store.saveService(detached, {}), detached);
  assert.deepEqual(store.saveService(detached), detached);
  assert.equal(store.service('book').entries[0].bookOnly, true);
});

test('keep 선택은 끊긴 연결을 다시 등록하지 않고 그대로 저장하며 연결된 적 없는 곡은 거절한다', t => {
  const {store, doc, dir} = setup(t, 1);
  const linked = store.saveService(doc, {e1:{mode:'new'}});
  store.updateSong(linked.entries[0].songId, {deleted:true});
  assert.deepEqual(store.saveService(linked, {e1:{mode:'keep'}}), linked);
  assert.equal(store.list().songs.length, 1);
  store.emptyTrash();
  assert.deepEqual(store.saveService(linked, {e1:{mode:'keep'}}), linked);
  assert.deepEqual(store.list().songs, []);
  // 연결 ID는 퇴역 기록으로 남으므로 백업 검증도 통과한다.
  store.backup(join(dir, 'keep.sqlite'));
  const fresh = setup(t, 1);
  assert.throws(() => fresh.store.saveService(fresh.doc, {e1:{mode:'keep'}}), new RegExp(reconfirmSaveMessage));
  assert.equal(fresh.store.service('book'), null);
});

test('전용 곡 문서는 초안 저장과 복구, 백업과 복원을 거친다', t => {
  const {store, doc, dir} = setup(t, 1);
  const saved = store.saveService(doc, {e1:{mode:'bookOnly'}});
  store.saveDraft({...saved, id:'draft'});
  assert.deepEqual(store.loadDraft().entries[0].bookOnly, true);
  const backup = join(dir, 'book-only.sqlite'), target = join(dir, 'restored.sqlite');
  store.backup(backup);
  Store.restoreTo(backup, target);
  const restored = new Store(target);
  try { assert.deepEqual(restored.service('book'), saved); } finally { restored.close(); }
});

test('형식 4 백업에 전용 곡이 있으면 복원을 거절한다', t => {
  const {store, doc, dir} = setup(t, 1);
  store.saveService(doc, {e1:{mode:'bookOnly'}});
  const backup = join(dir, 'invalid.sqlite');
  store.backup(backup);
  versionOne(backup);
  assert.throws(() => Store.restoreTo(backup, join(dir, 'out.sqlite')));
});

test('라이브러리 버전에 전용 표시가 섞인 백업은 복원을 거절한다', t => {
  const {store, doc, dir} = setup(t, 1);
  const saved = store.saveService(doc, {e1:{mode:'new'}});
  const backup = join(dir, 'version.sqlite');
  store.backup(backup);
  const db = new DatabaseSync(backup);
  try {
    const row = db.prepare('SELECT id,document FROM versions').get();
    const changed = JSON.parse(row.document);
    changed.entry.bookOnly = true;
    const document = JSON.stringify(changed);
    db.prepare('UPDATE versions SET document=?,digest=? WHERE id=?').run(document, sha(document), row.id);
  } finally { db.close(); }
  assert.equal(saved.entries[0].bookOnly, undefined);
  assert.throws(() => Store.restoreTo(backup, join(dir, 'out.sqlite')));
});

test('전용으로 바꾸면 해당 수록곡의 가져오기 보류를 정리하고 원본은 악보집이 참조한다', t => {
  const {store, doc, file, assets} = setup(t, 1);
  const tokens = () => rows(file, 'SELECT token FROM pending_imports').map(row => row.token);
  assert.ok(tokens().includes('ver-e1'));
  store.saveService(doc, {e1:{mode:'bookOnly'}});
  assert.equal(tokens().includes('ver-e1'), false);
  store.recoverImports();
  assert.ok(store.asset(assets[0]).bytes.length);
});

test('전용 곡이 마지막 참조를 잃으면 원본을 회수한다', t => {
  const {store, doc, assets} = setup(t, 1);
  store.saveService(doc, {e1:{mode:'bookOnly'}});
  store.deleteService('book');
  assert.throws(() => store.asset(assets[0]), /원본을 찾을 수 없습니다/);
});

test('전용 곡을 곡 메뉴에서 등록하면 전용 표시가 사라지고 연결 ID를 받으며 재시도해도 한 번만 등록한다', t => {
  const {store, doc} = setup(t, 1);
  const saved = store.saveService(doc, {e1:{mode:'bookOnly'}});
  assert.throws(() => store.saveLibrary(saved, 'e1', 'update'), /연결된 최신 버전만/);
  const registered = store.saveLibrary(saved, 'e1', 'new');
  const entry = registered.entries[0];
  assert.equal(Object.hasOwn(entry, 'bookOnly'), false);
  for (const key of ['songId', 'arrangementId', 'versionId']) assert.ok(entry[key]);
  assert.equal(store.list().songs.length, 1);
  const retry = store.saveLibrary(saved, 'e1', 'new');
  assert.deepEqual(retry.entries[0], entry);
  assert.equal(store.list().songs[0].arrangements.length, 1);
  assert.equal(store.list().songs[0].arrangements[0].versions.length, 1);
});

test('목록은 영구 삭제로 퇴역한 버전 ID를 알려 주어 끊긴 연결을 구별하게 한다', t => {
  const {store, doc} = setup(t, 2);
  const linked = store.saveService(doc, {e1:{mode:'new'}, e2:{mode:'new'}});
  assert.deepEqual(store.list().retiredVersionIds, []);
  store.updateSong(linked.entries[0].songId, {deleted:true});
  assert.deepEqual(store.list().retiredVersionIds, []);
  store.purgeTrash({kind:'song', songId:linked.entries[0].songId});
  assert.deepEqual(store.list().retiredVersionIds, [linked.entries[0].versionId]);
});

test('곡 메뉴 등록은 고른 곡 ID에 새 버전으로 붙이고 곡이 사라졌으면 재확인을 요청한다', t => {
  const {store, doc} = setup(t, 2);
  const target = existingSong(store, '대상'), gone = existingSong(store, '삭제됨');
  const book = store.saveService(doc, {e1:{mode:'bookOnly'}, e2:{mode:'bookOnly'}});
  store.updateSong(gone, {deleted:true});
  const before = store.list();
  for (const songId of [gone, '없는 곡']) {
    assert.throws(() => store.saveLibrary(book, 'e2', 'new', {songId}), new RegExp(reconfirmSaveMessage));
  }
  assert.deepEqual(store.list(), before);
  // 곡명이 달라도 고른 곡에 붙고 이름은 그 곡을 따른다. 재시도해도 한 번만 등록한다.
  const registered = store.saveLibrary(book, 'e1', 'new', {songId:target});
  assert.equal(registered.entries[0].songId, target);
  assert.equal(registered.entries[0].title, '대상');
  assert.equal(Object.hasOwn(registered.entries[0], 'bookOnly'), false);
  assert.deepEqual(store.saveLibrary(book, 'e1', 'new', {songId:target}).entries[0], registered.entries[0]);
  const song = store.list().songs.find(item => item.id === target);
  assert.equal(song.arrangements.length, 2);
});

test('연결된 곡도 다른 곡에 새 버전으로 추가할 수 있다', t => {
  const {store, doc} = setup(t, 1);
  const target = existingSong(store, '대상');
  const linked = store.saveService(doc, {e1:{mode:'new'}});
  const moved = store.saveLibrary(linked, 'e1', 'new', {songId:target});
  assert.equal(moved.entries[0].songId, target);
  assert.equal(store.list().songs.find(item => item.id === linked.entries[0].songId).arrangements.length, 1);
  assert.equal(store.list().songs.find(item => item.id === target).arrangements.length, 2);
});

test('새 곡으로 등록해도 태그와 원곡 키를 잃지 않는다', t => {
  const {store, doc} = setup(t, 2);
  doc.entries[0] = {...doc.entries[0], tags:['찬양', '빠른 곡'], originalKey:'E', key:''};
  doc.entries[1] = {...doc.entries[1], tags:['안내'], originalKey:'A', key:''};
  const saved = store.saveService(doc, {e1:{mode:'new', title:'등록곡'}, e2:{mode:'bookOnly'}});
  const [song] = store.list().songs;
  assert.deepEqual(song.tags, ['찬양', '빠른 곡']);
  assert.equal(song.sources[0].originalKey, 'E');
  const head = song.arrangements[0].versions[0];
  assert.equal(versionKey(head.entry, song.sources[0].originalKey), 'E');
  assert.equal(versionKey(saved.entries[0], song.sources[0].originalKey), 'E');
  // 곡 메뉴로 나중에 등록해도 같다.
  const later = store.saveLibrary(saved, 'e2', 'new');
  const second = store.list().songs.find(item => item.id === later.entries[1].songId);
  assert.deepEqual(second.tags, ['안내']);
  assert.equal(versionKey(second.arrangements[0].versions[0].entry, second.sources[0].originalKey), 'A');
});

test('악보집을 다시 저장하기 전에 등록된 전용 곡은 이후 저장에서 중복 등록하지 않는다', t => {
  const {store, doc} = setup(t, 1);
  const saved = store.saveService(doc, {e1:{mode:'bookOnly'}});
  const registered = store.saveLibrary(saved, 'e1', 'new');
  // 오래된 사본(전용)으로 다시 저장하며 등록을 고르면 방금 등록한 연결을 돌려준다.
  const again = store.saveService(saved, {e1:{mode:'new'}});
  assert.equal(again.entries[0].versionId, registered.entries[0].versionId);
  assert.equal(store.list().songs.length, 1);
  assert.equal(store.list().songs[0].arrangements.length, 1);
});

test('가져오기와 이력 버전은 전용 곡을 건너뛴다', t => {
  const {store, doc} = setup(t, 2);
  const book = store.saveService(doc, {e1:{mode:'bookOnly'}, e2:{mode:'new'}});
  const imported = store.importLibrary(book);
  assert.equal(imported.entries[0].bookOnly, true);
  assert.equal(store.list().songs.length, 1);
  assert.equal(store.list().songs[0].arrangements[0].versions.length, 1);
});
