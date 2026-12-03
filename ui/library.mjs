import {$,el,button,field,row,dialog,closeDialog,pagePreviewKeys,svg,status,lockCommand} from './controls.mjs';
import {mountEditor} from './editor.mjs';
import {enableArrowInput} from './arrow-input.mjs';
import {assetReader,pageHeaderBottom,renderPage} from './scene.mjs';
import {clonePage,emptyPage,fitDefaultScoreBelowHeader} from '../domain/document.mjs';
import {versionKey} from '../domain/library-metadata.mjs';
import {dialogError,versionFields,withDialogSave} from './version-settings.mjs';

const includedBooksLabel='이 곡이 포함된 악보집';
const songMenuLabel='라이브러리 곡 작업',versionMenuLabel='라이브러리 버전 작업';

export function versionName(song,arrangement) {
  return arrangement.label || '버전 '+(song.arrangements.indexOf(arrangement)+1);
}

export function arrangementsFor(song) {
  return song?.arrangements.filter(a=>!a.deleted && song.sources.some(src=>src.assetId===a.assetId && !src.deleted))??[];
}

function adjacentItem(items,item) {
  const index=items.indexOf(item);
  return items[index+1]??items[index-1];
}

function versionWork(song,a,source) {
  const version=a.versions[0];
  const entry={...structuredClone(version.entry),title:song.title,label:a.label,key:versionKey(version.entry,source.originalKey)};
  return {id:crypto.randomUUID(),entries:[entry],pages:structuredClone(version.pages)};
}

function versionFacts(entry,originalKey) {
  return [['키',versionKey(entry,originalKey)],['BPM',entry.bpm],
    ['레퍼런스 URL',entry.referenceUrl],['메모',entry.memo]];
}

