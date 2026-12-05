import test from 'node:test';
import assert from 'node:assert/strict';
import {newService,today,defaultServiceTitle,serviceDisplayName,servicePdfName,bookLabels,createEntry,sourcePages,attachVersion,duplicateService,
  clonePage,applyForm,fitDefaultScoreBelowHeader,replaceEntryVersion,emptyPage} from '../domain/document.mjs';
import {restoreScore,switchParent} from '../domain/editor.mjs';
import {toScoreSpace} from '../domain/geometry.mjs';
import {checkDocument,extractPages} from '../domain/store-document.mjs';
import {createCover} from '../domain/document.mjs';
import * as document from '../domain/document.mjs';

test('페이지 목록의 대상 행을 기준으로 파일과 PDF 원본 페이지 순서대로 새 장을 만든다',()=>{
  const doc=newService(), first=createEntry('첫 곡','old-a'), second=createEntry('둘째 곡','old-b');
  const size={width:400,height:600};
  const [a]=sourcePages(first,[size]),[b]=sourcePages(second,[size]);
  doc.entries=[first,second];doc.pages=[a,b];

  const target=document.pageImportTarget(doc,{pageId:b.id,after:false},first.id);
  const pages=document.prepareImportedPages(target.owner,[
    {assetId:'image',sizes:[size]},{assetId:'pdf',sizes:[size,size]},{assetId:'image2',sizes:[size]}
  ]);

  assert.equal(document.pageImportIndex(doc,target),1);
  assert.equal(target.owner,second.id);
  assert.deepEqual(pages.map(page=>[page.items[0].assetId,page.items[0].sourcePage]),[
    ['image',0],['pdf',0],['pdf',1],['image2',0]
  ]);
  assert.ok(pages.every(page=>page.items.length===1&&page.entryId===second.id&&page.items[0].entryId===second.id));
  assert.deepEqual(doc.pages,[a,b]);
  checkDocument({...doc,pages:[a,...pages,b]});
});

test('표지와 공통 장을 기준으로 가져온 페이지는 곡 편곡에 포함하지 않는다',()=>{
  const doc=newService(), entry=createEntry('곡','old'), cover=createCover(doc);
  const shared={...emptyPage(),shared:true};
  doc.entries=[entry];doc.pages=[cover,shared];
  for(const [position,page] of doc.pages.entries()){
    const target=document.pageImportTarget(doc,{pageId:page.id,after:true},entry.id);
    const [added]=document.prepareImportedPages(target.owner,[{assetId:'pdf',sizes:[{width:400,height:600}]}]);
    assert.equal(document.pageImportIndex(doc,target),position+1);
    assert.equal(added.shared,true);
    assert.equal(added.kind,undefined);
    assert.equal(Object.hasOwn(added.items[0],'entryId'),false);
    assert.deepEqual(extractPages({...doc,pages:[...doc.pages,added]},entry.id),[]);
    checkDocument({...doc,pages:[...doc.pages,added]});
  }
});

test('페이지 목록이 비어 있으면 유효한 선택곡만 새 페이지의 소유자로 삼는다',()=>{
  const doc=newService(), entry=createEntry('곡','old'), anchor={pageId:null,after:true};
  doc.entries=[entry];
  const target=document.pageImportTarget(doc,anchor,entry.id);
  assert.equal(target.owner,entry.id);
  assert.equal(document.pageImportTarget(doc,anchor,'없는 곡').owner,undefined);
  assert.equal(document.pageImportIndex(doc,target),0);
  doc.pages.push(emptyPage());
  assert.throws(()=>document.pageImportIndex(doc,target),/편집 위치/);
});

test('이동한 앵커를 ID로 다시 찾고 앵커나 그 소유자가 사라지면 가져오기를 중단한다',()=>{
  const doc=newService(), first=createEntry('앞 곡','old-a'), second=createEntry('뒤 곡','old-b');
  const size={width:400,height:600};
  const [a]=sourcePages(first,[size]),[b]=sourcePages(second,[size]),[shared]=sourcePages(first,[size]);
  shared.items.push(b.items[0]);
  doc.entries=[first,second];doc.pages=[a,shared,b];
  const target=document.pageImportTarget(doc,{pageId:shared.id,after:true},second.id);
  doc.pages=[a,b,shared];
  assert.equal(target.owner,second.id);
  assert.equal(document.pageImportIndex(doc,target),3);
  doc.entries.pop();
  assert.throws(()=>document.pageImportIndex(doc,target),/편집 위치/);
  doc.entries.push(second);
  doc.pages.pop();
  assert.throws(()=>document.pageImportIndex(doc,target),/편집 위치/);
});

test('표지는 편집 가능한 실제 첫 장이고 단일 곡의 라이브러리 버전에는 포함되지 않는다',()=>{
  const doc=newService();
  doc.title='주일 악보집';
  const entry=createEntry('첫 곡','asset');
  doc.entries.push(entry);
  const cover=createCover(doc);
  const pages=sourcePages(entry,[{width:400,height:600}]);
  doc.pages.push(cover,...pages);
  assert.deepEqual(cover.items.map(item=>item.text),[doc.title,doc.date]);
  assert.deepEqual(extractPages(doc,entry.id),pages);
  cover.items.push(...clonePage(pages[0]).items);
  assert.deepEqual(extractPages(doc,entry.id),pages);
});

test('새 악보집은 날짜와 악보집을 이름으로 미리 채우고, 날짜로 시작하는 이름은 PDF 이름에 날짜를 두 번 넣지 않는다',()=>{
  const doc=newService();
  assert.equal(doc.title,today()+' 악보집');
  assert.equal(defaultServiceTitle('2024-12-01'),'2024-12-01 악보집');
  doc.date='2024-12-01';doc.title=defaultServiceTitle(doc.date);
  assert.equal(serviceDisplayName(doc),'2024-12-01 악보집');
  assert.equal(servicePdfName(doc),'2024-12-01 악보집');
  doc.title='2024-12-01 주일 2부';
  assert.equal(servicePdfName(doc),'2024-12-01 주일 2부');
  doc.title='2024-12-011부';
  assert.equal(servicePdfName(doc),'2024-12-01 2024-12-011부','날짜 뒤에 공백이 있을 때만 날짜로 시작한다고 본다');
  doc.title=defaultServiceTitle(doc.date);
  assert.deepEqual(createCover(doc).items.map(item=>item.text),['2024-12-01 악보집'],'이름에 날짜가 있으면 표지에 날짜를 다시 쓰지 않는다');
  const copy=duplicateService({...doc,title:defaultServiceTitle(doc.date)});
  assert.equal(copy.title,defaultServiceTitle(today()),'기본 이름의 복제는 새 날짜의 기본 이름을 쓴다');
});

