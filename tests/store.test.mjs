import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, readFileSync, copyFileSync, existsSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import { Store, libraryObjects, newerLibraryMessage } from '../domain/store.mjs';
import { documentAssets } from '../domain/store-document.mjs';
import { createEntry, sourcePages } from '../domain/document.mjs';
import { normalizeTitle, versionKey } from '../domain/library-metadata.mjs';

const moduleUrl = new URL('../domain/store.mjs', import.meta.url);
const canvas = createCanvas(110,220);
const png = Uint8Array.from(canvas.toBuffer('image/png'));
const jpeg = Uint8Array.from(canvas.toBuffer('image/jpeg'));
const image = width => Uint8Array.from(createCanvas(width,220).toBuffer('image/png'));

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'scorefolio-store-'));
  const file = join(dir, '라이브러리.db');
  const store = new Store(file);
  t.after(() => { store.close(); rmSync(dir, {recursive: true, force: true}); });
  const bytes = png;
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

test('악보집에서 버전을 게시한 직후 재시작해도 초안이 같은 버전을 이어 쓴다',t=>{
  const {doc,store,file}=setup(t);
  store.saveDraft(doc);
  const published=store.saveLibrary(doc,'e1','new',{saveDraft:true});
  const recovered=new Store(file);
  try{
    assert.deepEqual(recovered.loadDraft(),published);
    const saved=recovered.saveService(recovered.loadDraft());
    assert.equal(recovered.list().songs[0].arrangements.length,1);
    saved.entries[0].memo='팀 변경';
    const updated=recovered.saveLibrary(saved,'e1','update',{saveDraft:true});
    assert.deepEqual(recovered.loadDraft(),updated);
    recovered.saveLibrary({...updated,id:'독립 라이브러리 편집'},'e1','new');
    assert.deepEqual(recovered.loadDraft(),updated);
  }finally{recovered.close();}
});

test('라이브러리 가져오기는 곡명으로 원본을 연결하고 파일마다 한 버전을 등록한다',async t=>{
  const {store,doc,assetId}=setup(t);
  doc.entries[0].title='첫 곡 ABC';
  const savedBook=store.saveService(doc);
  const draft={...doc,id:'다른 초안',title:'편집 중'};
  store.saveDraft(draft);
  store.updateSource('s1',assetId,{originalKey:'G'});
  const first=createEntry('  첫  곡 abc  ',assetId), other=createEntry('다른 곡',assetId);
  for(const entry of [first,other])store.putAsset(png,'image/png',entry.versionId);
  const pdf=await PDFDocument.create();
  pdf.addPage([500,700]);pdf.addPage([700,500]);
  const third=createEntry('합본','');
  third.assetId=store.putAsset(await pdf.save(),'application/pdf',third.versionId).id;
  const imported={id:'library-import',entries:[first,other,third],pages:[
    ...sourcePages(first,[{width:110,height:220}]),...sourcePages(other,[{width:110,height:220}]),
    ...sourcePages(third,[{width:500,height:700},{width:700,height:500}])
  ]};

  const saved=store.importLibrary(imported);
  assert.equal(saved.entries[0].songId,'s1');
  assert.notEqual(saved.entries[1].songId,'s1');
  const [existing,separate,multipage]=store.list().songs;
  const arrangement=existing.arrangements.find(item=>item.id===saved.entries[0].arrangementId);
  assert.equal(existing.arrangements.length,2);
  assert.equal(existing.sources.length,1);
  assert.equal(versionKey(arrangement.versions[0].entry,existing.sources[0].originalKey),'G');
  assert.equal(separate.sources[0].assetId,assetId);
  assert.equal(separate.sources[0].originalKey,'');
  assert.equal(multipage.arrangements.length,1);
  assert.deepEqual(multipage.arrangements[0].versions[0].pages.map(page=>{
    const score=page.items[0];
    return [score.sourcePage,score.nativeWidth,score.nativeHeight];
  }),[[0,500,700],[1,700,500]]);
  assert.deepEqual(store.service(doc.id),savedBook);
  assert.deepEqual(store.loadDraft(),draft);
});

test('선택한 곡으로 가져오기는 가져오는 중 곡명이 바뀌어도 곡 ID를 따른다',t=>{
  const {store,doc}=setup(t);
  store.saveService(doc);
  const pending=createEntry('첫 곡','','s1');
  pending.assetId=store.putAsset(jpeg,'image/jpeg',pending.versionId).id;
  const imported={id:'library-import',entries:[pending],pages:sourcePages(pending,[{width:110,height:220}])};
  store.updateSong('s1',{title:'새 곡명'});
  const replacement=structuredClone(doc);
  Object.assign(replacement.entries[0],{songId:'s2',arrangementId:'a2',versionId:'v2'});
  store.saveService({...replacement,id:'다른 악보집'});

  const saved=store.importLibrary(imported,'s1');
  assert.equal(saved.entries[0].songId,'s1');
  assert.equal(saved.entries[0].title,'새 곡명');
  const [selected,oldName]=store.list().songs;
  assert.equal(selected.sources.length,2);
  assert.equal(selected.arrangements.find(item=>item.id===saved.entries[0].arrangementId).versions[0].entry.title,'새 곡명');
  assert.equal(oldName.arrangements.length,1);
});

test('선택한 곡이 휴지통으로 이동하면 가져오기를 실패시킨다',t=>{
  const {store,doc}=setup(t);
  store.saveService(doc);
  const entry=createEntry('첫 곡','','s1');
  entry.assetId=store.putAsset(jpeg,'image/jpeg',entry.versionId).id;
  const imported={id:'library-import',entries:[entry],pages:sourcePages(entry,[{width:110,height:220}])};
  store.updateSong('s1',{deleted:true});
  const before=store.list();

  assert.throws(()=>store.importLibrary(imported,'s1'),/곡을 찾을 수 없습니다/);
  assert.deepEqual(store.list(),before);
  store.cancelImport(entry.versionId);
  assert.throws(()=>store.asset(entry.assetId),/원본을 찾을 수 없습니다/);
});

test('라이브러리 가져오기 저장 실패는 앞선 파일을 롤백하고 새 원본만 회수한다',t=>{
  const {store,doc,assetId}=setup(t);
  const savedBook=store.saveService(doc);
  const first=createEntry('새 곡',''), second=createEntry(' ',assetId);
  first.assetId=store.putAsset(jpeg,'image/jpeg',first.versionId).id;
  store.putAsset(png,'image/png',second.versionId);
  const imported={id:'library-import',entries:[first,second],pages:[
    ...sourcePages(first,[{width:110,height:220}]),...sourcePages(second,[{width:110,height:220}])
  ]};
  const before=store.list();

  assert.throws(()=>store.importLibrary(imported),/곡명을 입력해 주세요/);
  assert.deepEqual(store.list(),before);
  for(const entry of imported.entries)store.cancelImport(entry.versionId);
  assert.throws(()=>store.asset(first.assetId),/원본을 찾을 수 없습니다/);
  assert.deepEqual(store.asset(assetId).bytes,png);
  assert.deepEqual(store.service(doc.id),savedBook);

  assert.deepEqual(store.putAsset(jpeg,'image/jpeg',first.versionId),{id:first.assetId,duplicate:false});
  store.putAsset(png,'image/png',second.versionId);
  const retried=store.importLibrary({...imported,entries:[first,{...second,title:'첫 곡'}]});
  store.updateArrangement(retried.entries[0].arrangementId,{deleted:true});
  store.emptyTrash();
  assert.throws(()=>store.asset(first.assetId),/원본을 찾을 수 없습니다/);
});

test('공유 원본의 다른 버전이 휴지통에 있으면 원본을 남기고 마지막 영구 삭제에서 회수한다',t=>{
  const {store,doc,assetId}=setup(t);
  const first=store.saveLibrary(doc,'e1','new').entries[0].arrangementId;
  const second=store.saveLibrary({...doc,id:'다른 버전'},'e1','new').entries[0].arrangementId;
  for(const arrangementId of [first,second])store.updateArrangement(arrangementId,{deleted:true});
  store.purgeTrash({kind:'arrangement',arrangementId:first});
  const [remaining]=store.list().songs;
  assert.deepEqual(remaining.arrangements.map(item=>[item.id,item.deleted]),[[second,true]]);
  assert.equal(remaining.sources[0].assetId,assetId);
  assert.deepEqual(store.asset(assetId).bytes,png);
  store.updateArrangement(second,{deleted:false});
  assert.equal(store.list().songs[0].arrangements[0].deleted,false);
  store.updateArrangement(second,{deleted:true});

  store.emptyTrash();
  assert.deepEqual(store.list().songs[0].sources,[]);
  assert.throws(()=>store.asset(assetId),/원본을 찾을 수 없습니다/);
});

test('마지막 버전만 영구 삭제하면 연결을 정리하되 악보집과 초안이 쓰는 원본은 보존한다',t=>{
  const {store,doc,assetId}=setup(t);
  const saved=store.saveService(doc);
  const draft={...saved,id:'다른 초안'};
  store.saveDraft(draft);
  store.updateArrangement('a1',{deleted:true});
  assert.equal(store.list().songs[0].sources[0].assetId,assetId);

  store.purgeTrash({kind:'arrangement',arrangementId:'a1'});
  assert.deepEqual(store.list().songs[0].sources,[]);
  assert.deepEqual(store.service(doc.id),saved);
  assert.deepEqual(store.loadDraft(),draft);
  assert.deepEqual(store.asset(assetId).bytes,png);
  store.deleteService(doc.id);
  assert.deepEqual(store.asset(assetId).bytes,png);
  store.discardDraft(draft.id);
  assert.throws(()=>store.asset(assetId),/원본을 찾을 수 없습니다/);
});

