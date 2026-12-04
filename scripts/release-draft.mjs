import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {pathToFileURL} from 'node:url';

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
    if (args[0] !== 'api') return stdout;
    return stdout.slice(stdout.search(/\r?\n\r?\n/)).trim();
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
  // REST 응답은 gh release view와 달리 draft 필드를 쓰며, 릴리스가 없으면 command가 null을 돌려준다.
  const view = ['api','repos/'+(process.env.GITHUB_REPOSITORY ?? '{owner}/{repo}')+'/releases/tags/'+tag,'--include'];
  const release = JSON.parse(command(view));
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
    if (!JSON.parse(command(view))?.draft) throw new Error('초안 상태가 변경되어 업로드를 중단합니다.');
    command(['release','upload',tag,...missing.map(name=>'release/'+name)]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await prepareDraft(process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME);
}