test('이름이 빈 기존 악보집은 날짜와 라벨로 기본 표시명과 PDF 이름을 만든다',()=>{
  const doc={...newService(),title:''};
  assert.equal(doc.date,today());
  assert.equal(Object.hasOwn(doc,'status'),false);
  doc.date='2024-12-01';
  assert.equal(serviceDisplayName(doc),'2024-12-01 악보집');
  assert.equal(servicePdfName(doc),'2024-12-01 악보집');
  doc.type='주일예배';
  assert.deepEqual(bookLabels(doc),['주일예배']);
  assert.equal(serviceDisplayName(doc),'2024-12-01 주일예배');
  assert.equal(servicePdfName(doc),'2024-12-01 주일예배');
  doc.labels=['연습','2부'];
  assert.deepEqual(bookLabels(doc),['연습','2부']);
  assert.equal(serviceDisplayName(doc),'2024-12-01 연습');
  assert.equal(servicePdfName(doc),'2024-12-01 연습');
  doc.labels=[];
  assert.deepEqual(bookLabels(doc),[]);
  assert.equal(serviceDisplayName(doc),'2024-12-01 악보집');
  doc.date='';
  assert.equal(serviceDisplayName(doc),'악보집');
  assert.equal(doc.type,'주일예배');
});

test('비어 있는 복제 이름은 새 날짜를 따르고 직접 붙인 이름은 기존 규칙으로 복제한다',()=>{
  const doc={...newService(),date:'2024-12-01',title:'',type:'주일예배',time:'09:30',status:'인도 완료'};
  const copy=duplicateService(doc);
  assert.equal(copy.title,'');
  assert.equal(copy.date,today());
  assert.equal(copy.type,'주일예배');
  assert.equal(copy.time,'09:30');
  assert.equal(Object.hasOwn(copy,'status'),false);
  assert.equal(doc.status,'인도 완료');
  assert.equal(serviceDisplayName(copy),today()+' 주일예배');
  doc.title='주일 2부';
  assert.equal(serviceDisplayName(doc),'주일 2부');
  assert.equal(servicePdfName(doc),'2024-12-01 주일 2부');
  assert.equal(duplicateService(doc).title,'주일 2부 복제');
});

test('악보집을 복제하면 폴더와 라벨을 이어받고 라벨을 독립적으로 수정한다',()=>{
  const doc={...newService(),folderId:'folder',labels:['연습']};
  const copy=duplicateService(doc);
  assert.notEqual(copy.id,doc.id);
  assert.equal(copy.folderId,doc.folderId);
  assert.deepEqual(bookLabels(copy),['연습']);
  copy.labels.pop();
  assert.deepEqual(bookLabels(copy),[]);
  assert.deepEqual(bookLabels(doc),['연습']);
});

test('자른 악보의 외곽이 기본 위치와 같아도 보존하고 원본 복원은 현재 송폼을 따른다',()=>{
  const [p]=sourcePages(createEntry('곡','원본'),[{width:600,height:1000}]);
  const score=p.items[0],before=score.y;
  score.crop.y=100;score.crop.h=900;
  fitDefaultScoreBelowHeader(p,85);
  assert.equal(score.y,before);
  p.items[0]=restoreScore(score,p.defaultHeaderBottom);
  assert.ok(p.items[0].y>=85-1e-6);
  fitDefaultScoreBelowHeader(p,110);
  assert.ok(p.items[0].y>=110-1e-6);
});

test('송폼이 길어지면 기본 악보와 연결 가사를 함께 옮기고 수동 배치는 유지한다',()=>{
  const [p]=sourcePages(createEntry('곡','원본'),[{width:600,height:1000}]);
  const score=p.items[0],initial=structuredClone(score);
  p.items.push({id:'가사',kind:'text',parentId:score.id,x:45,y:260,text:'1절'});
  fitDefaultScoreBelowHeader(p,85);
  assert.ok(score.y>=85-1e-8);
  assert.equal(p.items[1].y,260);
  fitDefaultScoreBelowHeader(p,0);
  assert.ok(Math.abs(score.y-initial.y)<1e-8);
  score.x+=10;
  fitDefaultScoreBelowHeader(p,110);
  assert.equal(score.x,initial.x+10);
  assert.ok(Math.abs(score.y-initial.y)<1e-8);
});

test('가져온 페이지 원본과 곡 연결 및 재사용 ID를 분리한다',()=>{
  const d=newService(), e=createEntry('새 곡','blob');
  const pages=sourcePages(e,[{width:400,height:600},{width:300,height:600}]);
  pages[0].items.push({id:'mark',parentId:pages[0].items[0].id,kind:'text',text:'구절'});
  const v={id:e.versionId,entry:e,pages};
  attachVersion(d,v);
  assert.equal(d.pages.length,2);
  assert.notEqual(d.entries[0].id,e.id);
  assert.equal(d.entries[0].versionId,v.id);
  assert.equal(d.pages[0].items[1].parentId,d.pages[0].items[0].id);
  assert.equal(d.pages[0].items[0].entryId,d.entries[0].id);
  const copy=duplicateService(d);
  assert.notEqual(copy.id,d.id);
  assert.notEqual(copy.entries[0].id,d.entries[0].id);
  assert.equal(copy.entries[0].versionId,v.id);
  assert.notEqual(clonePage(pages[0]).id,pages[0].id);
});
test('버전에 속한 가사 장은 여러 곡에 추가하고 악보집을 복제해도 원래 곡에 남는다',()=>{
  const doc=newService(),e=createEntry('가사 장','asset'),other=createEntry('합창','asset');
  doc.entries.push(other);
  const first={id:'lyrics',items:[{id:'note',kind:'text',x:12,y:50,text:'후렴부터'}]};
  const linked=attachVersion(doc,{id:e.versionId,entry:e,pages:[first,...sourcePages(e,[{width:100,height:150}])]});
  assert.deepEqual(extractPages(doc,linked.id),doc.pages);
  assert.deepEqual(extractPages(doc,other.id),[]);
  const copy=duplicateService(doc);
  assert.deepEqual(extractPages(copy,copy.entries[1].id),copy.pages);
});