// 레퍼런스 URL은 앱 안에서 이동하지 않고 기본 브라우저로 연다. http/https만 링크로 취급한다.
function factsList(items,api) {
  const facts=el('dl',null,'library-facts');
  for(const [label,value] of items){
    if(!value)continue;
    const dd=el('dd');
    if(label==='레퍼런스 URL'&&/^https?:\/\//i.test(value))dd.append(button(value,()=>api.openExternal(value),'library-link'));
    else dd.textContent=value;
    facts.append(el('dt',label),dd);
  }
  return facts;
}

function editPages({api,song,a,source,versionSaved}) {
  const work=versionWork(song,a,source);
  const modal=$('modal'),box=dialog(song.title+' · 악보 편집',{showClose:false});
  modal.classList.add('library-editor-dialog');
  const panel=el('div',null,'library-editor-panel'), controls=el('div',null,'library-editor-controls');
  const pageNumber=el('input'),total=el('span',null,'muted');
  pageNumber.setAttribute('aria-label','편집 페이지');
  pageNumber.inputMode='numeric';
  pageNumber.autocomplete='off';
  pageNumber.title='페이지 번호를 입력한 뒤 Enter를 누르세요.';
  const previous=button('이전 장',()=>switchPage(index-1));
  const next=button('다음 장',()=>switchPage(index+1));
  const navigation=el('nav',null,'library-editor-navigation');
  navigation.setAttribute('aria-label','페이지 이동');
  navigation.append(previous,pageNumber,total,next);
  const thumbs=el('nav',null,'library-editor-thumbs');
  thumbs.setAttribute('aria-label','페이지 썸네일');
  const form=field('페이지 송폼'),key=field('페이지 표시 키');
  enableArrowInput(form.control);
  const fields=versionFields(work.entries[0]);
  const versionInfo=el('details',null,'library-version-tools');
  versionInfo.append(el('summary','버전 정보'),fields.group);
  const tools=el('details',null,'library-page-tools');
  tools.append(el('summary','페이지 관리'));
  const editorHost=el('div',null,'library-editor-host'), hint=el('span',null,'muted'), feedback=dialogError();
  const stage=el('div',null,'library-editor-stage');
  stage.append(thumbs,editorHost);
  const getAsset=assetReader(api);
  let index=0, selectedThumb, thumbnails=[], renderThumbnails=new AbortController();
  const editor=mountEditor(editorHost,{getAsset,
    canPasteScore:id=>id===work.entries[0].id,
    onChange:page=>{
      work.pages[index]=page;
      refreshThumbnail();
    },
    onStatus:message=>{hint.textContent=message;}
  });
  function paintThumbnail(thumb) {
    if(!thumb.visible||!thumb.dirty)return;
    thumb.dirty=false;
    const {signal}=renderThumbnails;
    renderPage(thumb.sheet,work.pages[thumb.index],getAsset,{signal}).catch(()=>{
      if(!signal.aborted)thumb.button.title='썸네일을 열 수 없습니다.';
    });
  }
  function refreshThumbnail() {
    const thumb=thumbnails[index];
    if(!thumb)return;
    thumb.dirty=true;
    paintThumbnail(thumb);
  }
  const thumbnailObserver=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      const thumb=thumbnails[Number(target.dataset.index)];
      if(thumb?.button!==target)continue;
      thumb.visible=isIntersecting;
      paintThumbnail(thumb);
    }
  },{root:thumbs,rootMargin:'80px'});
  function revealSelectedThumbnail() {
    selectedThumb?.scrollIntoView({block:'nearest',inline:'nearest',container:'nearest'});
  }
  const thumbnailResize=new ResizeObserver(revealSelectedThumbnail);
  function rebuildThumbnails() {
    thumbnailObserver.disconnect();
    renderThumbnails.abort();
    renderThumbnails=new AbortController();
    thumbnails=work.pages.map((_,i)=>{
      const thumb=button('',()=>switchPage(i),'library-editor-thumb'),sheet=svg();
      thumb.dataset.index=String(i);
      thumb.tabIndex=-1;
      sheet.classList.add('workflow-paper');
      sheet.setAttribute('aria-hidden','true');
      thumb.append(sheet,el('span',(i+1)+'쪽'));
      return {index:i,button:thumb,sheet,visible:false,dirty:true};
    });
    thumbs.hidden=!thumbnails.length;
    thumbs.replaceChildren(...thumbnails.map(thumb=>thumb.button));
    for(const thumb of thumbnails)thumbnailObserver.observe(thumb.button);
  }
  function currentPageNumber() {return work.pages.length?String(index+1):'';}
  function showPage() {
    const page=work.pages[index];
    const focused=document.activeElement;
    pageNumber.value=currentPageNumber();
    pageNumber.disabled=!page;
    total.textContent=page?'/ '+work.pages.length+'쪽':'0쪽';
    previous.disabled=index===0;
    next.disabled=index>=work.pages.length-1;
    if((focused===previous&&previous.disabled)||(focused===next&&next.disabled))pageNumber.focus({preventScroll:true});
    if(selectedThumb){
      selectedThumb.removeAttribute('aria-current');
      selectedThumb.tabIndex=-1;
    }
    selectedThumb=thumbnails[index]?.button;
    if(selectedThumb){
      selectedThumb.setAttribute('aria-current','page');
      selectedThumb.tabIndex=0;
      revealSelectedThumbnail();
      if(thumbs.contains(focused))selectedThumb.focus({preventScroll:true});
    }
    form.control.value=page?.form ?? '';
    key.control.value=page?.key ?? '';
    form.control.disabled=key.control.disabled=!page;
    editor.show(page);
    copy.disabled=remove.disabled=!page;
    earlier.disabled=index===0;later.disabled=index>=work.pages.length-1;
  }
  function switchPage(target) {
    if(target===index||target<0||target>=work.pages.length)return;
    editor.flush();
    index=target;
    showPage();
  }
  let composingPageNumber=false;
  pageNumber.addEventListener('compositionstart',()=>{composingPageNumber=true;});
  pageNumber.addEventListener('compositionend',()=>{composingPageNumber=false;});
  pageNumber.onblur=()=>{pageNumber.value=currentPageNumber();};
  pageNumber.onkeydown=event=>{
    if(composingPageNumber||event.isComposing||event.keyCode===229)return;
    if(event.key==='Enter'){
      event.preventDefault();
      const value=pageNumber.value;
      if(/^\d+$/.test(value))switchPage(Number(value)-1);
      pageNumber.value=currentPageNumber();
    } else if(event.key==='Escape'&&pageNumber.value!==currentPageNumber()){
      event.preventDefault();
      pageNumber.value=currentPageNumber();
    }
  };
  thumbs.onkeydown=event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.isComposing)return;
    const target={ArrowUp:index-1,ArrowDown:index+1,Home:0,End:work.pages.length-1}[event.key];
    if(target===undefined)return;
    event.preventDefault();
    switchPage(target);
  };
  for (const [control,property] of [[form.control,'form'],[key.control,'key']]) {
    control.oninput=()=>{
      editor.flush();
      const page=work.pages[index];
      page[property]=control.value;
      fitDefaultScoreBelowHeader(page,pageHeaderBottom(page));
      editor.show(page);
      refreshThumbnail();
    };
  }
  function insert(duplicate) {
    editor.flush();
    const page=duplicate?clonePage(work.pages[index]):emptyPage();
    index=work.pages.length?index+1:0;
    work.pages.splice(index,0,page);
    rebuildThumbnails();
    showPage();
  }
  function move(delta) {
    editor.flush();
    const [page]=work.pages.splice(index,1);
    index+=delta;work.pages.splice(index,0,page);
    rebuildThumbnails();
    showPage();
  }
  const copy=button('페이지 복제',()=>insert(true));
  const earlier=button('앞으로 이동',()=>move(-1)),later=button('뒤로 이동',()=>move(1));
  const remove=button('페이지 삭제',()=>{
    editor.flush();work.pages.splice(index,1);index=Math.max(0,Math.min(index,work.pages.length-1));
    rebuildThumbnails();
    showPage();
  });
  tools.append(row(button('빈 페이지 추가',()=>insert(false)),copy,earlier,later,remove));
  async function save(mode) {
    editor.flush();
    feedback.textContent='';
    try {Object.assign(work.entries[0],fields.read());}
    catch(error){
      versionInfo.open=true;
      feedback.textContent=error.message;
      return;
    }
    let saved;
    try {
      saved=await withDialogSave(panel,async()=>{
        const result=await api.saveLibrary(work,work.entries[0].id,mode);
        closeDialog();
        return result;
      });
    } catch(error) {
      feedback.textContent=error.message;
      return;
    }
    await versionSaved(saved,mode);
  }
  controls.append(form.wrap,key.wrap,versionInfo,tools);
  const actions=row(button('취소',closeDialog),button('새 버전으로 저장',()=>save('new')),
    button('현재 버전 업데이트',()=>save('update'),'primary'));
  const footer=row(navigation,hint,actions);
  footer.classList.add('library-editor-footer');
  panel.append(controls,stage,feedback,footer);box.append(panel);
  modal.addEventListener('close',()=>{
    thumbnailObserver.disconnect();
    thumbnailResize.disconnect();
    renderThumbnails.abort();
    editor.destroy();modal.classList.remove('library-editor-dialog');
  },{once:true});
  thumbnailResize.observe(thumbs);
  rebuildThumbnails();
  showPage();
}

