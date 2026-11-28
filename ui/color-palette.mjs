import {editorIcon} from './editor-icons.mjs';

const palettes={
  text:[['검정','#111111'],['진회색','#374151'],['진한 빨강','#991b1b'],
    ['진한 파랑','#1e3a8a'],['진한 초록','#14532d'],['진한 보라','#581c87']],
  ink:[['검정','#111111'],['빨강','#d1222e'],['파랑','#1d4ed8'],
    ['초록','#16803c'],['보라','#6d28d9'],['갈색','#a84c14']],
  highlight:[['노랑','#fff000'],['주황','#ffaf52'],['연두','#b7ed64'],
    ['분홍','#ff90bc'],['하늘','#85d5ff'],['보라','#c4a5ff']],
  mask:[['흰색','#ffffff'],['미색','#fff8e8'],['연회색','#eeeeee']],
};

export function normalizeColor(color) {
  const hex=color.toLowerCase();
  return hex.length===4?hex.replace(/[0-9a-f]/g,digit=>digit+digit):hex;
}

export function createColorPalette(onChange) {
  const element=document.createElement('div');
  element.className='color-palette';
  element.setAttribute('role','group');
  element.setAttribute('aria-label','빠른 색상');
  element.hidden=true;
  let kind;
  let activeColor;
  let swatches=[];

  function update(nextKind,color) {
    element.hidden=!nextKind;
    if (!nextKind) return;
    if (nextKind!==kind) {
      kind=nextKind;
      swatches=palettes[kind].map(([name,value])=>{
        const button=document.createElement('button');
        button.type='button';
        button.className='color-palette__swatch';
        button.title=name;
        button.setAttribute('aria-label',name);
        button.style.setProperty('--swatch-color',value);
        button.innerHTML=`<span class="color-palette__chip">${editorIcon('check','color-palette__check')}</span>`;
        button.addEventListener('click',()=>{if (value!==activeColor) onChange(value);});
        return [button,value];
      });
      element.replaceChildren(...swatches.map(([button])=>button));
    }
    activeColor=normalizeColor(color);
    for (const [button,value] of swatches) button.setAttribute('aria-pressed',String(value===activeColor));
  }

  return {element,update};
}
