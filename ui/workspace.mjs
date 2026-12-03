import {$,button,el,handle} from './controls.mjs';

export function mountWorkspace() {
  const workspace=$('workspace'),outline=$('workspace-outline'),inspector=$('workspace-inspector');
  const panels=workspace.querySelector('.workspace-panels');
  const tabs=[...outline.querySelectorAll('[role=tab]')];
  const content=$('outline-content'),songs=$('song-import-zone'),pages=$('page-outline');
  const rowSplitter=$('outline-row-splitter');
  const compactOutline=matchMedia('(max-width: 959px)'),compactInspector=matchMedia('(max-width: 1099px)');
  let tab='both', dragStart;
  const switches=el('div',null,'workspace-view');
  const showOutline=button('곡·페이지',()=>setPanel('outline',!isOpen('outline'),{focus:true}));
  const showInspector=button('속성',()=>setPanel('inspector',!isOpen('inspector'),{focus:true}));
  showOutline.setAttribute('aria-controls',outline.id);
  showInspector.setAttribute('aria-controls',inspector.id);
  switches.append(showOutline,showInspector);
  workspace.querySelector('.editing').append(switches);
  const isOpen=kind=>workspace.dataset[kind+'Open']==='true';
  function setPanel(kind,open,{focus=false}={}){
    const isOutline=kind==='outline',trigger=isOutline?showOutline:showInspector;
    const panel=isOutline?outline:inspector;
    if(open&&isOutline&&compactOutline.matches)setPanel('inspector',false);
    if(open&&!isOutline&&compactInspector.matches&&compactOutline.matches)setPanel('outline',false);
    const hadFocus=panel.contains(document.activeElement);
    if(isOutline&&!open)stopRowDrag();
    workspace.dataset[kind+'Open']=String(open);
    trigger.setAttribute('aria-expanded',String(open));
    if(!open&&(hadFocus||focus))trigger.focus({preventScroll:true});
    if(open&&focus)(isOutline?tabs.find(b=>b.dataset.tab===tab):$('close-inspector')).focus({preventScroll:true});
  }
  function setTab(next,{open=false,focus=false}={}){
    tab=next;
    outline.dataset.outlineMode=tab;
    songs.hidden=tab==='pages';
    pages.hidden=tab==='songs';
    if(tab!=='both')stopRowDrag();
    rowSplitter.hidden=tab!=='both';
    for(const b of tabs){
      const active=b.dataset.tab===tab;
      b.setAttribute('aria-selected',String(active));
      b.tabIndex=active?0:-1;
      if(active)content.setAttribute('aria-labelledby',b.id);
    }
    if(open)setPanel('outline',true);
    if(focus)tabs.find(b=>b.dataset.tab===tab).focus({preventScroll:true});
  }
  for(const b of tabs){
    b.onclick=()=>setTab(b.dataset.tab);
    b.onkeydown=e=>{
      const index=tabs.indexOf(b);
      const next={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1}[e.key];
      if(next===undefined)return;
      e.preventDefault();setTab(tabs[next].dataset.tab,{focus:true});
    };
  }
  function showProperties(mode='page',{open=true,focus=false}={}){
    workspace.dataset.properties=mode;
    $('properties-scope').value=mode;
    if(open)setPanel('inspector',true);
    if(focus)$((mode==='document')?'metadata':'page-properties').querySelector('input,button')?.focus({preventScroll:true});
  }
  function reset(){
    setTab('both');
    setPanel('outline',!compactOutline.matches);
    setPanel('inspector',!compactInspector.matches);
    showProperties('page',{open:false});
  }
  function rowLimits(){
    const height=content.clientHeight;
    const min=Math.round(Math.min(96,Math.max(44,height*.33)));
    return {min,max:Math.max(min,height-rowSplitter.offsetHeight-min)};
  }
  function resizeSongSection(height){
    const {min,max}=rowLimits();
    content.style.setProperty('--song-section-height',Math.max(min,Math.min(max,height))+'px');
  }
  const rowSizeObserver=new ResizeObserver(()=>{
    if(!rowSplitter.offsetHeight){stopRowDrag();return;}
    const {min,max}=rowLimits();
    rowSplitter.setAttribute('aria-valuemin',String(min));
    rowSplitter.setAttribute('aria-valuemax',String(max));
    rowSplitter.setAttribute('aria-valuenow',String(songs.offsetHeight));
  });
  rowSizeObserver.observe(content);
  rowSizeObserver.observe(songs);
  rowSplitter.onkeydown=e=>{
    const {min,max}=rowLimits(),height=songs.offsetHeight;
    const next={ArrowUp:height-16,ArrowDown:height+16,Home:min,End:max}[e.key];
    if(next===undefined)return;
    e.preventDefault();resizeSongSection(next);
  };
  let rowDrag;
  function stopRowDrag(){
    if(!rowDrag)return;
    const {id}=rowDrag;
    rowDrag=null;
    delete rowSplitter.dataset.resizing;
    if(rowSplitter.hasPointerCapture(id))rowSplitter.releasePointerCapture(id);
  }
  rowSplitter.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return;
    e.preventDefault();
    rowSplitter.focus({preventScroll:true});
    rowSplitter.setPointerCapture(e.pointerId);
    rowDrag={id:e.pointerId,y:e.clientY,height:songs.offsetHeight};
    rowSplitter.dataset.resizing='';
  };
  rowSplitter.onpointermove=e=>{
    if(rowDrag?.id===e.pointerId&&rowSplitter.offsetHeight)resizeSongSection(rowDrag.height+e.clientY-rowDrag.y);
  };
  rowSplitter.onlostpointercapture=e=>{
    if(rowDrag?.id===e.pointerId)stopRowDrag();
  };
  for(const [kind,media,min,initial] of [['outline',compactOutline,192,248],['inspector',compactInspector,224,272]]){
    media.addEventListener('change',()=>setPanel(kind,!media.matches));
    const separator=$(kind+'-splitter'),other=kind==='outline'?inspector:outline;
    const panel=kind==='outline'?outline:inspector;
    const direction=kind==='outline'?1:-1;
    const max=()=>Math.max(min,Math.floor(panels.clientWidth-530-other.offsetWidth));
    function resize(value){
      const width=Math.min(max(),Math.max(min,Math.round(value)));
      panels.style.setProperty('--'+kind+'-width',width+'px');
      separator.setAttribute('aria-valuemax',String(max()));
      separator.setAttribute('aria-valuenow',String(width));
    }
    window.addEventListener('resize',()=>{if(!workspace.hidden&&!media.matches&&isOpen(kind))resize(panel.offsetWidth);});
    separator.setAttribute('aria-valuemin',String(min));
    separator.setAttribute('aria-valuenow',String(initial));
    separator.onkeydown=e=>{
      const delta={ArrowLeft:-16,ArrowRight:16}[e.key];
      if(!delta)return;
      e.preventDefault();resize(panel.offsetWidth+delta*direction);
    };
    let drag;
    separator.onpointerdown=e=>{
      if(e.button!==0)return;
      separator.focus();separator.setPointerCapture(e.pointerId);
      drag={x:e.clientX,width:panel.offsetWidth};separator.dataset.resizing='';
    };
    separator.onpointermove=e=>{if(drag)resize(drag.width+(e.clientX-drag.x)*direction);};
    separator.onlostpointercapture=()=>{drag=null;delete separator.dataset.resizing;};
  }
  $('properties-scope').onchange=e=>showProperties(e.currentTarget.value,{open:false});
  $('close-inspector').onclick=()=>setPanel('inspector',false,{focus:true});
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.key!=='Escape'||workspace.hidden||$('modal').open||document.querySelector('[popover]:popover-open'))return;
    if(compactInspector.matches&&isOpen('inspector')){e.preventDefault();setPanel('inspector',false,{focus:true});}
    else if(compactOutline.matches&&isOpen('outline')){e.preventDefault();setPanel('outline',false,{focus:true});}
  });
  reset();
  return {
    reset,setTab,showProperties,
    showSongPages(){if(tab==='songs')setTab('both');},
    toggleOutline:()=>showOutline.click(),toggleInspector:()=>showInspector.click(),
    dragToTab(next){
      dragStart??={tab,outline:isOpen('outline'),inspector:isOpen('inspector')};
      setTab(next,{open:true});
    },
    finishTabDrag(keep){
      if(dragStart&&!keep){
        setTab(dragStart.tab);
        setPanel('outline',dragStart.outline);
        setPanel('inspector',dragStart.inspector);
      }
      dragStart=null;
    }
  };
}

