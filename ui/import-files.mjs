import {assetMime} from '../domain/asset-mime.mjs';
import {sortFilesByName} from '../domain/document.mjs';
import {inspectAsset} from './scene.mjs';
import {el,field,row} from './controls.mjs';

// 가져올 파일을 읽고 형식과 페이지 크기를 검사한다. 원본을 저장하기 전에 오류를 내 잘못된 파일이 섞이지 않게 한다.
export async function readImportFile(file){
  const bytes=new Uint8Array(typeof file.arrayBuffer==='function'?await file.arrayBuffer():file.bytes);
  const mime=assetMime(bytes);
  if(!mime)throw new Error('PDF, PNG 또는 JPEG 파일을 선택하세요.');
  const sizes=await inspectAsset(bytes,mime);
  if(!sizes.length || sizes.some(({width,height})=>![width,height].every(size=>Number.isFinite(size)&&size>0)))
    throw new Error('파일에 읽을 수 있는 페이지가 없습니다.');
  return {name:file.name,bytes,mime,sizes};
}

const baseName=name=>String(name??'').replace(/\.[^.]+$/,'');

// 둘 이상의 파일로 새 곡을 만들 때 파일마다 새 곡으로 할지 한 곡으로 합칠지 묻는다.
// 취소하면 null, 파일마다면 {combine:false}, 합치면 {combine:true,title}을 돌려준다. fixedTitle이 있으면 이름을 묻지 않는다.
// 곡 추가 창은 가져오는 동안 공용 #modal 내용을 잠그므로(inert), 그 위에 따로 여는 전용 대화상자를 쓴다.
export function chooseImportGrouping(files,{fixedTitle}={}){
  const box=el('dialog',null,'import-grouping-dialog'),form=el('form');
  const heading=el('h2','파일 '+files.length+'개 가져오기');
  heading.id='import-grouping-heading';box.setAttribute('aria-labelledby',heading.id);
  const choices=el('fieldset',null,'import-grouping');
  choices.append(el('legend','가져오는 방법'));
  const option=(value,text,checked)=>{
    const label=el('label'),input=el('input');
    input.type='radio';input.name='import-grouping';input.value=value;input.checked=checked;
    label.append(input,' '+text);choices.append(label);
    return input;
  };
  const each=option('each','파일마다 새 곡으로 ('+files.length+'곡)',true);
  const combine=option('combine','한 곡으로 합치기 (파일 이름 순서)',false);
  const name=field('곡 이름',fixedTitle??baseName(sortFilesByName(files)[0].name));
  name.wrap.hidden=true;
  const list=el('ol',null,'import-grouping-files');
  const sync=()=>{
    const merged=combine.checked;
    name.wrap.hidden=!merged||Boolean(fixedTitle);
    list.replaceChildren(...(merged?sortFilesByName(files):files).map(file=>el('li',file.name+' · '+file.pages+'페이지')));
  };
  each.onchange=combine.onchange=sync;
  sync();
  let result=null;
  const cancel=el('button','취소');cancel.type='button';cancel.onclick=()=>box.close();
  const accept=el('button','가져오기','primary');accept.type='submit';
  const actions=row(cancel,accept);actions.classList.add('document-close-actions');
  form.append(choices,name.wrap,list,actions);box.append(heading,form);
  form.onsubmit=event=>{
    event.preventDefault();
    if(combine.checked){
      const title=fixedTitle??name.control.value.trim();
      if(!title){name.control.setCustomValidity('곡 이름을 입력하세요.');name.control.reportValidity();return;}
      result={combine:true,title};
    }else result={combine:false};
    box.close();
  };
  name.control.oninput=()=>name.control.setCustomValidity('');
  document.body.append(box);
  box.showModal();
  each.focus();
  return new Promise(resolve=>box.addEventListener('close',()=>{box.remove();resolve(result);},{once:true}));
}
