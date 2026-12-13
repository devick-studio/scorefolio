import {normalizeTitle} from '../domain/library-metadata.mjs';
import {reconfirmSaveMessage} from '../domain/store-document.mjs';

// 수록곡이 라이브러리와 맺은 상태. DOM 없이 계산해 저장 창, 곡 목록 표시, 저장 결과 요약이 같은 판단을 쓴다.
// bookOnly: 악보집에만 저장 / linked: 활성 곡의 버전에 연결 / broken: 연결한 곡·버전이 휴지통이나 삭제로 끊김 / pending: 아직 등록하지 않음.
// 영구 삭제로 곡 자체가 사라진 연결은 목록에 남지 않으므로 저장소가 보내는 퇴역한 버전 ID(retired)로 등록 전 상태와 구별한다.
export function entryRegistration(entry,songs=[],retired=[]){
  if(entry.bookOnly)return {state:'bookOnly'};
  const song=songs.find(item=>item.id===entry.songId);
  if(!song){
    const gone=retired instanceof Set?retired.has(entry.versionId):retired.includes(entry.versionId);
    return gone?{state:'broken',reason:'곡이 영구 삭제되었습니다.'}:{state:'pending'};
  }
  const arrangement=song.arrangements.find(item=>item.id===entry.arrangementId);
  const source=song.sources.find(item=>item.assetId===entry.assetId);
  if(!arrangement||arrangement.assetId!==entry.assetId||!source||!arrangement.versions.some(version=>version.id===entry.versionId)){
    return {state:'broken',reason:'연결된 버전이 삭제되었습니다.'};
  }
  if(song.deleted)return {state:'broken',reason:'곡이 휴지통에 있습니다.'};
  if(arrangement.deleted)return {state:'broken',reason:'버전이 휴지통에 있습니다.'};
  if(source.deleted)return {state:'broken',reason:'원본이 휴지통에 있습니다.'};
  return {state:'linked',song,arrangement};
}

// 연결된 곡의 버전 이름을 따로 입력하지 않은 경우 라이브러리와 같은 이름을 표시한다.
export const registrationText={bookOnly:'악보집 전용',pending:'등록 미정',broken:'연결 끊김'};

export function registrationBadge(entry,songs,retired,versionName){
  const {state,reason,song,arrangement}=entryRegistration(entry,songs,retired);
  if(state==='linked' && versionName && !entry.label?.trim())return {state,text:versionName(song,arrangement)};
  return state==='linked'?null:{state,text:registrationText[state],reason};
}

// 저장 전에 사용자가 정해야 하는 수록곡. 이미 연결됐거나 악보집 전용인 곡은 묻지 않는다.
export function pendingRows(doc,songs,retired){
  return doc.entries.map(entry=>({entry,...entryRegistration(entry,songs,retired)})).filter(({state})=>state==='pending'||state==='broken');
}

export function activeSongs(songs){return songs.filter(song=>!song.deleted);}

// 곡 메뉴에서 바로 실행할 수 있는 라이브러리 동작. update: 연결된 최신 버전 업데이트, version: 기존 곡에 새 버전 추가, new: 새 곡으로 등록.
// 연결된 곡은 새 곡으로 만들지 않고 업데이트·새 버전만 준다. 끊기거나 등록 전인 곡은 새 곡 등록을 먼저 준다. 업데이트는 저장소와 같은 기준(최신 버전만)으로 제한한다.
export function libraryActions(entry,songs,retired){
  const registration=entryRegistration(entry,songs,retired);
  const actions=[];
  if(registration.state==='linked'){
    const {arrangement}=registration;
    if((arrangement.headVersionId??arrangement.versions[0]?.id)===entry.versionId)actions.push('update');
  }else actions.push('new');
  if(activeSongs(songs).length)actions.push('version');
  return actions;
}

// 곡명이 완전히 같은 활성 곡이 있으면 새 버전을, 없으면 새 곡을 추천한다. 끊긴 연결은 이전처럼 다시 등록하지 않고 악보집에만 저장하자고 제안한다.
export function defaultChoice({entry,state},songs){
  if(state==='broken')return {mode:'bookOnly'};
  const match=activeSongs(songs).find(song=>normalizeTitle(song.title)===normalizeTitle(entry.title));
  return match?{mode:'version',songId:match.id,label:entry.label??''}:{mode:'new',title:entry.title,label:entry.label??''};
}

// 저장 결과 문구. 같은 저장에서 같은 이름의 새 곡이 여럿이면 첫 번째만 새 곡이고 나머지는 그 곡의 새 버전이다.
export function saveSummary(rows,choices){
  let songs=0,versions=0,bookOnly=0;
  const named=new Set();
  for(const {entry} of rows){
    const choice=choices[entry.id];
    if(choice?.mode==='bookOnly')bookOnly++;
    else if(choice?.mode==='version')versions++;
    else if(choice?.mode==='new'){
      const key=normalizeTitle(choice.title??entry.title);
      if(named.has(key))versions++;
      else{named.add(key);songs++;}
    }
  }
  return [songs&&'새 곡 '+songs,versions&&'새 버전 '+versions,bookOnly&&'악보집 전용 '+bookOnly].filter(Boolean).join(' · ');
}

// 악보집 삭제 되돌리기처럼 저장본을 그대로 복구해야 할 때 모든 수록곡에 라이브러리를 건드리지 않는 선택을 준다.
export function keepChoices(doc){
  return Object.fromEntries(doc.entries.map(entry=>[entry.id,{mode:'keep'}]));
}

// 저장소가 선택과 현재 라이브러리 상태가 달라졌다고 알린 오류인지.
export function isReconfirm(error){
  return String(error?.message??'').startsWith(reconfirmSaveMessage);
}

// 버전 교체를 되돌릴 때 교체한 곡만 이전 사본으로 돌리고, 나머지 곡은 지금 문서의 것을 쓴다.
// 이전 사본에는 저장이나 즉시 등록으로 확정되기 전의 연결 ID와 전용 표시가 남아 있어 그대로 쓰면 확정 결과가 사라진다.
export function restoreEntries(restored,current,swappedId){
  return restored.map(entry=>entry.id===swappedId?entry:current.find(item=>item.id===entry.id)??entry);
}

// 저장 결과를 열린 문서의 같은 수록곡에 반영한다. 저장 중에 사용자가 그 곡을 바꿨다면(연결 상태가 달라졌다면) 건드리지 않는다.
// 제목과 버전 이름은 저장하는 동안 고치지 않은 경우에만 저장소가 정한 값으로 맞춘다.
export function applySavedEntries(target,snapshot,saved){
  for(const result of saved.entries){
    const entry=target.entries.find(item=>item.id===result.id);
    const original=snapshot.entries.find(item=>item.id===result.id);
    if(!entry||!original||entry.versionId!==original.versionId||Boolean(entry.bookOnly)!==Boolean(original.bookOnly))continue;
    for(const key of ['songId','arrangementId','versionId','bookOnly']){
      if(result[key]===undefined)delete entry[key];
      else entry[key]=result[key];
    }
    for(const key of ['title','label','key','keyExplicit']){
      if(result[key]!==undefined&&entry[key]===original[key])entry[key]=result[key];
    }
  }
}
