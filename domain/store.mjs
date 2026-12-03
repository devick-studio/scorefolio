import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, fsyncSync, openSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, parse } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assetMime } from './asset-mime.mjs';
import { normalizeTitle, checkVersionFields, versionKey } from './library-metadata.mjs';
import { checkDocument, extractPages, validTags } from './store-document.mjs';

const APP_ID = 1397116748;
const SCHEMA_VERSION = 4;
const retiredSchema = `CREATE TABLE retired_versions (
  id TEXT PRIMARY KEY, song_id TEXT NOT NULL, asset_id TEXT NOT NULL, arrangement_id TEXT NOT NULL
) STRICT;`;
const folderSchema = 'CREATE TABLE book_folders (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT;';
const retiredScoreSchema = 'CREATE TABLE retired_score_assets (asset_id TEXT PRIMARY KEY REFERENCES assets ON DELETE CASCADE) STRICT;';
const importSchema = `CREATE TABLE IF NOT EXISTS pending_imports (
  token TEXT PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets
) STRICT;
CREATE INDEX IF NOT EXISTS pending_imports_by_asset ON pending_imports(asset_id);
CREATE INDEX IF NOT EXISTS retired_versions_by_asset ON retired_versions(asset_id);`;
const schema = `
  ${retiredSchema}
  ${folderSchema}
  CREATE TABLE assets (id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL) STRICT;
  ${retiredScoreSchema}
  CREATE TABLE songs (id TEXT PRIMARY KEY, title TEXT NOT NULL, tags TEXT NOT NULL, favorite INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE TABLE sources (song_id TEXT NOT NULL REFERENCES songs, asset_id TEXT NOT NULL REFERENCES assets, original_key TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(song_id,asset_id)) STRICT;
  CREATE TABLE arrangements (id TEXT PRIMARY KEY, song_id TEXT NOT NULL, asset_id TEXT NOT NULL, label TEXT NOT NULL, preferred INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(song_id,asset_id) REFERENCES sources(song_id,asset_id)) STRICT;
  CREATE UNIQUE INDEX preferred_per_song ON arrangements(song_id) WHERE preferred=1;
  CREATE TABLE versions (sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, arrangement_id TEXT NOT NULL REFERENCES arrangements, document TEXT NOT NULL, digest TEXT NOT NULL) STRICT;
  CREATE INDEX versions_by_arrangement ON versions(arrangement_id);
  CREATE TABLE services (id TEXT PRIMARY KEY, document TEXT NOT NULL, digest TEXT NOT NULL) STRICT;
  CREATE TABLE draft (slot INTEGER PRIMARY KEY CHECK(slot=1), document TEXT NOT NULL, digest TEXT NOT NULL) STRICT;
`;
const baseObjects = ['table:assets','index:sqlite_autoindex_assets_1','table:songs','index:sqlite_autoindex_songs_1',
  'table:sources','index:sqlite_autoindex_sources_1','table:arrangements','index:sqlite_autoindex_arrangements_1',
  'index:preferred_per_song','table:versions','index:sqlite_autoindex_versions_1','index:versions_by_arrangement',
  'table:services','index:sqlite_autoindex_services_1','table:draft'];
const addedObjects = {
  2:['table:retired_versions','index:sqlite_autoindex_retired_versions_1'],
  3:['table:book_folders','index:sqlite_autoindex_book_folders_1','index:sqlite_autoindex_book_folders_2'],
  4:['table:retired_score_assets','index:sqlite_autoindex_retired_score_assets_1']
};
// importSchema는 열 때마다 IF NOT EXISTS로 붙이므로 그 이전에 만든 백업에는 없을 수 있다.
const importObjects = ['table:pending_imports','index:sqlite_autoindex_pending_imports_1','index:pending_imports_by_asset','index:retired_versions_by_asset'];
const referencedAssets = `SELECT asset_id AS id FROM sources UNION SELECT asset_id FROM pending_imports
  UNION SELECT e.value->>'$.assetId' FROM (SELECT document FROM services UNION ALL SELECT document FROM draft) d,
    json_each(d.document,'$.entries') e
  UNION SELECT i.value->>'$.assetId' FROM
    (SELECT document FROM versions UNION ALL SELECT document FROM services UNION ALL SELECT document FROM draft) d,
    json_each(d.document,'$.pages') p, json_each(p.value,'$.items') i WHERE i.value->>'$.kind'='score'`;
const versionOwner = `SELECT a.song_id, a.asset_id, a.id AS arrangement_id,
    NOT (a.deleted OR s.deleted OR src.deleted) AS active
  FROM versions v JOIN arrangements a ON a.id=v.arrangement_id JOIN songs s ON s.id=a.song_id
  JOIN sources src ON src.song_id=a.song_id AND src.asset_id=a.asset_id WHERE v.id=?`;
const retiredOwner = 'SELECT song_id,asset_id,arrangement_id FROM retired_versions WHERE id=?';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const flag = value => value == null ? null : Number(Boolean(value));

function availableTitle(title, reserved) {
  let candidate=title.trim();
  for (let number=2; reserved.has(normalizeTitle(candidate)); number++) {
    candidate=title.trim()+' ('+number+')';
  }
  return candidate;
}

/** 형식별로 sqlite_schema에 있어야 하는 객체(type:name)와 있어도 되는 객체를 돌려준다. */
export function libraryObjects(version) {
  const required = [...baseObjects];
  for (let next = 2; next <= version; next++) required.push(...addedObjects[next]);
  return {required, optional:importObjects};
}

