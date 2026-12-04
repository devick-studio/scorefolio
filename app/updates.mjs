import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import semver from 'semver';

const messages = {
  idle: '',
  checking: '최신 버전을 확인하고 있습니다.',
  current: '현재 최신 버전을 사용하고 있습니다.',
  available: '새 버전을 다운로드할 수 있습니다.',
  downloading: '업데이트를 다운로드하고 있습니다.',
  ready: '설치할 준비가 되었습니다.',
  installing: '업데이트를 설치하고 앱을 다시 시작합니다.',
  unsupported: '설치된 Windows 앱에서 업데이트를 확인할 수 있습니다.',
};

// Store판은 Store가 업데이트를 맡으므로 앱 안 확인 대신 이 안내를 보인다.
const storeMessage = 'Microsoft Store에서 업데이트를 받습니다.';

// quitAndInstall()이 예외 없이 반환했는데도 앱이 끝나지 않으면 닫기 확인을 되돌리는 시간(ms).
const installTimeoutMs = 30000;

function newerStableVersion(value, currentVersion) {
  const version = semver.valid(value);
  return version && !semver.prerelease(version) && semver.gt(version, currentVersion) ? version : null;
}

// allowQuit(true|false): 설치 프로그램이 앱을 종료하는 동안에만 창 닫기 확인을 건너뛰도록 메인 프로세스에 알린다.
export function createUpdates({ currentVersion, updater, home, publish = () => {}, allowQuit = () => {}, windowsStore = false }) {
  const record = updater ? join(home, 'last-update-version') : null;
  let remembered = null;
  if (record) {
    try { remembered = newerStableVersion(readFileSync(record, 'utf8').trim(), currentVersion); }
    catch { /* 업데이트 기록은 앱 시작에 필요하지 않다. */ }
  }
  const phase = updater ? (remembered ? 'available' : 'idle') : 'unsupported';
  let state = Object.freeze({ phase, currentVersion, version: remembered, percent: null, message: !updater && windowsStore ? storeMessage : messages[phase], retryAction: null });
  let verifiedVersion = null;
  let installer = null;
  let installTimer = null;

  function setState(phase, version = state.version, percent = null, message = messages[phase], retryAction = null) {
    state = Object.freeze({ phase, currentVersion, version, percent, message, retryAction });
    publish(state);
    return state;
  }

  function remember(version) {
    if (version === remembered) return;
    try {
      if (version) {
        const temp = `${record}.tmp`;
        writeFileSync(temp, version, { flush: true });
        renameSync(temp, record);
      } else {
        rmSync(record, { force: true });
      }
      remembered = version;
    } catch { /* 기록을 저장할 수 없어도 현재 세션에서 업데이트를 사용할 수 있다. */ }
  }

  function busy() {
    return ['checking', 'downloading', 'installing'].includes(state.phase);
  }

  function fail(retryAction, message) {
    return setState('error', state.version, null, message, retryAction);
  }

  if (updater) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;
    updater.logger = null;
    // 공개 릴리스 조회에서 업데이트 라이브러리가 생성한 기기별 ID를 보내지 않는다.
    updater.requestHeaders = { 'x-user-staging-id': '' };
    updater.on('download-progress', ({ percent }) => {
      if (state.phase === 'downloading' && Number.isFinite(percent)) {
        setState('downloading', state.version, Math.max(0, Math.min(100, percent)));
      }
    });
    updater.on('error', () => {
      if (state.phase !== 'installing') return;
      clearTimeout(installTimer);
      allowQuit(false);
      fail('installUpdate', '설치를 시작하지 못했습니다. 다시 시도하세요.');
    });
  }

  async function checkUpdate() {
    if (!updater || busy() || installer) return state;
    verifiedVersion = null;
    setState('checking');
    try {
      const result = await updater.checkForUpdates();
      const info = result?.updateInfo;
      const version = result?.isUpdateAvailable ? newerStableVersion(info?.version, currentVersion) : null;
      if (version && (info.tag === undefined || semver.valid(info.tag) === version)) verifiedVersion = version;
      remember(verifiedVersion);
      return setState(verifiedVersion ? 'available' : 'current', verifiedVersion);
    } catch (error) {
      if (error?.code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' ||
          (error?.code === 'ERR_XML_MISSED_ELEMENT' && error.message === 'No published versions on GitHub')) {
        remember(null);
        return setState('current', null, null, '공개된 버전이 아직 없습니다.');
      }
      return fail('checkUpdate', '업데이트를 확인하지 못했습니다. 인터넷 연결을 확인한 후 다시 시도하세요.');
    }
  }

  async function downloadUpdate() {
    if (!updater || !state.version || busy() || state.phase === 'ready') return state;
    const version = state.version;
    if (verifiedVersion !== version) {
      const checked = await checkUpdate();
      if (checked.phase !== 'available' || checked.version !== version) return checked;
    }
    installer = null;
    setState('downloading', version, 0);
    try {
      [installer] = await updater.downloadUpdate();
      if (!installer || !existsSync(installer)) throw new Error('설치 파일을 찾을 수 없습니다.');
      return setState('ready', version);
    } catch {
      installer = null;
      return fail('downloadUpdate', '업데이트를 다운로드하지 못했습니다. 다시 시도하세요.');
    }
  }

  function installUpdate() {
    if (!installer || busy()) return state;
    // 실패한 이전 시도의 타이머가 남아 있으면 재시도를 30초보다 일찍 실패로 끝내므로 먼저 해제한다.
    clearTimeout(installTimer);
    if (!existsSync(installer)) {
      installer = null;
      return fail('downloadUpdate', '설치 파일을 찾을 수 없습니다. 업데이트를 다시 다운로드하세요.');
    }
    setState('installing');
    allowQuit(true);
    try { updater.quitAndInstall(); }
    catch {
      allowQuit(false);
      return fail('installUpdate', '설치를 시작하지 못했습니다. 다시 시도하세요.');
    }
    installTimer = setTimeout(() => {
      if (state.phase !== 'installing') return;
      allowQuit(false);
      fail('installUpdate', '설치를 시작하지 못했습니다. 다시 시도하세요.');
    }, installTimeoutMs);
    installTimer.unref?.();
    return state;
  }

  return { updateState: () => state, checkUpdate, downloadUpdate, installUpdate };
}