test('초안을 버리면 보류 참조가 끝난 원본만 제거한다',t=>{
  const {store,doc,assetId}=setup(t);
  const saved=store.saveService(doc);
  const unused=store.putAsset(jpeg,'image/jpeg','초안 버전').id;
  const draft={...doc,id:'초안',entries:[{...doc.entries[0],assetId:unused,versionId:'초안 버전',songId:'s2',arrangementId:'a2'}],
    pages:[{...doc.pages[0],items:[{...doc.pages[0].items[0],assetId:unused}]}]};
  store.saveDraft(draft);
  store.discardDraft('다른 초안');
  assert.deepEqual(store.loadDraft(),draft);
  store.holdAsset(unused,'실행 취소');
  store.discardDraft(draft.id);
  assert.equal(store.loadDraft(),null);
  assert.deepEqual(store.asset(unused).bytes,jpeg);
  store.cancelImport('실행 취소');
  assert.throws(()=>store.asset(unused),/원본/);
  assert.deepEqual(store.service(doc.id),saved);
  assert.deepEqual(store.asset(assetId).bytes,png);
});

test('악보집 폴더 이동은 저장된 분류만 바꾸고 버전과 다른 초안을 보존한다',t=>{
  const {store,doc}=setup(t);
  const saved=store.saveService(doc),folder=store.createFolder('예배 자료');
  const draft={...saved,id:'다른 초안',title:'편집 중'};
  store.saveDraft(draft);
  const library=store.list().songs;
  store.moveServiceToFolder(doc.id,folder.id);
  assert.deepEqual(store.service(doc.id),{...saved,folderId:folder.id});
  assert.deepEqual(store.list().songs,library);
  assert.deepEqual(store.loadDraft(),draft);
  assert.throws(()=>store.moveServiceToFolder(doc.id,'없는 폴더'),/폴더를 찾을 수 없습니다/);
  assert.equal(store.service(doc.id).folderId,folder.id);
  store.moveServiceToFolder(doc.id,null);
  assert.equal(store.service(doc.id).folderId,null);
});

test('악보집 이름 변경은 저장된 이름만 정리해 바꾸고 빈 이름은 거절한다',t=>{
  const {store,doc}=setup(t);
  const saved=store.saveService(doc);
  store.renameService(doc.id,'  주일 2부  ');
  assert.deepEqual(store.service(doc.id),{...saved,title:'주일 2부'});
  assert.throws(()=>store.renameService(doc.id,'   '),/악보집 이름을 입력해 주세요/);
  assert.throws(()=>store.renameService('없는 악보집','이름'),/악보집을 찾을 수 없습니다/);
  assert.equal(store.service(doc.id).title,'주일 2부');
});

test('빈 폴더의 정리된 이름과 생성 순서를 조회하고 삭제한다', t => {
  const {store} = setup(t);
  assert.deepEqual(store.listFolders(),[]);
  const first=store.createFolder("  연습 '자료'  ");
  const second=store.createFolder('공연');
  assert.equal(first.name,"연습 '자료'");
  assert.notEqual(first.id,second.id);
  assert.deepEqual(store.listFolders(),[first,second]);
  assert.deepEqual(store.list(),{songs:[],services:[],retiredVersionIds:[]});
  assert.throws(()=>store.createFolder('   '),/폴더 이름/);
  assert.throws(()=>store.createFolder("연습 '자료' "),/같은 이름/);
  store.deleteFolder(first.id);
  assert.deepEqual(store.listFolders(),[second]);
});

test('잘못된 분류로 저장하면 이전 초안과 곡 목록을 그대로 두고 재시도할 수 있다', t => {
  const {store,doc} = setup(t);
  const folder=store.createFolder('연습');
  const book={...doc,folderId:folder.id,labels:['정기','2부']};
  store.saveDraft(book);
  for(const [classification,message] of [
    [{folderId:'없는 폴더'},/폴더/],
    [{folderId:[]},/폴더/],
    [{labels:'정기'},/라벨/],
    [{labels:[2]},/라벨/]
  ]){
    const invalid={...book,...classification};
    assert.throws(()=>store.saveDraft(invalid),message);
    assert.throws(()=>store.saveService(invalid),message);
  }
  assert.deepEqual(store.list(),{songs:[],services:[],retiredVersionIds:[]});
  assert.deepEqual(store.loadDraft(),book);
  assert.deepEqual(store.saveService(book),book);
  assert.deepEqual(store.service(book.id),book);
  const [summary]=store.list().services;
  assert.equal(summary.folderId,folder.id);
  assert.deepEqual(summary.labels,book.labels);
  assert.equal(store.loadDraft(),null);
});

test('폴더 이름 변경은 기존 폴더 ID와 악보집 분류를 유지한다', t => {
  const {store,doc} = setup(t);
  const folder=store.createFolder('연습');
  const another=store.createFolder('예배');
  const saved=store.saveService({...doc,folderId:folder.id});
  assert.throws(()=>store.renameFolder(folder.id,' '),/폴더 이름/);
  assert.throws(()=>store.renameFolder(folder.id,' 예배 '),/같은 이름/);
  assert.throws(()=>store.renameFolder('없는 폴더','공연'),/폴더를 찾을 수 없습니다/);
  const renamed={id:folder.id,name:'공연'};
  assert.deepEqual(store.renameFolder(folder.id,'  공연  '),renamed);
  assert.deepEqual(store.renameFolder(folder.id,'공연'),renamed);
  assert.deepEqual(store.listFolders(),[renamed,another]);
  assert.deepEqual(store.service(saved.id),saved);
});

test('폴더 삭제는 최근 저장 악보집과 복구 초안을 미분류로 이동하고 악보를 보존한다', t => {
  const {store,file,doc,dir,bytes,assetId} = setup(t);
  const folder=store.createFolder('연습');
  const another=store.createFolder('예배');
  const first={...doc,folderId:folder.id,labels:['연습']};
  const second={...first,id:'두 번째 악보집'};
  const unrelated={...doc,id:'다른 악보집',folderId:another.id};
  const draft={...first,id:'draft',title:'편집 중'};
  const writer=new Store(file);
  try {
    writer.saveService(first);
    writer.saveService(second);
    writer.saveService(unrelated);
    writer.saveDraft(draft);
    const library=writer.list().songs;
    store.deleteFolder(folder.id);
    assert.deepEqual(writer.listFolders(),[another]);
    assert.deepEqual(writer.service(first.id),{...first,folderId:null});
    assert.deepEqual(writer.service(second.id),{...second,folderId:null});
    assert.deepEqual(writer.service(unrelated.id),unrelated);
    assert.deepEqual(writer.loadDraft(),{...draft,folderId:null});
    assert.deepEqual(writer.list().songs,library);
    assert.deepEqual(writer.asset(assetId).bytes,bytes);
    const backup=join(dir,'unfiled.sqlite');
    store.backup(backup);
    Store.restoreTo(backup,join(dir,'unfiled-restored.sqlite'));
  } finally { writer.close(); }
});

test('폴더 삭제 중 문서 무결성 오류가 나면 폴더와 이미 이동한 악보집을 복원한다',t=>{
  const {store,file,doc}=setup(t),folder=store.createFolder('연습');
  const book={...doc,folderId:folder.id};
  const second={...book,id:'두 번째 악보집'};
  store.saveService(book);
  store.saveService(second);
  store.saveDraft({...book,id:'draft'});
  const writer=new DatabaseSync(file);
  try {writer.exec("UPDATE draft SET digest='손상'");}
  finally {writer.close();}
  assert.throws(()=>store.deleteFolder(folder.id),/해시가 일치하지 않습니다/);
  assert.deepEqual(store.listFolders(),[folder]);
  assert.deepEqual(store.service(book.id),book);
  assert.deepEqual(store.service(second.id),second);
  assert.equal(store.loadDraft().folderId,folder.id);
});

test('백업과 복원은 빈 폴더와 저장 악보집 및 초안의 분류를 보존한다', t => {
  const {store,dir,doc} = setup(t);
  const folder=store.createFolder('공연');
  const empty=store.createFolder('빈 폴더');
  const book={...doc,folderId:folder.id,labels:[]};
  const draft={...book,id:'draft',labels:['리허설']};
  store.saveService(book);
  store.saveDraft(draft);
  const backup=join(dir,'classified.sqlite'), target=join(dir,'restored.sqlite');
  store.backup(backup);
  Store.restoreTo(backup,target);
  const restored=new Store(target);
  try {
    assert.deepEqual(restored.listFolders(),[folder,empty]);
    assert.deepEqual(restored.service(book.id),book);
    assert.deepEqual(restored.loadDraft(),draft);
  } finally { restored.close(); }
});