test('곡 버전 교체는 수록곡 정보와 새 버전의 악보 및 연결 마킹을 독립적으로 저장한다',()=>{
  const doc=newService();
  const current={...createEntry('악보집 곡명','old'),label:'이전 편곡',keyExplicit:true,memo:'이전 메모',transition:'후렴 후 이어서'};
  const incoming={...createEntry('라이브러리 곡명','new',current.songId),label:'새 편곡',key:'D',originalKey:'C',
    endKey:'E',modulations:'D → E',bpm:88,referenceUrl:'https://example.com/score',memo:'새 메모',tags:['연습']};
  const [oldPage]=sourcePages(current,[{width:200,height:300}]);
  const [scorePage]=sourcePages(incoming,[{width:300,height:400}]);
  const score=scorePage.items[0];
  scorePage.entryId=incoming.id;
  scorePage.form='A → B';
  scorePage.items.push({id:'mark',kind:'text',parentId:score.id,x:10,y:20,text:'한 번 더'});
  const lyrics={...emptyPage(),items:[{id:'lyrics',kind:'text',x:10,y:20,text:'후렴'}]};
  const version={id:incoming.versionId,entry:incoming,pages:[scorePage,lyrics]};
  doc.entries=[current];
  doc.pages=[oldPage];

  const newPageId=replaceEntryVersion(doc,current.id,version);

  assert.deepEqual(doc.entries,[{...incoming,id:current.id,title:current.title,transition:current.transition}]);
  const [newScorePage,newLyricsPage]=doc.pages;
  assert.equal(doc.pages.length,2);
  assert.equal(newPageId,newScorePage.id);
  assert.notEqual(newPageId,oldPage.id);
  assert.notEqual(newPageId,scorePage.id);
  assert.equal(newScorePage.entryId,current.id);
  assert.equal(newScorePage.form,'A → B');
  const [newScore,newMark]=newScorePage.items;
  assert.notEqual(newScore.id,score.id);
  assert.deepEqual(newScore,{...score,id:newScore.id,entryId:current.id});
  assert.notEqual(newMark.id,'mark');
  assert.equal(newMark.parentId,newScore.id);
  assert.equal(newMark.text,'한 번 더');
  assert.notEqual(newLyricsPage.id,lyrics.id);
  assert.notEqual(newLyricsPage.items[0].id,'lyrics');
  assert.equal(newLyricsPage.entryId,current.id);
  checkDocument(doc);
  doc.entries[0].tags.push('악보집 전용');
  newScore.crop.w=20;
  assert.deepEqual(incoming.tags,['연습']);
  assert.equal(score.crop.w,300);
});

test('메들리에서 다른 수록곡의 악보와 소유권, 공통 지시를 보존한다',()=>{
  const doc=newService();
  const current=createEntry('먼저','old'),other=createEntry('다시','other',current.songId);
  const incoming=createEntry('먼저','new',current.songId);
  const [medley,oldOnly]=sourcePages(current,[{width:200,height:300},{width:200,height:300}]);
  const [otherPage]=sourcePages(other,[{width:200,height:300}]);
  const [replacement]=sourcePages(incoming,[{width:200,height:300}]);
  const currentMark={id:'old-mark',kind:'text',parentId:medley.items[0].id,x:10,y:20,text:'교체'};
  const otherMark={id:'other-mark',kind:'text',parentId:otherPage.items[0].id,x:20,y:20,text:'유지'};
  const common={id:'common',kind:'text',x:10,y:40,text:'함께 마침'};
  medley.items.push(currentMark,otherPage.items[0],otherMark,common);
  medley.form='A → B';
  const [ownedByOther]=sourcePages(current,[{width:200,height:300}]);
  ownedByOther.entryId=other.id;
  ownedByOther.items.push({id:'other-lyrics',kind:'text',x:20,y:60,text:'다른 곡 가사'});
  const [ownedByCurrent]=sourcePages(other,[{width:200,height:300}]);
  ownedByCurrent.entryId=current.id;
  const independent=emptyPage();
  doc.entries=[current,other];
  doc.pages=[medley,ownedByOther,ownedByCurrent,independent,oldOnly,otherPage];

  const newPageId=replaceEntryVersion(doc,current.id,{id:incoming.versionId,entry:incoming,pages:[replacement]});

  assert.deepEqual(doc.pages.map(page=>page.id),[newPageId,medley.id,ownedByOther.id,ownedByCurrent.id,independent.id,otherPage.id]);
  assert.deepEqual(doc.pages[1].items,[otherPage.items[0],otherMark,common]);
  assert.equal(doc.pages[1].form,medley.form);
  assert.deepEqual(doc.pages[2],{...ownedByOther,items:[ownedByOther.items[1]]});
  assert.equal(doc.pages[3].entryId,undefined);
  assert.deepEqual(doc.pages[3].items,ownedByCurrent.items);
  assert.deepEqual(doc.pages[4],independent);
  assert.deepEqual(doc.pages[5],otherPage);
  assert.deepEqual(doc.entries[1],other);
  checkDocument(doc);
});