function checkSchema(db, version) {
  const {required, optional} = libraryObjects(version);
  const actual = new Set(db.prepare('SELECT type,name FROM sqlite_schema').all().map(row => row.type + ':' + row.name));
  // 복원한 백업의 트리거·뷰는 이후 저장 동작을 바꿀 수 있으므로 목록에 없는 객체를 모두 거절한다.
  if (required.some(name => !actual.has(name)) || [...actual].some(name => !required.includes(name) && !optional.includes(name))) {
    throw new Error('라이브러리 구조가 예상과 다릅니다.');
  }
}

function sameVersion(stored, entry, pages) {
  // 저장할 때마다 새로 정하는 versionId와 버전에 보관하지 않는 transition은 비교하지 않는다.
  const content = ({versionId, transition, ...rest}, versionPages) => JSON.parse(JSON.stringify([rest, versionPages]));
  return isDeepStrictEqual(content(stored.entry, stored.pages), content(entry, pages));
}

function checkAssetMime(bytes, mime) {
  const detected = assetMime(bytes);
  if (!detected || mime !== detected) throw new Error('악보 원본의 형식이 일치하지 않거나 지원하지 않습니다.');
}

function checkHeader(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (db.prepare('PRAGMA application_id').get().application_id !== APP_ID ||
      ![1, 2, 3, SCHEMA_VERSION].includes(version)) {
    throw new Error('지원하는 ScoreFolio 라이브러리 형식이 아닙니다.');
  }
  return version;
}

function checkOwner(entry, owner) {
  if (!owner || owner.song_id !== entry.songId || owner.asset_id !== entry.assetId ||
      owner.arrangement_id !== entry.arrangementId) {
    throw new Error('편곡 버전과 곡 또는 원본의 연결이 일치하지 않습니다.');
  }
}

function verifiedDocument(row) {
  if (sha(row.document) !== row.digest) throw new Error('편집 문서의 해시가 일치하지 않습니다.');
  return JSON.parse(row.document);
}

function checkFolderReference(db, doc, includeFolders=true) {
  if (doc.folderId != null && (!includeFolders || !db.prepare('SELECT 1 FROM book_folders WHERE id=?').get(doc.folderId))) {
    throw new Error('악보집 폴더를 찾을 수 없습니다.');
  }
}

function documentAssets(doc,extra) {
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

function checkAssets(db,doc) {
  const exists=db.prepare('SELECT 1 FROM assets WHERE id=?');
  for(const id of documentAssets(doc))if(!exists.get(id))throw new Error('악보 원본을 찾을 수 없습니다.');
}

function checkReferences(db, doc, {draft=false, libraryVersion=false, legacy=false, includeRetired=true, includeFolders=true}={}) {
  checkDocument(doc,{libraryVersion,legacy});
  checkFolderReference(db, doc, includeFolders);
  checkAssets(db,doc);
  for (const entry of doc.entries) {
    const owner = db.prepare(versionOwner).get(entry.versionId) ||
      (includeRetired && db.prepare(retiredOwner).get(entry.versionId));
    if (owner || !draft) checkOwner(entry, owner);
  }
}

function validateFile(path) {
  const db = new DatabaseSync(path, { readOnly:true });
  try {
    const version = checkHeader(db);
    checkSchema(db, version);
    const includeRetired = version >= 2, includeFolders = version >= 3, legacy=version<4;
    if (includeRetired) db.prepare(retiredOwner);
    if (version>=4) db.prepare('SELECT asset_id FROM retired_score_assets');
    const integrity = db.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('라이브러리의 구조 또는 참조가 손상되었습니다.');
    }
    if (includeFolders) {
      for (const {id,name} of db.prepare('SELECT id,name FROM book_folders').iterate()) {
        if (typeof id !== 'string' || !id || typeof name !== 'string' || !name || name !== name.trim()) {
          throw new Error('악보집 폴더 이름 또는 식별자가 손상되었습니다.');
        }
      }
    }
    for (const row of db.prepare('SELECT id,mime,bytes FROM assets').iterate()) {
      if (sha(row.bytes) !== row.id) throw new Error('악보 원본의 해시가 일치하지 않습니다.');
      checkAssetMime(row.bytes,row.mime);
    }
    for (const row of db.prepare('SELECT id,title,tags,favorite,deleted FROM songs').iterate()) {
      if (!validTags(JSON.parse(row.tags))) throw new Error('곡의 태그를 읽을 수 없습니다.');
    }
    // 빈 라이브러리도 복원 후 사용할 필드와 관계를 모두 가져야 한다.
    db.prepare('SELECT song_id,asset_id,original_key,deleted FROM sources');
    const empty = db.prepare(`SELECT a.id FROM arrangements a
      WHERE NOT EXISTS(SELECT 1 FROM versions v WHERE v.arrangement_id=a.id)`).get();
    if (empty) throw new Error('편곡에 보관된 버전이 없습니다.');
    db.prepare('SELECT label,preferred,deleted FROM arrangements');
    for (const row of db.prepare('SELECT sequence,id,arrangement_id,document,digest FROM versions').iterate()) {
      const {entry, pages} = verifiedDocument(row);
      if (entry.versionId !== row.id || entry.arrangementId !== row.arrangement_id) {
        throw new Error('보관된 편곡 버전을 확인할 수 없습니다.');
      }
      checkReferences(db, {id:row.id, entries:[entry], pages}, {libraryVersion:true, legacy, includeRetired:false});
    }
    for (const row of db.prepare('SELECT id,document,digest FROM services').iterate()) {
      const doc = verifiedDocument(row);
      if (row.id !== doc.id) throw new Error('악보집 식별자가 일치하지 않습니다.');
      checkReferences(db, doc, {legacy, includeRetired, includeFolders});
    }
    const draft = db.prepare('SELECT document,digest FROM draft WHERE slot=1').get();
    if (draft) checkReferences(db, verifiedDocument(draft), {draft:true, legacy, includeRetired, includeFolders});
  } finally { db.close(); }
}