test('백업 복원은 해시가 맞아도 저장 악보집 또는 초안의 누락 폴더 참조를 거절한다', t => {
  const {store,dir,doc} = setup(t);
  store.saveService(doc);
  store.saveDraft(doc);
  const backup=join(dir,'valid.sqlite');
  store.backup(backup);
  for(const table of ['services','draft']){
    const broken=join(dir,`${table}.sqlite`), target=join(dir,`${table}-restored.sqlite`);
    copyFileSync(backup,broken);
    const db=new DatabaseSync(broken);
    try {
      const document=JSON.stringify({...doc,folderId:'없는 폴더'});
      db.prepare(`UPDATE ${table} SET document=?,digest=?`).run(document,createHash('sha256').update(document).digest('hex'));
    } finally { db.close(); }
    assert.throws(()=>Store.restoreTo(broken,target),/폴더/);
    assert.equal(existsSync(target),false);
  }
});

test('초안은 원본을 포함해 복구되며 같은 콘티 재저장은 첫 편곡을 한 번만 등록한다', t => {
  const {store, doc, bytes, assetId, file} = setup(t);
  assert.deepEqual(store.putAsset(bytes,'image/png'), {id:assetId,duplicate:true});
  store.saveDraft(doc);
  const reader = new Store(file);
  try {
    assert.deepEqual(reader.loadDraft(),doc);
    assert.deepEqual(reader.list(), {songs:[],services:[],retiredVersionIds:[]});
    assert.deepEqual(reader.asset(assetId).bytes,bytes);
  } finally { reader.close(); }
  assert.deepEqual(store.saveService(doc),doc);
  store.saveService(doc);
  const {songs,services} = store.list();
  assert.equal(services.length,1);
  assert.equal(songs.length,1);
  assert.equal(songs[0].arrangements.length,1);
  assert.deepEqual(songs[0].tags,[]);
  assert.deepEqual(songs[0].arrangements[0].versions[0].entry.tags,['찬양']);
  assert.deepEqual(songs[0].arrangements[0].versions.map(v=>v.id),['v1']);
  assert.deepEqual(songs[0].arrangements[0].versions[0].pages,doc.pages);
  assert.equal(store.loadDraft(),null);
});

test('저장한 콘티의 이력은 예전 상태와 관계없이 날짜 역순으로 조회된다', t => {
  const {store,doc} = setup(t);
  store.saveService({...doc,date:'2026-11-28',status:'인도 완료'});
  const withoutStatus = structuredClone(doc);
  delete withoutStatus.status;
  store.saveService({...withoutStatus,id:'w2',date:'2026-11-29'});
  store.saveService({...doc,id:'w3',date:'2026-11-27',status:'준비 완료'});
  store.saveDraft({...withoutStatus,id:'draft',date:'2026-11-30'});
  const {services} = store.list();
  assert.deepEqual(services.map(service=>service.id),['w2','w1','w3']);
  assert.ok(services.every(service=>!Object.hasOwn(service,'status')));
  assert.ok(services.every(service=>service.entries[0].songId==='s1'));
  assert.equal(store.service('w1').status,'인도 완료');
  assert.equal(store.service('w3').status,'준비 완료');
});

