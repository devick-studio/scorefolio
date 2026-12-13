import assert from 'node:assert/strict';
import test from 'node:test';
import {applySavedEntries,defaultChoice,entryRegistration,isReconfirm,keepChoices,libraryActions,pendingRows,registrationBadge,restoreEntries,saveSummary} from '../ui/save-state.mjs';
import {reconfirmSaveMessage} from '../domain/store-document.mjs';

test('등록으로 확정된 원곡 키와 저장 중 직접 바꾼 키를 모두 보존한다',()=>{
  const snapshot={entries:[{id:'e',versionId:'draft',key:'',originalKey:'G'}]};
  const saved={entries:[{...snapshot.entries[0],versionId:'v',key:'G',keyExplicit:true}]};
  const target=structuredClone(snapshot);
  applySavedEntries(target,snapshot,saved);
  assert.deepEqual(target,saved);
  const edited=structuredClone(snapshot);
  edited.entries[0].key='A';
  applySavedEntries(edited,snapshot,saved);
  assert.equal(edited.entries[0].key,'A');
});

test('저장소가 재확인을 요구할 때에만 선택 창을 다시 연다',()=>{
  assert.ok(isReconfirm(new Error(reconfirmSaveMessage+' 대상 없음')));
  assert.ok(!isReconfirm(new Error('저장 실패')));
});

const song=(extra={})=>({id:'s',title:'은혜',deleted:false,sources:[{assetId:'a',originalKey:'C',deleted:false}],
  arrangements:[{id:'r',assetId:'a',label:'',preferred:true,deleted:false,versions:[{id:'v'},{id:'v0'}]}],...extra});
const linked={id:'e',title:'은혜',songId:'s',arrangementId:'r',versionId:'v0',assetId:'a'};

test('수록곡의 라이브러리 상태를 연결·전용·끊김·미정으로 가른다',()=>{
  assert.equal(entryRegistration(linked,[song()]).state,'linked');
  assert.equal(entryRegistration({...linked,versionId:'없음'},[song()]).state,'broken');
  assert.equal(entryRegistration({id:'x',title:'새 곡',songId:'tmp',arrangementId:'a',versionId:'v',assetId:'z'},[song()]).state,'pending');
  assert.equal(entryRegistration({id:'x',title:'안내',assetId:'z',bookOnly:true},[song()]).state,'bookOnly');
  const reasons=[[{deleted:true},'곡이 휴지통에 있습니다.'],
    [{arrangements:[{...song().arrangements[0],deleted:true}]},'버전이 휴지통에 있습니다.'],
    [{sources:[{assetId:'a',originalKey:'C',deleted:true}]},'원본이 휴지통에 있습니다.']];
  for(const [patch,reason] of reasons)assert.deepEqual(entryRegistration(linked,[song(patch)]),{state:'broken',reason});
  assert.equal(entryRegistration({...linked,assetId:'다른 원본'},[song()]).state,'broken');
});

test('곡 목록 표시는 연결된 곡에는 붙이지 않는다',()=>{
  assert.equal(registrationBadge(linked,[song()]),null);
  assert.deepEqual(registrationBadge({id:'x',assetId:'z',bookOnly:true},[]),{state:'bookOnly',text:'악보집 전용',reason:undefined});
  assert.equal(registrationBadge({id:'x',songId:'q',assetId:'z'},[]).text,'등록 미정');
  assert.equal(registrationBadge({...linked,versionId:'없음'},[song()]).text,'연결 끊김');
});

test('저장 전 확인 대상은 새로 만든 곡과 끊긴 곡만이고 기존 곡 수정은 대상이 늘지 않는다',()=>{
  const fresh={id:'n',title:'새 아침',songId:'t1',arrangementId:'t2',versionId:'t3',assetId:'z'};
  const book={id:'b',entries:[linked,fresh,{id:'o',title:'안내',assetId:'q',bookOnly:true}],pages:[]};
  assert.deepEqual(pendingRows(book,[song()]).map(row=>row.entry.id),['n']);
  const edited={...book,entries:[{...linked,key:'G',memo:'바뀜'},book.entries[2]]};
  assert.deepEqual(pendingRows(edited,[song()]),[]);
});

test('추천은 이름이 완전히 같은 활성 곡의 새 버전, 없으면 새 곡이며 끊긴 연결은 악보집에만 저장이다',()=>{
  assert.deepEqual(defaultChoice({entry:{id:'a',title:'  은혜 ',label:'G키'},state:'pending'},[song()]),{mode:'version',songId:'s',label:'G키'});
  assert.deepEqual(defaultChoice({entry:{id:'a',title:'새 아침'},state:'pending'},[song()]),{mode:'new',title:'새 아침',label:''});
  assert.deepEqual(defaultChoice({entry:{id:'a',title:'은혜'},state:'pending'},[song({deleted:true})]),{mode:'new',title:'은혜',label:''});
  assert.deepEqual(defaultChoice({entry:{id:'a',title:'은혜'},state:'broken'},[song()]),{mode:'bookOnly'});
});

