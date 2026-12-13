import {applyFormat,captureSource,convertFormat} from '../domain/format.mjs';
import {createFormatControls} from './format-controls.mjs';
import {newService,defaultPlacement,refreshFormatValues,defaultServiceTitle,titleHasDate,bookLabels,serviceDisplayName,servicePdfName,createCover,pageHasEntry,createEntry,sourcePages,combinedSourcePages,sortFilesByName,importOwner,pageImportTarget,pageImportIndex,prepareImportedPages,preparePageInsertion,emptyPage,attachVersion,replaceEntryVersion,entryMatchesVersion,duplicateService,clonePage,applyForm,fitDefaultScoreBelowHeader,applyBookHeader,pageHeaderSettings,setBookHeader,setPageHeader,setHeaderCustom,headerState,restoreHeaderState} from '../domain/document.mjs';
import {documentAssets} from '../domain/store-document.mjs';
import {A4,FONTS,pageLabels,DEFAULT_HEADER_LAYOUT,alignHeaderLayout,bookPageLayout,clampHeaderLayout} from '../domain/geometry.mjs';
import {headerMeasure,textLayout,measureMarkText,pageHeaderBox,pagePlacementArea,prepareHeaderFont,renderPage} from './scene.mjs';
import {liftIntoPage} from '../domain/editor.mjs';
import {alignCommands,mountEditor} from './editor.mjs';
import {editorIcon} from './editor-icons.mjs';
import {enableArrowInput} from './arrow-input.mjs';
import {PageSequence} from '../domain/page-sequence.mjs';
import {mountPageList} from './page-list.mjs';
import {mountEntryList} from './entry-list.mjs';
import {headerStyleFields} from './header-styles.mjs';
import {chooseImportGrouping,readImportFile} from './import-files.mjs';
import {openChordPanel} from './chord-panel.mjs';
import {createSongbooks} from './songbooks.mjs';
import {versionKey} from '../domain/library-metadata.mjs';
import {arrangementsFor,createLibrary,versionName} from './library.mjs';
import {pickEntryVersion} from './entry-version-picker.mjs';
import {dialogError,openEntrySettings} from './version-settings.mjs';
import {mountAppUpdate} from './app-update.mjs';
import {createDocumentSession} from './document-session.mjs';
import {applySavedEntries,entryRegistration,isReconfirm,keepChoices,libraryActions,registrationBadge,restoreEntries} from './save-state.mjs';
import {askSaveChoices} from './save-choices.mjs';
import {applyStoredTheme,mountCommands,mountWorkspace} from './workspace.mjs';
import {openSongPicker} from './song-picker.mjs';
import {openBookPreview} from './book-preview.mjs';
import {openPdfLayoutSettings,readPdfLayout} from './pdf-layout.mjs';
import {showMissingGlyphs} from './missing-glyphs.mjs';
import {$,el,button,field,row,dialog,closeDialog,tags,status,handle,isActionPending,isCommandBusy,lockCommand,setCommandBusy,
  confirmDialog,dismissConfirmDialog,onModalClose,undoNotice,hasUndoNotice,runUndoNotice,dismissUndoNotice} from './controls.mjs';

const api=window.folio;
applyStoredTheme();
// doc은 session.doc의 화면용 참조이며 session.setDoc의 onDocument 콜백에서만 바꾼다.
let catalog={songs:[],services:[],folders:[]}, doc=null,pageId=null,entryId=null,view='service';
let editingService=false,returnToEditor=false;
let libraryOperationActive=false;
let bookListScroll=0,propertiesPage;
const layout=mountWorkspace();
const currentPage=()=>doc?.pages.find(p=>p.id===pageId);
const currentEntry=()=>doc?.entries.find(e=>e.id===entryId);
const sequence=new PageSequence();
const entryList=mountEntryList($('entries'),{onSelect:selectEntry,onRename:renameEntry,onSettings:entrySettings,
  onMove:moveEntry,onRemove:removeEntry,onUndo:undoDocument,onSwitch:chooseVersion,
  canMovePages:()=>songPagesToMove().length>0,onMovePages:movePagesToEntry,
  canSwitch:entry=>arrangementsFor(activeSong(entry)).some(group=>group.headVersionId!==entry.versionId),
  entryStatus:entry=>registrationBadge(entry,catalog.songs,retiredVersions(),versionName),
  libraryActions:entry=>libraryActions(entry,catalog.songs,retiredVersions()),onLibrary:entryLibrary});
const focusEntry=id=>entryList.focus(id);
// 영구 삭제한 곡의 연결(퇴역한 버전 ID). 목록이 바뀔 때만 집합을 다시 만든다.
let retiredList,retiredSet=new Set();
function retiredVersions(){
  if(retiredList!==catalog.retiredVersionIds){
    retiredList=catalog.retiredVersionIds;
    retiredSet=new Set(retiredList??[]);
  }
  return retiredSet;
}
let documentUndo,pendingEntryHold;
const getAsset=id=>api.asset(id);
const pageList=mountPageList($('pages'),{sequence,getAsset,onError:status,
  onSelect(id,event){
    editor.flush();layout.showProperties('page',{open:false});sequence.select(id,event);
    pageId=sequence.pageId;entryId=sequence.entryId;drawOutline();drawPage();
  },onContext(id){
    if(id===pageId&&sequence.selected.has(id))return;
    editor.flush();sequence.context(id);
    pageId=sequence.pageId;entryId=sequence.entryId;drawSelection();drawPage();
  },onAction:editSequence,insertPage:addBlankPage,managePages:pageActions,
  canMovePages:()=>songPagesToMove().length>0,onMovePages:movePagesToEntry});
function editSequence(action){
  editor.flush();
  if(action()){
    pageId=sequence.pageId;entryId=sequence.entryId;changed();drawOutline();drawPage();
  }
  pageList.focus();
}
function pageChanged(page){
  const i=doc?.pages.findIndex(p=>p.id===page.id)??-1;
  if(i<0)return;
  const before=doc.pages[i];
  doc.pages[i]=page;pageList.refreshPage(page);changed();
  if(page.id===pageId&&(before.entryId!==page.entryId||before.shared!==page.shared||
    doc.entries.some(entry=>pageHasEntry(before,entry.id)!==pageHasEntry(page,entry.id))))refreshPageIdentity();
}
const formats=createFormatControls(api);
const editor=mountEditor($('editor'),{getAsset,onStatus:status,onChange:pageChanged,
  onPageContext:pageList.openCanvasContext,
  optionsHost:$('editor-options'),viewHost:$('editor-view-controls'),
  revealOptions:()=>layout.showProperties(),activateOptions:()=>layout.showProperties('page',{open:false}),
  onDraftPage:pageChanged,canPasteScore:id=>id==null||doc?.entries.some(entry=>entry.id===id),
  formatIds:formats.selected,onFormatSelect:drawPage,onFormatChange:changeFormat,
  onHeaderEdit:part=>{enterHeaderMode();focusFormField(part);},onHeaderExit:()=>exitHeaderMode(),onHeaderHistory:direction=>headerHistory(direction),
  onHeaderLayout:layout=>changeHeader({...pageHeaderSettings(currentPage()),layout})});
// 저장이 끝나면 확정된 곡 연결·전용 표시·버전 이름이 곡 순서에 바로 보이도록 목록을 다시 그린다.
async function afterSave(){
  try{await refresh();}
  finally{
    if(editingService&&doc){
      entryList.draw(doc.entries,entryId);
      if(doc.format){updateFormatValues();drawOutline();}
    }
  }
}
const session=createDocumentSession({api,editor,status,onDocument:showDocument,onSaveState:setSaveState,onBusyChange:syncSaveControls,
  onSaved:afterSave,getSongs:()=>catalog.songs,getRetired:retiredVersions,reloadSongs:refresh,
  // 저장 중에 제거한 곡을 되돌릴 때도 방금 확정된 연결을 그대로 쓰도록 제거 사본에 반영한다.
  onConfirmed:(snapshot,saved)=>{if(documentUndo?.entry)applySavedEntries({entries:[documentUndo.entry]},snapshot,saved);}});
