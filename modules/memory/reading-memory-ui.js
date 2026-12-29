// 同一套居中界面供共读窗口和角色的长期记忆页使用。
(function () {
  'use strict';
  const dialog = document.getElementById('reading-memory-dialog');
  if (!dialog) return;
  const el = key => dialog.querySelector('#rm-' + key);
  const engine = () => window.ReadingMemory;
  const screens = {
    home: ['共读记忆'],
    settings: ['记忆设置', '保存设置'],
    inherit: ['恢复跟随角色', '确认恢复'],
    summary: ['手动总结', '开始总结'],
    history: ['查看与管理记忆'],
    merge: ['合并总结', '合并所选'],
    manual: ['手动补充', '保存记忆'],
    backfill: ['用 AI 补充', '确认页码并补充'],
    entry: ['编辑记忆', '保存修改'],
    remove: ['删除记忆', '确认删除']
  };
  const kinds = { summary: '阅读总结', merge: '大总结', manual: '手动补充', backfill: 'AI 补充' };
  const enabled = value => value ? '已开启' : '已关闭';
  const canMerge = entry => !entry.mergedInto && entry.available !== false;
  const canSaveWhileBusy = screen => ['settings', 'inherit'].includes(screen);
  let current;

  function message(text = '', error = false) {
    el('status').textContent = text;
    el('status').classList.toggle('rm-danger', error);
  }

  function lock() {
    const { saving, data, screen } = current;
    el('body').inert = saving;
    el('back').disabled = saving;
    el('submit').disabled = saving || (data.busy && !canSaveWhileBusy(screen)) ||
      (screen === 'merge' && el('options').querySelectorAll(':checked').length < 2);
    if (screen !== 'home') return;
    el('summary').disabled = !data.settings.enabled || !(data.pendingChars || data.pendingDiscussion) || data.busy;
    el('merge').disabled = !data.settings.enabled || data.busy || data.entries.filter(canMerge).length < 2;
    el('backfill').disabled = !data.settings.enabled || data.busy;
  }

  function show(screen, reset = true) {
    const c = current;
    const [heading, action] = screens[screen];
    const { name, originalName } = state.chats[c.chatId];
    c.screen = screen;
    el('title').textContent = heading;
    el('context').textContent = [name || originalName, screen !== 'home' && '《' + c.data.title + '》'].filter(Boolean).join(' · ');
    el('back').hidden = screen === 'home';
    el('cost').hidden = !['settings', 'summary', 'merge', 'backfill', 'inherit'].includes(screen);
    el('submit').hidden = !action;
    el('submit').textContent = action || '';
    el('submit').classList.toggle('rm-danger', screen === 'remove');
    for (const panel of dialog.querySelectorAll('[data-view]')) {
      panel.hidden = !panel.dataset.view.split(' ').includes(screen);
      for (const control of panel.querySelectorAll('input, select, textarea')) control.disabled = panel.hidden;
    }
    if (screen === 'settings') settingsFields();
    lock();
    message(c.data.busy || screen === 'home' ? c.data.status : '');
    if (reset) {
      el('body').scrollTop = 0;
      el('title').focus({ preventScroll: true });
    }
  }

  function home() {
    const { character, override, settings, seenPages, seenChars, pendingChars, pendingDiscussion, entries, hasChapters } = current.data;
    const hint = (id, text) => { el(id).querySelector('small').textContent = text; };
    el('progress').textContent = '记录了 ' + seenPages + ' 页中的 ' + seenChars + ' 字';
    hint('character', enabled(character.enabled));
    hint('book-settings', override ? enabled(override.enabled) : '跟随角色');
    hint('history', entries.length + ' 条');
    hint('summary', pendingChars ? pendingChars + ' 字待总结' : pendingDiscussion ? '有新讨论' : '暂无新内容');
    hint('merge', entries.filter(canMerge).length + ' 份可选');
    const info = [];
    if (settings.enabled) {
      info.push('日常聊天调用' + enabled(settings.daily) + '。');
      if (settings.auto === 'chapter' && !hasChapters) info.push(el('chapter-note').textContent);
    } else {
      info.push('本书未开启共读记忆。可手动填写和管理已有记忆，开启后可总结、合并和用 AI 补充。');
    }
    el('info').textContent = info.join('');
    show('home');
  }

  function keepHint(checkbox, hint) {
    el(hint).textContent = el(checkbox).checked
      ? '原记忆仍可查看，不会重复合并。'
      : '合并成功后会删除原记忆，无法恢复。';
  }

  function settingsFields() {
    const auto = el('auto').value;
    const threshold = el('threshold'), count = el('count');
    threshold.parentElement.hidden = threshold.disabled = !['pages', 'chars'].includes(auto);
    el('unit').textContent = auto === 'pages' ? '每读多少页总结一次' : '每读多少字总结一次';
    count.parentElement.hidden = count.disabled = !el('auto-merge').checked;
    el('chapter-note').hidden = auto !== 'chapter' || current.data.hasChapters;
    keepHint('keep', 'keep-note');
  }

  function settings(scope) {
    current.scope = scope;
    const { character, override, settings } = current.data;
    const general = scope === 'character';
    const config = general ? character : settings;
    el('scope').textContent = general
      ? '适用于当前角色的所有书，已单独设置的书不受影响。'
      : '保存后只对这本书生效，不再跟随角色设置。';
    el('inherit').hidden = general || !override;
    el('enabled').checked = config.enabled;
    el('daily').checked = config.daily;
    el('auto').value = config.auto;
    el('threshold').value = config.threshold ?? '';
    el('auto-merge').checked = Boolean(config.mergeCount);
    el('count').value = config.mergeCount ?? '';
    el('keep').checked = config.keepSources;
    show('settings');
    el('title').textContent = general ? '角色统一设置' : '本书单独设置';
  }

  function readSettings() {
    return {
      enabled: el('enabled').checked, daily: el('daily').checked, auto: el('auto').value,
      threshold: el('threshold').disabled ? null : el('threshold').valueAsNumber,
      mergeCount: el('count').disabled ? null : el('count').valueAsNumber,
      keepSources: el('keep').checked
    };
  }

  function metadata(entry) {
    const label = entry.kind === 'merge' ? '第 ' + entry.level + ' 级大总结' : kinds[entry.kind];
    const pages = entry.from && '第 ' + (entry.from === entry.to ? entry.from : entry.from + '–' + entry.to) + ' 页';
    const date = new Date(entry.createdAt).toLocaleDateString('zh-CN');
    return [label, pages, date, entry.mergedInto && '已合并', entry.available === false && '暂不可调用'].filter(Boolean).join(' · ');
  }

  function editor(entry) {
    current.entry = entry;
    el('text').value = entry?.text || '';
    el('entry-info').textContent = entry
      ? metadata(entry) + (entry.mergedInto ? '。修改或删除来源不会改动已有的大总结。' : '')
      : '这段文字会保存为你和当前角色的共读记忆，开启后可供角色回忆。';
    if (entry?.available === false) el('entry-info').textContent += ' 原文已变化，或记忆超出了当前阅读截止点。';
    el('delete').hidden = !entry;
    show(entry ? 'entry' : 'manual');
  }

  function entries(merge = false, reset = true) {
    const { entries, settings } = current.data;
    const rows = entries.filter(e => !merge || canMerge(e)).sort((a, b) => b.createdAt - a.createdAt);
    const list = el(merge ? 'options' : 'entries');
    list.replaceChildren();
    for (const entry of rows) {
      const row = document.createElement(merge ? 'label' : 'button');
      row.className = 'rm-entry';
      if (merge) {
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.value = entry.id;
        row.append(check);
      } else {
        row.type = 'button';
        row.onclick = () => {
          current.historyPosition = el('body').scrollTop;
          editor(entry);
        };
      }
      const content = document.createElement('span');
      const info = document.createElement('small');
      const preview = document.createElement('span');
      info.textContent = metadata(entry);
      preview.textContent = entry.text.slice(0, 160);
      preview.className = 'rm-preview';
      content.append(info, preview);
      row.append(content);
      list.append(row);
    }
    if (merge) {
      el('keep-selected').checked = settings.keepSources;
      keepHint('keep-selected', 'merge-note');
    } else {
      el('history-info').textContent = rows.length ? '共 ' + rows.length + ' 条。点开可查看全文、编辑或删除。' : '这本书还没有共读记忆。';
    }
    show(merge ? 'merge' : 'history', reset);
  }

  function backfill() {
    const { totalPages } = current.data;
    el('instruction').value = '';
    el('range-info').textContent = '全书共 ' + totalPages + ' 页。可直接填写页码，也可以从上面的描述中识别。';
    for (const id of ['from', 'to']) {
      el(id).value = '';
      el(id).max = totalPages;
    }
    current.parsed = false;
    show('backfill');
  }

  function back() {
    switch (current.screen) {
      case 'home': dialog.close(); break;
      case 'remove': show('entry'); break;
      case 'inherit': show('settings'); el('title').textContent = '本书单独设置'; break;
      case 'entry':
        entries();
        el('body').scrollTop = current.historyPosition;
        break;
      default: home();
    }
  }

  async function loadBook(c, bookId, target = 'home', feedback = '') {
    // 书籍读完才替换视图，避免慢请求将其他书的设置显示在当前书名下。
    const request = c.request = Symbol();
    el('body').inert = true;
    el('submit').disabled = true;
    message('正在读取…');
    try {
      const data = await engine().view(c.chatId, bookId);
      if (current !== c || request !== c.request) return;
      if (state.activeChatId !== c.chatId) return dialog.close();
      c.bookId = bookId;
      c.data = data;
      el('book').value = bookId;
      if (target === 'history') entries();
      else home();
      if (feedback && !data.busy) message(feedback);
    } catch (error) {
      if (current !== c || request !== c.request) return;
      if (c.data) {
        el('book').value = c.bookId;
        lock();
      }
      message(error.message || '读取记忆失败，请重新打开。', true);
    } finally {
      if (current === c && request === c.request) {
        c.request = null;
        el('body').inert = false;
      }
    }
  }

  async function open(chatId, bookId) {
    if (!chatId || chatId !== state.activeChatId || !state.chats[chatId]) return;
    const c = current = { chatId, saving: false, screen: 'home' };
    dialog.querySelectorAll('[data-view]').forEach(panel => { panel.hidden = true; });
    el('body').inert = false;
    el('title').textContent = '共读记忆';
    el('context').textContent = state.chats[chatId].name || '';
    el('back').hidden = el('submit').hidden = el('cost').hidden = true;
    message('正在读取书库…');
    if (!dialog.open) dialog.showModal();
    try {
      const books = await engine().list(chatId);
      if (current !== c) return;
      if (!books.length) return message('请先在「一起读书」的书库里导入一本书。');
      el('book').replaceChildren(...books.map(book => new Option(book.title, book.id)));
      const id = bookId ?? engine().currentBook(chatId);
      await loadBook(c, books.find(book => book.id === id)?.id ?? books[0].id);
    } catch (error) {
      if (current === c) message(error.message || '读取书库失败。', true);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const c = current;
    if (!c?.data || c.saving || (c.data.busy && !canSaveWhileBusy(c.screen)) || el('submit').hidden) return;
    if (c.chatId !== state.activeChatId) return dialog.close();
    const { chatId, bookId, screen, data } = c;
    const api = engine();
    let feedback = '记忆已保存。', target = 'history';
    c.saving = true;
    lock();
    message('正在处理…');
    try {
      switch (screen) {
        case 'settings':
        case 'inherit':
          await api.configure(chatId, bookId, screen === 'inherit' ? 'inherit' : c.scope, readSettings());
          feedback = '设置已保存。';
          target = 'home';
          break;
        case 'summary': await api.summarize(chatId, bookId); break;
        case 'backfill': {
          const from = el('from').valueAsNumber, to = el('to').valueAsNumber;
          if (from > to) throw new Error('结束页不能小于起始页。');
          await api.backfill(chatId, bookId, { from, to, instruction: el('instruction').value.trim() });
          break;
        }
        case 'merge': {
          const checked = new Set([...el('options').querySelectorAll(':checked')].map(item => item.value));
          const ids = data.entries.filter(e => checked.has(String(e.id))).map(e => e.id);
          if (ids.length < 2) throw new Error('请选择至少两份记忆。');
          await api.merge(chatId, bookId, ids, el('keep-selected').checked);
          break;
        }
        case 'manual':
        case 'entry': {
          const text = el('text').value.trim();
          if (!text) throw new Error('请填写记忆内容。');
          if (screen === 'manual') await api.add(chatId, bookId, text);
          else await api.edit(chatId, bookId, c.entry.id, text);
          break;
        }
        case 'remove':
          await api.remove(chatId, bookId, c.entry.id);
          feedback = '记忆已删除。';
          break;
      }
      if (current === c) {
        c.saving = false;
        await loadBook(c, bookId, target, feedback);
      }
    } catch (error) {
      if (current === c) {
        c.saving = false;
        lock();
        message(error.message || '操作失败，请重试。', true);
      }
    }
  }

  el('form').onsubmit = submit;
  el('book').onchange = () => loadBook(current, Number(el('book').value));
  el('character').onclick = () => settings('character');
  el('book-settings').onclick = () => settings('book');
  el('inherit').onclick = () => {
    const { character } = current.data;
    el('inherit-info').textContent = '角色统一设置下，共读记忆' + enabled(character.enabled) + '，日常调用' +
      (character.enabled && character.daily ? '已开启。' : '已关闭。');
    show('inherit');
  };
  el('auto').onchange = () => {
    el('threshold').value = '';
    settingsFields();
  };
  el('auto-merge').onchange = el('keep').onchange = settingsFields;
  el('summary').onclick = () => {
    const { pendingChars, pendingDiscussion } = current.data;
    const materials = [pendingChars && pendingChars + ' 字原文', pendingDiscussion && '新讨论'].filter(Boolean);
    el('summary-info').textContent = '将整理这本书尚未总结的' + materials.join('和') + '。';
    show('summary');
  };
  el('merge').onclick = () => entries(true);
  el('keep-selected').onchange = () => keepHint('keep-selected', 'merge-note');
  el('options').onchange = lock;
  el('history').onclick = () => entries();
  el('manual').onclick = () => editor(null);
  el('backfill').onclick = backfill;
  el('instruction').oninput = () => {
    const range = engine().parseRange(el('instruction').value, current.data.totalPages);
    if (range || current.parsed) {
      el('from').value = range?.from ?? '';
      el('to').value = range?.to ?? '';
    }
    current.parsed = Boolean(range);
  };
  el('from').oninput = el('to').oninput = () => { current.parsed = false; };
  el('delete').onclick = () => {
    el('excerpt').textContent = current.entry.text.slice(0, 150);
    show('remove');
  };
  el('back').onclick = back;
  el('close').onclick = () => dialog.close();
  dialog.oncancel = event => {
    if (current?.screen !== 'home' && !current?.saving) {
      event.preventDefault();
      back();
    }
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    current = null;
    el('form').reset();
    for (const id of ['entries', 'options', 'book']) el(id).replaceChildren();
  };
  window.addEventListener('reading-memory-status', ({ detail }) => {
    const c = current;
    if (!c?.data || c.request || c.chatId !== detail.chatId || c.bookId !== detail.bookId) return;
    const wasBusy = c.data.busy;
    c.data.busy = detail.busy;
    c.data.status = detail.status;
    message(detail.status);
    lock();
    if (wasBusy && !detail.busy && !c.saving && ['home', 'history'].includes(c.screen)) {
      void loadBook(c, c.bookId, c.screen);
    }
  });
  for (const id of ['reading-open-memory', 'memory-open-reading']) {
    document.getElementById(id)?.addEventListener('click', () => open(state.activeChatId));
  }
  window.ReadingMemoryUI = { open };
})();