test('메들리의 두 곡을 차례로 교체해도 공통 지시와 송폼은 악보집에 남는다',()=>{
  let doc=newService();
  const first=createEntry('첫째','first'),second=createEntry('둘째','second');
  const nextFirst=createEntry('첫째','first-new',first.songId),nextSecond=createEntry('둘째','second-new',second.songId);
  const sizes=Array.from({length:3},()=>({width:200,height:300}));
  const [withMark,withForm,withoutCommon]=sourcePages(first,sizes);
  const secondPages=sourcePages(second,sizes);
  const common={id:'common',kind:'text',x:10,y:40,text:'두 곡을 연결'};
  const secondMark={id:'second-mark',kind:'text',x:15,y:50,parentId:secondPages[0].items[0].id,text:'두 번째 곡'};
  doc.entries=[first,second];
  doc.pages=[withMark,withForm,withoutCommon];
  for(const [index,page] of doc.pages.entries())page.items.push(secondPages[index].items[0]);
  withMark.items.push(common,secondMark);
  withMark.entryId=second.id;
  withForm.form='A → B';

  replaceEntryVersion(doc,first.id,{id:nextFirst.versionId,entry:nextFirst,pages:[]});
  doc=JSON.parse(JSON.stringify(doc));

  assert.equal(doc.pages[0].entryId,second.id);
  const extracted=extractPages(doc,second.id);
  assert.deepEqual(extracted[0].items.map(item=>item.id),[secondPages[0].items[0].id,secondMark.id]);
  assert.equal(extracted[1].form,'');
  assert.deepEqual(extractPages({...doc,pages:[{...doc.pages[0],items:[common]}]},second.id),[]);

  replaceEntryVersion(doc,second.id,{id:nextSecond.versionId,entry:nextSecond,pages:[]});

  assert.deepEqual(doc.pages.map(page=>page.id),[withMark.id,withForm.id]);
  assert.deepEqual(doc.pages[0].items,[common]);
  assert.equal(doc.pages[0].entryId,undefined);
  assert.deepEqual(doc.pages[1].items,[]);
  assert.equal(doc.pages[1].form,'A → B');
  assert.deepEqual(extractPages({...doc,entries:[doc.entries[0]]},first.id),[]);
  checkDocument(doc);
});

test('단일곡에서 이전 버전에 속하던 무소유 가사 장을 교체한다',()=>{
  const doc=newService();
  const current=createEntry('곡','old'),incoming=createEntry('곡','new',current.songId);
  const cover=createCover(doc);
  const oldLyrics={...emptyPage(),items:[{id:'old-lyrics',kind:'text',x:10,y:20,text:'이전 가사'}]};
  const nextLyrics={...emptyPage(),items:[{id:'next-lyrics',kind:'text',x:10,y:20,text:'새 가사'}]};
  doc.entries=[current];
  doc.pages=[cover,oldLyrics];
  assert.deepEqual(extractPages(doc,current.id),[oldLyrics]);

  const replacement=replaceEntryVersion(doc,current.id,{id:incoming.versionId,entry:incoming,pages:[nextLyrics]});

  assert.deepEqual(doc.pages.map(page=>page.id),[cover.id,replacement]);
  assert.deepEqual(extractPages(doc,current.id).flatMap(page=>page.items.map(item=>item.text)),['새 가사']);
});

test('악보가 없던 곡은 곡 순서에서 뒤따르는 첫 악보 앞에 새 장을 놓는다',()=>{
  const doc=newService();
  const current=createEntry('첫째','old'),empty=createEntry('둘째','empty'),next=createEntry('셋째','next');
  const incoming=createEntry('첫째','new',current.songId);
  const cover=createCover(doc),independent=emptyPage();
  const [coverScore]=sourcePages(current,[{width:200,height:300}]);
  const [nextPage,nextCover]=sourcePages(next,[{width:200,height:300},{width:200,height:300}]);
  cover.items.push(nextCover.items[0]);
  const coverContents=structuredClone(cover.items);
  cover.items.push(coverScore.items[0],{id:'cover-mark',kind:'text',parentId:coverScore.items[0].id,x:10,y:20,text:'교체'});
  const [replacement]=sourcePages(incoming,[{width:200,height:300}]);
  doc.entries=[current,empty,next];
  doc.pages=[cover,independent,nextPage];

  const newPageId=replaceEntryVersion(doc,current.id,{id:incoming.versionId,entry:incoming,pages:[replacement]});

  assert.deepEqual(doc.pages.map(page=>page.id),[cover.id,independent.id,newPageId,nextPage.id]);
  assert.deepEqual(doc.pages[0].items,coverContents);
  assert.equal(doc.pages[0].kind,'cover');
  checkDocument(doc);
});

test('0장 버전에도 곡을 유지하고 뒤따르는 곡의 악보가 없으면 새 장을 끝에 넣는다',()=>{
  const doc=newService();
  const current=createEntry('앞 곡','old'),other=createEntry('마지막 곡','other');
  const empty=createEntry('앞 곡','empty',current.songId),incoming=createEntry('앞 곡','new',current.songId);
  const independent=emptyPage(),lyrics={...emptyPage(),entryId:current.id,items:[{id:'old-lyrics',kind:'text',x:10,y:50,text:'이전 가사'}]};
  const [replacement]=sourcePages(incoming,[{width:200,height:300}]);
  doc.entries=[current,other];
  doc.pages=[lyrics,independent];

  assert.equal(replaceEntryVersion(doc,current.id,{id:empty.versionId,entry:empty,pages:[]}),undefined);
  assert.deepEqual(doc.entries.map(entry=>entry.versionId),[empty.versionId,other.versionId]);
  assert.deepEqual(doc.pages,[independent]);
  const newPageId=replaceEntryVersion(doc,current.id,{id:incoming.versionId,entry:incoming,pages:[replacement]});

  assert.deepEqual(doc.pages.map(page=>page.id),[independent.id,newPageId]);
  checkDocument(doc);
});

