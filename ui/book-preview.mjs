import {$,button,dialog,el,pagePreviewKeys,row,status,svg,lockCommand,withDialogSave} from './controls.mjs';
import {dialogError} from './version-settings.mjs';
import {renderPage} from './scene.mjs';
import {openPdfLayoutSettings} from './pdf-layout.mjs';

export async function openBookPreview({pages,index,marginMm,getAsset,onExport}){
  if(!pages.length)return status('먼저 악보를 추가하세요.');
  const box=dialog('PDF 미리보기'),preview=el('div',null,'book-preview');
  const body=el('div',null,'book-preview-layout'),thumbs=el('nav',null,'book-preview-thumbs');
  thumbs.setAttribute('aria-label','페이지 썸네일');
  const viewport=el('div',null,'book-preview-viewport'),stage=el('div',null,'book-preview-stage');
  const sheet=svg(),counter=el('span'),problem=el('div',null,'book-preview-problem');
  sheet.classList.add('workflow-paper');
  sheet.setAttribute('role','img');
  counter.setAttribute('aria-live','polite');
  const lifetime=new AbortController();
  let render;
  const previous=button('이전 페이지',()=>show(index-1));
  const next=button('다음 페이지',()=>show(index+1));
  const fitPage=button('페이지 맞춤',()=>fit(false));
  const fitWidth=button('너비 맞춤',()=>fit(true));
  function fit(width){
    viewport.classList.toggle('fit-width',width);
    fitPage.setAttribute('aria-pressed',String(!width));
    fitWidth.setAttribute('aria-pressed',String(width));
    viewport.scrollTop=0;
    renderPageInStage();
  }
  const feedback=dialogError();
  const send=button('PDF 내보내기',async()=>{
    feedback.textContent='';
    try {await withDialogSave(box,onExport);}
    catch(error){feedback.textContent=error.message;}
  },'primary');
  send.dataset.command='export';lockCommand(send);

  const thumbnailObserver=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting)continue;
      thumbnailObserver.unobserve(target);
      const page=pages[Number(target.dataset.index)];
      renderPage(target.firstElementChild,page,getAsset,{marginMm,signal:lifetime.signal}).catch(()=>{
        if(!lifetime.signal.aborted)target.title='썸네일을 열 수 없습니다.';
      });
    }
  },{root:thumbs});
  const thumbButtons=pages.map((_,pageIndex)=>{
    const thumb=button('',()=>show(pageIndex),'book-preview-thumb'),miniature=svg();
    thumb.dataset.index=String(pageIndex);
    const label=(pageIndex+1)+'페이지';
    thumb.setAttribute('aria-label',label);
    miniature.classList.add('workflow-paper');
    miniature.setAttribute('aria-hidden','true');
    thumb.append(miniature,el('span',label));
    thumbs.append(thumb);
    thumbnailObserver.observe(thumb);
    return thumb;
  });

  async function renderPageInStage(){
    render?.abort();
    render=new AbortController();
    const {signal}=render;
    sheet.replaceChildren();
    sheet.removeAttribute('hidden');
    problem.hidden=true;
    try {await renderPage(sheet,pages[index],getAsset,{marginMm,signal});}
    catch(error){
      if(signal.aborted||lifetime.signal.aborted)return;
      sheet.setAttribute('hidden','');
      const message=el('p','미리보기를 표시할 수 없습니다. '+error.message,'version-error');
      message.setAttribute('role','alert');
      problem.replaceChildren(message,button('미리보기 다시 시도',renderPageInStage));
      problem.hidden=false;
    }
  }

  async function show(pageIndex){
    const previousIndex=index;
    index=pageIndex;
    previous.disabled=index===0;
    next.disabled=index===pages.length-1;
    counter.textContent=(index+1)+' / '+pages.length;
    sheet.setAttribute('aria-label',(index+1)+'페이지 미리보기');
    thumbButtons[previousIndex].removeAttribute('aria-current');
    thumbButtons[index].setAttribute('aria-current','page');
    thumbButtons[index].scrollIntoView({block:'nearest',inline:'nearest'});
    if(thumbs.contains(document.activeElement))thumbButtons[index].focus({preventScroll:true});
    viewport.scrollTop=0;
    await renderPageInStage();
  }

  const exportSettings=button('내보내기 설정',openPdfLayoutSettings);
  const tools=row(previous,counter,next,fitPage,fitWidth,send,exportSettings);
  tools.classList.add('book-preview-tools');
  stage.append(sheet,problem);
  viewport.append(stage);
  body.append(thumbs,viewport);
  preview.append(body,tools,feedback);
  box.append(preview);
  $('modal').addEventListener('close',()=>{
    lifetime.abort();
    render?.abort();
    thumbnailObserver.disconnect();
  },{once:true});
  pagePreviewKeys(box,previous,next);
  fitPage.setAttribute('aria-pressed','true');
  fitWidth.setAttribute('aria-pressed','false');
  await show(index);
}
