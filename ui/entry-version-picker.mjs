import {button,closeDialog,dialog,el,field,svg} from './controls.mjs';
import {withDialogSave} from './version-settings.mjs';
import {versionName} from './library.mjs';
import {versionKey} from '../domain/library-metadata.mjs';
import {renderPage} from './scene.mjs';

export function pickEntryVersion(entry,song,versions,getAsset,onApply){
  const box=dialog('버전 선택',{showClose:false}),panel=el('div',null,'version-picker');
  const info=el('div'),choice=field('사용할 버전','',{choices:[]});
  const current=entry.versionId;
  if(!versions.some(group=>group.headVersionId===current)){
    const option=new Option('현재 악보집에 담긴 버전','',true,true);
    choice.control.add(option);option.disabled=true;
  }
  for(const group of versions){
    const head=group.versions[0],active=head.id===current;
    const source=song.sources.find(item=>item.assetId===group.assetId);
    const key=versionKey(head.entry,source?.originalKey);
    const parts=[versionName(song,group),key,head.pages.length+'쪽',head.pages[0]?.form,active?'현재 사용 중':''];
    choice.control.add(new Option(parts.filter(Boolean).join(' · '),head.id,active,active));
  }
  const thumb=el('div'),detail=el('p',null,'muted'),error=el('p',null,'version-error');
  error.setAttribute('role','alert');
  const selected=()=>versions.find(group=>group.headVersionId===choice.control.value);
  const apply=button('이 버전 적용',async()=>{
    if(panel.inert||apply.disabled)return;
    error.textContent='';
    try{
      // onApply가 false를 돌려주면(확인에서 취소) 선택 창을 그대로 둔다.
      await withDialogSave(panel,async()=>{if(await onApply(selected().headVersionId)!==false)closeDialog();});
    }catch(problem){error.textContent=problem.message;}
  },'primary');
  function preview(){
    const group=selected(),page=group?.versions[0]?.pages[0];
    apply.disabled=!group||group.headVersionId===current;
    thumb.replaceChildren();
    if(page){
      const sheet=svg();sheet.classList.add('version-preview');sheet.setAttribute('aria-label','첫 페이지 미리보기');
      thumb.append(sheet);renderPage(sheet,page,getAsset).catch(()=>{if(sheet.isConnected)thumb.textContent='미리보기를 열 수 없습니다.';});
    }else if(group)thumb.textContent='페이지 없음';
    detail.textContent=page?.form?'첫 장 송폼 · '+page.form:'';
  }
  choice.control.onchange=preview;
  const actions=el('footer');actions.append(button('취소',closeDialog),apply);
  info.append(el('p',entry.title),choice.wrap,detail,
    el('p','이 악보집에서 편집한 곡의 페이지와 마킹을 선택한 버전으로 교체합니다. 메들리의 다른 곡은 기존 장에 남습니다.','muted'),error);
  panel.append(info,thumb,actions);box.append(panel);
  preview();choice.control.focus();
}
