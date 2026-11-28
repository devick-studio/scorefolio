import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readFileSync, copyFileSync, existsSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const moduleUrl = new URL('../domain/store.mjs', import.meta.url);
import { Store } from '../domain/store.mjs';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'scorefolio-store-'));
  const file = join(dir, '라이브러리.db');
  const store = new Store(file);
  t.after(() => { store.close(); rmSync(dir, {recursive: true, force: true}); });
  const bytes = Uint8Array.from([1, 2, 3, 5, 8]);
  const assetId = store.putAsset(bytes, 'image/png').id;
  const entry = {id:'e1', songId:'s1', arrangementId:'a1', versionId:'v1', title:'첫 곡', originalKey:'C', key:'D', endKey:'E', modulations:'브리지', tags:['찬양'], label:'', assetId};
  const page = {id:'p1', form:'A×2 → B', key:'D', items:[
    {id:'score', kind:'score', entryId:'e1', assetId, sourcePage:0, x:4, y:9, w:110, h:220, angle:0, nativeWidth:110, nativeHeight:220, crop:{x:0,y:0,w:110,h:220}},
    {id:'ink', kind:'highlight', parentId:'score', points:[[2,3],[8,9]]},
    {id:'note', kind:'text', parentId:null, x:20, y:40, text:'독립 지시'}
  ]};
  const doc = {id:'w1', title:'주일 예배', date:'2026-11-29', time:'09:00', type:'주일', status:'준비 중', entries:[entry], pages:[page]};
  return {dir, file, store, doc, bytes, assetId};
}

test('초안은 원본을 포함해 복구되며 같은 콘티 재저장은 첫 편곡을 한 번만 등록한다', t => {
  const {store, doc, bytes, assetId, file} = setup(t);
  assert.deepEqual(store.putAsset(bytes,'image/png'), {id:assetId,duplicate:true});
  store.saveDraft(doc);
  const reader = new Store(file);
  try {
    assert.deepEqual(reader.loadDraft(),doc);
    assert.deepEqual(reader.list(), {songs:[],services:[]});
    assert.deepEqual([...reader.asset(assetId).bytes],[1,2,3,5,8]);
  } finally { reader.close(); }
  assert.deepEqual(store.saveService(doc),doc);
  store.saveService(doc);
  const {songs,services} = store.list();
  assert.equal(services.length,1);
  assert.equal(songs.length,1);
  assert.equal(songs[0].arrangements.length,1);
  assert.deepEqual(songs[0].tags,['찬양']);
  assert.deepEqual(songs[0].arrangements[0].versions.map(v=>v.id),['v1']);
  assert.deepEqual(songs[0].arrangements[0].versions[0].pages,doc.pages);
  assert.equal(store.loadDraft(),null);
});

test('중간 저장 실패는 등록을 롤백하고 초안을 유지한다', t => {
  const {store,doc} = setup(t);
  store.saveDraft(doc);
  const invalid = structuredClone(doc);
  invalid.entries.push({...doc.entries[0],id:'e2',songId:'s2',arrangementId:'a2',versionId:'v2',assetId:'없는 원본'});
  assert.throws(()=>store.saveService(invalid));
  assert.deepEqual(store.list(),{services:[], songs:[]});
  assert.deepEqual(store.loadDraft(),doc);
  store.saveService(doc);
  assert.equal(store.list().songs.length,1);
});

test('메들리에서 선택한 곡과 연결 마킹만 새 편곡에 보관한다', t => {
  const {store,doc} = setup(t);
  const other={...doc.entries[0],id:'e2',songId:'s2',arrangementId:'a2',versionId:'v2',title:'둘째 곡'};
  doc.entries.push(other);
  doc.pages[0].items.push({...doc.pages[0].items[0],id:'score2',entryId:'e2'});
  store.saveService(doc);
  const next = store.saveArrangement(doc,'e1');
  assert.notEqual(next.entries[0].arrangementId,'a1');
  assert.deepEqual(next.entries[1],other);
  const song = store.list().songs.find(s=>s.id==='s1');
  const saved = song.arrangements.find(a=>a.id===next.entries[0].arrangementId).versions[0];
  assert.deepEqual(saved.pages[0].items.map(o=>o.id),['score','ink']);
  const solo=saved.pages[0].items[0];
  assert.ok(Math.abs(solo.x+solo.w/2-595.28/2)<1e-6);
  assert.ok(Math.abs(solo.y+solo.h/2-841.89/2)<1e-6);
  assert.deepEqual(solo.crop,doc.pages[0].items[0].crop);
  assert.deepEqual(saved.pages[0].items[1],doc.pages[0].items[1]);
  assert.equal(saved.pages[0].form,'');
  assert.equal(saved.pages[0].key,'');
  assert.deepEqual(store.service('w1'),doc);
});

