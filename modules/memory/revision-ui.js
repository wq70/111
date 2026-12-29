(() => {
  'use strict';
  const api = window.MemoryRevisions;
  const labels = { diary: '日记', table: '结构化记忆', vector: '向量记忆' };
  const el = id => document.getElementById(id);
  const dialog = el('memory-revision-dialog');
  const body = el('mr-body'), footer = el('mr-actions'), status = el('mr-status');
  const date = stamp => new Date(stamp).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  let page = 0, saving = false, pending = null;
  function node(parent, tag, text, cls) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    parent.appendChild(element);
    return element;
  }
  function escape(text) {
    const span = document.createElement('span');
    span.textContent = text;
    return span.innerHTML;
  }
  function close() {
    if (saving) return;
    pending?.abort();
    pending = null;
    page++;
    dialog.close();
    body.replaceChildren();
    footer.replaceChildren();
    status.textContent = '';
  }
  function screen(title) {
    pending?.abort();
    pending = null;
    page++;
    el('mr-title').textContent = title;
    body.replaceChildren();
    footer.replaceChildren();
    status.textContent = '';
    if (!dialog.open) dialog.showModal();
    body.scrollTop = 0;
    el('mr-close').focus({ preventScroll: true });
    return page;
  }
  function button(parent, label, fn, cls) {
    const btn = node(parent, 'button', label, cls);
    btn.type = 'button';
    btn.onclick = async event => {
      event.stopPropagation();
      if (saving || btn.disabled) return;
      const here = page;
      btn.disabled = true;
      try { await fn(); }
      catch (error) {
        if (here === page && dialog.open) status.textContent = error.message;
        else if (!dialog.open) showToast(error.message, 'error');
      } finally { btn.disabled = false; }
    };
    return btn;
  }
  const action = (label, fn, cls) => button(footer, label, fn, cls);
  const note = text => node(body, 'p', text, 'mr-note');
  function section(title, kind, rows) {
    node(body, 'h3', title);
    rows.forEach(row => node(body, 'div', api.describe(kind, row), 'mr-text'));
  }
  function refresh() {
    const visible = el('memory-tab-bar').querySelector('.active')?.dataset.tab || 'original';
    switchMemoryTab(visible);
  }
  async function save(fn, done) {
    saving = true;
    try { await fn(); }
    finally { saving = false; }
    done();
  }

  function settings(chat) {
    screen('保留天数');
    function field(title, n) {
      const label = node(body, 'label', title, 'mr-field');
      const input = node(label, 'input');
      input.type = 'number';
      input.inputMode = 'numeric';
      input.min = '1';
      input.step = '1';
      input.value = n;
      return input;
    }
    const global = field('全局保留天数', api.globalDays());
    const own = field((chat.name || '此角色') + ' 单独保留天数', chat.settings.memoryBinDays ?? '');
    own.placeholder = '跟随全局';
    note('单独设置优先。清空第二栏并保存，就会跟随全局设置。');
    note('从移入回收站时开始计时。缩短天数后，已经到期的记忆会被彻底删除。');
    action('取消', () => bin(chat));
    action('保存', async () => {
      if (!global.value || !global.validity.valid || !own.validity.valid) throw new Error('保留天数请填写正整数。');
      const globalDays = global.valueAsNumber, ownDays = own.value ? own.valueAsNumber : null;
      const count = Object.values(state.chats).reduce((sum, other) => {
        const days = (other === chat ? ownDays : other.settings?.memoryBinDays) ?? globalDays;
        return sum + api.trash(other).filter(item => item.at + days * 86400000 <= Date.now()).length;
      }, 0);
      const apply = () => save(() => api.configure(chat, globalDays, ownDays), () => bin(chat));
      if (!count) return apply();
      screen('确认缩短保留时间');
      note('保存后将立即彻底删除 ' + count + ' 份到期记忆，无法恢复。');
      action('取消', () => settings(chat));
      action('确认保存', apply, 'mr-danger');
    }, 'mr-primary');
  }

  function bin(chat) {
    screen('记忆回收站');
    const owner = state.chats[state.activeChatId];
    if (owner?.isGroup) {
      const select = node(body, 'select', null, 'mr-select');
      select.setAttribute('aria-label', '查看回收站');
      for (const role of [owner, ...owner.members.map(m => state.chats[m.id]).filter(Boolean)]) {
        const option = node(select, 'option', role.name);
        option.value = role.id;
        option.selected = role === chat;
      }
      select.onchange = () => bin(state.chats[select.value]);
    }
    const origin = chat.settings.memoryBinDays ? '单独设置' : '跟随全局';
    button(body, '保留 ' + api.retention(chat) + ' 天 · ' + origin + '　›', () => settings(chat), 'mr-config');
    note('角色无法读取回收站里的记忆。到期后自动清理。');
    const items = api.trash(chat);
    if (!items.length) note('回收站是空的。');
    for (const item of items) {
      const open = button(body, '', () => detail(chat, item), 'mr-item');
      node(open, 'span', labels[item.kind] + (item.replaced ? ' · 已替换' : ' · 已删除') +
        (item.rows.length > 1 ? ' · ' + item.rows.length + ' 条' : ''), 'mr-caption');
      node(open, 'span', api.describe(item.kind, item.rows[0]), 'mr-snippet');
      node(open, 'span', date(item.at) + ' 移入　' + date(api.expires(chat, item)) + ' 到期', 'mr-note');
    }
  }

  function detail(chat, item) {
    screen('回收站 · ' + labels[item.kind]);
    const back = () => bin(chat);
    const rows = api.current(chat, item.kind, item.rows[0], item.whole);
    if (rows.length) note('恢复后，下面的当前版本会移入回收站。');
    section('待恢复', item.kind, item.rows);
    if (rows.length) section('当前版本', item.kind, rows);
    const selected = item.rows.length > 1 ? node(body, 'select', null, 'mr-select') : null;
    if (selected) {
      selected.setAttribute('aria-label', '选择要重新总结的条目');
      item.rows.forEach((row, i) => { node(selected, 'option', (i + 1) + '. ' + api.describe(item.kind, row)).value = i; });
    }
    button(body, '重新总结', () => start(chat, item.kind, item.rows[selected?.value || 0], item), 'mr-config');
    action('返回', back);
    action('彻底删除', () => {
      screen('彻底删除这份记忆？');
      note('删除后无法恢复。原聊天记录不会被删除。');
      action('取消', () => detail(chat, item));
      action('彻底删除', () => save(() => api.erase(chat, item), back), 'mr-danger');
    }, 'mr-danger');
    action('恢复原记忆', () => save(() => api.restore(chat, item), () => { refresh(); back(); }), 'mr-primary');
  }

  function start(chat, kind, row, item = null) {
    const back = item ? () => detail(chat, item) : close;
    screen('重新总结');
    action('取消', back);
    if (!row) { note('请重新打开这条记忆。'); return; }
    let range;
    try { range = api.resolve(chat, row); }
    catch (error) { note(error.message); return; }
    const messages = range.messages;
    node(body, 'h3', '原聊天共 ' + messages.length + ' 条');
    note(date(messages[0].timestamp) + ' 至 ' + date(messages.at(-1).timestamp));
    note('会调用已设置的人工智能服务并消耗额度。先预览，确认后才会替换。自动总结进度不变。');
    section('选中的记忆', kind, [row]);
    const run = async whole => {
      const job = api.scope(chat, kind, row, whole, item);
      const here = screen('正在重新总结');
      pending = new AbortController();
      job.signal = pending.signal;
      note('原记忆保持不变。关闭后会丢弃这次结果，已发出的请求仍可能计费。');
      action('取消', back);
      let result;
      try { result = await api.generate(job); }
      catch (error) {
        if (page === here) { screen('未能重新总结'); note(error.message); action('返回', back); }
        return;
      }
      if (here !== page || !dialog.open) return;
      screen('对比新旧记忆');
      if (item) section('回收站中的版本', kind, whole ? item.rows : [row]);
      if (job.selected.length) section('当前版本', kind, job.selected);
      section('新总结', kind, result.rows);
      note(job.selected.length ? '确认后，当前版本会移入回收站。' : '确认后，新总结会放回长期记忆。');
      action('取消', back);
      action(job.selected.length ? '确认替换' : '确认放回', () => save(result.apply, () => {
        refresh();
        close();
        showToast('新总结已保存', 'success');
      }), 'mr-primary');
    };
    if (kind === 'diary') action('开始总结', () => run(false), 'mr-primary');
    else {
      action('仅这一条', () => run(false));
      action('整批重做', () => run(true), 'mr-primary');
    }
  }

  function attachDiary(parent, memory) {
    button(parent, '重新总结', () => {
      const chat = state.chats[memory.authorChatId];
      const row = api.active(chat, 'diary').find(r => memory.normalMemoryId ? r.slot === memory.normalMemoryId : r.data.timestamp === memory.timestamp);
      start(chat, 'diary', row);
    }, 'mr-redo');
  }

  function attachList(chat, kind, container) {
    const table = kind === 'table';
    const buttons = container.querySelectorAll(table ? '.sm-delete-btn' : '.vm-delete-frag-btn');
    for (const btn of buttons) {
      const row = btn.closest(table ? '.sm-item-row' : '.vm-item-row');
      const parent = row.querySelector(table ? '.sm-item-content' : '.vm-item-main');
      const targetArea = table ? document.createElement('div') : parent;
      if (table) {
        targetArea.className = 'mr-table-content';
        parent.replaceWith(targetArea);
        targetArea.appendChild(parent);
      }
      button(targetArea, '重新总结', () => {
        const target = api.active(chat, kind).find(r => table
          ? r.data.category === btn.dataset.category && r.index === Number(btn.dataset.index) : r.slot === btn.dataset.id);
        start(chat, kind, target);
      }, 'mr-redo');
    }
  }

  async function remove(chat, kind, selected) {
    const ok = await showCustomConfirm('移入回收站', '将选中的 ' + selected.length + ' 条记忆移入回收站？可在 ' + api.retention(chat) + ' 天内恢复。');
    if (!ok) return;
    try {
      await api.remove(chat, kind, selected);
      refresh();
    } catch (error) { showToast(error.message, 'error'); }
  }

  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  el('mr-close').onclick = close;
  el('memory-open-bin').onclick = async () => {
    await api.cleanExpired();
    bin(state.chats[state.activeChatId]);
  };
  window.MemoryRevisionUI = { attachDiary, attachList, remove, escape };
})();