test('중간 저장 실패는 등록을 롤백하고 초안을 유지한다', t => {
  const {store,doc} = setup(t);
  store.saveDraft(doc);
  const invalid = structuredClone(doc);
  invalid.entries.push({...doc.entries[0],id:'e2',songId:'s2',arrangementId:'a2',versionId:'v2',assetId:'없는 원본'});
  assert.throws(()=>store.saveService(invalid));
  assert.deepEqual(store.list(),{services:[], songs:[], retiredVersionIds:[]});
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

test('여러 원본과 빈 페이지를 저장하고 곡에 속한 페이지만 편곡과 백업에 보존한다',t=>{
  const {store,doc,dir}=setup(t);
  const extra=store.putAsset(jpeg,'image/jpeg','insert').id;
  const score={...doc.pages[0].items[0],id:'extra',assetId:extra};
  const independent={...score,id:'independent'};
  delete independent.entryId;
  doc.pages[0].items.push(score);
  doc.pages.push({id:'blank',entryId:'e1',items:[]},{id:'cover',kind:'cover',items:[independent]},
    {id:'insert',shared:true,items:[independent]});
  store.saveDraft(doc);
  store.cancelImport('insert');
  assert.deepEqual(store.loadDraft(),doc);
  store.saveService(doc);
  const backup=join(dir,'mixed.sqlite'),target=join(dir,'restored-mixed.sqlite');
  store.backup(backup);
  Store.restoreTo(backup,target);
  const restored=new Store(target);
  try {
    assert.deepEqual(restored.service(doc.id),doc);
    assert.deepEqual(restored.asset(extra).bytes,jpeg);
    assert.deepEqual(restored.list().songs[0].arrangements[0].versions[0].pages,doc.pages.slice(0,2));
  } finally {restored.close();}
});

test('없는 삽입 원본과 알 수 없는 수록곡은 모든 저장 경로에서 기존 기록을 보존한다',t=>{
  const {store,doc}=setup(t);
  store.saveService(doc);
  const before=store.list();
  for(const patch of [{assetId:'missing'},{entryId:'unknown'}]){
    const invalid=structuredClone(doc);
    invalid.pages[0].items.push({...invalid.pages[0].items[0],id:'insert',...patch});
    assert.throws(()=>store.saveDraft(invalid));
    assert.throws(()=>store.saveService(invalid));
    assert.throws(()=>store.saveLibrary(invalid,'e1','update'));
    assert.deepEqual(store.list(),before);
    assert.deepEqual(store.service(doc.id),doc);
    assert.equal(store.loadDraft(),null);
  }
});

test('영구삭제된 보조 원본은 편곡 버전·독립 페이지·초안·실행 취소가 모두 끝날 때 정리한다',t=>{
  const {store,doc}=setup(t);
  const extra=store.putAsset(jpeg,'image/jpeg','insert').id;
  doc.pages[0].items.push({...doc.pages[0].items[0],id:'attached',assetId:extra});
  store.saveService(doc);
  store.cancelImport('insert');
  const next=store.saveArrangement(doc,'e1');
  next.pages[0].items.pop();
  store.saveVersion(next,'e1');
  store.updateArrangement('a1',{deleted:true});
  store.purgeTrash({kind:'arrangement',arrangementId:'a1'});
  store.deleteService(doc.id);
  assert.deepEqual(store.asset(extra).bytes,jpeg);
  const standalone={id:'independent',entries:[],pages:[{id:'page',items:[{...doc.pages[0].items.at(-1)}]}]};
  delete standalone.pages[0].items[0].entryId;
  store.saveService(standalone);
  store.updateSong('s1',{deleted:true});
  store.emptyTrash();
  assert.deepEqual(store.asset(extra).bytes,jpeg);
  store.saveDraft({...standalone,id:'draft'});
  store.deleteService(standalone.id);
  assert.deepEqual(store.asset(extra).bytes,jpeg);
  store.holdAsset(extra,'undo');
  store.saveDraft(null);
  assert.deepEqual(store.asset(extra).bytes,jpeg);
  store.cancelImport('undo');
  assert.throws(()=>store.asset(extra),/원본/);
});

for(const kind of ['표지','독립 초안']){
  test(kind+'에만 넣은 파일은 마지막 페이지와 실행 취소 보류가 사라지면 백업에서도 제거한다',t=>{
    const {store,doc,assetId,dir}=setup(t);
    store.cancelImport('asset:'+assetId);
    const extra=store.putAsset(jpeg,'image/jpeg','insert').id;
    const score={...doc.pages[0].items[0],assetId:extra};
    delete score.entryId;
    const control=store.putAsset(image(120),'image/png','control').id;
    store.saveService({id:'control',entries:[],pages:[{id:'control-page',items:[{...score,assetId:control}]}]});
    store.cancelImport('control');
    const page={id:'page',items:[score]};
    if(kind==='표지')page.kind='cover';
    const independent={id:'book',entries:[],pages:[page]};
    store.saveDraft(independent);
    store.cancelImport('insert');
    if(kind==='표지')store.saveService(independent);
    store.holdAsset(extra,'undo');
    if(kind==='표지')store.deleteService(independent.id);
    else store.saveDraft(null);
    assert.deepEqual(store.asset(extra).bytes,jpeg);
    store.saveDraft(independent);
    store.cancelImport('undo');
    assert.deepEqual(store.loadDraft(),independent);
    store.saveDraft({...independent,pages:[]});
    assert.throws(()=>store.asset(extra),/원본/);
    assert.throws(()=>store.asset(assetId),/원본/);
    assert.deepEqual(store.asset(control).bytes,image(120));
    const backup=join(dir,'empty.sqlite');
    store.backup(backup);
    const db=new DatabaseSync(backup,{readOnly:true});
    try {assert.equal(db.prepare('SELECT 1 FROM assets WHERE id=?').get(extra),undefined);}
    finally {db.close();}
  });
}

test('보관한 버전에서 수록곡 연결만 사라진 백업을 복원 전에 거절한다',t=>{
  const {store,doc,dir}=setup(t);
  store.saveService(doc);
  const backup=join(dir,'wrong-owner.db'),target=join(dir,'rejected.db');
  store.backup(backup);
  const db=new DatabaseSync(backup);
  try {
    const version=JSON.parse(db.prepare('SELECT document FROM versions').get().document);
    delete version.pages[0].items[0].entryId;
    const document=JSON.stringify(version);
    db.prepare('UPDATE versions SET document=?,digest=?').run(document,createHash('sha256').update(document).digest('hex'));
  } finally {db.close();}
  assert.throws(()=>Store.restoreTo(backup,target));
  assert.equal(existsSync(target),false);
});

test('다른 키 원본은 같은 곡 아래 추가되며 삭제·복구해도 기존 예배 자료를 읽는다', t => {
  const {store,doc,bytes,assetId} = setup(t);
  store.saveService(doc);
  const other=structuredClone(doc);
  other.id='w2';
  const newAsset=store.putAsset(jpeg,'image/jpeg').id;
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
  assert.deepEqual(store.asset(assetId).bytes,bytes);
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
  assert.deepEqual(original.versions.map(v=>store.version(v.id).pages[0].form),['A×2 → B','B → C','A×2 → B']);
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

test('PNG, JPEG와 1024바이트 이내에 헤더가 있는 PDF 원본을 그대로 복원한다', async t=>{
  const {store,dir}=setup(t);
  const document=await PDFDocument.create();
  document.addPage();
  const body=await document.save();
  const pdf=new Uint8Array(1019+body.length).fill(0x20);
  pdf.set(body,1019);
  const originals=[[png,'image/png'],[jpeg,'image/jpeg'],[pdf,'application/pdf']];
  const ids=originals.map(([bytes,mime])=>store.putAsset(bytes,mime).id);
  const backup=join(dir,'formats.db'), target=join(dir,'복원됨.db');
  store.backup(backup);
  Store.restoreTo(backup,target);
  const restored=new Store(target);
  try {
    originals.forEach(([bytes,mime],i)=>assert.deepEqual(restored.asset(ids[i]),{bytes,mime}));
  } finally { restored.close(); }
});

test('지원하지 않는 MIME 또는 바이트 서명과 일치하지 않는 원본은 저장하지 않는다',t=>{
  const {store,assetId}=setup(t);
  for(const [bytes,mime] of [
    [jpeg,'image/jpef'], [jpeg,'image/png'], [png,'image/jpeg'],
    [Uint8Array.of(0x89,0x50),'image/png'], [Uint8Array.of(0xff,0xd8),'image/jpeg']
  ]) {
    assert.throws(()=>store.putAsset(bytes,mime),mime);
    if(bytes!==png) assert.throws(()=>store.asset(createHash('sha256').update(bytes).digest('hex')));
  }
  assert.deepEqual(store.asset(assetId),{bytes:png,mime:'image/png'});
});

test('원본 MIME이 손상된 백업은 현재 라이브러리와 복원 폴더를 그대로 둔다',t=>{
  const {store,doc,dir,assetId}=setup(t);
  store.saveService(doc);
  const backup=join(dir,'backup.db');store.backup(backup);
  const current=structuredClone(doc);current.title='현재 콘티';store.saveService(current);
  for(const mime of ['image/pnf','image/jpeg']) {
    const bad=join(dir,'bad.db');copyFileSync(backup,bad);
    const sql=new DatabaseSync(bad);
    try { sql.prepare('UPDATE assets SET mime=? WHERE id=?').run(mime,assetId); }
    finally { sql.close(); }
    const target=join(dir,'복원됨.db');
    assert.throws(()=>Store.restoreTo(bad,target),mime);
    assert.equal(existsSync(target),false);
    assert.deepEqual(store.service('w1'),current);
    assert.deepEqual(store.asset(assetId),{bytes:png,mime:'image/png'});
  }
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
      assert.deepEqual(store.list(),{songs:[],services:[],retiredVersionIds:[]});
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
  const data=new Uint8Array(jpeg.length+2);
  data.set(jpeg,1);
  const {id}=store.putAsset(data.subarray(1,-1),'image/jpeg');
  assert.deepEqual(store.asset(id).bytes,jpeg);
  assert.equal(store.putAsset(jpeg,'image/jpeg').duplicate,true);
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
    {kind:'text',x:0,y:0,color:'#nope'}, {kind:'pen',points:[[0,0]],size:-1},
    {kind:'text',x:0,y:0,anchor:{x:2,y:3}}, {kind:'text',parentId:'score',x:0,y:0,anchor:{x:2}}
  ]) {
    const invalid=structuredClone(doc);
    invalid.pages[0].items.push({id:'mark',...mark});
    assert.throws(()=>store.saveService(invalid),JSON.stringify(mark));
  }
  assert.deepEqual(store.list(),{services:[],songs:[],retiredVersionIds:[]});
});

test('파트 도장의 표기·모양·연결은 편곡 추출 및 백업 복원 후에도 유지된다', t=>{
  const {store,doc,dir}=setup(t);
  const part={id:'part1',kind:'part',text:'후렴 2',notation:'sections',stampStyle:'filled',
    x:-4,y:30,parentId:'score',size:18,color:'#1e3a8a',opacity:.9};
  doc.pages[0].items.push(part);
  doc.entries.push({...doc.entries[0],id:'e2',songId:'s2',arrangementId:'a2',versionId:'v2',title:'둘째 곡'});
  doc.pages[0].items.push({...doc.pages[0].items[0],id:'score2',entryId:'e2'},
    {...part,id:'part2',stampStyle:'plain',notation:'letters',text:'ABCD',parentId:'score2'},
    {...part,id:'independent',stampStyle:'outline',parentId:null});
  store.saveDraft(doc);
  for(const patch of [{text:''},{text:' A'},{text:'A\nB'},{text:'A\tB'},{text:'A\u2028B'},
    {text:'A'.repeat(13)},{text:3},{stampStyle:'circle'},{notation:'other'},{x:null},{points:[[0,0]]}]) {
    const invalid=structuredClone(doc);
    Object.assign(invalid.pages[0].items.find(i=>i.id===part.id),patch);
    assert.throws(()=>store.saveDraft(invalid),JSON.stringify(patch));
  }
  assert.deepEqual(store.loadDraft(),doc);
  store.saveService(doc);
  const backup=join(dir,'parts.db'), target=join(dir,'restored.db');
  store.backup(backup);
  Store.restoreTo(backup,target);
  const restored=new Store(target);
  try {
    assert.deepEqual(restored.service(doc.id),doc);
    const saved=restored.list().songs.find(s=>s.id==='s1').arrangements[0].versions[0];
    assert.deepEqual(saved.pages[0].items.filter(i=>i.kind==='part'),[part]);
  } finally { restored.close(); }
});

test('원본 전체·음수 페이지 좌표·한 점 펜과 역방향 선을 포함한 정상 장면은 그대로 복원한다', t => {
  const {store,doc,dir}=setup(t);
  const score=doc.pages[0].items[0];
  delete score.crop;
  delete score.angle;
  score.x=-10;
  doc.pages[0].items.push(
    {id:'dot',kind:'pen',parentId:'score',anchor:{x:3,y:4},points:[[0,0]],opacity:0,size:2},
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

for (const kind of ['song','source','arrangement']) {
  test('휴지통의 '+kind+' 영구삭제 후 콘티·초안·이전 버전 재사용 및 백업이 독립적이다',t=>{
    const {store,doc,assetId,dir}=setup(t);
    store.saveService(doc);
    const draft={...doc,id:'draft'};
    store.saveDraft(draft);
    const target={kind,songId:'s1',assetId,arrangementId:'a1'};
    assert.throws(()=>store.purgeTrash(target));
    if(kind==='song')store.updateSong('s1',{deleted:true});
    if(kind==='source')store.updateSource('s1',assetId,{deleted:true});
    if(kind==='arrangement')store.updateArrangement('a1',{deleted:true});
    store.purgeTrash(target);
    assert.deepEqual(store.loadDraft(),draft);
    assert.deepEqual(store.service('w1'),doc);
    const recoveredDraft=store.saveService(draft);
    const saved=store.saveService(doc);
    assert.deepEqual(store.saveService(doc),saved);
    const songs=store.list().songs;
    assert.equal(songs.length,1);
    assert.equal(songs[0].sources[0].assetId,assetId);
    assert.ok(songs[0].arrangements.every(a=>a.id!=='a1'));
    for (const snapshot of [recoveredDraft,saved]) {
      assert.ok(songs[0].arrangements.some(a=>a.headVersionId===snapshot.entries[0].versionId));
    }
    assert.throws(()=>store.saveService({...doc,entries:[{...doc.entries[0],songId:'wrong'}]}));
    const backup=join(dir,'backup.sqlite'),targetFile=join(dir,'restored.sqlite');
    store.backup(backup);
    Store.restoreTo(backup,targetFile);
    const restored=new Store(targetFile);
    try{
      assert.deepEqual(restored.service('w1'),saved);
      assert.deepEqual(restored.asset(assetId).bytes,png);
      assert.deepEqual(restored.list(),store.list());
    }finally{restored.close();}
  });
}
test('휴지통을 비우면 공유 원본과 현재 항목은 남고 참조 없는 삭제 원본만 사라진다',t=>{
  const {store,doc,assetId}=setup(t);
  store.saveService(doc);
  const other=structuredClone(doc);
  other.id='w2';
  Object.assign(other.entries[0],{songId:'s2',arrangementId:'a2',versionId:'v2',title:'둘째 곡'});
  store.saveService(other);
  const uniqueAsset=store.putAsset(jpeg,'image/jpeg').id;
  const unique=structuredClone(doc);
  unique.id='w3';
  Object.assign(unique.entries[0],{songId:'s3',arrangementId:'a3',versionId:'v3',title:'셋째 곡',assetId:uniqueAsset});
  unique.pages[0].items[0].assetId=uniqueAsset;
  store.saveService(unique);
  for(const [service,song] of [['w1','s1'],['w3','s3']]){
    store.deleteService(service);
    store.updateSong(song,{deleted:true});
  }
  store.emptyTrash();
  assert.deepEqual(store.list().songs.map(s=>s.id),['s2']);
  assert.deepEqual(store.asset(assetId).bytes,png);
  assert.throws(()=>store.asset(uniqueAsset));
  assert.throws(()=>store.saveService(unique),/원본을 찾을 수 없습니다/);
  assert.equal(store.service(unique.id),null);
});

test('이전 형식의 백업 복원 및 열기는 편곡·이력을 보존한 채 삭제 기능을 지원한다',t=>{
  const {store,dir,doc}=setup(t);
  store.saveService(doc);
  const backup=join(dir,'v1.sqlite'),target=join(dir,'restored.sqlite');
  store.backup(backup);
  const db=new DatabaseSync(backup);
  db.exec('DROP TABLE IF EXISTS pending_imports; DROP TABLE IF EXISTS retired_versions; DROP TABLE IF EXISTS book_folders; DROP TABLE IF EXISTS retired_score_assets; DROP TABLE IF EXISTS format_presets; PRAGMA user_version=1');
  db.close();
  Store.restoreTo(backup,target);
  const restored=new Store(target);
  try{
    assert.deepEqual(restored.listFolders(),[]);
    assert.deepEqual(restored.list(),store.list());
    restored.updateSong('s1',{deleted:true});
    restored.emptyTrash();
    assert.deepEqual(restored.list().songs,[]);
    assert.deepEqual(restored.service(doc.id),doc);
  }finally{restored.close();}
});

test('버전 2 라이브러리는 저장 문서와 초안의 JSON과 해시를 그대로 두고 폴더를 추가한다', t => {
  const {store,dir,doc} = setup(t);
  const legacy=join(dir,'v2.sqlite'), target=join(dir,'v2-restored.sqlite');
  store.saveService(doc);
  const draft={...doc,id:'draft'};
  store.saveDraft(draft);
  store.backup(legacy);
  const db=new DatabaseSync(legacy);
  const documents=sqlite=>['services','draft'].map(table=>sqlite.prepare(`SELECT document,digest FROM ${table}`).get());
  let previous;
  try {
    db.exec('DROP TABLE IF EXISTS book_folders; DROP TABLE IF EXISTS retired_score_assets; DROP TABLE IF EXISTS format_presets; PRAGMA user_version=2');
    previous=documents(db);
  } finally { db.close(); }

  Store.restoreTo(legacy,target);
  const restored=new Store(target);
  try {
    assert.deepEqual(restored.listFolders(),[]);
    assert.deepEqual(restored.service(doc.id),doc);
    assert.deepEqual(restored.loadDraft(),draft);
    restored.createFolder('다음 주');
  } finally { restored.close(); }
  const upgraded=new DatabaseSync(target,{readOnly:true});
  try {
    assert.equal(upgraded.prepare('PRAGMA user_version').get().user_version,5);
    assert.deepEqual(documents(upgraded),previous);
  } finally { upgraded.close(); }
});

test('저장 문서가 없는 이전 백업을 복원해 빈 폴더를 만들 수 있다', t => {
  const {store,dir} = setup(t);
  const backup=join(dir,'empty-v2.sqlite'),target=join(dir,'empty-restored.sqlite');
  store.backup(backup);
  const db=new DatabaseSync(backup);
  try { db.exec('DROP TABLE IF EXISTS book_folders; DROP TABLE IF EXISTS retired_score_assets; DROP TABLE IF EXISTS format_presets; PRAGMA user_version=2'); }
  finally { db.close(); }
  Store.restoreTo(backup,target);
  const restored=new Store(target);
  try {
    assert.deepEqual(restored.list(),{songs:[],services:[],retiredVersionIds:[]});
    assert.deepEqual(restored.listFolders(),[]);
    const folder=restored.createFolder('새 폴더');
    assert.deepEqual(restored.listFolders(),[folder]);
  } finally { restored.close(); }
});

test('버전 3 백업의 기존 곡과 폴더를 복원하고 구형 문서의 잘못 연결된 원본은 거절한다',t=>{
  const {store,doc,dir}=setup(t);
  doc.folderId=store.createFolder('연습').id;
  store.saveService(doc);
  const extra=store.putAsset(jpeg,'image/jpeg','insert').id;
  const backup=join(dir,'v3.db'),restoredPath=join(dir,'from-v3.db');
  store.backup(backup);
  const db=new DatabaseSync(backup);
  try {
    db.exec('DROP TABLE IF EXISTS retired_score_assets; DROP TABLE IF EXISTS format_presets; PRAGMA user_version=3');
    Store.restoreTo(backup,restoredPath);
    const restored=new Store(restoredPath);
    try {
      assert.deepEqual(restored.service(doc.id),doc);
      assert.deepEqual(restored.listFolders(),store.listFolders());
      const mixed=structuredClone(doc);
      mixed.pages[0].items[0].assetId=extra;
      restored.saveDraft(mixed);
      assert.deepEqual(restored.loadDraft(),mixed);
      const document=JSON.stringify(mixed);
      db.prepare('UPDATE services SET document=?,digest=?').run(document,createHash('sha256').update(document).digest('hex'));
    } finally {restored.close();}
  } finally {db.close();}
  assert.throws(()=>Store.restoreTo(backup,join(dir,'invalid-v3.db')));
});

test('편곡 조를 바꾸면 선택한 편곡에만 새 버전을 남기고 원본 조와 과거 기록을 보존한다',t=>{
  const {store,doc,assetId}=setup(t);
  store.saveService(doc);
  const sibling=store.duplicateArrangement('a1');
  store.updateSource('s1',assetId,{originalKey:''});
  store.updateArrangement('a1',{label:'반주',key:'G'});
  store.updateArrangement('a1',{label:'반주',key:'G'});
  const [song]=store.list().songs;
  assert.equal(song.sources[0].originalKey,'');
  assert.deepEqual(song.arrangements.find(a=>a.id===sibling).versions.map(v=>v.entry.key),['D']);
  const arrangement=song.arrangements.find(a=>a.id==='a1');
  assert.equal(arrangement.label,'반주');
  assert.deepEqual(arrangement.versions.map(v=>v.entry.key),['G','D']);
  assert.deepEqual(arrangement.versions[0].pages,doc.pages);
  assert.deepEqual(store.service(doc.id),doc);
});

test('영구삭제한 곡에 연결됐던 신규 원본은 초안 저장 시 별개의 곡으로 등록한다',t=>{
  const {store,doc,dir}=setup(t);
  store.saveService(doc);
  const pending=structuredClone(doc);
  pending.id='pending';
  const assetId=store.putAsset(jpeg,'image/jpeg').id;
  Object.assign(pending.entries[0],{assetId,arrangementId:'a2',versionId:'v2'});
  pending.pages[0].items[0].assetId=assetId;
  store.saveDraft(pending);
  store.updateSong('s1',{deleted:true});
  store.emptyTrash();
  const saved=store.saveService(pending);
  const [registered]=store.list().songs;
  assert.notEqual(registered.id,'s1');
  assert.equal(registered.id,saved.entries[0].songId);
  assert.deepEqual(store.service('pending'),saved);
  assert.deepEqual(saved.pages,pending.pages);
  store.backup(join(dir,'pending.sqlite'));
});

for (const change of ['콘티 삭제','콘티 덮어쓰기','초안 삭제','초안 교체','콘티 저장으로 초안 정리']) {
  test(change+' 후 마지막 참조가 사라진 영구삭제 원본은 백업에서도 제외한다',t=>{
    const {store,doc,assetId,dir}=setup(t);
    const fresh=store.putAsset(jpeg,'image/jpeg').id;
    store.saveService(doc);
    store.saveDraft({...doc,id:'draft'});
    store.updateSong('s1',{deleted:true});
    store.emptyTrash();
    const blank={...doc,entries:[],pages:[]};
    if(change.startsWith('콘티 ') && !change.includes('초안')) {
      store.saveDraft(null);
      assert.deepEqual(store.asset(assetId).bytes,png);
      if(change==='콘티 삭제')store.deleteService(doc.id);
      else store.saveService(blank);
    } else {
      store.deleteService(doc.id);
      assert.deepEqual(store.asset(assetId).bytes,png);
      if(change==='초안 삭제')store.saveDraft(null);
      else if(change==='초안 교체')store.saveDraft({...blank,id:'new'});
      else store.saveService({...blank,id:'draft'});
    }
    assert.throws(()=>store.asset(assetId),/원본을 찾을 수 없습니다/);
    assert.deepEqual(store.asset(fresh).bytes,jpeg);
    const backup=join(dir,'after-cleanup.sqlite');
    store.backup(backup);
    const db=new DatabaseSync(backup,{readOnly:true});
    try {assert.equal(db.prepare('SELECT 1 FROM assets WHERE id=?').get(assetId),undefined);}
    finally {db.close();}
  });
}

test('동일 원본을 새로 가져오는 동안 과거 초안·콘티를 지워도 새 편곡 등록을 마친다',t=>{
  const {store,doc,assetId}=setup(t);
  store.saveService(doc);
  store.updateSong('s1',{deleted:true});
  store.emptyTrash();
  const fresh=structuredClone(doc);
  Object.assign(fresh.entries[0],{songId:'s2',versionId:'v2',arrangementId:'a2'});
  fresh.id='w2';
  assert.deepEqual(store.putAsset(png,'image/png','v2'),{id:assetId,duplicate:true});
  store.saveDraft(doc);
  store.deleteService(doc.id);
  assert.deepEqual(store.asset(assetId).bytes,png);
  store.saveDraft(fresh);
  store.saveService(fresh);
  assert.deepEqual(store.list().songs.map(s=>s.id),['s2']);
  store.updateSong('s2',{deleted:true});
  store.emptyTrash();
  store.deleteService(fresh.id);
  assert.throws(()=>store.asset(assetId));
});

test('다른 DB 연결에서 같은 파일을 다시 가져오면 이전 이력 삭제와 가져오기 취소를 구분한다',t=>{
  const {store,file,doc,assetId}=setup(t);
  store.saveService(doc);
  const importer=new Store(file);
  try {
    importer.putAsset(png,'image/png','first-import');
    importer.putAsset(png,'image/png','second-import');
    store.updateSong('s1',{deleted:true});
    store.emptyTrash();
    store.deleteService(doc.id);
    importer.cancelImport('first-import');
    assert.deepEqual(store.asset(assetId).bytes,png);
    importer.cancelImport('second-import');
    assert.throws(()=>store.asset(assetId));
  } finally {importer.close();}
});

test('재시작으로 끝난 가져오기를 정리하면 영구삭제한 파일과 참조 없는 새 파일을 회수한다',t=>{
  const {store,file,doc,assetId}=setup(t);
  store.saveService(doc);
  store.updateSong('s1',{deleted:true});
  store.emptyTrash();
  store.putAsset(png,'image/png');
  const fresh=store.putAsset(jpeg,'image/jpeg','new-import').id;
  store.deleteService(doc.id);
  assert.deepEqual(store.asset(assetId).bytes,png);
  const restarted=new Store(file);
  try {
    restarted.recoverImports();
    assert.throws(()=>restarted.asset(assetId));
    assert.throws(()=>restarted.asset(fresh),/원본/);
  } finally {restarted.close();}
});

test('첫 등록에서 곡명을 정규화하고 재저장과 명시적 새 버전이 원본을 공유한다', t=>{
  const {store,doc,assetId,file}=setup(t);
  doc.entries[0].title='첫  곡 ABC';
  store.saveService(doc);
  const other=structuredClone(doc);
  other.id='w2';
  Object.assign(other.entries[0],{songId:'other', arrangementId:'other-a', versionId:'other-v', title:'  첫 곡 abc  '});
  const saved=store.saveService(other);
  assert.equal(saved.entries[0].songId,'s1');
  assert.deepEqual(store.saveService(other),saved);
  assert.deepEqual(store.saveService(saved),saved);
  const third=structuredClone(other);
  Object.assign(third.entries[0],{songId:'import',arrangementId:'import-a',versionId:'import-v',label:'합창',key:'',bpm:104,referenceUrl:'https://example.org/song',memo:'리허설'});
  const published=store.saveLibrary(third,'e1','new');
  assert.equal(published.entries[0].songId,'s1');
  assert.deepEqual(store.saveService(published),published);
  assert.equal(store.list().songs.length,1);
  assert.equal(store.list().songs[0].arrangements.length,3);
  assert.deepEqual(store.asset(assetId).bytes,png);
  const reader=new DatabaseSync(file,{readOnly:true});
  try { assert.equal(reader.prepare('SELECT count(*) n FROM assets').get().n,1); } finally { reader.close(); }
});

test('현재 버전만 갱신하고 다른 곡과 오래된 버전은 새 버전으로 게시한다',t=>{
  const {store,doc}=setup(t);
  store.saveService(doc);
  const edited=structuredClone(doc);
  Object.assign(edited.entries[0],{label:'예배팀',memo:'새 메모'});
  const next=store.saveLibrary(edited,'e1','update');
  assert.equal(next.entries[0].arrangementId,'a1');
  assert.equal(store.list().songs[0].arrangements[0].label,'예배팀');
  assert.deepEqual(store.service('w1'),doc);
  assert.throws(()=>store.saveLibrary(doc,'e1','update'),/새 버전/);
  edited.entries[0].title='다른 곡';
  assert.throws(()=>store.saveLibrary(edited,'e1','update'),/새 버전/);
  const created=store.saveLibrary(edited,'e1','new');
  assert.notEqual(created.entries[0].songId,'s1');
  assert.equal(store.list().songs.length,2);
});

test('직접 편집은 선택 항목의 변경 이력을 보존하고 잘못된 입력과 과거 판 갱신을 거절한다',t=>{
  const {store,doc,dir}=setup(t);
  store.saveService(doc);
  for(const patch of [{bpm:0},{bpm:'123'},{bpm:12.5},{referenceUrl:'file:///song'},{referenceUrl:'https://'},{memo:42}]) {
    assert.throws(()=>store.updateArrangement('a1',patch));
    assert.throws(()=>store.saveDraft({...doc,entries:[{...doc.entries[0],...patch}]}));
  }
  store.updateArrangement('a1',{label:'팀 A',versionId:'v1'});
  assert.throws(()=>store.updateArrangement('a1',{memo:'낡은 판',versionId:'v1'}),/새 버전/);
  const fields={key:'',bpm:70,referenceUrl:'https://example.org',memo:'합창'};
  store.updateArrangement('a1',fields);
  store.updateArrangement('a1',fields);
  const [head,first,original]=store.list().songs[0].arrangements[0].versions;
  assert.equal(head.entry.keyExplicit,true);
  assert.deepEqual([head.entry.label,first.entry.label,original.entry.label],['팀 A','팀 A','']);
  assert.deepEqual([head.entry.bpm,head.entry.referenceUrl,head.entry.memo],[70,'https://example.org','합창']);
  assert.deepEqual(head.entry.tags,['찬양']);
  assert.deepEqual(store.service(doc.id),doc);
  store.restoreVersion('a1','v1');
  assert.equal(store.list().songs[0].arrangements[0].label,'');
  store.backup(join(dir,'versions.sqlite'));
});

test('구버전의 중복 곡명은 기존 이름과 식별자를 보존해 구분하고 휴지통에서도 복원할 수 있다',t=>{
  const {store,doc,file}=setup(t);
  store.saveService(doc);
  const other=structuredClone(doc);
  other.id='w2';
  Object.assign(other.entries[0],{title:'둘째',songId:'s2',arrangementId:'a2',versionId:'v2'});
  store.saveService(other);
  const db=new DatabaseSync(file);
  try {
    db.exec("UPDATE songs SET title=' 첫  곡 ' WHERE id='s2'; INSERT INTO songs(id,title,tags) VALUES('s3','첫 곡 (2)','[]')");
  } finally { db.close(); }
  const upgraded=new Store(file);
  try {
    const songs=upgraded.list().songs;
    assert.deepEqual(songs.map(s=>s.id),['s1','s2','s3']);
    assert.equal(songs[0].title,'첫 곡');
    assert.equal(songs[2].title,'첫 곡 (2)');
    assert.equal(new Set(songs.map(s=>s.title.trim().replace(/\s+/g,' '))).size,3);
    assert.deepEqual(upgraded.service(other.id),other);
    assert.throws(()=>upgraded.updateSong('s2',{title:'첫 곡'}),/같은/);
    upgraded.updateSong('s2',{deleted:true,title:'첫 곡'});
    upgraded.updateSong('s2',{deleted:false});
    const recovered=upgraded.list().songs[1];
    assert.equal(recovered.deleted,false);
    assert.equal(recovered.title,'첫 곡 (3)');
    assert.equal(recovered.id,'s2');
  } finally { upgraded.close(); }
});

for (const kind of ['song','source','arrangement']) {
  test('휴지통에 둔 '+kind+'의 악보집 사본을 다시 등록하면 이전 버전은 숨겨진다',t=>{
    const {store,doc,assetId}=setup(t);
    store.saveService(doc);
    if(kind==='song')store.updateSong('s1',{deleted:true});
    if(kind==='source')store.updateSource('s1',assetId,{deleted:true});
    if(kind==='arrangement')store.updateArrangement('a1',{deleted:true});
    const reconnected=store.saveService(doc);
    assert.notEqual(reconnected.entries[0].arrangementId,'a1');
    assert.deepEqual(store.saveService(doc),reconnected);
    assert.deepEqual(store.saveService(reconnected),reconnected);
    const visible=store.list().songs.filter(s=>!s.deleted).flatMap(s=>s.arrangements.filter(a=>!a.deleted && s.sources.some(src=>!src.deleted && src.assetId===a.assetId)));
    assert.deepEqual(visible.map(a=>a.id),[reconnected.entries[0].arrangementId]);
    assert.equal(visible[0].versions.length,1);
  });
}

test('악보집의 실제 첫 페이지와 빈 악보집 표지를 개별 조회한다',t=>{
  const {store,doc}=setup(t);
  store.saveService(doc);
  assert.deepEqual(store.firstPage(doc.id),doc.pages[0]);
  store.saveService({...doc,id:'empty',entries:[],pages:[]});
  assert.equal(store.firstPage('empty'),null);
  assert.equal(store.firstPage('missing'),null);
});

test('옛 버전의 빈 키는 원본 키를 사용하고 새 버전에서 지운 키는 비워 둔다',async()=>{
  const {versionKey}=await import('../domain/library-metadata.mjs');
  assert.equal(versionKey({key:'',originalKey:'C'},'D'),'D');
  assert.equal(versionKey({key:'',originalKey:'C'}),'C');
  assert.equal(versionKey({key:'',originalKey:'C',keyExplicit:true},'D'),'');
  assert.equal(versionKey({key:'F',originalKey:'C'},'D'),'F');
});

test('삭제 실행 취소가 보유한 원본은 마지막 초안을 지워도 복구할 수 있다',t=>{
  const {store,doc,assetId}=setup(t);
  store.saveService(doc);
  store.saveDraft({...doc,id:'draft'});
  store.updateSong('s1',{deleted:true});
  store.emptyTrash();
  store.deleteService(doc.id);
  store.holdAsset(assetId,'undo-1');
  assert.throws(()=>store.holdAsset('누락','undo-2'));
  store.saveDraft({...doc,id:'draft',entries:[],pages:[]});
  assert.deepEqual(store.asset(assetId).bytes,png);
  store.saveDraft({...doc,id:'draft'});
  store.cancelImport('undo-1');
  assert.deepEqual(store.asset(assetId).bytes,png);
  store.saveDraft(null);
  assert.throws(()=>store.asset(assetId),/원본/);
});

test('기존 버전의 명시적 게시가 같은 원본의 다른 가져오기 보류를 해제하지 않는다',t=>{
  const {store,doc,assetId}=setup(t);
  store.saveService(doc);
  store.putAsset(png,'image/png');
  store.saveLibrary(doc,'e1','new');
  store.deleteService(doc.id);
  store.updateSong('s1',{deleted:true});
  store.emptyTrash();
  assert.deepEqual(store.asset(assetId).bytes,png);
  store.cancelImport('asset:'+assetId);
  assert.throws(()=>store.asset(assetId),/원본/);
});

const assetCount=file=>{
  const reader=new DatabaseSync(file,{readOnly:true});
  try {return reader.prepare('SELECT count(*) n FROM assets').get().n;} finally {reader.close();}
};

function songbookImport(store) {
  const entry=createEntry('새 곡','');
  entry.assetId=store.putAsset(jpeg,'image/jpeg',entry.versionId).id;
  return {id:'book',entries:[entry],pages:sourcePages(entry,[{width:110,height:220}])};
}

test('악보집에서 가져온 새 원본은 수록곡을 지우고 초안을 비우면 회수된다',t=>{
  const {store,file}=setup(t);
  const book=songbookImport(store);
  store.saveDraft(book);
  store.saveDraft({...book,entries:[],pages:[]});
  store.recoverImports();
  assert.equal(assetCount(file),0);
});

test('저장한 악보집이 참조하는 원본은 회수하지 않는다',t=>{
  const {store,file}=setup(t);
  const book=songbookImport(store);
  store.saveDraft(book);
  store.saveService(book);
  store.recoverImports();
  assert.equal(assetCount(file),1);
  assert.deepEqual(store.asset(book.entries[0].assetId).bytes,jpeg);
});

test('0.1.0에서 남은 회수 후보 표시 없는 고아 원본도 재시작 정리에서 회수한다',t=>{
  const {store,doc,file,assetId}=setup(t);
  store.saveService(doc);
  const orphan=createHash('sha256').update(jpeg).digest('hex');
  const writer=new DatabaseSync(file);
  try {writer.prepare('INSERT INTO assets VALUES(?,?,?)').run(orphan,'image/jpeg',jpeg);}
  finally {writer.close();}
  store.recoverImports();
  assert.throws(()=>store.asset(orphan),/원본을 찾을 수 없습니다/);
  assert.deepEqual(store.asset(assetId).bytes,png);
});

test('새 라이브러리의 구조는 형식 5의 기대 객체 목록과 같다',t=>{
  const {file}=setup(t);
  const reader=new DatabaseSync(file,{readOnly:true});
  try {
    const actual=reader.prepare('SELECT type,name FROM sqlite_schema').all().map(row=>row.type+':'+row.name);
    const {required,optional}=libraryObjects(5);
    assert.deepEqual(actual.toSorted(),[...required,...optional].toSorted());
  } finally {reader.close();}
});

test('백업 검증은 예상 밖 트리거·뷰·인덱스 누락을 거절한다',t=>{
  const {store,doc,dir}=setup(t);
  store.saveService(doc);
  const backup=join(dir,'schema.sqlite');
  store.backup(backup);
  for(const [name,sql] of [
    ['trigger','CREATE TRIGGER x AFTER INSERT ON versions BEGIN SELECT 1; END'],
    ['view','CREATE VIEW y AS SELECT 1'],
    ['table','CREATE TABLE extra(value TEXT)'],
    ['index','DROP INDEX preferred_per_song']
  ]){
    const bad=join(dir,name+'.sqlite'),target=join(dir,name+'-restored.sqlite');
    copyFileSync(backup,bad);
    const db=new DatabaseSync(bad);
    try {db.exec(sql);} finally {db.close();}
    assert.throws(()=>Store.restoreTo(bad,target),{message:'라이브러리 구조가 예상과 다릅니다.'},name);
    assert.equal(existsSync(target),false);
  }
  const optional=join(dir,'without-imports.sqlite');
  copyFileSync(backup,optional);
  const db=new DatabaseSync(optional);
  try {db.exec('DROP TABLE pending_imports; DROP INDEX retired_versions_by_asset');} finally {db.close();}
  Store.restoreTo(optional,join(dir,'without-imports-restored.sqlite'));
});

test('같은 내용으로 현재 버전을 업데이트하면 새 버전을 만들지 않는다',t=>{
  const {store,doc}=setup(t);
  const saved=store.saveArrangement(doc,'e1');
  const versions=()=>store.list().songs[0].arrangements.find(a=>a.id===saved.entries[0].arrangementId).versions;
  for(let i=0;i<3;i++)assert.deepEqual(store.saveVersion(saved,'e1'),saved);
  assert.equal(versions().length,1);
  const changed=structuredClone(saved);
  changed.entries[0].memo='후렴 반복';
  const updated=store.saveVersion(changed,'e1');
  assert.notEqual(updated.entries[0].versionId,saved.entries[0].versionId);
  assert.equal(versions().length,2);
});

test('곡명 비교는 제로폭 문자와 전각 문자를 무시한다',t=>{
  assert.equal(normalizeTitle('주​님'),normalizeTitle('주님'));
  assert.equal(normalizeTitle('﻿주‌‍님'),normalizeTitle('주님'));
  assert.equal(normalizeTitle('ＡＢＣ'),normalizeTitle('ABC'));
  const {store,doc}=setup(t);
  doc.entries[0].title='주님';
  store.saveService(doc);
  for(const [index,title] of ['주​님','ＡＢＣ','ABC'].entries()){
    const other=structuredClone(doc);
    other.id='w'+(index+2);
    Object.assign(other.entries[0],{songId:'s'+(index+2),arrangementId:'a'+(index+2),versionId:'v'+(index+2),title});
    store.saveService(other);
  }
  assert.deepEqual(store.list().songs.map(song=>[song.title,song.arrangements.length]),[['주님',2],['ＡＢＣ',2]]);
});

test('정규화 기준이 바뀌면 시작할 때 기존 전각·제로폭 곡명에 번호를 붙인다',t=>{
  const {store,file}=setup(t);
  const writer=new DatabaseSync(file);
  try {
    writer.exec("INSERT INTO songs(id,title,tags) VALUES('s1','주님','[]'),('s2','주​님','[]'),('s3','ABC','[]'),('s4','ＡＢＣ','[]')");
  } finally {writer.close();}
  const reopened=new Store(file);
  try {
    assert.deepEqual(reopened.list().songs.map(song=>song.title),['주님','주​님 (2)','ABC','ＡＢＣ (2)']);
  } finally {reopened.close();}
  assert.equal(store.list().songs.length,4);
});

test('NFD 폴더명은 NFC 폴더와 중복이다',t=>{
  const {store}=setup(t);
  const folder=store.createFolder('예배'.normalize('NFC'));
  const other=store.createFolder('Ｂ');
  assert.throws(()=>store.createFolder('예배'.normalize('NFD')),/같은 이름의 폴더가 있습니다/);
  assert.throws(()=>store.createFolder('예​배'),/같은 이름의 폴더가 있습니다/);
  assert.throws(()=>store.renameFolder(other.id,'예배'.normalize('NFD')),/같은 이름의 폴더가 있습니다/);
  assert.deepEqual(store.renameFolder(other.id,'b'),{id:other.id,name:'b'});
  assert.deepEqual(store.listFolders(),[folder,{id:other.id,name:'b'}]);
});

test('문서 필드 타입을 검증한다',t=>{
  const {store,doc}=setup(t);
  for(const patch of [{date:12345},{title:{}},{date:'2026-13-01x'},{date:'2026-13-01'},{time:3},{type:[]}]){
    const invalid={...doc,...patch};
    assert.throws(()=>store.saveDraft(invalid),/악보집 정보를 확인해 주세요/,JSON.stringify(patch));
    assert.throws(()=>store.saveService(invalid),/악보집 정보를 확인해 주세요/,JSON.stringify(patch));
  }
  const text=structuredClone(doc);
  text.pages[0].items.find(item=>item.kind==='text').text={a:1};
  assert.throws(()=>store.saveDraft(text),/마킹/);
  assert.throws(()=>store.saveService(text),/마킹/);
  const entry=structuredClone(doc);
  entry.entries[0].title={};
  assert.throws(()=>store.saveService(entry),/버전 정보를 확인해 주세요/);
  assert.deepEqual(store.list(),{songs:[],services:[],retiredVersionIds:[]});
  assert.equal(store.loadDraft(),null);
  const undated={...doc,date:''};
  assert.deepEqual(store.saveService(undated),undated);
});

test('구버전 라이브러리를 열면 이관 전 사본을 남긴다',t=>{
  const {store,doc,dir}=setup(t);
  store.saveService(doc);
  const folder=join(dir,'legacy'),legacy=join(folder,'라이브러리.sqlite');
  mkdirSync(folder);
  store.backup(legacy);
  const db=new DatabaseSync(legacy);
  try {db.exec('DROP TABLE retired_score_assets; DROP TABLE format_presets; PRAGMA user_version=3');} finally {db.close();}
  const copies=()=>readdirSync(folder).filter(name=>/^라이브러리\.pre-v5-.+\.sqlite$/.test(name));
  new Store(legacy).close();
  assert.equal(copies().length,1);
  const saved=new DatabaseSync(join(folder,copies()[0]),{readOnly:true});
  try {
    assert.equal(saved.prepare('PRAGMA user_version').get().user_version,3);
    assert.equal(saved.prepare('SELECT count(*) n FROM services').get().n,1);
  } finally {saved.close();}
  new Store(legacy).close();
  assert.equal(copies().length,1);
});

test('list는 이력 버전의 페이지를 포함하지 않고 version(id)로 조회한다',t=>{
  const {store,doc}=setup(t);
  store.saveService(doc);
  const copy=structuredClone(doc);
  copy.pages[0].form='B → C';
  const updated=store.saveVersion(copy,'e1');
  const [head,previous]=store.list().songs[0].arrangements[0].versions;
  assert.deepEqual(head,store.version(updated.entries[0].versionId));
  assert.equal(head.pages[0].form,'B → C');
  assert.deepEqual(previous,{id:'v1',sequence:1,entry:doc.entries[0],pageCount:1,summary:true});
  assert.deepEqual(store.version('v1'),{id:'v1',entry:doc.entries[0],pages:doc.pages});
  assert.equal(store.version('없는 버전'),null);
});

test('악보집 저장으로 만든 현재 버전을 같은 내용으로 업데이트하면 새 버전을 만들지 않는다',t=>{
  const {store,doc}=setup(t);
  const saved=store.saveService(doc);
  const versions=()=>store.list().songs[0].arrangements[0].versions;
  for(let i=0;i<3;i++){
    const updated=store.saveVersion(saved,'e1');
    assert.equal(updated.entries[0].versionId,'v1');
    assert.equal(updated.entries[0].keyExplicit,true);
  }
  assert.equal(versions().length,1);
  const changed=structuredClone(saved);
  changed.entries[0].key='E';
  store.saveVersion(changed,'e1');
  assert.deepEqual(versions().map(v=>v.entry.key),['E','D']);
});

test('재시작 일괄 회수는 초안 페이지·휴지통·이전 버전 연결이 참조하는 원본을 남긴다',t=>{
  const {store,doc}=setup(t);
  const [draftOnly,trashedVersion,trashedSource,entryOnly,orphan]=[120,130,140,150,160]
    .map(width=>store.putAsset(image(width),'image/png','hold-'+width).id);
  const book=(name,assetId)=>{
    const copy=structuredClone(doc);
    copy.id='w-'+name;
    Object.assign(copy.entries[0],{songId:'s-'+name,arrangementId:'a-'+name,versionId:'v-'+name,title:name,assetId});
    copy.pages[0].items[0].assetId=assetId;
    return copy;
  };
  for(const [name,assetId] of [['version',trashedVersion],['source',trashedSource]]){
    store.saveService(book(name,assetId));
    store.deleteService('w-'+name);
  }
  store.updateArrangement('a-version',{deleted:true});
  store.updateSource('s-source',trashedSource,{deleted:true});
  store.saveService({...book('entry',entryOnly),pages:[]});
  store.updateSong('s-entry',{deleted:true});
  store.purgeTrash({kind:'song',songId:'s-entry'});
  const score={...doc.pages[0].items[0],assetId:draftOnly};
  delete score.entryId;
  store.saveDraft({id:'draft',entries:[],pages:[{id:'page',items:[score]}]});

  store.recoverImports();
  for(const id of [draftOnly,trashedVersion,trashedSource,entryOnly])assert.ok(store.asset(id).bytes.length,id);
  assert.throws(()=>store.asset(orphan),/원본을 찾을 수 없습니다/);
});

test('악보집 삭제 되돌리기는 원본마다 보류 토큰을 두고, 되돌리기·시간 초과·재시작 뒤 토큰을 정리한다',t=>{
  const {store,file,doc,assetId}=setup(t);
  const extra=store.putAsset(jpeg,'image/jpeg','insert').id;
  // 곡에 속하지 않은 장에 놓은 원본은 라이브러리 버전에 들어가지 않아 악보집만 참조한다.
  const loose={...doc.pages[0].items[0],id:'attached',assetId:extra};
  delete loose.entryId;
  doc.pages.push({id:'p-extra',items:[loose]});
  const saved=store.saveService(doc);
  store.cancelImport('insert');
  const pendingTokens=()=>{
    const reader=new DatabaseSync(file,{readOnly:true});
    try {return reader.prepare("SELECT token FROM pending_imports WHERE token LIKE 'undo-book:%' ORDER BY token").all().map(row=>row.token);}
    finally {reader.close();}
  };
  const tokens=[...documentAssets(saved)].map(id=>'undo-book:'+saved.id+':'+id);
  assert.deepEqual([...documentAssets(saved)].sort(),[assetId,extra].sort(),'항목에만 놓은 원본도 보류 대상입니다.');
  const hold=()=>{for(const id of documentAssets(saved))store.holdAsset(id,'undo-book:'+saved.id+':'+id);};

  // 되돌리기: 저장본을 다시 쓰고 토큰을 푼 뒤에도 악보집이 원본을 참조한다.
  hold();
  store.deleteService(saved.id);
  assert.equal(store.service(saved.id),null);
  assert.deepEqual(store.asset(extra).bytes,jpeg);
  store.saveService(saved);
  for(const token of tokens)store.cancelImport(token);
  assert.deepEqual(pendingTokens(),[]);
  assert.deepEqual(store.service(saved.id),saved);
  assert.deepEqual(store.asset(assetId).bytes,png);
  assert.deepEqual(store.asset(extra).bytes,jpeg);

  // 시간 초과: 토큰을 풀면 악보집에만 있던 원본을 회수하고 라이브러리 원본은 남긴다.
  hold();
  store.deleteService(saved.id);
  for(const token of tokens)store.cancelImport(token);
  assert.throws(()=>store.asset(extra),/원본/);
  assert.deepEqual(store.asset(assetId).bytes,png);

  // 앱이 되돌리기 알림 중에 끝나면 다음 실행의 recoverImports가 남은 토큰과 원본을 정리한다.
  const again=store.putAsset(jpeg,'image/jpeg','insert-again').id;
  const book={...saved,id:'w-restart',entries:[],pages:[{id:'page',items:[{...loose,id:'only',assetId:again}]}]};
  store.saveService(book);
  store.cancelImport('insert-again');
  for(const id of documentAssets(book))store.holdAsset(id,'undo-book:'+book.id+':'+id);
  store.deleteService(book.id);
  assert.deepEqual(pendingTokens(),['undo-book:w-restart:'+again]);
  const restarted=new Store(file);
  try {
    restarted.recoverImports();
    assert.deepEqual(pendingTokens(),[]);
    assert.throws(()=>restarted.asset(again),/원본/);
  } finally {restarted.close();}
});

test('더 새 스키마 버전의 라이브러리는 업데이트 안내 문구로 거부한다', t => {
  const dir = mkdtempSync(join(tmpdir(), 'scorefolio-newer-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'library.sqlite');
  new Store(file).close();
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA user_version=6');
  raw.close();
  assert.throws(() => new Store(file), {message: newerLibraryMessage});
  const check = new DatabaseSync(file, {readOnly: true});
  try { assert.equal(check.prepare('PRAGMA user_version').get().user_version, 6); } finally { check.close(); }
});

test('ScoreFolio가 아닌 DB는 지금 문구를 유지한다', t => {
  const dir = mkdtempSync(join(tmpdir(), 'scorefolio-foreign-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'other.sqlite');
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA application_id=12345; PRAGMA user_version=5');
  raw.close();
  assert.throws(() => new Store(file), {message: '지원하는 ScoreFolio 라이브러리 형식이 아닙니다.'});
});
