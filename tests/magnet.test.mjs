import test from 'node:test';
import assert from 'node:assert/strict';
import {snapMove} from '../domain/magnet.mjs';

const rect=(left,top,w=40,h=20)=>({left,top,right:left+w,bottom:top+h});
const page={x:600,y:800};
const moving=rect(100,100);
const run=(x,options={})=>snapMove(moving,[],{x,y:100},page,options);

test('화면상 12px 안내, 6px 흡착, 10px까지 유지하고 축을 고정하거나 해제한다',()=>{
  for(const scale of [0.5,1,2]){
    const near=run(180-12/scale,{scale});
    assert.equal(near.guides.length,1);
    assert.equal(near.guides[0].value,300);
    assert.equal(near.x,180-12/scale);
    assert.equal(run(180-13/scale,{scale}).guides.length,0);
    const hit=run(180-6/scale,{scale});
    assert.equal(hit.x,180);
    assert.equal(run(180+10/scale,{scale,previous:hit}).x,180);
    assert.equal(run(180+11/scale,{scale,previous:hit}).x,180+11/scale);
    assert.equal(run(179,{scale,locked:'x'}).x,179);
    assert.equal(run(179,{scale,alt:true}).x,179);
    assert.equal(run(179,{scale,settings:{snap:false}}).guides.length,1);
    assert.equal(run(179,{scale,settings:{guides:false}}).guides.length,0);
  }
});

test('서로 다른 폭에서도 양쪽의 빈 거리를 맞추고 끝에서도 간격을 반복한다',()=>{
  const row=[rect(60,80,50),rect(210,80,60)];
  const move=(x,settings)=>snapMove(moving,row,{x,y:-20},page,{settings});
  assert.equal(move(43).x,40);
  assert.deepEqual(move(43).guides[0].gaps,[[110,140],[180,210]]);
  assert.equal(move(43,{spacing:false}).x,43);
  assert.equal(move(266).x,270);
  assert.equal(snapMove(moving,[rect(100,30),rect(100,210)],{x:0,y:23},page).y,20);
  assert.equal(snapMove(moving,row,{x:43,y:90},page).x,43);
});

test('대상별 해제, 가장 가까운 선과 양축 맞춤, 여백',()=>{
  assert.equal(run(-98).x,-100);
  assert.equal(run(-98,{settings:{edges:false}}).x,-98);
  const near=rect(284,392);
  const hit=snapMove(moving,[near],{x:183,y:291},page);
  assert.equal(hit.x,184);
  assert.equal(hit.y,290);
  assert.equal(snapMove(moving,[near],{x:183,y:291},page,{settings:{objects:false}}).x,180);
});
