import {button,closeDialog,dialog,el,field,guardModalInput,row,svg,withDialogSave} from './controls.mjs';
import {versionName} from './library.mjs';
import {checkVersionFields,normalizeTitle,versionKey} from '../domain/library-metadata.mjs';

export function versionFields(entry,key=versionKey(entry)) {
  const group=el('div',null,'version-fields');
  const label=field('버전 이름',entry.label);
  const tone=field('키',key);
  const bpm=field('BPM',entry.bpm,{type:'number'});
  bpm.control.min='1';bpm.control.step='1';
  const reference=field('레퍼런스 URL',entry.referenceUrl,{type:'url'});
  const memo=field('메모',entry.memo,{multi:true});
  memo.control.rows=2;
  for(const {wrap,control} of [label,tone,bpm,reference,memo]){
    control.placeholder='선택';
    group.append(wrap);
  }
  function read() {
    if(bpm.control.validity.badInput){
      bpm.control.focus();
      throw new Error('BPM은 양의 정수로 입력하세요.');
    }
    const patch={label:label.control.value.trim(),key:tone.control.value.trim(),
      bpm:bpm.control.value===''?null:bpm.control.valueAsNumber,
      referenceUrl:reference.control.value.trim(),memo:memo.control.value.trim()};
    checkVersionFields(patch);
    return patch;
  }
  return {group,read};
}

export function dialogError() {
  const feedback=el('p',null,'version-error');
  feedback.setAttribute('role','alert');
  return feedback;
}

function chevron() {
  const node=svg();
  node.setAttribute('viewBox','0 0 16 16');node.setAttribute('width','16');node.setAttribute('height','16');
  node.setAttribute('aria-hidden','true');node.classList.add('disclosure-chevron');
  const path=document.createElementNS(node.namespaceURI,'path');
  path.setAttribute('d','M6 3.5 10.5 8 6 12.5');
  node.append(path);
  return node;
}

