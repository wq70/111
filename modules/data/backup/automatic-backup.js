  // ========== 自动备份定时器 ==========
  let backupIntervalId = null;

  function startAutoBackupTimer(intervalMinutes) {
    if (backupIntervalId) clearInterval(backupIntervalId);
    if (!intervalMinutes) {
      const saved = localStorage.getItem('github-backup-interval');
      intervalMinutes = saved ? parseInt(saved) : 30;
    }
    console.log(`✅ 自动备份定时器已启动 (每 ${intervalMinutes} 分钟)`);
    backupIntervalId = setInterval(async () => {
      const isEnabled = localStorage.getItem('github-enabled') === 'true';
      const isAuto = localStorage.getItem('github-auto-backup') === 'true';
      if (isEnabled && isAuto) {
        console.log("⏰ 触发定时自动备份...");
        await uploadToGitHub(true);
      }
    }, intervalMinutes * 60 * 1000);
  }

  function stopAutoBackupTimer() {
    if (backupIntervalId) {
      clearInterval(backupIntervalId);
      backupIntervalId = null;
      console.log("🛑 自动备份定时器已停止");
    }
  }

  async function restoreFromGitHub() {
    if (!state.apiConfig.githubEnable) { alert("请先开启 GitHub 云备份功能。"); return; }
    const username = state.apiConfig.githubUsername;
    const repo = state.apiConfig.githubRepo;
    const token = state.apiConfig.githubToken;
    if (!username || !repo || !token) { alert("请先保存 GitHub 配置！"); return; }


    const apiUrl = path => {
      const proxy = state.apiConfig.githubProxyEnable && state.apiConfig.githubProxyUrl;
      const base = proxy ? proxy.replace(/\/$/, '') : 'https://api.github.com';
      const encodedPath = path.split('/').map(encodeURIComponent).join('/');
      return base + '/repos/' + username + '/' + repo + '/contents/' + encodedPath;
    };
    const headers = { Authorization: 'token ' + token };
    const ghFetch = async path => {
      const res = await fetch(apiUrl(path), { headers: { ...headers, Accept: 'application/vnd.github.v3+json' } });
      if (res.status === 404) return [];
      if (!res.ok) throw new Error('读取云备份失败（' + res.status + '）');
      return await res.json();
    };
    const readPart = async path => {
      const res = await fetch(apiUrl(path), { headers: { ...headers, Accept: 'application/vnd.github.v3.raw' } });
      if (!res.ok) throw new Error('下载备份失败（' + res.status + '）');
      if (path.endsWith('.gz')) {
        if (typeof pako === 'undefined') throw new Error('解压组件未加载，请刷新后重试。');
        return JSON.parse(pako.ungzip(new Uint8Array(await res.arrayBuffer()), { to: 'string' }));
      }
      const text = await res.text();
      try { return JSON.parse(text); }
      catch (_) { return JSON.parse(b64_to_utf8(text.replace(/\s/g, ''))); }
    };

    let progress;
    try {
      let rootPath = "";
      const backupsDir = await ghFetch("backups");
      if (backupsDir.length > 0) {
        const dateFolders = backupsDir.filter(item => item.type === 'dir');
        if (dateFolders.length > 0) {
          dateFolders.sort((a, b) => b.name.localeCompare(a.name));
          const dateChoices = dateFolders.map(f => ({ text: `📅 ${f.name}`, value: f.path }));
          const selectedPath = await showChoiceModal('请选择备份日期', dateChoices);
          if (!selectedPath) return;
          rootPath = selectedPath;
        }
      }
      const files = await ghFetch(rootPath);
      const backupSets = new Map();
      files.forEach(file => {
        if (!file.name.endsWith('.json') && !file.name.endsWith('.json.gz')) return;
        const partMatch = file.name.match(/^(.*)_part(\d+)\.json(?:\.gz)?$/);
        if (partMatch) {
          const compressed = file.name.endsWith('.gz');
          const baseName = partMatch[1];
          const partNum = Number(partMatch[2]);
          const key = 'parts:' + baseName + (compressed ? '.json.gz' : '.json');
          const display = baseName + (compressed ? ' · 大数据备份' : ' · 普通备份');
          if (!backupSets.has(key)) backupSets.set(key, { type: 'multipart', display, parts: [] });
          backupSets.get(key).parts.push({ num: partNum, name: file.name, path: file.path });
        } else {
          backupSets.set(file.name, { type: 'single', display: file.name, name: file.name, path: file.path });
        }
      });
      if (backupSets.size === 0) throw new Error("未找到备份文件。");
      const choices = [];
      backupSets.forEach((info, key) => {
        let text = info.display;
        if (info.type === 'multipart') text += ` (${info.parts.length} 个分片)`;
        choices.push({ text: escapeHTML(text), value: key });
      });
      const selectedKey = await showChoiceModal('请选择要恢复的档案', choices);
      if (!selectedKey) return;
      const targetSet = backupSets.get(selectedKey);

      const confirmRestore = await showCustomConfirm('确认恢复备份', '备份中包含的资料会替换本机对应资料。此操作无法撤销。', {
        confirmButtonClass: 'btn-danger', confirmText: '继续恢复'
      });
      if (!confirmRestore) return;
      progress = showToast('正在下载云备份…', 'loading');
      const data = await readCloudBackup(targetSet, readPart);
      progress?.remove();
      progress = null;
      const mode = await chooseBackupMissingData(data);
      if (!mode) return;
      await restoreBackupData(data, mode);
      try {
        const restoredApiConfig = await db.apiConfig.get('main');
        if (restoredApiConfig) {
          if (restoredApiConfig.imgbbApiKey) localStorage.setItem('imgbb-api-key', restoredApiConfig.imgbbApiKey);
          if (restoredApiConfig.imgbbEnable !== undefined) localStorage.setItem('imgbb-enabled', restoredApiConfig.imgbbEnable);
          if (restoredApiConfig.minimaxApiKey) localStorage.setItem('minimax-api-key', restoredApiConfig.minimaxApiKey);
          if (restoredApiConfig.minimaxGroupId) localStorage.setItem('minimax-group-id', restoredApiConfig.minimaxGroupId);
          if (restoredApiConfig.githubToken) state.apiConfig.githubToken = restoredApiConfig.githubToken;
        }
      } catch (e) { }
      await showCustomAlert("恢复成功", "所有分片已处理完毕，数据已恢复！点击确定刷新页面。");
      setTimeout(() => window.location.reload(), 500);
    } catch (error) {
      console.error(error);
      await showCustomAlert("恢复失败", escapeHTML(error.message));
    } finally {
      progress?.remove();
    }
  }


  async function readCloudBackup(targetSet, readPart) {
    if (targetSet.type !== 'multipart') {
      const file = await readPart(targetSet.path);
      return file.data || file;
    }

    const parts = [...targetSet.parts].sort((a, b) => a.num - b.num);
    const data = Object.create(null);
    const text = [];
    let id;
    let type;
    let complete = false;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.num !== i + 1) throw new Error('云备份缺少分片。');
      const file = await readPart(part.path);
      if (i === 0) {
        id = file.backupId;
        type = file.type;
      }
      if (file.backupId !== id || (id && (file.type !== type || file.part !== part.num))) {
        throw new Error('云备份分片不完整。请选择另一份备份。');
      }
      if (file.type === 'text_stream_slice') {
        if (typeof file.data !== 'string') throw new Error('云备份分片格式不正确。');
        text.push(file.data);
      } else {
        const records = file.data || file;
        if (!backupObject(records)) throw new Error('云备份分片格式不正确。');
        for (const [name, value] of Object.entries(records)) {
          if (Array.isArray(data[name]) && Array.isArray(value)) {
            for (const row of value) data[name].push(row);
          } else {
            data[name] = value;
          }
        }
      }
      if (id && file.lastPart === true) {
        complete = true;
        break;
      }
    }
    if (id && !complete) throw new Error('云备份缺少最后一个分片。');
    if (!text.length) return data;
    const file = JSON.parse(text.join(''));
    return file.data || file;
  }

  window.restoreFromGitHub = restoreFromGitHub;
  window.uploadToGitHub = uploadToGitHub;
  window.uploadToGitHubLargeData = uploadToGitHubLargeData;
  window.startAutoBackupTimer = startAutoBackupTimer;
  window.stopAutoBackupTimer = stopAutoBackupTimer;