const themeKey='scorefolio.theme';
const resolveTheme=(theme,system)=>theme==='system'?(system.matches?'dark':'light'):theme;
// 첫 await 전에 호출해 저장된 테마를 먼저 적용하므로 밝은 화면이 번쩍이지 않는다.
export function applyStoredTheme() {
  document.documentElement.dataset.effectiveTheme=resolveTheme(localStorage.getItem(themeKey)??'light',matchMedia('(prefers-color-scheme: dark)'));
}

export function mountCommands({commands,edit,canEdit,setTheme}) {
  const bar=$('app-menu');
  const launchers=[...bar.querySelectorAll('[data-menu]')];
  let active,source,lastTarget,altPressed=false;
  const system=matchMedia('(prefers-color-scheme: dark)');
  let theme=localStorage.getItem(themeKey)??'light';
  const themeButtons=[...bar.querySelectorAll('[data-theme]')];
  function applyTheme(){
    document.documentElement.dataset.effectiveTheme=resolveTheme(theme,system);
    for(const b of themeButtons)b.setAttribute('aria-checked',String(theme===b.dataset.theme));
  }
  const items=menu=>[...menu.querySelectorAll('button:enabled')];
  function focusBack(){if(lastTarget?.isConnected)lastTarget.focus({preventScroll:true});}
  function open(launcher,focusLast=false){
    if(launcher.disabled)return;
    if(!active)lastTarget=source??document.activeElement;
    const menu=$(launcher.dataset.menu);
    if(active===menu){menu.hidePopover();focusBack();return;}
    active?.hidePopover();
    for(const item of menu.querySelectorAll('[data-edit]'))item.disabled=!canEdit(item.dataset.edit,lastTarget);
    menu.showPopover({source:launcher});
    const b=launcher.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(b.left,innerWidth-menu.offsetWidth-4))+'px';
    menu.style.top=b.bottom+'px';
    launcher.setAttribute('aria-expanded','true');
    active=menu;
    const focusable=items(menu);
    (focusLast?focusable.at(-1):focusable[0])?.focus();
  }
  for(const launcher of launchers){
    const menu=$(launcher.dataset.menu);
    launcher.onpointerdown=()=>{source=document.activeElement;};
    launcher.onclick=()=>{open(launcher);source=null;};
    launcher.onkeydown=e=>{
      if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();open(launcher,e.key==='ArrowUp');}
      if(['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();const available=launchers.filter(n=>!n.disabled);
        const i=available.indexOf(launcher),dir=e.key==='ArrowRight'?1:-1;
        available[(i+dir+available.length)%available.length].focus();
      }
    };
    menu.addEventListener('toggle',()=>{
      if(menu.matches(':popover-open'))return;
      if(active===menu)active=null;
      launcher.setAttribute('aria-expanded','false');
    });
    menu.onkeydown=e=>{
      if(e.key==='Escape'){
        e.preventDefault();menu.hidePopover();focusBack();return;
      }
      if(e.key==='Tab'){menu.hidePopover();return;}
      const all=items(menu),i=all.indexOf(document.activeElement);
      const next={ArrowDown:(i+1)%all.length,ArrowUp:(i-1+all.length)%all.length,Home:0,End:all.length-1}[e.key];
      if(next!==undefined){e.preventDefault();all[next]?.focus();}
      if(['ArrowLeft','ArrowRight'].includes(e.key)){
        const available=launchers.filter(n=>!n.disabled);
        const pos=available.indexOf(launcher),dir=e.key==='ArrowRight'?1:-1;
        e.preventDefault();open(available[(pos+dir+available.length)%available.length]);
      }
    };
    for(const item of menu.querySelectorAll('button')){
      item.addEventListener('click',()=>{menu.hidePopover();focusBack();},true);
      if(item.dataset.command)item.onclick=handle(()=>commands[item.dataset.command]());
      if(item.dataset.edit)item.onclick=handle(()=>edit(item.dataset.edit,lastTarget));
      if(item.dataset.theme)item.onclick=()=>{
        theme=item.dataset.theme;localStorage.setItem(themeKey,theme);applyTheme();setTheme(theme);
      };
    }
  }
  system.addEventListener('change',applyTheme);
  applyTheme();
  setTheme(theme);
  document.addEventListener('focusin',e=>{
    if(!bar.contains(e.target)&&!$('modal').contains(e.target))source=e.target;
  });
  window.addEventListener('keydown',e=>{
    if($('modal').open||e.isComposing||e.keyCode===229)return;
    if(e.key==='Alt'&&!e.repeat)altPressed=true;
    else altPressed=false;
  });
  window.addEventListener('keyup',e=>{
    if(e.key==='Alt'&&altPressed&&!$('modal').open&&!e.defaultPrevented){e.preventDefault();open(launchers[0]);}
    altPressed=false;
  });
}