test('저장 결과 요약은 새 곡의 첫 버전을 중복 집계하지 않는다',()=>{
  const rows=['1','2','3','4','5'].map(id=>({entry:{id,title:id==='2'?'새 곡':'곡'+id}}));
  rows[3].entry.title='새 곡';
  const choices={1:{mode:'new'},2:{mode:'new'},3:{mode:'version',songId:'s'},4:{mode:'new',title:' 새 곡 '},5:{mode:'bookOnly'}};
  assert.equal(saveSummary(rows,choices),'새 곡 2 · 새 버전 2 · 악보집 전용 1');
  assert.equal(saveSummary(rows,{}),'');
});

test('삭제 되돌리기는 모든 수록곡에 keep 선택을 준다',()=>{
  assert.deepEqual(keepChoices({entries:[{id:'a'},{id:'b'}]}),{a:{mode:'keep'},b:{mode:'keep'}});
});

test('영구 삭제로 퇴역한 연결은 곡 자체가 사라졌어도 끊김으로 구별한다',()=>{
  const gone={id:'g',title:'사라진 곡',songId:'x',arrangementId:'y',versionId:'v-gone',assetId:'z'};
  assert.equal(entryRegistration(gone,[song()]).state,'pending');
  assert.equal(entryRegistration(gone,[song()],[]).state,'pending');
  assert.deepEqual(entryRegistration(gone,[song()],['v-gone']),{state:'broken',reason:'곡이 영구 삭제되었습니다.'});
  assert.deepEqual(entryRegistration(gone,[song()],new Set(['v-gone'])).state,'broken');
  assert.equal(registrationBadge(gone,[song()],['v-gone']).text,'연결 끊김');
  const book={id:'b',entries:[gone],pages:[]};
  assert.deepEqual(pendingRows(book,[song()],['v-gone']).map(row=>row.state),['broken']);
  assert.deepEqual(defaultChoice(pendingRows(book,[song()],['v-gone'])[0],[song()]),{mode:'bookOnly'});
  // 전용 곡과 활성 연결은 퇴역 기록과 무관하다.
  assert.equal(entryRegistration({...linked,versionId:'v0'},[song()],['v0']).state,'linked');
  assert.equal(entryRegistration({id:'x',assetId:'z',bookOnly:true},[],['v0']).state,'bookOnly');
});

test('곡 메뉴가 제공하는 라이브러리 동작은 등록 상태와 대상 곡에 따른다',()=>{
  const fresh={id:'n',title:'새 곡',songId:'t',arrangementId:'t',versionId:'t',assetId:'z'};
  // 목록의 첫 버전이 최신이다. 최신이 아닌 버전에는 업데이트를 줄 수 없다.
  assert.deepEqual(libraryActions({...linked,versionId:'v'},[song()]),['update','version']);
  assert.deepEqual(libraryActions(linked,[song()]),['version']);
  assert.deepEqual(libraryActions(linked,[song({arrangements:[{...song().arrangements[0],headVersionId:'v0'}]})]),['update','version']);
  assert.deepEqual(libraryActions(fresh,[song()]),['new','version']);
  assert.deepEqual(libraryActions({id:'o',assetId:'z',bookOnly:true},[song()]),['new','version']);
  assert.deepEqual(libraryActions(fresh,[]),['new']);
  assert.deepEqual(libraryActions(fresh,[song({deleted:true})]),['new']);
  assert.deepEqual(libraryActions({...linked,versionId:'없음'},[song()]),['new','version']);
});

test('삭제 되돌리기 같은 실행 취소는 저장과 즉시 등록으로 확정된 연결을 되돌리지 않는다',()=>{
  const pending={id:'p',title:'미정',songId:'t',arrangementId:'t',versionId:'t',assetId:'z'};
  const confirmed={...pending,songId:'S',arrangementId:'R',versionId:'V',keyExplicit:true};
  const swappedOld={...linked,versionId:'v0'},swappedNew={...linked,versionId:'v'};
  // 버전 교체를 되돌리면 교체한 곡만 이전 버전으로 돌아가고 나머지는 확정된 상태를 유지한다.
  const restored=restoreEntries([swappedOld,pending],[swappedNew,confirmed],'e');
  assert.deepEqual(restored,[swappedOld,confirmed]);
  assert.equal(restored[1],confirmed);
  // 되돌릴 곡이 현재 문서에 없으면 이전 사본을 그대로 쓴다.
  assert.deepEqual(restoreEntries([swappedOld,pending],[swappedNew],'e'),[swappedOld,pending]);
});

test('저장 중에 제거한 곡의 되돌리기 사본에도 확정된 연결을 반영하되 이미 바뀐 곡은 건드리지 않는다',()=>{
  const pending={id:'p',title:'미정',songId:'t',arrangementId:'t',versionId:'t',assetId:'z'};
  const snapshot={entries:[structuredClone(pending)]};
  const saved={entries:[{...pending,songId:'S',arrangementId:'R',versionId:'V',keyExplicit:true}]};
  const removed=structuredClone(pending);
  applySavedEntries({entries:[removed]},snapshot,saved);
  assert.deepEqual(removed,saved.entries[0]);
  const changedMeanwhile={...structuredClone(pending),versionId:'다른'};
  applySavedEntries({entries:[changedMeanwhile]},snapshot,saved);
  assert.equal(changedMeanwhile.songId,'t');
});
