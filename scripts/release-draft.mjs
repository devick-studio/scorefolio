import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {pathToFileURL} from 'node:url';

function gh(args) {
  const result = spawnSync('gh', args, {encoding:'utf8'});
  if (result.error) throw result.error;
  if (result.status === 0) return result.stdout;
  if (args[1] === 'view' && result.stderr.trim() === 'release not found') return null;
  throw new Error(result.stderr.trim() || 'GitHub CLI 실행 실패');
}

async function artifactDigest(name) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream('release/'+name)) hash.update(bytes);
  return 'sha256:'+hash.digest('hex');
}

export async function prepareDraft(tag, command = gh, digest = artifactDigest) {
  const installer = `ScoreFolio-Setup-${tag.slice(1)}.exe`;
  const names = [installer, installer+'.blockmap', 'latest.yml'];
  const view = ['release','view',tag,'--json','isDraft,assets'];
  const release = JSON.parse(command(view));
  if (!release) {
    command(['release','create',tag,...names.map(name=>'release/'+name),'--draft','--verify-tag','--generate-notes','--title','ScoreFolio '+tag]);
    return;
  }
  if (!release.isDraft) throw new Error('이미 공개한 릴리스는 변경할 수 없습니다.');
  const existing = new Map(release.assets.map(asset=>[asset.name,asset]));
  const missing = names.filter(name=>!existing.has(name));
  for (const name of names) {
    const asset = existing.get(name);
    if (asset && (asset.state !== 'uploaded' || !asset.digest || (missing.length && asset.digest !== await digest(name))))
      throw new Error(`초안의 ${name}을 확인하세요. 기존 자산과 같은 빌드로 재시도해야 합니다.`);
  }
  if (missing.length) {
    if (!JSON.parse(command(view))?.isDraft) throw new Error('초안 상태가 변경되어 업로드를 중단합니다.');
    command(['release','upload',tag,...missing.map(name=>'release/'+name)]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await prepareDraft(process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME);
}
