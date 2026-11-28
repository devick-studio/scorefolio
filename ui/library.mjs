import {$,el,button,field,row,dialog,closeDialog,tags,svg,status} from './controls.mjs';
import {renderPage} from './scene.mjs';

export function createLibrary({api,refresh,catalog,addVersion,importSong,history,exportPages}) {
  function active(song,a){return !song.deleted && !a.deleted && !song.sources.find(s=>s.assetId===a.assetId)?.deleted;}
  function preview(version,index=0){
    if(!version.pages.length) return status('이 버전에는 페이지가 없습니다.');
    const box=dialog('편곡 미리보기'), page=version.pages[index], sheet=svg();
    sheet.classList.add('preview-page');box.append(sheet);
    renderPage(sheet,page,id=>api.asset(id)).catch(e=>status(e.message,true));
    const back=button('이전 장',()=>preview(version,index-1));back.disabled=!index;
    const next=button('다음 장',()=>preview(version,index+1));next.disabled=index>=version.pages.length-1;
    box.append(row(back,el('span',(index+1)+' / '+version.pages.length),next));
  }
  function draw() {
    const container=$('songs'), query=$('library-search').value.trim().toLowerCase(),trash=$('trash').checked;
    container.replaceChildren();
    for(const song of catalog().songs){
      if(song.deleted&&!trash || $('favorites').checked&&!song.favorite)continue;
      const search=[song.title,...song.tags,...song.sources.map(s=>s.originalKey),...song.arrangements.flatMap(a=>[a.label,a.versions[0]?.entry.key])].join(' ').toLowerCase();
      if(!search.includes(query))continue;
      const card=el('article',null,'card');card.append(el('h2',song.title+(song.deleted?' · 휴지통':'')));
      if(song.tags.length)card.append(el('p',song.tags.join(' · '),'muted'));
      card.append(row(button(song.favorite?'즐겨찾기 해제':'즐겨찾기',async()=>{await api.updateSong(song.id,{favorite:!song.favorite});await refresh();}),
        button('곡 설정',()=>manageSong(song)),button('이력',()=>history(song.id))));
      for(const a of song.arrangements){
        if(!trash&&!active(song,a))continue;
        const version=a.versions[0];if(!version)continue;
        const line=el('div',null,'version-row'), thumb=button('',()=>preview(version),'thumb-wrap'), image=svg();
        thumb.setAttribute('aria-label','악보 미리보기');image.classList.add('thumb');thumb.append(image);
        if(version.pages[0])renderPage(image,version.pages[0],id=>api.asset(id)).catch(e=>status(e.message,true));
        const info=el('div',null,'version-details');
        const key=version.entry.key||song.sources.find(src=>src.assetId===a.assetId)?.originalKey||version.entry.originalKey;
        info.append(el('strong',[a.preferred?'*':'',a.label,key].filter(Boolean).join(' · ')||'편곡'),
          el('div','원본 '+a.assetId.slice(0,8)+' · '+version.pages.length+'쪽','muted'), el('div',version.pages[0]?.form||'', 'muted'));
        const add=button('콘티에 추가',()=>addVersion(song,a,version));add.disabled=!active(song,a);
        info.append(row(add,button('버전 · 설정',()=>manageArrangement(song,a))));
        line.append(thumb,info);card.append(line);
      }
      container.append(card);
    }
    if(!container.children.length)container.append(el('p','표시할 곡이 없습니다. 콘티에 새 악보를 넣고 저장하면 여기에 등록됩니다.','muted'));
  }
  function manageSong(song){
    const box=dialog('곡 설정'), title=field('곡명',song.title), labels=field('태그 (쉼표로 구분)',song.tags.join(', '));
    box.append(title.wrap,labels.wrap,row(button('변경 저장',async()=>{await api.updateSong(song.id,{title:title.control.value.trim(),tags:tags(labels.control.value)});closeDialog();await refresh();}),
      button('다른 원본 가져오기',()=>importSong(song)),
      button(song.deleted?'곡 복구':'휴지통으로',async()=>{await api.updateSong(song.id,{deleted:!song.deleted});closeDialog();await refresh();})));
    for(const src of song.sources){
      const k=field('원본 키',src.originalKey);
      box.append(row(el('span','원본 '+src.assetId.slice(0,8)),k.wrap,button('키 저장',async()=>{await api.updateSource(song.id,src.assetId,{originalKey:k.control.value});await refresh();closeDialog();}),
        button(src.deleted?'원본 복구':'원본 휴지통으로',async()=>{await api.updateSource(song.id,src.assetId,{deleted:!src.deleted});closeDialog();await refresh();})));
    }
  }
  function manageArrangement(song,a){
    const box=dialog('편곡 버전과 설정'), label=field('편곡 라벨',a.label);
    const update=async fn=>{await fn();closeDialog();await refresh();};
    box.append(label.wrap,row(button('라벨 저장',()=>update(()=>api.updateArrangement(a.id,{label:label.control.value}))),
      button(a.preferred?'* 해제':'* 지정',()=>update(()=>api.updateArrangement(a.id,{preferred:!a.preferred}))),
      button('편곡 복제',()=>update(()=>api.duplicateArrangement(a.id))),
      button(a.deleted?'편곡 복구':'편곡 휴지통으로',()=>update(()=>api.updateArrangement(a.id,{deleted:!a.deleted})))));
    a.versions.forEach((v,i)=>{
      const add=button('콘티에 추가',()=>addVersion(song,a,v));add.disabled=!active(song,a);
      const actions=[el('span','버전 '+(a.versions.length-i)),button('미리보기',()=>preview(v)),add,
        button('편곡 PDF',()=>exportPages(v.pages,song.title))];
      if(i>0)actions.push(button('이 버전 복원',()=>update(()=>api.restoreVersion(a.id,v.id))));
      box.append(row(...actions));
    });
  }
  return {draw};
}
