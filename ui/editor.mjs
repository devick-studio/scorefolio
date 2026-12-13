import {
  alignItems, canChangeParent, cropScore, cropScoreHandle, editorHistory, handleCursor, localPoint, pagePoint, pasteItems, prepareSelectionMove, reorderItems,
  limitResize, marqueeSelection, resizeMask, resizeScore, resizeTextBox, restoreScore, scoreAt, stampKind, stampPoints, switchParent, constrainAxis, snapAngle, placementOrigin, sharedProperties,
} from '../domain/editor.mjs';
import { A4, MIN_HEADER_WIDTH, bookPageLayout, clampHeaderLayout, fontName, isBoxText, itemCrop, itemMatrix, markingScale, markStyle, sourceCrop, toScoreSpace, validPartText } from '../domain/geometry.mjs';
import { pageAfterEditingItems } from '../domain/document.mjs';
import { measureMarkText, pageHeaderBox, pagePlacementArea, renderPage, textLayout } from './scene.mjs';
import { drawBoxes, formatDrag, formatHit, moveFormat } from './format-canvas.mjs';
import { drawGuides, magnetControls, magnetPoint, moveBoxes } from './magnet.mjs';
import { editorIcon } from './editor-icons.mjs';
import { enableArrowInput } from './arrow-input.mjs';
import { formatState, normalizeFormats, setFormat } from '../domain/rich-text.mjs';
import { acceptPlainText, editableAccess, fillField, readField } from './text-field.mjs';
import { createBoxColor, createColorPalette } from './color-palette.mjs';

import {finishOutsideAppMenu} from './controls.mjs';

const viewBox='0 0 '+A4.width+' '+A4.height;
const labels={select:'선택',text:'텍스트',part:'파트 도장',mask:'가림',pen:'펜',highlight:'형광펜',
  slash:'슬래시',cross:'X 표시',arrow:'화살표',erase:'지우개'};
const directTools=['select','text','part','mask','pen','highlight','erase'];
const symbolTools=['slash','cross','arrow'];
const partNotations={letters:'순서',sections:'곡 구조'};
const partTexts={letters:[['A'],['B'],['C'],['D'],['E'],['F']],sections:[
  ['V','벌스'],['P','프리코러스'],['C','코러스'],['B','브리지'],['I','인트로'],['Tag','태그'],['Outro','아웃트로'],
]};
const partStyles={outline:'테두리',filled:'채움',plain:'글자만'};
export const alignCommands=[['left','왼쪽 정렬'],['hcenter','가로 가운데 정렬'],['right','오른쪽 정렬'],
  ['top','위쪽 정렬'],['vcenter','세로 가운데 정렬'],['bottom','아래쪽 정렬']];
const orderCommands=[['front','맨 앞으로 가져오기','Ctrl+Shift+]','Control+Shift+BracketRight'],['forward','앞으로 가져오기','Ctrl+]','Control+BracketRight'],
  ['backward','뒤로 보내기','Ctrl+[','Control+BracketLeft'],['back','맨 뒤로 보내기','Ctrl+Shift+[','Control+Shift+BracketLeft']];
const textAligns=[['left','왼쪽 맞춤'],['center','가운데 맞춤'],['right','오른쪽 맞춤']];
const textValigns=[['top','위쪽 맞춤'],['middle','가운데 맞춤(세로)'],['bottom','아래쪽 맞춤']];
const textFormats=[['bold','굵게','Ctrl+B','Control+B'],['italic','기울임','Ctrl+I','Control+I']];
// 악보 여백에 둔 파트 도장도 악보에 붙도록 가장자리에서 이 거리(pt)까지는 가장 가까운 악보에 연결한다.
const PART_LINK_DISTANCE=48;
const paletteKinds={slash:'symbol',cross:'symbol',arrow:'symbol',line:'symbol'};
const toolShortcuts={select:'V',text:'T',part:'P',mask:'M',pen:'B',highlight:'H',erase:'E',
  slash:'S',cross:'X',arrow:'A',symbol:'U',crop:'C'};
const toolsByKey=new Map(Object.entries(toolShortcuts).map(([tool,key])=>[key.toLowerCase(),tool]));
const shortcuts={undo:['Ctrl+Z','Control+Z'],redo:['Ctrl+Shift+Z / Ctrl+Y','Control+Shift+Z Control+Y'],
  copy:['Ctrl+C','Control+C'],paste:['Ctrl+V','Control+V'],delete:['Delete / Backspace','Delete Backspace'],
  pan:['Space + 드래그 / 가운데 버튼 드래그']};
// 빠른 속성 막대를 보일 마킹 종류. 기호는 line으로 저장한다.
const quickKinds=['pen','highlight','slash','cross','arrow','line','text','part','mask'];
const isStroke=mode=>mode==='pen' || mode==='highlight';
const isTextMark=kind=>kind==='text' || kind==='part';
const opacityUnit='퍼센트(%) 단위';
const valignHint='상자 높이를 늘리면 적용됩니다';
const nextId=()=>crypto.randomUUID();
const isInput=target=>target.isContentEditable || target.closest('input,textarea,select');
const normalizeAngle=value=>((value+180)%360+360)%360-180;

function svg(tag,attrs={}) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  return node;
}

function boxCorners({x,y,w,h}) {
  return [
    ['nw',{x,y}], ['ne',{x:x+w,y}], ['se',{x:x+w,y:y+h}], ['sw',{x,y:y+h}],
  ];
}

function frameHandles({x,y,w,h}) {
  return [...boxCorners({x,y,w,h}),
    ['n',{x:x+w/2,y}], ['e',{x:x+w,y:y+h/2}], ['s',{x:x+w/2,y:y+h}], ['w',{x,y:y+h/2}],
  ];
}

// 텍스트는 틀(내용 + 사방 여백)에 손잡이 8개가 놓인다. 글꼴이 준비되지 않아 재지 못하면 없다.
function resizeHandles(item) {
  if (item.kind==='text') {
    const box=textLayout(item)?.box;
    return box?frameHandles({x:box.x,y:box.y,w:box.width,h:box.height}):[];
  }
  if (item.kind!=='score') return boxCorners(item);
  return frameHandles(sourceCrop(item));
}

function bounds(a,b) {
  return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(b.x-a.x),h:Math.abs(b.y-a.y)};
}

function cropCursor(key,angle=0) {
  const corner=key.length===2;
  const degrees=angle+['n','ne','e','se','s','sw','w','nw'].indexOf(key)*45-(corner?45:0);
  const path=corner?'M2 12h10v10':'M2 12h20';
  const image=`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><g fill="none" transform="rotate(${degrees} 12 12)"><path stroke="white" stroke-width="6" d="${path}"/><path stroke="black" stroke-width="3.5" d="${path}"/></g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(image)}") 12 12, crosshair`;
}

function iconButton(key,label,attributes) {
  const [hint,shortcut]=shortcuts[key] ?? [toolShortcuts[key],toolShortcuts[key]];
  return `<button class="score-editor__icon-button" aria-label="${label}" ${attributes}
    data-tooltip="${label}${hint?` (${hint})`:''}"${shortcut?` aria-keyshortcuts="${shortcut}"`:''}>${editorIcon(key)}</button>`;
}

function symbolIcon(key) {
  return editorIcon(key)+editorIcon('down','score-editor__chevron');
}

function buildEditor(host) {
  const root=document.createElement('section');
  root.className='score-editor';
  root.setAttribute('aria-label','악보 편집기');
  const symbolsId='editor-symbols-'+nextId();
  const alignName='editor-align-'+nextId();
  root.innerHTML=`
    <div class="score-editor__bar score-editor__bar--tools" role="group" aria-label="편집 도구">
      <div class="score-editor__cluster" role="group" aria-label="마킹 도구">
        ${directTools.map(key=>iconButton(key,labels[key],`data-tool="${key}" aria-pressed="false"`)).join('')}
        <div class="score-editor__symbols">
          <button class="score-editor__icon-button score-editor__symbol-button" data-symbol-button
            aria-label="기호" aria-description="현재 기호 ${labels.slash}" aria-haspopup="menu" aria-controls="${symbolsId}"
            aria-pressed="false" aria-expanded="false" aria-keyshortcuts="${toolShortcuts.symbol}"
            data-tooltip="기호 · ${labels.slash} (${toolShortcuts.symbol})">${symbolIcon('slash')}</button>
          <div class="score-editor__symbol-menu" id="${symbolsId}" role="menu" aria-label="기호 선택" hidden>
            ${symbolTools.map(key=>`<button data-tool="${key}" role="menuitemradio" tabindex="-1" aria-checked="false" aria-keyshortcuts="${toolShortcuts[key]}">
              ${editorIcon(key)}<span>${labels[key]}</span><kbd aria-hidden="true">${toolShortcuts[key]}</kbd>${editorIcon('check','score-editor__symbol-check')}</button>`).join('')}
          </div>
        </div>
      </div>
      <div class="score-editor__cluster" role="group" aria-label="편집 기록">
        ${iconButton('undo','실행 취소','data-act="undo"')}
        ${iconButton('redo','다시 실행','data-act="redo"')}
      </div>
      <div class="score-editor__cluster" role="group" aria-label="객체 편집">
        ${iconButton('copy','복사','data-act="copy"')}
        ${iconButton('paste','붙여넣기','data-act="paste"')}
        ${iconButton('delete','삭제','data-act="delete"')}
      </div>
      <div class="score-editor__cluster" role="group" aria-label="보기">
        ${iconButton('minus','축소','data-act="minus"')}
        <output class="score-editor__zoom" aria-label="확대율"></output>
        ${iconButton('plus','확대','data-act="plus"')}
        ${iconButton('fit','화면 맞춤','data-act="fit"')}
        ${iconButton('pan','화면 이동','data-tool="pan" aria-pressed="false"')}
      </div>
    </div>
    <div class="score-editor__bar score-editor__bar--options">
      <div class="score-editor__line" data-line="shape">
        <div class="score-editor__scope" data-options="score">
          <div class="score-editor__group">
            <button data-act="crop" aria-pressed="false" aria-keyshortcuts="${toolShortcuts.crop}" title="자르기 (${toolShortcuts.crop})">${editorIcon('crop')}자르기</button>
            <label title="모서리 크기 조절의 비율을 유지합니다."><input data-opt="proportional" type="checkbox" checked> 비율 유지</label>
          </div>
          <div class="score-editor__group score-editor__rotate">
            <button data-act="rotateLeft">왼쪽 90°</button>
            <button data-act="rotateRight">오른쪽 90°</button>
            <label><span>각도</span> <input data-opt="angle" type="number" step="1"></label>
          </div>
          <div class="score-editor__group"><button data-act="restore">원본 상태 복원</button></div>
        </div>
        <div class="score-editor__scope score-editor__part" data-options="part" hidden>
          <div class="score-editor__group" role="group" aria-label="파트 표기">
            ${Object.entries(partNotations).map(([key,label])=>`<button type="button" data-notation="${key}" aria-pressed="false">${label}</button>`).join('')}
          </div>
          ${Object.entries(partTexts).map(([key,choices])=>`<div class="score-editor__group score-editor__choices" data-notation-choices="${key}" role="group" aria-label="${partNotations[key]} 표기" hidden>
            ${choices.map(([text,name])=>`<button type="button" data-part-text="${text}" aria-pressed="false">${text}${name?` <small>${name}</small>`:''}</button>`).join('')}
          </div>`).join('')}
          <div class="score-editor__group"><label><span class="score-editor__field-label">도장 글자</span> <input data-opt="partText" type="text" spellcheck="false" aria-description="최대 12자"></label></div>
          <div class="score-editor__group" role="group" aria-label="도장 모양">
            ${Object.entries(partStyles).map(([key,label])=>`<button type="button" data-stamp-style="${key}" aria-label="${label}" title="${label}" aria-pressed="false">
              <span class="score-editor__part-sample" aria-hidden="true">A</span></button>`).join('')}
          </div>
        </div>
        <div class="score-editor__scope" data-options="mark">
          <div class="score-editor__group" data-group="font">
            <label><span class="score-editor__field-label">글꼴</span> <select data-opt="font"><option>나눔고딕</option><option>나눔명조</option></select></label>
            <span class="score-editor__text-style" data-text-styles role="group" aria-label="글자 서식">
              ${textFormats.map(([key,label,hint,shortcut])=>`<button type="button" class="score-editor__icon-button" data-text-format="${key}"
                aria-label="${label}" data-tooltip="${label} (${hint})" aria-keyshortcuts="${shortcut}" aria-pressed="false">${editorIcon('text-'+key)}</button>`).join('')}
            </span>
          </div>
          <div class="score-editor__group" data-group="size">
            <label><span class="score-editor__field-label">크기</span> <input data-opt="size" type="number" min="0.25" max="400" step="any"></label>
            <label><span>불투명도</span> <input data-opt="opacity" type="number" min="0" max="100" step="1" aria-description="${opacityUnit}"></label>
          </div>
          <div class="score-editor__group" data-group="layout">
            <span class="score-editor__text-align" data-text-aligns role="group" aria-label="글자 정렬">
              ${textAligns.map(([key,label])=>`<button type="button" class="score-editor__icon-button" data-text-align="${key}"
                aria-label="${label}" data-tooltip="${label}" aria-pressed="false">${editorIcon('text-'+key)}</button>`).join('')}
            </span>
            <span class="score-editor__text-align" data-text-valigns role="group" aria-label="세로 정렬">
              ${textValigns.map(([key,label])=>`<button type="button" class="score-editor__icon-button" data-text-valign="${key}"
                aria-label="${label}" data-tooltip="${label}" aria-pressed="false">${editorIcon('valign-'+key)}</button>`).join('')}
            </span>
          </div>
          <div class="score-editor__group" data-group="box"></div>
        </div>
      </div>
      <div class="score-editor__line" data-line="place">
        <label class="score-editor__link"><input data-opt="linked" type="checkbox" checked> 악보에 연결</label>
        <div class="score-editor__group score-editor__align" data-options="align" role="group" aria-label="정렬" hidden>
          <span class="score-editor__align-basis">
            <span>정렬 기준</span>
            <label><input type="radio" name="${alignName}" value="selection" data-align-reference> 선택한 객체끼리</label>
            <label><input type="radio" name="${alignName}" value="page" data-align-reference checked> 페이지</label>
          </span>
          <span class="score-editor__align-buttons">${alignCommands.map(([key,label])=>`<button type="button" class="score-editor__icon-button" data-align="${key}"
            aria-label="${label}" data-tooltip="${label}">${editorIcon('align-'+key)}</button>`).join('')}</span>
        </div>
        <div class="score-editor__group score-editor__order" data-options="order" role="group" aria-label="순서" hidden>
          <span>순서</span>
          ${orderCommands.map(([key,label,hint,shortcut])=>`<button type="button" class="score-editor__icon-button" data-order="${key}"
            aria-label="${label}" data-tooltip="${label} (${hint})" aria-keyshortcuts="${shortcut}">${editorIcon('order-'+key)}</button>`).join('')}
        </div>
        <span class="score-editor__note" data-note></span>
      </div>
    </div>
    <div class="score-editor__viewport" tabindex="0" aria-label="악보 편집 캔버스">
      <div class="score-editor__empty">편집할 페이지를 선택하세요.</div>
      <div class="score-editor__stage"><div class="score-editor__paper" hidden></div></div>
    </div>`;
  host.replaceChildren(root);
  const paper=root.querySelector('.score-editor__paper');
  const art=svg('svg',{viewBox,class:'score-editor__art'});
  const overlay=svg('svg',{viewBox,class:'score-editor__overlay','aria-hidden':'true'});
  // 여백이 있는 악보집에서 내용 영역 경계를 편집 화면에만 보인다.
  const marginGuide=svg('svg',{viewBox,class:'score-editor__margin-guide','aria-hidden':'true'});
  marginGuide.append(svg('rect',{x:0,y:0,width:A4.width,height:A4.height}));
  marginGuide.style.display='none';
  const content=document.createElement('div');
  content.className='score-editor__content';
  content.append(art,marginGuide,overlay);paper.append(content);
  return {root,paper,content,art,overlay,marginGuide};
}

