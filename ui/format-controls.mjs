import { A4, FONTS } from '../domain/geometry.mjs';
import { examples, fields, formatBox } from '../domain/format.mjs';
import { createBoxColor } from './color-palette.mjs';
import { button, closeDialog, confirmDialog, dialog, el, field, handle, row, status } from './controls.mjs';

function pick(label,items,value,change){
  const input=el('select');
  input.setAttribute('aria-label',label);
  for(const [key,name] of items)input.add(new Option(name,key));
  input.value=value;
  input.onchange=handle(()=>change(input.value));
  return input;
}

export function createFormatControls(api){
  let data={items:[],defaultId:null},presetId='',selected=new Set();
  async function load(){
    data=await api.formats();
  }
  function initialize(doc){
    const preset=data.items.find(item=>item.id===data.defaultId);
    if(preset)doc.format=structuredClone(preset.boxes);
    return doc;
  }
  function render({page,doc,change,scope,redraw,exit}){
    const boxes=page.format;
    const chosen=boxes.filter(box=>selected.has(box.id));
    if(!chosen.length && boxes.length){chosen.push(boxes[0]);selected.clear();selected.add(boxes[0].id);}
    const box=chosen[0],single=chosen.length===1;
    const body=doc.pages.filter(p=>p.kind!=='cover');
    const count=body.filter(p=>!p.headerCustom).length;
    const notice=page.headerCustom?'이 페이지에만 적용됩니다.':'공통 '+count+'쪽 적용 · 개별 '+(body.length-count)+'쪽 제외';
    const top=el('div',null,'format-panel');
    const bottom=el('div',null,'format-panel');
    const presets=[...examples.map((example,i)=>({...example,id:'example-'+i,builtin:true})),...data.items];
    const preset=()=>presets.find(item=>item.id===presetId);
    const edit=async(next,id)=>{
      await api.saveFormats(next);
      data=next;presetId=id;
      closeDialog();redraw();
      status('내 서식을 저장했습니다.');
    };
    function named(mode){
      const rename=mode==='rename',copy=mode==='copy';
      const panel=dialog(rename?'서식 이름 변경':copy?'서식 복제':'새 서식으로 저장');
      const name=field('서식 이름',rename?preset().name:copy?preset().name+' 복제':'');
      const message=el('p',null,'version-error');
      const save=button('저장',async()=>{
        const value=name.control.value.trim(),id=rename?presetId:crypto.randomUUID();
        if(!value || data.items.some(item=>item.name===value && item.id!==id)){
          message.textContent='중복되지 않는 이름을 입력하세요.';name.control.focus();return;
        }
        const items=rename?data.items.map(item=>item.id===id?{...item,name:value}:item):
          [...data.items,{id,name:value,boxes:structuredClone(copy?preset().boxes:boxes)}];
        await edit({...data,items},id);
      },'primary');
      panel.append(name.wrap,el('p','배치와 고정 문구를 저장합니다. 곡 정보는 각 악보집에서 채워집니다.','muted'),message,save);
      name.control.focus();name.control.select();
      name.control.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)save.click();};
    }
    const menu=pick('내 서식',[['','서식 선택'],...presets.map(p=>[p.id,(p.builtin?'예시 · ':'')+p.name+(p.id===data.defaultId?' (기본)':'')])],
      presetId,id=>{presetId=id;redraw();});
    const apply=button('서식 적용',async()=>{
      const choice=preset();
      if(await confirmDialog({title:'「'+choice.name+'」 서식을 적용할까요?',message:notice+' 현재 배치와 고정 문구를 교체합니다.',confirm:'적용'})){
        selected.clear();change(choice.boxes);
      }
    });
    apply.disabled=!preset();
    top.append(row(el('strong','악보집 서식'),button('편집 닫기',exit)),row(menu,apply),button('새 서식으로 저장',()=>named('new')));
    if(preset()){
      const manage=el('details'),p=preset();
      manage.append(el('summary','서식 관리'),button('복제',()=>named('copy')));
      if(!p.builtin){
        const defaultOn=data.defaultId===p.id;
        manage.append(button('이름 변경',()=>named('rename')),button(defaultOn?'기본 지정 해제':'새 악보집 기본으로 지정',
          ()=>edit({...data,defaultId:defaultOn?null:p.id},p.id)));
        for(const remove of [false,true]){
          const action=remove?'삭제':'업데이트';
          manage.append(button(action,async()=>{
            if(!await confirmDialog({title:'「'+p.name+'」 서식을 '+action+'할까요?',
              message:(remove?'내 서식에서 삭제합니다.':'현재 페이지의 배치와 문구로 교체합니다.')+' 기존 악보집은 유지됩니다.',confirm:action,danger:remove}))return;
            const items=remove?data.items.filter(item=>item!==p):data.items.map(item=>item===p?{...item,boxes:structuredClone(boxes)}:item);
            await edit({items,defaultId:remove&&defaultOn?null:data.defaultId},remove?'':p.id);
          }));
        }
      }
      top.append(manage);
    }
    const own=page.headerCustom;
    const toggle=button(own?'공통 서식으로 되돌리기':'이 페이지만',async()=>{
      if(own&&!await confirmDialog({title:'공통 서식으로 되돌릴까요?',message:'이 페이지의 배치와 고정 문구를 교체합니다. 송폼과 키 내용은 유지됩니다.',confirm:'되돌리기'}))return;
      scope(!own);
    });
    top.append(row(el('strong',own?'개별 서식':'악보집 공통'),toggle),el('p',notice,'muted'));
    const options=Object.entries(fields).filter(([field])=>!['key','form'].includes(field)||!boxes.some(b=>b.field===field));
    const add=pick('요소 추가',[['','＋ 요소 추가'],...options],'',field=>{
      if(!field)return;
      const next=formatBox(field,32,92+boxes.length*8,field==='form'?410:180);
      if(boxes.some(b=>b.id===next.id))next.id=crypto.randomUUID();
      selected.clear();selected.add(next.id);
      change([...boxes,next]);
    });
    const list=pick('서식 요소',boxes.map((b,i)=>[b.id,(i+1)+' · '+(b.field==='text'?b.text.slice(0,16)||'텍스트':fields[b.field])+(b.hidden?' (숨김)':'')]),
      box?.id,id=>{selected.clear();selected.add(id);redraw();});
    top.append(row(list,add));
    if(!box)return {top:[top],bottom:[]};
    const patch=values=>change(boxes.map(b=>selected.has(b.id)?{...b,...values}:b));
    const editTitle=el('strong',single?fields[box.field]:chosen.length+'개 선택');
    const hide=button(box.hidden?'표시':'숨기기',()=>patch({hidden:!box.hidden}));
    const remove=button('삭제',()=>change(boxes.filter(b=>!selected.has(b.id))));
    bottom.append(row(editTitle,hide,remove));
    if(single && box.field==='text'){
      const text=field('고정 문구',box.text,{multi:true});
      text.control.onchange=()=>patch({text:text.control.value});
      bottom.append(text.wrap);
    }
    function numeric(label,key,min,max){
      const {wrap,control}=field(label,Number(box[key].toFixed(2)),{type:'number'});
      control.min=min;control.max=max;control.step='any';
      control.onchange=()=>control.value && control.checkValidity()?patch({[key]:control.valueAsNumber}):redraw();
      return wrap;
    }
    if(single){
      bottom.append(row(numeric('X (pt)','x',0,A4.width),numeric('Y (pt)','y',0,1600)),
        row(numeric('폭 (pt)','width',1,A4.width),numeric('높이 (pt)','height',1,1600)));
    }else{
      const aligns=row();
      for(const [label,axis,ratio] of [['왼쪽','x',0],['가로 가운데','x',.5],['오른쪽','x',1],['위','y',0],['세로 가운데','y',.5],['아래','y',1]]){
        aligns.append(button(label,()=>{
          const size=axis==='x'?'width':'height';
          const min=Math.min(...chosen.map(b=>b[axis])),max=Math.max(...chosen.map(b=>b[axis]+b[size]));
          change(boxes.map(b=>selected.has(b.id)?{...b,[axis]:min+(max-min-b[size])*ratio}:b));
        }));
      }
      bottom.append(aligns);
    }
    const font=pick('서식 글꼴',Object.keys(FONTS).map(f=>[f,f]),box.font,value=>patch({font:value}));
    const style=row();
    for(const [key,label] of [['bold','굵게'],['italic','기울임']]){
      const b=button(label,()=>patch({[key]:!box[key]}));
      b.setAttribute('aria-pressed',!!box[key]);style.append(b);
    }
    const colors=row();
    for(const key of ['color','boxStroke','boxFill']){
      const picker=createBoxColor(key,value=>patch({[key]:value||undefined}));
      picker.update(chosen.every(b=>b[key]===box[key])?box[key]??'':undefined);
      colors.append(picker.element);
    }
    bottom.append(row(font,numeric('크기 (pt)','size',6,96)),style,colors,row(
      pick('가로 정렬',[['left','왼쪽'],['center','가운데'],['right','오른쪽']],box.align,align=>patch({align})),
      pick('세로 정렬',[['top','위'],['middle','중간'],['bottom','아래']],box.valign,valign=>patch({valign}))));
    return {top:[top,bottom],bottom:[]};
  }
  return {load,initialize,selected,render};
}
