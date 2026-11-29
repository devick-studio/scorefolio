import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareDraft} from '../scripts/release-draft.mjs';

const tag='v1.7.0';
const files=['ScoreFolio-Setup-1.7.0.exe','ScoreFolio-Setup-1.7.0.exe.blockmap','latest.yml'];
const digest=async name=>'sha256:'+name;
const complete=await Promise.all(files.map(async name=>({name,state:'uploaded',digest:await digest(name)})));

function setup(release){
  const calls=[];
  function gh(args){
    calls.push(args);
    if(args[1]==='view')return JSON.stringify(release);
  }
  return {calls, run:()=>prepareDraft(tag,gh,digest)};
}

test('새 태그는 세 파일과 함께 초안을 만들고 기존 태그를 확인한다',async()=>{
  const {calls,run}=setup(null);
  await run();
  assert.deepEqual(calls.at(-1),['release','create',tag,...files.map(name=>'release/'+name),'--draft','--verify-tag','--generate-notes','--title','ScoreFolio '+tag]);
});

test('완성된 초안은 그대로 두고 공개 릴리스 재실행을 거부한다', async()=>{
  const done=setup({isDraft:true,assets:complete});
  await done.run();
  assert.equal(done.calls.length,1);
  const published=setup({isDraft:false,assets:complete});
  await assert.rejects(published.run());
  assert.equal(published.calls.length,1);
});

test('부분 초안은 같은 빌드의 누락 파일만 올리고 다른 빌드와 섞지 않는다', async()=>{
  const partial=setup({isDraft:true,assets:[complete[0]]});
  await partial.run();
  assert.deepEqual(partial.calls.at(-1),['release','upload',tag,...files.slice(1).map(name=>'release/'+name)]);
  for(const change of [{digest:'sha256:other'},{state:'starter'}]){
    const invalid=setup({isDraft:true,assets:[{...complete[0],...change}]});
    await assert.rejects(invalid.run());
    assert.equal(invalid.calls.length,1);
  }
});

test('부분 초안이 게시되거나 조회가 실패하면 파일을 올리지 않는다', async()=>{
  let views=0;
  const changed=args=>{
    assert.equal(args[1],'view');
    return JSON.stringify({isDraft:++views===1,assets:[]});
  };
  await assert.rejects(prepareDraft(tag,changed,digest));
  assert.equal(views,2);
  await assert.rejects(prepareDraft(tag,()=>{throw new Error('연결 실패');},digest),/연결 실패/);
});
