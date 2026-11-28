import {$,el,button,field,row,dialog,closeDialog,tags,svg,status} from './controls.mjs';
import {mountEditor} from './editor.mjs';
import {pageHeaderBottom,renderPage} from './scene.mjs';
import {clonePage,emptyPage,fitDefaultScoreBelowHeader} from '../domain/document.mjs';

function sourceName(song,source) {
  return '원본 '+(song.sources.indexOf(source)+1);
}

function arrangementName(song,arrangement) {
  return arrangement.label || '편곡 '+(song.arrangements.indexOf(arrangement)+1);
}

function arrangementsFor(song) {
  return song.arrangements.filter(a=>!a.deleted && song.sources.some(src=>src.assetId===a.assetId && !src.deleted));
}

function editPages({api,refresh,song,version}) {
  const work={id:version.id,entries:[structuredClone(version.entry)],pages:structuredClone(version.pages)};
  const modal=$('modal'),box=dialog(song.title+' · 악보 편집',{showClose:false});
  modal.classList.add('library-editor-dialog');
  const panel=el('div',null,'library-editor-panel'), controls=el('div',null,'library-editor-controls');
  const pageSelect=field('편집 페이지','',{choices:[]});
  const form=field('페이지 송폼'),key=field('페이지 표시 키');
  const tools=el('details',null,'library-page-tools');
  tools.append(el('summary','페이지 관리'));
  const editorHost=el('div',null,'library-editor-host'), feedback=el('span',null,'muted');
  let index=0;
  const editor=mountEditor(editorHost,{getAsset:id=>api.asset(id),
    canPasteScore:id=>id===work.entries[0].id,
    onChange:page=>{work.pages[index]=page;},
    onStatus:message=>{feedback.textContent=message;}
  });
  function showPage() {
    pageSelect.control.replaceChildren();
    work.pages.forEach((page,i)=>{
      const option=el('option',(i+1)+' / '+work.pages.length+'쪽');
      option.value=String(i);pageSelect.control.append(option);
    });
    pageSelect.control.value=String(index);
    const page=work.pages[index];
    form.control.value=page?.form ?? '';
    key.control.value=page?.key ?? '';
    form.control.disabled=key.control.disabled=!page;
    editor.show(page);
    copy.disabled=remove.disabled=!page;
    earlier.disabled=index===0;later.disabled=index>=work.pages.length-1;
  }
  function switchPage(next) {editor.flush();index=next;showPage();}
  pageSelect.control.onchange=()=>switchPage(Number(pageSelect.control.value));
  for (const [control,property] of [[form.control,'form'],[key.control,'key']]) {
    control.oninput=()=>{
      editor.flush();
      const page=work.pages[index];
      page[property]=control.value;
      fitDefaultScoreBelowHeader(page,pageHeaderBottom(page));
      editor.show(page);
    };
  }
  function insert(duplicate) {
    editor.flush();
    const page=duplicate?clonePage(work.pages[index]):emptyPage();
    index=work.pages.length?index+1:0;
    work.pages.splice(index,0,page);
    showPage();
  }
  function move(delta) {
    editor.flush();
    const [page]=work.pages.splice(index,1);
    index+=delta;work.pages.splice(index,0,page);showPage();
  }
  const copy=button('페이지 복제',()=>insert(true));
  const earlier=button('앞으로 이동',()=>move(-1)),later=button('뒤로 이동',()=>move(1));
  const remove=button('페이지 삭제',()=>{
    editor.flush();work.pages.splice(index,1);index=Math.max(0,Math.min(index,work.pages.length-1));showPage();
  });
  tools.append(row(button('빈 페이지 추가',()=>insert(false)),copy,earlier,later,remove));
  const save=button('새 버전 저장',async()=>{
    editor.flush();panel.inert=true;save.disabled=true;
    try {
      await api.saveVersion(work,work.entries[0].id);
      closeDialog();await refresh();status('편곡을 새 버전으로 저장했습니다.');
    } catch(error) {
      feedback.textContent=error.message;panel.inert=false;save.disabled=false;save.focus();
    }
  },'primary');
  controls.append(pageSelect.wrap,form.wrap,key.wrap,tools);
  const footer=row(feedback,button('취소',closeDialog),save);footer.classList.add('library-editor-footer');
  panel.append(controls,editorHost,footer);box.append(panel);
  const guardCancel=event=>{if(panel.inert)event.preventDefault();};
  modal.addEventListener('cancel',guardCancel);
  modal.addEventListener('close',()=>{
    modal.removeEventListener('cancel',guardCancel);
    editor.destroy();modal.classList.remove('library-editor-dialog');
  },{once:true});
  showPage();
}

