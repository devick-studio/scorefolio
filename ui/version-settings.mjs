import {$,button,closeDialog,dialog,el,field,row} from './controls.mjs';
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

export async function withDialogSave(panel,action) {
  const modal=$('modal'),focused=document.activeElement;
  const preventCancel=event=>event.preventDefault();
  panel.inert=true;
  modal.addEventListener('cancel',preventCancel);
  try {
    return await action();
  } finally {
    panel.inert=false;
    modal.removeEventListener('cancel',preventCancel);
    if(modal.open)focused?.focus();
  }
}

export function openEntrySettings({entry,songs,onApply,onSave}) {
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
    if(!title)target.textContent='곡명을 입력하세요.';
    else if(!match)target.textContent='「'+title+'」을 새 곡으로 저장합니다.';
    else if(stale)target.textContent='「'+match.title+'」의 버전이 바뀌었습니다. 새 버전으로 저장할 수 있습니다.';
    else if(canUpdate){
      const name=linkedVersion.label||'버전 '+(match.arrangements.indexOf(linkedVersion)+1);
      target.textContent='「'+match.title+'」의 새 버전을 만들거나 현재 버전 「'+name+'」을 업데이트합니다.';
    } else target.textContent='「'+match.title+'」에 새 버전을 저장합니다.';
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
      patch.title=matchingSong()?.title??patch.title;
      await withDialogSave(panel,async()=>{await onSave(patch,mode);closeDialog();});
    } catch(error){feedback.textContent=error.message;}
  }
  const update=button('현재 버전 업데이트',()=>save('update'));
  const create=button('새 곡으로 저장',()=>save('new'));
  const library=el('fieldset',null,'version-save');
  library.append(el('legend','라이브러리에 저장'),target,row(update,create));
  const titleBlock=el('div',null,'song-name-field');
  titleBlock.append(title.wrap,suggestions);
  panel.append(titleBlock,fields.group,library,feedback,
    row(button('닫기',closeDialog),button('악보집에 적용',apply,'primary')));
  box.append(panel);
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