const {save,canReplace,setDoc}=session;
function changed(options){
  if(doc?.format)updateFormatValues();
  session.changed(options);
}
function updateFormatValues(){
  const previous=doc.pages.map(page=>page.formatValues);
  refreshFormatValues(doc);
  for(const [index,page] of doc.pages.entries()){
    if(!page.format || JSON.stringify(page.formatValues)===JSON.stringify(previous[index]))continue;
    if(!page.formatLegacy)fitScore(page);
    pageList.refreshPage(page);
    if(page.id===pageId)editor.show(page,{keepHistory:true});
  }
}
function setSaveState(message){
  const label=$('save-state');
  if(label.textContent!==message)label.textContent=message;
  label.classList.toggle('error',message==='저장 실패');
}
async function refresh({importedLibrary}={}){
  const [listing,folders]=await Promise.all([api.list(),api.listFolders()]);
  catalog={...listing,folders};
  if(doc&&editingService)entryList.refreshStatus();
  if(view==='service'&&!editingService)drawServiceHome();
  if(view==='library'){
    if(importedLibrary)library.imported(importedLibrary);
    else library.draw();
  }
}
// 편집 메뉴는 악보집을 편집할 때와, 그 밖에서는 되돌리기 알림이 있을 때 연다.
function syncEditLauncher(){
  const launcher=document.querySelector('[data-menu=edit-menu]');
  if(!editingService)launcher.disabled=!hasUndoNotice();
}
$('undo-notice').addEventListener('undochange',syncEditLauncher);
function syncSaveControls(){
  const busy=session.busy;
  $('save').disabled=busy;
  document.querySelector('[data-command=save]').disabled=busy||!editingService;
}
// 실행 취소와 내부 클립보드도 열려 있는 문서의 보조 원본을 사용할 수 있다.
let heldPageAssets=new Map();
function retainPageAssets(){
  const primary=new Map(doc.entries.map(entry=>[entry.id,entry.assetId]));
  for(const page of doc.pages)for(const item of page.items){
    if(item.kind!=='score'||item.assetId===primary.get(item.entryId)||heldPageAssets.has(item.assetId))continue;
    const token=crypto.randomUUID();
    heldPageAssets.set(item.assetId,token);
    const holds=heldPageAssets;
    const hold=api.holdAsset(item.assetId,token).catch(error=>{
      holds.delete(item.assetId);status('편집용 원본 보관 실패 · '+error.message,true);
    });
    session.enqueue(()=>hold);
  }
}
function showDocument(next,{draft,previous}){
  if(documentUndo&&documentUndo.doc!==next)clearDocumentUndo();
  const held=heldPageAssets;heldPageAssets=new Map();
  session.enqueue(()=>Promise.all([...held.values()].map(token=>api.cancelImport(token))))
    .catch(error=>status('편집용 원본 보관 해제 실패 · '+error.message,true));
  if(!next || next.id!==previous?.id || !next.entries.some(e=>e.id===entryId))entryId=next?.entries[0]?.id;
  if(previous!==next){layout.reset();propertiesPage=undefined;}
  refreshFormatValues(next);
  doc=next;pageId=doc?.pages[0]?.id;
  if(next){
    const saved=!draft && catalog.services.some(service=>service.id===next.id);
    setSaveState(saved?'저장됨':draft?'변경 사항 있음':'새 악보집');
  }
  if(doc){sequence.sync(doc,pageId,entryId,{opening:true});entryId=sequence.entryId;}
  $('metadata').replaceChildren();
  navigate('service',{edit:true});
  if(next)$('service-view').scrollTop=0;
}
function navigate(name,{edit=false}={}){
  editor.flush();
  if(view==='service'&&!editingService)bookListScroll=$('service-view').scrollTop;
  view=name;
  if(name==='service')returnToEditor=edit&&!!doc;
  editingService=name==='service'&&edit&&!!doc;
  const titles={service:'악보집',library:'곡 라이브러리'};
  $('heading').textContent=editingService?serviceDisplayName(doc):titles[name];
  $('heading').title=editingService?'두 번 눌러 이름 변경':'';
  const back=$('back-to-books');
  back.hidden=!editingService&&name!=='library';
  const backName=name==='library'&&returnToEditor?'악보집 편집으로 돌아가기':'악보집 목록으로';
  back.setAttribute('aria-label',backName);back.title=backName;
  for(const k of Object.keys(titles))$(k+'-view').hidden=k!==name;
  for(const button of document.querySelectorAll('[data-nav]')){
    const active=button.dataset.nav===name;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  for(const id of ['save','save-state','preview-book','document-info','document-date','page-state','editor-view-controls'])$(id).hidden=!editingService;
  $('create').hidden=name!=='service'||editingService;
  for(const b of document.querySelectorAll('[data-document-command]')){delete b.dataset.busyLock;b.disabled=!editingService;lockCommand(b);}
  syncEditLauncher();
  syncSaveControls();
  $('service-home').hidden=editingService;
  $('workspace').hidden=!editingService;
  if(editingService){
    drawService();
  }
  else if(name==='service'){
    drawServiceHome();
    $('service-view').scrollTop=bookListScroll;
  }
  if(name==='library')library.draw();
}
async function create(){
  const folderId=view==='service'&&!editingService?books.folderId:null;
  if(!await canReplace())return;
  const next=formats.initialize(newService());
  if(folderId)next.folderId=folderId;
  setDoc(next);
  if(innerWidth>=1100)layout.showProperties('document',{focus:true});
  else $('find-first').focus({preventScroll:true});
}
async function openService(id,songId){
  if(doc?.id===id){
    navigate('service',{edit:true});
  }else{
    if(!await canReplace())return;
    const target=doc,revision=session.generation;
    const record=await api.service(id);
    if(doc!==target||session.generation!==revision)return;
    if(!record){await refresh();status('악보집을 찾을 수 없습니다.',true);return;}
    setDoc(record);
  }
  if(songId){
    const entries=doc.entries.filter(item=>item.songId===songId);
    const ids=new Set(entries.map(item=>item.id));
    const page=doc.pages.find(page=>entries.some(item=>pageHasEntry(page,item.id)));
    if(page){
      const score=page.items.find(item=>item.kind==='score'&&ids.has(item.entryId));
      selectEntry(score?.entryId??page.entryId);
    }else{
      pageId=null;entryId=entries[0]?.id;
      drawSelection();drawPage();
      status('현재 편집본에 이 곡의 악보가 배치된 페이지가 없습니다.');
    }
    layout.setTab('both',{open:true});
    $('entries').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  }else $('editor').querySelector('.score-editor__viewport').focus({preventScroll:true});
}
async function showBooks(songId){
  if(!await canReplace())return;
  if(songId)books.filterSong(songId);
  navigate('service');
  $('songbooks').querySelector('input')?.focus({preventScroll:true});
}
function backToBooks(){
  if(view==='library'&&returnToEditor){
    navigate('service',{edit:true});$('editor').querySelector('.score-editor__viewport').focus({preventScroll:true});return;
  }
  return showBooks();
}
function drawServiceHome(){books.draw();}
function drawService(){
  const meta=$('metadata');
  const metadataChanged=()=>{
    $('heading').textContent=serviceDisplayName(doc);
    $('document-date').textContent=doc.date;
    changed();
  };
  $('document-date').textContent=doc.date;
  const metaField=(key,label,options)=>field(label,doc[key],{...options,oninput:value=>{doc[key]=value;metadataChanged();}});
  // 칸을 비운 채 저장해도 이름이 비지 않게, 빈 입력은 기본 이름으로 저장하고 칸은 나갈 때 채운다.
  const name=field('악보집 이름',doc.title,{oninput:value=>{doc.title=value.trim()?value:defaultServiceTitle(doc.date);metadataChanged();}});
  name.wrap.classList.add('service-name');
  name.control.setAttribute('aria-label','악보집 이름');
  name.control.required=true;
  // 이름은 필수다. 비운 채 나가면 날짜 기본 이름으로 돌아간다.
  name.control.onchange=()=>{
    if(name.control.value.trim())return;
    doc.title=name.control.value=defaultServiceTitle(doc.date);
    metadataChanged();
  };
  // 이름이 아직 기본 이름이면 날짜를 바꿀 때 이름의 날짜도 함께 바꾼다.
  const date=field('날짜',doc.date,{type:'date',oninput:value=>{
    if(doc.title===defaultServiceTitle(doc.date))doc.title=name.control.value=defaultServiceTitle(value);
    doc.date=value;metadataChanged();
  }});
  const primary=el('div',null,'metadata-primary');
  primary.append(el('h3','악보집 정보'),name.wrap,date.wrap);

  const details=el('details',null,'service-details');
  const labels=bookLabels(doc);
  details.open=meta.querySelector('details')?.open??Boolean(doc.time||doc.folderId||labels.length);
  const time=metaField('time','시간',{type:'time'});
  const folder=field('폴더','',{choices:[]});
  folder.control.id='document-folder';
  folder.wrap.firstElementChild.id='book-folder-caption';
  folder.control.setAttribute('aria-labelledby','book-folder-caption');
  folder.control.add(new Option('미분류',''));
  for(const item of catalog.folders)folder.control.add(new Option(item.name,item.id));
  folder.control.value=doc.folderId??'';
  folder.control.onchange=()=>{doc.folderId=folder.control.value||null;changed();};
  const labelField=field('라벨',labels.join(', '),{oninput:value=>{doc.labels=tags(value);metadataChanged();}});
  labelField.wrap.firstElementChild.id='book-label-caption';
  labelField.control.setAttribute('aria-labelledby','book-label-caption');
  labelField.control.placeholder='예: 연습, 어쿠스틱';
  const hint=el('small','여러 라벨은 쉼표로 구분하세요.','muted');
  hint.id='book-label-hint';labelField.control.setAttribute('aria-describedby',hint.id);
  labelField.wrap.append(hint);
  const fields=el('div',null,'service-details-fields');
  fields.append(time.wrap,folder.wrap,labelField.wrap);
  appendBookMargin(fields);
  details.append(el('summary','분류 및 추가 정보'),fields);
  meta.replaceChildren(primary,details);
  drawOutline();drawPage();
}
// 머리글이나 목록에서 그 자리에서 바꾼 이름을 열린 악보집과 속성 칸에 반영한다.
function setServiceTitle(title){
  doc.title=title;
  $('heading').textContent=serviceDisplayName(doc);
  const name=$('metadata').querySelector('.service-name input');
  if(name)name.value=title;
}
// 악보집 편집 중 머리글의 이름을 두 번 누르면 그 자리에서 고친다. Enter·바깥 클릭은 적용, Esc는 취소, 빈 이름은 적용하지 않는다.
$('heading').addEventListener('dblclick',()=>{
  const heading=$('heading');
  if(!editingService||heading.hidden)return;
  const input=el('input',null,'heading-rename');
  input.type='text';input.value=serviceDisplayName(doc);input.setAttribute('aria-label','악보집 이름');
  heading.hidden=true;heading.after(input);
  const finish=apply=>{
    input.onblur=null;input.remove();heading.hidden=false;
    const title=input.value.trim();
    if(apply&&title&&title!==serviceDisplayName(doc)){setServiceTitle(title);changed();}
  };
  input.onblur=()=>finish(true);
  input.onkeydown=event=>{
    if(event.isComposing||event.keyCode===229||!['Enter','Escape'].includes(event.key))return;
    event.preventDefault();event.stopPropagation();
    finish(event.key==='Enter');
    $('editor').querySelector('.score-editor__viewport')?.focus({preventScroll:true});
  };
  input.focus();input.select();
});
function drawOutline(){
  retainPageAssets();
  if(documentUndo&&documentUndo.doc!==doc)clearDocumentUndo();
  entryList.draw(doc.entries,entryId);
  drawSelection();
}
function drawSelection(){
  entryList.select(entryId);
  sequence.sync(doc,pageId,entryId);pageList.draw();
  $('selection-count').textContent=sequence.selected.size>1?sequence.selected.size+'페이지 선택':'';
  const active=doc.pages.findIndex(page=>page.id===pageId);
  $('page-state').textContent=(active>=0?(active+1)+' / '+doc.pages.length+'페이지 · ':'')+'A4 세로';
}
function selectEntry(id){
  editor.flush();layout.showProperties('page',{open:false});sequence.selectEntry(id);
  layout.showSongPages();
  pageId=sequence.pageId;entryId=sequence.entryId;
  drawSelection();pageList.revealCurrent();drawPage();
}
function songOnPage(page){
  const song=currentEntry();
  return page&&page.kind!=='cover'&&song&&pageHasEntry(page,song.id)?song:null;
}
function refreshPageIdentity(){
  const page=currentPage(),scope=$('form-apply-scope'),identity=$('page-identity');
  if(!page||!scope||!identity)return;
  const song=songOnPage(page);
  scope.hidden=!song;
  scope.querySelector('button').disabled=!song;
  if(song){
    const count=doc.pages.filter(item=>pageHasEntry(item,song.id)).length;
    scope.firstElementChild.textContent='곡 전체 송폼 · '+song.title+' ('+count+'페이지)';
  }
  const songs=doc.entries.filter(entry=>pageHasEntry(page,entry.id));
  const owner=doc.entries.find(entry=>entry.id===page.entryId)??(!page.shared&&songs.length===1?songs[0]:null);
  const related=songs.filter(entry=>entry!==owner);
  const scopeName=page.kind==='cover'?'악보집 표지':page.shared?'악보집 공용 페이지':owner?'페이지 소속 · '+owner.title:'악보집 페이지';
  identity.replaceChildren(el('small',scopeName,'muted'));
  if(related.length)identity.append(el('small',(owner?'함께 수록된 곡':'수록된 곡')+' · '+related.map(entry=>entry.title).join(', '),'muted'));
}
// 송폼·키 편집 모드. 위치·폭·서식·예외 전환만 모드 안에서 단계별로 되돌린다(글자는 제외).
let headerMode=false,headerDoc=null,headerUndo=[],headerRedo=[],formField=null,keyField=null;
function rememberHeader(){
  headerUndo.push(headerState(doc));
  if(headerUndo.length>50)headerUndo.shift();
  headerRedo=[];
}
function enterHeaderMode(){
  const p=currentPage();
  if(!p||p.kind==='cover')return;
  editor.flush();
  formats.selected.clear();
  headerMode=true;headerDoc=doc;headerUndo=[];headerRedo=[];
  layout.showProperties('page',{open:true});
  drawPage();
}
// 송폼 영역을 두 번 클릭해 들어오면 송폼 칸 끝으로 커서를 옮겨 바로 고치게 한다.
function focusFormField(part){
  const target=part==='key'?keyField:formField;
  if(!headerMode||!target?.isConnected)return;
  target.focus();
  target.setSelectionRange(target.value.length,target.value.length);
}
function exitHeaderMode(){
  if(!headerMode)return;
  headerMode=false;headerDoc=null;headerUndo=[];headerRedo=[];
  drawPage();
}
// 예외 페이지는 그 페이지에만, 아니면 악보집 공통값으로 표지·예외를 뺀 모든 페이지에 기록한다.
// 서식 입력은 패널을 다시 그리지 않아 색상표·입력의 포커스를 유지한다.
function changeHeader(settings,{redrawPanel=true}={}){
  editor.flush();
  const page=currentPage();
  if(!page||page.kind==='cover'||JSON.stringify(settings)===JSON.stringify(pageHeaderSettings(page)))return;
  rememberHeader();
  let pages;
  if(page.headerCustom){setPageHeader(page,settings,pageHeight());pages=[page];}
  else pages=setBookHeader(doc,page,settings);
  for(const item of pages)fitScore(item);
  changed();drawOutline();
  if(redrawPanel)drawPage();
  else{editor.show(currentPage(),{keepHistory:true});editor.setHeaderMode(headerMode);}
}
function headerHistory(direction){
  const [from,to]=direction==='undo'?[headerUndo,headerRedo]:[headerRedo,headerUndo];
  if(!from.length)return;
  editor.flush();
  to.push(headerState(doc));
  // 글자는 이력에 없으므로 되돌린 서식·블록과 현재 글자를 기준으로 기본 배치 악보를 다시 맞춘다.
  const state=from.pop(),conversion=Boolean(doc.format)!==Boolean(state.format);
  for(const page of restoreHeaderState(doc,state))if(!conversion && page.kind!=='cover' && !page.formatLegacy)fitScore(page);
  changed();drawOutline();drawPage();
}
function changeFormat(boxes){
  const p=currentPage();
  if(!p?.format || JSON.stringify(p.format)===JSON.stringify(boxes))return;
  rememberHeader();
  for(const page of applyFormat(doc,p,boxes))fitScore(page);
  changed();drawOutline();drawPage();
}
async function convertHeader(){
  const active=currentPage();
  const n=doc.pages.filter(p=>p.kind!=='cover').length;
  if(!await confirmDialog({title:'독립 배치로 전환할까요?',message:n+'쪽의 송폼과 키를 따로 편집할 수 있습니다. 기존 배치와 개별 서식은 유지됩니다. 편집 중 실행 취소로 되돌릴 수 있습니다.',confirm:'전환하기'}))return;
  const target=doc;
  const versions=new Map();
  for(const entry of doc.entries){
    const song=catalog.songs.find(item=>item.id===entry.songId);
    const listed=song?.arrangements.flatMap(a=>a.versions).find(v=>v.id===entry.versionId);
    if(listed)versions.set(entry.id,listed.summary?await api.version(listed.id):listed);
  }
  if(target!==doc || !headerMode || currentPage()!==active)return;
  rememberHeader();
  convertFormat(doc,active,headerMeasure);
  for(const page of doc.pages){
    if(!page.format || page.shared)continue;
    const scores=page.items.filter(i=>i.kind==='score');
    if(scores.length!==1)continue;
    const [score]=scores;
    const version=versions.get(score.entryId);
    const matching=version?.pages.filter(p=>p.items.some(i=>i.kind==='score' && i.assetId===score.assetId && i.sourcePage===score.sourcePage));
    if(matching?.length===1)captureSource(page,matching[0]);
    else if(!version && !retiredVersions().has(doc.entries.find(e=>e.id===score.entryId)?.versionId))
      captureSource(page,{items:[{kind:'score',...defaultPlacement(score.nativeWidth,score.nativeHeight)}]});
  }
  refreshFormatValues(doc);
  changed();drawOutline();drawPage();
}
function headerControls(p){
  if(p.format)return formats.render({page:p,doc,change:changeFormat,redraw:drawPage,exit:exitHeaderMode,
    scope:own=>{
      rememberHeader();
      setHeaderCustom(doc,p,own);
      if(!own)fitScore(p);
      changed();drawOutline();drawPage();
    }});
  const settings=pageHeaderSettings(p);
  const notice=el('p',p.headerCustom?'이 페이지만 다르게 편집 중 · 이 페이지에만 적용됩니다.'
    :'악보집 공통 서식 편집 중 · 표지와 예외 페이지를 뺀 모든 페이지에 적용됩니다.','muted');
  const own=el('input');own.type='checkbox';own.checked=Boolean(p.headerCustom);
  const ownLabel=el('label');ownLabel.append(own,' 이 페이지만 다르게');
  own.addEventListener('change',()=>{
    editor.flush();
    const page=currentPage();
    rememberHeader();
    setHeaderCustom(doc,page,own.checked);
    fitScore(page);
    changed();drawOutline();drawPage();
  });
  const styles=headerStyleFields(settings.styles,next=>changeHeader({...pageHeaderSettings(currentPage()),styles:next},{redrawPanel:false}));
  const position=(label,key)=>{
    const f=field(label,Math.round(settings.layout[key]*10)/10,{type:'number'});
    f.control.step='any';
    f.control.addEventListener('change',()=>{
      if(!Number.isFinite(f.control.valueAsNumber))return;
      const current=pageHeaderSettings(currentPage());
      changeHeader({...current,layout:{...current.layout,[key]:f.control.valueAsNumber}});
    });
    return f.wrap;
  };
  // 블록 정렬은 객체 정렬처럼 내용 영역 가장자리와 가운데를 기준으로 한다.
  const aligns=el('div',null,'row header-align');aligns.setAttribute('role','group');aligns.setAttribute('aria-label','블록 정렬');
  for(const [command,label] of alignCommands){
    const b=button('',()=>{
      const current=pageHeaderSettings(currentPage());
      changeHeader({...current,layout:alignHeaderLayout(current.layout,pageHeaderBox(currentPage(),pageHeight()).h,command,pageHeight())});
    });
    b.innerHTML=editorIcon('align-'+command);b.setAttribute('aria-label',label);b.title=label;
    aligns.append(b);
  }
  const reset=button('기본 위치로',()=>changeHeader({...pageHeaderSettings(currentPage()),layout:{...DEFAULT_HEADER_LAYOUT}}));
  return {top:[row(button('독립 배치로 전환',convertHeader,'primary'),button('편집 닫기',exitHeaderMode)),notice,ownLabel],bottom:[styles,el('h4','블록 위치'),row(position('X (pt)','x'),position('Y (pt)','y'),position('폭 (pt)','w')),aligns,row(reset)]};
}
// 악보집에 들어오는 페이지에 송폼·키 공통값을 적용하고 기본 배치 악보를 다시 맞춘다.
function admitPage(page){
  if(applyBookHeader(doc,page))fitScore(page);
}
function drawPage(){
  editor.setMargin(doc.marginMm);
  const p=currentPage(),bar=$('page-fields');bar.replaceChildren();
  if(headerMode&&(headerDoc!==doc||!p||p.kind==='cover')){headerMode=false;headerDoc=null;headerUndo=[];headerRedo=[];}
  if(p?.id!==propertiesPage){
    propertiesPage=p?.id;layout.showProperties('page',{open:false});
  }
  $('empty-start').hidden=Boolean(doc.pages.length||doc.entries.length);
  $('preview-book').disabled=!doc.pages.length;
  for(const b of document.querySelectorAll('[data-page-command]'))b.disabled=!doc.pages.length;
  document.querySelector('[data-command=importCanvas]').disabled=!p;
  if(!p)$('editor').querySelector('.score-editor__empty').textContent=doc.pages.length?'편집할 페이지를 선택하세요.':'PDF나 이미지를 여기에 놓아 새 곡을 시작하세요.';
  if(p){
    function updateHeader(page,key,value){
      page[key]=value;
      if(page.formatLegacy){
        const box=page.format.find(box=>box.field===key);
        if(box && value)box.hidden=false;
        delete page.formatLegacy;
      }
      fitScore(page);
    }
    function editHeader(key,value){
      editor.flush();updateHeader(currentPage(),key,value);changed();editor.show(currentPage());drawOutline();
    }
    const f=field('이 페이지 송폼',p.form,{multi:true,oninput:value=>editHeader('form',value)});
    f.control.rows=3;formField=f.control;
    enableArrowInput(f.control);
    const k=field('표시 키',p.key,{oninput:value=>editHeader('key',value)});
    keyField=k.control;
    const format=p.kind==='cover'?null:button('악보집 서식 편집',enterHeaderMode);
    const apply=button('곡 전체에 적용',()=>{
      editor.flush();
      const page=currentPage(),song=songOnPage(page);
      if(!song){refreshPageIdentity();return;}
      for(const item of applyForm(doc,page,song.id,f.control.value,true))updateHeader(item,'form',item.form);
      changed();drawOutline();drawPage();
    });
    const scope=el('div',null,'property-scope');scope.id='form-apply-scope';
    scope.append(el('p'),apply);
    const identity=el('div');identity.id='page-identity';
    const index=doc.pages.indexOf(p)+1;
    if(headerMode){
      const {top,bottom}=headerControls(p);
      bar.append(el('h3','서식 편집 · 페이지 '+index),...top,f.wrap,k.wrap,scope,...bottom,identity);
    }else bar.append(el('h3','페이지 · '+index),f.wrap,k.wrap,...(format?[format]:[]),scope,identity);
    refreshPageIdentity();
  }else{
    bar.append(el('p','편집할 페이지를 추가하세요.','muted'));
  }
  editor.show(p??null,{keepHistory:true});
  editor.setHeaderMode(headerMode);
}
// 실행 중인 명령별 진행 문구. 작업이 겹쳐도 각자의 문구와 잠금을 따로 유지한다.
const busyTexts=new Map();
const progressCommands={exportPdf:'export',backup:'backupRestore'};
const progressIntervalMs=1000;
let lastProgressAt=-Infinity;
// 유지 중인 오류 문구가 있으면 status가 진행 문구를 쓰지 않으므로 진행 표시도 붙이지 않는다.
function showBusy(text){status(text);if($('status').textContent===text)$('status').classList.add('busy');}
// 실행 중인 명령의 메뉴·버튼을 잠그고 상태 영역에 진행 문구를 둔다. 오류는 호출자의 오류 표시로 그대로 전달한다.
async function withBusy(command,label,action){
  if(isCommandBusy(command))throw new Error('이미 진행 중인 작업이 있습니다.');
  setCommandBusy(command,true);busyTexts.set(command,label);showBusy(label);
  try{return await action();}
  finally{
    const text=busyTexts.get(command);
    busyTexts.delete(command);setCommandBusy(command,false);
    // 이 작업의 문구가 보이고 있을 때만 지우고, 아직 진행 중인 다른 작업이 있으면 그 문구를 다시 보인다.
    if($('status').textContent===text){
      const other=[...busyTexts.values()].at(-1);
      if(other===undefined)status('');else showBusy(other);
    }
    // 작업 중 다른 문구로 바뀐 상태에 진행 표시가 남지 않도록 마지막 작업이 끝나면 뗀다.
    if(!busyTexts.size)$('status').classList.remove('busy');
  }
}
api.onProgress(({task,done,total})=>{
  const command=progressCommands[task];
  if(!busyTexts.has(command))return;
  const text=task==='exportPdf'?`PDF 만드는 중… ${done} / ${total}페이지`:'백업 확인 중…';
  busyTexts.set(command,text);
  // 진행 이벤트마다 aria-live 영역을 바꾸면 낭독이 쏟아지므로 마지막 갱신 뒤 1초가 지났거나 끝났을 때만 보인다.
  const now=performance.now();
  if(done!==total&&now-lastProgressAt<progressIntervalMs)return;
  lastProgressAt=now;
  // 다른 작업의 오류 문구는 진행 문구로 덮지 않는다.
  if(!$('status').classList.contains('error'))showBusy(text);
});
// fromSongbook은 내보낸 페이지가 열려 있는 악보집의 페이지일 때만 참이다. 그때만 누락 글자 위치에서 해당 페이지를 열 수 있다.
async function exportPages(pages,name,marginMm=0,fromSongbook=false){
  editor.flush();
  const pdfLayout=readPdfLayout();
  const result=await withBusy('export','PDF 만드는 중…',()=>api.exportPdf(pages,name,marginMm,pdfLayout));
  if(!result)return;
  if(!result.missingGlyphs.length)return status(pdfLayout==='spread'?'PDF 내보내기 완료 · 두 쪽씩':'PDF 내보내기 완료');
  status('PDF를 저장했습니다. 일부 글자는 표시되지 않습니다.');
  const ids=pages.map(page=>page.id);
  showMissingGlyphs({file:result.file,missingGlyphs:result.missingGlyphs,
    songName:fromSongbook?id=>doc.entries.find(entry=>entry.id===id)?.title??'표지':()=>name,
    openPage:fromSongbook?index=>{
      if(!doc.pages.some(page=>page.id===ids[index]))return;
      editor.flush();layout.showProperties('page',{open:false});sequence.select(ids[index]);
      pageId=sequence.pageId;entryId=sequence.entryId;drawOutline();pageList.revealCurrent();drawPage();
    }:undefined});
}
function exportService(){return exportPages(doc.pages,servicePdfName(doc),doc.marginMm,true);}
async function bookPreview(){
  editor.flush();
  if(!doc.pages.length)return status('먼저 악보를 추가하세요.');
  const pages=structuredClone(doc.pages),marginMm=doc.marginMm,name=servicePdfName(doc);
  const index=Math.max(0,pages.findIndex(page=>page.id===pageId));
  await openBookPreview({pages,index,marginMm,getAsset,onExport:()=>exportPages(pages,name,marginMm,true)});
}
function chooseSong(){
  editor.flush();
  // 곡 추가 창은 추가한 뒤에도 열려 있으므로 창을 닫을 때 마지막에 추가한 곡에 초점을 둔다.
  let last;
  onModalClose(()=>{if(last&&editingService)focusEntry(last);});
  openSongPicker({songs:catalog.songs,getAsset,onAdd:async(song,a,v)=>{last=await addVersion(song,a,v,{keepDialog:true});},onImport:()=>pickFiles(null,'song',{closeOnSuccess:true}),onBlank:addBlankSong});
}
function fileDestination(mode,song,point,anchor){
  if(mode==='library')return {mode,songId:song?.id};
  if(mode==='pages'){
    editor.flush();
    return {mode,doc,view,editingService,...pageImportTarget(doc,anchor,entryId)};
  }
  const page=currentPage();
  return {mode,song,point,doc,view,editingService,pageId:page?.id,owner:importOwner(page,entryId)};
}
function checkDestination(target){
  if(target.mode==='library')return;
  if(session.discarding||target.doc!==doc||target.view!==view||target.editingService!==editingService||
    (target.mode==='page'&&(pageId!==target.pageId||!currentPage()||importOwner(currentPage(),entryId)!==target.owner))){
    throw new Error('편집 위치가 바뀌었습니다. 파일을 넣을 위치에서 다시 시도하세요.');
  }
  if(target.mode==='pages')return pageImportIndex(doc,target);
}
function replayInsertedPages(following){
  if(!following.length)return;
  const initial=new Map(following.map(page=>[page.id,JSON.stringify(page)]));
  let removed=[],order=[];
  return direction=>{
    if(direction==='undo'){
      order=doc.pages.map(page=>page.id);
      // 이후 다른 페이지에서 고친 내용은 원래 페이지의 실행 취소로 지우지 않는다.
      removed=doc.pages.filter(page=>initial.has(page.id)&&JSON.stringify(page)===initial.get(page.id));
      const ids=new Set(removed.map(page=>page.id));
      doc.pages=doc.pages.filter(page=>!ids.has(page.id));
    }else{
      for(const page of removed)restorePosition(doc.pages,page,order);
    }
    drawSelection();
  };
}
async function importFiles(files,target){
  if(!files.length)return;
  const toLibrary=target.mode==='library';
  checkDestination(target);
  status('악보를 가져오는 중…');
  const prepared=[];
  for(const file of files){
    const {name,bytes,mime,sizes}=await readImportFile(file);
    const title=target.song?.title||name?.replace(/\.[^.]+$/,'')||'클립보드 악보';
    const entry=target.mode==='song'||toLibrary?createEntry(title,'',target.songId??target.song?.id):null;
    prepared.push({name,bytes,mime,sizes,entry,token:entry?.versionId??crypto.randomUUID()});
  }
  // 새 곡을 만드는 가져오기에서 파일이 여럿이면 파일마다 새 곡으로 할지 한 곡으로 합칠지 묻는다.
  let combine=false;
  if(prepared.length>1&&(target.mode==='song'||toLibrary)){
    const choice=await chooseImportGrouping(prepared.map(file=>({name:file.name,pages:file.sizes.length})),{fixedTitle:target.song?.title});
    if(!choice){status('가져오기를 취소했습니다.');return;}
    if(choice.combine){
      combine=true;
      prepared.splice(0,prepared.length,...sortFilesByName(prepared));
      prepared[0].entry.title=choice.title;
      for(const file of prepared.slice(1))file.entry=null;
    }
  }
  checkDestination(target);
  const pending=new Set();
  try{
    for(const file of prepared){
      const asset=await api.putAsset(file.bytes,file.mime,file.token);
      file.assetId=asset.id;file.duplicate=asset.duplicate;pending.add(file.token);
    }
    checkDestination(target);
    for(const file of prepared){
      if(!file.entry)continue;
      file.entry.assetId=file.assetId;
      file.pages=combine?combinedSourcePages(file.entry,prepared):sourcePages(file.entry,file.sizes);
    }
    const songs=prepared.filter(file=>file.entry);
    const reused=prepared.some(file=>file.duplicate)?' 이미 등록한 파일의 원본을 재사용했습니다.':'';
    if(toLibrary){
      const imported={id:crypto.randomUUID(),entries:songs.map(file=>file.entry),pages:songs.flatMap(file=>file.pages)};
      const saved=await api.importLibrary(imported,target.songId);
      // 곡의 기준 원본 보류는 저장에서 소비된다. 합친 나머지 원본의 보류는 버전이 참조하므로 아래에서 해제해도 남는다.
      for(const file of songs)pending.delete(file.token);
      const message='라이브러리에 악보 '+songs.length+'개를 가져왔습니다.'+(combine?' 파일 '+prepared.length+'개를 한 곡으로 합쳤습니다.':'');
      try{await refresh({importedLibrary:saved});}
      catch(error){status(message+' 목록 새로 고침 실패 · '+error.message,true);return;}
      status(message+reused);
      return;
    }
    if(!doc)setDoc(formats.initialize(newService()));
    else if(!editingService)navigate('service',{edit:true});
    editor.flush();
    let message;
    if(target.mode==='page'){
      const page=currentPage(),index=doc.pages.indexOf(page);
      const {items,following}=preparePageInsertion(page,target.owner,prepared,target.point,pageHeight());
      following.forEach(admitPage);
      doc.pages.splice(index+1,0,...following);
      editor.insertScores(items,replayInsertedPages(following));
      message='현재 페이지에 파일을 삽입했습니다.';
    }else if(target.mode==='pages'){
      const index=checkDestination(target);
      const pages=prepareImportedPages(target.owner,prepared);
      pages.forEach(admitPage);
      sequence.insert(index,pages,target.owner);
      pageId=sequence.pageId;entryId=sequence.entryId;
      const primary=currentEntry()?.assetId;
      // 페이지 목록에서 실행 취소한 뒤에도 열린 문서가 다시 실행에 쓸 원본을 보관한다.
      for(const {assetId,token} of prepared){
        if(assetId===primary||heldPageAssets.has(assetId))continue;
        heldPageAssets.set(assetId,token);pending.delete(token);
      }
      changed();
      message='페이지 목록에 '+pages.length+'페이지를 추가했습니다.';
    }else{
      for(const {entry,pages} of songs){
        pages.forEach(admitPage);
        doc.entries.push(entry);doc.pages.push(...pages);
        entryId=entry.id;pageId=pages[0].id;
      }
      // 합친 곡의 나머지 원본은 페이지 목록 삽입처럼 열린 문서가 보관한다.
      for(const {assetId,token,entry} of prepared){
        if(entry||assetId===songs[0].assetId||heldPageAssets.has(assetId))continue;
        heldPageAssets.set(assetId,token);pending.delete(token);
      }
      changed();
      message=combine?'악보를 추가했습니다. 파일 '+prepared.length+'개를 한 곡으로 담았습니다.':'악보를 추가했습니다. 파일마다 새 곡으로 담았습니다.';
    }
    drawOutline();drawPage();
    if(target.mode==='pages')pageList.focus();
    // 새 곡의 보류 토큰은 초안/악보집의 원자적 저장에서 소비한다. 합친 나머지 중 원본이 같은 파일의 토큰은 아래에서 해제한다.
    if(target.mode==='song')for(const file of songs)pending.delete(file.token);
    const revision=session.generation;
    await session.flushPending();
    if(revision!==session.generation||session.failedDraftRevision===revision)return;
    status(message+reused);
  }finally{
    await Promise.all(Array.from(pending,token=>api.cancelImport(token)));
  }
}
async function pickFiles(song,mode='song',{closeOnSuccess=false}={}){
  const anchor=pageId??doc?.pages.at(-1)?.id??null;
  const target=fileDestination(mode,song,undefined,{pageId:anchor,after:true});
  const files=await api.pickFiles();
  if(!files.length)return;
  if(!closeOnSuccess&&mode!=='library')closeDialog();
  try {await importFiles(files,target);}
  catch(error){if(closeOnSuccess)status(error.message,true);throw error;}
  if(closeOnSuccess)closeDialog();
}
function storeTransparentAsset(token){
  // 악보 없는 버전의 기준 원본은 동일한 투명 픽셀을 공유한다.
  const pixel=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII='),c=>c.charCodeAt(0));
  return api.putAsset(pixel,'image/png',token);
}
function untitledEntry(assetId=''){
  const entry=createEntry('제목 없는 곡',assetId);
  const names=new Set([...doc.entries,...catalog.songs].map(item=>item.title));
  for(let n=2;names.has(entry.title);n++)entry.title='제목 없는 곡 '+n;
  return entry;
}
async function addBlankSong(){
  const target=fileDestination('song');
  const entry=untitledEntry();
  const asset=await storeTransparentAsset(entry.versionId);
  try{checkDestination(target);}catch(error){await api.cancelImport(entry.versionId);throw error;}
  editor.flush();entry.assetId=asset.id;
  const page={...emptyPage(),entryId:entry.id};
  admitPage(page);
  doc.entries.push(entry);doc.pages.push(page);
  entryId=entry.id;pageId=page.id;changed();drawOutline();drawPage();
  layout.setTab('both',{open:true});entryList.startRename(entry.id);
}
function songPagesToMove(){
  return doc.pages.filter(page=>page.kind!=='cover'&&sequence.selected.has(page.id));
}
function newSongName(count){
  const box=dialog('새 곡으로 만들기',{showClose:false}),form=el('form');
  const name=field('곡 이름');
  name.control.required=true;
  let title=null;
  const cancel=button('취소',closeDialog);cancel.type='button';
  const accept=el('button','만들기','primary');accept.type='submit';
  const actions=row(cancel,accept);actions.classList.add('document-close-actions');
  form.append(el('p','선택한 '+count+'페이지를 새 곡에 넣습니다.'),name.wrap,actions);box.append(form);
  form.onsubmit=event=>{
    event.preventDefault();
    const value=name.control.value.trim();
    if(!value){name.control.setCustomValidity('곡 이름을 입력하세요.');name.control.reportValidity();return;}
    title=value;closeDialog();
  };
  name.control.oninput=()=>name.control.setCustomValidity('');
  name.control.focus();
  return new Promise(resolve=>onModalClose(()=>resolve(title)));
}
async function movePagesToEntry(entry){
  if(entry){editSequence(()=>sequence.moveToEntry(entry));return;}
  editor.flush();
  const moving=songPagesToMove();
  if(!moving.length)return;
  const target=fileDestination('song'),revision=session.generation;
  const title=await newSongName(moving.length);
  if(!title)return;
  function checkSelection(){
    checkDestination(target);
    const selected=songPagesToMove();
    if(session.generation!==revision||moving.length!==selected.length||moving.some((page,index)=>page.id!==selected[index].id)){
      throw new Error('편집 위치가 바뀌었습니다. 이동할 페이지를 다시 선택하세요.');
    }
  }
  checkSelection();
  const assetId=moving.flatMap(page=>page.items).find(item=>item.kind==='score')?.assetId;
  if(assetId){editSequence(()=>sequence.moveToEntry(createEntry(title,assetId),{create:true}));return;}
  const token=crypto.randomUUID();
  const asset=await storeTransparentAsset(token);
  let retained=false;
  try{
    checkSelection();
    // 실행 취소한 빈 곡을 다시 실행할 때도 원본을 사용할 수 있어야 한다.
    if(!heldPageAssets.has(asset.id)){
      heldPageAssets.set(asset.id,token);retained=true;
    }
    editSequence(()=>sequence.moveToEntry(createEntry(title,asset.id),{create:true}));
  }finally{
    if(!retained)await api.cancelImport(token);
  }
}
function addBlankPage({pageId:anchorId=pageId,after=true}={}){
  editor.flush();
  const index=doc.pages.findIndex(page=>page.id===anchorId);
  const owner=index<0?entryId:importOwner(doc.pages[index],entryId);
  const page=emptyPage();
  if(owner)page.entryId=owner;
  else page.shared=true;
  admitPage(page);
  const boundary=index<0?doc.pages.length:index+Number(after);
  editSequence(()=>{sequence.insert(boundary,[page],owner);return true;});
}
function renameEntry(id,title,{focus=true,redraw=true}={}){
  const entry=doc?.entries.find(entry=>entry.id===id);
  if(!entry||entry.title===title)return;
  entry.title=title;changed();
  if(redraw)drawOutline();
  else{entryList.relabel(id);drawSelection();}
  if(focus)focusEntry(id);
}
function entrySettings(){
  editor.flush();
  const entry=currentEntry();
  if(!entry)return;
  const target=doc;
  const restoreFocus=()=>{if(doc===target&&editingService)focusEntry(entry.id);};
  onModalClose(restoreFocus);
  openEntrySettings({entry,songs:catalog.songs,closeGuards,
    onApply(patch){
      Object.assign(entry,patch);
      changed();drawOutline();
    },
    async onSave(patch,mode,options){
      // 현재 버전 업데이트는 라이브러리의 기존 버전을 바로 덮으므로 한 번 확인한다. 취소하면 곡 설정 창을 그대로 둔다.
      if(mode==='update'&&!await confirmEntryUpdate(entry))return false;
      await saveEntryToLibrary(target,entry,patch,mode,options);
    }
  });
}
// 곡 하나를 라이브러리에 즉시 저장한다. 악보집 저장과 별개로 바로 확정되므로 이후 악보집 저장을 취소해도 되돌아가지 않는다.
// options.songId: 곡명이 아니라 이 곡 ID에 새 버전으로 붙인다.
async function saveEntryToLibrary(target,entry,patch,mode,options={}){
  await session.flushPending();
  if(target!==doc||!doc.entries.includes(entry))throw new Error('편집 중인 악보집이 변경됐습니다.');
  const snapshot=structuredClone(doc);
  Object.assign(snapshot.entries.find(item=>item.id===entry.id),patch);
  const result=await api.saveLibrary(snapshot,entry.id,mode,{saveDraft:true,songId:options.songId});
  // 악보집에만 저장했던 곡을 등록하면 저장소가 전용 표시를 지운 결과를 돌려주므로 이전 표시를 먼저 지운다.
  delete entry.bookOnly;
  Object.assign(entry,result.entries.find(item=>item.id===entry.id));
  const newSong=!catalog.songs.some(song=>song.id===entry.songId&&!song.deleted);
  changed({draftSaved:true});drawOutline();
  try{await refresh();}catch(error){status('라이브러리 목록 새로 고침 실패 · '+error.message,true);return;}
  status(mode==='update'?'현재 버전을 업데이트했습니다.':newSong?'라이브러리에 새 곡을 저장했습니다.':'라이브러리에 새 버전을 저장했습니다.');
}
function confirmEntryUpdate(entry){
  const {song,arrangement}=entryRegistration(entry,catalog.songs,retiredVersions());
  const name=song&&arrangement?'「'+song.title+'」의 현재 버전 「'+versionName(song,arrangement)+'」':'「'+entry.title+'」의 현재 버전';
  return confirmDialog({title:'현재 버전을 업데이트할까요?',
    message:name+'을 지금 악보집의 내용으로 바로 업데이트합니다. 이전 내용은 버전 이력에 남지만, 이후 악보집 저장을 취소해도 이 작업은 취소되지 않습니다.',
    confirm:'업데이트'});
}
// 곡 메뉴에서 라이브러리 동작을 바로 연다. update는 확인 한 번, new·version은 저장 선택 창으로 대상과 이름을 정한다.
async function entryLibrary(entry,action){
  editor.flush();
  const target=doc;
  if(!target||!target.entries.includes(entry))return;
  if(session.busy){status('악보집을 저장하는 중에는 라이브러리에 등록할 수 없습니다.',true);return;}
  const restoreFocus=()=>{if(doc===target&&editingService)focusEntry(entry.id);};
  try{
    if(action==='update'){
      if(await confirmEntryUpdate(entry))await saveEntryToLibrary(target,entry,{},'update');
      return;
    }
    let notice='';
    for(;;){
      const source={entry,...entryRegistration(entry,catalog.songs,retiredVersions())};
      const choices=await askSaveChoices({rows:[source],songs:catalog.songs,notice,accept:'등록',
        heading:action==='new'?'라이브러리에 등록':'기존 곡에 새 버전 추가',
        intro:'라이브러리에는 바로 반영됩니다. 이후 악보집 저장을 취소해도 이 작업은 취소되지 않습니다.',
        modes:action==='new'?['new','version']:['version'],footnote:'기존 버전은 변경되지 않습니다.'});
      if(!choices)return;
      const choice=choices[entry.id];
      if(target!==doc||!doc.entries.includes(entry))throw new Error('편집 중인 악보집이 변경됐습니다.');
      try{
        await saveEntryToLibrary(target,entry,choice.mode==='new'?{title:choice.title,label:choice.label}:{label:choice.label},'new',
          choice.mode==='version'?{songId:choice.songId}:{});
        return;
      }catch(error){
        // 고른 곡이 그 사이 삭제되는 등 대상이 달라졌으면 조용히 다른 곡에 저장하지 않고 최신 목록으로 다시 묻는다.
        if(!isReconfirm(error))throw error;
        notice=error.message;
        await refresh();
      }
    }
  }catch(error){status(error.message,true);}
  finally{restoreFocus();}
}
function moveEntry(id,to){
  editor.flush();
  const from=doc.entries.findIndex(entry=>entry.id===id);
  if(from<0||from===to)return;
  if(entryId!==id)selectEntry(id);
  const [entry]=doc.entries.splice(from,1);
  doc.entries.splice(to,0,entry);
  const order=new Map(doc.entries.map((entry,index)=>[entry.id,index]));
  const covers=[],body=[];
  for(const page of doc.pages){
    if(page.kind==='cover'){covers.push(page);continue;}
    const ranks=page.items.filter(item=>item.kind==='score'&&order.has(item.entryId)).map(item=>order.get(item.entryId));
    body.push({page,rank:ranks.length?Math.min(...ranks):order.get(page.entryId)});
  }
  // 메들리 페이지는 가장 앞선 수록곡의 순서를 따르고 독립 페이지는 자리 그대로 둔다.
  const sorted=body.filter(({rank})=>rank!==undefined).sort((a,b)=>a.rank-b.rank);
  let next=0;
  doc.pages=[...covers,...body.map(({page,rank})=>rank===undefined?page:sorted[next++].page)];
  changed();drawOutline();drawPage();focusEntry(id);
}
// 곡 제거·버전 교체의 되돌리기. 한 번에 하나만 두고, 놓을 때 되돌리기용으로 보류한 원본을 푼다.
// 되돌린 뒤에는 초안에 원본이 다시 쓰였을 때만 보류를 풀고, 아니면 다음 실행의 보류 정리에 맡긴다.
function clearDocumentUndo({restored=false}={}){
  const undo=documentUndo;
  documentUndo=null;
  if(!undo)return;
  dismissUndoNotice(undoDocument);
  session.enqueue(async()=>{
    if(restored){
      const draft=await api.loadDraft();
      if(draft?.id===undo.doc.id&&!documentAssets(draft).has(undo.assetId))return;
    }
    await api.cancelImport(undo.token);
  }).catch(error=>status('복구용 원본 보관 해제 실패 · '+error.message,true));
}
async function removeEntry(id){
  const target=doc,entry=target.entries.find(entry=>entry.id===id);
  if(!entry||pendingEntryHold)return;
  const token=crypto.randomUUID();
  pendingEntryHold=api.holdAsset(entry.assetId,token);
  try{
    await pendingEntryHold;
  }finally{pendingEntryHold=null;}
  if(target!==doc||target===session.discarding){await api.cancelImport(token);return;}
  if(entryId!==id)selectEntry(id);
  editor.flush();
  clearDocumentUndo();
  const entryOrder=doc.entries.map(entry=>entry.id),pageOrder=doc.pages.map(page=>page.id),affected=[],previousPage=pageId;
  // entry: 저장 중에 확정된 연결을 이 사본에도 반영하기 위한 참조(onConfirmed).
  documentUndo={doc,token,assetId:entry.assetId,entry,restore(){
    restorePosition(doc.entries,entry,entryOrder);
    for(const {page,removed,detached} of affected){
      if(!removed){restorePosition(doc.pages,page,pageOrder);continue;}
      const current=doc.pages.find(item=>item.id===page.id);
      if(!current)continue;
      if(detached&&current.entryId==null)current.entryId=page.entryId;
      const order=page.items.map(item=>item.id);
      for(const item of removed)restorePosition(current.items,item,order);
    }
    entryId=entry.id;
    if(doc.pages.some(page=>page.id===previousPage))pageId=previousPage;
  }};
  const index=entryOrder.indexOf(id);
  doc.entries.splice(index,1);
  doc.pages=doc.pages.flatMap(page=>{
    const scores=page.items.filter(item=>item.kind==='score');
    const ids=new Set(scores.filter(item=>item.entryId===id).map(item=>item.id));
    const detached=page.entryId===id;
    if(!ids.size&&!detached)return [page];
    const belongs=item=>ids.has(item.id)||ids.has(item.parentId);
    const kept=page.items.filter(item=>!belongs(item));
    const keepPage=detached&&!scores.length?false:kept.length||Boolean(page.entryId&&!detached);
    affected.push({page,removed:keepPage?page.items.filter(belongs):null,detached});
    if(!keepPage)return [];
    const current={...page,items:kept};
    if(detached)delete current.entryId;
    return [current];
  });
  entryId=doc.entries[Math.min(index,doc.entries.length-1)]?.id;
  if(!doc.pages.some(page=>page.id===pageId)){
    pageId=(doc.pages.find(page=>page.items.some(item=>item.kind==='score'&&item.entryId===entryId))??doc.pages[0])?.id;
  }
  changed();drawOutline();drawPage();focusEntry(entryId);
  undoNotice('「'+entry.title+'」을(를) 악보집에서 제거했습니다.',undoDocument);
}
function restorePosition(list,item,order){
  if(list.some(current=>current.id===item.id))return;
  const relative=order.indexOf(item.id);
  const previous=order.slice(0,relative).findLast(id=>list.some(current=>current.id===id));
  if(previous){list.splice(list.findIndex(current=>current.id===previous)+1,0,item);return;}
  const following=order.slice(relative+1).find(id=>list.some(current=>current.id===id));
  list.splice(following?list.findIndex(current=>current.id===following):0,0,item);
}
async function undoDocument(){
  if(pendingEntryHold)await pendingEntryHold;
  const undo=documentUndo;
  if(undo?.doc!==doc)return;
  // 버전 교체는 교체 직전 상태로 통째로 되돌리므로 그 뒤에 바뀐 내용이 있으면 되돌리지 않는다.
  if(undo.generation!==undefined&&undo.generation!==session.generation){
    clearDocumentUndo();
    throw new Error('버전을 바꾼 뒤 악보집을 수정해 이전 버전으로 되돌릴 수 없습니다.');
  }
  editor.flush();
  undo.restore();
  changed();clearDocumentUndo({restored:true});drawOutline();drawPage();focusEntry(entryId);
}
function addCover(){
  editor.flush();
  const cover=createCover(doc);
  doc.pages.unshift(cover);pageId=cover.id;
  changed();drawOutline();drawPage();pageList.focus();
}
// 여백에 따라 늘어난 논리 페이지 높이다. 페이지 아래 경계를 쓰는 배치 규칙에 넘긴다.
function pageHeight(marginMm=doc.marginMm){return bookPageLayout(marginMm).height;}
// 기본 배치 그대로인 악보를 송폼 아래 영역에 맞춘다. previousHeight는 여백을 바꿀 때 이전 높이다.
function fitScore(page,previousHeight){
  const height=pageHeight(),area=pagePlacementArea(page,height);
  if(page.format && !page.formatLegacy){
    const index=doc.pages.indexOf(page)+1;
    if(Math.min(height-48,area.bottom)-Math.max(48,area.top)<48){
      status(index+'쪽에 악보를 놓을 공간이 부족해 이전 배치를 유지합니다.',true);return;
    }
    if(pageLabels(page,headerMeasure,height).some(item=>{
      const b=textLayout(item)?.box ?? item;
      return b.x<0 || b.y<0 || b.x+b.width>A4.width || b.y+b.height>height;
    }))status(index+'쪽 서식이 출력 범위를 넘습니다. 위치나 크기를 조정하세요.',true);
  }
  fitDefaultScoreBelowHeader(page,area,height,previousHeight);
}
function appendBookMargin(host) {
  const input=field('악보집 여백 (mm)',doc.marginMm??0,{type:'number'});
  input.control.min='0';input.control.max='60';input.control.step='any';
  host.append(row(input.wrap,button('여백 적용',()=>{
    if(!input.control.reportValidity())return;
    const value=input.control.valueAsNumber;
    bookPageLayout(value);
    editor.flush();
    const previous=pageHeight();
    doc.marginMm=value;
    const next=pageHeight();
    // 여백을 줄여 페이지가 짧아지면 아래로 넘친 내용과 송폼·키 블록을 새 페이지 안으로 올린다.
    if(next<previous){
      if(doc.header)doc.header.layout=clampHeaderLayout(doc.header.layout,next);
      for(const page of doc.pages){
        if(page.headerLayout)page.headerLayout=clampHeaderLayout(page.headerLayout,next);
        page.items=liftIntoPage(page.items,next,measureMarkText);
      }
    }
    for(const page of doc.pages)if(page.kind!=='cover')fitScore(page,previous);
    changed();closeDialog();drawService();
  })));
}
function pageActions({merge=false}={}){
  editor.flush();const box=dialog('페이지 관리'),p=currentPage(),i=doc.pages.indexOf(p);
  const action=fn=>{fn();closeDialog();changed();drawService();};
  const listAction=fn=>{closeDialog();editSequence(fn);};
  if(p){
    const blank=el('fieldset',null,'page-blank-actions');
    blank.append(el('legend','빈 페이지 추가'),row(
      button('현재 페이지 앞에',()=>{closeDialog();addBlankPage({after:false});}),
      button('현재 페이지 뒤에',()=>{closeDialog();addBlankPage();})));
    box.append(blank);
  }
  appendBookMargin(box);
  if(!p)return;
  const count=sequence.selected.size;
  const deletion=count>1?'선택한 '+count+'페이지 제거':'페이지 제거';
  box.append(el('p','현재 '+(i+1)+'페이지 · '+count+'페이지 선택 · 복제는 현재 페이지에 적용','muted'));
  box.append(row(button('페이지 복제',()=>action(()=>{const c=clonePage(p);doc.pages.splice(i+1,0,c);pageId=c.id;})),
    button('앞으로 이동',()=>listAction(()=>sequence.step(-1))),button('뒤로 이동',()=>listAction(()=>sequence.step(1))),
    button(deletion,()=>listAction(()=>sequence.remove()))));
  if(doc.pages.length>1){
    const list=el('select');list.setAttribute('aria-label','합칠 페이지');
    doc.pages.forEach((other,j)=>{if(j!==i){const opt=el('option',(j+1)+'페이지');opt.value=other.id;list.append(opt);}});
    box.append(row(list,button('선택한 페이지를 현재 페이지에 합치기',()=>listAction(()=>sequence.merge(new Set([list.value]))))));
    if(merge)list.focus();
  }
}
function activeSong(entry){
  return catalog.songs.find(song=>!song.deleted&&song.id===entry.songId);
}

function bookVersion(song,group,version){
  const entry={...version.entry};
  entry.key=versionKey(entry,song.sources.find(source=>source.assetId===entry.assetId)?.originalKey);
  if(group.headVersionId===version.id)entry.label=group.label;
  return {...version,entry};
}

function chooseVersion(entry){
  editor.flush();
  const target=doc,song=activeSong(entry);
  if(!song)return;
  const versions=arrangementsFor(song);
  if(!versions.some(group=>group.headVersionId!==entry.versionId))return;
  onModalClose(()=>{
    if(doc===target&&editingService)focusEntry(entry.id);
  });
  pickEntryVersion(entry,song,versions,getAsset,async versionId=>{
    await session.flushPending();
    if(pendingEntryHold)await pendingEntryHold;
    const listing=await api.list();
    const liveSong=listing.songs.find(item=>item.id===song.id&&!item.deleted);
    const group=liveSong&&arrangementsFor(liveSong).find(item=>item.headVersionId===versionId);
    if(!group||doc!==target||target===session.discarding||!doc.entries.includes(entry)||entry.songId!==song.id){
      if(doc===target){catalog.songs=listing.songs;catalog.retiredVersionIds=listing.retiredVersionIds;}
      throw new Error('곡 또는 버전이 변경됐습니다. 버전 선택을 다시 열어 주세요.');
    }
    if(entry.versionId===versionId)return;
    // 마킹이나 수정이 있으면 사라지는 내용을 알리고, 취소하면 버전 선택 창을 그대로 둔다.
    // 목록의 이력 버전은 페이지 없는 요약이므로 본문을 따로 읽어 비교한다. 읽지 못하면 수정이 있다고 보고 묻는다.
    const listed=liveSong.arrangements.flatMap(item=>item.versions).find(version=>version.id===entry.versionId);
    const attached=listed?.summary?await api.version(listed.id).catch(()=>null):listed;
    if(doc!==target||!doc.entries.includes(entry))throw new Error('곡 또는 버전이 변경됐습니다. 버전 선택을 다시 열어 주세요.');
    if(!entryMatchesVersion(doc,entry.id,attached,doc.header&&!doc.format?admitPage:undefined)&&!await confirmDialog({title:'「'+entry.title+'」 버전을 바꿀까요?',
      message:'「'+entry.title+'」의 페이지가 「'+versionName(liveSong,group)+'」으로 바뀝니다. 지금 버전에 넣은 마킹과 수정은 새 버전으로 옮겨지지 않습니다. 바꾼 뒤 편집 > 실행 취소(Ctrl+Z)로 되돌릴 수 있습니다.',
      confirm:'버전 바꾸기'}))return false;
    const token=crypto.randomUUID(),assetId=entry.assetId;
    pendingEntryHold=api.holdAsset(assetId,token);
    try{await pendingEntryHold;}finally{pendingEntryHold=null;}
    if(doc!==target||target===session.discarding||!doc.entries.includes(entry)){
      await api.cancelImport(token);
      throw new Error('곡 또는 버전이 변경됐습니다. 버전 선택을 다시 열어 주세요.');
    }
    editor.flush();
    clearDocumentUndo();
    const entries=structuredClone(doc.entries),pages=structuredClone(doc.pages),previousPage=pageId;
    const nextPage=replaceEntryVersion(doc,entry.id,bookVersion(liveSong,group,group.versions[0]));
    const previousIds=new Set(pages.map(page=>page.id));
    for(const page of doc.pages)if(!previousIds.has(page.id))admitPage(page);
    editor.show(null);
    entryId=entry.id;pageId=nextPage;
    sequence.sync(doc,pageId,entryId,{opening:true});
    changed();
    documentUndo={doc,token,assetId,generation:session.generation,restore(){
      editor.show(null);
      // 교체한 곡만 이전 사본으로 돌린다. 그 사이 저장·등록으로 확정된 다른 곡의 연결은 되돌리지 않는다.
      doc.entries=restoreEntries(entries,doc.entries,entry.id);doc.pages=pages;
      entryId=entry.id;pageId=previousPage;
      sequence.sync(doc,pageId,entryId,{opening:true});
    }};
    drawOutline();drawPage();
    status('악보집의 곡 버전을 변경했습니다.');
    undoNotice('「'+entry.title+'」 버전을 바꿨습니다.',undoDocument);
  });
}

async function addVersion(song,a,v,{keepDialog=false}={}){
  if(!doc)setDoc(formats.initialize(newService()));
  editor.flush();
  const first=doc.pages.length;
  const e=attachVersion(doc,bookVersion(song,a,v));
  doc.pages.slice(first).forEach(admitPage);
  e.title=song.title;
  entryId=e.id;pageId=doc.pages[first]?.id;
  if(!keepDialog)closeDialog();
  navigate('service',{edit:true});changed();
  layout.setTab('both',{open:true});
  if(!keepDialog)focusEntry(entryId);
  return e.id;
}
async function duplicateBook(id){
  if(!await canReplace())return;
  const target=doc,revision=session.generation;
  const source=await api.service(id);
  if(target!==doc||revision!==session.generation)return;
  if(!source){await refresh();status('악보집을 찾을 수 없습니다.',true);return;}
  setDoc(duplicateService(source));changed();layout.showProperties('document',{focus:true});
}
const releaseHolds=tokens=>Promise.all(tokens.map(token=>api.cancelImport(token)));
// 악보집 삭제는 저장본 스냅샷과 그 원본 보류로 되돌린다. 보류 토큰은 원본마다 하나이고 다음 실행의 보류 정리가 남은 토큰을 푼다.
async function deleteBook(id){
  const book=catalog.services.find(item=>item.id===id);
  if(!book)return false;
  const targetName=[book.title?.trim()&&!titleHasDate(book)&&book.date,book.time,serviceDisplayName(book)].filter(Boolean).join(' · ');
  if(!await confirmDialog({title:'「'+targetName+'」 악보집을 삭제할까요?',confirm:'삭제',
    message:'곡 라이브러리의 악보는 보존됩니다. 삭제한 뒤 화면 아래쪽의 되돌리기 또는 편집 > 실행 취소(Ctrl+Z)로 복구할 수 있습니다.'}))return false;
  // 되돌리기는 저장본만 복구하므로 편집 중인 변경은 삭제 전에 저장 여부를 정한다.
  if(doc?.id===id&&session.dirty&&!await canReplace())return false;
  // 삭제가 끝나기 전에 같은 악보집을 열어 편집하면 그 초안이 삭제 뒤에 남아 다음 실행에서 복구된다.
  // 확인을 마친 뒤부터 편집 화면을 잠그고, 보류와 삭제를 초안 저장과 같은 줄에서 실행한다.
  const main=document.querySelector('main');
  main.inert=true;
  try{
    editor.flush();
    await session.flushPending();
    const snapshot=await api.service(id);
    if(!snapshot){await refresh();return false;}
    const tokens=[];
    try{
      await session.enqueue(async()=>{
        for(const assetId of documentAssets(snapshot)){
          const token='undo-book:'+id+':'+assetId;
          await api.holdAsset(assetId,token);tokens.push(token);
        }
        await api.deleteService(id);
      });
    }catch(error){
      await releaseHolds(tokens).catch(()=>{});
      throw error;
    }
    if(doc?.id===id)setDoc(null);
    await refresh();
    const message='「'+targetName+'」 악보집을 삭제했습니다.';
    undoNotice(message,()=>restoreBook(snapshot,tokens,message),{
      onExpire:()=>releaseHolds(tokens).catch(error=>status('복구용 원본 보관 해제 실패 · '+error.message,true))});
    return true;
  }finally{main.inert=false;}
}
async function restoreBook(snapshot,tokens,message){
  try{
    const folders=await api.listFolders();
    const missingFolder=snapshot.folderId&&!folders.some(folder=>folder.id===snapshot.folderId);
    // 삭제 전 사본 그대로 복구한다. 그 사이 끊긴 곡 연결을 다시 등록하지 않고 라이브러리도 바꾸지 않는다.
    await api.saveService(missingFolder?{...snapshot,folderId:null}:snapshot,keepChoices(snapshot));
  }catch(error){
    // 실패하면 스냅샷과 보류를 그대로 두고 알림을 다시 띄워 다시 시도하게 한다.
    // 이후 시간이 지나도 보류는 풀지 않고 다음 실행의 보류 정리에 맡겨, 악보집에만 있던 원본이 바로 회수되지 않게 한다.
    undoNotice(message,()=>restoreBook(snapshot,tokens,message));
    throw error;
  }
  await releaseHolds(tokens).catch(error=>status('복구용 원본 보관 해제 실패 · '+error.message,true));
  await refresh();
  status('악보집을 복구했습니다.');
  $('songbooks').querySelector('[data-book-id="'+snapshot.id+'"] .book-open')?.focus();
}
const books=createSongbooks($('songbooks'),{
  catalog:()=>catalog,openBook:openService,duplicateBook,deleteBook,
  async moveBook(id,folderId){
    await session.flushPending();
    await api.moveServiceToFolder(id,folderId);
    await refresh();
    status(folderId?'악보집을 폴더로 옮겼습니다.':'악보집을 미분류로 옮겼습니다.');
  },
  async renameBook(id,title){
    await session.flushPending();
    let saved;
    try{saved=await api.renameService(id,title);}
    catch(error){status(error.message,true);return;}
    if(doc?.id===id){
      doc.title=saved;
      // 저장하지 않은 수정이 있으면 초안에도 새 이름을 남긴다.
      if(session.dirty)changed();
    }
    await refresh();
    status('악보집 이름을 바꿨습니다.');
  },
  async paintCover(sheet,id){
    const first=await api.firstPage(id);
    if(!first||!sheet.isConnected)return false;
    await renderPage(sheet,first,getAsset,{marginMm:catalog.services.find(book=>book.id===id)?.marginMm});
    return true;
  },
  async editClassification(id){
    await openService(id);
    if(!editingService||doc?.id!==id)return;
    layout.showProperties('document');
    $('metadata').querySelector('details').open=true;
    $('document-folder').focus();
  },
  async createFolder(name){const folder=await api.createFolder(name);await refresh();return folder;},
  async renameFolder(id,name){await api.renameFolder(id,name);await refresh();},
  async deleteFolder(id){
    await session.flushPending();
    await api.deleteFolder(id);
    await refresh();
  }
});
async function withLibraryOperation(action){
  if(libraryOperationActive)throw new Error('가져오기 또는 복원이 진행 중입니다. 완료 후 다시 시도해 주세요.');
  libraryOperationActive=true;
  try{return await action();}
  finally{libraryOperationActive=false;}
}
// 라이브러리 악보 편집 창처럼 악보집 밖의 편집 내용도 창을 닫기 전에 확인해야 할 때 등록한다. false를 돌려주면 닫기를 취소한다.
const closeGuards=[];
const library=createLibrary({api,refresh,catalog:()=>catalog,getBookName:()=>doc?serviceDisplayName(doc):'',addVersion,closeGuards,
  importSong:song=>withLibraryOperation(()=>pickFiles(song,'library')),exportPages,
  history:showBooks});
function chords(){openChordPanel({status});}
function settings(){
  const box=dialog('백업 및 복원'),loc=el('p',null,'muted'),feedback=dialogError();
  api.location().then(p=>loc.textContent=p);
  async function restoreLibrary(){
    feedback.textContent='';
    try{await withLibraryOperation(async()=>{
      // 복원하면 열린 악보집이 바뀌므로 저장하지 않은 변경은 먼저 저장 여부를 정한다.
      if(session.dirty&&!await canReplace())return;
      editor.flush();await session.flushPending();
      if(!await withBusy('backupRestore','백업 확인 중…',()=>api.restore()))return;
      // 이전 라이브러리의 악보집 삭제는 새 라이브러리로 되돌릴 수 없다.
      dismissUndoNotice();
      session.invalidate();books.reset();closeDialog();await refresh();
      const restored=await api.loadDraft();setDoc(restored,{draft:!!restored});
      status('검증된 라이브러리로 전환했습니다. 이전 라이브러리 파일은 그대로 남아 있습니다.');
    });}catch(error){
      if(feedback.isConnected&&$('modal').open)feedback.textContent=error.message;
      else status(error.message,true);
    }
  }
  const backup=button('전체 라이브러리 백업',async()=>{editor.flush();await session.flushPending();if(await withBusy('backupRestore','백업 중…',()=>api.backup()))status('백업 및 무결성 검사 완료');});
  const restore=button('다른 폴더로 복원',restoreLibrary);
  // 백업과 복원은 메인에서도 함께 실행하지 않으므로 한 명령으로 함께 잠근다.
  for(const control of [backup,restore]){control.dataset.command='backupRestore';lockCommand(control);}
  box.append(loc,row(backup,restore),feedback);
}
// 창 닫기와 업데이트 설치가 함께 쓴다. 편집기 입력을 확정하고 대기 중인 초안 저장이 끝나길 기다린다.
async function settleDocument(){
  editor.flush();
  await session.flushPending();
}
async function confirmWindowClose(){
  let allow=false;
  try{
    // 열린 확인은 취소로 끝내고, 등록된 확인을 편집 창이 열려 있는 동안 먼저 거친다.
    await dismissConfirmDialog();
    for(const guard of closeGuards)if(!await guard())return;
    const modal=$('modal');
    if(modal.open){
      // 열린 대화상자는 기존 close 이벤트 계약대로 취소로 닫고, 그 결과 처리가 끝난 뒤 저장 여부를 묻는다.
      const closed=new Promise(resolve=>modal.addEventListener('close',resolve,{once:true}));
      closeDialog();
      await closed;
    }
    // 다른 흐름이 저장·폐기하는 중이면 그 흐름을 끊지 않고, 닫기를 거절한 이유를 알린다.
    const busy=()=>{
      if(session.closing)status('진행 중인 작업이 끝난 뒤 다시 닫으세요.');
      return session.closing;
    };
    if(busy())return;
    await settleDocument();
    if(busy())return;
    allow=await canReplace({closing:true});
  }catch(error){status(error.message,true);}
  finally{api.answerClose(allow).catch(()=>{});}
}
api.onCloseRequested(()=>{
  api.ackClose().catch(()=>{});
  void confirmWindowClose();
});
// Windows 로그오프·종료 때는 묻지 않는다. 열린 확인·대화상자는 그대로 두고 입력을 확정해 초안으로 남기며, 다음 실행에서 복구한다.
async function persistForSessionEnd(){
  try{
    await settleDocument();
    if(doc&&session.dirty)await api.saveDraft(structuredClone(doc));
  }catch(error){status(error.message,true);}
  finally{api.sessionSaved().catch(()=>{});}
}
api.onSessionEnding(()=>{void persistForSessionEnd();});
async function prepareUpdateInstall(){
  if(isActionPending()||pendingEntryHold)throw new Error('진행 중인 작업이 끝난 뒤 다시 시도하세요.');
  await settleDocument();
  if(!doc||!session.dirty)return;
  try {
    await api.saveDraft(structuredClone(doc));
  } catch {
    throw new Error('초안 저장에 실패했습니다. 저장 공간을 확인한 뒤 다시 시도하세요.');
  }
}
const editorTarget=()=>document.querySelector('#editor .score-editor__viewport');
const editorButton=action=>$('editor').querySelector('[data-act='+action+']');
const viewButton=action=>$('editor-view-controls').querySelector('[data-act='+action+']');
const inputTarget=target=>target?.closest('input,textarea,[contenteditable=true]');
// 편집기·페이지 목록·곡 목록·입력 요소가 맡지 않는 실행 취소는 되돌리기 알림의 동작을 실행한다.
const noticeUndo=(action,target)=>action==='undo'&&hasUndoNotice()&&!target?.closest('#editor,#editor-options,#editor-view-controls');
function canEdit(action,target){
  if(inputTarget(target))return true;
  if(target?.closest('#pages'))return ['undo','redo','delete'].includes(action);
  if(target?.closest('#entries'))return ['undo','delete'].includes(action);
  if(noticeUndo(action,target))return true;
  if(!editingService)return false;
  const control=editorButton(action);
  return Boolean(control&&!control.disabled);
}
async function runEdit(action,target){
  if(inputTarget(target)){
    if(action==='paste'){
      const text=await navigator.clipboard.readText();
      if(document.activeElement===target)document.execCommand('insertText',false,text);
    }else document.execCommand(action);
    return;
  }
  if(target?.closest('#pages,#entries')){
    const key={undo:'z',redo:'y',delete:'Delete'}[action];
    if(key)target.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey:action!=='delete',bubbles:true,cancelable:true}));
    return;
  }
  if(noticeUndo(action,target)){await runUndoNotice();return;}
  editorButton(action)?.click();
}
function shortcuts(){
  const box=dialog('키보드 단축키');
  const list=el('dl',null,'shortcut-list');
  for(const [keys,meaning] of [
    ['Alt','파일 메뉴 열기'],['F6 / Shift+F6','작업 영역 이동'],['Shift+F10','선택한 항목의 메뉴'],
    ['Ctrl+N / Ctrl+S','새 악보집 / 저장'],['Ctrl+Z / Ctrl+Y','실행 취소 / 다시 실행'],
    ['V / T / M','선택 / 텍스트 / 가림'],['P','파트 도장'],['B / H / E','펜 / 형광펜 / 지우개'],
    ['U / S / X / A','최근 기호 / 슬래시 / X 표시 / 화살표'],['C','선택한 악보의 자르기 모드'],
    ['F2','곡 순서에서 곡 이름 변경 · 악보집 목록에서 악보집 이름 변경'],['Alt+↑ / Alt+↓','곡 순서 변경'],
    ['Delete / Backspace','선택한 객체 삭제 · 곡 순서에서는 Delete로 곡 제거 · 페이지 목록에서는 선택한 페이지 제거'],
    ['방향키 / Shift+방향키','선택한 객체를 1pt / 10pt 이동'],['Ctrl+A','현재 페이지의 모든 객체 선택'],
    ['Ctrl+B / Ctrl+I','선택한 텍스트 · 편집 중인 글자의 굵게 / 기울임'],
    ['Ctrl+] / Ctrl+[','선택한 객체를 한 단계 앞으로 / 뒤로 (Shift를 함께 누르면 맨 앞 / 맨 뒤)'],
    ['객체 우클릭 / ContextMenu / Shift+F10','순서 메뉴 열기 (앞으로·뒤로 보내기)'],
    ['Ctrl+휠','포인터를 중심으로 확대·축소'],['Space+드래그','악보 화면 이동']
  ])list.append(el('dt',keys),el('dd',meaning));
  box.append(list);
}
function enableWorkspace(){
  for(const region of document.querySelectorAll('#app-menu, main > header, main > section'))region.inert=false;
  mountAppUpdate(api,prepareUpdateInstall);
  for(const b of document.querySelectorAll('[data-nav]'))b.onclick=handle(()=>{
    if(b.dataset.nav!==view)navigate(b.dataset.nav,{edit:b.dataset.nav==='service'&&returnToEditor});
  });
  const properties=()=>layout.showProperties('document',{focus:true});
  for(const [id,fn] of Object.entries({create,save,'add-song':chooseSong,'find-first':chooseSong,'import-first':()=>pickFiles(),
    'back-to-books':backToBooks,'preview-book':bookPreview,'page-actions':pageActions,'document-info':properties}))$(id).onclick=handle(fn);
  mountCommands({canEdit,edit:runEdit,setTheme:mode=>api.setTheme(mode).catch(()=>{}),commands:{
    create,save,properties,preview:bookPreview,export:exportService,exportSettings:openPdfLayoutSettings,cover:addCover,pageActions,blankPage:()=>addBlankPage(),chords,shortcuts,backup:settings,
    books:()=>showBooks(),library:()=>navigate('library'),songPicker:chooseSong,
    importSong:()=>pickFiles(),importPages:()=>pickFiles(null,'pages'),importCanvas:()=>pickFiles(null,'page'),
    outline:layout.toggleOutline,inspector:layout.toggleInspector,fit:()=>viewButton('fit')?.click(),
    fitWidth:()=>editor.fitWidth(),pan:()=>$('editor-view-controls').querySelector('[data-tool=pan]')?.click()
  }});
  const workspace=$('workspace'),songZone=$('song-import-zone'),pagesZone=$('pages'),
    pageZone=$('editor').querySelector('.score-editor__viewport');
  const pageHint=$('page-drop-hint'),pagesHint=$('pages-drop-hint');
  const canImportFiles=()=>editingService&&!$('modal').open;
  const ownsFileInput=node=>node.closest?.('input,textarea,select,[contenteditable=true],[popover]');
  function dropZone(node){
    if(ownsFileInput(node))return null;
    if(node.closest?.('[data-tab=pages]'))return pagesZone;
    if(node.closest?.('[data-tab=songs], .workspace-view button[aria-controls=workspace-outline]'))return songZone;
    if(node.closest?.('.score-editor__viewport,#empty-start'))return pageZone;
    if(node.closest?.('#pages')===pagesZone)return pagesZone;
    if(node.closest?.('#song-import-zone')===songZone&&(!node.closest('button')||node.closest('#add-song,#entries .list-btn')))return songZone;
    return null;
  }
  let highlighted=null;
  function highlight(zone){
    if(zone===highlighted)return;
    if(highlighted)delete highlighted.dataset.fileTarget;
    highlighted=zone;
    if(zone)zone.dataset.fileTarget='';
  }
  function clearPagesHint(){
    if(pagesHint.hidden)return;
    pagesHint.hidden=true;
    pageList.markDrop(null);
  }
  function clearHints(keep=false){
    layout.finishTabDrag(keep);
    highlight(null);
    clearPagesHint();
    delete workspace.dataset.fileDrag;
  }
  function showPagesHint(event){
    const position=pageList.fileDropPosition(event);
    const ownerId=pageImportTarget(doc,position,entryId).owner;
    const owner=doc.entries.find(entry=>entry.id===ownerId);
    pageList.markDrop(position);
    pagesHint.textContent='새 페이지로 삽입 · '+(owner?'곡 「'+owner.title+'」':'악보집 페이지');
    pagesHint.style.left=(pagesZone.getBoundingClientRect().right+12)+'px';
    pagesHint.style.top=Math.min(event.clientY,window.innerHeight-42)+'px';
    pagesHint.hidden=false;
  }
  function showHints(event){
    if(!event.dataTransfer?.types.includes('Files'))return;
    event.preventDefault();
    if(!canImportFiles()){
      event.dataTransfer.dropEffect='none';clearHints();return;
    }
    const zone=dropZone(event.target);
    event.dataTransfer.dropEffect=zone?'copy':'none';
    const message=currentPage()?'여기에 놓아 현재 페이지에 삽입':'여기에 놓아 새 곡 추가';
    if(pageHint.textContent!==message)pageHint.textContent=message;
    workspace.toggleAttribute('data-file-drag',true);
    highlight(zone);
    if(zone===pagesZone)showPagesHint(event);
    else clearPagesHint();
  }
  for(const type of ['dragenter','dragover'])window.addEventListener(type,event=>{
    const target=event.target.closest?.('[data-tab], .workspace-view button[aria-controls=workspace-outline]');
    const types=event.dataTransfer?.types??[];
    if(target&&canImportFiles()&&(types.includes('Files')||types.includes('application/x-scorefolio-pages'))){
      layout.dragToTab(target.dataset.tab??'both');
    }
    showHints(event);
  },true);
  window.addEventListener('dragleave',event=>{
    if(!event.relatedTarget)clearHints();
    else if(pagesZone.contains(event.target)&&!pagesZone.contains(event.relatedTarget))clearPagesHint();
  });
  window.addEventListener('dragend',()=>clearHints());
  window.addEventListener('drop',event=>{
    clearHints(!event.dataTransfer?.types.includes('application/x-scorefolio-pages')&&Boolean(dropZone(event.target)));
  },true);
  window.addEventListener('drop',handle(async event=>{
    const files=[...(event.dataTransfer?.files??[])];
    if(!files.length||event.defaultPrevented)return;
    event.preventDefault();
    if(!canImportFiles())return;
    const zone=dropZone(event.target);
    if(!zone)return;
    if(zone===pagesZone){
      await importFiles(files,fileDestination('pages',undefined,undefined,pageList.fileDropPosition(event)));
      return;
    }
    const mode=zone===pageZone&&currentPage()?'page':'song';
    await importFiles(files,fileDestination(mode,undefined,editor.dropPoint(event)));
  }));
  window.addEventListener('paste',handle(async event=>{
    if(!canImportFiles()||event.defaultPrevented||ownsFileInput(event.target))return;
    const files=[...(event.clipboardData?.files??[])];
    if(!files.length)return;
    event.preventDefault();
    const mode=currentPage()?'page':'song';
    await importFiles(files,fileDestination(mode));
  }));
  window.addEventListener('keydown',handle(async e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229||document.querySelector('dialog[open],[popover]:popover-open'))return;
    const key=e.key.toLowerCase();
    if(key==='escape'&&headerMode&&e.target.closest?.('#page-fields')){
      e.preventDefault();exitHeaderMode();editorTarget().focus();return;
    }
    if(e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&key==='z'&&hasUndoNotice()&&!inputTarget(e.target)&&!e.target.closest?.('#pages,#entries,#editor')){
      e.preventDefault();await runUndoNotice();return;
    }
    if(e.ctrlKey&&!e.altKey&&!e.metaKey&&(key==='s'||key==='n')){
      e.preventDefault();
      if(key==='n')await create();
      else if(editingService)await save();
    }
    if(e.key==='F6'&&!e.altKey&&!e.ctrlKey){
      const areas=editingService?[
        [editorTarget(),document.querySelector('.editing')],
        [$('workspace-outline').querySelector('[aria-selected=true]'),$('workspace-outline')],
        [$('app-menu').querySelector('[data-menu]'),$('app-menu')],
        [$('close-inspector'),$('workspace-inspector')],
        [$('editor-view-controls').querySelector('button'),$('editor-view-controls')]
      ]:[[$('app-menu').querySelector('[data-menu]'),$('app-menu')],[$(view+'-view').querySelector('input,button'),$(view+'-view')]];
      const available=areas.filter(([focus])=>focus?.getClientRects().length);
      const from=available.findIndex(([,region])=>region.contains(document.activeElement));
      const to=from<0?0:(from+available.length+(e.shiftKey?-1:1))%available.length;
      if(available[to]){e.preventDefault();available[to][0].focus({preventScroll:true});}
    }
  }));
}
try{
  await Promise.all([formats.load(),prepareHeaderFont({format:Object.keys(FONTS).map(font=>({font}))})]);
  await refresh();
  const draft=await api.loadDraft();
  setDoc(draft,{draft:!!draft});
  enableWorkspace();
  status(draft?'편집 중이던 초안을 복구했습니다.':'준비됨');
}catch(e){
  status('라이브러리를 열지 못했습니다. '+e.message,true);
  const restore=button('백업에서 복원',async()=>{if(await withBusy('backupRestore','백업 확인 중…',()=>api.restore()))location.reload();});
  restore.dataset.command='backupRestore';
  $('status').after(button('다시 시도',()=>location.reload()),restore);
}
