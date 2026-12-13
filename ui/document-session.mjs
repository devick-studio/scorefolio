import {serviceDisplayName} from '../domain/document.mjs';
import {el,button,row,dialog,closeDialog,onModalClose} from './controls.mjs';
import {applySavedEntries,isReconfirm,pendingRows,saveSummary} from './save-state.mjs';
import {askSaveChoices} from './save-choices.mjs';

// 열린 악보집의 변경 여부, 초안 자동 저장 순서, 저장과 교체 전 확인을 맡는다. 화면 갱신은 콜백으로 넘긴다.
// getSongs: 현재 곡 목록(어떤 수록곡이 등록 전인지 판단), getRetired: 영구 삭제한 연결의 버전 ID(끊김 판단), reloadSongs: 저장소가 선택을 다시 확인하라고 하면 목록을 새로 읽는다.
// onConfirmed(snapshot,saved): 저장으로 확정된 연결을 문서 밖에 보관한 사본(실행 취소용)에도 반영하게 알린다.
export function createDocumentSession({api,editor,status,onDocument,onSaveState,onBusyChange,onSaved,getSongs=()=>[],getRetired=()=>[],reloadSongs=async()=>{},onConfirmed=()=>{}}){
  let doc=null,dirty=false,queue=Promise.resolve(),generation=0;
  let saving=null,closingDocument=false,discardingDocument=null,failedDraftRevision;
  function changed({draftSaved=false}={}){
    if(!doc||doc===discardingDocument)return;
    dirty=true;
    onSaveState('변경 사항 있음');
    const revision=++generation,target=doc;
    if(draftSaved)return;
    queue=queue.then(async()=>{
      if(revision!==generation||doc!==target)return;
      await api.saveDraft(structuredClone(target));
      if(revision===generation&&saving?.revision!==revision)status('초안 자동 저장됨');
    }).catch(e=>{failedDraftRevision=revision;status('초안 저장 실패 · '+e.message,true);});
  }
  async function save({fromClose=false}={}){
    if(closingDocument&&!fromClose)return;
    editor.flush();
    if(!doc)return;
    const target=doc,revision=generation;
    if(saving){
      if(saving.target===target&&saving.revision===revision)return saving.done;
      await saving.done;
      if(doc===target)return save({fromClose});
      return;
    }
    const snapshot=structuredClone(target);
    const current=()=>doc===target&&generation===revision;
    // 확인 창이 열려 있는 동안에도 저장 중으로 보아 같은 저장을 다시 시작하거나 문서를 바꾸지 못하게 한다.
    const attempt={target,revision};
    saving=attempt;
    onBusyChange();
    // 선택을 정한 뒤의 저장만 대기열에 넣는다. 확인 창이 열려 있어도 초안 저장 같은 다른 작업은 막지 않는다.
    const commit=choices=>{
      const newerDraft=doc===target && generation!==revision;
      const write=queue.then(async()=>{
        const saved=await api.saveService(snapshot,choices);
        applySavedEntries(target,snapshot,saved);
        // 확인 창을 연 뒤 이미 저장한 새 초안이 악보집 저장으로 지워졌으면 확정된 연결로 다시 기록한다.
        if(newerDraft && doc===target)await api.saveDraft(structuredClone(target));
        return saved;
      });
      queue=write.catch(()=>{});
      return write;
    };
    attempt.done=(async()=>{
      try{
        let notice='',rows,choices,data,reloaded=false;
        for(;;){
          rows=pendingRows(snapshot,getSongs(),getRetired());
          choices={};
          if(rows.length){
            onSaveState('저장 방식 확인 중…');
            status('새로 추가한 곡의 저장 방식을 확인하세요.');
            choices=await askSaveChoices({rows,songs:getSongs(),notice});
            if(!choices){
              // 취소는 저장소를 건드리지 않았으므로 편집 위치와 초안을 그대로 둔다.
              onSaveState(dirty?'변경 사항 있음':'저장됨');
              status('악보집 저장을 취소했습니다.');
              return;
            }
          }
          onSaveState('저장 중…');
          status('악보집 저장 중…');
          try{
            data=await commit(choices);
            break;
          }catch(error){
            // 곡이 삭제되거나 이름이 겹치는 등 확인한 뒤 상태가 달라졌으면 조용히 대상을 바꾸지 않고 최신 목록으로 다시 묻는다.
            // 목록을 새로 읽고도 물을 곡이 없는데 같은 오류가 오면 되풀이하지 않고 그대로 알린다.
            if(!isReconfirm(error)||(!rows.length&&reloaded))throw error;
            notice=error.message;
            reloaded=true;
            await reloadSongs();
          }
        }
        if(current()){
          dirty=false;
          onSaveState('저장됨');
          const summary=saveSummary(rows,choices);
          status('악보집 저장됨 · '+serviceDisplayName(data)+(summary?' · '+summary:''));
        }
        try{
          onConfirmed(snapshot,data);
          await onSaved();
        }
        catch(error){status('악보집 목록을 새로 고치지 못했습니다. '+error.message,true);}
      }catch(error){
        if(current())onSaveState('저장 실패');
        throw error;
      }finally{
        if(saving===attempt){saving=null;onBusyChange();}
      }
    })();
    return attempt.done;
  }
  function askToSave(title){
    const box=dialog('악보집을 저장할까요?',{showClose:false});
    let resolveChoice;
    const result=new Promise(resolve=>{resolveChoice=resolve;});
    // 고른 즉시 결과를 넘겨 호출부가 같은 작업 안에서 편집을 잠그게 한다. close 이벤트는 닫은 뒤 늦게 오므로 그 사이 편집이 열려 있게 된다.
    const decide=option=>{resolveChoice(option);closeDialog();};
    const cancel=button('취소',()=>decide('cancel'));
    const actions=row(button('저장 안 함',()=>decide('discard')),cancel,button('저장',()=>decide('save'),'primary'));
    actions.classList.add('document-close-actions');
    box.append(el('p','「'+title+'」에 저장하지 않은 변경 사항이 있습니다. 저장 안 함을 선택하면 이번 변경 사항이 사라집니다.'),actions);
    cancel.focus();
    // Esc나 창 닫기 흐름처럼 버튼 없이 닫히면 취소로 본다. 이미 고른 뒤라면 결과는 바뀌지 않는다.
    onModalClose(()=>resolveChoice('cancel'));
    return result;
  }
  // closing: 창 닫기처럼 허용하면 화면이 곧 사라지는 경우다. 이때는 문서를 비우지 않아 닫히기 직전에 목록이 그려지지 않게 한다.
  async function canReplace({closing=false}={}){
    if(closingDocument)return false;
    closingDocument=true;
    onBusyChange();
    try{
      editor.flush();
      if(!doc)return true;
      if(saving)await saving.done;
      const target=doc,revision=generation;
      if(dirty){
        const choice=await askToSave(serviceDisplayName(target));
        if(choice==='cancel'||doc!==target||generation!==revision)return false;
        if(choice==='save'){
          await save({fromClose:true});
          if(doc!==target||dirty)return false;
        }else{
          discardingDocument=target;
          document.querySelector('main').inert=true;
          const clear=queue.then(()=>api.discardDraft(target.id));
          queue=clear.catch(()=>{});
          await clear;
          status('저장하지 않은 변경 사항을 버렸습니다.');
        }
      }
      if(!closing)setDoc(null);
      return true;
    }finally{
      if(discardingDocument){
        discardingDocument=null;
        document.querySelector('main').inert=false;
      }
      closingDocument=false;
      onBusyChange();
    }
  }
  function setDoc(next,{draft=false}={}){
    // 편집기에 남은 입력은 문서를 바꾸기 전에 이전 문서로 확정한다.
    editor.show(null);
    const previous=doc;
    doc=next;dirty=draft;
    onDocument(next,{draft,previous});
  }
  // 초안 저장과 같은 순서로 실행할 작업을 줄에 넣는다. 작업이 실패해도 줄은 이어진다.
  function enqueue(task){
    const run=queue.then(task);
    queue=run.catch(()=>{});
    return run;
  }
  return {
    get doc(){return doc;},
    get dirty(){return dirty;},
    get busy(){return Boolean(saving)||closingDocument;},
    get closing(){return closingDocument;},
    get generation(){return generation;},
    get discarding(){return discardingDocument;},
    get failedDraftRevision(){return failedDraftRevision;},
    changed,save,canReplace,setDoc,enqueue,
    async flushPending(){await queue;},
    // 라이브러리 전환처럼 문서와 무관하게 진행 중인 비교를 무효로 만들 때 쓴다.
    invalidate(){++generation;}
  };
}