test('현재 저장본을 다시 선택하거나 다른 곡의 버전을 요청해도 문서가 바뀌지 않는다',()=>{
  const doc=newService();
  const current=createEntry('곡','old'),other=createEntry('곡','other');
  doc.entries=[current];
  doc.pages=sourcePages(current,[{width:200,height:300}]);
  const initial=structuredClone(doc);
  const selected={id:current.versionId,entry:current,pages:[]};

  assert.equal(replaceEntryVersion(doc,current.id,selected),undefined);
  assert.equal(replaceEntryVersion(doc,'missing',selected),undefined);
  assert.throws(()=>replaceEntryVersion(doc,current.id,{id:other.versionId,entry:other,pages:[]}));
  assert.deepEqual(doc,initial);
});

test('개별 송폼과 곡 전체 송폼을 구분한다',()=>{
  const d=newService(), e=createEntry('곡','blob'), other=createEntry('다른 곡','blob2');
  d.pages=[...sourcePages(e,[{width:20,height:30},{width:20,height:30}]),...sourcePages(other,[{width:20,height:30}])];
  applyForm(d,d.pages[0],e.id,'A → B',true);
  applyForm(d,d.pages[1],e.id,'C',false);
  assert.deepEqual(d.pages.map(p=>p.form),['A → B','C','']);
});

test('악보집 여백은 절대 mm 값을 네 변에 같게 두고 내용 비율을 보존한다', async()=>{
  const {bookPageLayout,A4}=await import('../domain/geometry.mjs');
  const normal=bookPageLayout(0);
  assert.deepEqual(normal,{scale:1,x:0,y:0,height:A4.height});
  const {x,y,scale,height}=bookPageLayout(12.5);
  assert.ok(Math.abs(x-12.5*72/25.4)<1e-9);
  assert.ok(Math.abs((A4.width-2*x)/A4.width-scale)<1e-9);
  assert.equal(y,x,'위 여백은 좌우와 같다');
  assert.ok(Math.abs(A4.height-(y+height*scale)-x)<1e-9,'아래 여백도 좌우와 같다');
  assert.ok(height>A4.height,'논리 페이지는 세로로 늘어난다');
  for(const invalid of [-1,61,Infinity,NaN])assert.throws(()=>bookPageLayout(invalid),/여백/);
});

test('여백으로 늘어난 논리 높이를 송폼 배치·악보 기본 배치·붙여 넣기 위치에 쓴다', async()=>{
  const {bookPageLayout,A4,usableArea,clampHeaderLayout,alignHeaderLayout}=await import('../domain/geometry.mjs');
  const {defaultPlacement,fitDefaultScoreBelowHeader,preparePageInsertion}=document;
  const {height}=bookPageLayout(10);
  assert.deepEqual(usableArea(null,height),{top:0,bottom:height});
  assert.deepEqual(usableArea({top:28,bottom:60},height),{top:60,bottom:height});
  assert.equal(clampHeaderLayout({x:0,y:5000,w:200},height).y,height-18);
  assert.equal(clampHeaderLayout({x:0,y:5000,w:200}).y,A4.height-18);
  assert.equal(alignHeaderLayout({x:0,y:28,w:200},40,'bottom',height).y,height-40);
  const tall=defaultPlacement(600,848,60,height),normal=defaultPlacement(600,848,60);
  assert.ok(tall.h>normal.h,'늘어난 높이만큼 악보를 크게 맞춘다');
  assert.ok(Math.abs(tall.y+tall.h/2-(60+(height-48))/2)<1e-9,'송폼 아래 영역의 가운데에 둔다');
  // 이전 A4 높이 기준의 기본 배치도 기본 배치로 보고 새 높이에 맞춘다.
  const entry=createEntry('곡','asset');
  const [legacy]=sourcePages(entry,[{width:600,height:848}]);
  fitDefaultScoreBelowHeader(legacy,{top:60,bottom:height},height);
  assert.deepEqual(Object.fromEntries(['x','y','w','h'].map(key=>[key,legacy.items[0][key]])),defaultPlacement(600,848,60,height));
  // 여백을 바꾸면 이전 높이의 기본 배치를 새 높이로 옮긴다.
  const wider=bookPageLayout(20).height;
  fitDefaultScoreBelowHeader(legacy,{top:60,bottom:wider},wider,height);
  assert.deepEqual(Object.fromEntries(['x','y','w','h'].map(key=>[key,legacy.items[0][key]])),defaultPlacement(600,848,60,wider));
  // 사용자가 옮긴 악보는 그대로 둔다.
  legacy.items[0].y+=30;
  const moved={...legacy.items[0]};
  fitDefaultScoreBelowHeader(legacy,{top:60,bottom:height},height,wider);
  assert.deepEqual(legacy.items[0],moved);
  const target={...emptyPage(),items:[]};
  const {items}=preparePageInsertion(target,entry.id,[{assetId:'asset',sizes:[{width:600,height:848}]}],{x:300,y:height},height);
  assert.ok(Math.abs(items[0].y+items[0].h-height)<1e-9,'아래 끝까지 붙여 넣을 수 있다');
});

test('여백 악보집에서 A4 아래로 넘친 곡 페이지는 버전으로 꺼낼 때 위로 올린다',()=>{
  const doc={...newService(),marginMm:30},entry=createEntry('곡','asset');
  doc.entries.push(entry);
  const [page]=sourcePages(entry,[{width:600,height:848}]);
  Object.assign(page.items[0],{y:200,h:700});
  page.items.push({id:'note',kind:'text',parentId:null,x:40,y:120,text:'메모',size:16});
  doc.pages.push(page);
  const [extracted]=extractPages(doc,entry.id);
  const lift=900-841.89;
  assert.ok(Math.abs(extracted.items[0].y-(200-lift))<1e-9);
  assert.ok(Math.abs(extracted.items[1].y-(120-lift))<1e-9);
  assert.equal(page.items[0].y,200,'악보집 페이지는 바꾸지 않는다');
});

