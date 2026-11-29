import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePageInsertion,importOwner,pageAfterEditingItems} from '../domain/document.mjs';
const size={width:300,height:500};
test('기존 단독 곡의 마지막 악보를 지워도 파일을 다시 넣을 장의 소유권이 남는다',()=>{
  const page={id:'old',items:[{kind:'score',entryId:'song'},{kind:'text',text:'가사'}]};
  const blank=pageAfterEditingItems(page,page.items.slice(1));
  assert.equal(importOwner(blank,'other'),'song');
  const medley={...page,items:[...page.items,{kind:'score',entryId:'other'}]};
  assert.equal(importOwner(pageAfterEditingItems(medley,[]),'song'),undefined);
  assert.equal(importOwner(pageAfterEditingItems({...page,kind:'cover'},[]),'song'),undefined);
});
test('여러 원본의 첫 쪽은 현재 장, PDF 후속 장은 파일 순서로 배치한다',()=>{
  const page={id:'p',items:[{kind:'text',text:'기존 가사'}],form:'후렴'};
  const files=[{assetId:'a',sizes:[size,size,size]},{assetId:'b',sizes:[size]}];
  const {items,following}=preparePageInsertion(page,'song',files,{x:0,y:0});
  assert.deepEqual(items.map(x=>[x.entryId,x.assetId,x.sourcePage]),[['song','a',0],['song','b',0]]);
  assert.deepEqual(following.map(x=>x.items[0].sourcePage),[1,2]);
  assert.equal(items.every(x=>x.x>=0&&x.y>=0&&x.w<400),true);
  assert.notEqual(items[0].x,items[1].x);
  assert.equal(page.items.length,1);
  assert.equal(preparePageInsertion(page,undefined,files).items[0].entryId,undefined);
});
test('표지와 독립 장은 수록곡을 만들지 않고 메들리는 현재 곡에 삽입한다',()=>{
  const scores=[{kind:'score',entryId:'a'},{kind:'score',entryId:'b'}];
  assert.equal(importOwner({items:scores},'b'),'b');
  assert.equal(importOwner({kind:'cover',items:scores},'a'),undefined);
  assert.equal(importOwner({items:[],entryId:'a'},'b'),'a');
  assert.equal(importOwner({items:[]},'a'),undefined);
});
