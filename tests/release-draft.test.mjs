import assert from 'node:assert/strict';
import test from 'node:test';
import {createGh,prepareDraft} from '../scripts/release-draft.mjs';

const tag='v0.2.0';
const files=['ScoreFolio-Setup-0.2.0.exe','ScoreFolio-Setup-0.2.0.exe.blockmap','latest.yml'];
const digest=async name=>'sha256:'+name;
const complete=await Promise.all(files.map(async name=>({name,state:'uploaded',digest:await digest(name)})));

function setup(release){
  const calls=[];
  function gh(args){
    calls.push(args);
    if(args[0]==='api')return release&&JSON.stringify(release);
  }
  return {calls, run:()=>prepareDraft(tag,gh,digest)};
}

test('새 태그는 세 파일과 함께 초안을 만들고 기존 태그를 확인한다',async()=>{
  const {calls,run}=setup(null);
  await run();
  assert.deepEqual(calls.at(-1),['release','create',tag,...files.map(name=>'release/'+name),'--draft','--verify-tag','--generate-notes','--title','ScoreFolio '+tag]);
});

test('완성된 초안은 그대로 두고 이미 공개한 릴리스는 건너뛰고 성공으로 끝난다', async()=>{
  const done=setup({draft:true,assets:complete});
  await done.run();
  assert.equal(done.calls.length,1);
  assert.match(done.calls[0][1],/^repos\/.+\/releases\/tags\/v0\.2\.0$/);
  const published=setup({draft:false,assets:complete});
  assert.deepEqual(await published.run(),{skipped:true});
  assert.equal(published.calls.length,1);
});

test('부분 초안은 같은 빌드의 누락 파일만 올리고 다른 빌드와 섞지 않는다', async()=>{
  const partial=setup({draft:true,assets:[complete[0]]});
  await partial.run();
  assert.deepEqual(partial.calls.at(-1),['release','upload',tag,...files.slice(1).map(name=>'release/'+name)]);
  for(const change of [{digest:'sha256:other'},{state:'starter'}]){
    const invalid=setup({draft:true,assets:[{...complete[0],...change}]});
    await assert.rejects(invalid.run());
    assert.equal(invalid.calls.length,1);
  }
});

test('부분 초안이 게시되거나 조회가 실패하면 파일을 올리지 않는다', async()=>{
  let views=0;
  const changed=args=>{
    assert.equal(args[0],'api');
    return JSON.stringify({draft:++views===1,assets:[]});
  };
  await assert.rejects(prepareDraft(tag,changed,digest));
  assert.equal(views,2);
  await assert.rejects(prepareDraft(tag,()=>{throw new Error('연결 실패');},digest),/연결 실패/);
});

test('릴리스가 없음은 오류 문구가 아니라 HTTP 404 상태로 판정한다',()=>{
  const spawn=(status,stdout,stderr)=>()=>({status,stdout,stderr});
  const body='{"draft":true}';
  const api=['api','repos/o/r/releases/tags/'+tag,'--include'];
  assert.equal(createGh(spawn(1,'HTTP/2.0 404 Not Found\r\n\r\n{}','다른 언어의 임의 문구'))(api),null);
  assert.equal(createGh(spawn(0,'HTTP/2.0 200 OK\r\nContent-Type: x\r\n\r\n'+body,''))(api),body);
  assert.throws(()=>createGh(spawn(1,'HTTP/2.0 500 Server Error\r\n\r\n{}','release not found'))(api),/release not found/);
  assert.throws(()=>createGh(spawn(1,'','연결 실패'))(api),/연결 실패/);
});
