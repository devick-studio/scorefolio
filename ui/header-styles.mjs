import {FONTS,headerStyle} from '../domain/geometry.mjs';
import {button,closeDialog,dialog,el,field,row} from './controls.mjs';
import {createColorPalette} from './color-palette.mjs';
import {prepareHeaderFont} from './scene.mjs';

export function editHeaderStyles(page,canApplyToSong,onApply){
  const box=dialog('송폼·키 서식');
  const controls={};
  for(const [part,label] of [['form','송폼'],['key','표시 키']]){
    const style=headerStyle(page,part);
    const group=el('fieldset',null,'header-style-group');
    const font=field('글꼴',style.font,{choices:Object.keys(FONTS)});
    const size=field('크기 (pt)',style.size,{type:'number'});
    const color=field('색상',style.color,{type:'color'});
    const palette=createColorPalette(value=>{
      color.control.value=value;
      palette.update('text',value);
    });
    color.control.title='색상 직접 선택';
    color.control.addEventListener('input',()=>palette.update('text',color.control.value));
    palette.update('text',color.control.value);
    size.control.min='6'; size.control.max='96'; size.control.required=true;
    group.append(el('legend',label),row(font.wrap,size.wrap,color.wrap,palette.element));
    box.append(group);
    controls[part]={font:font.control,size:size.control,color:color.control};
  }
  const all=el('input');all.type='checkbox';
  if(canApplyToSong){
    const scope=el('label');scope.append(all,' 이 곡의 모든 페이지에 서식 적용');box.append(scope);
  }
  const apply=button('서식 적용',async()=>{
    const headerStyles={};
    for(const [part,{font,size,color}] of Object.entries(controls)){
      if(!size.reportValidity())return;
      headerStyles[part]={font:font.value,size:size.valueAsNumber,color:color.value};
    }
    apply.disabled=true;
    try{
      await prepareHeaderFont({headerStyles});
      if(!apply.isConnected||!apply.closest('dialog')?.open)return;
      onApply(headerStyles,all.checked);
      closeDialog();
    }finally{apply.disabled=false;}
  },'primary');
  box.append(row(apply));
}
