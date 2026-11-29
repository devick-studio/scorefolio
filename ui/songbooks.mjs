import {$,el,button,field,dialog,closeDialog,svg} from './controls.mjs';
import {bookLabels,serviceDisplayName} from '../domain/document.mjs';

const viewKey='scorefolio.songbooks.view';
const unfiled='@none';
const paths={
  search:'M10 3a7 7 0 1 0 .01 14A7 7 0 0 0 10 3Zm5 12 6 6',
  list:'M4 5h16M4 12h16M4 19h16',
  covers:'M3 4h7v16H3zM14 4h7v16h-7z',
  folder:'M3 7V5h6l2 2h10v12H3V7Z',
  more:'M5 12h.1M12 12h.1M19 12h.1',
  book:'M4 3h13a3 3 0 0 1 3 3v15H7a3 3 0 0 1-3-3V3Zm0 15a3 3 0 0 1 3-3h13M8 3v12m3-7h5',
};

function icon(name) {
  const node=svg();
  node.setAttribute('viewBox','0 0 24 24');
  node.setAttribute('aria-hidden','true');
  node.classList.add('book-icon');
  const path=document.createElementNS(node.namespaceURI,'path');
  path.setAttribute('d',paths[name]);
  if(name==='more')path.setAttribute('stroke-width','3.5');
  node.append(path);
  return node;
}

function choices(select,options) {
  const previous=select.value;
  select.replaceChildren(...options.map(([value,text])=>new Option(text,value)));
  if(options.some(([value])=>value===previous))select.value=previous;
}

async function saveFolderChange(panel,save) {
  const controls=panel.querySelectorAll('button,input');
  const modal=$('modal'), wait=event=>event.preventDefault();
  modal.addEventListener('cancel',wait);
  panel.setAttribute('aria-busy','true');
  controls.forEach(control=>{control.disabled=true;});
  try {return await save();}
  finally {
    modal.removeEventListener('cancel',wait);
    panel.removeAttribute('aria-busy');
    controls.forEach(control=>{control.disabled=false;});
  }
}

