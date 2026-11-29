import {$,button,closeDialog,dialog,el,pagePreviewKeys,row,svg} from './controls.mjs';
import {arrangementsFor,versionName} from './library.mjs';
import {dialogError,withDialogSave} from './version-settings.mjs';
import {versionKey} from '../domain/library-metadata.mjs';
import {renderPage} from './scene.mjs';

export function openSongPicker({songs,getAsset,onAdd,onImport,onBlank}){
  const box=dialog('곡 추가'),panel=el('div',null,'song-picker'),search=el('input');
  search.type='search';
  search.placeholder='곡명, 버전 이름, 키 검색';
  search.setAttribute('aria-label','곡 검색');
  const feedback=dialogError(),songList=el('div',null,'workflow-list'),versions=el('div',null,'workflow-list');
  const preview=el('div',null,'workflow-preview'),stage=el('div',null,'workflow-song-sheet');
  const pageCounter=el('span',null,'muted');
  pageCounter.setAttribute('aria-live','polite');
  let selectedSong,selectedVersion,pageIndex=0,render;
  const previous=button('이전 장',()=>{pageIndex--;paint();});
  const next=button('다음 장',()=>{pageIndex++;paint();});
  const available=songs.filter(song=>!song.deleted).map(song=>({
    song,
    versions:arrangementsFor(song).toSorted((a,b)=>Number(Boolean(b.preferred))-Number(Boolean(a.preferred))).map(group=>{
      const version=group.versions[0];
      const source=song.sources.find(item=>item.assetId===group.assetId);
      return {group,version,name:versionName(song,group),key:versionKey(version.entry,source.originalKey),originalKey:source.originalKey};
    })
  })).filter(item=>item.versions.length);

  function paint(){
    render?.abort();
    render=new AbortController();
    const {signal}=render,pages=selectedVersion?.version.pages??[],page=pages[pageIndex];
    previous.disabled=pageIndex===0||!page;
    next.disabled=pageIndex>=pages.length-1||!page;
    pageCounter.textContent=page?(pageIndex+1)+' / '+pages.length:'';
    stage.replaceChildren();
    if(!page){
      stage.textContent=selectedVersion?'이 버전에는 페이지가 없습니다.':'미리 볼 편곡이 없습니다.';
      return;
    }
    const sheet=svg();
    sheet.classList.add('workflow-paper');
    sheet.setAttribute('role','img');
    sheet.setAttribute('aria-label','편곡 '+(pageIndex+1)+'쪽 미리보기');
    stage.append(sheet);
    renderPage(sheet,page,getAsset,{signal}).catch(error=>{
      if(signal.aborted||!sheet.isConnected||!$('modal').open)return;
      stage.replaceChildren(el('p','미리보기를 열 수 없습니다. '+error.message,'version-error'),
        button('미리보기 다시 시도',paint));
    });
  }

  function focusCurrent(list){
    list.querySelector('[aria-current=true]')?.focus({preventScroll:true});
  }
  function choice(label,selection,activate,detail){
    const item=button('',activate,'workflow-choice');
    item.setAttribute('aria-label',label);
    item.setAttribute('aria-current',String(selection));
    item.append(detail);
    return item;
  }
  function draw(){
    const query=search.value.trim().toLocaleLowerCase();
    const matches=value=>value?.toLocaleLowerCase().includes(query);
    const results=available.flatMap(item=>{
      if([item.song.title,...item.song.tags].some(matches))return[item];
      const matching=item.versions.filter(version=>[version.name,version.key,version.originalKey].some(matches));
      return matching.length?[{song:item.song,versions:matching}]:[];
    });
    const current=results.find(item=>item.song===selectedSong)??results[0];
    const version=current?.versions.find(item=>item===selectedVersion)??current?.versions[0];
    if(version!==selectedVersion)pageIndex=0;
    selectedSong=current?.song;
    selectedVersion=version;
    songList.replaceChildren();
    versions.replaceChildren();
    if(!results.length){
      songList.append(el('p',query?'검색 결과가 없습니다.':'등록된 곡이 없습니다.','muted'));
      if(query)songList.append(button('검색 초기화',()=>{search.value='';draw();search.focus();}));
    }
    for(const item of results){
      const select=choice('곡 선택 '+item.song.title,item.song===selectedSong,()=>{
        selectedSong=item.song;draw();focusCurrent(songList);
      },el('strong',item.song.title));
      songList.append(select);
    }
    for(const item of current?.versions??[]){
      const view=el('span',null,'workflow-version-info');
      view.append(el('strong',(item.group.preferred?'★ ':'')+item.name),
        el('small',[item.key,item.version.pages.length+'쪽',item.version.pages[0]?.form].filter(Boolean).join(' · '),'muted'));
      versions.append(choice('버전 선택 '+item.name,item===version,()=>{
        selectedVersion=item;pageIndex=0;draw();focusCurrent(versions);
      },view));
    }
    add.disabled=!selectedVersion;
    paint();
  }

  async function run(action){
    feedback.textContent='';
    try {await withDialogSave(box,action);}
    catch(error){feedback.textContent=error.message;}
  }
  const add=button('악보집에 추가',()=>{
    const {group,version}=selectedVersion;
    return run(async()=>{await onAdd(selectedSong,group,version);if(panel.isConnected)closeDialog();});
  },'primary');
  const tools=row(search,button('파일 가져오기',()=>run(onImport)),button('빈 곡 추가',()=>{closeDialog();return onBlank();}));
  tools.classList.add('song-picker-tools');
  const grid=el('div',null,'song-picker-grid');
  const songPane=el('section',null,'workflow-column'),versionPane=el('section',null,'workflow-column');
  songPane.append(el('h3','곡'),songList);
  versionPane.append(el('h3','편곡'),versions);
  preview.append(el('h3','편곡 미리보기'),stage,row(previous,pageCounter,next));
  grid.append(songPane,versionPane,preview);
  const actions=row(feedback,button('취소',closeDialog),add);
  actions.classList.add('workflow-actions');
  panel.append(tools,grid,actions);
  box.append(panel);
  for(const list of [songList,versions]){
    list.onkeydown=event=>{
      if(event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
      const items=[...list.querySelectorAll('.workflow-choice')];
      const index=items.indexOf(document.activeElement);
      if(index<0)return;
      const destination={ArrowUp:index-1,ArrowDown:index+1,Home:0,End:items.length-1}[event.key];
      if(destination==null)return;
      event.preventDefault();
      items[destination]?.click();
    };
  }
  pagePreviewKeys(preview,previous,next);
  search.oninput=draw;
  $('modal').addEventListener('close',()=>render?.abort(),{once:true});
  draw();
  search.focus({preventScroll:true});
}