test('다른 키 원본은 같은 곡 아래 추가되며 삭제·복구해도 기존 예배 자료를 읽는다', t => {
  const {store,doc,assetId} = setup(t);
  store.saveService(doc);
  const other=structuredClone(doc);
  other.id='w2';
  const newAsset=store.putAsset(Uint8Array.of(9),'image/jpeg').id;
  Object.assign(other.entries[0],{assetId:newAsset,originalKey:'E',arrangementId:'a2',versionId:'v2'});
  other.pages[0].items[0].assetId=newAsset;
  store.saveService(other);
  store.updateSong('s1',{title:'새 곡명',favorite:true,tags:['성가대']});
  store.updateArrangement('a1',{preferred:true});
  store.updateArrangement('a2',{preferred:true,label:'다른 조'});
  store.updateSource('s1',assetId,{deleted:true});
  store.updateArrangement('a1',{deleted:true});
  store.updateSong('s1',{deleted:true});
  const [song]=store.list().songs;
  assert.deepEqual(song.tags,['성가대']);
  assert.equal(song.favorite,true);
  assert.equal(song.deleted,true);
  assert.equal(song.sources.length,2);
  assert.equal(song.sources.find(s=>s.assetId===assetId).deleted,true);
  assert.deepEqual(song.arrangements.filter(a=>a.preferred).map(a=>a.id),['a2']);
  assert.equal(song.arrangements.find(a=>a.id==='a2').label,'다른 조');
  assert.deepEqual(store.service('w1'),doc);
  assert.deepEqual([...store.asset(assetId).bytes],[1,2,3,5,8]);
  store.updateSong('s1',{deleted:false});
  store.updateSource('s1',assetId,{deleted:false});
  store.updateArrangement('a1',{deleted:false});
  assert.equal(store.list().songs[0].sources.every(s=>!s.deleted),true);
  store.deleteService('w2');
  assert.equal(store.service('w2'),null);
  assert.equal(store.list().songs[0].arrangements.length,2);
});

test('명시적 버전·복제·이전 버전 복원이 과거 예배를 바꾸지 않는다', t => {
  const {store,doc} = setup(t);
  store.saveService(doc);
  const copy=structuredClone(doc);copy.id='w2';copy.pages[0].form='B → C';
  store.saveService(copy);
  const updated=store.saveVersion(copy,'e1');
  assert.equal(updated.entries[0].arrangementId,'a1');
  assert.notEqual(updated.entries[0].versionId,'v1');
  const duplicate=store.duplicateArrangement('a1');
  const restored=store.restoreVersion('a1','v1');
  assert.notEqual(restored,'v1');
  const list=store.list().songs[0].arrangements;
  const original=list.find(a=>a.id==='a1');
  assert.equal(original.headVersionId,restored);
  assert.deepEqual(original.versions.map(v=>v.pages[0].form),['A×2 → B','B → C','A×2 → B']);
  assert.deepEqual(list.find(a=>a.id===duplicate).versions.map(v=>v.pages[0].form),['B → C']);
  assert.deepEqual(store.service('w1'),doc);
  assert.deepEqual(store.service('w2'),copy);
});

test('열린 DB 백업을 다른 경로에 복원하고 기존 파일에는 덮어쓰지 않는다', t=>{
  const {store,doc,dir,file}=setup(t);
  store.saveService(doc);
  const backup=join(dir,'backup.db'), target=join(dir,'복원됨.db');
  store.backup(backup);
  const changed=structuredClone(doc);changed.title='두 번째';store.saveService(changed);
  assert.equal(Store.restoreTo(backup,target),target);
  const restored=new Store(target);
  try { assert.deepEqual(restored.service('w1'),doc); } finally { restored.close(); }
  assert.throws(()=>Store.restoreTo(backup,file));
  assert.throws(()=>store.backup(file));
  assert.deepEqual(store.service('w1'),changed);
});

