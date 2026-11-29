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
  text:textColors,part:textColors,headerForm:textColors,headerKey:textColors,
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

function swatch(onPress) {
  const button=makeButton(null,onPress,'color-palette__swatch');
  button.innerHTML='<span class="color-palette__chip">'+editorIcon('check','color-palette__check')+'</span>';
  return button;
}

function paintSwatch(button,name,value,pressed) {
  button.title=name;
  button.setAttribute('aria-label',name);
  button.setAttribute('aria-pressed',String(pressed));
  button.style.setProperty('--swatch-color',value);
}

export function createColorPalette(onChange) {
  const element=el('div',null,'color-palette');
  element.hidden=true;
  const quickGroup=el('div',null,'color-palette__quick');
  quickGroup.setAttribute('role','group');
  quickGroup.setAttribute('aria-label','빠른 색상');
  const pick=makeButton(null,event=>open(event,false),'color-palette__pick');
  pick.innerHTML='<span class="color-palette__chip" aria-hidden="true"></span>색상 선택';
  const edit=makeButton('빠른 색상 편집',event=>open(event,true));

  const popover=el('div',null,'color-palette__popover');
  popover.popover='auto';
  popover.setAttribute('role','dialog');
  for (const button of [pick,edit]) {
    // 같은 버튼을 다시 누르면 브라우저의 바깥 클릭 닫기가 먼저 일어나지 않게 한다.
    button.popoverTargetElement=popover;
    button.setAttribute('aria-haspopup','dialog');
    button.setAttribute('aria-expanded','false');
  }

  const heading=el('h2');
  const panel=el('div',null,'color-palette__settings');
  const slotGroup=el('div',null,'color-palette__quick');
  slotGroup.setAttribute('role','group');
  slotGroup.setAttribute('aria-label','바꿀 빠른 색상');
  const instruction=el('p','바꿀 칸을 고른 뒤 색을 선택하세요.','color-palette__instruction');
  const message=el('p',null,'color-palette__message');
  message.setAttribute('role','status');
  panel.append(instruction,slotGroup,message);
  const grid=el('div',null,'color-palette__grid');
  grid.setAttribute('role','group');
  grid.setAttribute('aria-label','색상표');
  const colorLabel=el('p',null,'color-palette__color-name');
  const actions=el('div',null,'color-palette__actions');
  const reset=makeButton('선택한 칸 초기화',()=>{
    setSlotColor(defaults[kind][slot]);
    setGridTabStop(refresh());
    message.textContent=(slot+1)+'번 빠른 색상을 기본값으로 복원했습니다.';
  });
  actions.append(reset,makeButton('닫기',()=>popover.hidePopover()));
  popover.append(heading,panel,grid,colorLabel,actions);
  element.append(quickGroup,pick,edit,popover);
  const isOpen=()=>popover.matches(':popover-open');
  const lastQuickChoices=new Map();
  let kind,activeColor,trigger;
  let slot=null;
  let quickButtons=[],slotButtons=[];
  let activeGridIndex=0;

  const gridButtons=catalog.map(([name,value],index)=>{
    const button=swatch(()=>{
      if (slot===null) {
        popover.hidePopover();
        if (value!==activeColor) onChange(value);
        return;
      }
      setSlotColor(value);
      message.textContent=(slot+1)+'번 빠른 색상의 새 색은 '+name+'입니다.';
    });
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
      trigger.setAttribute('aria-expanded','false');
      trigger=null;
    }
  });
  popover.addEventListener('keydown',event=>{
    event.stopPropagation();
    if (event.key==='Escape') {
      event.preventDefault();
      const button=trigger;
      popover.hidePopover();
      button.focus({preventScroll:true});
    }
  });
  for (const type of ['copy','paste','dragover','drop']) {
    popover.addEventListener(type,event=>{
      event.stopPropagation();
      if (type!=='copy') event.preventDefault();
    });
  }

  function setSlotColor(value) {
    const colors=quickColors(kind).slice();
    colors[slot]=value;
    changeQuickColors(kind,colors);
  }

  function setGridTabStop(index) {
    gridButtons[activeGridIndex].tabIndex=-1;
    gridButtons[index].tabIndex=0;
    activeGridIndex=index;
    colorLabel.textContent=catalog[index][0];
  }

  function showGridSelection(value) {
    const index=catalog.findIndex(([,color])=>color===value);
    gridButtons.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
    return Math.max(0,index);
  }

  function refresh() {
    const colors=quickColors(kind);
    const selectedName=names.get(activeColor) ?? activeColor;
    pick.style.setProperty('--swatch-color',activeColor);
    pick.title='현재 색상 '+selectedName;
    pick.setAttribute('aria-description',pick.title);
    colors.forEach((value,index)=>{
      const name=names.get(value);
      paintSwatch(quickButtons[index],name,value,value===activeColor);
      if (isOpen() && slot!==null) {
        paintSwatch(slotButtons[index],(index+1)+'번 빠른 색상 · '+name,value,index===slot);
      }
    });
    if (isOpen()) return showGridSelection(slot===null?activeColor:colors[slot]);
  }

  function open(event,editing) {
    event.preventDefault();
    const button=event.currentTarget;
    if (isOpen()) {
      const sameTrigger=trigger===button;
      popover.hidePopover();
      if (sameTrigger) return;
    }
    slot=null;
    if (editing) {
      const last=lastQuickChoices.get(kind);
      slot=last?.color===activeColor?last.index:Math.max(0,quickColors(kind).indexOf(activeColor));
    }
    heading.textContent=editing?'빠른 색상 편집':'색상 선택';
    popover.setAttribute('aria-label',heading.textContent);
    reset.hidden=panel.hidden=!editing;
    message.textContent='';
    trigger=button;
    popover.showPopover({source:button});
    button.setAttribute('aria-expanded','true');
    const index=refresh();
    setGridTabStop(index);
    (editing?slotButtons[slot]:gridButtons[index]).focus({preventScroll:true});
  }

  function update(nextKind,color) {
    if (kind!==nextKind && isOpen()) popover.hidePopover();
    element.hidden=!nextKind;
    if (!nextKind) return;
    activeColor=normalizeColor(color);
    if (kind!==nextKind) {
      kind=nextKind;
      element.dataset.paletteKind=kind;
      const colors=quickColors(kind);
      quickButtons=colors.map((_,index)=>swatch(()=>{
        const value=quickColors(kind)[index];
        lastQuickChoices.set(kind,{index,color:value});
        if (value!==activeColor) onChange(value);
      }));
      slotButtons=colors.map((_,index)=>{
        const button=swatch(()=>{
          slot=index;
          message.textContent='';
          setGridTabStop(refresh());
        });
        const number=el('span',String(index+1),'color-palette__slot-number');
        number.setAttribute('aria-hidden','true');
        button.prepend(number);
        return button;
      });
      quickGroup.replaceChildren(...quickButtons);
      slotGroup.replaceChildren(...slotButtons);
    }
    refresh();
  }

  element.addEventListener(paletteEvent,refresh);
  return {element,update};
}