test('곡 페이지가 붙인 버전 그대로인지 비교해 마킹·송폼 수정을 찾는다',()=>{
  const doc=newService();
  const asset='asset-a',entry=createEntry('비교 곡',asset);
  const pages=sourcePages(entry,[{width:400,height:600},{width:400,height:600}]);
  pages[0].items.push({id:'mark',kind:'highlight',parentId:pages[0].items[0].id,points:[[0.1,0.2],[0.4,0.2]],color:'#fff000',size:14,opacity:.4});
  const version={id:'v1',entry:{...entry,versionId:'v1'},pages};
  const attached=attachVersion(doc,version);
  const second=createEntry('다른 곡','asset-b');
  const other=attachVersion(doc,{id:'v2',entry:{...second,versionId:'v2'},pages:sourcePages(second,[{width:400,height:600}])});
  assert.equal(document.entryMatchesVersion(doc,attached.id,version),true,'붙인 직후에는 같습니다.');
  const page=doc.pages.find(item=>item.items.some(score=>score.entryId===attached.id));
  page.items.push({id:'pen',kind:'pen',parentId:page.items[0].id,points:[[0.2,0.2],[0.3,0.3]],color:'#000000',size:2});
  assert.equal(document.entryMatchesVersion(doc,attached.id,version),false,'마킹을 더하면 다릅니다.');
  page.items.pop();
  page.form='A → B';
  assert.equal(document.entryMatchesVersion(doc,attached.id,version),false,'송폼을 바꾸면 다릅니다.');
  page.form=version.pages[0].form;
  doc.pages.find(item=>item.items.some(score=>score.entryId===other.id)).form='다른 곡만 수정';
  assert.equal(document.entryMatchesVersion(doc,attached.id,version),true,'다른 곡의 수정은 영향을 주지 않습니다.');
});

test('페이지 본문이 없는 이력 버전 요약과는 같다고 판정하지 않는다',()=>{
  const doc=newService(),entry=createEntry('이력 곡','asset-a');
  const version={id:'v1',entry:{...entry,versionId:'v1'},pages:sourcePages(entry,[{width:400,height:600}])};
  const attached=attachVersion(doc,version);
  assert.equal(document.entryMatchesVersion(doc,attached.id,{id:'v1',entry:version.entry,pageCount:1,summary:true}),false);
});

// 비균등하게 늘리고 회전한 악보에 편집기 변환 경로가 만든 scoreSpace 마킹을 붙인 문서
function scoreSpaceDocument() {
  const doc=newService(),entry=createEntry('곡','asset');
  const [page]=sourcePages(entry,[{width:200,height:300}]);
  const score={...page.items[0],w:page.items[0].w*1.5,angle:90};
  const legacy=[
    {id:'legacy-mask',kind:'mask',parentId:score.id,anchor:{x:40,y:50},x:-5,y:-4,w:20,h:12},
    {id:'legacy-stroke',kind:'highlight',parentId:score.id,anchor:{x:30,y:40},points:[[0,0],[12,-3],[25,6]],size:9,color:'#ffeb3b',opacity:0.4},
    {id:'legacy-segment',kind:'highlight',parentId:score.id,anchor:{x:30,y:40},x:2,y:3,w:20,h:0,size:9},
  ].map(item=>toScoreSpace(score,item));
  const linked=[
    {id:'free-mask',kind:'mask',parentId:null,x:150,y:300,w:30,h:20},
    {id:'free-highlight',kind:'highlight',parentId:null,points:[[150,300],[190,310]],size:8},
  ].map(item=>switchParent(item,null,score));
  page.items=[score,...legacy,...linked];
  doc.entries=[entry];
  doc.pages=[page];
  return doc;
}

test('편집기가 만든 scoreSpace 가림·형광펜은 문서 검증을 통과한다',()=>{
  const doc=scoreSpaceDocument();
  const marks=doc.pages[0].items.slice(1);
  assert.equal(marks.length,5);
  assert.ok(marks.every(item=>item.scoreSpace===true));
  assert.doesNotThrow(()=>checkDocument(doc));
});

test('scoreSpace는 true이고 가림·형광펜에만 허용한다',()=>{
  const message='마킹의 종류, 좌표 또는 스타일을 확인해 주세요.';
  const base={anchor:{x:40,y:50},x:0,y:0};
  // 문서마다 악보 id가 새로 만들어지므로 같은 문서의 악보에 붙인다.
  const attach=item=>{
    const doc=scoreSpaceDocument();
    doc.pages[0].items.push({...item,parentId:doc.pages[0].items[0].id});
    return doc;
  };
  assert.throws(()=>checkDocument(attach({...base,id:'text',kind:'text',text:'가사',scoreSpace:true})),{message});
  assert.throws(()=>checkDocument(attach({...base,id:'part',kind:'part',text:'V1',notation:'sections',stampStyle:'outline',scoreSpace:true})),{message});
  assert.throws(()=>checkDocument(attach({...base,id:'pen',kind:'pen',points:[[0,0],[10,0]],size:2,scoreSpace:true})),{message});
  assert.throws(()=>checkDocument(attach({...base,id:'mask',kind:'mask',w:10,h:10,scoreSpace:'yes'})),{message});
  assert.throws(()=>checkDocument(attach({...base,id:'mask',kind:'mask',w:10,h:10,scoreSpace:false})),{message});
  assert.doesNotThrow(()=>checkDocument(attach({...base,id:'mask',kind:'mask',w:10,h:10,scoreSpace:true})));
});

test('숫자 영역은 기존 defaultPlacement 결과와 같다',()=>{
  assert.deepEqual(document.defaultPlacement(100,140,85),document.defaultPlacement(100,140,{top:85,bottom:841.89}));
});

test('위쪽 사용 가능 영역에서는 그 안 가운데에 놓는다',()=>{
  const placed=document.defaultPlacement(100,100,{top:0,bottom:600});
  assert.ok(placed.y>=48);
  assert.ok(placed.y+placed.h<=600+1e-9);
});

test('위쪽 영역으로 재맞춤하면 defaultHeaderBottom에 영역을 저장하고 아래쪽이면 숫자로 저장한다',()=>{
  const [p]=sourcePages(createEntry('곡','원본'),[{width:600,height:1000}]);
  fitDefaultScoreBelowHeader(p,{top:0,bottom:600});
  assert.deepEqual(p.defaultHeaderBottom,{top:0,bottom:600});
  assert.ok(p.items[0].y+p.items[0].h<=600+1e-9);
  fitDefaultScoreBelowHeader(p,{top:85,bottom:841.89});
  assert.equal(p.defaultHeaderBottom,85);
  assert.ok(p.items[0].y>=85-1e-8);
});

