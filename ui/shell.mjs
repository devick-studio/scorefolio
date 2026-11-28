import {newService,bookLabels,serviceDisplayName,servicePdfName,createEntry,sourcePages,emptyPage,attachVersion,duplicateService,clonePage,applyForm,fitDefaultScoreBelowHeader,setPageMargin} from '../domain/document.mjs';
import {transpose} from '../domain/chords.mjs';
import {assetMime} from '../domain/asset-mime.mjs';
import {inspectAsset,pageHeaderBottom,prepareHeaderFont} from './scene.mjs';
import {mountEditor} from './editor.mjs';
import {PageSequence} from '../domain/page-sequence.mjs';
import {mountPageList} from './page-list.mjs';
import {editHeaderStyles} from './header-styles.mjs';
import {createSongbooks} from './songbooks.mjs';
import {createLibrary} from './library.mjs';
import {$,el,button,field,row,dialog,closeDialog,tags,status,handle} from './controls.mjs';

const api=window.folio;
let catalog={songs:[],services:[],folders:[]}, doc=null,pageId=null,entryId=null,view='service',dirty=false,queue=Promise.resolve(),generation=0;
let editingService=false,saving=null;
const currentPage=()=>doc?.pages.find(p=>p.id===pageId);
const currentEntry=()=>doc?.entries.find(e=>e.id===entryId);
const sequence=new PageSequence();
const getAsset=id=>api.asset(id);
const pageList=mountPageList($('pages'),{sequence,getAsset,onError:status,
  onSelect(id,event){
    editor.flush();sequence.select(id,event);
    pageId=sequence.pageId;entryId=sequence.entryId;drawOutline();drawPage();
  },onAction:editSequence});
function editSequence(action){
  editor.flush();
  if(action()){
    pageId=sequence.pageId;entryId=sequence.entryId;changed();drawOutline();drawPage();
  }
  pageList.focus();
}
function pageChanged(page){
  const i=doc?.pages.findIndex(p=>p.id===page.id);
  if(i>=0){doc.pages[i]=page;pageList.refreshPage(page);changed();}
}
const editor=mountEditor($('editor'),{getAsset,onStatus:status,onChange:pageChanged,
  onDraftPage:pageChanged,canPasteScore:id=>!!doc?.entries.some(entry=>entry.id===id)});