// closeGuards: 창을 닫기 전에 거치는 확인 목록. 입력을 바꾼 채 창을 닫으려 하면 버릴지 묻는다.
export function openEntrySettings({entry,songs,onApply,onSave,closeGuards=[]}) {
  const box=dialog('곡 설정',{showClose:false}), panel=el('div');
  const title=field('곡명',entry.title),input=title.control;
  const suggestions=el('div',null,'song-suggestions');
  suggestions.id='song-name-suggestions';
  suggestions.setAttribute('role','listbox');
  suggestions.setAttribute('aria-label','곡명 후보');
  suggestions.hidden=true;
  input.setAttribute('role','combobox');
  input.setAttribute('aria-autocomplete','list');
  input.setAttribute('aria-controls',suggestions.id);
  input.setAttribute('aria-expanded','false');
  input.autocomplete='off';
  const fields=versionFields(entry),feedback=dialogError();
  const liveSongs=songs.filter(song=>!song.deleted);
  const linkedSong=liveSongs.find(song=>song.id===entry.songId);
  const linkedVersion=linkedSong?.arrangements.find(a=>a.id===entry.arrangementId&&!a.deleted&&
    linkedSong.sources.some(source=>source.assetId===a.assetId&&!source.deleted));
  const target=el('p',null,'muted version-save-target');
  target.setAttribute('aria-live','polite');
  let candidates=[],active=-1,composing=false;
  const matchingSong=()=>liveSongs.find(song=>normalizeTitle(song.title)===normalizeTitle(input.value));

  function hideCandidates() {
    suggestions.hidden=true;
    suggestions.replaceChildren();
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
    candidates=[];active=-1;
  }
  function choose(song) {
    input.value=song.title;
    hideCandidates();
    showTarget();
  }
  function showCandidates() {
    hideCandidates();
    const query=normalizeTitle(input.value);
    if(!query)return;
    candidates=liveSongs.filter(song=>normalizeTitle(song.title).includes(query));
    if(!candidates.length)return;
    for(const [index,song] of candidates.entries()){
      const option=el('div',song.title);
      option.id='song-name-option-'+index;
      option.setAttribute('role','option');
      option.setAttribute('aria-selected','false');
      option.onmousedown=event=>event.preventDefault();
      option.onclick=()=>choose(song);
      suggestions.append(option);
    }
    suggestions.hidden=false;
    input.setAttribute('aria-expanded','true');
  }
  function highlight(index) {
    active=index;
    const option=suggestions.children[active];
    for(const child of suggestions.children)child.setAttribute('aria-selected',String(child===option));
    input.setAttribute('aria-activedescendant',option.id);
    option.scrollIntoView({block:'nearest'});
  }
  function showTarget() {
    const title=input.value.trim(), match=matchingSong();
    const canUpdate=Boolean(match&&match===linkedSong&&linkedVersion);
    const stale=canUpdate&&linkedVersion.versions[0]?.id!==entry.versionId;
    update.hidden=!canUpdate;
    update.disabled=stale;
    create.textContent=match?'새 버전으로 저장':'새 곡으로 저장';
    create.disabled=!title;
    // 악보집에만 저장한 곡은 이 창에서 처음 라이브러리에 등록할 수 있다.
    const only=entry.bookOnly?'이 곡은 악보집에만 저장되어 있습니다. ':'';
    if(!title)target.textContent='곡명을 입력하세요.';
    else if(!match)target.textContent=only+'「'+title+'」을 새 곡으로 저장합니다.';
    else if(stale)target.textContent='「'+match.title+'」의 버전이 바뀌었습니다. 새 버전으로 저장할 수 있습니다.';
    else if(canUpdate){
      const name=versionName(match,linkedVersion);
      target.textContent='「'+match.title+'」의 새 버전을 만들거나 현재 버전 「'+name+'」을 업데이트합니다.';
    } else target.textContent=only+'「'+match.title+'」에 새 버전을 저장합니다.';
  }
  function readPatch() {
    const title=input.value.trim();
    if(!title){input.focus();throw new Error('곡명을 입력하세요.');}
    return {title,...fields.read(),keyExplicit:true};
  }
  function apply() {
    feedback.textContent='';
    try {onApply(readPatch());closeDialog();}
    catch(error){feedback.textContent=error.message;}
  }
  async function save(mode) {
    feedback.textContent='';
    try {
      const patch=readPatch();
      const match=matchingSong();
      patch.title=match?.title??patch.title;
      // 입력한 곡명으로 대상을 다시 찾지 않고 지금 보이는 곡 ID로 저장한다. 그 사이 곡이 삭제되거나 이름이 바뀌면 저장소가 거절한다.
      const options=mode==='new'&&match?{songId:match.id}:{};
      // onSave가 false를 돌려주면(확인 창에서 취소) 곡 설정 창을 그대로 둔다.
      await withDialogSave(panel,async()=>{if(await onSave(patch,mode,options)!==false)closeDialog();});
    } catch(error){feedback.textContent=error.message;}
  }
  const update=button('현재 버전 업데이트',()=>save('update'));
  const create=button('새 곡으로 저장',()=>save('new'));
  // 라이브러리 저장은 부가 동작이므로 접힌 영역에 두고, 창을 열 때마다 접힌 상태로 시작한다.
  const library=el('div',null,'version-save');
  library.id='version-save-region';library.hidden=true;
  const instant=el('p','라이브러리에는 바로 반영됩니다. 이후 악보집 저장을 취소해도 이 작업은 취소되지 않습니다.','muted version-save-note');
  library.append(target,instant,row(update,create));
  const disclosure=button('',()=>{
    library.hidden=!library.hidden;
    disclosure.setAttribute('aria-expanded',String(!library.hidden));
  },'version-save-toggle');
  disclosure.type='button';
  disclosure.setAttribute('aria-expanded','false');disclosure.setAttribute('aria-controls',library.id);
  disclosure.append(chevron(),el('span','라이브러리에도 저장'));
  const titleBlock=el('div',null,'song-name-field');
  titleBlock.append(title.wrap,suggestions);
  const actions=row(button('취소',()=>cancel()),button('악보집에 적용',apply,'primary'));
  actions.classList.add('version-settings-actions');
  panel.append(titleBlock,fields.group,disclosure,library,feedback,actions);
  box.append(panel);
  const {cancel}=guardModalInput({panel,closeGuards,title:'곡 설정 변경을 버릴까요?',
    message:'입력한 곡명과 버전 정보가 악보집에 적용되지 않습니다.'});
  input.oninput=()=>{
    if(composing)return;
    feedback.textContent='';
    showTarget();
    showCandidates();
  };
  input.onblur=hideCandidates;
  input.addEventListener('compositionstart',()=>{composing=true;hideCandidates();});
  input.addEventListener('compositionend',()=>{composing=false;showTarget();showCandidates();});
  input.onkeydown=event=>{
    if(composing||event.isComposing||event.keyCode===229)return;
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      if(suggestions.hidden)showCandidates();
      if(!candidates.length)return;
      event.preventDefault();
      const delta=event.key==='ArrowDown'?1:-1;
      highlight(active===-1?(delta===1?0:candidates.length-1):
        (active+delta+candidates.length)%candidates.length);
    } else if(event.key==='Enter'){
      event.preventDefault();
      if(active>=0)choose(candidates[active]);
      else if(suggestions.hidden)apply();
      else hideCandidates();
    } else if(event.key==='Escape'&&!suggestions.hidden){
      event.preventDefault();hideCandidates();
    }
  };
  showTarget();
  input.focus();
}
