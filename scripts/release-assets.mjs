import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {load} from 'js-yaml';

export function versionFromTag(tag) {
  const match = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/u.exec(tag);
  if (!match || match[0] !== tag) throw new Error('배포 태그는 v0.2.0 형식이어야 합니다.');
  return match[1];
}

export async function verifyAssets(tag, directory) {
  const version = versionFromTag(tag);
  const name = `ScoreFolio-Setup-${version}.exe`;
  const installer = join(directory, name);
  const manifest = load(await readFile(join(directory, 'latest.yml'), 'utf8'));
  const [file] = manifest.files;
  if (manifest.version !== version || manifest.path !== name || manifest.files.length !== 1 || file.url !== name)
    throw new Error('태그, 업데이트 메타데이터와 설치 파일명이 일치해야 합니다.');
  const blockmap = await stat(installer + '.blockmap');
  if (!blockmap.isFile() || !blockmap.size || !file.size || (await stat(installer)).size !== file.size)
    throw new Error('설치 파일 크기 또는 블록맵을 확인하세요.');
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(installer)) hash.update(chunk);
  const actual = hash.digest('base64');
  if (actual !== file.sha512 || actual !== manifest.sha512)
    throw new Error('설치 파일의 SHA-512가 업데이트 메타데이터와 다릅니다.');
}

if (import.meta.main) {
  const [, , command, tag, directory] = process.argv;
  if (command === 'version') console.log(versionFromTag(tag));
  else if (command === 'verify') await verifyAssets(tag, directory);
  else throw new Error('version 또는 verify 명령을 지정하세요.');
}