test('무결성·원본 해시·문서 참조가 손상된 백업을 활성 라이브러리 변경 전에 거절한다',t=>{
  const {store,doc,dir}=setup(t);
  store.saveService(doc);
  const backup=join(dir,'good.db');store.backup(backup);
  for(const mode of ['truncate','content','reference','placement','foreignKey','futureSchema']){
    const bad=join(dir,mode+'.db');copyFileSync(backup,bad);
    if(mode==='truncate') truncateSync(bad,Math.floor(readFileSync(bad).byteLength/2));
    else {
      const sql = new DatabaseSync(bad);
      try {
        if(mode==='content')sql.exec('UPDATE assets SET bytes=zeroblob(length(bytes))');
        if(mode==='reference'){
          const altered=structuredClone(doc);altered.pages[0].items[0].assetId='다른 해시';
          const document=JSON.stringify(altered);
          sql.prepare('UPDATE services SET document=?,digest=?').run(document,createHash('sha256').update(document).digest('hex'));
        }
        if(mode==='placement'){
          const altered=structuredClone(doc);altered.pages[0].items[0].x=41;
          sql.prepare('UPDATE services SET document=?').run(JSON.stringify(altered));
        }
        if(mode==='foreignKey')sql.exec("PRAGMA foreign_keys=OFF; UPDATE versions SET arrangement_id='missing'");
        if(mode==='futureSchema')sql.exec('PRAGMA user_version=99999');
      } finally {sql.close();}
    }
    const target=join(dir,mode+'-active.db');
    assert.throws(()=>Store.restoreTo(bad,target),mode);
    assert.equal(existsSync(target),false);
    assert.deepEqual(store.service('w1'),doc);
  }
});

test('확정 직전과 응답 직전의 실제 프로세스 강제 종료 후에도 초안 또는 완성본으로 재시도한다',t=>{
  const {store,doc,dir,file}=setup(t);
  store.saveDraft(doc);
  const marker=join(dir,'저장 경계');
  const script=[
    "import { DatabaseSync } from 'node:sqlite';",
    "import { writeFileSync } from 'node:fs';",
    "const {Store}=await import(process.argv[1]);",
    "const store=new Store(process.argv[2]), phase=process.argv[3], doc=store.loadDraft();",
    "const original=DatabaseSync.prototype.exec;",
    "DatabaseSync.prototype.exec=function(sql){",
    "  if(sql!=='COMMIT')return original.call(this,sql);",
    "  if(phase==='after')original.call(this,sql);",
    "  writeFileSync(process.argv[4],phase);",
    "  process.kill(process.pid,'SIGKILL');",
    "};",
    "store.saveService(doc);"
  ].join('\n');
  for(const phase of ['before','after']){
    const child=spawnSync(process.execPath,['--input-type=module','-e',script,moduleUrl.href,file,phase,marker],{windowsHide:true,encoding:'utf8'});
    assert.equal(child.error,undefined);
    assert.notEqual(child.status,0);
    assert.equal(readFileSync(marker,'utf8'),phase);
    if(phase==='before'){
      assert.deepEqual(store.loadDraft(),doc);
      assert.deepEqual(store.list(),{songs:[],services:[]});
    }
  }
  assert.equal(store.loadDraft(),null);
  store.saveService(doc);
  const {songs,services}=store.list();
  assert.equal(songs.length,1);
  assert.equal(songs[0].arrangements[0].versions.length,1);
  assert.equal(services.length,1);
});

test('처음 가져온 파일이 다른 버퍼의 부분 뷰라면 그 바이트만 해시하고 보관한다',t=>{
  const {store}=setup(t);
  const data=Uint8Array.of(0,13,23,31,0);
  const {id}=store.putAsset(data.subarray(1,4),'image/png');
  assert.deepEqual([...store.asset(id).bytes],[13,23,31]);
  assert.equal(store.putAsset(Uint8Array.of(13,23,31),'image/png').duplicate,true);
});

