import {el,button,row,dialog,closeDialog} from './controls.mjs';

// 글꼴에 없어 PDF에 빈칸으로 나온 글자를 알린다. openPage가 없으면 위치는 링크 없이 글로만 표시한다.
export function showMissingGlyphs({file,missingGlyphs,songName,openPage}){
  const box=dialog('일부 글자가 PDF에 표시되지 않습니다',{showClose:false});
  const list=el('ul',null,'missing-glyph-list');
  for(const {char,code,pages} of missingGlyphs){
    const item=el('li',null,'missing-glyph-row');
    // 공백·서식 문자는 칩이 비어 보이고 낭독되지 않으므로 기호와 코드를 대신 알린다.
    const invisible=/[\p{White_Space}\p{Cf}]/u.test(char);
    const chip=el('span',invisible?'␣':char,'missing-glyph-chip');
    chip.setAttribute('aria-label',invisible?'보이지 않는 문자 '+code:char);
    const where=el('span',null,'missing-glyph-pages');
    for(const [n,{index,entryId}] of pages.entries()){
      if(n)where.append(', ');
      const label=(index+1)+'페이지 · '+songName(entryId);
      if(openPage)where.append(button(label,()=>{closeDialog();openPage(index);},'missing-glyph-link'));
      else where.append(label);
    }
    item.append(chip,el('code',code),where);
    list.append(item);
  }
  const ok=button('확인',closeDialog,'primary');
  box.append(el('p','「'+file+'」를 저장했습니다. 아래 글자는 PDF 글꼴에 없어 빈칸으로 나타납니다.'),list,
    el('p','텍스트 상자에서 이 글자를 다른 글자로 바꾼 뒤 다시 내보내세요.'),row(ok));
  // 미리보기 대화상자 위에서 열리면 호출한 쪽이 잠금을 푼 뒤에 초점을 옮겨야 한다.
  setTimeout(()=>ok.focus(),0);
}