function setSaveState(message){
  const label=$('save-state');
  if(label.textContent!==message)label.textContent=message;
  label.classList.toggle('error',message==='저장 실패');
}
function changed(){
  if(!doc)return;
  dirty=true;
  setSaveState('변경 사항 있음');
  const revision=++generation,snapshot=structuredClone(doc);
  queue=queue.then(async()=>{
    if(revision!==generation)return;
    await api.saveDraft(snapshot);
    if(revision===generation&&saving?.revision!==revision)status('초안 자동 저장됨');
  }).catch(e=>status('초안 저장 실패 · '+e.message,true));
}
async function refresh(){
  const [listing,folders]=await Promise.all([api.list(),api.listFolders()]);
  catalog={...listing,folders};
  if(view==='service'&&!editingService)drawServiceHome();
  if(view==='library')library.draw();
}
async function save(){
  editor.flush();
  if(!doc)return;
  const target=doc,revision=generation;
  if(saving?.target===target&&saving.revision===revision)return saving.done;
  const snapshot=structuredClone(target);
  const current=()=>doc===target&&generation===revision;
  const write=queue.then(()=>api.saveService(snapshot));
  queue=write.catch(()=>{});
  const attempt={target,revision};
  saving=attempt;
  $('save').disabled=true;
  setSaveState('저장 중…');
  status('악보집 저장 중…');
  attempt.done=(async()=>{
    try{
      const data=await write;
      if(current()){
        dirty=false;
        setSaveState('저장됨');
        status('악보집 저장됨 · '+serviceDisplayName(data));
      }
      try{await refresh();}
      catch(error){status('악보집 목록을 새로 고치지 못했습니다. '+error.message,true);}
    }catch(error){
      if(current())setSaveState('저장 실패');
      throw error;
    }finally{
      if(saving===attempt){saving=null;$('save').disabled=false;}
    }
  })();
  return attempt.done;
}
async function canReplace(){
  editor.flush();
  if(dirty && !confirm('현재 악보집을 저장하고 이동할까요? 취소하면 편집을 계속합니다.'))return false;
  if(dirty)await save();
  return !dirty;
}
function setDoc(next,{draft=false}={}){
  editor.show(null);
  if(!next || next.id!==doc?.id || !next.entries.some(e=>e.id===entryId))entryId=next?.entries[0]?.id;
  doc=next;pageId=doc?.pages[0]?.id;dirty=draft;
  if(next){
    const saved=!draft && catalog.services.some(service=>service.id===next.id);
    setSaveState(saved?'저장됨':'변경 사항 있음');
  }
  if(doc){sequence.sync(doc,pageId,entryId,{opening:true});entryId=sequence.entryId;}
  $('metadata').replaceChildren();
  navigate('service',{edit:true});
}
function navigate(name,{edit=false}={}){
  editor.flush();view=name;
  editingService=name==='service'&&edit&&!!doc;
  const titles={service:'악보집',library:'곡 라이브러리'};
  $('heading').textContent=editingService?serviceDisplayName(doc):titles[name];
  $('back-to-books').hidden=!editingService;
  for(const k of Object.keys(titles))$(k+'-view').hidden=k!==name;
  for(const button of document.querySelectorAll('[data-nav]')){
    const active=button.dataset.nav===name;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  $('save').hidden=!editingService;
  $('save-state').hidden=!editingService;
  $('create').classList.toggle('primary',name==='service'&&!editingService);
  $('service-home').hidden=editingService;
  $('workspace').hidden=!editingService;
  if(editingService)drawService();
  else if(name==='service')drawServiceHome();
  if(name==='library')library.draw();
}
async function create(){
  if(!await canReplace())return;
  const next=newService();
  if(view==='service'&&!editingService&&books.folderId)next.folderId=books.folderId;
  setDoc(next);changed();$('metadata').querySelector('input')?.focus();
}
async function openService(id,songId){
  if(doc?.id===id){
    navigate('service',{edit:true});
  }else{
    if(!await canReplace())return;
    const target=doc,revision=generation;
    const record=await api.service(id);
    if(doc!==target||generation!==revision)return;
    if(!record){await refresh();status('악보집을 찾을 수 없습니다.',true);return;}
    setDoc(record);
  }
  if(songId){
    const entries=doc.entries.filter(item=>item.songId===songId);
    const ids=new Set(entries.map(item=>item.id));
    const page=doc.pages.find(page=>page.items.some(item=>item.kind==='score'&&ids.has(item.entryId)));
    if(page){
      const score=page.items.find(item=>item.kind==='score'&&ids.has(item.entryId));
      selectEntry(score.entryId);
    }else{
      pageId=null;entryId=entries[0]?.id;
      drawSelection();drawPage();
      status('현재 편집본에 이 곡의 악보가 배치된 페이지가 없습니다.');
    }
    $('entries').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  }else $('metadata').querySelector('input')?.focus({preventScroll:true});
}
function backToBooks(){
  navigate('service');
  $('songbooks').querySelector('input')?.focus({preventScroll:true});
}
function drawServiceHome(){
  const current=$('service-current');
  current.replaceChildren();
  if(doc){
    const info=el('div');
    info.append(el('small',dirty?'편집 중인 악보집':'열려 있는 악보집','muted'),el('strong',serviceDisplayName(doc)));
    current.append(info,button('편집 계속',()=>openService(doc.id)));
  }
  books.draw();
}
function drawService(){
  const meta=$('metadata');
  const metadataChanged=()=>{
    $('heading').textContent=serviceDisplayName(doc);
    changed();
  };
  const metaField=(key,label,options)=>field(label,doc[key],{...options,oninput:value=>{doc[key]=value;metadataChanged();}});
  const name=metaField('title','악보집 이름');
  name.wrap.classList.add('service-name');
  name.control.placeholder='예: 주일 2부, 합창 연습';
  name.control.setAttribute('aria-label','악보집 이름');
  name.control.setAttribute('aria-describedby','service-name-optional');
  const optional=el('small',' (선택)','field-optional');optional.id='service-name-optional';
  name.wrap.firstElementChild.append(optional);
  const date=metaField('date','날짜',{type:'date'});
  const actions=el('div',null,'actions metadata-actions');
  actions.append(button('악보집 미리보기',()=>bookPreview(0)),button('PDF 내보내기',exportService));
  const primary=el('div',null,'metadata-primary');
  primary.append(name.wrap,date.wrap,actions);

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
  details.append(el('summary','분류 및 추가 정보'),fields);
  meta.replaceChildren(primary,details);
  drawOutline();drawPage();
}
function drawOutline(){
  const entries=$('entries');entries.replaceChildren();
  doc.entries.forEach((entry,i)=>{
    const title=(i+1)+'. '+entry.title;
    const select=button(title,()=>selectEntry(entry.id),'list-btn');
    if(entry.key?.trim()){
      const key=el('span',entry.key,'entry-key');
      key.title='이 악보집의 편곡 조';
      select.setAttribute('aria-label',title);
      select.setAttribute('aria-description','편곡 조 '+entry.key);
      select.append(key);
    }
    select.dataset.entryId=entry.id;
    select.setAttribute('aria-keyshortcuts','F2 Shift+F10');
    select.title='더블클릭 또는 우클릭하여 곡 설정 · F2로 이름 변경';
    const open=rename=>{select.focus();if(entry.id!==entryId)selectEntry(entry.id);entrySettings(rename);};
    select.ondblclick=handle(()=>open(false));
    select.oncontextmenu=handle(event=>{event.preventDefault();open(false);});
    select.onkeydown=handle(event=>{
      if(event.key==='F2'||(event.shiftKey&&event.key==='F10')){
        event.preventDefault();open(event.key==='F2');
      }
    });
    entries.append(select);
  });
  drawSelection();
}
function drawSelection(){
  const selected=doc.entries.findIndex(e=>e.id===entryId);
  $('entry-up').disabled=selected<=0;
  $('entry-down').disabled=selected<0||selected===doc.entries.length-1;
  $('entry-remove').disabled=selected<0;
  for(const entry of $('entries').children){
    const current=entry.dataset.entryId===entryId;
    entry.classList.toggle('current',current);
    entry.setAttribute('aria-pressed',String(current));
  }
  sequence.sync(doc,pageId,entryId);pageList.draw();
}
function selectEntry(id){
  editor.flush();entryId=id;
  const page=doc.pages.find(p=>p.items.some(o=>o.entryId===id));
  if(page){sequence.select(page.id);pageId=page.id;}
  drawSelection();drawPage();
}
function drawPage(){
  const p=currentPage(),bar=$('page-fields');bar.replaceChildren();
  if(p){
    function updateHeader(page,key,value){
      page[key]=value;
      fitDefaultScoreBelowHeader(page,pageHeaderBottom(page));
    }
    function editHeader(key,value){
      editor.flush();updateHeader(currentPage(),key,value);changed();editor.show(currentPage());drawOutline();
    }
    const f=field('이 페이지 송폼',p.form,{oninput:value=>editHeader('form',value)});
    const k=field('표시 키',p.key,{oninput:value=>editHeader('key',value)});
    const format=button('송폼·키 서식',()=>{
      editor.flush();
      const active=currentPage();
      const sameSong=page=>entryId && page.items.some(item=>item.kind==='score' && item.entryId===entryId);
      editHeaderStyles(active,Boolean(sameSong(active)),(styles,all)=>{
        for(const page of doc.pages){
          if(page.id!==active.id && !(all && sameSong(page)))continue;
          page.headerStyles=structuredClone(styles);
          fitDefaultScoreBelowHeader(page,pageHeaderBottom(page));
        }
        changed();drawOutline();drawPage();
      });
    });
    bar.append(f.wrap,k.wrap,format,button('곡 전체에 적용',()=>{
      editor.flush();
      for(const page of applyForm(doc,currentPage(),entryId,f.control.value,true))fitDefaultScoreBelowHeader(page,pageHeaderBottom(page));
      changed();drawOutline();drawPage();
    }));
  }
  editor.show(p??null,{keepHistory:true});
}
async function exportPages(pages,name){editor.flush();if(await api.exportPdf(pages,name))status('PDF 내보내기 완료');}
function exportService(){return exportPages(doc.pages,servicePdfName(doc));}
async function bookPreview(index){
  editor.flush();if(!doc.pages.length)return status('먼저 악보를 추가하세요.');
  const {renderPage}=await import('./scene.mjs'), box=dialog('악보집 미리보기');
  const sheet=document.createElementNS('http://www.w3.org/2000/svg','svg');sheet.classList.add('preview-page');
  box.append(sheet);const prev=button('이전 장',()=>bookPreview(index-1)),next=button('다음 장',()=>bookPreview(index+1));
  prev.disabled=!index;next.disabled=index===doc.pages.length-1;
  box.append(row(prev,el('span',(index+1)+' / '+doc.pages.length),next,button('PDF 내보내기',exportService)));
  await renderPage(sheet,doc.pages[index],id=>api.asset(id));
}
async function importFiles(files,song){
  if(!files.length)return;
  if(!doc)setDoc(newService());
  else navigate('service',{edit:true});
  editor.flush();
  const target=doc;
  let duplicates=0;
  for(const file of files){
    const bytes=new Uint8Array(file.bytes), mime=assetMime(bytes);
    if(!mime)throw new Error('PDF, PNG 또는 JPEG 악보를 선택하세요.');
    const sizes=await inspectAsset(bytes,mime);
    if(!sizes.length)throw new Error('악보에 읽을 수 있는 페이지가 없습니다.');
    if(target!==doc)throw new Error('악보집이 변경되어 가져오기를 중단했습니다.');
    const e=createEntry(song?.title??file.name.replace(/\.[^.]+$/,''),'',song?.id);
    const asset=await api.putAsset(bytes,mime,e.versionId);
    if(target!==doc) {
      await api.cancelImport(e.versionId);
      throw new Error('악보집이 변경되어 가져오기를 중단했습니다.');
    }
    e.assetId=asset.id;
    if(asset.duplicate)duplicates++;
    if(song)e.tags=[...song.tags];
    const pp=sourcePages(e,sizes);doc.entries.push(e);doc.pages.push(...pp);entryId=e.id;pageId=pp[0].id;changed();
    drawOutline();drawPage();
  }
  await queue;status(duplicates?'이미 등록한 파일의 원본을 재사용했습니다.':'악보를 추가했습니다. 악보집을 저장하면 라이브러리에 등록됩니다.');
}
async function pickFiles(song){const files=await api.pickFiles();if(files.length){closeDialog();await importFiles(files,song);}}
function rearrange(list,index,delta){
  const next=index+delta;if(index<0||next<0||next>=list.length)return false;
  [list[index],list[next]]=[list[next],list[index]];return true;
}
function entrySettings(rename){
  editor.flush();const e=currentEntry();if(!e)return status('곡을 먼저 선택하세요.');
  const heading=rename?'곡 이름 변경':'곡 설정';
  const box=dialog(heading,{showClose:false}),fields=[];
  function addField(container,key,label){
    const f=field(label,Array.isArray(e[key])?e[key].join(', '):e[key]);
    container.append(f.wrap);fields.push([key,f.control]);return f;
  }
  const basics=el('div',null,rename?'':'song-settings-fields song-settings-basic');
  const {control:title}=addField(basics,'title','곡명');
  box.append(basics);
  if(!rename){
    const originalKey=addField(basics,'originalKey','원본 키');
    const optional=el('small',' (선택)','field-optional');optional.setAttribute('aria-hidden','true');
    originalKey.wrap.firstElementChild.append(optional);
    const details=el('details',null,'song-settings-details');
    const options=el('div',null,'song-settings-fields');
    addField(options,'tags','곡 태그 (쉼표로 구분)');addField(options,'label','편곡 라벨');
    details.append(el('summary','추가 곡 설정'),options);
    const versionAction=async method=>{
      if(box.inert)return;
      apply();
      const modal=$('modal');
      const preventCancel=event=>event.preventDefault();
      modal.addEventListener('cancel',preventCancel);
      box.inert=true;
      try {
        await queue;
        doc=await api[method](doc,e.id);
        changed();closeDialog();drawService();await refresh();
      } finally {
        box.inert=false;
        modal.removeEventListener('cancel',preventCancel);
      }
    };
    const libraryActions=el('details',null,'song-settings-details');
    libraryActions.append(el('summary','라이브러리에 저장'),row(button('새 편곡으로 저장',()=>versionAction('saveArrangement')),
      button('라이브러리 새 버전으로 저장',()=>versionAction('saveVersion'))));
    box.append(details,libraryActions);
  }
  function apply(){
    if(!title.value.trim())throw new Error('곡명을 입력하세요.');
    for(const [key,control] of fields)e[key]=key==='tags'?tags(control.value):control.value.trim();
    changed();drawOutline();
  }
  const applyAndClose=()=>{
    apply();closeDialog();
    [...$('entries').children].find(entry=>entry.dataset.entryId===e.id)?.focus();
  };
  title.onkeydown=handle(event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();applyAndClose();}});
  const actions=row(button('닫기',closeDialog),button(rename?'이름 변경':'악보집에 적용',applyAndClose,'primary'));
  actions.classList.add('song-settings-actions');
  box.append(actions);
  title.focus();
  if(rename)title.select();
}
function moveEntry(delta){
  editor.flush();
  if(!rearrange(doc.entries,doc.entries.findIndex(e=>e.id===entryId),delta))return;
  const order=new Map(doc.entries.map((e,i)=>[e.id,i]));
  const priority=p=>Math.min(...p.items.filter(o=>o.kind==='score').map(o=>order.get(o.entryId)));
  doc.pages.sort((a,b)=>priority(a)-priority(b));changed();drawService();
}
function removeEntry(){
  const e=currentEntry();
  if(!e||!confirm('이 악보집에서 선택한 곡과 연결 마킹을 제거할까요?'))return;
  editor.flush();
  doc.entries=doc.entries.filter(x=>x.id!==e.id);
  doc.pages=doc.pages.filter(p=>{
    const ids=new Set(p.items.filter(o=>o.entryId===e.id).map(o=>o.id));
    p.items=p.items.filter(o=>!ids.has(o.id)&&!ids.has(o.parentId));return !ids.size||p.items.length;
  });
  entryId=doc.entries[0]?.id;pageId=doc.pages[0]?.id;changed();drawService();
}
function pageActions(){
  editor.flush();const box=dialog('페이지 관리'),p=currentPage(),i=doc.pages.indexOf(p);
  const action=fn=>{fn();closeDialog();changed();drawService();};
  const listAction=fn=>{closeDialog();editSequence(fn);};
  box.append(button('빈 페이지 추가',()=>action(()=>{const page=emptyPage();doc.pages.splice(i+1,0,page);pageId=page.id;})));
  if(!p)return;
  const margin=field('추가 여백 (mm)',p.margin??0,{type:'number'});
  box.append(row(margin.wrap,button('여백 적용',()=>action(()=>setPageMargin(p,margin.control.valueAsNumber)))));
  box.append(row(button('페이지 복제',()=>action(()=>{const c=clonePage(p);doc.pages.splice(i+1,0,c);pageId=c.id;})),
    button('앞으로 이동',()=>listAction(()=>sequence.step(-1))),button('뒤로 이동',()=>listAction(()=>sequence.step(1))),
    button('페이지 삭제',()=>listAction(()=>sequence.remove()))));
  if(doc.pages.length>1){
    const list=el('select');list.setAttribute('aria-label','합칠 페이지');
    doc.pages.forEach((other,j)=>{if(j!==i){const opt=el('option',(j+1)+'쪽');opt.value=other.id;list.append(opt);}});
    box.append(row(list,button('선택한 페이지를 현재 장에 합치기',()=>action(()=>{
      const source=doc.pages.find(other=>other.id===list.value);
      const incoming=clonePage(source);p.items.push(...incoming.items);
      doc.pages=doc.pages.filter(other=>other!==source);
    }))));
  }
}
async function addVersion(song,a,v){
  if(!doc)setDoc(newService());
  editor.flush();const e=attachVersion(doc,v);e.title=song.title;e.tags=[...song.tags];e.label=a.label;e.originalKey=song.sources.find(src=>src.assetId===a.assetId)?.originalKey??e.originalKey;
  entryId=e.id;pageId=doc.pages.find(p=>p.items.some(o=>o.entryId===e.id))?.id;
  closeDialog();navigate('service',{edit:true});changed();
}
async function duplicateBook(id){
  if(!await canReplace())return;
  const target=doc,revision=generation;
  const source=await api.service(id);
  if(target!==doc||revision!==generation)return;
  if(!source){await refresh();status('악보집을 찾을 수 없습니다.',true);return;}
  setDoc(duplicateService(source));changed();$('metadata').querySelector('input')?.focus();
}
async function deleteBook(id){
  const book=catalog.services.find(item=>item.id===id);
  if(!book)return false;
  const draftWarning=doc?.id===id&&dirty?' 편집 중인 초안도 삭제됩니다.':'';
  const targetName=[book.title?.trim()&&book.date,book.time,serviceDisplayName(book)].filter(Boolean).join(' · ');
  if(!confirm('「'+targetName+'」 악보집을 삭제할까요?'+draftWarning+' 곡 라이브러리의 악보는 보존됩니다.'))return false;
  editor.flush();
  await queue;
  await api.deleteService(id);
  if(doc?.id===id)setDoc(null);
  await refresh();
  return true;
}
const books=createSongbooks($('songbooks'),{
  catalog:()=>catalog,openBook:openService,duplicateBook,deleteBook,
  async editClassification(id){
    await openService(id);
    if(!editingService||doc?.id!==id)return;
    $('metadata').querySelector('details').open=true;
    $('document-folder').focus();
  },
  async createFolder(name){const folder=await api.createFolder(name);await refresh();return folder;},
  async deleteFolder(id){
    if(doc?.folderId===id)throw new Error('열려 있는 악보집을 다른 폴더로 옮겨 저장한 뒤 삭제하세요.');
    await queue;
    await api.deleteFolder(id);
    await refresh();
  }
});
const library=createLibrary({api,refresh,catalog:()=>catalog,addVersion,importSong:pickFiles,exportPages,
  history:id=>{books.filterSong(id);navigate('service');$('songbooks').querySelector('input')?.focus({preventScroll:true});}});
