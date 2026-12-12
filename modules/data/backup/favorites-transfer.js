(() => {
  'use strict';

  const backupType = 'EPhoneFavorites';
  const supportedTypes = new Set(['chat_message', 'qzone_post', 'char_diary', 'char_browser_article', 'char_memo']);
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

  function favoriteKey(item) {
    const { type, content } = item;
    if (type === 'chat_message') {
      const originalTime = item.originalTimestamp ?? content.timestamp;
      if (item.chatId != null && Number.isFinite(originalTime)) return JSON.stringify([type, item.chatId, originalTime]);
    } else if (type === 'qzone_post') {
      // Post IDs are assigned independently by each browser.
      if (content.id != null && Number.isFinite(content.timestamp)) {
        return JSON.stringify([type, content.authorId ?? null, content.id, content.timestamp]);
      }
    } else if (type === 'char_browser_article' && content.url) {
      return JSON.stringify([type, content.url]);
    } else if (content.id != null) {
      return JSON.stringify([type, content.characterId ?? null, content.id]);
    }
    return JSON.stringify([type, item.chatId ?? null, content], (_, value) => isRecord(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  }

  function isVideoSource(value) {
    if (typeof value !== 'string') return false;
    if (/^data:video\/(?:mp4|webm);base64,/i.test(value)) return true;
    if (!/^https:\/\//i.test(value)) return false;
    try {
      const url = new URL(value);
      return !url.username && !url.password;
    } catch {
      return false;
    }
  }

  async function videoSource(item) {
    if (isVideoSource(item.favoriteVideo)) return item.favoriteVideo;
    const mediaId = item.content.video?.mediaId;
    if (typeof mediaId !== 'string' || !mediaId) return '';
    const media = await db.videoAttachments.get(mediaId);
    return [media?.dataUrl, media?.url].find(isVideoSource) || '';
  }

  async function exportFavorites() {
    const rows = await db.favorites.orderBy('timestamp').toArray();
    if (!rows.length) throw new Error('还没有可以导出的收藏。');

    const favorites = [];
    for (const { id, ...item } of rows) {
      item.favoriteAuthor = window.getFavoriteAuthor(item);
      if (item.type === 'chat_message' && item.content.video?.mediaId) {
        item.favoriteVideo = await videoSource(item);
        if (!item.favoriteVideo) throw new Error('有一条收藏的原视频已找不到，无法导出完整的收藏备份。');
      }
      favorites.push(item);
    }

    const createdAt = new Date();
    const file = new Blob([JSON.stringify({ type: backupType, version: 1, favorites })], { type: 'application/json' });
    await saveLocalBackupBlob(file, `EPhone-收藏备份-${createdAt.toISOString().slice(0, 10)}.json`);
    return favorites.length;
  }

  async function readFavorites(file) {
    const invalidFile = '请选择从「我的收藏」导出的收藏备份文件。';
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      throw new Error(invalidFile);
    }
    if (data?.type !== backupType || data.version !== 1 || !Array.isArray(data.favorites)) {
      throw new Error(invalidFile);
    }
    for (const item of data.favorites) {
      if (!isRecord(item) || !supportedTypes.has(item.type) || !Number.isFinite(item.timestamp) || !isRecord(item.content)) {
        throw new Error('备份中有无法识别的收藏，这次没有导入。');
      }
      if (item.type === 'chat_message' && item.content.video?.mediaId && !isVideoSource(item.favoriteVideo)) {
        throw new Error('备份中缺少一条收藏的视频附件，这次没有导入。');
      }
    }
    return data.favorites;
  }

  async function mergeFavorites(favorites) {
    return db.transaction('rw', db.favorites, async () => {
      const existing = await db.favorites.toArray();
      const keys = new Set(existing.filter(row => isRecord(row.content)).map(favoriteKey));
      const additions = [];
      for (const { id, ...item } of favorites) {
        const key = favoriteKey(item);
        if (keys.has(key)) continue;
        keys.add(key);
        additions.push(item);
      }
      if (additions.length) await db.favorites.bulkAdd(additions);
      return { added: additions.length, skipped: favorites.length - additions.length };
    });
  }

  const trigger = document.getElementById('favorites-transfer-btn');
  const dialog = document.getElementById('favorites-transfer-dialog');
  const title = document.getElementById('favorites-transfer-title');
  const fileInput = document.getElementById('favorites-transfer-file');
  const errorNotice = document.getElementById('favorites-transfer-error');
  const resultNotice = document.getElementById('favorites-transfer-result');
  const doneButton = document.getElementById('favorites-transfer-done');
  const stages = [...dialog.querySelectorAll('[data-favorites-stage]')];
  const buttons = [...dialog.querySelectorAll('button')];
  let pending = null;
  let busy = false;

  function showStage(stage, heading) {
    title.textContent = heading;
    for (const panel of stages) panel.hidden = panel.dataset.favoritesStage !== stage;
  }

  function focusStage() {
    const panel = stages.find(panel => !panel.hidden);
    (panel.querySelector('.favorites-transfer-primary') || panel.querySelector('button')).focus();
  }

  function showMenu() {
    pending = null;
    errorNotice.hidden = true;
    showStage('menu', '收藏导入 / 导出');
  }

  function showResult(heading, message, buttonText) {
    doneButton.textContent = buttonText;
    showStage('done', heading);
    resultNotice.textContent = message;
  }

  async function run(task, fallback) {
    if (busy) return;
    busy = true;
    errorNotice.hidden = true;
    dialog.setAttribute('aria-busy', 'true');
    for (const button of buttons) button.disabled = true;
    try {
      await task();
    } catch (error) {
      console.error('收藏备份操作失败', error);
      errorNotice.textContent = error.name === 'QuotaExceededError' ? '设备存储空间不足，请腾出空间后重试。' : fallback;
      if (error instanceof Error && error.name === 'Error' && error.message) errorNotice.textContent = error.message;
      errorNotice.hidden = false;
    } finally {
      busy = false;
      dialog.removeAttribute('aria-busy');
      for (const button of buttons) button.disabled = false;
      if (dialog.open) focusStage();
    }
  }

  const actions = {
    close() { dialog.close(); },
    menu() { showMenu(); focusStage(); },
    'choose-file'() { fileInput.value = ''; fileInput.click(); },
    'review-export'() {
      return run(async () => {
        const count = await db.favorites.count();
        if (!count) throw new Error('还没有可以导出的收藏。');
        document.getElementById('favorites-export-count').textContent = count;
        showStage('export', '导出收藏');
      }, '读取收藏失败，请重试。');
    },
    export() {
      return run(async () => {
        const count = await exportFavorites();
        showResult('导出收藏', `已导出 ${count} 条收藏。`, '完成');
      }, '保存收藏备份失败，请重试。');
    },
    import() {
      return run(async () => {
        if (!pending) return;
        const { added, skipped } = await mergeFavorites(pending);
        pending = null;
        showResult('导入完成', `新增 ${added} 条收藏，跳过 ${skipped} 条重复收藏。`, '查看收藏');
        if (added) await window.renderFavoritesScreen();
      }, '导入收藏失败，请重试。');
    }
  };

  trigger.addEventListener('click', () => {
    showMenu();
    dialog.showModal();
    focusStage();
  });
  dialog.addEventListener('click', event => {
    const action = event.target.closest('[data-favorites-action]')?.dataset.favoritesAction;
    if (!busy && action) actions[action]();
  });
  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => { pending = null; });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file || !dialog.open) return;
    void run(async () => {
      pending = await readFavorites(file);
      document.getElementById('favorites-import-filename').textContent = file.name;
      document.getElementById('favorites-import-count').textContent = pending.length;
      showStage('import', '确认导入收藏');
    }, '读取收藏备份失败，请重新选择文件。');
  });

  window.FavoritesTransfer = { videoSource };
})();