test('잘못된 악보 배치·자르기·페이지 번호는 초안과 확정본을 덮어쓰지 않는다', t => {
  const {store, doc} = setup(t);
  store.saveService(doc);
  store.saveDraft(doc);
  for (const patch of [
    {crop:{x:0,y:0,w:0,h:220}}, {crop:{x:-1,y:0,w:10,h:10}},
    {crop:{x:0,y:210,w:10,h:11}}, {crop:{x:105,y:0,w:6,h:1}},
    {crop:{x:0,y:0,w:Infinity,h:1}}, {x:NaN}, {y:Infinity}, {angle:-Infinity},
    {w:0}, {h:-1}, {nativeWidth:0}, {nativeHeight:-1}, {sourcePage:-1},
    {sourcePage:1.5}, {sourcePage:Number.MAX_SAFE_INTEGER+1}
  ]) {
    const invalid=structuredClone(doc);
    Object.assign(invalid.pages[0].items[0],patch);
    assert.throws(()=>store.saveDraft(invalid),JSON.stringify(patch));
    assert.throws(()=>store.saveService(invalid),JSON.stringify(patch));
    assert.throws(()=>store.saveVersion(invalid,'e1'),JSON.stringify(patch));
  }
  assert.deepEqual(store.loadDraft(),doc);
  assert.deepEqual(store.service('w1'),doc);
});

test('저장할 수 없는 마킹의 종류와 좌표, 점 목록 및 스타일은 거절한다', t => {
  const {store,doc}=setup(t);
  for (const mark of [
    {kind:'unknown', x:1, y:2}, {kind:'text', x:1}, {kind:'text', x:Infinity,y:0},
    {kind:'mask', x:0,y:0,w:0,h:10}, {kind:'mask',x:0,y:0,w:5,h:NaN},
    {kind:'line',x:1,y:2,h:Infinity}, {kind:'pen',points:[[1,2],[3]]},
    {kind:'highlight',points:[[null,0]]}, {kind:'line',points:'1,2'},
    {kind:'pen',points:[]}, {kind:'text',x:0,y:0,opacity:2},
    {kind:'text',x:0,y:0,color:'#nope'}, {kind:'pen',points:[[0,0]],size:-1}
  ]) {
    const invalid=structuredClone(doc);
    invalid.pages[0].items.push({id:'mark',...mark});
    assert.throws(()=>store.saveService(invalid),JSON.stringify(mark));
  }
  assert.deepEqual(store.list(),{services:[],songs:[]});
});

test('원본 전체·음수 페이지 좌표·한 점 펜과 역방향 선을 포함한 정상 장면은 그대로 복원한다', t => {
  const {store,doc,dir}=setup(t);
  const score=doc.pages[0].items[0];
  delete score.crop;
  delete score.angle;
  score.x=-10;
  doc.pages[0].items.push(
    {id:'dot',kind:'pen',parentId:'score',points:[[3,4]],opacity:0,size:2},
    {id:'back',kind:'line',x:9,y:10,w:-5,h:-1,color:'#abc'},
    {id:'cover',kind:'mask',x:-2,y:-1,w:3,h:1}
  );
  store.saveService(doc);
  const backup=join(dir,'valid.db'), target=join(dir,'relocated.db');
  store.backup(backup);Store.restoreTo(backup,target);
  const restored=new Store(target);
  try { assert.deepEqual(restored.service('w1'),doc); } finally { restored.close(); }
});

test('해시가 맞아도 그릴 수 없는 악보가 있는 백업은 복원 파일을 만들기 전에 거절한다', t => {
  const {store,doc,dir}=setup(t);
  store.saveService(doc);
  const bad=join(dir,'잘못된 자르기.db'), destination=join(dir,'다른 위치.db');
  store.backup(bad);
  const sqlite=new DatabaseSync(bad);
  try {
    const invalid=structuredClone(doc);
    invalid.pages[0].items[0].crop.w=0;
    const document=JSON.stringify(invalid);
    sqlite.prepare('UPDATE services SET document=?,digest=?').run(document,createHash('sha256').update(document).digest('hex'));
  } finally { sqlite.close(); }
  assert.throws(()=>Store.restoreTo(bad,destination));
  assert.equal(existsSync(destination),false);
  assert.deepEqual(store.service('w1'),doc);
});

test('곡 안 전조와 다음 곡 연결 키의 보관 범위를 분리한다', t=>{
  const {store,doc}=setup(t);
  doc.entries[0].transition='다음 곡은 F';
  store.saveService(doc);
  assert.equal(store.service(doc.id).entries[0].transition,'다음 곡은 F');
  const [{versions}]=store.list().songs[0].arrangements;
  assert.equal(versions[0].entry.modulations,'브리지');
  assert.equal(versions[0].entry.transition,undefined);
});