export function createSongbooks(host,{catalog,openBook,editClassification,duplicateBook,deleteBook,createFolder,deleteFolder,paintCover}) {
  const covers=new IntersectionObserver(changes=>{
    for(const {target,isIntersecting} of changes){
      if(!isIntersecting)continue;
      covers.unobserve(target);
      const sheet=target.querySelector('svg'),hint=target.querySelector('small');
      Promise.resolve(paintCover?.(sheet,target.dataset.bookId)).then(painted=>{
        if(!painted)hint.textContent='페이지 없음';
      }).catch(()=>{hint.textContent='미리보기를 열 수 없음';});
    }
  },{rootMargin:'120px'});
  let view='list';
  try {if(localStorage.getItem(viewKey)==='covers')view='covers';}
  catch { /* 설정을 읽을 수 없는 프로필은 목록으로 연다. */ }
  let songId=null;
  const tools=el('div',null,'book-tools'), finder=el('div',null,'book-search');
  const search=el('input');
  search.type='search';search.id='book-search';search.placeholder='악보집 이름, 날짜, 곡명 검색';
  search.setAttribute('aria-label','악보집 검색');
  finder.append(icon('search'),search);
  const views=el('div',null,'book-views');
  views.setAttribute('role','group');views.setAttribute('aria-label','보기 방식');
  const viewButtons=new Map();
  for(const [mode,name] of [['list','목록'],['covers','표지']]) {
    const toggle=button(name,()=>{
      view=mode;
      try {localStorage.setItem(viewKey,mode);}
      catch { /* 설정을 저장할 수 없어도 현재 창의 보기는 유지한다. */ }
      drawResults();
    });
    toggle.setAttribute('aria-label',name+' 보기');toggle.prepend(icon(mode));
    viewButtons.set(mode,toggle);views.append(toggle);
  }
  tools.append(finder,views);
  const filters=el('aside',null,'book-filters');
  filters.setAttribute('aria-label','악보집 필터');
  const folder=el('select'),label=el('select');
  folder.id='book-folder';folder.setAttribute('aria-label','폴더');
  label.id='book-label';label.setAttribute('aria-label','라벨');
  const add=button('새 폴더',newFolder,'book-text-action');add.prepend(icon('folder'));
  const remove=button('폴더 삭제',removeFolder,'book-text-action');
  const folderActions=el('div',null,'book-folder-actions');folderActions.append(add,remove);
  const folderField=el('label','폴더','book-filter-field');folderField.append(folder);
  const labelField=el('label','라벨','book-filter-field');labelField.append(label);
  filters.append(folderField,folderActions,labelField);
  const summary=el('div',null,'book-summary'),count=el('h2');
  const songFilter=el('span',null,'book-song-filter');
  const clear=button('조건 해제',()=>{reset();search.focus();},'book-text-action');
  summary.append(count,songFilter,clear);
  const columns=el('div',null,'book-columns');
  columns.setAttribute('aria-hidden','true');
  for(const name of ['날짜','악보집 이름','폴더','라벨','수록곡'])columns.append(el('span',name));
  const results=el('ul',null,'book-results');
  const empty=el('div',null,'book-empty');
  const listing=el('section',null,'book-listing');listing.setAttribute('aria-label','악보집 목록');
  listing.append(tools,summary,columns,results,empty);
  host.classList.add('book-browser');host.replaceChildren(filters,listing);

  function selectedFolder() {
    return catalog().folders.find(f=>f.id===folder.value);
  }

  function newFolder() {
    const box=dialog('새 폴더',{showClose:false}),form=el('form',null,'book-dialog');
    const name=field('폴더 이름'),feedback=el('p',null,'book-error');
    feedback.setAttribute('role','alert');name.control.required=true;
    const submit=el('button','만들기','primary');submit.type='submit';
    const cancel=button('취소',closeDialog);cancel.type='button';
    const actions=el('div',null,'book-dialog-actions');actions.append(cancel,submit);
    form.append(name.wrap,feedback,actions);box.append(form);
    form.onsubmit=async event=>{
      event.preventDefault();
      const value=name.control.value.trim();
      if(!value){feedback.textContent='폴더 이름을 입력하세요.';name.control.focus();return;}
      if(submit.disabled)return;
      try {
        const created=await saveFolderChange(form,()=>createFolder(value));
        draw();folder.value=created.id;drawResults();
        closeDialog();folder.focus();
      } catch(error) {feedback.textContent=error.message;name.control.focus();}
    };
    name.control.focus();
  }

  function removeFolder() {
    const current=selectedFolder();
    if(!current)return;
    const used=catalog().services.some(doc=>doc.folderId===current.id);
    const box=dialog('폴더 삭제',{showClose:false});
    const body=el('div',null,'book-dialog');
    body.append(el('p',used?'이 폴더의 악보집을 다른 폴더나 미분류로 옮긴 후 삭제하세요.':'「'+current.name+'」 폴더를 삭제할까요?'));
    const cancel=button(used?'닫기':'취소',closeDialog);
    const actions=el('div',null,'book-dialog-actions');actions.append(cancel);
    if(!used) {
      const feedback=el('p',null,'book-error');
      feedback.setAttribute('role','alert');
      const confirm=button('삭제',async()=>{
        try {
          await saveFolderChange(body,()=>deleteFolder(current.id));draw();closeDialog();folder.focus();
        } catch(error) {feedback.textContent=error.message;cancel.focus();}
      },'danger');
      actions.append(confirm);body.append(feedback);
    }
    body.append(actions);box.append(body);cancel.focus();
  }

  function moreActions(doc,name,index,origin) {
    const box=dialog('악보집 작업',{showClose:false}),body=el('div',null,'book-dialog');
    const classify=button('분류 편집',async()=>{closeDialog();await editClassification(doc.id);});
    const copy=button('악보집 복제',async()=>{closeDialog();await duplicateBook(doc.id);});
    const remove=button('악보집 삭제',async()=>{
      closeDialog();
      if(await deleteBook(doc.id)) {
        const remaining=results.querySelectorAll('.book-open');
        (remaining[Math.min(index,remaining.length-1)]??$('create'))?.focus();
      } else origin.focus();
    },'danger');
    const actions=el('div',null,'book-dialog-actions');
    actions.append(button('닫기',closeDialog),classify,copy,remove);
    body.append(el('strong',name));
    const scheduled=[doc.date,doc.time].filter(Boolean).join(' · ');
    if(scheduled)body.append(el('p',scheduled,'muted'));
    body.append(actions);box.append(body);copy.focus();
  }

  function bookItem(doc,index,folderNames) {
    const name=serviceDisplayName(doc);
    const item=el('li',null,'book-item');
    item.dataset.bookId=doc.id;
    const open=button('',()=>openBook(doc.id,songId),'book-open');
    open.setAttribute('aria-label',name+' 열기');
    const date=el('time',doc.date,'book-date');
    date.dateTime=[doc.date,doc.time].filter(Boolean).join('T');
    if(doc.time)date.append(el('span',' '+doc.time,'book-hour'));
    const title=el('strong',name,'book-title');title.title=name;
    const info=el('span',null,'book-info');
    const titles=doc.entries.map(entry=>entry.title);
    const songs=el('span',titles[0],'book-songs');songs.hidden=!titles.length;
    if(titles.length>1)songs.append(el('span',' · '+titles.slice(1).join(' · '),'book-other-songs'));
    songs.title=titles.join(' · ');
    info.append(title,songs);
    const folder=folderNames.get(doc.folderId),labels=bookLabels(doc).join(' · ');
    const context=el('span',null,'book-context');
    const folderName=el('span',folder,'book-folder-name');folderName.title=folder??'';
    const labelNames=el('span',labels,'book-label-names');labelNames.title=labels;
    context.append(folderName,el('span',folder&&labels?' · ':'','book-context-separator'),labelNames);
    const entryCount=el('span',titles.length+'곡','book-entry-count');
    const description=[date,songs,context,entryCount].filter(node=>node.textContent);
    description.forEach((node,i)=>{node.id='book-info-'+index+'-'+i;});
    const ids=description.map(node=>node.id).join(' ');
    open.setAttribute('aria-describedby',ids);open.append(date,info,context,entryCount);
    if(view==='covers'){
      const preview=el('span',null,'book-page-thumb');
      preview.dataset.bookId=doc.id;
      preview.setAttribute('aria-hidden','true');
      preview.append(svg(),el('small',''));
      open.prepend(preview);covers.observe(preview);
    }
    const more=button('',event=>moreActions(doc,name,index,event.currentTarget),'book-more');
    more.setAttribute('aria-label',name+' 더보기');more.title='더보기';more.setAttribute('aria-haspopup','dialog');more.append(icon('more'));
    more.setAttribute('aria-describedby',ids);
    item.append(open,more);
    return item;
  }

  function drawResults() {
    const {services,folders,songs}=catalog();
    const folderNames=new Map(folders.map(f=>[f.id,f.name]));
    const query=search.value.trim().toLocaleLowerCase();
    const matches=services.filter(doc=>{
      if(folder.value===unfiled && doc.folderId)return false;
      if(folderNames.has(folder.value) && doc.folderId!==folder.value)return false;
      if(label.value && !bookLabels(doc).includes(label.value))return false;
      if(songId && !doc.entries.some(entry=>entry.songId===songId))return false;
      if(!query)return true;
      return [serviceDisplayName(doc),doc.date,doc.time,folderNames.get(doc.folderId),...bookLabels(doc),...doc.entries.map(entry=>entry.title)]
        .some(value=>String(value??'').toLocaleLowerCase().includes(query));
    }).sort((a,b)=>String(b.date??'').localeCompare(String(a.date??'')));
    const filtered=Boolean(query||folder.value||label.value||songId);
    remove.hidden=!selectedFolder();
    clear.hidden=!filtered;songFilter.hidden=!songId;
    if(songId)songFilter.textContent='수록곡 · '+(songs.find(song=>song.id===songId)?.title??'선택한 곡');
    count.textContent='';
    count.append(document.createTextNode(filtered?'검색 결과':'전체 악보집'),el('span',matches.length+'권','book-count'));
    results.dataset.view=view;
    columns.hidden=view!=='list'||!matches.length;
    for(const [mode,toggle] of viewButtons)toggle.setAttribute('aria-pressed',String(mode===view));
    covers.disconnect();
    results.replaceChildren(...matches.map((doc,i)=>bookItem(doc,i,folderNames)));
    results.hidden=!matches.length;empty.hidden=Boolean(matches.length);
    if(!matches.length) {
      empty.replaceChildren(icon(filtered?'search':'book'),el('h3',filtered?'조건에 맞는 악보집이 없습니다':'첫 악보집을 만들어 보세요'),
        el('p',filtered?'조건 해제를 누르면 전체 악보집을 볼 수 있습니다.':'상단의 새 악보집에서 날짜와 곡을 기록하세요.'));
    }
  }

  function draw() {
    const {services,folders}=catalog();
    choices(folder,[['','전체 폴더'],[unfiled,'미분류'],...folders.map(f=>[f.id,f.name])]);
    const labels=[...new Set(services.flatMap(bookLabels))].sort((a,b)=>a.localeCompare(b,'ko'));
    choices(label,[['','전체 라벨'],...labels.map(value=>[value,value])]);
    drawResults();
  }

  function filterSong(id) {
    songId=id;search.value='';folder.value='';label.value='';draw();
  }
  function reset(){filterSong(null);}
  let composing=false;
  search.addEventListener('compositionstart',()=>{composing=true;});
  search.addEventListener('compositionend',()=>{composing=false;drawResults();});
  search.oninput=event=>{if(!composing && !event.isComposing)drawResults();};
  folder.onchange=label.onchange=drawResults;
  return {draw,filterSong,reset,get folderId(){return selectedFolder()?.id??null;}};
}
