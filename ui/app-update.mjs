import {$,dialog,el,row} from './controls.mjs';

const deferredVersionKey='scorefolio.deferredAppUpdate';
const actionLabels={checkUpdate:'업데이트 확인',downloadUpdate:'다운로드',installUpdate:'재시작하여 설치'};
const stateLabels={
  idle:'새 버전이 있는지 확인할 수 있습니다.',
  checking:'업데이트 확인 중…',
  current:'최신 버전을 사용 중입니다.',
  ready:'다운로드를 마쳤습니다. 설치를 시작하면 앱이 재시작됩니다.',
  installing:'업데이트를 설치하기 위해 앱을 재시작 중입니다…',
  unsupported:'설치된 앱에서 업데이트를 확인할 수 있습니다.'
};

export function mountAppUpdate(api,beforeInstall){
  const modal=$('modal'),launcher=$('app-update'),notice=$('update-notice');
  const panel=el('div'),version=el('p',null,'muted'),nextVersion=el('p');
  const status=el('p',null,'app-update-state');status.setAttribute('role','status');
  const feedback=el('p',null,'danger');feedback.setAttribute('role','alert');
  const progress=el('progress',null,'app-update-progress');
  progress.max=100;progress.setAttribute('aria-label','다운로드 진행률');
  const actionButton=el('button',null,'primary');
  const downloadAgain=el('button','다운로드');
  downloadAgain.onclick=()=>run('downloadUpdate');
  const actions=row(downloadAgain,actionButton);actions.classList.add('app-update-actions');
  panel.append(version,nextVersion,status,progress,feedback,actions);

  let deferredVersion=localStorage.getItem(deferredVersionKey);
  let state,pending,closeButton,error,events=0;
  const isInstalling=()=>pending==='installUpdate'||state?.phase==='installing';
  function render(){
    const {phase,currentVersion,version:available,percent,message,retryAction}=state??{};
    const showNotice=phase==='available'&&available!==deferredVersion;
    $('update-available').hidden=!available;
    notice.hidden=!showNotice;
    $('update-notice-message').textContent=showNotice?`ScoreFolio ${available} 버전을 사용할 수 있습니다.`:'';
    if(!panel.isConnected||!modal.open)return;

    const installing=isInstalling(),downloading=phase==='downloading'||pending==='downloadUpdate';
    const checking=phase==='checking'||pending==='checkUpdate';
    const failure=error?.message||(phase==='error'?message:'');
    const retry=error?.action??retryAction??'checkUpdate';
    version.hidden=!currentVersion;
    version.textContent=currentVersion?`현재 버전 ${currentVersion}`:'';
    nextVersion.hidden=!available;
    nextVersion.textContent=available?`새 버전 ${available}`:'';
    let description=(phase==='current'||phase==='unsupported')&&message ? message : stateLabels[phase]??'';
    if(!state)description='현재 버전 확인 중…';
    else if(installing)description=phase==='installing'?stateLabels.installing:'편집 내용을 저장하는 중…';
    else if(downloading)description=`다운로드 중…${percent==null?'':` ${Math.floor(percent)}%`}`;
    else if(checking)description=stateLabels.checking;
    if(status.textContent!==description)status.textContent=description;
    status.hidden=!description;
    progress.hidden=!downloading;
    if(percent==null)progress.removeAttribute('value');
    else progress.value=percent;
    feedback.hidden=!failure;
    feedback.textContent=failure;
    const action=phase==='available'?'downloadUpdate':phase==='ready'?'installUpdate':'checkUpdate';
    actionButton.hidden=!state||phase==='unsupported';
    actionButton.disabled=installing||downloading||checking;
    actionButton.textContent=failure?'다시 시도':actionLabels[pending??action];
    actionButton.onclick=()=>run(failure?retry:action);
    downloadAgain.hidden=Boolean(pending)||phase!=='error'||retryAction!=='installUpdate';
    closeButton.disabled=installing;
  }
  async function run(action){
    if(pending||isInstalling())return;
    const selected=document.activeElement===actionButton;
    const previousEvents=events;
    pending=action;
    error=null;
    render();
    try {
      if(action==='installUpdate')await beforeInstall();
      const result=await api[action]();
      if(events===previousEvents)state=result;
    } catch (failure) {
      error={action,message:action==='installUpdate'?failure.message:'업데이트를 진행하지 못했습니다. 다시 시도하세요.'};
    } finally {
      pending=null;
      render();
      if(selected&&panel.isConnected&&modal.open&&!actionButton.disabled&&document.activeElement===document.body)
        actionButton.focus();
    }
  }
  function open(){
    error=null;
    const box=dialog('앱 업데이트');
    closeButton=box.querySelector('button');
    box.append(panel);
    render();
  }
  launcher.onclick=open;
  $('update-details').onclick=open;
  $('update-later').onclick=()=>{
    deferredVersion=state.version;
    localStorage.setItem(deferredVersionKey,deferredVersion);
    render();
    launcher.focus();
  };
  modal.addEventListener('cancel',event=>{
    if(panel.isConnected&&isInstalling())event.preventDefault();
  });
  api.onUpdateChanged(next=>{
    events++;
    state=next;
    render();
  });
  api.updateState().then(value=>{
    if(!events){state=value;render();}
  }).catch(()=>{
    if(!events){state={phase:'error',message:'업데이트 상태를 확인하지 못했습니다.'};render();}
  });
}
