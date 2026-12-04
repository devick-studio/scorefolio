import assert from 'node:assert/strict';
import test from 'node:test';
import {createGh,prepareDraft,responseBody,runDraft} from '../scripts/release-draft.mjs';

const tag='v0.2.0';
const files=['ScoreFolio-Setup-0.2.0.exe','ScoreFolio-Setup-0.2.0.exe.blockmap','latest.yml'];
const digest=async name=>'sha256:'+name;
const complete=await Promise.all(files.map(async name=>({name,state:'uploaded',digest:await digest(name)})));
const isTagLookup=args=>args[1].endsWith('/releases/tags/'+tag);
const isMutation=call=>call[0]==='release';

// GitHub 동작 모사: 태그 조회는 공개 릴리스만 찾고 초안은 404이며, 목록에는 초안도 나온다.
function setup(release,extra=[]){
  const calls=[];
  function gh(args){
    calls.push(args);
    if(args[0]!=='api')return;
    if(isTagLookup(args))return release&&!release.draft?JSON.stringify(release):null;
    return [...extra,...(release?[release]:[])].map(item=>JSON.stringify({tag_name:tag,...item})).join('\n');
  }
  return {calls, run:()=>prepareDraft(tag,gh,digest)};
}

test('어디에도 없는 태그는 세 파일과 함께 초안을 만든다',async()=>{
  const {calls,run}=setup(null);
  await run();
  assert.deepEqual(calls.at(-1),['release','create',tag,...files.map(name=>'release/'+name),'--draft','--verify-tag','--generate-notes','--title','ScoreFolio '+tag]);
});

test('완성된 초안은 그대로 두고 이미 공개한 릴리스는 건너뛰고 성공으로 끝난다', async()=>{
  const done=setup({draft:true,assets:complete});
  await done.run();
  assert.equal(done.calls.some(isMutation),false);
  const published=setup({draft:false,assets:complete});
  assert.deepEqual(await published.run(),{skipped:true});
  assert.equal(published.calls.some(isMutation),false);
});

test('이미 있는 부분 초안은 새로 만들지 않고 누락 파일만 이어서 올린다', async()=>{
  const partial=setup({draft:true,assets:[complete[0]]});
  await partial.run();
  assert.equal(partial.calls.some(call=>call[1]==='create'),false);
  assert.deepEqual(partial.calls.at(-1),['release','upload',tag,...files.slice(1).map(name=>'release/'+name)]);
});

test('초안 자산의 디지스트나 상태가 다르면 다른 빌드와 섞지 않는다', async()=>{
  for(const change of [{digest:'sha256:other'},{state:'starter'}]){
    const invalid=setup({draft:true,assets:[{...complete[0],...change}]});
    await assert.rejects(invalid.run());
    assert.equal(invalid.calls.some(isMutation),false);
  }
});

test('같은 태그의 초안이 여러 개면 추측하지 않고 실패한다',async()=>{
  const dup=setup({draft:true,assets:[]},[{draft:true,assets:[]}]);
  await assert.rejects(dup.run(),/초안이 2개/);
  assert.equal(dup.calls.some(isMutation),false);
});

test('부분 초안이 게시되거나 조회가 실패하면 파일을 올리지 않는다', async()=>{
  let lists=0;
  const changed=args=>{
    assert.equal(args[0],'api');
    if(isTagLookup(args))return null;
    return JSON.stringify({tag_name:tag,draft:++lists===1,assets:[]});
  };
  await assert.rejects(prepareDraft(tag,changed,digest));
  assert.equal(lists,2);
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

test('빈 줄로 나뉘지 않은 --include 응답은 명시적 오류로 끝난다',()=>{
  assert.throws(()=>responseBody('HTTP/2.0 200 OK\n{"a":1}'),{message:'GitHub CLI 응답 형식을 확인할 수 없습니다.'});
  assert.equal(responseBody('HTTP/2.0 200 OK\r\nX-A: b\r\n\r\n{"a":1}\n'),'{"a":1}');
});
test('공개한 릴리스를 건너뛰면 그 사실을 로그로 남긴다',async()=>{
  const logs=[];
  await runDraft(tag,{prepare:async()=>({skipped:true}),log:m=>logs.push(m)});
  assert.deepEqual(logs,['이미 공개한 릴리스라 자산을 올리지 않았습니다: v0.2.0']);
  const quiet=[];
  await runDraft(tag,{prepare:async()=>undefined,log:m=>quiet.push(m)});
  assert.deepEqual(quiet,[]);
});
