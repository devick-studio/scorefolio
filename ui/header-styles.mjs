import {FONTS} from '../domain/geometry.mjs';
import {el,field,row} from './controls.mjs';
import {createColorPalette} from './color-palette.mjs';
import {prepareHeaderFont} from './scene.mjs';
import {editorIcon} from './editor-icons.mjs';

const TEXT_ALIGN_LABELS=[['left','왼쪽 맞춤'],['center','가운데 맞춤'],['right','오른쪽 맞춤']];

// 송폼·키 편집 패널의 서식 입력. 값을 바꾸면 글꼴을 준비한 뒤 바뀐 서식 전체를 넘긴다.
export function headerStyleFields(styles,onChange){
  const box=el('div',null,'header-style-fields');
  const current=structuredClone(styles);
  async function commit(){
    const next=structuredClone(current);
    await prepareHeaderFont({headerStyles:next});
    if(box.isConnected)onChange(next);
  }
  for(const [part,label] of [['form','송폼 서식'],['key','키 서식']]){
    const style=current[part];
    const group=el('fieldset',null,'header-style-group');
    const font=field('글꼴',style.font,{choices:Object.keys(FONTS)});
    const size=field('크기 (pt)',style.size,{type:'number'});
    size.control.min='6'; size.control.max='96'; size.control.required=true;
    // 글자 정렬은 송폼·키 칸 안에서 줄을 맞춘다. 블록 정렬과는 별개다.
    // 편집기 속성 막대의 텍스트 맞춤과 같은 아이콘 버튼을 쓴다.
    const align=el('div',null,'field');
    const aligns=el('div',null,'row header-align');aligns.setAttribute('role','group');aligns.setAttribute('aria-label','글자 정렬');
    const alignButtons=TEXT_ALIGN_LABELS.map(([value,name])=>{
      const b=el('button');b.type='button';b.innerHTML=editorIcon('text-'+value);
      b.setAttribute('aria-label',name);b.title=name;b.setAttribute('aria-pressed',String(style.align===value));
      b.addEventListener('click',()=>{
        style.align=value;
        for(const other of alignButtons)other.setAttribute('aria-pressed',String(other===b));
        commit();
      });
      return b;
    });
    aligns.append(...alignButtons);
    align.append(el('span','글자 정렬'),aligns);
    font.control.addEventListener('change',()=>{style.font=font.control.value;commit();});
    size.control.addEventListener('change',()=>{
      if(!size.control.reportValidity())return;
      style.size=size.control.valueAsNumber;commit();
    });
    const kind=part==='form'?'headerForm':'headerKey';
    const palette=createColorPalette(value=>{style.color=value;palette.update(kind,value);commit();});
    palette.update(kind,style.color);
    group.append(el('legend',label),row(font.wrap,size.wrap,align),palette.element);
    box.append(group);
  }
  return box;
}
