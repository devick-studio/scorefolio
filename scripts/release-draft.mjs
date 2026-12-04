import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {pathToFileURL} from 'node:url';

// --include 출력에서 HTTP 헤더를 떼고 본문만 돌려준다. 빈 줄 구분이 없으면 본문을 짐작하지 않고 실패한다.
export function responseBody(stdout) {
  const boundary = stdout.search(/\r?\n\r?\n/);
  if (boundary === -1) throw new Error('GitHub CLI 응답 형식을 확인할 수 없습니다.');
  return stdout.slice(boundary).trim();
}

export function createGh(spawn = spawnSync) {
  return args => {
    const result = spawn('gh', args, {encoding:'utf8'});
    if (result.error) throw result.error;
    const stdout = result.stdout ?? '';
    // 지역화될 수 있는 오류 문장이 아니라 --include가 출력하는 HTTP 상태 줄로 릴리스 없음을 판정한다.
    if (result.status !== 0) {
      if (args[0] === 'api' && /^HTTP\/\S+ 404\b/.test(stdout)) return null;
      throw new Error(result.stderr.trim() || 'GitHub CLI 실행 실패');
    }
    if (!args.includes('--include')) return stdout;
    return responseBody(stdout);
  };
}

const gh = createGh();

async function artifactDigest(name) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream('release/'+name)) hash.update(bytes);
  return 'sha256:'+hash.digest('hex');
}

export async function prepareDraft(tag, command = gh, digest = artifactDigest) {
  const installer = `ScoreFolio-Setup-${tag.slice(1)}.exe`;
  const names = [installer, installer+'.blockmap', 'latest.yml'];
  const repo = 'repos/'+(process.env.GITHUB_REPOSITORY ?? '{owner}/{repo}');
  // 태그 조회 API는 공개된 릴리스만 돌려주고 초안은 404이므로, 없으면 초안이 보이는 목록에서 찾는다.
  // --jq는 페이지마다 적용되므로 릴리스마다 한 줄 JSON으로 받아 페이지 이어붙임 문제를 피한다.
  const view = () => {
    const published = command(['api',repo+'/releases/tags/'+tag,'--include']);
    if (published !== null) return JSON.parse(published);
    const listed = command(['api',repo+'/releases','--paginate','--jq','.[]|tojson']).split('\n').filter(Boolean).map(line=>JSON.parse(line)).filter(item=>item.tag_name === tag);
    if (listed.length > 1) throw new Error(`${tag} 태그의 릴리스 초안이 ${listed.length}개입니다. 중복 초안을 정리한 뒤 다시 실행하세요.`);
    return listed[0] ?? null;
  };
  const release = view();
  if (!release) {
    command(['release','create',tag,...names.map(name=>'release/'+name),'--draft','--verify-tag','--generate-notes','--title','ScoreFolio '+tag]);
    return;
  }
  if (!release.draft) return {skipped:true};
  const existing = new Map(release.assets.map(asset=>[asset.name,asset]));
  const missing = names.filter(name=>!existing.has(name));
  for (const name of names) {
    const asset = existing.get(name);
    if (asset && (asset.state !== 'uploaded' || !asset.digest || (missing.length && asset.digest !== await digest(name))))
      throw new Error(`초안의 ${name}을 확인하세요. 기존 자산과 같은 빌드로 재시도해야 합니다.`);
  }
  if (missing.length) {
    if (!view()?.draft) throw new Error('초안 상태가 변경되어 업로드를 중단합니다.');
    command(['release','upload',tag,...missing.map(name=>'release/'+name)]);
  }
}

export async function runDraft(tag, {prepare = prepareDraft, log = console.log} = {}) {
  const result = await prepare(tag);
  if (result?.skipped) log('이미 공개한 릴리스라 자산을 올리지 않았습니다: '+tag);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runDraft(process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME);
}