export function createLibrary({api,refresh,catalog,addVersion,importSong,history,exportPages}) {
  const root=$('songs');
  const toolbar=el('div',null,'library-toolbar'),search=el('input'),favoriteLabel=el('label'),favorites=el('input');
  search.type='search';search.id='library-search';search.placeholder='곡명, 태그, 조 검색';search.setAttribute('aria-label','곡 검색');
  favorites.type='checkbox';favorites.id='favorites';favoriteLabel.append(favorites,' 즐겨찾기');
  const openTrash=button('휴지통',()=>{inTrash=true;draw();back.focus();},'library-subtle');
  const back=button('곡 목록으로',()=>{inTrash=false;draw();openTrash.focus();});
  const clear=button('휴지통 비우기',async()=>{
    if(confirm('휴지통에 있는 모든 항목을 영구 삭제할까요? 저장한 악보집과 초안은 보존됩니다.')) {
      await api.emptyTrash();await refresh();
    }
  },'danger');
  const content=el('div',null,'library-layout');
  root.replaceChildren(toolbar,content);
  let selectedSong,selectedArrangement,inTrash=false;
  search.oninput=favorites.onchange=draw;
  const getAsset=id=>api.asset(id);
  function paint(sheet,page) {
    if(page)renderPage(sheet,page,getAsset).catch(error=>status(error.message,true));
  }
  function preview(version,index=0) {
    if(!version.pages.length)return status('이 버전에는 페이지가 없습니다.');
    const box=dialog('편곡 미리보기'),sheet=svg();
    sheet.classList.add('preview-page');box.append(sheet);
    paint(sheet,version.pages[index]);
    const previous=button('이전 장',()=>preview(version,index-1));previous.disabled=index===0;
    const next=button('다음 장',()=>preview(version,index+1));next.disabled=index===version.pages.length-1;
    box.append(row(previous,el('span',(index+1)+' / '+version.pages.length+'쪽'),next));
  }
  async function update(action) {
    await action();closeDialog();await refresh();
  }
  function manageSong(song) {
    const box=dialog('곡 설정'),title=field('곡명',song.title),labels=field('태그 (쉼표로 구분)',song.tags.join(', '));
    box.append(title.wrap,labels.wrap,row(button('변경 저장',()=>update(()=>api.updateSong(song.id,{
      title:title.control.value.trim(),tags:tags(labels.control.value)})),'primary'),
      button(song.favorite?'즐겨찾기 해제':'즐겨찾기 지정',()=>update(()=>api.updateSong(song.id,{favorite:!song.favorite}))),
      button('곡 휴지통으로',()=>update(()=>api.updateSong(song.id,{deleted:true})),'danger')));
    const sources=el('div',null,'library-source-list');
    sources.append(el('h3','악보 원본'));
    for(const source of song.sources.filter(s=>!s.deleted)) {
      const name=sourceName(song,source),key=field('원본 조',source.originalKey);
      key.control.placeholder='선택';
      sources.append(row(el('strong',name),key.wrap,
        button('조 저장',()=>update(()=>api.updateSource(song.id,source.assetId,{originalKey:key.control.value.trim()}))),
        button('원본 휴지통으로',()=>update(()=>api.updateSource(song.id,source.assetId,{deleted:true})),'danger')));
    }
    sources.append(button('다른 원본 가져오기',()=>importSong(song)));box.append(sources);
  }
  function manageArrangement(song,a) {
    const box=dialog('편곡 설정'),label=field('편곡 라벨',a.label),key=field('편곡 조',a.versions[0].entry.key);
    box.append(label.wrap,key.wrap,row(
      button('변경 저장',()=>update(()=>api.updateArrangement(a.id,{label:label.control.value.trim(),key:key.control.value.trim()})),'primary'),
      button(a.preferred?'우선 편곡 해제':'우선 편곡 지정',()=>update(()=>api.updateArrangement(a.id,{preferred:!a.preferred}))),
      button('편곡 복제',()=>update(async()=>{selectedArrangement=await api.duplicateArrangement(a.id);})),
      button('편곡 휴지통으로',()=>update(()=>api.updateArrangement(a.id,{deleted:true})),'danger')));
  }
  function versionHistory(song,a) {
    const box=dialog('편곡 버전');
    a.versions.forEach((v,i)=>{
      const group=el('div',null,'library-version');
      group.append(el('strong','버전 '+(a.versions.length-i)+(i===0?' · 현재':'')),
        el('span',[v.entry.key,v.pages.length+'쪽'].filter(Boolean).join(' · '),'muted'));
      const actions=row(button('미리보기',()=>preview(v)),button('악보집에 추가',()=>addVersion(song,a,v)),
        button('편곡 PDF',()=>exportPages(v.pages,song.title)));
      if(i>0)actions.append(button('이 버전 복원',()=>update(()=>api.restoreVersion(a.id,v.id))));
      group.append(actions);box.append(group);
    });
  }
  function showDetails(song) {
    const detail=el('article',null,'library-detail'),heading=el('div',null,'library-detail-heading');
    heading.append(el('h2',song.title),row(button('이 곡을 쓴 악보집',()=>history(song.id)),button('곡 설정',()=>manageSong(song))));
    detail.append(heading);
    if(song.tags.length)detail.append(el('p',song.tags.join(' · '),'muted library-tags'));
    const arrangements=arrangementsFor(song);
    const a=arrangements.find(item=>item.id===selectedArrangement) ?? arrangements[0];
    if(!a){detail.append(el('p','등록된 편곡이 없습니다.','muted'));return detail;}
    selectedArrangement=a.id;
    const arrangementBox=el('div',null,'library-arrangements');
    const subheading=el('div',null,'library-arrangement-heading');
    subheading.append(el('h3',arrangements.length===1?'편곡':'편곡 선택'),
      row(button('편곡 설정',()=>manageArrangement(song,a)),button('버전 이력',()=>versionHistory(song,a))));
    arrangementBox.append(subheading);
    if(arrangements.length>1) {
      const choices=el('div',null,'library-choices');
      for(const item of arrangements) {
        const name=arrangementName(song,item),v=item.versions[0];
        const src=song.sources.find(source=>source.assetId===item.assetId);
        const choice=button('',()=>{
          selectedArrangement=item.id;draw();
          content.querySelector('.library-choices [aria-current=true]')?.focus();
        },'library-choice');
        choice.setAttribute('aria-label','편곡 선택 '+name);
        choice.setAttribute('aria-current',String(item===a));
        choice.append(el('strong',(item.preferred?'* ':'')+name),
          el('span',[v.entry.key,sourceName(song,src),v.pages.length+'쪽',v.pages[0]?.form].filter(Boolean).join(' · ')));
        choices.append(choice);
      }
      arrangementBox.append(choices);
    }
    detail.append(arrangementBox);
    const version=a.versions[0],source=song.sources.find(src=>src.assetId===a.assetId);
    const body=el('div',null,'library-arrangement'),sheet=svg();
    const thumb=button('',()=>preview(version),'library-preview');
    thumb.setAttribute('aria-label','악보 미리보기');sheet.setAttribute('aria-hidden','true');
    thumb.append(sheet);thumb.disabled=!version.pages.length;
    const info=el('div',null,'library-arrangement-info');
    info.append(el('h3',(a.preferred?'* ':'')+arrangementName(song,a),'library-arrangement-title'));
    const facts=el('dl');
    for(const [label,value] of [['편곡 조',version.entry.key],['원본',sourceName(song,source)+(source.originalKey?' · '+source.originalKey:'')],
      ['페이지',version.pages.length+'쪽'],['첫 장 송폼',version.pages[0]?.form]]) {
      if(value)facts.append(el('dt',label),el('dd',value));
    }
    info.append(facts,row(button('악보집에 추가',()=>addVersion(song,a,version),'primary'),
      button('악보 편집',()=>editPages({api,refresh,song,version}))));
    body.append(thumb,info);detail.append(body);
    paint(sheet,version.pages[0]);
    return detail;
  }
  function drawSongs() {
    if (toolbar.firstChild!==search) toolbar.replaceChildren(search,favoriteLabel,openTrash);
    const query=search.value.trim().toLowerCase();
    const songs=catalog().songs.filter(song=>{
      if(song.deleted || (favorites.checked && !song.favorite))return false;
      const terms=[song.title,...song.tags,...song.sources.filter(s=>!s.deleted).map(s=>s.originalKey),
        ...arrangementsFor(song).flatMap(a=>[a.label,a.versions[0].entry.key])];
      return terms.some(value=>value?.toLowerCase().includes(query));
    });
    const list=el('section',null,'library-index');
    list.append(el('h2','곡 목록 · '+songs.length));
    const current=songs.find(song=>song.id===selectedSong) ?? songs[0];
    selectedSong=current?.id;
    for(const song of songs) {
      const select=button('',()=>{selectedSong=song.id;selectedArrangement=null;draw();content.querySelector('[aria-current=true]')?.focus();},'library-song');
      select.setAttribute('aria-label','곡 선택 '+song.title);
      select.setAttribute('aria-current',String(song===current));
      const label=el('strong',song.title);
      const detail=[song.favorite?'즐겨찾기':'',...song.tags].filter(Boolean).join(' · ');
      select.append(label,el('small',detail || '편곡 '+arrangementsFor(song).length+'개'));
      list.append(select);
    }
    content.append(list);
    if(current)content.append(showDetails(current));
    else content.append(el('p',query||favorites.checked?'조건에 맞는 곡이 없습니다.':'악보집에 악보를 넣고 저장하면 곡이 여기에 표시됩니다.','library-empty muted'));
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
          await api.purgeTrash(target);await refresh();
        }
      },'danger');
      line.append(label,row(button('복구',async()=>{await restore();await refresh();}),purge));trash.append(line);
    }
    for(const song of catalog().songs) {
      const songId=song.id;
      if(song.deleted) {
        item(song.title,'곡',{kind:'song',songId},()=>api.updateSong(songId,{deleted:false}));
        continue;
      }
      for(const source of song.sources.filter(s=>s.deleted)) {
        const assetId=source.assetId;
        item(sourceName(song,source),song.title+' · 원본',{kind:'source',songId,assetId},()=>api.updateSource(songId,assetId,{deleted:false}));
      }
      for(const a of song.arrangements.filter(a=>a.deleted && song.sources.some(s=>s.assetId===a.assetId && !s.deleted))) {
        item(arrangementName(song,a),song.title+' · 편곡',{kind:'arrangement',arrangementId:a.id},()=>api.updateArrangement(a.id,{deleted:false}));
      }
    }
    clear.disabled=!count;
    if(!count)trash.append(el('p','휴지통이 비어 있습니다.','muted'));
  }
  function draw() {
    content.replaceChildren();content.classList.toggle('in-trash',inTrash);
    if(inTrash)drawTrash();else drawSongs();
  }
  return {draw};
}