function tempPath(destination) {
  return join(dirname(destination), '.' + basename(destination) + '-' + randomUUID() + '.tmp');
}

function sameFile(left, right) {
  if (!existsSync(left) || !existsSync(right)) return false;
  const a = statSync(left, {bigint:true});
  const b = statSync(right, {bigint:true});
  return a.dev === b.dev && a.ino === b.ino;
}

function migrationCopy(dbPath) {
  const stamp = new Date().toISOString().replace(/[-:.]/g, '');
  return join(dirname(dbPath), parse(dbPath).name + '.pre-v' + SCHEMA_VERSION + '-' + stamp + '.sqlite');
}

function readVersion(row) {
  return {id:row.id, ...JSON.parse(row.document)};
}

export class Store {
  #db;
  #path;
  #deferredAssets = null;

  constructor(dbPath) {
    this.#path = dbPath;
    const db = new DatabaseSync(dbPath);
    this.#db = db;
    try {
      const empty = db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get() == null &&
        db.prepare('PRAGMA application_id').get().application_id === 0 &&
        db.prepare('PRAGMA user_version').get().user_version === 0;
      if (empty) this.#write(() => {
        db.exec(schema);
        db.exec('PRAGMA application_id=' + APP_ID + '; PRAGMA user_version=' + SCHEMA_VERSION);
      });
      // 이관이 실패하거나 이전 앱으로 돌아갈 때 쓸 수 있게 바꾸기 전 형식의 사본을 같은 폴더에 남긴다.
      if (checkHeader(db) < SCHEMA_VERSION) db.prepare('VACUUM INTO ?').run(migrationCopy(dbPath));
      if (checkHeader(db) < SCHEMA_VERSION) this.#write(() => {
        const version = checkHeader(db);
        if (version === 1) db.exec(retiredSchema);
        if (version < 3) db.exec(folderSchema);
        if (version < 4) db.exec(retiredScoreSchema + ' PRAGMA user_version=' + SCHEMA_VERSION);
      });
      db.exec(importSchema);
      this.#write(() => this.#distinguishSongTitles());
      db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    } catch (error) {
      db.close();
      throw error;
    }
  }

  #write(action) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #activeSongs() {
    return this.#db.prepare('SELECT id,title FROM songs WHERE deleted=0 ORDER BY rowid').all();
  }

  #distinguishSongTitles() {
    const songs=this.#activeSongs();
    const reserved=new Set(songs.map(song=>normalizeTitle(song.title)));
    const seen=new Set();
    for (const {id,title} of songs) {
      const key=normalizeTitle(title);
      if (seen.has(key)) {
        const name=availableTitle(title,reserved);
        this.#db.prepare('UPDATE songs SET title=? WHERE id=?').run(name,id);
        reserved.add(normalizeTitle(name));
      }
      seen.add(key);
    }
  }

  close() { this.#db.close(); }

  putAsset(bytes, mime, versionId) {
    const data = ArrayBuffer.isView(bytes) ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.from(bytes);
    checkAssetMime(data,mime);
    const id = sha(data);
    return this.#write(() => {
      const result = this.#db.prepare('INSERT INTO assets VALUES(?,?,?) ON CONFLICT(id) DO NOTHING').run(id,mime,data);
      this.#db.prepare('INSERT INTO pending_imports VALUES(?,?) ON CONFLICT(token) DO NOTHING').run(versionId ?? 'asset:'+id,id);
      // 가져오기를 취소하거나 사용하던 문서에서 빠지면 다른 참조가 없는 새 원본을 회수한다.
      if (result.changes) this.#db.prepare('INSERT OR IGNORE INTO retired_score_assets VALUES(?)').run(id);
      return {id,duplicate:result.changes===0};
    });
  }

  asset(id) {
    const row = this.#db.prepare('SELECT bytes,mime FROM assets WHERE id=?').get(id);
    if (!row) throw new Error('악보 원본을 찾을 수 없습니다.');
    return {bytes:row.bytes, mime:row.mime};
  }

  list() {
    const songs = this.#db.prepare('SELECT * FROM songs ORDER BY rowid').all().map(row => ({
      id:row.id, title:row.title, tags:JSON.parse(row.tags), favorite:Boolean(row.favorite),
      deleted:Boolean(row.deleted), sources:[], arrangements:[]
    }));
    const bySong = new Map(songs.map(song => [song.id,song]));
    for (const row of this.#db.prepare('SELECT * FROM sources ORDER BY rowid').iterate()) {
      bySong.get(row.song_id).sources.push({assetId:row.asset_id, originalKey:row.original_key, deleted:Boolean(row.deleted)});
    }
    const byArrangement = new Map();
    for (const row of this.#db.prepare('SELECT * FROM arrangements ORDER BY preferred DESC,rowid').iterate()) {
      const arrangement = {id:row.id, assetId:row.asset_id, label:row.label, preferred:Boolean(row.preferred),
        deleted:Boolean(row.deleted), headVersionId:null, versions:[]};
      bySong.get(row.song_id).arrangements.push(arrangement);
      byArrangement.set(row.id, arrangement);
    }
    // 이력 버전은 페이지 본문 없이 요약만 보낸다. 본문은 version(id)로 따로 읽는다.
    for (const row of this.#db.prepare(`SELECT sequence,id,arrangement_id,head,
        CASE WHEN head THEN document END AS document,
        CASE WHEN NOT head THEN document->'$.entry' END AS entry,
        CASE WHEN NOT head THEN json_array_length(document,'$.pages') END AS pageCount
      FROM (SELECT *,row_number() OVER (PARTITION BY arrangement_id ORDER BY sequence DESC)=1 AS head FROM versions)
      ORDER BY sequence DESC`).iterate()) {
      const arrangement = byArrangement.get(row.arrangement_id);
      arrangement.headVersionId ??= row.id;
      arrangement.versions.push(row.head ? readVersion(row) :
        {id:row.id, sequence:row.sequence, entry:JSON.parse(row.entry), pageCount:row.pageCount, summary:true});
    }
    const services = this.#db.prepare("SELECT document FROM services ORDER BY json_extract(document,'$.date') DESC,rowid DESC").all().map(row => {
      const {pages, status, ...summary} = JSON.parse(row.document);
      return summary;
    });
    return {songs, services};
  }

  version(id) {
    const row = this.#db.prepare('SELECT id,document FROM versions WHERE id=?').get(id);
    return row ? readVersion(row) : null;
  }

  listFolders() {
    return this.#db.prepare('SELECT id,name FROM book_folders ORDER BY rowid').all().map(({id,name})=>({id,name}));
  }

  #checkFolderName(name, id=null) {
    const key = normalizeTitle(name);
    if (this.listFolders().some(folder => folder.id !== id && normalizeTitle(folder.name) === key)) {
      throw new Error('같은 이름의 폴더가 있습니다.');
    }
  }

  createFolder(name) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) throw new Error('폴더 이름을 입력해 주세요.');
    const id = randomUUID();
    return this.#write(() => {
      this.#checkFolderName(trimmed);
      this.#db.prepare('INSERT INTO book_folders VALUES(?,?)').run(id,trimmed);
      return {id,name:trimmed};
    });
  }

  renameFolder(id, name) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) throw new Error('폴더 이름을 입력해 주세요.');
    return this.#write(() => {
      if (!this.#db.prepare('SELECT 1 FROM book_folders WHERE id=?').get(id)) throw new Error('폴더를 찾을 수 없습니다.');
      this.#checkFolderName(trimmed,id);
      this.#db.prepare('UPDATE book_folders SET name=? WHERE id=?').run(trimmed,id);
      return {id,name:trimmed};
    });
  }

  deleteFolder(id) {
    const unfiled = row => {
      const document = JSON.stringify({...verifiedDocument(row),folderId:null});
      return [document,sha(document)];
    };
    this.#write(() => {
      const services = this.#db.prepare("SELECT id,document,digest FROM services WHERE document->>'$.folderId'=?").all(id);
      const updateService = this.#db.prepare('UPDATE services SET document=?,digest=? WHERE id=?');
      for (const row of services) updateService.run(...unfiled(row),row.id);
      const draft = this.#db.prepare("SELECT document,digest FROM draft WHERE document->>'$.folderId'=?").get(id);
      if (draft) this.#db.prepare('UPDATE draft SET document=?,digest=? WHERE slot=1').run(...unfiled(draft));
      this.#db.prepare('DELETE FROM book_folders WHERE id=?').run(id);
    });
  }

  firstPage(id) {
    const row=this.#db.prepare("SELECT json_extract(document,'$.pages[0]') AS page FROM services WHERE id=?").get(id);
    return row?.page ? JSON.parse(row.page) : null;
  }

  service(id) {
    const row = this.#db.prepare('SELECT document FROM services WHERE id=?').get(id);
    return row ? JSON.parse(row.document) : null;
  }

  loadDraft() {
    const row = this.#db.prepare('SELECT document FROM draft WHERE slot=1').get();
    return row ? JSON.parse(row.document) : null;
  }

  #collectRetiredAsset(id) {
    if (this.#deferredAssets) {
      this.#deferredAssets.add(id);
      return;
    }
    this.#db.prepare(`DELETE FROM assets WHERE id=?
      AND (EXISTS(SELECT 1 FROM retired_versions WHERE asset_id=assets.id)
        OR EXISTS(SELECT 1 FROM retired_score_assets WHERE asset_id=assets.id))
      AND NOT EXISTS(SELECT 1 FROM sources WHERE asset_id=assets.id)
      AND NOT EXISTS(SELECT 1 FROM pending_imports WHERE asset_id=assets.id)
      AND NOT EXISTS(SELECT 1 FROM services,json_each(services.document,'$.entries') e WHERE e.value->>'$.assetId'=assets.id)
      AND NOT EXISTS(SELECT 1 FROM draft,json_each(draft.document,'$.entries') e WHERE e.value->>'$.assetId'=assets.id)
      AND NOT EXISTS(SELECT 1 FROM
        (SELECT document FROM versions UNION ALL SELECT document FROM services UNION ALL SELECT document FROM draft) d,
        json_each(d.document,'$.pages') p, json_each(p.value,'$.items') i
        WHERE i.value->>'$.kind'='score' AND i.value->>'$.assetId'=assets.id)`).run(id);
  }

  #referencedAssets() {
    // #collectRetiredAsset과 같은 참조 조건을 트랜잭션에서 한 번만 계산한다.
    return new Set(this.#db.prepare(referencedAssets).all().map(row => row.id));
  }

  #collectAssets(ids, includeUnmarked=false) {
    const referenced = this.#referencedAssets();
    const marked = this.#db.prepare(`SELECT EXISTS(SELECT 1 FROM retired_versions WHERE asset_id=?)
      OR EXISTS(SELECT 1 FROM retired_score_assets WHERE asset_id=?) AS marked`);
    const remove = this.#db.prepare('DELETE FROM assets WHERE id=?');
    for (const id of ids) {
      if (!referenced.has(id) && (includeUnmarked || marked.get(id,id).marked)) remove.run(id);
    }
  }

  #consumeImport(entry) {
    this.#db.prepare('DELETE FROM pending_imports WHERE token=? AND asset_id=?').run(entry.versionId,entry.assetId);
    // 버전을 지정하지 않던 호출은 신규 편곡의 첫 저장에서 가져오기를 확정한다.
    this.#db.prepare(`DELETE FROM pending_imports WHERE token=?
      AND NOT EXISTS(SELECT 1 FROM versions WHERE id=?)
      AND NOT EXISTS(SELECT 1 FROM retired_versions WHERE id=?)`)
      .run('asset:'+entry.assetId,entry.versionId,entry.versionId);
  }

  #replacedAssets(serviceId,doc) {
    const rows=this.#db.prepare(`SELECT document FROM draft WHERE ? IS NULL OR document->>'$.id'=?
      UNION ALL SELECT document FROM services WHERE id=?`)
      .all(serviceId,serviceId,serviceId);
    const previousExtra=new Set(),nextExtra=new Set();
    const removed=new Set(rows.flatMap(row=>[...documentAssets(JSON.parse(row.document),previousExtra)]));
    if(doc)for(const id of documentAssets(doc,nextExtra))removed.delete(id);
    const retire=this.#db.prepare('INSERT OR IGNORE INTO retired_score_assets VALUES(?)');
    for(const id of previousExtra)if(!nextExtra.has(id))retire.run(id);
    const pending=this.#db.prepare('SELECT 1 FROM pending_imports LIMIT 1').get();
    for (const entry of doc?.entries ?? []) {
      if(!pending)continue;
      this.#consumeImport(entry);
    }
    return removed;
  }

  holdAsset(id, token) {
    if (typeof token!=='string' || !token) throw new Error('원본 보관 요청을 확인해 주세요.');
    this.#db.prepare('INSERT INTO pending_imports(token,asset_id) VALUES(?,?)').run(token,id);
  }

  cancelImport(versionId) {
    this.#write(()=>{
      const rows=this.#db.prepare('DELETE FROM pending_imports WHERE token=? RETURNING asset_id').all(versionId);
      for(const row of rows)this.#collectRetiredAsset(row.asset_id);
    });
  }

  recoverImports() {
    // 앱이 단일 인스턴스 잠금을 획득한 뒤에만 이전 실행의 미완료 가져오기를 정리한다.
    // 보류를 모두 해제한 뒤에는 회수 후보 표시가 없는 0.1.0의 고아 원본도 참조가 없으면 회수한다.
    this.#write(()=>{
      this.#db.exec('DELETE FROM pending_imports');
      this.#collectAssets(this.#db.prepare('SELECT id FROM assets').all().map(row=>row.id),true);
    });
  }

  saveDraft(doc) {
    this.#write(()=>this.#storeDraft(doc));
  }

  discardDraft(id) {
    this.#write(()=>{
      const row=this.#db.prepare('SELECT document,digest FROM draft WHERE slot=1').get();
      if(!row)return;
      const draft=verifiedDocument(row);
      if(draft.id!==id)return;
      // 명시적으로 버린 초안의 원본은 다른 저장본과 보류 참조가 사라졌을 때만 회수한다.
      const retire=this.#db.prepare('INSERT OR IGNORE INTO retired_score_assets VALUES(?)');
      for(const assetId of documentAssets(draft))retire.run(assetId);
      this.#storeDraft(null);
    });
  }

  #storeDraft(doc) {
    if(doc!=null)checkReferences(this.#db,doc,{draft:true});
    const removed=this.#replacedAssets(null,doc);
    if(doc==null)this.#db.exec('DELETE FROM draft');
    else {
      const document=JSON.stringify(doc);
      this.#db.prepare('INSERT INTO draft VALUES(1,?,?) ON CONFLICT(slot) DO UPDATE SET document=excluded.document,digest=excluded.digest')
        .run(document,sha(document));
    }
    for(const id of removed)this.#collectRetiredAsset(id);
  }

  #insertVersion(entry, pages) {
    const libraryEntry = {...entry};
    delete libraryEntry.transition;
    const document = JSON.stringify({entry:libraryEntry,pages});
    this.#db.prepare('INSERT INTO versions(id,arrangement_id,document,digest) VALUES(?,?,?,?)')
      .run(entry.versionId, entry.arrangementId, document, sha(document));
  }

  #insertArrangement(entry) {
    this.#db.prepare('INSERT INTO arrangements(id,song_id,asset_id,label) VALUES(?,?,?,?)')
      .run(entry.arrangementId, entry.songId, entry.assetId, entry.label ?? '');
  }

  #owner(id) {
    return this.#db.prepare(versionOwner).get(id) || this.#db.prepare(retiredOwner).get(id);
  }

  #head(id) {
    return this.#db.prepare('SELECT * FROM versions WHERE arrangement_id=? ORDER BY sequence DESC LIMIT 1').get(id);
  }

  #publish(doc, entry, mode, targetSong) {
    const owner=this.#owner(entry.versionId);
    if (owner) checkOwner(entry,owner);
    if (mode==='auto' && owner?.active) return;
    if (!entry.title?.trim()) throw new Error('곡명을 입력해 주세요.');
    let song=targetSong;
    if (!song) {
      const key=normalizeTitle(entry.title);
      song=this.#activeSongs().find(song=>normalizeTitle(song.title)===key);
    }
    const pages=extractPages(doc,entry.id);
    if (mode==='update') {
      const head=this.#head(entry.arrangementId);
      if (!owner?.active || song?.id!==entry.songId || head?.id!==entry.versionId) {
        throw new Error('현재 연결된 최신 버전만 업데이트할 수 있습니다. 새 버전으로 저장해 주세요.');
      }
      if (sameVersion(readVersion(head),{...entry,keyExplicit:true},pages)) return;
      entry.versionId=randomUUID();
      entry.keyExplicit=true;
      this.#db.prepare('UPDATE arrangements SET label=? WHERE id=?').run(entry.label??'',entry.arrangementId);
      this.#insertVersion(entry,pages);
      return;
    }
    if (!song) {
      const occupied=owner || this.#db.prepare('SELECT 1 FROM songs WHERE id=? UNION ALL SELECT 1 FROM retired_versions WHERE song_id=? LIMIT 1')
        .get(entry.songId,entry.songId);
      song={id:occupied ? randomUUID() : entry.songId, title:entry.title.trim()};
      this.#db.prepare("INSERT INTO songs(id,title,tags) VALUES(?,?,'[]')").run(song.id,song.title);
    }
    if (mode==='new' || owner || entry.songId!==song.id) {
      // 응답 전에 중단되어 같은 사본을 다시 보내도 이미 등록된 연결을 돌려준다.
      let versionId=sha(JSON.stringify([doc.id,entry.id,entry.versionId,song.id,entry.assetId,mode,
        ...(mode==='new' ? [entry,pages] : [])]));
      let previous=this.#owner(versionId);
      while (previous && !previous.active) {
        versionId=sha(versionId);
        previous=this.#owner(versionId);
      }
      entry.versionId=versionId;
      entry.arrangementId=previous?.arrangement_id ?? randomUUID();
      entry.songId=song.id;
      if (mode==='new') entry.keyExplicit=true;
      if (previous) {
        checkOwner(entry,previous);
        return;
      }
    }
    const source=this.#db.prepare('SELECT deleted FROM sources WHERE song_id=? AND asset_id=?').get(song.id,entry.assetId);
    if (source?.deleted) {
      // 원본 바이트의 연결은 다시 쓰되 이전 버전은 휴지통에서 개별 복원할 수 있게 남긴다.
      this.#db.prepare('UPDATE arrangements SET deleted=1 WHERE song_id=? AND asset_id=?').run(song.id,entry.assetId);
      this.#db.prepare('UPDATE sources SET deleted=0 WHERE song_id=? AND asset_id=?').run(song.id,entry.assetId);
    } else if (!source) {
      this.#db.prepare('INSERT INTO sources(song_id,asset_id,original_key) VALUES(?,?,?)').run(song.id,entry.assetId,entry.originalKey??'');
    }
    this.#insertArrangement(entry);
    this.#insertVersion(entry,pages);
  }

  saveService(doc) {
    checkDocument(doc);
    const saved=structuredClone(doc);
    return this.#write(() => {
      checkFolderReference(this.#db,doc);
      checkAssets(this.#db,doc);
      const removed=this.#replacedAssets(doc.id,doc);
      for (const entry of saved.entries) this.#publish(saved,entry,'auto');
      const document = JSON.stringify(saved);
      this.#db.prepare('INSERT INTO services VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document,digest=excluded.digest')
        .run(doc.id, document, sha(document));
      this.#db.prepare("DELETE FROM draft WHERE json_extract(document,'$.id')=?").run(doc.id);
      for(const id of removed)this.#collectRetiredAsset(id);
      return saved;
    });
  }

  moveServiceToFolder(id, folderId) {
    if(folderId!==null&&typeof folderId!=='string')throw new Error('옮길 폴더를 선택해 주세요.');
    return this.#write(() => {
      const row=this.#db.prepare('SELECT document,digest FROM services WHERE id=?').get(id);
      if(!row)throw new Error('악보집을 찾을 수 없습니다.');
      const service=verifiedDocument(row);
      if((service.folderId??null)===folderId)return;
      service.folderId=folderId;
      checkFolderReference(this.#db,service);
      const document=JSON.stringify(service);
      this.#db.prepare('UPDATE services SET document=?,digest=? WHERE id=?').run(document,sha(document),id);
    });
  }

  deleteService(id) {
    this.#write(() => {
      const removed=this.#replacedAssets(id,null);
      this.#db.prepare('DELETE FROM services WHERE id=?').run(id);
      this.#db.prepare("DELETE FROM draft WHERE json_extract(document,'$.id')=?").run(id);
      for(const assetId of removed)this.#collectRetiredAsset(assetId);
    });
  }

  saveLibrary(doc, entryId, mode, {saveDraft=false}={}) {
    if (!['new','update'].includes(mode)) throw new Error('버전 저장 방식을 확인해 주세요.');
    checkDocument(doc);
    const changed=structuredClone(doc);
    const entry=changed.entries.find(item=>item.id===entryId);
    if (!entry) throw new Error('선택한 곡을 찾을 수 없습니다.');
    return this.#write(() => {
      checkAssets(this.#db,changed);
      this.#consumeImport(entry);
      this.#publish(changed,entry,mode);
      if(saveDraft)this.#storeDraft(changed);
      return changed;
    });
  }

  importLibrary(doc, songId) {
    checkDocument(doc);
    const changed=structuredClone(doc);
    return this.#write(() => {
      const song=songId==null ? undefined : this.#db.prepare('SELECT id,title FROM songs WHERE id=? AND deleted=0').get(songId);
      if (songId!=null && !song) throw new Error('선택한 곡을 찾을 수 없습니다.');
      checkAssets(this.#db,changed);
      for (const entry of changed.entries) {
        if (song) entry.title=song.title;
        this.#consumeImport(entry);
        this.#publish(changed,entry,'auto',song);
      }
      return changed;
    });
  }

  saveArrangement(doc, entryId) { return this.saveLibrary(doc,entryId,'new'); }

  saveVersion(doc, entryId) { return this.saveLibrary(doc,entryId,'update'); }

  #copyVersion(arrangementId, version, separate) {
    if (!version || version.arrangement_id !== arrangementId) throw new Error('편곡 버전을 찾을 수 없습니다.');
    const {entry, pages} = readVersion(version);
    if (separate) {
      entry.arrangementId = randomUUID();
      entry.label = this.#db.prepare('SELECT label FROM arrangements WHERE id=?').get(arrangementId).label;
      this.#insertArrangement(entry);
    } else {
      this.#db.prepare('UPDATE arrangements SET label=? WHERE id=?').run(entry.label??'',arrangementId);
    }
    entry.versionId = randomUUID();
    this.#insertVersion(entry, pages);
    return separate ? entry.arrangementId : entry.versionId;
  }

  duplicateArrangement(arrangementId) {
    return this.#write(() => this.#copyVersion(arrangementId,
      this.#db.prepare('SELECT * FROM versions WHERE arrangement_id=? ORDER BY sequence DESC LIMIT 1').get(arrangementId), true));
  }

  restoreVersion(arrangementId, versionId) {
    return this.#write(() => this.#copyVersion(arrangementId,
      this.#db.prepare('SELECT * FROM versions WHERE id=?').get(versionId), false));
  }

  updateSong(id, patch) {
    if (patch.tags != null && !validTags(patch.tags)) throw new Error('곡 태그는 문자열 목록이어야 합니다.');
    if (patch.title != null && !patch.title.trim()) throw new Error('곡명을 입력해 주세요.');
    this.#write(() => {
      const song=this.#db.prepare('SELECT title,deleted FROM songs WHERE id=?').get(id);
      if (!song) return;
      let title=patch.title?.trim() ?? song.title;
      if (!(patch.deleted ?? song.deleted) && (song.deleted || patch.title!=null)) {
        const reserved=new Set(this.#activeSongs().filter(other=>other.id!==id).map(other=>normalizeTitle(other.title)));
        if (song.deleted && patch.title==null) title=availableTitle(title,reserved);
        else if (reserved.has(normalizeTitle(title))) throw new Error('같은 이름의 곡이 있습니다. 다른 곡명을 입력해 주세요.');
      }
      this.#db.prepare(`UPDATE songs SET title=?, tags=coalesce(?,tags),
        favorite=coalesce(?,favorite), deleted=coalesce(?,deleted) WHERE id=?`)
        .run(title, patch.tags == null ? null : JSON.stringify(patch.tags), flag(patch.favorite), flag(patch.deleted), id);
    });
  }

  updateSource(songId, assetId, patch) {
    this.#db.prepare('UPDATE sources SET original_key=coalesce(?,original_key),deleted=coalesce(?,deleted) WHERE song_id=? AND asset_id=?')
      .run(patch.originalKey ?? null, flag(patch.deleted), songId, assetId);
  }

  updateArrangement(id, patch) {
    this.#write(() => {
      checkVersionFields(patch);
      const fields=['label','key','bpm','referenceUrl','memo'].filter(key=>Object.hasOwn(patch,key));
      if (fields.length) {
        const version=this.#head(id);
        if (!version) throw new Error('버전을 찾을 수 없습니다.');
        if (patch.versionId!=null && patch.versionId!==version.id) throw new Error('버전이 변경되었습니다. 새 버전을 확인해 주세요.');
        const {entry,pages}=readVersion(version);
        const source=this.#db.prepare('SELECT original_key FROM sources WHERE song_id=? AND asset_id=?').get(entry.songId,entry.assetId);
        entry.label=this.#db.prepare('SELECT label FROM arrangements WHERE id=?').get(id).label;
        const changed=fields.some(field=>field==='key' ? versionKey(entry,source.original_key)!==patch.key :
          (entry[field]??(field==='bpm'?null:''))!==patch[field]);
        if (changed) {
          for (const field of fields) entry[field]=patch[field];
          if (fields.includes('key')) entry.keyExplicit=true;
          entry.versionId=randomUUID();
          this.#insertVersion(entry,pages);
        }
      }
      if (patch.preferred) {
        this.#db.prepare('UPDATE arrangements SET preferred=0 WHERE song_id=(SELECT song_id FROM arrangements WHERE id=?)').run(id);
      }
      this.#db.prepare('UPDATE arrangements SET label=coalesce(?,label), preferred=coalesce(?,preferred), deleted=coalesce(?,deleted) WHERE id=?')
        .run(patch.label ?? null, flag(patch.preferred), flag(patch.deleted), id);
    });
  }

  #removeArrangement(id) {
    const db = this.#db;
    const extra=db.prepare(`SELECT DISTINCT i.value->>'$.assetId' AS id FROM versions v,
      json_each(v.document,'$.pages') p,json_each(p.value,'$.items') i WHERE v.arrangement_id=?
      AND i.value->>'$.kind'='score' AND i.value->>'$.assetId'<>v.document->>'$.entry.assetId'`).all(id);
    const retire=db.prepare('INSERT OR IGNORE INTO retired_score_assets VALUES(?)');
    for(const asset of extra)retire.run(asset.id);
    // 과거 콘티의 버전 연결만 유지하고, 편곡에 보관했던 페이지와 마킹은 삭제한다.
    db.prepare(`INSERT INTO retired_versions SELECT v.id,a.song_id,a.asset_id,a.id
      FROM versions v JOIN arrangements a ON a.id=v.arrangement_id WHERE a.id=?`).run(id);
    db.prepare('DELETE FROM versions WHERE arrangement_id=?').run(id);
    db.prepare('DELETE FROM arrangements WHERE id=?').run(id);
    for(const asset of extra)this.#collectRetiredAsset(asset.id);
  }

  #retirePendingEntries(songId, assetId=null) {
    // 새 원본은 콘티 첫 저장 전까지 초안에만 있다. 부모 삭제 후에도 이 초안은 콘티로 저장할 수 있다.
    this.#db.prepare(`INSERT INTO retired_versions(id,song_id,asset_id,arrangement_id)
      SELECT e.value->>'$.versionId',e.value->>'$.songId',e.value->>'$.assetId',e.value->>'$.arrangementId'
      FROM draft,json_each(draft.document,'$.entries') e
      WHERE e.value->>'$.songId'=? AND (? IS NULL OR e.value->>'$.assetId'=?)
        AND NOT EXISTS(SELECT 1 FROM versions WHERE id=e.value->>'$.versionId')
      ON CONFLICT(id) DO NOTHING`).run(songId,assetId,assetId);
  }

  #removeSource(songId, assetId) {
    const db = this.#db;
    this.#retirePendingEntries(songId,assetId);
    const arrangements = db.prepare('SELECT id FROM arrangements WHERE song_id=? AND asset_id=?').all(songId,assetId);
    for (const row of arrangements) this.#removeArrangement(row.id);
    db.prepare('DELETE FROM sources WHERE song_id=? AND asset_id=?').run(songId,assetId);
    this.#collectRetiredAsset(assetId);
  }

  #removeTrashed({kind,songId,assetId,arrangementId}) {
    const db = this.#db;
    const arrangement=kind==='arrangement' && db.prepare('SELECT song_id,asset_id FROM arrangements WHERE id=? AND deleted=1').get(arrangementId);
    if (kind==='song' && db.prepare('SELECT 1 FROM songs WHERE id=? AND deleted=1').get(songId)) {
      this.#retirePendingEntries(songId);
      for (const row of db.prepare('SELECT asset_id FROM sources WHERE song_id=?').all(songId)) {
        this.#removeSource(songId,row.asset_id);
      }
      db.prepare('DELETE FROM songs WHERE id=?').run(songId);
    } else if (kind==='source' && db.prepare('SELECT 1 FROM sources WHERE song_id=? AND asset_id=? AND deleted=1').get(songId,assetId)) {
      this.#removeSource(songId,assetId);
    } else if (arrangement) {
      this.#removeArrangement(arrangementId);
      const {song_id,asset_id}=arrangement;
      if (!db.prepare('SELECT 1 FROM arrangements WHERE song_id=? AND asset_id=? LIMIT 1').get(song_id,asset_id)) {
        this.#removeSource(song_id,asset_id);
      }
    } else {
      throw new Error('휴지통에 있는 항목만 영구 삭제할 수 있습니다.');
    }
  }

  purgeTrash(target) { this.#write(() => this.#removeTrashed(target)); }

  emptyTrash() {
    this.#write(() => {
      // 원본마다 모든 문서를 다시 훑지 않도록 회수 판정을 마지막에 한 번 한다.
      const candidates = this.#deferredAssets = new Set();
      try {
        for (const {id} of this.#db.prepare('SELECT id FROM songs WHERE deleted=1').all()) {
          this.#removeTrashed({kind:'song',songId:id});
        }
        for (const row of this.#db.prepare('SELECT song_id,asset_id FROM sources WHERE deleted=1').all()) {
          this.#removeSource(row.song_id,row.asset_id);
        }
        for (const {id} of this.#db.prepare('SELECT id FROM arrangements WHERE deleted=1').all()) {
          this.#removeTrashed({kind:'arrangement',arrangementId:id});
        }
      } finally { this.#deferredAssets = null; }
      this.#collectAssets(candidates);
    });
  }

  backup(destination) {
    if (sameFile(this.#path, destination) || existsSync(destination + '-wal') || existsSync(destination + '-journal')) {
      throw new Error('사용 중인 라이브러리와 다른 백업 파일을 선택해 주세요.');
    }
    const stage = tempPath(destination);
    try {
      this.#db.prepare('VACUUM INTO ?').run(stage);
      validateFile(stage);
      renameSync(stage,destination);
    } finally { rmSync(stage,{force:true}); }
    return destination;
  }

  static restoreTo(backupPath, newDbPath) {
    if (existsSync(newDbPath) || existsSync(newDbPath + '-wal') || existsSync(newDbPath + '-shm') || existsSync(newDbPath + '-journal')) {
      throw new Error('복원하려면 새 라이브러리 경로를 선택해 주세요.');
    }
    const stage = tempPath(newDbPath);
    let reserved = false;
    try {
      // 후보만 읽고 검증한다. 활성 라이브러리 전환은 모든 검증이 끝난 뒤 호출자가 수행한다.
      if ((existsSync(backupPath + '-wal') && statSync(backupPath + '-wal').size > 0) || existsSync(backupPath + '-journal')) {
        throw new Error('라이브러리에서 내보낸 백업 파일을 선택해 주세요.');
      }
      copyFileSync(backupPath, stage);
      validateFile(stage);
      const stagedFile = openSync(stage,'r+');
      try { fsyncSync(stagedFile); } finally { closeSync(stagedFile); }
      const fd = openSync(newDbPath,'wx');
      reserved = true;
      closeSync(fd);
      renameSync(stage,newDbPath);
      reserved = false;
      return newDbPath;
    } finally {
      rmSync(stage,{force:true});
      if (reserved) rmSync(newDbPath,{force:true});
    }
  }
}