export function mountEditor(host,{getAsset,onChange,canPasteScore,optionsHost,revealOptions,activateOptions,viewHost,onDraftPage=()=>{},onStatus=()=>{},
  formatIds,onFormatSelect,onFormatChange,onHeaderEdit,onHeaderLayout,onHeaderExit,onHeaderHistory,onPageContext}) {
  const {root,paper,content,art,overlay,marginGuide}=buildEditor(host);
  // 여백에 따라 늘어난 논리 페이지(bookPageLayout). 종이(paper)는 실제 A4이고 내용(content)이 이 논리 페이지다.
  let marginMm=0,pageLayout=bookPageLayout(0);
  const viewport=root.querySelector('.score-editor__viewport');
  const stage=paper.parentElement;
  const empty=root.querySelector('.score-editor__empty');
  const note=root.querySelector('[data-note]');
  const toolbar=root.querySelector('.score-editor__bar--tools');
  const magnetSettings=magnetControls(toolbar,iconButton);
  const zoomLabel=root.querySelector('.score-editor__zoom');
  const optionsBar=root.querySelector('.score-editor__bar--options');
  const viewControls=zoomLabel.parentElement;
  const symbolGroup=root.querySelector('.score-editor__symbols');
  const symbolButton=root.querySelector('[data-symbol-button]');
  const symbolMenu=root.querySelector('.score-editor__symbol-menu');
  const scoreOptions=root.querySelector('[data-options="score"]');
  const partOptions=root.querySelector('[data-options="part"]');
  const notationButtons=Array.from(partOptions.querySelectorAll('[data-notation]'));
  const partChoices=Array.from(partOptions.querySelectorAll('[data-notation-choices]'));
  const styleButtons=Array.from(partOptions.querySelectorAll('[data-stamp-style]'));
  const markOptions=root.querySelector('[data-options="mark"]');
  const alignOptions=root.querySelector('[data-options="align"]');
  const textAlignGroup=root.querySelector('[data-text-aligns]');
  const textAlignButtons=[...textAlignGroup.querySelectorAll('[data-text-align]')];
  const textValignGroup=root.querySelector('[data-text-valigns]');
  const textValignButtons=[...textValignGroup.querySelectorAll('[data-text-valign]')];
  const fontGroup=root.querySelector('[data-group="font"]');
  const boxGroup=root.querySelector('[data-group="box"]');
  const linkLabel=root.querySelector('.score-editor__link');
  const textStyleGroup=root.querySelector('[data-text-styles]');
  const alignReferences=Array.from(alignOptions.querySelectorAll('[data-align-reference]'));
  const orderOptions=root.querySelector('[data-options="order"]');
  const orderButtons=Array.from(orderOptions.querySelectorAll('[data-order]'));
  const alignButtons=Array.from(alignOptions.querySelectorAll('[data-align]'));
  const tools=Object.fromEntries(Array.from(root.querySelectorAll('[data-tool]'),node=>[node.dataset.tool,node]));
  const actions=Object.fromEntries(Array.from(root.querySelectorAll('[data-act]'),node=>[node.dataset.act,node]));
  const options=Object.fromEntries(Array.from(root.querySelectorAll('[data-opt]'),node=>[node.dataset.opt,node]));
  const optionTitle=document.createElement('h3');
  optionTitle.className='score-editor__options-title';
  if (optionsHost) {
    root.classList.add('score-editor--workbench');
    optionsHost.classList.add('score-editor__options-host');
    optionsBar.classList.add('score-editor__detached');
    optionsBar.prepend(optionTitle);
    optionsHost.append(optionsBar);
    toolbar.prepend(actions.undo.parentElement);
  }
  if (viewHost) {
    viewControls.classList.add('score-editor__detached','score-editor__view--external');
    viewHost.append(viewControls);
  }
  const detachedRegions=[optionsBar,viewControls].filter(region=>!root.contains(region));
  const keyRegions=[root,...detachedRegions];
  function colorControls() {
    const change=color=>editStyle('color',color);
    const palette=createColorPalette(change),ink=createBoxColor('color',change);
    return {elements:[palette.element,ink.element],update(kind,value){
      ink.element.hidden=kind!=='text';
      if (kind==='text') ink.update(value || undefined);
      palette.update(kind==='text'?null:kind,value);
    }};
  }
  const palette=colorControls();
  fontGroup.after(...palette.elements);
  // 상자 색은 현재 색 버튼과 전체 색상표 팝오버다. 속성 패널·빠른 속성 막대·노래 편집기 막대가 같은 편집 경로(editBox)를 쓴다.
  const boxStroke=createBoxColor('boxStroke',value=>editBox('boxStroke',value));
  const boxFill=createBoxColor('boxFill',value=>editBox('boxFill',value));
  boxGroup.append(boxStroke.element,boxFill.element);
  const quick=optionsHost?createQuickBar():null;
  for (const group of [textStyleGroup,quick?.styles].filter(Boolean)) {
    // 편집 중에는 버튼이 초점을 가져가지 않아야 편집 상자의 선택과 커서가 유지된다.
    group.addEventListener('mousedown',event=>{
      if (typing && event.target.closest('[data-text-format]')) event.preventDefault();
    });
    group.addEventListener('click',event=>{
      const button=event.target.closest('[data-text-format]');
      if (button && !button.disabled) toggleTextFormat(button.dataset.textFormat);
    });
  }
  const symbolItems=symbolTools.map(key=>tools[key]);
  const defaults=Object.fromEntries(Object.keys(labels).filter(kind=>!['select','erase'].includes(kind))
    .map(kind=>[kind,{...markStyle({kind}),font:'나눔고딕'}]));
  Object.assign(defaults.part,{text:'A',notation:'letters',stampStyle:'outline'});
  let page=null;
  let history=editorHistory();
  const pageHistories=new Map();
  let mode='select';
  let symbolTool='slash';
  let selectedIds=new Set();
  let clipboard=null;
  let zoom=1;
  let fitting='page';
  let rendering,repaintFrame=0,pixelRatioQuery=null;
  let drag=null;
  let pan=null;
  let spaceHeld=false;
  let typing=null;
  let movingNodes=[];
  let nudge=null;
  let partTextComposing=false;
  let partTextDraft=null;
  let linked=true;
  let proportional=true;
  let destroyed=false;
  let alignCount=0;
  // 송폼·키 편집 모드: 악보와 마킹은 잠그고 블록만 옮기거나 폭을 바꾼다(문서 기록은 셸이 한다).
  let headerMode=false;

  function itemById(id) { return page?.items.find(item=>item.id===id); }
  function selected() { return selectedIds.size===1?itemById(selectedIds.values().next().value):undefined; }
  function pruneSelection() {
    for (const id of selectedIds) if (!itemById(id)) selectedIds.delete(id);
    if (!selected() && mode==='crop') mode='select';
  }
  function owner(item) { return item?.kind==='score'?item:itemById(item?.parentId); }
  // 상자 텍스트의 투명 판정 영역은 어디까지나 대비책이라, 그 아래에 다른 마킹이 그려져 있으면 그 마킹을 우선한다.
  // 악보는 상자를 올려 두는 배경이라 우선하지 않는다. 악보 위 가사 상자의 빈 곳을 누르면 텍스트가 잡혀야 한다.
  function hit(target,event) {
    const id=target?.closest?.('[data-id]')?.dataset.id;
    if (event && target.dataset?.hitArea!==undefined) {
      const under=document.elementsFromPoint(event.clientX,event.clientY).find(node=>{
        const owner=art.contains(node) && node.dataset?.hitArea===undefined && node.closest('[data-id]');
        return owner && owner.dataset.id!==id && itemById(owner.dataset.id)?.kind!=='score';
      });
      if (under) return itemById(under.closest('[data-id]').dataset.id);
    }
    return itemById(id);
  }
  // 악보를 포함하지 않은 선택만 마킹 속성 편집 대상으로 본다.
  function modelMarks() {
    const items=mode==='select'?[...selectedIds].map(itemById).filter(Boolean):[];
    return items.every(item=>item.kind!=='score')?items:[];
  }
  function modelMark() {
    const marks=modelMarks();
    return marks.length===1?marks[0]:undefined;
  }
  // 선택 도구로 고른 마킹은 그 마킹의 도구를 눌린 것으로 보인다. 동작은 선택 도구 그대로다.
  function shownTool() {
    if (mode!=='select') return mode;
    const tools=new Set(modelMarks().map(item=>item.kind==='line'?'symbol':item.kind));
    return tools.size===1?[...tools][0]:'select';
  }
  function currentStyle() {
    const marks=modelMarks();
    return marks.length>1?marks[0]:modelMark() ?? defaults[mode];
  }
  function report(message) { onStatus(message); }
  function getPoint(event,plane=content) {
    const box=plane.getBoundingClientRect();
    const height=plane===content?pageLayout.height:A4.height;
    return {x:(event.clientX-box.left)*A4.width/box.width,y:(event.clientY-box.top)*height/box.height};
  }

  // 값이 섞인 숫자 칸은 비워 두고 '–'를 보이며, 접근 설명으로 '여러 값'을 알린다. 섞이지 않으면 단위 설명(있으면)으로 돌아간다.
  function showMixed(input,mixed,unit) {
    input.placeholder=mixed?'–':'';
    if (mixed || unit) input.setAttribute('aria-description',mixed?'여러 값':unit);
    else input.removeAttribute('aria-description');
  }

  function syncControls() {
    const item=selected();
    const mark=modelMark();
    const marks=modelMarks();
    // 여러 마킹은 모두에 있는 속성 키(sharedProperties)만 보이고 함께 편집한다.
    const multi=marks.length>1;
    const editingScore=item?.kind==='score' && (mode==='select' || mode==='crop');
    const style=currentStyle();
    const kind=mark?.kind ?? (multi?marks[0].kind:mode);
    const shown=shownTool();
    for (const key of [...directTools,'pan']) {
      const button=tools[key];
      button.disabled=!page || (headerMode && key!=='pan');
      button.setAttribute('aria-pressed',String(key===shown || (mode==='crop' && key==='select')));
    }
    syncPanCursor();
    symbolButton.disabled=!page || headerMode;
    symbolButton.setAttribute('aria-pressed',String(symbolTools.includes(mode) || shown==='symbol'));
    for (const key of symbolTools) tools[key].setAttribute('aria-checked',String(key===symbolTool));
    for (const button of [actions.minus,actions.plus,actions.fit]) button.disabled=!page;
    actions.undo.disabled=!page || (!headerMode && !history.canUndo);
    actions.redo.disabled=!page || (!headerMode && !history.canRedo);
    actions.copy.disabled=actions.delete.disabled=!selectedIds.size;
    actions.paste.disabled=!page || !clipboard || headerMode;
    actions.crop.setAttribute('aria-pressed',String(mode==='crop'));
    scoreOptions.hidden=!editingScore;
    const shared=sharedProperties(marks.length?marks:[{kind:symbolTools.includes(kind)?'line':kind}]);
    partOptions.hidden=!shared.has('partText');
    markOptions.hidden=!style;
    linkLabel.hidden=!style;
    alignOptions.hidden=!page || mode!=='select' || !selectedIds.size;
    // 정렬 기준은 선택 개수가 바뀌면 기본값(1개는 페이지, 여러 개는 선택한 객체끼리)으로 돌아간다.
    if (selectedIds.size!==alignCount) {
      alignCount=selectedIds.size;
      for (const input of alignReferences) input.checked=input.value===(alignCount>1?'selection':'page');
    }
    for (const input of alignReferences) input.disabled=input.value==='selection' && selectedIds.size<2;
    orderOptions.hidden=!page || !selectedIds.size;
    for (const button of orderButtons) button.disabled=!page || reorderItems(page.items,selectedIds,button.dataset.order)===page.items;
    if (optionsHost) {
      const target=editingScore?'악보':mark?labels[stampKind(mark) ?? mark.kind]:null;
      optionsHost.hidden=!page || !(editingScore || style || selectedIds.size>1);
      optionTitle.textContent=target?`선택 객체 · ${target}`
        :style && !multi?`도구 · ${labels[mode]}`:`선택 객체 · ${selectedIds.size}개`;
    }
    note.hidden=!page || Boolean(style && !isStroke(mode) && !multi);
    note.textContent=mode==='crop'?'남길 범위를 드래그하세요.'
      :mode==='pan'?'종이를 드래그해 화면을 이동합니다.'
      :editingScore?'Shift를 누르고 핸들을 드래그해 자르거나 자른 영역을 복원합니다.'
      :isStroke(mode)?'Shift를 누르면 직선을 그립니다.'
      :mode==='erase'?'지울 마킹을 클릭하세요.'
      :selectedIds.size>1?`${selectedIds.size}개 선택 · Ctrl 또는 Shift를 누른 채 클릭해 선택을 바꾸세요.`
      :'Ctrl 또는 Shift를 누른 채 클릭해 여러 객체를 선택하세요. 빈 곳을 두 번 클릭하면 텍스트를 넣을 수 있습니다.';
    if (editingScore) {
      options.angle.value=item.angle ?? 0;
      options.proportional.checked=proportional;
    }
    if (!style) {
      palette.update(null);
      syncQuick(false,false);
      syncFormatButtons();
      return;
    }
    const visual=markStyle({kind,...style});
    options.linked.checked=mark?Boolean(style.parentId):linked;
    linkLabel.hidden=multi;
    const paletteKind=name=>paletteKinds[name] ?? name;
    const sharedKind=multi && marks.every(other=>paletteKind(other.kind)===paletteKind(kind));
    const sharedColor=multi && marks.every(other=>markStyle(other).color===visual.color);
    const paletteChoice=[multi && !sharedKind?'symbol':paletteKind(kind),multi && !sharedColor?'':visual.color];
    palette.update(...paletteChoice);
    options.size.parentElement.hidden=!shared.has('fontSize') && !shared.has('strokeWidth');
    // 여러 값이 섞이면 칸을 비우고 '여러 값'으로 알린다.
    const same=values=>values.every(value=>value===values[0]);
    const sizes=(multi?marks:[mark ?? style]).map(other=>Math.round(markStyle({kind,...other}).size*markingScale(owner(mark ?? other))*100)/100);
    options.size.value=same(sizes)?sizes[0]:'';
    showMixed(options.size,!same(sizes));
    const sharedOpacity=!multi || marks.every(other=>markStyle(other).opacity===visual.opacity);
    options.opacity.value=sharedOpacity?Math.round(visual.opacity*100):'';
    showMixed(options.opacity,!sharedOpacity,opacityUnit);
    const targets=multi?marks:[style];
    const common=read=>{
      const values=targets.map(read);
      return same(values)?values[0]:undefined;
    };
    options.font.parentElement.hidden=!shared.has('font');
    options.font.value=common(fontName) ?? '';
    textAlignGroup.hidden=!shared.has('align');
    const align=common(other=>other.align ?? 'left');
    for (const button of textAlignButtons) button.setAttribute('aria-pressed',String(button.dataset.textAlign===align));
    // 세로 정렬과 상자 색은 선택한 텍스트에만 적용한다(새 텍스트의 기본값으로 잇지 않는다).
    textValignGroup.hidden=!marks.length || !shared.has('valign');
    const valign=common(other=>other.valign ?? 'top');
    for (const button of textValignButtons) button.setAttribute('aria-pressed',String(button.dataset.textValign===valign));
    // 세로 정렬은 상자 높이(height)가 있어야 보이는 효과가 있으므로 고른 텍스트 중 높이가 있는 것이 없으면 쓸 수 없다.
    const noHeight=!marks.some(other=>other.height);
    for (const button of textValignButtons) {
      button.disabled=noHeight;
      button.dataset.tooltip=noHeight?valignHint:button.getAttribute('aria-label');
      if (noHeight) button.setAttribute('aria-description',valignHint);
      else button.removeAttribute('aria-description');
    }
    textStyleGroup.hidden=!shared.has('bold');
    fontGroup.hidden=options.font.parentElement.hidden && textStyleGroup.hidden;
    const textual=shared.has('align');
    boxGroup.hidden=!textual;
    // 값이 섞여 있거나 목록에 없는 색이면 눌린 칩이 없다.
    const boxValues={};
    for (const [key,panel] of [['boxStroke',boxStroke],['boxFill',boxFill]]) {
      panel.element.hidden=!marks.length || !shared.has(key);
      panel.update(boxValues[key]=common(other=>other[key] ?? ''));
    }
    if (shared.has('partText')) {
      const text=common(other=>other.text),notation=common(other=>other.notation),stampStyle=common(other=>other.stampStyle);
      options.partText.value=text ?? '';
      options.partText.placeholder=text===undefined?'여러 값':'';
      for (const button of notationButtons) button.setAttribute('aria-pressed',String(button.dataset.notation===notation));
      for (const group of partChoices) {
        group.hidden=group.dataset.notationChoices!==notation;
        for (const button of group.children) {
          button.setAttribute('aria-pressed',String(button.dataset.partText===text));
          // 글자 키는 파트 도장 도구에서만 도장 글자를 고르므로 그때만 단축키를 알린다.
          if (mode==='part' || mark?.kind==='part') button.setAttribute('aria-keyshortcuts',button.dataset.partText[0]);
          else button.removeAttribute('aria-keyshortcuts');
        }
      }
      for (const button of styleButtons) button.setAttribute('aria-pressed',String(button.dataset.stampStyle===stampStyle));
    }
    const quickTargets=marks.length?marks.map(other=>other.kind):[kind];
    syncQuick(shared.has('partText'),Boolean(page) && !editingScore && quickTargets.every(other=>quickKinds.includes(other)),paletteChoice,
      {on:textual,marks:marks.length>0,...boxValues,valign});
    syncFormatButtons();
  }

  // 굵게·기울임 버튼의 상태다. 편집 중에는 커서나 고른 범위, 아니면 고른 텍스트 전체를 따른다.
  // 고른 텍스트가 없으면 편집을 시작하기 전까지 누를 수 없다.
  function syncFormatButtons() {
    const marks=modelMarks().filter(item=>item.kind==='text');
    const buttons=[...textStyleGroup.querySelectorAll('[data-text-format]'),...(quick?.styles.querySelectorAll('[data-text-format]') ?? [])];
    for (const button of buttons) {
      const key=button.dataset.textFormat;
      let pressed;
      if (typing) pressed=document.queryCommandState(key)?'true':'false';
      else {
        const states=marks.map(item=>formatState(item.text,item.formats,key));
        pressed=states.length && states.every(state=>state==='all')?'true':states.every(state=>state==='none')?'false':'mixed';
      }
      button.setAttribute('aria-pressed',pressed);
      button.disabled=!typing && !marks.length;
    }
  }

  // 편집 중에는 편집 상자의 선택에, 아니면 고른 텍스트 전체에 굵게·기울임을 적용한다. 적용할 곳이 없으면 false다.
  function toggleTextFormat(key) {
    if (typing) {
      document.execCommand(key);
      draftText();
      syncFormatButtons();
      return true;
    }
    const marks=mode==='select'?[...selectedIds].map(itemById).filter(item=>item?.kind==='text'):[];
    if (!marks.length) return false;
    const on=!marks.every(item=>formatState(item.text,item.formats,key)==='all');
    const ids=new Set(marks.map(item=>item.id));
    const items=page.items.map(item=>{
      if (!ids.has(item.id)) return item;
      const formats=setFormat(item.text,item.formats,key,on);
      if (JSON.stringify(formats)===JSON.stringify(normalizeFormats(item.text,item.formats))) return item;
      const next={...item,formats};
      if (!formats) delete next.formats;
      return next;
    });
    if (items.some((item,i)=>item!==page.items[i])) applyItems(items);
    return true;
  }

  // 악보집 편집은 속성을 오른쪽 패널로 옮기므로 자주 쓰는 속성을 도구 모음 아래 한 줄에도 보인다.
  // 빠른 속성은 패널 컨트롤의 복제본이라 값을 따로 갖지 않는다. 조작은 패널과 같은 편집 경로로 보내고, 표시는 syncControls에서 패널을 따른다.
  function createQuickBar() {
    const bar=document.createElement('div');
    bar.className='score-editor__bar score-editor__quick';
    bar.setAttribute('role','group');
    bar.setAttribute('aria-label','빠른 속성');
    const colors=colorControls();
    const copy=node=>{
      const clone=node.cloneNode(true);
      for (const element of [clone,...clone.querySelectorAll('[data-opt]')]) element.removeAttribute('data-opt');
      return clone;
    };
    const size=copy(options.size.parentElement),font=copy(options.font.parentElement),aligns=copy(textAlignGroup),valigns=copy(textValignGroup),styles=copy(textStyleGroup);
    const notation=copy(notationButtons[0].parentElement),choices=partChoices.map(copy);
    const strokes=createBoxColor('boxStroke',value=>editBox('boxStroke',value)),fills=createBoxColor('boxFill',value=>editBox('boxFill',value));
    const box=document.createElement('div');
    box.append(strokes.element,fills.element);
    // 패널과 같은 묶음 순서의 한 줄이다. 높이를 고정해 선택에 따라 캔버스 높이가 바뀌지 않게 하고, 모자란 폭은 CSS container query가 낮은 우선순위 묶음부터 숨긴다.
    bar.append(font,styles,notation,...choices,...colors.elements,size,aligns,valigns,box);
    toolbar.after(bar);
    const forward=(from,to)=>from.addEventListener('change',()=>{
      to.value=from.value;
      to.dispatchEvent(new Event('change'));
    });
    forward(size.querySelector('input'),options.size);
    forward(font.querySelector('select'),options.font);
    aligns.addEventListener('click',event=>{
      const button=event.target.closest('[data-text-align]');
      if (button) editStyle('align',button.dataset.textAlign);
    });
    valigns.addEventListener('click',event=>{
      const button=event.target.closest('[data-text-valign]');
      if (button) editStyle('valign',button.dataset.textValign);
    });
    notation.addEventListener('click',event=>{
      const button=event.target.closest('[data-notation]');
      if (button) notationButtons.find(other=>other.dataset.notation===button.dataset.notation).click();
    });
    for (const group of choices) group.addEventListener('click',event=>{
      const button=event.target.closest('[data-part-text]');
      if (button) editPart({text:button.dataset.partText});
    });
    return {bar,colors,box,size,font,aligns,valigns,styles,strokes,fills,notation,choices};
  }

  // allParts는 고른 마킹이 모두 파트 도장(또는 파트 도장 도구)인지다. 그때는 도장 표기와 글자만 보인다.
  function syncQuick(allParts,show,paletteChoice,text) {
    if (!quick) return;
    // 막대 자리는 페이지가 있는 동안 유지한다. 도구를 바꿀 때마다 캔버스 높이와 확대율이 바뀌지 않게 내용만 바꾼다.
    quick.bar.hidden=!page;
    const part=show && allParts;
    quick.colors.update(show?paletteChoice[0]:null,paletteChoice?.[1]);
    // 크기·글꼴·맞춤은 속성 패널이 보이는 경우에만 보인다.
    quick.size.hidden=!show || part || options.size.parentElement.hidden;
    quick.font.hidden=!show || options.font.parentElement.hidden;
    quick.aligns.hidden=!show || textAlignGroup.hidden;
    quick.valigns.hidden=!show || textValignGroup.hidden;
    quick.styles.hidden=!show || textStyleGroup.hidden;
    quick.box.hidden=!show || !text?.on || !text.marks;
    for (const [key,panel] of [['boxStroke',quick.strokes],['boxFill',quick.fills]]) {
      panel.element.hidden=quick.box.hidden;
      panel.update(text?.[key]);
    }
    quick.notation.hidden=!part;
    for (const group of quick.choices) group.hidden=true;
    if (!show) return;
    const mirror=(from,to)=>{
      const targets=to.querySelectorAll('button');
      from.querySelectorAll('button').forEach((button,index)=>{
        targets[index].setAttribute('aria-pressed',button.getAttribute('aria-pressed'));
        targets[index].disabled=button.disabled;
        if (button.dataset.tooltip) targets[index].dataset.tooltip=button.dataset.tooltip;
        const hint=button.getAttribute('aria-description');
        if (hint) targets[index].setAttribute('aria-description',hint);
        else targets[index].removeAttribute('aria-description');
        const keys=button.getAttribute('aria-keyshortcuts');
        if (keys) targets[index].setAttribute('aria-keyshortcuts',keys);
        else targets[index].removeAttribute('aria-keyshortcuts');
      });
    };
    const quickSize=quick.size.querySelector('input');
    Object.assign(quickSize,{value:options.size.value,placeholder:options.size.placeholder});
    showMixed(quickSize,options.size.placeholder!=='');
    quick.font.querySelector('select').value=options.font.value;
    mirror(textAlignGroup,quick.aligns);
    mirror(textValignGroup,quick.valigns);
    mirror(notationButtons[0].parentElement,quick.notation);
    quick.choices.forEach((group,index)=>{
      group.hidden=!part || partChoices[index].hidden;
      mirror(partChoices[index],group);
    });
  }

  function outline(rootNode,item,preview,handles=false,box) {
    const parent=owner(item);
    // 상자 텍스트와 손잡이를 보이는 텍스트는 상자 테두리와 같은 틀을 윤곽으로 쓴다.
    const fixedBox=box ?? (item.kind==='text' && (isBoxText(item) || handles)?textLayout(item)?.box:undefined);
    let corners;
    if (item.kind==='score' || item.kind==='mask') {
      corners=boxCorners(item.kind==='score'?sourceCrop(item):item).map(([key,p])=>[key,pagePoint(parent,p,item)]);
    } else if (fixedBox) {
      corners=boxCorners({x:fixedBox.x,y:fixedBox.y,w:fixedBox.width,h:fixedBox.height})
        .map(([key,p])=>[key,pagePoint(parent,p,item)]);
    } else {
      const node=Array.from(art.querySelectorAll('[data-id]')).find(node=>node.dataset.id===item.id);
      if (!node) return;
      const box=node.getBBox();
      // 파트 도장은 테두리와 겹치지 않게 윤곽을 더 바깥에 그린다.
      const pad=item.kind==='part'?5/zoom:isTextMark(item.kind)?2/zoom:markStyle(item).size/2+2/zoom/markingScale(parent);
      corners=boxCorners({x:box.x-pad,y:box.y-pad,w:box.width+2*pad,h:box.height+2*pad})
        .map(([key,p])=>[key,pagePoint(parent,p,item)]);
    }
    const className='score-editor__outline'+(preview?' score-editor__outline--preview':'');
    rootNode.append(svg('polygon',{class:className,'data-outline':item.id,points:corners.map(([,p])=>p.x+','+p.y).join(' ')}));
    if (handles) {
      for (const [key,point] of resizeHandles(item)) {
        const p=pagePoint(parent,point,item);
        const handle=svg('circle',{class:'score-editor__handle score-editor__handle--'+handleCursor(key,parent?.angle ?? 0),
          cx:p.x,cy:p.y,r:4.8/zoom,'data-handle':key});
        // Shift를 누르면 악보 핸들은 자르기·복원이므로 자르기 커서를 보인다.
        if (item.kind==='score') {
          handle.dataset.crop='';
          handle.style.setProperty('--crop-cursor',cropCursor(key,item.angle));
        }
        rootNode.append(handle);
      }
    }
  }

  function drawnPreview(item) {
    const parent=owner(item);
    const group=svg('g',parent?{transform:'matrix('+itemMatrix(parent,item).join(' ')+')'}:{});
    if (parent) {
      const clip=svg('clipPath',{id:'editor-clip-'+item.id});
      const {x,y,w,h}=itemCrop(parent,item);
      clip.append(svg('rect',{x,y,width:w,height:h}));
      overlay.append(clip);
      group.setAttribute('clip-path','url(#editor-clip-'+item.id+')');
    }
    const {color,size,opacity}=markStyle(item);
    if (item.kind==='mask') group.append(svg('rect',{x:item.x,y:item.y,width:item.w,height:item.h,fill:color,opacity}));
    else if (item.points?.length===1) group.append(svg('circle',{cx:item.points[0][0],cy:item.points[0][1],r:size/2,fill:color,opacity}));
    else if (item.points?.length) group.append(svg('polyline',{points:item.points.map(p=>p.join(',')).join(' '),
      fill:'none',stroke:color,'stroke-width':size,'stroke-linecap':'round','stroke-linejoin':'round',opacity}));
    overlay.append(group);
  }

  function dragOffset(parent,item) {
    const from=localPoint(parent,drag.from,item),to=localPoint(parent,drag.moveTo,item);
    return {x:to.x-from.x,y:to.y-from.y};
  }

  function translateRendered(target,parent,item) {
    const {x,y}=dragOffset(parent,item);
    target.style.translate=x+'px '+y+'px';
    movingNodes.push(target);
  }

  function redrawOverlay() {
    overlay.replaceChildren();
    overlay.style.mixBlendMode=drag?.preview?.kind==='highlight'?'multiply':'';
    for (const node of movingNodes) node.style.removeProperty('translate');
    movingNodes=[];
    if (typing) {
      if (typing.existing) {
        const node=Array.from(art.querySelectorAll('[data-id]')).find(node=>node.dataset.id===typing.item.id);
        if (node) node.style.visibility='hidden';
      }
      return;
    }
    if (headerMode) {
      if(page.format){
        drawBoxes(page,drag?.boxes ?? page.format,formatIds,svg,overlay,zoom*pageLayout.scale);
        if(drag?.boxes){
          for(const node of art.querySelectorAll('[data-format-id]')){
            const index=page.format.findIndex(box=>box.id===node.dataset.formatId);
            if(index<0 || !formatIds.has(node.dataset.formatId))continue;
            const before=page.format[index],after=drag.boxes[index];
            node.style.translate=(after.x-before.x)+'px '+(after.y-before.y)+'px';
            movingNodes.push(node);
          }
        }
      }
      else drawHeaderBox();
      drawGuides(drag,overlay,svg,pageLayout,zoom);
      return;
    }
    if (drag?.rect) {
      const {left,top,right,bottom}=drag.rect;
      for (const id of new Set([...drag.base,...drag.hits])) {
        const item=itemById(id);
        if (item) outline(overlay,item,true);
      }
      overlay.append(svg('rect',{class:'score-editor__marquee',x:left,y:top,width:right-left,height:bottom-top}));
      return;
    }
    if (drag?.moveTo) {
      const {x,y}=dragOffset();
      const group=svg('g',{transform:`translate(${x} ${y})`});
      overlay.append(group);
      for (const id of selectedIds) outline(group,itemById(id),true);
      const items=new Map(page.items.map(item=>[item.id,item]));
      for (const node of art.querySelectorAll(':scope > [data-id]')) {
        const item=items.get(node.dataset.id);
        if (!item || (!selectedIds.has(item.id) && !selectedIds.has(item.parentId))) continue;
        // 악보만 남아 있으면 자르기 경계를 고정한 채 자식 마킹만 원본 좌표에서 이동한다.
        const fixedParent=item.parentId && !selectedIds.has(item.parentId) && items.get(item.parentId);
        const target=fixedParent?node.firstElementChild:node;
        translateRendered(target,fixedParent,item);
      }
      drawGuides(drag,overlay,svg,pageLayout,zoom);
      return;
    }
    if (drag?.preview) {
      const item=drag.preview;
      if (item.kind==='score') outline(overlay,item,true);
      else if (item.kind==='text' && drag.type==='resize') outline(overlay,item,true,false,textLayout(item)?.box);
      else if (isTextMark(item.kind)) outline(overlay,drag.item,true);
      else {
        drawnPreview(item);
        if (item.kind==='mask') outline(overlay,item,true);
      }
      return;
    }
    if (mode==='select' || mode==='crop') for (const id of selectedIds) {
      const item=itemById(id);
      if (item) outline(overlay,item,false,selectedIds.size===1 && mode==='select' && (item.kind==='score' || item.kind==='mask' || item.kind==='text'));
    }
  }

  function headerInside(point,box=pageHeaderBox(page,pageLayout.height)) {
    return point.x>=box.x && point.x<=box.x+box.w && point.y>=box.y && point.y<=box.y+box.h;
  }

  function drawHeaderBox() {
    if (!page) return;
    const box=pageHeaderBox(page,pageLayout.height);
    const {x,y,w}=drag?.header ?? box;
    overlay.append(svg('rect',{class:'score-editor__header-box',x,y,width:w,height:box.h}));
    for (const [key,edge] of [['w',x],['e',x+w]]) {
      overlay.append(svg('rect',{class:'score-editor__header-handle','data-header-handle':key,
        x:edge-3/zoom,y:y+box.h/2-9/zoom,width:6/zoom,height:18/zoom}));
    }
  }

  function headerDragLayout({type,handle,from,start},p) {
    const dx=p.x-from.x,dy=p.y-from.y;
    if (type==='header-move') return clampHeaderLayout({...start,x:start.x+dx,y:start.y+dy},pageLayout.height);
    if (handle==='e') return clampHeaderLayout({...start,w:start.w+dx},pageLayout.height);
    const right=start.x+start.w,x=Math.max(0,Math.min(start.x+dx,right-MIN_HEADER_WIDTH));
    return clampHeaderLayout({x,y:start.y,w:right-x},pageLayout.height);
  }

  function headerKey(event) {
    const key=event.key.toLowerCase();
    const steps={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]};
    if (event.ctrlKey && key==='z') onHeaderHistory?.(event.shiftKey?'redo':'undo');
    else if (event.ctrlKey && key==='y') onHeaderHistory?.('redo');
    else if (key==='escape') drag?cancelDrag():onHeaderExit?.();
    else if (steps[key] && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const [dx,dy]=steps[key].map(value=>value*(event.shiftKey?10:1));
      if(page.format){
        const move=formatDrag(page,formatIds,{x:0,y:0});
        onFormatChange(moveFormat(page.format,move,{x:dx,y:dy},pageLayout));
      }else{
        const {x,y,w}=pageHeaderBox(page,pageLayout.height);
        onHeaderLayout?.(clampHeaderLayout({x:x+dx,y:y+dy,w},pageLayout.height));
      }
    } else return;
    event.preventDefault();
  }

  function repaint() {
    cancelAnimationFrame(repaintFrame);
    repaintFrame=0;
    rendering?.abort();
    if (!page) {
      art.replaceChildren();
      overlay.replaceChildren();
      return;
    }
    const task=new AbortController();
    rendering=task;
    renderPage(art,page,getAsset,{signal:task.signal,scale:zoom,hitArea:true,frame:false,marginMm}).then(()=>{
      if (task.signal.aborted) return;
      redrawOverlay();
    }).catch(error=>{
      if (!task.signal.aborted) {
        const message='악보 미리보기를 표시할 수 없습니다. '+error.message;
        report(message);
        note.hidden=false;
        note.textContent=message;
      }
    });
  }

  // 연속 확대 이벤트는 프레임당 한 번만 다시 그린다.
  function scheduleRepaint() {
    repaintFrame||=requestAnimationFrame(repaint);
  }

  // 모니터 이동이나 배율 변경으로 devicePixelRatio가 바뀌면 새 값으로 다시 그리고 감시를 갱신한다.
  function watchPixelRatio() {
    const query=matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    const changed=()=>{
      query.removeEventListener('change',changed);
      pixelRatioQuery=null;
      if (destroyed) return;
      watchPixelRatio();
      if (page) repaint();
    };
    query.addEventListener('change',changed);
    pixelRatioQuery={query,changed};
  }

  function positionTyping() {
    if (!typing) return;
    const {field,item}=typing;
    const parent=owner(item);
    const [a,b,c,d]=parent?itemMatrix(parent,item):[1,0,0,1];
    const p=pagePoint(parent,item,item);
    const style=markStyle(item);
    field.style.transform='matrix('+[a*zoom,b*zoom,c*zoom,d*zoom,p.x*zoom,p.y*zoom].join(',')+')';
    field.style.fontFamily=JSON.stringify(fontName(item))+', "Malgun Gothic", sans-serif';
    field.style.fontSize=style.size+'px';
    field.style.color=style.color;
    field.style.textAlign=item.align ?? 'left';
    // 고정 너비 텍스트는 입력 상자도 같은 너비로 줄바꿈한다. 크기는 transform의 확대율이 함께 적용한다.
    field.classList.toggle('score-editor__input--fixed',item.width>0);
    field.style.width=item.width>0?item.width+'px':'';
    fitTypingHeight();
  }

  // 고정 높이 텍스트는 입력 상자도 같은 높이와 세로 정렬로 보인다. 글이 넘치면 min-height 덕에 입력 상자가 자란다.
  function fitTypingHeight() {
    if (!typing) return;
    const {field,item}=typing;
    field.style.paddingTop='';
    field.style.minHeight=item.height>0?item.height+'px':'';
    if (!(item.height>0) || (item.valign!=='middle' && item.valign!=='bottom')) return;
    field.style.minHeight='0px';
    const natural=field.offsetHeight,free=Math.max(item.height,natural)-natural;
    const offset=item.valign==='middle'?free/2:free;
    field.style.paddingTop=offset+'px';
    field.style.minHeight=Math.max(item.height,natural)-offset+'px';
  }

  // 화면 맞춤은 최종 상태에 스크롤바가 없다고 보고 계산해야 하므로, 이전 종이가 남긴 스크롤바를 제외할 수 있다.
  function viewportArea(ignoreScrollbars=false) {
    const frame=viewport.getBoundingClientRect();
    const style=getComputedStyle(viewport);
    const left=parseFloat(style.paddingLeft),top=parseFloat(style.paddingTop);
    return {left:frame.left+left,top:frame.top+top,
      width:(ignoreScrollbars?viewport.offsetWidth:viewport.clientWidth)-left-parseFloat(style.paddingRight),
      height:(ignoreScrollbars?viewport.offsetHeight:viewport.clientHeight)-top-parseFloat(style.paddingBottom)};
  }

  function sizePaper() {
    viewport.toggleAttribute('data-fit-width',fitting==='width');
    if (!page || !viewport.clientWidth || !viewport.clientHeight) return;
    if (fitting) {
      const {width,height}=viewportArea(fitting==='page');
      const fitWidth=width/A4.width;
      zoom=Math.max(1/A4.height,fitting==='width'?fitWidth:Math.min(fitWidth,height/A4.height));
    }
    paper.style.width=(A4.width*zoom)+'px';
    paper.style.height=(A4.height*zoom)+'px';
    zoomLabel.value=Math.round(zoom*100)+'%';
    actions.fit.setAttribute('aria-pressed',String(fitting==='page'));
    positionTyping();
    redrawOverlay();
  }

  function resetAnchor() {
    stage.removeAttribute('data-anchored');
    stage.style.removeProperty('padding');
  }

  function placePaper(x,y,{width,height}) {
    const right=width-A4.width*zoom-x;
    const bottom=height-A4.height*zoom-y;
    // 보이는 캔버스를 채우고, 필요한 쪽에만 바깥 여백을 둔다.
    stage.toggleAttribute('data-anchored',true);
    stage.style.padding=[y,right,bottom,x].map(value=>Math.max(0,value)+'px').join(' ');
    viewport.scrollTo(Math.max(0,-x),Math.max(0,-y));
  }

  function setZoom(factor,event,fitMode='page') {
    if (!page) return;
    closeContext();
    if (factor!==null) {
      const next=Math.max(Math.min(0.08,zoom),Math.min(5,zoom*factor));
      if (next===zoom) return;
      zoom=next;
    }
    const anchor=event && getPoint(event,paper);
    fitting=factor===null?fitMode:null;
    resetAnchor();
    sizePaper();
    if (anchor) {
      const area=viewportArea();
      placePaper(event.clientX-area.left-anchor.x*zoom,event.clientY-area.top-anchor.y*zoom,area);
    } else if (fitting) {
      viewport.scrollTo(0,0);
    }
    scheduleRepaint();
  }

  function syncPanCursor() {
    viewport.toggleAttribute('data-pan-ready',Boolean(page && (spaceHeld || mode==='pan')));
    viewport.toggleAttribute('data-panning',Boolean(pan));
  }

  function releaseSpace() {
    spaceHeld=false;
    syncPanCursor();
  }

  function startPan(event) {
    const panButton=event.button===1 ||
      (event.button===0 && (mode==='pan' || (spaceHeld && !isInput(document.activeElement))));
    if (!page || !panButton || drag || pan) return;
    const frame=viewport.getBoundingClientRect();
    if (event.clientX>=frame.left+viewport.clientWidth || event.clientY>=frame.top+viewport.clientHeight) return;
    const area=viewportArea();
    const sheet=paper.getBoundingClientRect();
    const x=sheet.left-area.left,y=sheet.top-area.top;
    pan={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,area,x,y,
      minX:Math.min(x,0,area.width-sheet.width),maxX:Math.max(x,0,area.width-sheet.width),
      minY:Math.min(y,0,area.height-sheet.height),maxY:Math.max(y,0,area.height-sheet.height),
      lastX:x,lastY:y};
    event.preventDefault();
    event.stopPropagation();
    if (!typing && !isInput(document.activeElement)) viewport.focus({preventScroll:true});
    viewport.setPointerCapture(event.pointerId);
    syncPanCursor();
  }

  function updatePan(event) {
    if (!pan || pan.pointerId!==event.pointerId) return;
    const x=Math.max(pan.minX,Math.min(pan.maxX,pan.x+event.clientX-pan.clientX));
    const y=Math.max(pan.minY,Math.min(pan.maxY,pan.y+event.clientY-pan.clientY));
    if (x===pan.lastX && y===pan.lastY) return;
    pan.lastX=x;
    pan.lastY=y;
    fitting=null;
    actions.fit.setAttribute('aria-pressed','false');
    placePaper(x,y,pan.area);
  }

  function endPan(event) {
    if (!pan || (event && pan.pointerId!==event.pointerId)) return;
    const {pointerId}=pan;
    pan=null;
    if (viewport.hasPointerCapture(pointerId)) viewport.releasePointerCapture(pointerId);
    syncPanCursor();
  }

  function cancelPan() {
    endPan();
    releaseSpace();
  }

  // 초점을 잃으면 keyup을 받지 못하므로 방향키 이동 묶음도 끝낸다.
  function windowBlur() {
    cancelPan();
    nudge=null;
    paper.removeAttribute('data-shift');
  }

  function trackShift(event) {
    if (event.key==='Shift') paper.toggleAttribute('data-shift',event.type==='keydown');
  }

  function applyItems(items,{record=true,message,onReplay}={}) {
    if (!page || items===page.items) return;
    if (drag?.type==='move') cancelDrag();
    if (record) history.record(page.items,onReplay);
    page=pageAfterEditingItems(page,items);
    pruneSelection();
    paper.dataset.mode=mode;
    syncControls();
    redrawOverlay();
    repaint();
    onChange(structuredClone(page));
    if (message) report(message);
  }

  function updateItem(item,message) {
    const before=itemById(item.id);
    if (JSON.stringify(before)===JSON.stringify(item)) return;
    // 악보의 크기·자르기·회전을 바꾸기 직전에 기존 연결 가림·형광펜을 같은 실행 취소 단계에서 변환한다.
    const convert=other=>before?.kind==='score' && other.parentId===item.id?toScoreSpace(before,other):other;
    if (before) applyItems(page.items.map(other=>other.id===item.id?item:convert(other)),{message});
    else applyItems([...page.items,item],{message});
  }

  function select(item) {
    selectedIds=new Set(item?[item.id]:[]);
    activateOptions?.();
    syncControls();
    redrawOverlay();
  }

  function openSymbols(item) {
    symbolMenu.hidden=false;
    symbolButton.setAttribute('aria-expanded','true');
    item.focus({preventScroll:true});
  }

  function closeSymbols(restoreFocus=false) {
    if (symbolMenu.hidden) return;
    symbolButton.setAttribute('aria-expanded','false');
    if (restoreFocus) symbolButton.focus({preventScroll:true});
    symbolMenu.hidden=true;
  }

  function dismissSymbols(event) {
    if (symbolMenu.hidden || symbolGroup.contains(event.target)) return;
    closeSymbols();
    if (event.button!==0 || !paper.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    viewport.focus({preventScroll:true});
  }

  function positionTooltip(event) {
    const button=event.target.closest('[data-tooltip]');
    if (!button) return;
    if (event.type==='pointerover') event.currentTarget.dataset.tooltipInput='pointer';
    else if (button.matches(':focus-visible')) event.currentTarget.dataset.tooltipInput='focus';
    button.removeAttribute('data-tooltip-dismissed');
    const {left,right}=event.currentTarget===toolbar?root.getBoundingClientRect():document.documentElement.getBoundingClientRect();
    const box=button.getBoundingClientRect();
    const alignEnd=box.right-left>right-box.left;
    button.toggleAttribute('data-tooltip-end',alignEnd);
    button.style.setProperty('--tooltip-room',`${Math.max(0,(alignEnd?box.right-left:right-box.left)-4)}px`);
  }

  function dismissTooltip(event) {
    if (event.key!=='Escape' || event.isComposing || event.keyCode===229 || !symbolMenu.hidden) return;
    const region=viewHost && viewControls.contains(event.target)?viewControls:toolbar;
    const focused=region.querySelector('[data-tooltip]:focus-visible');
    const hovered=region.querySelector('[data-tooltip]:hover');
    const hint=region.dataset.tooltipInput==='focus'?focused ?? hovered:hovered ?? focused;
    if (!hint || hint.hasAttribute('data-tooltip-dismissed')) return;
    hint.setAttribute('data-tooltip-dismissed','');
    focused?.setAttribute('data-tooltip-dismissed','');
    if (region.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function changeMode(next,focus=viewport) {
    closeSymbols();
    closeContext();
    finishText();
    cancelDrag();
    endPan();
    mode=next;
    activateOptions?.();
    if (symbolTools.includes(next) && next!==symbolTool) {
      symbolTool=next;
      symbolButton.innerHTML=symbolIcon(next);
      symbolButton.dataset.tooltip=`기호 · ${labels[next]} (${toolShortcuts.symbol})`;
      symbolButton.setAttribute('aria-description',`현재 기호 ${labels[next]}`);
    }
    paper.dataset.mode=mode;
    syncControls();
    redrawOverlay();
    focus.focus({preventScroll:true});
  }

  function deleteItems(ids) {
    if (!ids.size) return;
    applyItems(page.items.filter(other=>!ids.has(other.id) && !ids.has(other.parentId)),{message:'선택한 객체를 삭제했습니다.'});
  }

  function copy() {
    if (!selectedIds.size) return;
    const items=page.items.filter(item=>selectedIds.has(item.id) || selectedIds.has(item.parentId));
    const ownerIds=new Set(items.map(item=>item.parentId).filter(id=>id && !selectedIds.has(id)));
    const parents=page.items.filter(item=>ownerIds.has(item.id));
    const token='scorefolio:editor:'+nextId();
    clipboard=structuredClone({items,parents,selection:selectedIds,token});
    syncControls();
    report('선택한 객체를 복사했습니다.');
    return token;
  }

  function paste() {
    if (!clipboard) return;
    const allowed=canPasteScore ?? (entryId=>page.items.some(item=>item.kind==='score' && item.entryId===entryId));
    if (clipboard.items.some(item=>item.kind==='score' && !allowed(item.entryId))) {
      report('이 악보집에 없는 곡의 악보를 붙여넣을 수 없습니다.');
      return;
    }
    if (clipboard.items.some(item=>item.parentId && !clipboard.selection.has(item.parentId) && !itemById(item.parentId) &&
        !canChangeParent(item,clipboard.parents.find(parent=>parent.id===item.parentId)))) {
      report('가림이나 텍스트의 모양을 유지하려면 연결된 악보와 함께 복사하세요.');
      return;
    }
    // 붙여넣기 횟수는 페이지마다 처음부터 센다.
    clipboard.pastes=clipboard.pastePage===page.id?(clipboard.pastes ?? 0)+1:1;
    clipboard.pastePage=page.id;
    const copies=pasteItems(clipboard,page.items,undefined,0);
    selectedIds=new Set(copies.filter((_,i)=>clipboard.selection.has(clipboard.items[i].id)).map(item=>item.id));
    // 누적 오프셋도 이동과 같은 여백 제한을 받도록 사본을 제자리에 만든 뒤 옮긴다.
    const placed=[...page.items,...copies];
    const shift=9*clipboard.pastes;
    const moved=prepareSelectionMove(placed,selectedIds,{x:0,y:0},measureMarkText,pageLayout.height)?.apply({x:shift,y:shift}) ?? placed;
    mode='select';
    applyItems(moved,{message:'복사한 객체를 붙여넣었습니다.'});
  }

  function selectAll() {
    if (!page.items.length) return;
    if (mode!=='select') changeMode('select');
    selectedIds=new Set(page.items.map(item=>item.id));
    activateOptions?.();
    syncControls();
    redrawOverlay();
  }

  // 방향키를 누르고 있는 동안의 이동은 첫 입력의 기록 한 단계에 묶는다.
  function nudgeSelection(event) {
    const step=event.shiftKey?10:1;
    const dx=event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0;
    const dy=event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0;
    const items=prepareSelectionMove(page.items,selectedIds,{x:0,y:0},measureMarkText,pageLayout.height)?.apply({x:dx,y:dy});
    if (!items || items===page.items) return;
    applyItems(items,{record:!nudge});
    nudge=true;
  }

  function endNudge(event) {
    if (event.key.startsWith('Arrow')) nudge=null;
  }

  function goHistory(direction) {
    if (headerMode) {
      onHeaderHistory?.(direction);
      return;
    }
    finishText();
    cancelDrag();
    nudge=null;
    applyItems(history[direction](page.items),{record:false,message:direction==='undo'?'작업을 취소했습니다.':'작업을 다시 실행했습니다.'});
    // 다시 실행이 실패해 목록이 그대로여도 기록 상태에 맞춰 버튼을 갱신한다.
    syncControls();
  }

  function newMark(kind,p,base=defaults[kind]) {
    const parent=linked?scoreAt(page.items,p,kind==='part'?PART_LINK_DISTANCE:0,pageLayout.height):undefined;
    const item={id:nextId(),kind,parentId:parent?.id ?? null,color:base.color,opacity:base.opacity};
    // 연결 대상은 클릭점으로 찾고, 텍스트와 도장은 클릭점이 글줄·도장의 가운데가 되도록 원점을 옮긴다.
    // 연결한 객체는 기준점을 클릭점에 두고 악보 좌표계(회전 포함) 안에서 원점을 옮겨야 회전한 악보에서도 가운데가 맞는다.
    if (parent) item.anchor=localPoint(parent,p);
    if (parent && (kind==='mask' || kind==='highlight')) item.scoreSpace=true;
    if (kind!=='mask') item.size=base.size/markingScale(parent);
    const origin=()=>{
      const width=kind==='part'?measureMarkText({kind,size:item.size},base.text)?.width ?? item.size*0.6*base.text.length:0;
      return placementOrigin(kind,parent?{x:0,y:0}:p,item.size,width);
    };
    if (kind==='text') Object.assign(item,origin(),{font:base.font,text:''},base.align?{align:base.align}:{});
    if (kind==='part') {
      const {text,notation,stampStyle}=base;
      Object.assign(item,origin(),{text,notation,stampStyle});
    }
    return item;
  }

  function startText(point,existing) {
    finishText();
    const item=existing ?? newMark('text',point);
    const field=document.createElement('div');
    field.className='score-editor__input';
    field.contentEditable='true';
    field.setAttribute('role','textbox');
    field.setAttribute('aria-multiline','true');
    field.setAttribute('aria-label','악보 텍스트');
    field.setAttribute('aria-description','Ctrl+Enter로 적용하고 Esc로 취소합니다. Ctrl+B로 굵게, Ctrl+I로 기울임을 적용합니다.');
    field.spellcheck=false;
    fillField(field,item);
    const watch=()=>{if (typing?.field===field) syncFormatButtons();};
    document.addEventListener('selectionchange',watch);
    typing={field,item,existing:Boolean(existing),lastDraft:draftKey(readField(field)),stopWatching:()=>document.removeEventListener('selectionchange',watch)};
    content.append(field);
    positionTyping();
    redrawOverlay();
    field.focus({preventScroll:true});
    // 기존 텍스트는 전체를 고르고, 새 텍스트는 커서를 끝에 둔다.
    const range=document.createRange();
    range.selectNodeContents(field);
    if (!existing) range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    enableArrowInput(field,editableAccess(field));
    acceptPlainText(field);
    syncFormatButtons();
    field.addEventListener('input',draftText);
    field.addEventListener('input',fitTypingHeight);
    field.addEventListener('compositionend',draftText);
    // 입력 중 속성 컨트롤로 초점을 옮기면 텍스트 도구를 유지한다. 빈 입력이 닫히며 선택 도구로 돌아가면 그 컨트롤이 숨어 클릭이 사라진다.
    field.addEventListener('blur',event=>{
      const keepTool=[quick?.bar,optionsBar].some(region=>region?.contains(event.relatedTarget));
      finishOutsideAppMenu(event,()=>{if (typing?.field===field) finishText(false,{keepTool});});
    });
    field.addEventListener('keydown',event=>{
      if (event.isComposing || event.keyCode===229) return;
      if (event.key==='Escape' || (event.key==='Enter' && event.ctrlKey)) {
        event.preventDefault();
        event.stopPropagation();
        finishText(event.key==='Escape');
        viewport.focus({preventScroll:true});
      } else if (event.key==='Enter') {
        // 줄바꿈을 <br>로 통일해 블록이 생기지 않게 한다.
        event.preventDefault();
        document.execCommand('insertLineBreak');
      } else if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && ['KeyB','KeyI','KeyU'].includes(event.code)) {
        // 밑줄(Ctrl+U)은 지원하지 않으므로 Chromium 기본 동작도 막는다.
        event.preventDefault();
        event.stopPropagation();
        if (event.code!=='KeyU') toggleTextFormat(event.code==='KeyB'?'bold':'italic');
      }
    });
  }

  const draftKey=({text,formats})=>JSON.stringify([text,formats]);

  function textItems({item,existing},{text,formats}) {
    const items=page.items;
    if (!text.trim()) return existing?items.filter(other=>other.id!==item.id):items;
    if (text===item.text && JSON.stringify(formats)===JSON.stringify(normalizeFormats(item.text,item.formats))) return items;
    const updated={...item,text,formats};
    if (!formats) delete updated.formats;
    return existing?items.map(other=>other.id===item.id?updated:other):[...items,updated];
  }

  function draftText() {
    if (!typing) return;
    const content=readField(typing.field);
    if (typing.lastDraft===draftKey(content)) return;
    typing.lastDraft=draftKey(content);
    typing.drafted=true;
    onDraftPage(structuredClone({...page,items:textItems(typing,content)}));
  }

  function finishText(cancel=false,{keepTool=false}={}) {
    if (!typing) return;
    const editing=typing;
    const {field,item,drafted}=editing;
    typing=null;
    editing.stopWatching();
    const content=readField(field);
    const items=cancel?page.items:textItems(editing,content);
    field.remove();
    if (editing.returnToSelect && !keepTool) mode='select';
    for (const node of art.querySelectorAll('[data-id]')) node.style.removeProperty('visibility');
    if (items!==page.items) {
      selectedIds=new Set([item.id]);
      mode='select';
      applyItems(items,{message:content.text.trim()?'텍스트를 적용했습니다.':'텍스트를 삭제했습니다.'});
    } else if (drafted) {
      onDraftPage(structuredClone(page));
    }
    paper.dataset.mode=mode;
    syncControls();
    redrawOverlay();
  }

  function insideSelected(p) {
    const point=new DOMPoint(p.x,p.y);
    return [...selectedIds].map(itemById).find(item=>item && item.kind!=='score' &&
      overlay.querySelector(`[data-outline="${item.id}"]`)?.isPointInFill(point));
  }

  function startDrag(event) {
    if (drag) {
      event.preventDefault();
      return;
    }
    // 여백 영역은 선택 도구의 범위 선택만 시작할 수 있다.
    if(event.target===paper && content.style.transform && mode!=='select')return;
    if (!page || event.button!==0 || mode==='pan' || pan || event.target.closest('.score-editor__input')) return;
    if(headerMode && page.format){
      const p=getPoint(event),id=event.target.dataset?.format ?? formatHit(page,p)?.id;
      viewport.focus({preventScroll:true});event.preventDefault();
      if(!id)return;
      const corner=event.target.dataset.corner;
      if(event.ctrlKey || event.shiftKey && !formatIds.has(id)){
        if(formatIds.has(id))formatIds.delete(id);else formatIds.add(id);
      }else if(!formatIds.has(id)){formatIds.clear();formatIds.add(id);}
      onFormatSelect();
      if(formatIds.has(id)){
        drag=formatDrag(page,formatIds,p,event.pointerId,corner);
        paper.setPointerCapture(event.pointerId);
      }
      return;
    }
    if (headerMode) {
      const p=getPoint(event),box=pageHeaderBox(page,pageLayout.height);
      const handle=event.target.dataset?.headerHandle;
      viewport.focus({preventScroll:true});
      if (handle || headerInside(p,box)) {
        drag={type:handle?'header-resize':'header-move',handle,from:p,start:{x:box.x,y:box.y,w:box.w},pointerId:event.pointerId};
        paper.setPointerCapture(event.pointerId);
      }
      event.preventDefault();
      return;
    }
    if (typing) {
      finishText();
      // 입력을 확정한 뒤 클릭한 다른 객체가 있으면 그 객체를 선택한다.
      const other=hit(event.target,event);
      if (other) {
        mode='select';
        paper.dataset.mode=mode;
        select(other);
        // 입력란이 사라져 포커스가 body로 떨어지므로 키보드 편집이 이어지도록 캔버스에 돌려준다.
        viewport.focus({preventScroll:true});
      }
      event.preventDefault();
      return;
    }
    const p=getPoint(event);
    const item=hit(event.target,event);
    const handle=event.target.dataset.handle;
    let inside;
    viewport.focus({preventScroll:true});
    if (mode==='erase') {
      if (item && item.kind!=='score') deleteItems(new Set([item.id]));
      return;
    }
    if (mode==='select') {
      if (event.shiftKey && !event.ctrlKey && !handle && item && item.kind!=='score' && selectedIds.has(item.id)) {
        // 이미 선택한 객체는 Shift를 누른 채 끌면 한 방향으로 옮기고, 끌지 않고 떼면 선택을 토글한다.
        drag={type:'move',item,from:p,clientX:event.clientX,clientY:event.clientY,toggle:item};
      } else if (event.ctrlKey || (event.shiftKey && !handle)) {
        // 클릭은 기존처럼 선택을 토글하고, 끌면 범위 안 객체를 기존 선택에 더한다.
        drag={type:'marquee',from:p,toggle:handle?selected():item,base:new Set(selectedIds)};
      } else if (handle && selected()) {
        const obj=selected();
        const exact=pagePoint(owner(obj),resizeHandles(obj).find(([key])=>key===handle)[1],obj);
        const type=obj.kind==='score' && event.shiftKey?'crop-handle':'resize';
        drag={type,item:obj,handle,from:p,offset:{x:exact.x-p.x,y:exact.y-p.y},layout:obj.kind==='text'?textLayout(obj):undefined};
      } else if ((!item || (item.kind==='score' && !selectedIds.has(item.id))) && (inside=insideSelected(p))) {
        // 선택한 마킹의 윤곽 안이지만 글자·도형이 아닌 곳은 대상이 작업대나 뒤의 악보라, 그대로 두면 범위 선택이 된다. 선택을 옮긴다.
        // 끌지 않고 떼면 범위 선택의 클릭처럼 포인터 아래 악보를 고르거나 선택을 푼다.
        drag={type:'move',item:inside,from:p,clientX:event.clientX,clientY:event.clientY,click:item??null};
      } else if (!item || (item.kind==='score' && !selectedIds.has(item.id))) {
        // 선택되지 않은 악보는 클릭해 선택한 뒤 끌어야 옮겨지고, 바로 끌면 범위 선택이 된다.
        drag={type:'marquee',from:p,click:item,base:new Set()};
      } else {
        if (!selectedIds.has(item.id)) select(item);
        drag={type:'move',item,from:p,clientX:event.clientX,clientY:event.clientY};
      }
    } else if (mode==='crop') {
      const obj=selected();
      if (obj) drag={type:'crop',item:obj,from:p};
    } else if ((['text','part','mask'].includes(mode) && mode===item?.kind) || mode===stampKind(item)) {
      // 같은 종류의 도구로 누른 객체는 선택 도구로 고른 것처럼 선택한다. 텍스트는 끌지 않으면 바로 편집한다.
      if (mode!=='text') {
        mode='select';
        paper.dataset.mode=mode;
      }
      select(item);
      drag={type:'move',item,from:p,clientX:event.clientX,clientY:event.clientY};
    } else if (mode==='text') {
      startText(p);
    } else if (mode==='part') {
      drag={type:'place',item:newMark('part',p),from:p};
    } else {
      const obj=newMark(mode==='mask' || isStroke(mode)?mode:'line',p,defaults[mode]);
      drag={type:'draw',item:obj,from:p,trail:[p]};
    }
    if (drag) {
      drag.pointerId=event.pointerId;
      paper.setPointerCapture(event.pointerId);
      if (drag.type==='crop' || drag.type==='crop-handle') paper.dataset.cropping='';
      if (drag.type==='crop-handle') paper.style.setProperty('--crop-cursor',cropCursor(drag.handle,drag.item.angle));
      if (drag.type==='draw') updateDrag(event);
    }
    event.preventDefault();
  }

  function updateDrag(event) {
    if (!drag || drag.pointerId!==event.pointerId) return;
    if (drag.type==='move') {
      const {clientX,clientY}=event;
      if (drag.clientX===clientX && drag.clientY===clientY && (!drag.moveTo || drag.movePlan)) return;
      Object.assign(drag,{clientX,clientY});
    }
    updateDragPreview(getPoint(event),event.shiftKey,event.altKey);
  }

  function updateDragPreview(p,straight,alt) {
    const axisPoint=straight?constrainAxis(drag.from,p):p;
    const scale=zoom*pageLayout.scale;
    const options={scale,alt,settings:magnetSettings(),locked:straight?(axisPoint.y===drag.from.y?'y':'x'):undefined};
    if(drag.type==='format'){
      drag.to=p;
      if(Math.hypot(p.x-drag.from.x,p.y-drag.from.y)*scale>=3){
        drag.boxes=moveFormat(page.format,drag,drag.corner?p:axisPoint,pageLayout,options);
      }else drag.boxes=drag.snap=undefined;
      redrawOverlay();
      return;
    }
    if (drag.type==='header-move' || drag.type==='header-resize') {
      drag.to=p;
      if(drag.type==='header-move'){
        const {x,y,w,h}=pageHeaderBox(page,pageLayout.height);
        drag.box={left:x,top:y,right:x+w,bottom:y+h};
        drag.others=[];
        const moved=Math.hypot(p.x-drag.from.x,p.y-drag.from.y)*scale>=3;
        if(!moved)drag.snap=null;
        drag.header=headerDragLayout(drag,moved?magnetPoint(drag,axisPoint,pageLayout,options):drag.from);
      }else drag.header=headerDragLayout(drag,p);
      redrawOverlay();
      return;
    }
    const {type,from,item}=drag;
    drag.to=p;
    const parent=owner(item);
    const distance=Math.hypot(p.x-from.x,p.y-from.y)*zoom;
    let preview;
    if (type==='move') {
      if (distance>=3) {
        drag.movePlan ??= prepareSelectionMove(page.items,selectedIds,from,measureMarkText,pageLayout.height);
        if(!drag.box)Object.assign(drag,moveBoxes(page.items,selectedIds,measureMarkText));
        drag.moveTo=drag.movePlan?magnetPoint(drag,drag.movePlan.constrain(axisPoint),pageLayout,options):from;
      } else drag.moveTo=drag.snap=undefined;
    } else if (type==='marquee') {
      if (distance>=3) {
        drag.rect={left:Math.min(from.x,p.x),top:Math.min(from.y,p.y),right:Math.max(from.x,p.x),bottom:Math.max(from.y,p.y)};
        drag.hits=marqueeSelection(page.items,drag.rect,measureMarkText);
      } else drag.rect=drag.hits=undefined;
    } else if (type==='place') {
      // 클릭 중 손이 조금 움직여도 도장을 찍고, 크게 끌면 취소한다.
      if (distance<=6) preview={...item};
    } else if (type==='draw') {
      if (item.kind==='mask') {
        // 클릭만 하면 기본 크기 상자를 클릭점 가운데에 놓는다.
        const [start,target]=distance<3?[{x:from.x-14,y:from.y-6},{x:from.x+14,y:from.y+6}]:[from,p];
        preview={...item,...bounds(localPoint(parent,start,item),localPoint(parent,target,item))};
      } else {
        let path;
        if (item.kind==='line') {
          // 한 번 끌기 시작하면 클릭(기본 크기) 판정으로 돌아가지 않아 시작점이 흔들리지 않는다.
          if (distance>=3) drag.moved=true;
          const target=straight && mode!=='cross'?snapAngle(from,p):p;
          const clicked=!drag.moved || (target.x===from.x && target.y===from.y);
          // X 표시는 범위 기호라 클릭 판정을 좌표로 한다.
          path=stampPoints(mode,from,target,mode==='cross'?undefined:clicked).map(([x,y])=>({x,y}));
        }
        else {
          const last=drag.trail.at(-1);
          if (Math.hypot(p.x-last.x,p.y-last.y)*zoom>=1) drag.trail.push(p);
          path=straight?(distance<2?[from]:[from,snapAngle(from,p)]):drag.trail;
        }
        preview={...item,points:path.map(point=>{
          const local=localPoint(parent,point,item);
          return [local.x,local.y];
        })};
      }
    } else if (distance>=3) {
      if (type==='crop') preview=cropScore(item,from,p);
      if (type==='resize' || type==='crop-handle') {
        const to={x:p.x+drag.offset.x,y:p.y+drag.offset.y};
        const apply=target=>type==='crop-handle'?cropScoreHandle(item,drag.handle,target)
          :item.kind==='text'?resizeTextBox(item,parent,drag.handle,target,drag.layout,candidate=>textLayout(candidate)?.lines.length ?? 1)
          :item.kind==='score'?resizeScore(item,drag.handle,target,proportional)
          :resizeMask(item,parent,drag.handle,target);
        // 크기 조절과 복원은 악보집 여백 안(내용 영역)에서 멈춘다.
        // 이동 경계와 같이, 자른 영역 밖에도 보이는 연결 마킹(파트 도장)만 함께 검사한다.
        const children=item.kind==='score'?page.items.filter(other=>other.parentId===item.id && other.kind==='part'):[];
        preview=limitResize(item,parent,apply,{x:from.x+drag.offset.x,y:from.y+drag.offset.y},to,measureMarkText,children,pageLayout.height);
      }
    }
    drag.preview=preview===item?undefined:preview;
    redrawOverlay();
  }

  function updateStrokeModifier(event) {
    // 끄는 도중 Shift를 누르거나 떼도 직선·축 고정을 바로 바꾼다.
    if (['Shift','Alt'].includes(event.key) && drag?.to && ((drag.type==='draw' && (isStroke(drag.item.kind) || drag.item.kind==='line')) || drag.type==='move' || drag.type==='header-move' || drag.type==='format')) {
      updateDragPreview(drag.to,event.shiftKey,event.altKey);
    }
  }

  function cancelDrag(event) {
    if (!drag || (event && event.pointerId!==drag.pointerId)) return;
    const {pointerId,type}=drag;
    drag=null;
    delete paper.dataset.cropping;
    paper.style.removeProperty('--crop-cursor');
    if (paper.hasPointerCapture(pointerId)) paper.releasePointerCapture(pointerId);
    if (type==='move') syncControls();
    redrawOverlay();
  }

  function finishDrag(event) {
    if (!drag || (event && drag.pointerId!==event.pointerId)) return;
    if (event) updateDrag(event);
    const marquee=drag;
    const {type,preview,from,item,moveTo,movePlan}=drag;
    cancelDrag();
    if(type==='format'){
      if(marquee.boxes)onFormatChange(marquee.boxes);
      return;
    }
    if (type==='header-move' || type==='header-resize') {
      const {header,start}=marquee;
      if (header && (header.x!==start.x || header.y!==start.y || header.w!==start.w)) onHeaderLayout?.(header);
      return;
    }
    if (type==='marquee') {
      if (marquee.hits) selectedIds=new Set([...marquee.base,...marquee.hits]);
      else if (!event || (Object.hasOwn(marquee,'toggle') && !marquee.toggle)) return;
      else if (marquee.toggle) {
        if (selectedIds.has(marquee.toggle.id)) selectedIds.delete(marquee.toggle.id);
        else selectedIds.add(marquee.toggle.id);
      } else {
        select(marquee.click);
        return;
      }
      activateOptions?.();
      syncControls();
      redrawOverlay();
      return;
    }
    if (type==='move') {
      if (!moveTo) {
        if (event && marquee.toggle) {
          selectedIds.delete(marquee.toggle.id);
          syncControls();
          redrawOverlay();
        } else if (event && Object.hasOwn(marquee,'click')) select(marquee.click);
        else if (event && mode==='text') startText(from,item);
        else if (event && selectedIds.size>1) select(item);
        return;
      }
      if (movePlan) applyItems(movePlan.apply(moveTo));
      return;
    }
    if (!preview || (type==='place' && !event) || (preview.kind==='mask' && !(preview.w>0 && preview.h>0))) return;
    // 찍은 도장을 도구 전환 뒤에도 편집 대상으로 남기지 않는다.
    selectedIds=new Set(type==='place'?[]:[preview.id]);
    if (type!=='draw' && type!=='place') mode='select';
    let message;
    if (type==='crop' || type==='crop-handle') {
      const before=sourceCrop(item),after=sourceCrop(preview);
      message=after.w>before.w+1e-7 || after.h>before.h+1e-7
        ?'잘라낸 악보 영역을 복원했습니다.':'악보를 잘랐습니다.';
    }
    updateItem(preview,message);
    paper.dataset.mode=mode;
    syncControls();
    redrawOverlay();
  }

  function editStyle(property,value) {
    if (property==='color' || property==='font' || property==='align' || property==='valign' || Number.isFinite(value)) {
      const marks=modelMarks();
      if (marks.length>1) {
        // 고른 마킹 모두에 있는 속성만 적용해 한 번의 실행 취소 단계로 묶는다. 크기는 글자 크기나 선 굵기 중 공통인 쪽이다.
        const shared=sharedProperties(marks);
        if (property==='size'?shared.has('fontSize') || shared.has('strokeWidth'):shared.has(property)) {
          const ids=new Set(marks.map(mark=>mark.id));
          const change=other=>{
            const next=property==='size'?value/markingScale(owner(other)):value;
            return other[property]!==next?{...other,[property]:next}:other;
          };
          const items=page.items.map(other=>ids.has(other.id)?change(other):other);
          if (items.some((other,i)=>other!==page.items[i])) applyItems(items);
        }
        syncControls();
        return;
      }
      const item=modelMark();
      if (item) {
        if (property==='size') value/=markingScale(owner(item));
        updateItem({...item,[property]:value});
      } else if (defaults[mode] && property!=='valign') defaults[mode][property]=value;
    }
    syncControls();
  }

  // 상자 색은 선택한 텍스트에만 적용하고 새 텍스트의 기본값으로 잇지 않는다. 빈 값은 투명(속성 제거)이다.
  function editBox(property,value) {
    const ids=new Set(modelMarks().filter(mark=>mark.kind==='text').map(mark=>mark.id));
    const change=other=>{
      if ((other[property] ?? '')===value) return other;
      const next={...other,[property]:value};
      if (!value) delete next[property];
      return next;
    };
    const items=page.items.map(other=>ids.has(other.id)?change(other):other);
    if (items.some((other,i)=>other!==page.items[i])) applyItems(items);
    syncControls();
  }

  function editPart(changes) {
    const marks=modelMarks();
    if (marks.length>1) {
      // 고른 도장을 모두 같은 값으로 바꾸고 한 번의 실행 취소 단계로 묶는다.
      if (sharedProperties(marks).has('partText')) {
        const ids=new Set(marks.map(mark=>mark.id));
        const changed=other=>ids.has(other.id) && Object.entries(changes).some(([key,value])=>other[key]!==value);
        if (page.items.some(changed)) applyItems(page.items.map(other=>changed(other)?{...other,...changes}:other));
      }
      syncControls();
      return;
    }
    const item=modelMark();
    if (item?.kind==='part') updateItem({...item,...changes});
    else if (mode==='part') Object.assign(defaults.part,changes);
    syncControls();
  }

  function draftPartText() {
    const item=modelMark();
    if (partTextComposing || item?.kind!=='part') return;
    const value=options.partText.value.trim();
    const text=validPartText(value)?value:item.text;
    if (text===(partTextDraft ?? item.text)) return;
    partTextDraft=text===item.text?null:text;
    const items=page.items.map(other=>other.id===item.id?{...item,text}:other);
    onDraftPage(structuredClone({...page,items}));
  }

  function commitPartText() {
    if (partOptions.hidden || partTextComposing) return;
    const text=options.partText.value.trim();
    if (validPartText(text)) {
      partTextDraft=null;
      editPart({text});
    } else {
      draftPartText();
      report('도장 글자는 한 줄에 1~12자로 입력하세요.');
      syncControls();
    }
  }

  function editLink() {
    const next=options.linked.checked;
    const item=modelMark();
    if (!item) {
      linked=next;
      return;
    }
    const parent=owner(item);
    let target;
    if (next) {
      const point=item.points?.length?{x:item.points[0][0],y:item.points[0][1]}
        :{x:item.x+(item.kind==='mask'?item.w/2:0),y:item.y+(item.kind==='mask'?item.h/2:0)};
      target=scoreAt(page.items,point,item.kind==='part'?PART_LINK_DISTANCE:0,pageLayout.height);
      if (!target) {
        report('연결할 악보 위에 마킹을 놓으세요.');
        syncControls();
        return;
      }
    }
    if (!canChangeParent(item,parent ?? target)) {
      report('이 악보의 회전 또는 가로세로 비율에서 연결을 바꾸면 마킹 모양이 달라집니다.');
      syncControls();
      return;
    }
    linked=next;
    updateItem(switchParent(item,parent,target),next?'악보에 연결했습니다.':'페이지에 독립적으로 배치했습니다.');
    syncControls();
  }

  function rotate(value) {
    const item=selected();
    if (item?.kind==='score' && Number.isFinite(value)) updateItem({...item,angle:normalizeAngle(value)},'악보를 회전했습니다.');
  }

  for (const [key,button] of Object.entries(tools)) {
    const keyboardFocus=symbolTools.includes(key)?symbolButton:button;
    button.addEventListener('click',event=>{
      // 마킹을 고른 채 '선택'을 누르면 다른 도구로 보이던 상태를 끝내도록 선택을 푼다.
      const release=key==='select' && mode==='select' && shownTool()!=='select';
      changeMode(key,event.detail===0?keyboardFocus:viewport);
      if (release) select(null);
    });
  }
  toolbar.addEventListener('pointerover',positionTooltip);
  toolbar.addEventListener('focusin',positionTooltip);
  if (viewHost) {
    viewControls.addEventListener('pointerover',positionTooltip);
    viewControls.addEventListener('focusin',positionTooltip);
  }
  symbolButton.addEventListener('click',()=>{
    if (symbolMenu.hidden) openSymbols(tools[symbolTool]);
    else closeSymbols(true);
  });
  symbolGroup.addEventListener('focusout',event=>{
    if (!symbolGroup.contains(event.relatedTarget)) closeSymbols();
  });
  symbolGroup.addEventListener('keydown',event=>{
    if (event.isComposing || event.keyCode===229 || event.ctrlKey || event.altKey || event.metaKey) return;
    const last=symbolItems.length-1;
    const index=symbolItems.indexOf(event.target);
    if (symbolMenu.hidden) {
      if (event.key==='ArrowDown') openSymbols(tools[symbolTool]);
      else if (event.key==='ArrowUp') openSymbols(symbolItems[last]);
      else return;
    } else {
      switch (event.key) {
        case 'ArrowDown': symbolItems[(index+1)%symbolItems.length].focus(); break;
        case 'ArrowUp': symbolItems[index<=0?last:index-1].focus(); break;
        case 'Home': symbolItems[0].focus(); break;
        case 'End': symbolItems[last].focus(); break;
        case 'Tab': closeSymbols(true); return;
        default: return;
      }
    }
    event.preventDefault();
  });
  document.addEventListener('pointerdown',dismissSymbols,true);
  document.addEventListener('keydown',dismissTooltip,true);
  actions.minus.addEventListener('click',()=>setZoom(1/1.2));
  actions.plus.addEventListener('click',()=>setZoom(1.2));
  actions.fit.addEventListener('click',()=>setZoom(null));
  viewport.addEventListener('wheel',event=>{
    if (!event.ctrlKey || !page || !event.deltaY) return;
    event.preventDefault();
    if (!drag && !pan) setZoom(Math.exp(-event.deltaY*0.0015),event);
  },{passive:false});
  actions.copy.addEventListener('click',()=>{
    const token=copy();
    if (token && navigator.clipboard) navigator.clipboard.writeText(token).catch(()=>{
      report('편집기에 복사했습니다. 붙여넣기 버튼을 사용하세요.');
    });
  });
  actions.paste.addEventListener('click',paste);
  actions.delete.addEventListener('click',()=>deleteItems(selectedIds));
  actions.undo.addEventListener('click',()=>goHistory('undo'));
  actions.redo.addEventListener('click',()=>goHistory('redo'));
  actions.crop.addEventListener('click',()=>changeMode(mode==='crop'?'select':'crop'));
  for (const button of alignButtons) button.addEventListener('click',()=>{
    if (!page || !selectedIds.size) return;
    const reference=alignReferences.find(input=>input.checked)?.value ?? 'page';
    const result=alignItems(page.items,selectedIds,button.dataset.align,reference,pagePlacementArea(page,pageLayout.height),measureMarkText);
    if (result.error) report(result.error);
    else if (result.items.some((other,index)=>other!==page.items[index])) applyItems(result.items,{message:'정렬했습니다.'});
  });
  function reorder(command) {
    if (!page || !selectedIds.size || drag) return;
    const items=reorderItems(page.items,selectedIds,command);
    if (items!==page.items) applyItems(items,{message:orderCommands.find(([key])=>key===command)[1].replace('가져오기','가져왔').replace('보내기','보냈')+'습니다.'});
  }
  for (const button of orderButtons) button.addEventListener('click',()=>reorder(button.dataset.order));

  // 캔버스 우클릭·ContextMenu 키로 여는 순서 메뉴. 순서 버튼과 같은 reorder()를 쓴다.
  const contextMenu=document.createElement('div');
  contextMenu.className='score-editor__context-menu';
  contextMenu.setAttribute('role','menu');
  contextMenu.setAttribute('aria-label','순서');
  contextMenu.tabIndex=-1;
  contextMenu.hidden=true;
  contextMenu.innerHTML=orderCommands.map(([key,label,hint,shortcut])=>`<button type="button" role="menuitem" tabindex="-1" data-order="${key}"
    aria-keyshortcuts="${shortcut}"><span>${label}</span><kbd aria-hidden="true">${hint}</kbd></button>`).join('');
  root.append(contextMenu);
  const contextItems=Array.from(contextMenu.querySelectorAll('button'));

  function openContext(x,y) {
    for (const button of contextItems) button.disabled=reorderItems(page.items,selectedIds,button.dataset.order)===page.items;
    contextMenu.hidden=false;
    const room=document.documentElement;
    contextMenu.style.left=Math.max(0,Math.min(x,room.clientWidth-contextMenu.offsetWidth))+'px';
    contextMenu.style.top=Math.max(0,Math.min(y,room.clientHeight-contextMenu.offsetHeight))+'px';
    (contextItems.find(button=>!button.disabled) ?? contextMenu).focus({preventScroll:true});
  }

  function closeContext(restoreFocus=false) {
    if (contextMenu.hidden) return;
    // 메뉴 안에 있던 초점은 숨기면 body로 떨어지므로, 어떤 경로로 닫아도 캔버스로 돌려준다.
    restoreFocus ||= contextMenu.contains(document.activeElement);
    contextMenu.hidden=true;
    if (restoreFocus) viewport.focus({preventScroll:true});
  }

  function contextAvailable() {
    return page && !drag && !typing && !headerMode && mode==='select';
  }

  function openContextAtSelection() {
    if (!contextAvailable() || !selectedIds.size) return;
    const boxes=Array.from(overlay.querySelectorAll('.score-editor__outline'),node=>node.getBoundingClientRect());
    if (!boxes.length) return;
    openContext(Math.min(...boxes.map(box=>box.left)),Math.min(...boxes.map(box=>box.top)));
  }

  viewport.addEventListener('contextmenu',event=>{
    // 편집 중인 글 상자는 기본 메뉴(붙여넣기 등)를 그대로 쓴다.
    if (event.target.closest?.('.score-editor__input')) return;
    event.preventDefault();
    if (!contextAvailable() || !paper.contains(event.target)) return;
    const point=getPoint(event);
    const item=hit(event.target,event) ?? insideSelected(point);
    if (!item) {
      if (!event.target.closest('.score-editor__handle')) onPageContext?.(event,viewport);
      return;
    }
    if (item.kind==='score' && !selectedIds.size && onPageContext?.(event,viewport,true)) return;
    if (!selectedIds.has(item.id)) select(item);
    openContext(event.clientX,event.clientY);
  });
  contextMenu.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if (!button || button.disabled) return;
    closeContext(true);
    reorder(button.dataset.order);
  });
  contextMenu.addEventListener('keydown',event=>{
    event.stopPropagation();
    const enabled=contextItems.filter(button=>!button.disabled);
    const at=enabled.indexOf(document.activeElement);
    const move={ArrowDown:()=>enabled[(at+1)%enabled.length],ArrowUp:()=>enabled[(at-1+enabled.length)%enabled.length],
      Home:()=>enabled[0],End:()=>enabled.at(-1)}[event.key];
    if (move) {
      event.preventDefault();
      move()?.focus({preventScroll:true});
    } else if (event.key==='Escape' || event.key==='Tab') {
      event.preventDefault();
      closeContext(true);
    }
  });
  // 편집기를 닫을 때 destroy()가 함께 떼도록 이름을 둔다.
  const dismissContext=event=>{
    if (!contextMenu.hidden && !contextMenu.contains(event.target)) closeContext();
  };
  const closeContextOnBlur=()=>closeContext();
  document.addEventListener('pointerdown',dismissContext,true);
  window.addEventListener('blur',closeContextOnBlur);
  viewport.addEventListener('scroll',()=>closeContext());
  actions.restore.addEventListener('click',()=>{if (selected()?.kind==='score') updateItem(restoreScore(selected(),page.defaultHeaderBottom,pageLayout.height),'악보 배치를 복원했습니다.');});
  actions.rotateLeft.addEventListener('click',()=>rotate((selected()?.angle ?? 0)-90));
  actions.rotateRight.addEventListener('click',()=>rotate((selected()?.angle ?? 0)+90));
  options.angle.addEventListener('change',()=>{rotate(options.angle.valueAsNumber);syncControls();});
  options.proportional.addEventListener('change',()=>{proportional=options.proportional.checked;});
  options.linked.addEventListener('change',editLink);
  options.font.addEventListener('change',()=>editStyle('font',options.font.value));
  for (const button of textAlignButtons) button.addEventListener('click',()=>editStyle('align',button.dataset.textAlign));
  for (const button of textValignButtons) button.addEventListener('click',()=>editStyle('valign',button.dataset.textValign));
  options.size.addEventListener('change',()=>{
    const v=options.size.valueAsNumber;
    editStyle('size',Number.isFinite(v)?Math.min(400,Math.max(0.25,v)):v);
  });
  options.opacity.addEventListener('change',()=>{
    const v=options.opacity.valueAsNumber;
    editStyle('opacity',Number.isFinite(v)?Math.min(1,Math.max(0,v/100)):v);
  });
  for (const button of notationButtons) button.addEventListener('click',()=>{
    const {notation}=button.dataset;
    const previous=currentStyle();
    if (notation===previous.notation && modelMarks().length<2) return;
    const changes={notation};
    if (mode==='part' && partTexts[previous.notation].some(([text])=>text===previous.text)) {
      changes.text=partTexts[notation][0][0];
    }
    editPart(changes);
  });
  for (const group of partChoices) group.addEventListener('click',event=>{
    const button=event.target.closest('[data-part-text]');
    if (button) editPart({text:button.dataset.partText});
  });
  for (const button of styleButtons) button.addEventListener('click',()=>editPart({stampStyle:button.dataset.stampStyle}));
  options.partText.addEventListener('change',commitPartText);
  options.partText.addEventListener('input',event=>{if (!event.isComposing) draftPartText();});
  options.partText.addEventListener('compositionstart',()=>{partTextComposing=true;});
  options.partText.addEventListener('compositionend',()=>{
    partTextComposing=false;
    draftPartText();
  });
  options.partText.addEventListener('keydown',event=>{
    if (partTextComposing || event.isComposing || event.keyCode===229) {
      if (event.ctrlKey && event.key.toLowerCase()==='s') event.stopPropagation();
      return;
    }
    if (event.key!=='Enter' && event.key!=='Escape') return;
    event.preventDefault();
    if (event.key==='Escape') {
      // 여러 도장은 글자가 모두 같을 때만 그 글자로, 다르면 '여러 값' 빈 칸으로 되돌린다.
      const texts=new Set(modelMarks().map(mark=>mark.text));
      options.partText.value=texts.size>1?'':currentStyle().text;
      draftPartText();
    }
    viewport.focus({preventScroll:true});
  });

  viewport.addEventListener('pointerdown',startPan,true);
  viewport.addEventListener('pointermove',updatePan);
  for (const type of ['pointerup','pointercancel','lostpointercapture']) viewport.addEventListener(type,endPan);
  viewport.addEventListener('blur',releaseSpace);
  window.addEventListener('blur',windowBlur);
  window.addEventListener('keyup',releasePanKey);
  window.addEventListener('keyup',endNudge);
  window.addEventListener('keydown',trackShift);
  window.addEventListener('keyup',trackShift);
  function releasePanKey(event) {
    if (event.code==='Space') releaseSpace();
  }

  paper.addEventListener('pointerdown',startDrag);
  // 페이지 바깥(작업대)을 누르면 빈 곳을 누른 것처럼 선택을 푼다. 스크롤 막대와 화면 이동은 제외한다.
  viewport.addEventListener('pointerdown',event=>{
    if (event.button!==0 || event.composedPath().includes(paper) || !page || drag || typing || headerMode || pan || spaceHeld || mode==='pan') return;
    if (event.target===viewport && (event.offsetX>=viewport.clientWidth || event.offsetY>=viewport.clientHeight)) return;
    // 속성 입력란의 값을 먼저 확정한 뒤 선택을 푼다. 선택을 먼저 풀면 입력란이 숨어 값이 버려진다.
    viewport.focus({preventScroll:true});
    if (mode==='crop') {
      changeMode('select');
      if (selectedIds.size) select(null);
      return;
    }
    if (mode==='select') {
      // 작업대에서도 빈 종이처럼 범위 선택을 시작한다. 포인터 캡처는 종이에 건다.
      // 더하지 않고 선택도 없을 때의 단순 클릭은 아무 일도 하지 않는다(toggle:null).
      const additive=event.ctrlKey || event.shiftKey;
      drag={type:'marquee',from:getPoint(event),base:new Set(additive?selectedIds:[]),pointerId:event.pointerId,
        ...(additive || !selectedIds.size?{toggle:null}:{click:null})};
      paper.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (selectedIds.size) select(null);
  });
  paper.addEventListener('pointermove',updateDrag);
  paper.addEventListener('pointermove',event=>paper.toggleAttribute('data-shift',event.shiftKey));
  paper.addEventListener('pointerup',finishDrag);
  paper.addEventListener('pointercancel',cancelDrag);
  paper.addEventListener('lostpointercapture',cancelDrag);
  paper.addEventListener('dblclick',event=>{
    // 첫 클릭의 포인터 캡처 때문에 대상이 늘 종이일 수 있어, 여백 판정은 좌표로 한다.
    if (content.style.transform) {
      const p=getPoint(event);
      if (p.x<0 || p.y<0 || p.x>A4.width || p.y>pageLayout.height) return;
    }
    // 송폼·키 영역을 두 번 클릭하면 편집 모드에 들어가고, 편집 중 영역 밖을 두 번 클릭하면 나간다.
    if (page && !drag && !typing && (headerMode || (onHeaderEdit && mode==='select' && page.kind!=='cover' &&
        (page.form || page.key) && !event.ctrlKey && !event.shiftKey))) {
      const field=page.format && formatHit(page,getPoint(event))?.field;
      const inside=page.format?!!field:headerInside(getPoint(event));
      if (headerMode) {
        if (!inside) onHeaderExit?.();
        return;
      }
      // 송폼·키 영역 안에 놓인 마킹은 기존처럼 그 마킹을 고친다.
      const under=hit(document.elementFromPoint(event.clientX,event.clientY),event);
      if (inside && (!under || under.kind==='score')) {
        if(!page.format || field==='key' || field==='form')onHeaderEdit(field);
        return;
      }
    }
    if (!page || drag || typing || mode!=='select' || spaceHeld || event.ctrlKey || event.shiftKey) return;
    // 포인터 캡처를 사용하므로 더블클릭의 이벤트 타깃 대신 화면 아래 객체를 찾는다.
    const item=hit(document.elementFromPoint(event.clientX,event.clientY),event);
    if (item?.kind==='part') {
      select(item);
      revealOptions?.();
      options.partText.focus();
      options.partText.select();
      return;
    }
    const existing=item?.kind==='text'?item:undefined;
    // 새 텍스트를 넣는 동안만 텍스트 도구로 표시하고, 입력을 마치면 선택 도구로 돌아온다.
    if (!existing) {
      mode='text';
      paper.dataset.mode=mode;
      activateOptions?.();
    }
    startText(getPoint(event),existing);
    if (!existing) {
      typing.returnToSelect=true;
      syncControls();
    }
  });
  function copyEvent(event) {
    if (!page || event.defaultPrevented || isInput(event.target) || !event.clipboardData) return;
    if (!symbolMenu.hidden) {event.preventDefault(); return;}
    const token=copy();
    if (!token) return;
    event.clipboardData.setData('text/plain',token);
    event.preventDefault();
  }
  function pasteEvent(event) {
    if (!page || event.defaultPrevented || isInput(event.target)) return;
    if (!symbolMenu.hidden) {event.preventDefault(); return;}
    if (!clipboard) return;
    const files=Array.from(event.clipboardData?.files ?? []);
    if (files.some(file=>file.type.startsWith('image/')) || event.clipboardData?.getData('text/plain')!==clipboard.token) return;
    event.preventDefault();
    paste();
  }
  function keydown(event) {
    if (!page && (event.target!==viewport || !onPageContext)) return;
    if (event.defaultPrevented || event.isComposing || event.keyCode===229 ||
        isInput(event.target)) return;
    if (event.key==='ContextMenu' || (event.key==='F10' && event.shiftKey && !event.ctrlKey && !event.altKey)) {
      if (event.target===viewport && !selectedIds.size && (!page || contextAvailable())) onPageContext?.(event,viewport);
      else openContextAtSelection();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!page) return;
    const key=event.key.toLowerCase();
    if (event.code==='Space' && !event.ctrlKey && !event.altKey && !event.metaKey && symbolMenu.hidden &&
        (event.target===viewport || (event.target.closest('button') && !event.currentTarget.contains(event.target.closest('dialog'))))) {
      spaceHeld=true;
      syncPanCursor();
      // 버튼의 Space 입력은 캔버스 드래그를 시작하기 전까지 기본 키보드 동작을 따른다.
      if (event.target===viewport) event.preventDefault();
      return;
    }
    if (headerMode) {
      headerKey(event);
      return;
    }
    const toolKey=/^\p{Script=Hangul}$/u.test(key)?event.code.slice(3).toLowerCase():key;
    const tool=!event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && !event.repeat
      ?toolsByKey.get(toolKey):undefined;
    // 파트 도장 도구에서는 글자 키가 도구 전환 대신 현재 표기의 도장 글자를 고른다. 표기에 없는 글자는 무시한다.
    const partKey=(mode==='part' || (mode==='select' && modelMark()?.kind==='part')) && symbolMenu.hidden && /^[a-z]$/.test(toolKey) &&
      !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    let handled=true;
    if (partKey) {
      // 선택한 도장이 있으면 그 도장의 표기, 없으면 다음 도장의 표기로 고른다.
      const style=currentStyle();
      const choice=(partTexts[style.notation] ?? partTexts.letters).find(([text])=>text[0].toLowerCase()===toolKey);
      if (choice && choice[0]!==style.text) editPart({text:choice[0]});
    } else if (!symbolMenu.hidden) {
      if (key==='escape') closeSymbols(true);
      else if (symbolTools.includes(tool)) changeMode(tool,symbolButton);
      else handled=event.ctrlKey && ['c','v','z','y'].includes(key);
    } else if (event.ctrlKey && key==='z') goHistory(event.shiftKey?'redo':'undo');
    else if (event.ctrlKey && key==='y') goHistory('redo');
    else if (tool && (tool!=='crop' || selected()?.kind==='score')) changeMode(tool==='symbol'?symbolTool:tool);
    else if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && (toolKey==='b' || toolKey==='i')) handled=toggleTextFormat(toolKey==='b'?'bold':'italic');
    else if (event.ctrlKey && !event.altKey && !event.metaKey && (event.code==='BracketRight' || event.code==='BracketLeft')) {
      reorder(event.code==='BracketRight'?(event.shiftKey?'front':'forward'):(event.shiftKey?'back':'backward'));
    } else if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && toolKey==='a') selectAll();
    else if ((key==='delete' || key==='backspace') && selectedIds.size) deleteItems(selectedIds);
    else if (key.startsWith('arrow') && mode==='select' && selectedIds.size && !drag &&
        !event.ctrlKey && !event.altKey && !event.metaKey) nudgeSelection(event);
    else if (key==='escape' && pan) endPan();
    else if (key==='escape' && (drag || selectedIds.size || mode!=='select')) {
      changeMode('select');
      select(null);
    } else handled=false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  for (const region of keyRegions) {
    region.addEventListener('copy',copyEvent);
    region.addEventListener('paste',pasteEvent);
    region.addEventListener('keydown',updateStrokeModifier);
    region.addEventListener('keyup',updateStrokeModifier);
    region.addEventListener('keydown',keydown);
  }

  const resize=new ResizeObserver(()=>{
    const previous=zoom;
    sizePaper();
    if (previous!==zoom) {
      closeContext();
      repaint();
    }
  });
  resize.observe(viewport);
  watchPixelRatio();

  function flush() {
    cancelPan();
    finishText();
    finishDrag();
    if (document.activeElement===options.partText) commitPartText();
    return page?structuredClone(page):null;
  }

  function show(next,{keepHistory=false}={}) {
    if (destroyed) return;
    closeContext();
    if (next && next.id===page?.id && JSON.stringify(next.items)===JSON.stringify(page.items)) {
      const {items,...previous}=page;
      const {items:nextItems,...metadata}=next;
      if (JSON.stringify(previous)!==JSON.stringify(metadata)) {
        page={...structuredClone(metadata),items};
        repaint();
      }
      return;
    }
    if (!next && !keepHistory) {
      pageHistories.clear();
      clipboard=null;
    }
    if (!next && !page) return;
    const same=next?.id===page?.id;
    nudge=null;
    flush();
    if (page && (next || keepHistory)) {
      pageHistories.set(page.id,{items:page.items,history});
      if (pageHistories.size>20) pageHistories.delete(pageHistories.keys().next().value);
    }
    const saved=next?pageHistories.get(next.id):undefined;
    if (next) pageHistories.delete(next.id);
    page=next?structuredClone(next):null;
    if (same) pruneSelection();
    else {
      closeSymbols();
      selectedIds.clear();
      resetAnchor();
      // 도구는 페이지별이 아닌 전역 상태다. 자르기만 선택한 악보가 필요하므로 선택 도구로 돌아간다.
      if (mode==='crop') mode='select';
      fitting='page';
      viewport.scrollTo(0,0);
      art.replaceChildren();
    }
    history=saved && JSON.stringify(saved.items)===JSON.stringify(page.items)?saved.history:editorHistory();
    paper.hidden=!page;
    paper.dataset.mode=mode;
    empty.hidden=Boolean(page);
    if (!page) {
      zoomLabel.value='';
    }
    syncControls();
    sizePaper();
    repaint();
  }

  syncControls();
  function insertScores(items,onReplay){
    flush();
    mode='select';
    selectedIds=new Set(items.map(item=>item.id));
    applyItems([...page.items,...items],{onReplay});
    viewport.focus({preventScroll:true});
  }
  function setHeaderMode(on) {
    const next=Boolean(on && page);
    if (next===headerMode) {
      if (next) redrawOverlay();
      return;
    }
    if (next) {
      flush();
      closeSymbols();
      selectedIds.clear();
    }
    headerMode=next;
    paper.toggleAttribute('data-header-mode',next);
    syncControls();
    redrawOverlay();
  }
  return {show,flush,insertScores,setHeaderMode,fitWidth:()=>setZoom(null,undefined,'width'),setMargin(millimetres=0){
    marginMm=millimetres;pageLayout=bookPageLayout(millimetres);
    const {scale,x,height}=pageLayout;
    for (const plane of [art,overlay,marginGuide]) plane.setAttribute('viewBox','0 0 '+A4.width+' '+height);
    marginGuide.firstElementChild.setAttribute('height',height);
    // 내용은 종이 왼쪽 위에서 x만큼 들어가 네 변 여백이 같다. translate의 %는 내용 상자 자신의 크기 기준이다.
    content.style.height=scale===1?'':(height/A4.height*100)+'%';
    content.style.transformOrigin=scale===1?'':'0 0';
    content.style.transform=scale===1?'':`translate(${x/A4.width*100}%,${x/height*100}%) scale(${scale})`;
    marginGuide.style.display=scale===1?'none':'';
  },dropPoint:event=>paper.contains(event.target)?getPoint(event):undefined,destroy(){
    if (destroyed) return;
    flush();
    destroyed=true;
    resize.disconnect();
    cancelAnimationFrame(repaintFrame);
    pixelRatioQuery?.query.removeEventListener('change',pixelRatioQuery.changed);
    document.removeEventListener('pointerdown',dismissSymbols,true);
    document.removeEventListener('keydown',dismissTooltip,true);
    window.removeEventListener('blur',windowBlur);
    document.removeEventListener('pointerdown',dismissContext,true);
    window.removeEventListener('blur',closeContextOnBlur);
    window.removeEventListener('keyup',releasePanKey);
    window.removeEventListener('keyup',endNudge);
    window.removeEventListener('keydown',trackShift);
    window.removeEventListener('keyup',trackShift);
    rendering?.abort();
    for (const region of detachedRegions) region.remove();
    if (optionsHost) optionsHost.hidden=true;
    root.remove();
  }};
}
