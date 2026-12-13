import {button,closeDialog,dialog,el,onModalClose,row} from './controls.mjs';
import {normalizeTitle} from '../domain/library-metadata.mjs';
import {activeSongs,defaultChoice} from './save-state.mjs';

const labeled=(text,control)=>{
  const wrap=el('label',null,'field');
  wrap.append(el('span',text),control);
  return wrap;
};

// 허용한 저장 방식 안에서 처음 보여 줄 선택. 추천이 허용 밖이면(예: 끊긴 곡에 새 버전만 허용) 이름이 같은 곡이나 연결된 곡을 대상으로 잡는다.
function initialChoice(source,songs,modes){
  const base=defaultChoice(source,songs);
  if(modes.includes(base.mode))return base;
  const key=normalizeTitle(source.entry.title??'');
  const match=source.song??activeSongs(songs).find(song=>normalizeTitle(song.title)===key);
  return {mode:modes[0],title:source.entry.title??'',songId:match?.id,label:source.entry.label??''};
}

const modeNames={new:'새 곡으로 등록',version:'기존 곡에 새 버전',bookOnly:'악보집에만 저장'};

// 수록곡의 저장 방식을 한 창에서 확인한다. 저장하면 수록곡 ID별 선택을, 취소·Esc·창 닫기는 null을 돌려준다.
// 취소는 저장소에 아무것도 보내지 않으므로 편집 위치와 초안이 그대로 남는다.
// modes: 고를 수 있는 저장 방식(곡 메뉴에서는 악보집에만 저장을 뺀다). 하나뿐이면 저장 방식 칸을 숨긴다.
export function askSaveChoices({rows,songs,notice='',heading='악보집 저장',intro='새로 추가한 곡을 라이브러리에도 저장할까요?',
  modes=['new','version','bookOnly'],accept='저장',footnote='기존 버전은 변경되지 않습니다.'}){
  const box=dialog(heading,{showClose:false});
  const live=activeSongs(songs);
  const allowed=modes.filter(mode=>mode!=='version'||live.length);
  const form=el('form',null,'save-choices');
  const feedback=el('p',null,'version-error');
  feedback.setAttribute('role','alert');
  form.append(el('p',intro));
  if(notice){
    const message=el('p',notice,'save-choices-notice');
    message.setAttribute('role','status');
    form.append(message);
  }
  const items=rows.map(source=>{
    const {entry}=source,initial=initialChoice(source,songs,allowed);
    const group=el('fieldset',null,'save-choice');
    const legend=el('legend',entry.title||'제목 없는 곡');
    group.append(legend);
    if(source.state==='broken'){
      const broken=el('span','연결 끊김 · '+source.reason,'save-choice-broken');
      group.append(broken);
    }
    const mode=el('select');
    for(const name of allowed)mode.append(new Option(modeNames[name],name));
    mode.value=allowed.includes(initial.mode)?initial.mode:allowed[0];
    const title=el('input');title.type='text';title.value=initial.title??entry.title??'';
    // 대상 곡은 검색으로 좁혀 고른다. 처음에는 추천 곡만 고르고, 고르지 않으면 저장할 수 없어 첫 곡으로 조용히 저장되지 않는다.
    const search=el('input');search.type='search';search.placeholder='곡명 검색';search.setAttribute('aria-label','대상 곡 검색');
    const target=el('select');
    let chosen=initial.songId??'';
    const fillTargets=()=>{
      const query=normalizeTitle(search.value);
      target.replaceChildren(new Option('곡을 선택하세요',''));
      for(const song of live){
        if(query&&song.id!==chosen&&!normalizeTitle(song.title).includes(query))continue;
        target.append(new Option(song.title,song.id));
      }
      target.value=[...target.options].some(option=>option.value===chosen)?chosen:'';
    };
    fillTargets();
    const label=el('input');label.type='text';label.value=initial.label??entry.label??'';label.placeholder='선택';
    const targetField=el('div',null,'save-choice-target');
    targetField.append(labeled('대상 곡 검색',search),labeled('대상 곡',target));
    const titleField=labeled('곡명',title),labelField=labeled('버전 이름',label);
    const modeField=labeled('저장 방식',mode);
    modeField.hidden=allowed.length<2;
    const hint=el('small',null,'muted save-choice-hint');
    group.append(modeField,titleField,targetField,labelField,hint);
    return {entry,mode,modeField,title,target,search,label,titleField,targetField,labelField,hint,group,
      pick(){chosen=target.value;},refill:fillTargets};
  });

  const existing=new Set(live.map(song=>normalizeTitle(song.title)));
  function sync(){
    const names=new Map();
    for(const item of items){
      if(item.mode.value!=='new')continue;
      const key=normalizeTitle(item.title.value);
      if(key)names.set(key,(names.get(key)??0)+1);
    }
    for(const item of items){
      const mode=item.mode.value;
      item.titleField.hidden=mode!=='new';
      item.targetField.hidden=mode!=='version';
      item.labelField.hidden=mode==='bookOnly';
      let hint='';
      const key=normalizeTitle(item.title.value);
      if(mode==='bookOnly')hint='이 악보집에만 남고 라이브러리에는 등록되지 않습니다. 나중에 곡 메뉴에서 등록할 수 있습니다.';
      else if(mode==='new'&&existing.has(key))hint='같은 이름의 곡이 있습니다. 다른 이름을 입력하거나 기존 곡에 새 버전으로 저장하세요.';
      else if(mode==='new'&&names.get(key)>1)hint='같은 이름의 곡은 한 곡 아래 별도 버전으로 등록됩니다.';
      item.hint.textContent=hint;
      item.hint.hidden=!hint;
    }
  }
  for(const item of items){
    for(const control of [item.mode,item.title])control.addEventListener('input',()=>{feedback.textContent='';sync();});
    item.target.addEventListener('input',()=>{feedback.textContent='';item.pick();});
    item.search.addEventListener('input',()=>{item.refill();});
  }
  sync();
  form.append(...items.map(item=>item.group),el('p',footnote,'muted'),feedback);

  let resolveChoices;
  const result=new Promise(resolve=>{resolveChoices=resolve;});
  // 고른 즉시 결과를 넘겨 호출부가 같은 작업 안에서 이어 가게 한다. 버튼 없이 닫히면 취소로 본다.
  const decide=value=>{resolveChoices(value);closeDialog();};
  const cancel=button('취소',()=>decide(null));
  cancel.type='button';
  const submit=el('button',accept,'primary');
  submit.type='submit';
  const actions=row(cancel,submit);
  actions.classList.add('document-close-actions');
  form.append(actions);
  box.append(form);

  form.onsubmit=event=>{
    event.preventDefault();
    const choices={};
    for(const item of items){
      const mode=item.mode.value,label=item.label.value.trim();
      if(mode==='bookOnly'){choices[item.entry.id]={mode};continue;}
      if(mode==='version'){
        if(!item.target.value){feedback.textContent='새 버전을 저장할 곡을 선택하세요.';item.target.focus();return;}
        choices[item.entry.id]={mode,songId:item.target.value,label};
        continue;
      }
      const name=item.title.value.trim();
      if(!name){feedback.textContent='곡명을 입력하세요.';item.title.focus();return;}
      if(existing.has(normalizeTitle(name))){
        feedback.textContent='「'+name+'」과 같은 이름의 곡이 있습니다. 다른 이름을 입력하거나 기존 곡에 새 버전으로 저장하세요.';
        item.title.focus();return;
      }
      choices[item.entry.id]={mode,title:name,label};
    }
    decide(choices);
  };
  onModalClose(()=>resolveChoices(null));
  const first=items[0];
  if(first)(first.modeField.hidden?(first.mode.value==='version'?first.search:first.title):first.mode).focus();
  return result;
}
