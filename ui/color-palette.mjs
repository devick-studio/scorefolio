import {el} from './controls.mjs';
import {editorIcon} from './editor-icons.mjs';

const catalog=[
  ['흰색','#ffffff'],['미색','#fff8e8'],['연회색','#eeeeee'],['은회색','#c0c0c0'],
  ['회색','#808080'],['진회색','#374151'],['청회색','#293040'],['검정','#111111'],
  ['연분홍','#ffe1ea'],['살구색','#ffdbbf'],['연노랑','#fff4ad'],['연한 연두','#e4f5bd'],
  ['연한 민트','#c9f1e0'],['연한 하늘','#d9f0ff'],['라벤더','#e5d9ff'],['연한 장밋빛','#f5dce4'],
  ['분홍','#ff90bc'],['주황','#ffaf52'],['노랑','#fff000'],['연두','#b7ed64'],
  ['민트','#83e5be'],['하늘','#85d5ff'],['연한 보라','#c4a5ff'],['산호색','#ff806d'],
  ['빨강','#d1222e'],['귤색','#e66a1a'],['황금색','#e5ac11'],['초록','#16803c'],
  ['청록','#087e83'],['파랑','#1d4ed8'],['보라','#6d28d9'],['진분홍','#ba3263'],
  ['진한 빨강','#991b1b'],['갈색','#a84c14'],['황토색','#8a610f'],['진한 초록','#14532d'],
  ['진한 청록','#115e59'],['진한 파랑','#1e3a8a'],['진한 보라','#581c87'],['자두색','#703050'],
  ['적갈색','#743c39'],['밤색','#4b2920'],['베이지','#d8bd95'],['올리브','#697136'],
  ['쑥색','#819477'],['회청색','#628199'],['남색','#23305f'],['버건디','#641e3c'],
];
const names=new Map(catalog.map(([name,value])=>[value,name]));
const textColors=['#111111','#374151','#991b1b','#1e3a8a','#14532d','#581c87'];
const inkColors=['#111111','#d1222e','#1d4ed8','#16803c','#6d28d9','#a84c14'];
const defaults={
  part:textColors,headerForm:textColors,headerKey:textColors,
  pen:inkColors,symbol:inkColors,
  highlight:['#fff000','#ffaf52','#b7ed64','#ff90bc','#85d5ff','#c4a5ff'],
  mask:['#ffffff','#fff8e8','#eeeeee'],
};
const gridSteps={ArrowLeft:-1,ArrowRight:1,ArrowUp:-8,ArrowDown:8};
const preferences=new Map();
const storageKey=kind=>'scorefolio.color-palette.'+kind;
const paletteEvent='quick-colors-change';

function normalizeColor(color) {
  const hex=color.toLowerCase();
  return hex.length===4?hex.replace(/[0-9a-f]/g,digit=>digit+digit):hex;
}

function quickColors(kind) {
  if (!preferences.has(kind)) {
    let saved;
    try { saved=JSON.parse(localStorage.getItem(storageKey(kind))); }
    catch { /* 저장된 설정을 읽을 수 없으면 기본 색을 표시한다. */ }
    preferences.set(kind,defaults[kind].map((value,index)=>
      Array.isArray(saved) && names.has(saved[index])?saved[index]:value));
  }
  return preferences.get(kind);
}

function changeQuickColors(kind,colors) {
  preferences.set(kind,colors);
  try { localStorage.setItem(storageKey(kind),JSON.stringify(colors)); }
  catch { /* 설정을 저장할 수 없어도 열려 있는 창의 색은 갱신한다. */ }
  for (const element of document.querySelectorAll('.color-palette')) {
    if (element.dataset.paletteKind===kind) element.dispatchEvent(new Event(paletteEvent));
  }
}

function makeButton(text,onPress,className) {
  const button=el('button',text,className);
  button.type='button';
  button.addEventListener('click',onPress);
  return button;
}

// 칩 색의 상대 휘도로 체크 색을 정한다. 밝은 색 목록을 따로 두지 않는다.
export function swatchInk(hex) {
  const value=parseInt(hex.slice(1),16);
  const [red,green,blue]=[value>>16,value>>8&255,value&255].map(channel=>{
    const linear=channel/255;
    return linear<=0.03928?linear/12.92:((linear+0.055)/1.055)**2.4;
  });
  return 0.2126*red+0.7152*green+0.0722*blue>0.4?'#111111':'#ffffff';
}