export function createLibrary({api,refresh,catalog,addVersion,importSong,history,exportPages,getBookName=()=>''}) {
  const root=$('songs');
  const toolbar=el('div',null,'library-toolbar'),search=el('input');
  search.type='search';search.id='library-search';search.placeholder='곡명, 버전 이름, 키 검색';search.setAttribute('aria-label','곡 검색');
  const scope=el('nav',null,'library-scope');scope.setAttribute('aria-label','곡 라이브러리 필터');
  const allSongs=button('모든 곡',()=>{favoriteOnly=false;inTrash=false;draw();allSongs.focus();});
  const favorites=button('즐겨찾기',()=>{favoriteOnly=true;inTrash=false;draw();favorites.focus();});
  const openTrash=button('휴지통',()=>{inTrash=true;draw();back.focus();});
  scope.append(allSongs,favorites,openTrash);
  const importFiles=button('파일 가져오기',()=>importSong(),'primary');
  const back=button('곡 목록으로',()=>{inTrash=false;draw();openTrash.focus();});
  const clear=button('휴지통 비우기',async()=>{
    if(confirm('휴지통에 있는 모든 항목을 영구 삭제할까요? 저장한 악보집과 초안은 보존됩니다.')) {
      await api.emptyTrash();await refreshTrash('휴지통을 비웠습니다.');
    }
  },'danger');
  const content=el('div',null,'library-layout');content.append(scope);
  const menu=el('div',null,'entry-menu library-context-menu');
  menu.id='library-context-menu';menu.popover='auto';menu.setAttribute('role','menu');
  root.replaceChildren(toolbar,content,menu);
  let menuTrigger;
  function closeMenu(){
    const trigger=menuTrigger;
    menu.hidePopover();trigger?.focus({preventScroll:true});
  }
  menu.addEventListener('beforetoggle',event=>{
    if(event.newState!=='closed')return;
    menuTrigger?.setAttribute('aria-expanded','false');menuTrigger=null;
  });
  menu.onkeydown=event=>{
    if(event.key==='Escape'||event.key==='Tab'){
      if(event.key==='Escape')event.preventDefault();
      closeMenu();return;
    }
    const items=[...menu.querySelectorAll('button:enabled')],index=items.indexOf(document.activeElement);
    const next={ArrowDown:(index+1)%items.length,ArrowUp:(index+items.length-1)%items.length,Home:0,End:items.length-1}[event.key];
    if(next!==undefined){event.preventDefault();items[next]?.focus();}
  };
  function contextActions(trigger,label,actions){
    trigger.setAttribute('aria-haspopup','menu');
    trigger.setAttribute('aria-controls',menu.id);
    trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-keyshortcuts','Shift+F10');
    function open(event){
      event.preventDefault();
      if(menu.matches(':popover-open')){
        if(menuTrigger===trigger&&event.type==='click'){closeMenu();return;}
        menu.hidePopover();
      }
      menuTrigger=trigger;
      menu.setAttribute('aria-label',label);
      menu.replaceChildren(...actions().map(([name,action,disabled,style,command])=>{
        const item=button(name,()=>{closeMenu();return action();},style);
        item.setAttribute('role','menuitem');item.tabIndex=-1;item.disabled=Boolean(disabled);
        if(command){item.dataset.command=command;lockCommand(item);}
        return item;
      }));
      trigger.focus({preventScroll:true});trigger.setAttribute('aria-expanded','true');
      menu.showPopover({source:trigger});
      const anchor=trigger.getBoundingClientRect(),point=event.type==='contextmenu'&&event.button===2;
      menu.style.left=Math.max(4,Math.min(point?event.clientX:anchor.left,innerWidth-menu.offsetWidth-4))+'px';
      menu.style.top=Math.max(4,Math.min(point?event.clientY:anchor.bottom,innerHeight-menu.offsetHeight-4))+'px';
      menu.querySelector('button:enabled')?.focus();
    }
    trigger.oncontextmenu=open;
    trigger.onkeydown=event=>{
      if(!event.defaultPrevented&&(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')))open(event);
    };
    return open;
  }
  // 셸의 PDF 내보내기 명령과 같이 잠기도록 data-command를 붙인다.
  function exportButton(action) {
    const control=button('버전 PDF',action);
    control.dataset.command='export';lockCommand(control);
    return control;
  }
  function workButton(label,menuLabel,actions) {
    const trigger=el('button','⋯','library-work-button');
    trigger.type='button';trigger.title=label;trigger.setAttribute('aria-label',label);
    trigger.onclick=contextActions(trigger,menuLabel,actions);
    return trigger;
  }
  let selectedSong,selectedArrangement,inTrash=false,favoriteOnly=false;
  search.oninput=draw;
  const currentSongButton=()=>content.querySelector('.library-song[aria-current=true]');
  const currentVersionButton=()=>content.querySelector('.library-choice[aria-current=true]');
  function focusSong() {
    (currentSongButton()??search).focus();
  }
  function focusVersion() {
    (currentVersionButton()??content.querySelector('.library-detail-heading .library-work-button')??search).focus();
  }
  async function refreshTrash(message) {
    await refresh();
    (content.querySelector('.library-trash-item button')??back).focus();
    status(message);
  }
  const getAsset=assetReader(api);
  function paint(sheet,page) {
    if(page)renderPage(sheet,page,getAsset).catch(error=>status(error.message,true));
  }
  let inlinePreview;
  const previewResize=new ResizeObserver(entries=>{
    if(inlinePreview&&entries.some(({target,contentRect})=>target===inlinePreview.sheet&&contentRect.width>0)){
      paint(inlinePreview.sheet,inlinePreview.page);
    }
  });
  function preview(version,index=0) {
    if(!version.pages.length)return status('이 버전에는 페이지가 없습니다.');
    const box=dialog('버전 미리보기'),sheet=svg(),counter=el('span');
    sheet.classList.add('preview-page');box.append(sheet);
    counter.setAttribute('aria-live','polite');
    const previous=button('이전 장',()=>move(-1)),next=button('다음 장',()=>move(1));
    function drawPage() {
      previous.disabled=index===0;
      next.disabled=index===version.pages.length-1;
      counter.textContent=(index+1)+' / '+version.pages.length+'쪽';
      paint(sheet,version.pages[index]);
    }
    function move(delta) {
      const target=index+delta;
      if(target<0||target>=version.pages.length)return;
      index=target;drawPage();
    }
    box.append(row(previous,counter,next));
    pagePreviewKeys(box,previous,next);
    drawPage();
  }
  async function update(action) {
    await action();closeDialog();await refresh();
  }
  function manageSong(song) {
    const box=dialog('곡 설정',{showClose:false}),title=field('곡명',song.title),feedback=dialogError();
    async function saveTitle() {
      feedback.textContent='';
      try {
        await withDialogSave(box,async()=>{
          await api.updateSong(song.id,{title:title.control.value.trim()});
          closeDialog();
        });
      } catch(error) {
        feedback.textContent=error.message;
        return;
      }
      await refresh();focusSong();
    }
    const actions=row(button('취소',closeDialog),button('변경 저장',saveTitle,'primary'));
    actions.classList.add('library-dialog-actions');
    box.append(title.wrap,feedback,actions);
    title.control.focus();
  }
  function songActions(song) {
    return [
      ['곡 설정',()=>manageSong(song)],
      [includedBooksLabel,()=>history(song.id)],
      [song.favorite?'즐겨찾기 해제':'즐겨찾기 지정',async()=>{
        await api.updateSong(song.id,{favorite:!song.favorite});
        await refresh();focusSong();
      }],
      ['버전 가져오기',()=>importSong(song)],
      ['곡 휴지통으로',()=>trashSong(song),false,'danger']
    ];
  }
  async function trashSong(song) {
    await api.updateSong(song.id,{deleted:true});
    if(selectedSong===song.id){
      selectedSong=adjacentItem(visibleSongs(),song)?.id;
      selectedArrangement=null;
    }
    await refresh();focusSong();
    status('곡을 휴지통으로 이동했습니다.');
  }
  async function trashVersion(song,a) {
    await api.updateArrangement(a.id,{deleted:true});
    if(selectedSong===song.id&&selectedArrangement===a.id){
      selectedArrangement=adjacentItem(arrangementsFor(song),a)?.id;
    }
    await refresh();focusVersion();
    status('버전을 휴지통으로 이동했습니다.');
  }
  async function versionSaved(doc,mode) {
    selectedArrangement=doc.entries[0].arrangementId;
    await refresh();focusVersion();
    status(mode==='update'?'현재 버전을 업데이트했습니다.':'새 버전을 저장했습니다.');
  }
  function manageVersion(song,a,source) {
    const work=versionWork(song,a,source),entry=work.entries[0];
    const box=dialog('버전 설정',{showClose:false}),feedback=dialogError();
    const current={...entry};
    const fields=versionFields(current,current.key);
    async function save() {
      feedback.textContent='';
      let saved;
      try {
        const patch=fields.read();
        if(Object.entries(patch).every(([key,value])=>value===(current[key]??(key==='bpm'?null:'')))){
          closeDialog();return;
        }
        Object.assign(entry,patch);
        saved=await withDialogSave(box,async()=>{
          const result=await api.saveLibrary(work,entry.id,'update');
          closeDialog();
          return result;
        });
      } catch(error) {
        feedback.textContent=error.message;
        return;
      }
      await versionSaved(saved,'update');
    }
    const actions=row(button('취소',closeDialog),button('변경 저장',save,'primary'));
    actions.classList.add('library-dialog-actions');
    box.append(fields.group,feedback,actions);
    fields.group.querySelector('input').focus();
  }
  async function versionBody(version) {
    // 목록의 이력 버전은 페이지 없는 요약이므로 본문이 필요할 때 읽는다.
    if(!version.summary)return version;
    const body=await api.version(version.id);
    if(!body)throw new Error('버전을 찾을 수 없습니다.');
    return body;
  }
  function addAction(song,a,version) {
    const bookName=getBookName();
    return [bookName?'「'+bookName+'」에 추가':'악보집에 추가',async()=>addVersion(song,a,await versionBody(version))];
  }
  function addButton(song,a,version,primary) {
    return button(...addAction(song,a,version),primary?'primary':undefined);
  }
  function versionActions(song,a,source) {
    const version=a.versions[0];
    return [
      ['악보 편집',()=>editPages({api,song,a,source,versionSaved})],
      ['악보 미리보기',()=>preview(version),!version.pages.length],
      ['버전 PDF',()=>exportPages(version.pages,song.title),!version.pages.length,undefined,'export'],
      ['버전 설정',()=>manageVersion(song,a,source)],
      ['변경 이력',()=>versionHistory(song,a,source)],
      addAction(song,a,version),
      [a.preferred?'우선 버전 해제':'우선 버전 지정',async()=>{
        await api.updateArrangement(a.id,{preferred:!a.preferred});
        await refresh();focusVersion();
      }],
      ['버전 복제',async()=>{
        selectedArrangement=await api.duplicateArrangement(a.id);
        await refresh();focusVersion();
      }],
      ['버전 휴지통으로',()=>trashVersion(song,a),false,'danger']
    ];
  }
  function versionHistory(song,a,source) {
    const box=dialog('변경 이력');
    a.versions.forEach((v,i)=>{
      const group=el('div',null,'library-version');
      group.append(el('strong',(a.versions.length-i)+(i===0?'번째 저장 · 현재':'번째 저장')),
        factsList([['버전 이름',i===0?a.label:v.entry.label],...versionFacts(v.entry,source.originalKey),['페이지',(v.summary?v.pageCount:v.pages.length)+'쪽']],api));
      const actions=row(button('미리보기',async()=>preview(await versionBody(v))),addButton(song,a,v),
        exportButton(async()=>exportPages((await versionBody(v)).pages,song.title)));
      if(i>0)actions.append(button('이 상태 복원',()=>update(()=>api.restoreVersion(a.id,v.id))));
      group.append(actions);box.append(group);
    });
  }
  function showDetails(song) {
    const detail=el('article',null,'library-detail'),heading=el('div',null,'library-detail-heading');
    heading.append(el('h2',song.title),workButton('곡 작업',songMenuLabel,()=>songActions(song)));
    detail.append(heading);
    const arrangements=arrangementsFor(song);
    const a=arrangements.find(item=>item.id===selectedArrangement) ?? arrangements[0];
    if(!a){detail.append(el('p','등록된 버전이 없습니다.','muted'));return detail;}
    selectedArrangement=a.id;
    const version=a.versions[0],source=song.sources.find(src=>src.assetId===a.assetId);
    const arrangementBox=el('div',null,'library-arrangements');
    const subheading=el('div',null,'library-arrangement-heading');
    subheading.append(el('h3',arrangements.length===1?'버전':'버전 선택'),
      workButton('버전 작업',versionMenuLabel,()=>versionActions(song,a,source)));
    arrangementBox.append(subheading);
    const choices=el('div',null,'library-choices');
    for(const item of arrangements) {
      const src=song.sources.find(source=>source.assetId===item.assetId);
      const name=versionName(song,item),v=item.versions[0];
      const choice=button('',()=>{selectedArrangement=item.id;draw();focusVersion();},'library-choice');
      choice.setAttribute('aria-label','버전 선택 '+name);
      choice.setAttribute('aria-current',String(item===a));
      const facts=[versionKey(v.entry,src.originalKey),v.pages.length+'쪽',v.pages[0]?.form].filter(Boolean).join(' · ');
      choice.setAttribute('aria-description',facts);
      contextActions(choice,versionMenuLabel,()=>versionActions(song,item,src));
      choice.append(el('strong',(item.preferred?'* ':'')+name),el('span',facts));
      choices.append(choice);
    }
    arrangementBox.append(choices);
    const body=el('div',null,'library-arrangement'),sheet=svg();
    const thumb=button('',()=>preview(version),'library-preview');
    thumb.setAttribute('aria-label','악보 미리보기');sheet.setAttribute('aria-hidden','true');
    thumb.append(sheet);thumb.disabled=!version.pages.length;
    const info=el('div',null,'library-arrangement-info');
    info.append(arrangementBox,el('h3',(a.preferred?'* ':'')+versionName(song,a),'library-arrangement-title'));
    info.append(factsList([...versionFacts(version.entry,source.originalKey),
      ['페이지',version.pages.length+'쪽'],['첫 장 송폼',version.pages[0]?.form]],api),row(addButton(song,a,version,true),
      button('악보 편집',()=>editPages({api,song,a,source,versionSaved})),
      exportButton(()=>exportPages(version.pages,song.title))));
    body.append(info,thumb);detail.append(body);
    if(version.pages.length){
      inlinePreview={sheet,page:version.pages[0]};
      previewResize.observe(sheet,{box:'device-pixel-content-box'});
    }
    return detail;
  }
  function matchesQuery(song,query) {
    const terms=[song.title,...song.tags,...song.sources.filter(s=>!s.deleted).map(s=>s.originalKey),
      ...arrangementsFor(song).flatMap(a=>[a.label,versionKey(a.versions[0].entry)])];
    return terms.some(value=>value?.toLowerCase().includes(query));
  }
  function visibleSongs(query=search.value.trim().toLowerCase()) {
    return catalog().songs.filter(song=>!song.deleted&&(!favoriteOnly||song.favorite)&&matchesQuery(song,query));
  }
  function drawSongs() {
    if (toolbar.firstChild!==search) toolbar.replaceChildren(search,importFiles);
    const query=search.value.trim().toLowerCase(),songs=visibleSongs(query);
    const list=el('section',null,'library-index');
    list.append(el('h2','곡 목록 · '+songs.length));
    const current=songs.find(song=>song.id===selectedSong) ?? songs[0];
    selectedSong=current?.id;
    for(const song of songs) {
      const select=button('',()=>{selectedSong=song.id;selectedArrangement=null;draw();focusSong();},'library-song');
      select.setAttribute('aria-label','곡 선택 '+song.title);
      select.setAttribute('aria-current',String(song===current));
      contextActions(select,songMenuLabel,()=>songActions(song));
      const label=el('strong',song.title);
      const available=arrangementsFor(song);
      const keys=[...new Set(available.map(a=>versionKey(a.versions[0].entry,
        song.sources.find(source=>source.assetId===a.assetId)?.originalKey)).filter(Boolean))];
      select.append(label,el('small',[keys.join(' · '),'버전 '+available.length+'개',song.favorite?'즐겨찾기':''].filter(Boolean).join(' / ')));
      list.append(select);
    }
    content.append(list);
    if(current)content.append(showDetails(current));
    else content.append(el('p',query||favoriteOnly?'조건에 맞는 곡이 없습니다.':'파일을 가져와 첫 곡을 추가하세요.','library-empty muted'));
  }
  function drawTrash() {
    if (toolbar.firstChild!==back) toolbar.replaceChildren(back,clear);
    const trash=el('section',null,'library-trash');trash.append(el('h2','휴지통'));content.append(trash);
    let count=0;
    function item(title,context,target,restore) {
      count++;
      const line=el('div',null,'library-trash-item'),label=el('div');
      label.append(el('strong',title),el('small',context));
      const purge=button('영구 삭제',async()=>{
        if(confirm('「'+title+'」을(를) 영구 삭제할까요? 저장한 악보집과 초안은 보존됩니다.')) {
          await api.purgeTrash(target);await refreshTrash('휴지통에서 영구 삭제했습니다.');
        }
      },'danger');
      line.append(label,row(button('복구',async()=>{await restore();await refreshTrash('휴지통에서 복구했습니다.');}),purge));trash.append(line);
    }
    for(const song of catalog().songs) {
      const songId=song.id;
      if(song.deleted) {
        item(song.title,'곡',{kind:'song',songId},()=>api.updateSong(songId,{deleted:false}));
        continue;
      }
      for(const a of song.arrangements.filter(a=>a.deleted && song.sources.some(s=>s.assetId===a.assetId && !s.deleted))) {
        item(versionName(song,a),song.title+' · 버전',{kind:'arrangement',arrangementId:a.id},()=>api.updateArrangement(a.id,{deleted:false}));
      }
    }
    clear.disabled=!count;
    if(!count)trash.append(el('p','휴지통이 비어 있습니다.','muted'));
  }
  function draw() {
    if(menu.matches(':popover-open'))menu.hidePopover();
    if(inlinePreview){
      previewResize.unobserve(inlinePreview.sheet);
      inlinePreview=null;
    }
    allSongs.setAttribute('aria-pressed',String(!inTrash&&!favoriteOnly));
    favorites.setAttribute('aria-pressed',String(!inTrash&&favoriteOnly));
    openTrash.setAttribute('aria-pressed',String(inTrash));
    while(content.lastChild!==scope)content.lastChild.remove();
    content.classList.toggle('in-trash',inTrash);
    if(inTrash)drawTrash();else drawSongs();
  }
  function imported(saved) {
    const entry=saved.entries.at(-1);
    const song=catalog().songs.find(song=>song.id===entry?.songId&&!song.deleted);
    if(!song){draw();return;}
    if(!matchesQuery(song,search.value.trim().toLowerCase()))search.value='';
    if(!song.favorite)favoriteOnly=false;
    inTrash=false;
    selectedSong=song.id;
    selectedArrangement=entry.arrangementId;
    draw();focusVersion();
  }
  return {draw,imported};
}