function chords(){
  const box=dialog('조옮김 계산기'),from=field('원래 조','C'),to=field('인도할 조','D'),input=field('코드 진행','',{multi:true}),output=field('계산 결과','',{multi:true});
  input.control.placeholder='C  G/B  Am  F';output.control.readOnly=true;
  const show=()=>{try{output.control.value=input.control.value.trim()?transpose(input.control.value,from.control.value,to.control.value):'';}catch(e){output.control.value='';status(e.message,true);}};
  for(const f of [from,to,input])f.control.oninput=show;
  box.append(row(from.wrap,to.wrap),input.wrap,output.wrap,button('결과 복사',async()=>{if(output.control.value){await navigator.clipboard.writeText(output.control.value);status('코드 진행을 복사했습니다.');}}),el('p','계산 결과는 코드에만 적용됩니다. 오선의 음표와 조표는 원본을 유지합니다.','muted'));input.control.focus();
}
function settings(){
  const box=dialog('백업 및 복원');const loc=el('p',null,'muted');api.location().then(p=>loc.textContent=p);
  box.append(loc,row(button('전체 라이브러리 백업',async()=>{editor.flush();await queue;if(await api.backup())status('백업 및 무결성 검사 완료');}),
    button('다른 폴더로 복원',async()=>{editor.flush();await queue;if(await api.restore()){++generation;books.reset();closeDialog();await refresh();const restored=await api.loadDraft();setDoc(restored,{draft:!!restored});status('검증된 라이브러리로 전환했습니다.');}})));
}
function enableWorkspace(){
  for(const region of document.querySelectorAll('body > .rail, main > header, main > section'))region.inert=false;
  for(const b of document.querySelectorAll('[data-nav]'))b.onclick=handle(()=>navigate(b.dataset.nav));
  for(const [id,fn] of Object.entries({create,save,import:()=>pickFiles(),choose:()=>navigate('library'),
    'back-to-books':backToBooks,'entry-up':()=>moveEntry(-1),'entry-down':()=>moveEntry(1),'entry-remove':removeEntry,'page-actions':pageActions,chords,settings}))$(id).onclick=handle(fn);
  window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
  window.addEventListener('drop',handle(async e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();if($('modal').open)return;const files=await Promise.all([...e.dataTransfer.files].map(async f=>({name:f.name,bytes:await f.arrayBuffer()})));await importFiles(files);}));
  window.addEventListener('paste',handle(async e=>{
    if($('modal').open||e.target.closest?.('input,textarea,select,[contenteditable=true]'))return;
    const files=[...(e.clipboardData?.files??[])].filter(f=>f.type.startsWith('image/'));
    if(!files.length||e.defaultPrevented)return;e.preventDefault();
    await importFiles(await Promise.all(files.map(async f=>({name:f.name||'클립보드 악보',bytes:await f.arrayBuffer()}))));
  }));
  window.addEventListener('keydown',handle(async e=>{
    if(e.ctrlKey&&e.key.toLowerCase()==='s'&&!$('modal').open){e.preventDefault();if(editingService)await save();}
  }));
}
try{
  await prepareHeaderFont();
  await refresh();
  const draft=await api.loadDraft();
  setDoc(draft,{draft:!!draft});
  enableWorkspace();
  status(draft?'편집 중이던 초안을 복구했습니다.':'준비됨');
}catch(e){
  status('라이브러리를 열지 못했습니다. '+e.message,true);
  $('status').after(
    button('다시 시도',()=>location.reload()),
    button('백업에서 복원',async()=>{if(await api.restore())location.reload();})
  );
}
