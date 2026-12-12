import { Capacitor, registerPlugin, SystemBars } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Share } from '@capacitor/share';
import { createFileExports } from './file-exports.mjs';
import { mountFeedbackChallenge } from './feedback-challenge.mjs';

window.EPhoneMobileBuild = true;

if (Capacitor.isNativePlatform()) {
  const files = createFileExports({
    directory: Directory.Cache,
    filesystem: Filesystem,
    share: Share,
  });
  window.EPhoneMobileFiles = files;
  if (Capacitor.getPlatform() === 'android') {
    window.addEventListener('ephone-theme-change', ({ detail: dark }) => {
      void SystemBars.setStyle({ style: dark ? 'DARK' : 'LIGHT' }).catch(() => {});
    });
    const updater = registerPlugin('EPhoneUpdater');
    window.EPhoneUpdater = updater;
    window.addEventListener('load', () => {
      if (document.getElementById('check-update-btn')) void updater.confirmWebReady().catch(() => {});
    }, { once: true });

    const backupSaver = registerPlugin('BackupSaver');
    window.EPhoneMobileBackupFiles = createFileExports({
      directory: Directory.Cache,
      filesystem: Filesystem,
      save: options => backupSaver.save(options),
    });
  }
  window.EPhoneMobileFeedback = (host, setToken, setError) =>
    mountFeedbackChallenge(host, setToken, setError, window.EPhoneAndroidVersion?.channel);
  window.streamSaver = { createWriteStream: files.createWriteStream };

  function permissionStatus({ display }) {
    return display === 'granted' || display === 'denied' ? display : 'default';
  }

  window.EPhoneMobileNotifications = {
    async getPermission() {
      return permissionStatus(await LocalNotifications.checkPermissions());
    },
    async requestPermission() {
      return permissionStatus(await LocalNotifications.requestPermissions());
    },
    async show(title, { body, tag, data } = {}) {
      const id = tag
        ? Array.from(tag).reduce((value, char) => Math.imul(value, 31) + char.codePointAt(0) | 0, 0)
        : crypto.getRandomValues(new Int32Array(1))[0];
      await LocalNotifications.schedule({
        notifications: [{ id: (id & 0x7fffffff) || 1, title, body: body || '您有新消息', extra: data }],
      });
    },
  };
}
