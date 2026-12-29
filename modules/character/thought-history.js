  function getThoughtInjectionRounds(value) {
    const rounds = Number(value);
    return Number.isInteger(rounds) && rounds >= 1 && rounds <= 10 ? rounds : 1;
  }

  function getActiveThoughtHistory(chat) {
    const history = Array.isArray(chat.thoughtsHistory) ? chat.thoughtsHistory : [];
    if (!Number.isFinite(chat.thoughtInjectionAfter)) return history;
    return history.filter(thought => thought?.timestamp > chat.thoughtInjectionAfter);
  }

  function restartThoughtInjection(chat) {
    // Preserve the browsable history while starting a new context after a clear or legacy restore.
    const history = Array.isArray(chat.thoughtsHistory) ? chat.thoughtsHistory : [];
    chat.thoughtInjectionAfter = history.reduce((latest, thought) =>
      Number.isFinite(thought?.timestamp) ? Math.max(latest, thought.timestamp) : latest, Date.now());
  }

  function nextThoughtTimestamp(chat) {
    const previous = chat.thoughtsHistory?.at(-1)?.timestamp;
    const afterReset = Number.isFinite(chat.thoughtInjectionAfter) ? chat.thoughtInjectionAfter + 1 : 0;
    return Math.max(Date.now(), afterReset, Number.isFinite(previous) ? previous + 1 : 0);
  }

  function appendThoughtSnapshot(chat) {
    if (!Array.isArray(chat.thoughtsHistory)) chat.thoughtsHistory = [];
    chat.thoughtsHistory.push({
      heartfeltVoice: chat.heartfeltVoice,
      randomJottings: chat.randomJottings,
      customThoughts: { ...chat.customThoughts },
      rrThoughtFields: { ...chat.rrThoughtFields },
      timestamp: nextThoughtTimestamp(chat)
    });
    if (chat.thoughtsHistory.length > 50) chat.thoughtsHistory.shift();
  }

  function recordResponseThoughts(chat, data, edit) {
    // 导演模式按字段区分手动新增和改写。改写沿用单篇设置，旧内容来源未知时不猜测。
    function fieldSettings(inputKey, field) {
      if (!edit) return { rrOrigin: 'ai' };
      if (!Object.prototype.hasOwnProperty.call(edit.original || {}, inputKey)) return { rrOrigin: 'user' };
      const settings = { ...edit.fields?.[field] };
      if (String(data[inputKey]) !== String(edit.original[inputKey])) settings.rrEdited = true;
      return settings;
    }
    chat.rrThoughtFields = { ...chat.rrThoughtFields };
    if (data.heartfelt_voice) chat.rrThoughtFields.heartfeltVoice = fieldSettings('heartfelt_voice', 'heartfeltVoice');
    if (data.random_jottings) chat.rrThoughtFields.randomJottings = fieldSettings('random_jottings', 'randomJottings');
    if (data.heartfelt_voice) chat.heartfeltVoice = String(data.heartfelt_voice);
    if (data.random_jottings) chat.randomJottings = String(data.random_jottings);
    if (!chat.customThoughts) chat.customThoughts = {};
    for (const key of Object.keys(data)) {
      if (!['type', 'heartfelt_voice', 'random_jottings', 'actorId', 'senderId', 'name'].includes(key)) {
        chat.customThoughts[key] = String(data[key]);
        chat.rrThoughtFields['custom:' + key] = fieldSettings(key, 'custom:' + key);
      }
    }
    appendThoughtSnapshot(chat);
  }

  function setCurrentThought(chat, thought) {
    chat.heartfeltVoice = thought?.heartfeltVoice ?? '...';
    chat.randomJottings = thought?.randomJottings ?? '...';
    chat.customThoughts = { ...thought?.customThoughts };
    chat.rrThoughtFields = { ...thought?.rrThoughtFields };
  }

  function thoughtText(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return text === '...' || text === '…' ? '' : text;
  }

  function hasThoughtText(thought) {
    return !!(thoughtText(thought?.heartfeltVoice) || thoughtText(thought?.randomJottings));
  }

  function buildLatestThoughtContext(chat) {
    if (!chat.settings.injectLatestThought || chat.settings.isOfflineMode || chat.isGroup) return '';
    const rounds = getThoughtInjectionRounds(chat.settings.thoughtInjectionRounds);
    const history = getActiveThoughtHistory(chat).filter(hasThoughtText);
    const latest = history.at(-1);
    if (hasThoughtText(chat) && (!latest || latest.heartfeltVoice !== chat.heartfeltVoice || latest.randomJottings !== chat.randomJottings)) {
      history.push(chat);
    }
    const recent = history.slice(-rounds);
    if (!recent.length) return '';

    const lines = ['# 你最近的内心独白（仅你自己可见，从旧到新）'];
    for (const [index, thought] of recent.entries()) {
      lines.push(`## 第 ${index + 1} 轮`);
      const voice = thoughtText(thought.heartfeltVoice);
      const jottings = thoughtText(thought.randomJottings);
      if (voice) lines.push(`- 心声: ${voice}`);
      if (jottings) lines.push(`- 散记: ${jottings}`);
    }
    return `\n${lines.join('\n')}\n`;
  }

  // ========== 从 script.js 迁移：handleDeleteThought ==========
  async function handleDeleteThought(timestamp) {
    const confirmed = await showCustomConfirm(
      '确认删除',
      '确定要永久删除这条心声记录吗？此操作不可恢复。', {
      confirmButtonClass: 'btn-danger',
      confirmText: '确认删除'
    }
    );

    if (confirmed) {
      const chat = state.chats[state.activeChatId];
      if (!chat || !chat.thoughtsHistory) return;

      const indexToDelete = chat.thoughtsHistory.findIndex(thought => thought.timestamp === timestamp);
      if (indexToDelete === -1) return;

      const isLatest = timestamp === getActiveThoughtHistory(chat).at(-1)?.timestamp;

      chat.thoughtsHistory = chat.thoughtsHistory.filter(thought => thought.timestamp !== timestamp);

      if (isLatest) {
        setCurrentThought(chat, getActiveThoughtHistory(chat).at(-1));
        const heartfeltVoiceEl = document.getElementById('profile-heartfelt-voice');
        const randomJottingsEl = document.getElementById('profile-random-jottings');
        if (heartfeltVoiceEl) heartfeltVoiceEl.textContent = chat.heartfeltVoice;
        if (randomJottingsEl) randomJottingsEl.textContent = chat.randomJottings;
        if (window.RuleViews) await refreshCurrentThoughtRules(chat);
      }

      await db.chats.put(chat);
      renderThoughtsHistory();
      await showCustomAlert('成功', '该条记录已成功删除。');
    }
  }

  window.handleDeleteThought = handleDeleteThought;

  // 绑定心声历史列表的删除按钮事件
  // 该事件已在 initThoughtsManagementEvents 中由全选/批量删除及 renderThoughtsHistory 时绑定，此处可保留或整合，为避免重复绑定此处不再额外添加