function headerBook() {
  const doc=newService();
  doc.pages=[createCover(doc),emptyPage(),emptyPage(),{...emptyPage(),headerCustom:true}];
  return doc;
}
const bookStyles={form:{font:'나눔명조',size:22,color:'#102030'},key:{font:'나눔고딕 굵게',size:14,color:'#111111'}};

test('공통 블록을 바꾸면 표지와 예외 페이지를 뺀 모든 페이지에 기록한다',()=>{
  const doc=headerBook();
  const changed=document.setBookHeader(doc,doc.pages[1],{styles:bookStyles,layout:{x:40,y:500,w:300}});
  assert.equal(changed.length,2);
  for(const page of [doc.pages[1],doc.pages[2]]){
    assert.deepEqual(page.headerLayout,{x:40,y:500,w:300});
    assert.deepEqual(page.headerStyles,bookStyles);
  }
  assert.equal(doc.pages[0].headerLayout,undefined);
  assert.equal(doc.pages[3].headerLayout,undefined);
  assert.deepEqual(doc.header,{styles:bookStyles,layout:{x:40,y:500,w:300}});
});

test('처음 공통값을 정할 때 서식이 다른 기존 페이지는 예외로 남긴다',()=>{
  const doc=newService();
  doc.pages=[emptyPage(),{...emptyPage(),headerStyles:{form:{size:30}}}];
  document.setBookHeader(doc,doc.pages[0],{styles:bookStyles,layout:{x:24,y:28,w:300}});
  assert.equal(doc.pages[1].headerCustom,true);
  assert.equal(doc.pages[1].headerStyles.form.size,30);
  assert.equal(doc.pages[0].headerCustom,undefined);
  assert.deepEqual(doc.pages[0].headerLayout,{x:24,y:28,w:300});
});

test('예외를 끄면 공통값으로 돌아가고 켜면 이 페이지에만 기록한다',()=>{
  const doc=headerBook();
  document.setBookHeader(doc,doc.pages[1],{styles:bookStyles,layout:{x:40,y:500,w:300}});
  const page=doc.pages[2];
  document.setHeaderCustom(doc,page,true);
  document.setPageHeader(page,{styles:bookStyles,layout:{x:10,y:10,w:200}});
  assert.equal(page.headerCustom,true);
  assert.deepEqual(page.headerLayout,{x:10,y:10,w:200});
  assert.deepEqual(doc.pages[1].headerLayout,{x:40,y:500,w:300});
  document.setHeaderCustom(doc,page,false);
  assert.deepEqual(page.headerLayout,doc.header.layout);
  assert.equal(page.headerCustom,undefined);
});

test('applyBookHeader는 공통값이 없거나 표지면 아무것도 바꾸지 않는다',()=>{
  const doc=newService(),page=emptyPage(),before=structuredClone(page);
  assert.equal(document.applyBookHeader(doc,page),false);
  assert.deepEqual(page,before);
  doc.header={styles:bookStyles,layout:{x:40,y:500,w:300}};
  const cover=createCover(doc);
  assert.equal(document.applyBookHeader(doc,cover),false);
  assert.equal(document.applyBookHeader(doc,page),true);
  assert.deepEqual(page.headerLayout,{x:40,y:500,w:300});
});

test('버전 비교는 정규화 콜백을 적용하고 headerCustom을 무시한다',()=>{
  const doc=newService(),entry=createEntry('곡','asset');
  const pages=sourcePages(entry,[{width:400,height:600}]);
  pages[0].form='1절';
  const version={id:'v1',entry:{...entry,versionId:'v1'},pages};
  const attached=attachVersion(doc,version);
  doc.header={styles:bookStyles,layout:{x:40,y:500,w:300}};
  for(const page of doc.pages)document.applyBookHeader(doc,page);
  assert.equal(document.entryMatchesVersion(doc,attached.id,version),false);
  assert.equal(document.entryMatchesVersion(doc,attached.id,version,page=>document.applyBookHeader(doc,page)),true);
  doc.pages[0].headerCustom=true;
  assert.equal(document.entryMatchesVersion(doc,attached.id,version,page=>document.applyBookHeader(doc,page)),true);
  assert.equal(version.pages[0].headerLayout,undefined,'버전 원본은 바꾸지 않는다');
});

test('extractPages는 headerCustom을 저장하지 않는다',()=>{
  const doc=newService(),entry=createEntry('곡','asset');
  attachVersion(doc,{id:'v1',entry:{...entry,versionId:'v1'},pages:sourcePages(entry,[{width:400,height:600}])});
  doc.pages[0].headerCustom=true;
  const [page]=extractPages(doc,doc.entries[0].id);
  assert.equal(Object.hasOwn(page,'headerCustom'),false);
  assert.equal(doc.pages[0].headerCustom,true);
});

test('checkDocument는 잘못된 송폼·키 블록과 예외 표시를 거부한다',()=>{
  const valid=newService();
  valid.pages=[{...emptyPage(),headerLayout:{x:0,y:0,w:200},headerCustom:true}];
  valid.header={styles:bookStyles,layout:{x:0,y:0,w:200}};
  checkDocument(valid);
  for(const page of [{headerLayout:{x:0,y:0,w:0}},{headerLayout:{x:Number.NaN,y:0,w:10}},{headerCustom:'yes'}]){
    const doc=newService();doc.pages=[{...emptyPage(),...page}];
    assert.throws(()=>checkDocument(doc),/송폼·키 위치/);
  }
  const doc=newService();doc.header={styles:bookStyles,layout:{x:0,y:0,w:-1}};
  assert.throws(()=>checkDocument(doc),/송폼·키 위치/);
});

