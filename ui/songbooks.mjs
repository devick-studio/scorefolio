import {$,el,button,field,handle,dialog,closeDialog,svg} from './controls.mjs';
import {bookLabels,serviceDisplayName} from '../domain/document.mjs';

const viewKey='scorefolio.songbooks.view';
const unfiled='@none';
const bookDragType='application/x-scorefolio-book';
const paths={
  search:'M10 3a7 7 0 1 0 .01 14A7 7 0 0 0 10 3Zm5 12 6 6',
  list:'M4 5h16M4 12h16M4 19h16',
  covers:'M3 4h7v16H3zM14 4h7v16h-7z',
  folder:'M3 7V5h6l2 2h10v12H3V7Z',
  add:'M12 5v14M5 12h14',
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
  const controls=panel.querySelectorAll('button,input,select');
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

export function createSongbooks(host,{catalog,openBook,editClassification,duplicateBook,deleteBook,moveBook,createFolder,renameFolder,deleteFolder,paintCover}) {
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
  let songId=null,folderId='',draggedBookId;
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
  const foldersList=el('div',null,'book-folder-list'),label=el('select');
  foldersList.setAttribute('role','group');foldersList.setAttribute('aria-label','폴더');
  const folderButtons=new Map();
  label.id='book-label';label.setAttribute('aria-label','라벨');
  const add=button('',()=>editFolderName(),'book-folder-add book-text-action');
  add.setAttribute('aria-label','새 폴더');add.title='새 폴더';add.append(icon('add'));
  const folderHeader=el('div',null,'book-folder-header');folderHeader.append(el('h2','폴더'),add);
  const folderPanel=el('section',null,'book-folder-panel');
  folderPanel.append(folderHeader,foldersList);
  const labelField=el('label','라벨','book-filter-field');labelField.append(label);
  filters.append(folderPanel,labelField);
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
  const folderMenu=el('div',null,'entry-menu');
  folderMenu.id='book-folder-menu';folderMenu.popover='auto';folderMenu.setAttribute('role','menu');
  host.classList.add('book-browser');host.replaceChildren(filters,listing,folderMenu);

  let menuOrigin;
  function closeFolderMenu(){
    const origin=menuOrigin;
    folderMenu.hidePopover();origin?.focus({preventScroll:true});
  }
  folderMenu.addEventListener('beforetoggle',event=>{
    if(event.newState!=='closed')return;
    menuOrigin?.setAttribute('aria-expanded','false');menuOrigin=null;
  });
  folderMenu.onkeydown=event=>{
    if(event.key==='Escape'||event.key==='Tab'){
      if(event.key==='Escape')event.preventDefault();
      closeFolderMenu();return;
    }
    const items=[...folderMenu.children],index=items.indexOf(document.activeElement);
    const next={ArrowDown:(index+1)%items.length,ArrowUp:(index+items.length-1)%items.length,Home:0,End:items.length-1}[event.key];
    if(next!==undefined){event.preventDefault();items[next]?.focus();}
  };

  function showFolderMenu(event,folder,origin){
    event.preventDefault();
    if(folderMenu.matches(':popover-open'))folderMenu.hidePopover();
    menuOrigin=origin;
    folderMenu.setAttribute('aria-label',folder.name+' 폴더 작업');
    const rename=button('이름 변경',()=>{closeFolderMenu();editFolderName(folder);});
    const remove=button('삭제',()=>{closeFolderMenu();removeFolder(folder);},'danger');
    for(const item of [rename,remove]){item.setAttribute('role','menuitem');item.tabIndex=-1;}
    folderMenu.replaceChildren(rename,remove);
    origin.focus({preventScroll:true});origin.setAttribute('aria-expanded','true');
    folderMenu.showPopover({source:origin});
    const anchor=origin.getBoundingClientRect(),point=event.type==='contextmenu'&&event.button===2;
    folderMenu.style.left=Math.max(4,Math.min(point?event.clientX:anchor.left,innerWidth-folderMenu.offsetWidth-4))+'px';
    folderMenu.style.top=Math.max(4,Math.min(point?event.clientY:anchor.bottom,innerHeight-folderMenu.offsetHeight-4))+'px';
    rename.focus();
  }

  function selectedFolder() {
    return catalog().folders.find(f=>f.id===folderId);
  }

  function editFolderName(folder) {
    const box=dialog(folder?'폴더 이름 변경':'새 폴더',{showClose:false}),form=el('form',null,'book-dialog');
    const name=field('폴더 이름',folder?.name),feedback=el('p',null,'book-error');
    feedback.setAttribute('role','alert');name.control.required=true;
    const submit=el('button',folder?'변경':'만들기','primary');submit.type='submit';
    const cancel=button('취소',closeDialog);cancel.type='button';
    const actions=el('div',null,'book-dialog-actions');actions.append(cancel,submit);
    form.append(name.wrap,feedback,actions);box.append(form);
    form.onsubmit=async event=>{
      event.preventDefault();
      const value=name.control.value.trim();
      if(!value){feedback.textContent='폴더 이름을 입력하세요.';name.control.focus();return;}
      if(submit.disabled)return;
      try {
        if(folder)await saveFolderChange(form,()=>renameFolder(folder.id,value));
        else folderId=(await saveFolderChange(form,()=>createFolder(value))).id;
        draw();closeDialog();focusFolder(folder?.id);
      } catch(error) {feedback.textContent=error.message;name.control.focus();}
    };
    name.control.focus();
    if(folder)name.control.select();
  }

  function removeFolder(folder) {
    const selected=folderId===folder.id;
    const affected=catalog().services.filter(doc=>doc.folderId===folder.id).length;
    const box=dialog('폴더 삭제',{showClose:false});
    const body=el('div',null,'book-dialog');
    body.append(el('p','「'+folder.name+'」 폴더를 삭제할까요?'));
    if(affected)body.append(el('p','악보집 '+affected+'권이 미분류로 이동합니다.'));
    const feedback=el('p',null,'book-error');feedback.setAttribute('role','alert');
    const cancel=button('취소',closeDialog);
    const confirm=button('삭제',async()=>{
      try {
        await saveFolderChange(body,()=>deleteFolder(folder.id));
        if(selected)folderId=affected?unfiled:'';
        draw();closeDialog();focusFolder();
      } catch(error) {feedback.textContent=error.message;cancel.focus();}
    },'danger');
    const actions=el('div',null,'book-dialog-actions');actions.append(cancel,confirm);
    body.append(feedback,actions);box.append(body);cancel.focus();
  }

  function focusFolder(id=folderId){
    folderButtons.get(id)?.focus({preventScroll:true});
  }

  function focusMovedBook(id,selector){
    const item=[...results.children].find(node=>node.dataset.bookId===id);
    if(item)item.querySelector(selector).focus({preventScroll:true});
    else focusFolder();
  }

  function moveFolderDialog(doc,name,origin) {
    closeDialog();origin.focus({preventScroll:true});
    const box=dialog('폴더로 이동',{showClose:false}),form=el('form',null,'book-dialog');
    const destination=field('이동할 폴더','',{choices:[]});
    const options=[[unfiled,'미분류'],...catalog().folders.map(folder=>[folder.id,folder.name])];
    for(const [id,label] of options){
      if((id===unfiled?null:id)===(doc.folderId??null))continue;
      destination.control.add(new Option(label,id));
    }
    const feedback=el('p',null,'book-error');feedback.setAttribute('role','alert');
    const cancel=button('취소',closeDialog);cancel.type='button';
    const submit=el('button','이동','primary');submit.type='submit';
    const actions=el('div',null,'book-dialog-actions');actions.append(cancel,submit);
    form.append(el('strong',name),destination.wrap,feedback,actions);box.append(form);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(submit.disabled||!destination.control.value)return;
      const next=destination.control.value===unfiled?null:destination.control.value;
      try {
        await saveFolderChange(form,()=>moveBook(doc.id,next));
        closeDialog();focusMovedBook(doc.id,origin.classList.contains('book-more')?'.book-more':'.book-open');
      } catch(error) {feedback.textContent=error.message;destination.control.focus();}
    };
    destination.control.focus();
  }

  function drawFolders(folders) {
    if(folderId!==unfiled&&!folders.some(folder=>folder.id===folderId))folderId='';
    if(folderMenu.matches(':popover-open'))closeFolderMenu();
    const focused=foldersList.contains(document.activeElement)?document.activeElement.dataset.folderId:null;
    folderButtons.clear();
    for(const [id,name] of [['','전체 악보집'],[unfiled,'미분류'],...folders.map(f=>[f.id,f.name])]){
      const control=button('',()=>{folderId=id;drawResults();},'book-folder-row');
      control.dataset.folderId=id;control.title=name;
      control.append(icon(id?'folder':'list'),el('span',name));
      if(id&&id!==unfiled){
        control.setAttribute('aria-haspopup','menu');control.setAttribute('aria-expanded','false');
        control.setAttribute('aria-controls',folderMenu.id);control.setAttribute('aria-keyshortcuts','Shift+F10');
        const open=event=>showFolderMenu(event,{id,name},control);
        control.oncontextmenu=open;
        control.onkeydown=event=>{
          if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))open(event);
        };
      }
      if(id) {
        const next=id===unfiled?null:id;
        const draggedBook=event=>{
          if(!draggedBookId||!event.dataTransfer.types.includes(bookDragType))return;
          const doc=catalog().services.find(item=>item.id===draggedBookId);
          if(doc&&(doc.folderId??null)!==next)return doc;
        };
        control.ondragover=event=>{
          if(!draggedBook(event))return;
          event.preventDefault();event.dataTransfer.dropEffect='move';control.dataset.dropTarget='';
        };
        control.ondragleave=event=>{
          if(!control.contains(event.relatedTarget))delete control.dataset.dropTarget;
        };
        control.ondrop=handle(async event=>{
          delete control.dataset.dropTarget;
          const doc=draggedBook(event);
          if(!doc)return;
          event.preventDefault();
          await moveBook(doc.id,next);
          focusMovedBook(doc.id,'.book-open');
        });
      }
      folderButtons.set(id,control);
    }
    foldersList.replaceChildren(...folderButtons.values());
    if(focused!==null)(folderButtons.get(focused)??folderButtons.get('')).focus({preventScroll:true});
  }

  function moreActions(doc,name,index,origin) {
    const box=dialog('악보집 작업',{showClose:false}),body=el('div',null,'book-dialog');
    const classify=button('분류 편집',async()=>{closeDialog();await editClassification(doc.id);});
    const move=button('폴더로 이동',()=>moveFolderDialog(doc,name,origin));
    move.hidden=!doc.folderId&&!catalog().folders.length;
    const copy=button('악보집 복제',async()=>{closeDialog();await duplicateBook(doc.id);});
    const remove=button('악보집 삭제',async()=>{
      closeDialog();
      if(await deleteBook(doc.id)) {
        const remaining=results.querySelectorAll('.book-open');
        (remaining[Math.min(index,remaining.length-1)]??$('create'))?.focus();
      } else origin.focus();
    },'danger');
    const actions=el('div',null,'book-dialog-actions');
    actions.append(button('닫기',closeDialog),classify,move,copy,remove);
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
    open.draggable=true;
    open.ondragstart=event=>{
      draggedBookId=doc.id;event.dataTransfer.setData(bookDragType,doc.id);event.dataTransfer.effectAllowed='move';
    };
    open.ondragend=()=>{
      draggedBookId=null;
      for(const folder of folderButtons.values())delete folder.dataset.dropTarget;
    };
    function contextMenu(event,origin){
      event.preventDefault();origin.focus({preventScroll:true});
      moreActions(doc,name,index,origin);
    }
    item.oncontextmenu=event=>contextMenu(event,event.target.closest('button')??open);
    for(const origin of [open,more]){
      origin.setAttribute('aria-keyshortcuts','Shift+F10');
      origin.onkeydown=event=>{
        if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))contextMenu(event,origin);
      };
    }
    item.append(open,more);
    return item;
  }

  function drawResults() {
    const {services,folders,songs}=catalog();
    const folderNames=new Map(folders.map(f=>[f.id,f.name]));
    const query=search.value.trim().toLocaleLowerCase();
    const matches=services.filter(doc=>{
      if(folderId===unfiled && doc.folderId)return false;
      if(folderNames.has(folderId) && doc.folderId!==folderId)return false;
      if(label.value && !bookLabels(doc).includes(label.value))return false;
      if(songId && !doc.entries.some(entry=>entry.songId===songId))return false;
      if(!query)return true;
      return [serviceDisplayName(doc),doc.date,doc.time,folderNames.get(doc.folderId),...bookLabels(doc),...doc.entries.map(entry=>entry.title)]
        .some(value=>String(value??'').toLocaleLowerCase().includes(query));
    }).sort((a,b)=>String(b.date??'').localeCompare(String(a.date??'')));
    const filtered=Boolean(query||folderId||label.value||songId);
    clear.hidden=!filtered;songFilter.hidden=!songId;
    if(songId)songFilter.textContent='수록곡 · '+(songs.find(song=>song.id===songId)?.title??'선택한 곡');
    count.textContent='';
    const folderName=folderId===unfiled?'미분류':folderNames.get(folderId);
    count.append(document.createTextNode(folderName??(filtered?'검색 결과':'전체 악보집')),el('span',matches.length+'권','book-count'));
    for(const [id,control] of folderButtons)control.setAttribute('aria-pressed',String(id===folderId));
    results.dataset.view=view;
    columns.hidden=view!=='list'||!matches.length;
    for(const [mode,toggle] of viewButtons)toggle.setAttribute('aria-pressed',String(mode===view));
    covers.disconnect();
    results.replaceChildren(...matches.map((doc,i)=>bookItem(doc,i,folderNames)));
    results.hidden=!matches.length;empty.hidden=Boolean(matches.length);
    if(!matches.length) {
      const inEmptyFolder=folderName&&!query&&!label.value&&!songId;
      const title=inEmptyFolder?'「'+folderName+'」에 악보집이 없습니다':filtered?'조건에 맞는 악보집이 없습니다':'첫 악보집을 만들어 보세요';
      const hint=inEmptyFolder?'상단의 새 악보집을 눌러 이곳에 만드세요.':filtered?'조건 해제를 누르면 전체 악보집을 볼 수 있습니다.':'상단의 새 악보집에서 날짜와 곡을 기록하세요.';
      empty.replaceChildren(icon(inEmptyFolder?'folder':filtered?'search':'book'),el('h3',title),el('p',hint));
    }
  }

  function draw() {
    const {services,folders}=catalog();
    drawFolders(folders);
    const labels=[...new Set(services.flatMap(bookLabels))].sort((a,b)=>a.localeCompare(b,'ko'));
    choices(label,[['','전체 라벨'],...labels.map(value=>[value,value])]);
    drawResults();
  }

  function filterSong(id) {
    songId=id;search.value='';folderId='';label.value='';draw();
  }
  function reset(){filterSong(null);}
  let composing=false;
  search.addEventListener('compositionstart',()=>{composing=true;});
  search.addEventListener('compositionend',()=>{composing=false;drawResults();});
  search.oninput=event=>{if(!composing && !event.isComposing)drawResults();};
  label.onchange=drawResults;
  return {draw,filterSong,reset,get folderId(){return selectedFolder()?.id??null;}};
}
