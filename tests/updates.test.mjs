import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import updaterPackage from 'electron-updater';
import { createUpdates } from '../app/updates.mjs';

const currentVersion = '0.2.0';
const version = '0.3.0';
const release = (number = version) => ({ isUpdateAvailable: true, updateInfo: { version: number, tag: `v${number}` } });

function setup(t, { allowQuit, ...overrides } = {}, home) {
  if (!home) {
    home = mkdtempSync(join(tmpdir(), 'scorefolio-updates-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
  }
  const calls = [];
  const sent = [];
  const installer = join(home, 'installer.exe');
  const updater = Object.assign(new EventEmitter(), {
    async checkForUpdates() {
      calls.push('check');
      return release();
    },
    async downloadUpdate() {
      calls.push('download');
      writeFileSync(installer, 'installer');
      return [installer];
    },
    quitAndInstall() { calls.push('install'); },
  }, overrides);
  const updates = createUpdates({ currentVersion, updater, home, publish: snapshot => sent.push(snapshot), allowQuit });
  return { updates, updater, home, calls, sent, installer };
}

test('개발 환경에서는 업데이트 명령을 실행할 수 없다', async () => {
  const updates = createUpdates({ currentVersion });
  const expected = updates.updateState();
  assert.equal(expected.phase, 'unsupported');
  assert.deepEqual(await updates.checkUpdate(), expected);
  assert.deepEqual(await updates.downloadUpdate(), expected);
  assert.deepEqual(updates.installUpdate(), expected);
});

test('릴리스 확인과 다운로드와 설치를 각각 명시적으로 요청한다', async t => {
  const { updates, calls, sent } = setup(t);
  const available = await updates.checkUpdate();
  assert.deepEqual({ ...available, message: '' }, { phase: 'available', currentVersion, version, percent: null, message: '', retryAction: null });
  assert.equal(updates.installUpdate().phase, 'available');
  assert.deepEqual(calls, ['check']);
  assert.equal((await updates.downloadUpdate()).phase, 'ready');
  assert.deepEqual(calls, ['check', 'download']);
  assert.equal(updates.installUpdate().phase, 'installing');
  assert.equal(updates.installUpdate().phase, 'installing');
  assert.deepEqual(calls, ['check', 'download', 'install']);
  assert.deepEqual(sent.map(state => state.phase), ['checking', 'available', 'downloading', 'ready', 'installing']);
});

test('확인과 다운로드 동시 요청을 합치고 다운로드 중에만 진행률을 보낸다', async t => {
  const check = Promise.withResolvers();
  const transfer = Promise.withResolvers();
  let checks = 0;
  let transfers = 0;
  const { updates, updater, installer, sent } = setup(t, {
    checkForUpdates() { checks++; return check.promise; },
    downloadUpdate() { transfers++; return transfer.promise; },
  });
  const firstCheck = updates.checkUpdate();
  assert.equal((await updates.checkUpdate()).phase, 'checking');
  assert.equal((await updates.downloadUpdate()).phase, 'checking');
  assert.equal(checks, 1);
  check.resolve(release());
  await firstCheck;

  updater.emit('download-progress', { percent: 99 });
  const firstTransfer = updates.downloadUpdate();
  updater.emit('download-progress', { percent: 42.5 });
  assert.equal(sent.at(-1).percent, 42.5);
  assert.equal((await updates.downloadUpdate()).phase, 'downloading');
  assert.equal((await updates.checkUpdate()).phase, 'downloading');
  assert.equal(transfers, 1);
  assert.equal(checks, 1);
  writeFileSync(installer, 'installer');
  transfer.resolve([installer]);
  assert.equal((await firstTransfer).phase, 'ready');
  assert.equal((await updates.checkUpdate()).phase, 'ready');
  assert.equal(checks, 1);
});

test('오프라인 재실행에도 확인한 버전을 보존하고 서버 재확인 후에만 내려받는다', async t => {
  const first = setup(t);
  await first.updates.checkUpdate();

  let offline = true;
  const restarted = setup(t, {
    async checkForUpdates() {
      if (offline) throw new Error('private path, account, https://example.invalid');
      return release();
    },
  }, first.home);
  assert.equal(restarted.updates.updateState().phase, 'available');
  const offlineState = await restarted.updates.checkUpdate();
  assert.equal(offlineState.version, version);
  assert.equal(offlineState.phase, 'error');
  assert.equal(offlineState.retryAction, 'checkUpdate');
  assert.doesNotMatch(offlineState.message, /private|https:/);
  assert.equal((await restarted.updates.downloadUpdate()).phase, 'error');
  assert.deepEqual(restarted.calls, []);
  offline = false;
  assert.equal((await restarted.updates.downloadUpdate()).phase, 'ready');
  assert.deepEqual(restarted.calls, ['download']);
});

test('재시작 후 다른 버전을 발견하면 다시 확인받고 내려받는다', async t => {
  const first = setup(t);
  await first.updates.checkUpdate();
  const { updates, calls } = setup(t, { async checkForUpdates() { return release('0.4.0'); } }, first.home);
  assert.equal((await updates.downloadUpdate()).version, '0.4.0');
  assert.equal(updates.updateState().phase, 'available');
  assert.deepEqual(calls, []);
  assert.equal((await updates.downloadUpdate()).phase, 'ready');
});

test('업데이트 기록 쓰기에 실패해도 다음 조회에서 같은 버전을 다시 기록한다', async t => {
  const { updates, home } = setup(t);
  const temp = join(home, 'last-update-version.tmp');
  mkdirSync(temp);
  assert.equal((await updates.checkUpdate()).version, version);
  rmSync(temp, { recursive: true });
  assert.equal((await updates.checkUpdate()).version, version);
  assert.equal(setup(t, {}, home).updates.updateState().version, version);
});

test('사전 배포, 다운그레이드, 현재 버전 및 GitHub 태그와 다른 매니페스트를 제외한다', async t => {
  for (const offer of [release('0.5.0-beta.1'), release('0.1.0'), release(currentVersion), { ...release(), updateInfo: { version, tag: 'v0.4.0' } }]) {
    const { updates, calls } = setup(t, { async checkForUpdates() { return offer; } });
    assert.equal((await updates.checkUpdate()).version, null);
    assert.equal((await updates.downloadUpdate()).version, null);
    assert.deepEqual(calls, []);
  }
});

test('다운로드 실패 후에는 다시 다운로드하고 설치에 실패해도 재시도할 수 있다', async t => {
  const { updates, updater, installer } = setup(t, {
    async downloadUpdate() { throw new Error('private directory'); },
  });
  await updates.checkUpdate();
  const downloadFailure = await updates.downloadUpdate();
  assert.equal(downloadFailure.phase, 'error');
  assert.equal(downloadFailure.retryAction, 'downloadUpdate');
  assert.doesNotMatch(downloadFailure.message, /private/);
  updater.downloadUpdate = async () => {
    writeFileSync(installer, 'installer');
    return [installer];
  };
  assert.equal((await updates.downloadUpdate()).phase, 'ready');
  updater.quitAndInstall = () => updater.emit('error', new Error('private directory'));
  const installFailure = updates.installUpdate();
  assert.equal(installFailure.phase, 'error');
  assert.doesNotMatch(installFailure.message, /private/);
  const reloaded = structuredClone(updates.updateState());
  assert.equal(reloaded.retryAction, 'installUpdate');
  updater.quitAndInstall = () => {};
  assert.equal(updates[reloaded.retryAction]().phase, 'installing');
});

test('설치를 시작하기 직전에 앱 종료를 허용하고 설치를 시작하지 못하면 되돌린다', async t => {
  const home = mkdtempSync(join(tmpdir(), 'scorefolio-updates-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const installer = join(home, 'installer.exe');
  const order = [];
  const updater = Object.assign(new EventEmitter(), {
    async checkForUpdates() { return release(); },
    async downloadUpdate() { writeFileSync(installer, 'installer'); return [installer]; },
  });
  const updates = createUpdates({ currentVersion, updater, home, allowQuit: allowed => order.push(allowed) });
  await updates.checkUpdate();
  await updates.downloadUpdate();
  assert.deepEqual(order, []);
  updater.quitAndInstall = () => { order.push('install'); updater.emit('error', new Error('spawn')); };
  assert.equal(updates.installUpdate().phase, 'error');
  assert.deepEqual(order.splice(0), [true, 'install', false]);
  updater.quitAndInstall = () => { throw new Error('spawn'); };
  assert.equal(updates.installUpdate().phase, 'error');
  assert.deepEqual(order.splice(0), [true, false]);
  updater.quitAndInstall = () => order.push('install');
  assert.equal(updates.installUpdate().phase, 'installing');
  assert.deepEqual(order, [true, 'install']);
});

test('다운로드한 설치 파일이 사라지면 종료하지 않고 다시 내려받을 수 있다', async t => {
  const { updates, calls, installer } = setup(t);
  await updates.checkUpdate();
  await updates.downloadUpdate();
  rmSync(installer);
  const failure = updates.installUpdate();
  assert.equal(failure.phase, 'error');
  assert.equal(failure.retryAction, 'downloadUpdate');
  assert.deepEqual(calls, ['check', 'download']);
  assert.equal((await updates.downloadUpdate()).phase, 'ready');
});

test('공개 GitHub 공급자는 초안과 사전 배포를 건너뛰고 다운그레이드를 막는다', async t => {
  const home = mkdtempSync(join(tmpdir(), 'scorefolio-github-updates-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const config = join(home, 'app-update.yml');
  writeFileSync(config, 'provider: github\nowner: devick-studio\nrepo: scorefolio\nchannel: latest\nprivate: false\n');
  const updater = new updaterPackage.NsisUpdater(null, {
    version: currentVersion,
    isPackaged: true,
    userDataPath: home,
    appUpdateConfigPath: config,
    whenReady: async () => {},
  });
  updater._testOnlyOptions = { platform: 'win32' };
  const requests = [];
  const releases = '/devick-studio/scorefolio/releases';
  const entry = tag => `<entry><link href="https://github.com${releases}/tag/${tag}"/><title>${tag}</title></entry>`;
  let latest = 'v0.3.0';
  let feed = `<feed>${entry('v0.5.0-beta.1')}${entry('v0.3.0')}${entry('v0.1.0')}</feed>`;
  updater.httpExecutor = {
    async request({ hostname, path, headers }) {
      requests.push({ hostname, path, headers });
      if (path === `${releases}.atom`) return feed;
      if (path === `${releases}/latest`) return JSON.stringify({ tag_name: latest });
      if (path === `${releases}/download/${latest}/latest.yml`) return `version: ${latest.slice(1)}\n`;
      throw new Error('예상과 다른 주소');
    },
  };
  const updates = createUpdates({ currentVersion, updater, home });

  // v3.0.0 초안은 공개 Atom 및 latest 응답에 없다.
  assert.equal((await updates.checkUpdate()).version, '0.3.0');
  assert.deepEqual(requests.map(request => request.path), [`${releases}.atom`, `${releases}/latest`, `${releases}/download/v0.3.0/latest.yml`]);
  assert.ok(requests.every(({ hostname, headers }) => hostname === 'github.com' && headers['x-user-staging-id'] === ''));
  assert.equal(updater.autoInstallOnAppQuit, false);

  latest = 'v0.1.0';
  assert.equal((await updates.checkUpdate()).phase, 'current');
  assert.equal(updates.updateState().version, null);

  feed = '<feed><title>Release notes from scorefolio</title></feed>';
  const empty = await updates.checkUpdate();
  assert.equal(empty.phase, 'current');
  assert.match(empty.message, /공개된 버전/);

  feed = `<feed>${entry('v0.5.0-beta.1')}</feed>`;
  latest = undefined;
  const prereleaseOnly = await updates.checkUpdate();
  assert.equal(prereleaseOnly.phase, 'current');
  assert.match(prereleaseOnly.message, /공개된 버전/);
});

test('설치 프로그램이 앱을 끝내지 않으면 30초 뒤 창 닫기 확인을 되돌리고 오류를 알린다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const allowed = [];
  const { updates } = setup(t, { allowQuit: value => allowed.push(value) });
  await updates.checkUpdate();
  await updates.downloadUpdate();
  assert.equal(updates.installUpdate().phase, 'installing');
  assert.deepEqual(allowed, [true]);
  t.mock.timers.tick(30000);
  assert.deepEqual(allowed, [true, false]);
  const state = updates.updateState();
  assert.equal(state.phase, 'error');
  assert.equal(state.retryAction, 'installUpdate');
  assert.equal(state.message, '설치를 시작하지 못했습니다. 다시 시도하세요.');
});

test('설치 실패 뒤 다시 시도하면 이전 시도의 타이머가 새 시도를 일찍 끝내지 않는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const allowed = [];
  const { updates, updater } = setup(t, { allowQuit: value => allowed.push(value) });
  await updates.checkUpdate();
  await updates.downloadUpdate();
  assert.equal(updates.installUpdate().phase, 'installing');
  updater.emit('error', new Error('spawn'));
  assert.equal(updates.updateState().phase, 'error');
  t.mock.timers.tick(10000);
  assert.equal(updates.installUpdate().phase, 'installing');
  assert.deepEqual(allowed, [true, false, true]);
  // 첫 시도의 30초가 지나도 재시도는 자기 30초를 채운다.
  t.mock.timers.tick(25000);
  assert.equal(updates.updateState().phase, 'installing');
  assert.deepEqual(allowed, [true, false, true]);
  t.mock.timers.tick(5000);
  assert.equal(updates.updateState().phase, 'error');
  assert.deepEqual(allowed, [true, false, true, false]);
});

test('Store판은 업데이트 확인 대신 Store 안내를 보인다', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'scorefolio-updates-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const updates = createUpdates({ currentVersion: '1.0.0', updater: null, home, windowsStore: true });
  const expected = { phase: 'unsupported', message: 'Microsoft Store에서 업데이트를 받습니다.' };
  assert.deepEqual({ phase: updates.updateState().phase, message: updates.updateState().message }, expected);
  await updates.checkUpdate();
  assert.deepEqual({ phase: updates.updateState().phase, message: updates.updateState().message }, expected);
});

test('개발 빌드는 지금 안내를 유지한다', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'scorefolio-updates-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const state = createUpdates({ currentVersion: '1.0.0', updater: null, home }).updateState();
  assert.equal(state.phase, 'unsupported');
  assert.equal(state.message, '설치된 Windows 앱에서 업데이트를 확인할 수 있습니다.');
});
