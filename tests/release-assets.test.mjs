import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {dump} from 'js-yaml';
import {versionFromTag, verifyAssets} from '../scripts/release-assets.mjs';

test('공개 배포 채널은 v로 시작하는 안정 버전 태그만 받는다', () => {
  assert.equal(versionFromTag('v0.12.0'), '0.12.0');
  for (const invalid of ['0.2.0', 'v00.2.0', 'v0.2', 'v0.2.0-beta', 'v0.2.0+test', 'v0.2.0\n'])
    assert.throws(() => versionFromTag(invalid));
});

test('태그, 두 메타데이터 경로, 설치 파일 크기와 해시, 블록맵을 대조한다', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'scorefolio-release-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const name = 'ScoreFolio-Setup-0.2.0.exe';
  const sha512 = createHash('sha512').update('abc').digest('base64');
  const manifest = {version:'0.2.0', path:name, sha512, files:[{url:name, size:3, sha512}]};
  const save = doc => writeFile(join(dir,'latest.yml'),dump(doc));
  await save(manifest);
  await writeFile(join(dir,name),'abc');
  await assert.rejects(verifyAssets('v0.2.0', dir));
  await writeFile(join(dir,name+'.blockmap'),'map');
  await verifyAssets('v0.2.0', dir);
  for (const change of [{version:'0.1.0'}, {path:'other.exe'}, {sha512:'x'}, {files:[{url:'../other.exe',size:3,sha512}]}, {files:[{url:name,size:2,sha512}]}]) {
    await save({...manifest,...change});
    await assert.rejects(verifyAssets('v0.2.0',dir));
  }
  await save(manifest);
  await writeFile(join(dir,name),'bad');
  await assert.rejects(verifyAssets('v0.2.0',dir));
});