test('송폼이 아주 긴 기존 문서의 기본 배치는 이전 식과 같다',()=>{
  // 이전 식: top=max(48,min(hb,MAX_HEADER_BOTTOM)), 영역 높이=A4.height-top-48
  const top=720,areaHeight=841.89-top-48,scale=Math.min((595.28-48)/100,areaHeight/100);
  const w=100*scale,h=100*scale;
  assert.deepEqual(document.defaultPlacement(100,100,720),{x:(595.28-w)/2,y:top+(areaHeight-h)/2,w,h});
});

test('송폼·키 편집 이력 복원은 서식·블록·예외만 되돌리고 악보와 글자는 그대로 둔다',()=>{
  const doc=headerBook();
  const state=document.headerState(doc);
  const page=doc.pages[1];
  document.setBookHeader(doc,page,{styles:bookStyles,layout:{x:40,y:500,w:300}});
  page.form='길어진 송폼';
  page.items=[{id:'moved',kind:'text',x:1,y:2,text:'가'}];
  const restored=document.restoreHeaderState(doc,state);
  assert.equal(doc.header,undefined);
  assert.equal(page.headerLayout,undefined);
  assert.equal(page.headerStyles,undefined);
  assert.equal(page.form,'길어진 송폼');
  assert.deepEqual(page.items,[{id:'moved',kind:'text',x:1,y:2,text:'가'}]);
  assert.ok(restored.includes(page));
  assert.equal(doc.pages[3].headerCustom,true);
});

test('텍스트 마킹의 글자 정렬은 left·center·right만 허용한다',()=>{
  const message='마킹의 종류, 좌표 또는 스타일을 확인해 주세요.';
  const withText=align=>{
    const doc=scoreSpaceDocument();
    doc.pages[0].items.push({id:'text',kind:'text',x:0,y:0,text:'가사',align});
    return doc;
  };
  for(const align of ['left','center','right'])assert.doesNotThrow(()=>checkDocument(withText(align)));
  assert.throws(()=>checkDocument(withText('justify')),{message});
});

test('텍스트 마킹의 formats는 형태가 맞으면 범위가 어긋나도 열고, 형태가 틀리면 거절한다',()=>{
  const message='마킹의 종류, 좌표 또는 스타일을 확인해 주세요.';
  const withFormats=(formats,text='가사 한줄')=>{
    const doc=scoreSpaceDocument();
    doc.pages[0].items.push({id:'text',kind:'text',x:0,y:0,text,formats});
    return doc;
  };
  // 이전 앱이 글자만 고쳐 범위가 글자 길이를 넘거나 겹쳐도 문서 전체를 못 열게 하지 않는다. 그리기·편집이 범위를 잘라 쓴다.
  for(const ok of [undefined,[],[{from:0,to:2,bold:true}],[{from:0,to:2,bold:true},{from:2,to:5,italic:true,bold:true}],[{from:0,to:5}],
    [{from:0,to:0,bold:true}],[{from:-1,to:2,bold:true}],[{from:0,to:60,bold:true}],[{from:2,to:4,bold:true},{from:0,to:1,bold:true}],[{from:0,to:3,bold:true},{from:2,to:4,bold:true}]])
    assert.doesNotThrow(()=>checkDocument(withFormats(ok)),JSON.stringify(ok));
  for(const bad of ['bold',{},[null],[{from:1.5,to:3,bold:true}],[{from:0,bold:true}],[{from:0,to:2,bold:'yes'}],[{from:0,to:2,italic:false}]])
    assert.throws(()=>checkDocument(withFormats(bad)),{message},JSON.stringify(bad));
});

test('텍스트 마킹의 width는 양수일 때만, boxStroke·boxFill은 색 형식일 때만 허용한다',()=>{
  const message='마킹의 종류, 좌표 또는 스타일을 확인해 주세요.';
  const withText=extra=>{
    const doc=scoreSpaceDocument();
    doc.pages[0].items.push({id:'text',kind:'text',x:0,y:0,text:'가사',...extra});
    return doc;
  };
  for(const ok of [{},{width:null},{width:120},{width:0.5},{boxStroke:'#111'},{boxFill:'#FFF000'},{boxStroke:'#111111',boxFill:'#ffffff',width:40},{height:null},{height:30},{valign:null},{valign:'top'},{valign:'middle',height:40},{valign:'bottom'}])
    assert.doesNotThrow(()=>checkDocument(withText(ok)),JSON.stringify(ok));
  for(const bad of [{width:0},{width:-5},{width:Infinity},{width:'40'},{boxStroke:'red'},{boxFill:'#12'},{boxFill:7},{boxStroke:''},{height:0},{height:-1},{height:'3'},{height:Infinity},{valign:'center'},{valign:''},{valign:1}])
    assert.throws(()=>checkDocument(withText(bad)),{message},JSON.stringify(bad));
});

test('sortFilesByName은 파일 이름을 숫자 크기 순으로 정렬하고 원래 배열은 두지 않는다',()=>{
  const files=[{name:'곡 10.pdf'},{name:'곡 2.pdf'},{name:'곡 1.png'}];
  assert.deepEqual(document.sortFilesByName(files).map(file=>file.name),['곡 1.png','곡 2.pdf','곡 10.pdf']);
  assert.equal(files[0].name,'곡 10.pdf');
});

test('combinedSourcePages는 첫 파일을 기준 원본으로, 나머지 파일을 같은 곡의 페이지로 잇는다',()=>{
  const entry=createEntry('합친 곡','first');
  const pages=document.combinedSourcePages(entry,[
    {assetId:'first',sizes:[{width:100,height:140},{width:100,height:140}]},
    {assetId:'second',sizes:[{width:200,height:280}]},
  ]);
  assert.deepEqual(pages.map(page=>page.items[0].assetId),['first','first','second']);
  assert.ok(pages.every(page=>page.items[0].entryId===entry.id));
  assert.deepEqual(pages.map(page=>page.items[0].sourcePage),[0,1,0]);
  const doc={...newService(),entries:[entry],pages};
  assert.doesNotThrow(()=>checkDocument(doc));
  assert.equal(extractPages(doc,entry.id).length,3);
});