function swatch(onPress) {
  const button=makeButton(null,onPress,'color-palette__swatch');
  button.innerHTML='<span class="color-palette__chip">'+editorIcon('swatch-check','color-palette__check')+'</span>';
  return button;
}

function paintSwatch(button,name,value,pressed) {
  button.title=name;
  button.setAttribute('aria-label',name);
  button.setAttribute('aria-pressed',String(pressed));
  button.style.setProperty('--swatch-color',value);
  button.style.setProperty('--swatch-ink',swatchInk(value));
}

// 색상표 팝오버(48색 격자)의 공통 부분이다. 빠른 색 칸 바꾸기와 상자 색 버튼이 같은 모양과 키보드 조작을 쓴다.
// onPick(value)는 격자 칸을 눌렀을 때 호출한다. 닫기와 초점 복귀는 호출한 쪽이 close()로 처리한다.
function createCatalogPopover(label,onPick) {
  const popover=el('div',null,'color-palette__popover');
  popover.popover='auto';
  popover.setAttribute('role','dialog');
  popover.setAttribute('aria-label',label);
  const grid=el('div',null,'color-palette__grid');
  grid.setAttribute('role','group');
  grid.setAttribute('aria-label','색상표');
  const colorLabel=el('p',null,'color-palette__color-name');
  colorLabel.setAttribute('aria-hidden','true');
  const footer=el('div',null,'color-palette__footer');
  footer.append(colorLabel);
  popover.append(grid,footer);
  const isOpen=()=>popover.matches(':popover-open');
  let trigger=null;
  let activeGridIndex=0;

  const gridButtons=catalog.map(([name,value],index)=>{
    const button=swatch(()=>onPick(value));
    paintSwatch(button,name,value,false);
    button.tabIndex=-1;
    button.addEventListener('focus',()=>setGridTabStop(index));
    return button;
  });
  grid.append(...gridButtons);
  grid.addEventListener('keydown',event=>{
    if (!Object.hasOwn(gridSteps,event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    gridButtons[activeGridIndex+gridSteps[event.key]]?.focus();
  });
  popover.addEventListener('beforetoggle',event=>{
    if (event.newState==='closed') {
      trigger?.setAttribute('aria-expanded','false');
      trigger=null;
    }
  });
  popover.addEventListener('keydown',event=>{
    event.stopPropagation();
    if (event.key==='Escape') {
      event.preventDefault();
      close();
    }
  });
  for (const type of ['copy','paste','dragover','drop']) {
    popover.addEventListener(type,event=>{
      event.stopPropagation();
      if (type!=='copy') event.preventDefault();
    });
  }

  function setGridTabStop(index) {
    gridButtons[activeGridIndex].tabIndex=-1;
    gridButtons[index].tabIndex=0;
    activeGridIndex=index;
    colorLabel.textContent=catalog[index][0];
  }

  function close() {
    const button=trigger;
    popover.hidePopover();
    button?.focus({preventScroll:true});
  }

  // value가 목록에 없으면(없음 포함) 눌린 칸 없이 첫 칸이나 focusFallback에 초점을 둔다.
  function show(button,value,focusFallback) {
    const index=catalog.findIndex(([,color])=>color===value);
    gridButtons.forEach((node,i)=>node.setAttribute('aria-pressed',String(i===index)));
    setGridTabStop(Math.max(index,0));
    trigger=button;
    popover.showPopover({source:button});
    button.setAttribute('aria-expanded','true');
    if (focusFallback && index<0) {
      colorLabel.textContent='';
      focusFallback.focus({preventScroll:true});
    } else gridButtons[Math.max(index,0)].focus({preventScroll:true});
  }

  return {popover,footer,isOpen,close,show,trigger:()=>trigger};
}

export function createColorPalette(onChange) {
  const element=el('div',null,'color-palette');
  element.hidden=true;
  const quickGroup=el('div',null,'color-palette__quick');
  quickGroup.setAttribute('role','group');
  quickGroup.setAttribute('aria-label','빠른 색상');

  const picker=createCatalogPopover('빠른 색상 바꾸기',value=>setSlotColor(value));
  const {popover,isOpen,close}=picker;
  const reset=makeButton('이 칸 초기화',()=>setSlotColor(defaults[kind][activeSlot]));
  picker.footer.append(reset);
  element.append(quickGroup,popover);
  const lastQuickChoices=new Map();
  let kind,activeColor;
  let activeSlot=-1;
  let quickButtons=[];

  function selectSlot(index) {
    const value=quickColors(kind)[index];
    lastQuickChoices.set(kind,index);
    if (value!==activeColor) {
      activeColor=value;
      onChange(value);
    }
    refresh();
  }

  function setSlotColor(value) {
    const index=activeSlot;
    const colors=quickColors(kind).slice();
    close();
    if (colors[index]!==value) {
      colors[index]=value;
      changeQuickColors(kind,colors);
    }
    selectSlot(index);
  }

  function refresh() {
    const colors=quickColors(kind);
    const last=lastQuickChoices.get(kind);
    activeSlot=colors[last]===activeColor?last:colors.indexOf(activeColor);
    if (isOpen() && picker.trigger()!==quickButtons[activeSlot]) popover.hidePopover();
    colors.forEach((value,index)=>{
      const button=quickButtons[index];
      const name=names.get(value);
      const selected=index===activeSlot;
      paintSwatch(button,name,value,selected);
      button.title=selected?name+' · 다시 누르면 색상 바꾸기':name;
      button.setAttribute('aria-description',(index+1)+'번 빠른 색상'+(selected?' · 다시 누르면 색상 바꾸기':''));
      // 열린 칩을 다시 눌러도 바깥 클릭으로 처리되지 않도록 연결을 유지한다.
      button.popoverTargetElement=selected?popover:null;
      if (selected) {
        button.setAttribute('aria-haspopup','dialog');
        button.setAttribute('aria-expanded',String(picker.trigger()===button));
      } else {
        button.removeAttribute('aria-haspopup');
        button.removeAttribute('aria-expanded');
      }
    });
  }

  function pressSlot(event,index) {
    event.preventDefault();
    if (index!==activeSlot) {
      if (isOpen()) popover.hidePopover();
      selectSlot(index);
      return;
    }
    if (isOpen()) {
      close();
      return;
    }
    picker.show(event.currentTarget,activeColor);
  }

  function update(nextKind,color) {
    if (kind!==nextKind && isOpen()) popover.hidePopover();
    element.hidden=!nextKind;
    if (!nextKind) return;
    activeColor=normalizeColor(color);
    if (kind!==nextKind) {
      kind=nextKind;
      element.dataset.paletteKind=kind;
      quickButtons=quickColors(kind).map((_,index)=>swatch(event=>pressSlot(event,index)));
      quickGroup.replaceChildren(...quickButtons);
    }
    refresh();
  }

  element.addEventListener(paletteEvent,refresh);
  return {element,update};
}

export const boxColorTargets=Object.freeze({
  color:{label:'글자',short:'글자 색'},
  boxStroke:{label:'상자 테두리',short:'테두리'},
  boxFill:{label:'상자 채우기',short:'채우기'},
});

// 글자와 상자 색에 같은 색상표를 쓰되 글자 색은 투명하게 만들 수 없다.
// onChange(value)는 빈 문자열이면 없음이다. update(value)는 값이 섞였으면 undefined를 받는다.
export function createBoxColor(property,onChange) {
  const {label,short}=boxColorTargets[property];
  const element=el('div',null,'color-palette color-palette--box');
  const title=el('span',short,'color-palette__label');
  title.setAttribute('aria-hidden','true');
  const picker=createCatalogPopover(label+' 색 고르기',value=>pick(value));
  const {popover}=picker;
  const none=makeButton('없음',()=>pick(''));
  if (property!=='color') picker.footer.append(none);
  const button=swatch(event=>{
    event.preventDefault();
    if (picker.isOpen()) picker.close();
    else picker.show(button,current,current===''?none:undefined);
  });
  button.classList.add('color-palette__box-button');
  button.setAttribute('aria-haspopup','dialog');
  button.setAttribute('aria-expanded','false');
  button.popoverTargetElement=popover;
  element.append(title,button,popover);
  let current;

  function pick(value) {
    picker.close();
    onChange(value);
  }

  function update(value) {
    current=value===undefined?undefined:value && normalizeColor(value);
    const name=current===undefined?'여러 값':current===''?'없음':names.get(current) ?? current;
    button.classList.toggle('color-palette__swatch--none',current==='');
    button.classList.toggle('color-palette__swatch--mixed',current===undefined);
    button.style.setProperty('--swatch-color',current || '#ffffff');
    button.title=label+' 색: '+name;
    button.setAttribute('aria-label',button.title);
    none.setAttribute('aria-pressed',String(current===''));
  }
  update(undefined);
  return {element,update};
}
