(() => {
  'use strict';
  const dialog = document.getElementById('beauty-manager');
  if (!dialog) return;
  const $ = selector => dialog.querySelector(selector);
  const action = name => $('[data-bm="' + name + '"]');
  const panel = name => $('[data-panel="' + name + '"]');
  const file = $('input[type=file]');
  const search = $('input[type=search]');
  const rename = $('input[type=text]');
  const toggle = $('[role=switch]');
  const list = $('.bm-list');
  const status = $('.bm-status');
  const viewport = $('.bm-viewport');
  const selected = new Set();
  const all = action('all');
  let type, chatId, rows, visible, imported, current, batch, busy, confirm, resolvePicker;
  const isChat = () => type === 'bubble_theme';
  const key = () => 'ephone-beauty-preview-' + type;
  const table = () => db.appearancePresets;
  const query = () => table().where('type').equals(type).toArray();
  const dropdown = () => document.getElementById(isChat() ? 'theme-preset-select' : 'css-preset-select');
  const stored = async id => {
    const record = await table().get(id);
    if (!record || record.type !== type) throw Error('这份美化已不存在，请重新打开列表。');
    return record;
  };
  const unique = (names, wanted) => {
    let name = wanted.trim(), n = 1;
    while (names.has(name)) name = wanted.trim() + ' (' + n++ + ')';
    names.add(name);
    return name;
  };

  function message(text) {
    status.textContent = text;
    status.hidden = !text;
  }

  function show(name, title) {
    message('');
    if (name !== 'preview') BeautyPreview.clear(viewport);
    dialog.dataset.page = name;
    $('#beauty-title').textContent = title;
    action('back').style.visibility = (name === 'list' && !imported) || resolvePicker ? 'hidden' : 'visible';
    for (const el of dialog.querySelectorAll('[data-panel]')) el.hidden = el.dataset.panel !== name;
    if (!dialog.open) dialog.showModal();
  }

  function finish(applied = false) {
    BeautyPreview.clear(viewport);
    dialog.close();
    list.replaceChildren();
    dialog.querySelectorAll('.bm-details').forEach(el => el.replaceChildren());
    const done = resolvePicker;
    resolvePicker = current = imported = rows = visible = confirm = null;
    selected.clear();
    done?.(applied);
  }

  async function run(task) {
    if (busy) return;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    try { await task(); }
    catch (error) {
      if (dialog.open) message(error.message || '操作失败，请重试。');
      else showToast(error.message || '操作失败，请重试。', 'error');
    } finally {
      busy = false;
      dialog.removeAttribute('aria-busy');
    }
  }

  function reset(nextType) {
    type = nextType;
    chatId = state.activeChatId;
    rows = [];
    imported = null;
    selected.clear();
    batch = false;
    toggle.checked = localStorage.getItem(key()) !== 'off';
    search.value = '';
    list.scrollTop = 0;
  }

  async function refresh() {
    const old = dropdown().value;
    rows = await query();
    if (isChat()) await loadThemePresetsDropdown();
    else await loadCssPresetsDropdown();
    if (rows.some(row => String(row.id) === old)) dropdown().value = old;
    dropdown().dataset.lastApplied = dropdown().value;
  }

  function updateCount() {
    const count = visible.filter(row => selected.has(row.id)).length;
    all.disabled = !visible.length;
    all.checked = count > 0 && count === visible.length;
    all.indeterminate = count > 0 && count < visible.length;
    action('delete').disabled = !selected.size;
    action('delete').textContent = '删除所选（' + selected.size + '）';
  }

  function renderList() {
    const term = search.value.trim().toLocaleLowerCase();
    visible = rows.filter(row => (!imported || imported.has(row.id)) && row.name.toLocaleLowerCase().includes(term));
    const content = document.createDocumentFragment();
    for (const row of visible) {
      const line = document.createElement(batch ? 'label' : 'div');
      line.className = 'bm-row';
      line.dataset.id = row.id;
      const title = document.createElement(batch ? 'span' : 'button');
      title.textContent = row.name;
      if (batch) {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = selected.has(row.id);
        line.append(box, title);
      } else {
        title.type = 'button';
        title.dataset.bm = 'pick';
        line.append(title);
        if (!imported) {
          const edit = document.createElement('button');
          edit.type = 'button';
          edit.dataset.bm = 'edit';
          edit.textContent = '改名';
          edit.setAttribute('aria-label', '改名，' + row.name);
          line.append(edit);
        }
      }
      content.append(line);
    }
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.textContent = term ? '没有找到匹配的美化' : '还没有美化，可以从文件导入。';
      content.append(empty);
    }
    list.replaceChildren(content);
    updateCount();
  }

  function showList() {
    show('list', imported ? '选择美化应用' : isChat() ? '聊天美化' : '全局美化');
    $('.bm-toolbar').hidden = !!imported;
    action('batch').textContent = batch ? '退出批量管理' : '批量管理';
    all.parentElement.hidden = !batch;
    action('import').hidden = batch;
    action('delete').hidden = !batch;
    $('.bm-setting').hidden = batch;
    renderList();
  }

  function back() {
    if (resolvePicker) return finish();
    if (dialog.dataset.page === 'result') return finish();
    if (dialog.dataset.page !== 'list') return showList();
    if (imported || batch) {
      imported = null;
      batch = false;
      selected.clear();
      search.value = '';
      showList();
    } else finish();
  }

  function ask(title, body, details, label, task) {
    confirm = task;
    show('confirm', title);
    panel('confirm').querySelector('p').textContent = body;
    panel('confirm').querySelector('.bm-details').textContent = details;
    action('confirm').textContent = label;
  }

  async function removeSelected() {
    await db.transaction('rw', table(), async () => {
      const ids = [...selected];
      for (const record of await table().bulkGet(ids)) {
        if (!record || record.type !== type || record.name !== rows.find(row => row.id === record.id)?.name)
          throw Error('列表已变动，请重新打开后再选择。');
      }
      await table().bulkDelete(ids);
    });
    batch = false;
    selected.clear();
    await refresh();
    showList();
  }

  async function renameCurrent() {
    const wanted = rename.value.trim();
    if (!wanted) return message('请填写美化名称。');
    const name = await db.transaction('rw', table(), async () => {
      await stored(current.id);
      const names = new Set((await query()).filter(row => row.id !== current.id).map(row => row.name));
      const name = unique(names, wanted);
      await table().update(current.id, { name });
      return name;
    });
    search.value = '';
    await refresh();
    showList();
    if (name !== wanted) message('名称已存在，已改为「' + name + '」。');
  }

  async function importFiles(files) {
    show('result', '正在导入美化');
    action('choose').hidden = action('done').hidden = true;
    const summary = panel('result').querySelector('p');
    const details = panel('result').querySelector('.bm-details');
    details.textContent = '';
    summary.textContent = '正在读取 ' + files.length + ' 个文件…';
    const { records, problems } = await BeautyImport.read(files, type);
    const renamed = [];
    const ids = records.length ? await db.transaction('rw', table(), async () => {
      const names = new Set((await query()).map(row => row.name));
      for (const row of records) {
        const name = unique(names, row.name);
        if (name !== row.name) renamed.push(row.name + ' → ' + name);
        row.name = name;
      }
      return table().bulkAdd(records, { allKeys: true });
    }) : [];
    await refresh();
    imported = new Set(ids);
    search.value = '';
    show('result', ids.length ? '导入完成' : '没有导入美化');
    summary.textContent = '已保存 ' + ids.length + ' 份' + (isChat() ? '聊天美化' : '全局美化') + '。';
    details.textContent = [
      renamed.length ? '同名美化已自动改名\n' + renamed.join('\n') : '',
      problems.length ? '未导入的文件\n' + problems.join('\n') : ''
    ].filter(Boolean).join('\n\n');
    action('done').hidden = false;
    action('done').textContent = ids.length ? '仅保存' : '关闭';
    action('choose').hidden = !ids.length;
    action('back').style.visibility = 'hidden';
  }

  async function preview(view) {
    show('preview', current.name);
    $('.bm-tabs').hidden = isChat();
    for (const tab of $('.bm-tabs').children) tab.setAttribute('aria-pressed', tab.dataset.view === view);
    action('apply').disabled = true;
    try {
      await BeautyPreview.render(viewport, current, view);
      if (dialog.open && dialog.dataset.page === 'preview') action('apply').disabled = false;
    } catch (error) {
      message('预览加载失败，请返回重试。');
      console.error(error);
    }
  }

  function choose(row) {
    current = row;
    if (toggle.checked) {
      void preview(isChat() ? 'chat' : 'home');
      return;
    }
    return apply();
  }

  async function apply(confirmed = false) {
    if (resolvePicker) return finish(true);
    const chat = state.chats[chatId];
    if (isChat() && (!chat || chatId !== state.activeChatId)) throw Error('聊天已切换，请重新打开。');
    const input = document.getElementById(isChat() ? 'custom-css-input' : 'global-css-input');
    const previous = (isChat() ? chat.settings.customCss : state.globalSettings.globalCss) || '';
    const css = isChat() ? current.value.custom || '' : current.value;
    if (!confirmed && input.value.trim() !== previous.trim() && input.value.trim() !== css.trim()) {
      return ask('替换未保存的美化？', '应用后会替换编辑框里尚未保存的美化代码。', current.name, '确认应用', () => apply(true));
    }
    const record = await stored(current.id);
    if (JSON.stringify(record.value) !== JSON.stringify(current.value)) throw Error('这份美化已更新，请重新选择。');
    if (isChat()) {
      const radio = Array.from(document.getElementsByName('theme-select')).find(el => el.value === record.value.base)
        || document.getElementById('theme-default');
      const changes = { 'settings.theme': radio.value, 'settings.customCss': css };
      if (!await db.chats.update(chatId, changes)) throw Error('聊天不存在，未应用美化。');
      Object.assign(chat.settings, { theme: radio.value, customCss: css });
      radio.checked = true;
      input.value = css;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      applyScopedCss(css, '#chat-messages', 'custom-bubble-style', chat);
    } else {
      await db.transaction('rw', db.globalSettings, async () => {
        if (!await db.globalSettings.update('main', { globalCss: css }))
          await db.globalSettings.add({ ...state.globalSettings, id: 'main', globalCss: css });
      });
      state.globalSettings.globalCss = css;
      input.value = css;
      input.dataset.importedName = '';
      applyGlobalCss(css);
    }
    dropdown().value = dropdown().dataset.lastApplied = String(record.id);
    finish(true);
    showToast('已应用「' + record.name + '」');
  }

  file.accept = BeautyImport.accept;
  file.addEventListener('change', () => {
    const files = Array.from(file.files);
    file.value = '';
    if (files.length) run(() => importFiles(files));
  });
  for (const group of document.querySelectorAll('[data-beauty-type]')) {
    group.addEventListener('click', event => {
      const button = event.target.closest('[data-beauty]');
      if (!button || busy || dialog.open) return;
      reset(group.dataset.beautyType);
      if (button.dataset.beauty === 'import') file.click();
      else run(async () => { rows = await query(); showList(); });
    });
  }
  search.addEventListener('input', () => { list.scrollTop = 0; renderList(); });
  toggle.addEventListener('change', () => localStorage.setItem(key(), toggle.checked ? 'on' : 'off'));
  all.addEventListener('change', () => {
    visible.forEach(row => all.checked ? selected.add(row.id) : selected.delete(row.id));
    renderList();
  });
  list.addEventListener('change', event => {
    const id = Number(event.target.closest('.bm-row').dataset.id);
    if (event.target.checked) selected.add(id);
    else selected.delete(id);
    updateCount();
  });
  $('form').addEventListener('submit', event => { event.preventDefault(); run(renameCurrent); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); if (!busy) back(); });
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    if (button.dataset.view) return void preview(button.dataset.view);
    const row = rows?.find(item => item.id === Number(button.closest('.bm-row')?.dataset.id));
    switch (button.dataset.bm) {
      case 'back': return back();
      case 'close':
      case 'done': return finish();
      case 'import': return file.click();
      case 'choose': return showList();
      case 'batch':
        selected.clear();
        batch = !batch;
        return showList();
      case 'edit':
        current = row;
        show('rename', '修改名称');
        rename.value = row.name;
        rename.focus();
        rename.select();
        break;
      case 'delete':
        ask('删除 ' + selected.size + ' 份美化？', '只从列表移除，正在使用的效果会保留。删除后无法撤销。',
          rows.filter(item => selected.has(item.id)).map(item => item.name).join('\n'), '确认删除', removeSelected);
        break;
      case 'confirm': return run(confirm);
      case 'pick': return run(() => choose(row));
      case 'apply': return run(() => apply());
    }
  });

  // 原下拉框继续沿用原有的未保存提醒和「完成」流程，预览取消时恢复之前的选项。
  window.BeautyManager = {
    async confirmSelection(record) {
      if (dialog.open || busy) return false;
      reset(record.type);
      const select = dropdown();
      const previous = select.dataset.lastApplied || '';
      const ok = !toggle.checked || await new Promise(resolve => {
        resolvePicker = resolve;
        choose(record);
      });
      if (ok) select.dataset.lastApplied = String(record.id);
      else select.value = previous;
      return ok;
    }
  };
})();
