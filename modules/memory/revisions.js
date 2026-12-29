// 回收站与当前记忆分开存放。来源只记消息标记，同一次提取的多条记录共用一组标记。
(() => {
  'use strict';
  const DAY = 86400000;
  const makeId = () => window.crypto?.randomUUID?.() || 'mr_' + Date.now() + '_' + Math.random().toString(36).slice(2);
  const copy = value => structuredClone(value);
  const busy = new WeakSet();
  const lists = { D: 'decisions', P: 'plans', M: 'emotions' };
  const days = n => Number.isSafeInteger(n) && n > 0 && n <= Math.floor((8640000000000000 - Date.now()) / DAY);
  const globalDays = () => days(state.globalSettings.memoryBinDays) ? state.globalSettings.memoryBinDays : 7;
  const retention = chat => days(chat.settings?.memoryBinDays) ? chat.settings.memoryBinDays : globalDays();
  const expires = (chat, item) => item.at + DAY * retention(chat);
  const trash = chat => (chat.memoryBin || []).filter(item => expires(chat, item) > Date.now());
  const unavailable = '找不到完整的原聊天记录，无法重新总结。';

  // 结构化表格使用不同的存储方式。按页面顺序展开，保存时再还原，不把来源写进角色读取的表格。
  function tableRows(chat) {
    const mem = chat.structuredMemory;
    if (!mem) return [];
    const links = new Map((chat.memoryRowLinks || []).map(link => [link.key, link]));
    const rows = [], counts = new Map();
    function add(category, value, name = '') {
      const index = counts.get(category) || 0;
      counts.set(category, index + 1);
      const data = { category, name, value };
      const key = JSON.stringify(data);
      const link = links.get(key);
      rows.push({ data, index, key, slot: link?.slot || key, batch: link?.batch, ordinal: link?.ordinal });
      links.delete(key);
    }
    for (const [name, value] of Object.entries(mem.facts || {})) add('F', value, name);
    if (mem.relationship) add('R', mem.relationship);
    for (const month of Object.keys(mem.events || {}).sort()) {
      for (const value of mem.events[month].split('|')) add('E', value, month);
    }
    for (const [code, field] of Object.entries(lists)) for (const value of mem[field] || []) add(code, value);
    for (const code of Object.keys(mem._customCategories || {})) for (const value of mem._custom[code] || []) add(code, value);
    return rows;
  }

  function active(chat, kind) {
    if (kind === 'table') return tableRows(chat);
    if (kind === 'vector') return (chat.variableMemory?.fragments || []).map((data, index) =>
      ({ data, index, slot: data.id, batch: data.revisionBatch }));
    return (chat.longTermMemory || []).map((data, index) =>
      ({ data, index, slot: data.normalMemoryId || 'old-' + data.timestamp + '-' + index }));
  }

  function writeTable(chat, rows) {
    const mem = window.structuredMemoryManager.getStructuredMemory(chat);
    mem.facts = {};
    mem.relationship = '';
    mem.events = {};
    for (const field of Object.values(lists)) mem[field] = [];
    for (const code of Object.keys(mem._customCategories)) mem._custom[code] = [];
    for (const { data: { category, value, name } } of rows) {
      if (category === 'F') {
        if (Object.hasOwn(mem.facts, name) || name === '__proto__') throw new Error('这项偏好已有其他记录，已保留当前内容。');
        mem.facts[name] = value;
      } else if (category === 'R') {
        if (mem.relationship) throw new Error('关系记录已有其他内容，未覆盖。');
        mem.relationship = value;
      } else if (category === 'E') {
        mem.events[name] = mem.events[name] ? mem.events[name] + '|' + value : value;
      } else if (Object.hasOwn(lists, category)) {
        mem[lists[category]].push(value);
      } else if (Object.hasOwn(mem._customCategories, category)) {
        mem._custom[category].push(value);
      } else throw new Error('原分类已删除，无法放回这条记忆。');
    }
    chat.memoryRowLinks = linksFor(rows);
  }

  function linksFor(rows) {
    return rows.filter(row => row.batch || row.slot !== row.key)
      .map(({ key, slot, batch, ordinal }) => ({ key, slot, batch, ordinal }));
  }

  function editTable(chat, category, index, content) {
    const before = tableRows(chat);
    const old = before.find(r => r.data.category === category && r.index === index);
    window.structuredMemoryManager.editEntry(chat, category, index, content);
    if (!old) return;
    const after = tableRows(chat);
    const originalKeys = new Set(before.map(r => r.key));
    const changed = after.filter(r => r.data.category === category && !originalKeys.has(r.key));
    if (changed.length === 1 && before.length === after.length) {
      Object.assign(changed[0], { slot: old.slot, batch: old.batch, ordinal: old.ordinal });
    }
    chat.memoryRowLinks = linksFor(after);
    pruneSources(chat);
  }

  function trackTable(chat, before, messages) {
    const rows = tableRows(chat);
    const prior = new Set(before.map(row => row.key));
    const existingFacts = new Set(before.filter(row => row.data.category === 'F').map(row => row.data.name));
    const batch = makeId();
    const counts = new Map();
    for (const row of rows) {
      if (prior.has(row.key)) continue;
      // 多批偏好和关系可能已合并为一行，不能把先前的内容算到最后一次提取。
      const mixed = (row.data.category === 'F' && existingFacts.has(row.data.name)) ||
        (row.data.category === 'R' && before.some(old => old.data.category === 'R'));
      row.slot = makeId();
      row.batch = mixed ? undefined : batch;
      row.ordinal = (counts.get(row.data.category) || 0) + 1;
      counts.set(row.data.category, row.ordinal);
    }
    if (rows.some(row => row.batch === batch)) {
      (chat.memoryBatches ||= {})[batch] = { chatId: chat.id, messageKeys: messages.map(window.MemoryExtractionSupport.sourceKey) };
    }
    chat.memoryRowLinks = linksFor(rows);
    pruneSources(chat);
  }

  function trackVector(chat, task, messages, ids, previous) {
    const added = new Set(ids);
    const prior = new Map(previous.map(row => [row.id, row]));
    const batch = task ? (task.revisionBatch ||= makeId()) : makeId();
    let used = false;
    for (const row of chat.variableMemory.fragments) {
      if (!added.has(row.id) && prior.get(row.id)?.previousVersions?.length === row.previousVersions?.length) continue;
      row.revisionBatch = batch;
      used = true;
    }
    if (used) {
      (chat.memoryBatches ||= {})[batch] = { chatId: chat.id,
        messageKeys: task?.sourceKeys || messages.map(window.MemoryExtractionSupport.sourceKey), batchSize: task?.batchSize };
    }
    pruneSources(chat);
  }

  function pruneSources(chat) {
    if (!chat.memoryBatches) return;
    const used = new Set((chat.memoryRowLinks || []).map(link => link.batch));
    for (const row of chat.variableMemory?.fragments || []) used.add(row.revisionBatch);
    for (const item of chat.memoryBin || []) for (const row of item.rows) used.add(row.batch);
    for (const id of Object.keys(chat.memoryBatches)) if (!used.has(id)) delete chat.memoryBatches[id];
  }

  function resolve(chat, row) {
    const ref = row.batch ? chat.memoryBatches?.[row.batch] : row.data.normalMemorySource;
    const source = state.chats[ref?.chatId];
    if (!source || !ref?.messageKeys?.length) throw new Error(unavailable);
    const task = chat.variableMemory?.extractionTask;
    if (row.batch && task?.revisionBatch === row.batch && task.status !== 'completed') {
      throw new Error('这批消息还没有提取完成，暂时不能重新总结。');
    }
    const needed = new Set(ref.messageKeys), found = new Map();
    for (const message of source.history || []) {
      const key = window.MemoryExtractionSupport.sourceKey(message);
      if (!needed.has(key)) continue;
      if (!found.has(key)) found.set(key, []);
      found.get(key).push(message);
    }
    const messages = ref.messageKeys.map(key => found.get(key)?.shift());
    if (messages.some(m => !m || !window.MemoryExtractionSupport.eligible(m))) throw new Error(unavailable);
    return { source, messages, batchSize: ref.batchSize };
  }

  // 只替换本次涉及的字段。生成预览期间和提交前都不写入自动总结的进度。
  async function commit(chat, kind, mutate) {
    if (state.chats[chat.id] !== chat || busy.has(chat)) throw new Error('记忆已变化，请重新打开。');
    if (kind === 'vector' && window.vectorMemoryManager._extractionLocks?.get(chat)) throw new Error('正在整理向量记忆，请稍后再试。');
    if (kind === 'table' && window._structuredMemoryExtractionLocks?.has(chat.id)) throw new Error('正在提取结构化记忆，请稍后再试。');
    const draft = { ...chat, memoryBin: trash(chat), memoryBatches: { ...chat.memoryBatches } };
    const fields = ['memoryBin', 'memoryBatches'];
    if (kind === 'table') {
      fields.push('structuredMemory', 'memoryRowLinks');
      draft.structuredMemory = copy(chat.structuredMemory);
    } else if (kind === 'vector') {
      fields.push('variableMemory');
      draft.variableMemory = { ...chat.variableMemory };
    } else if (kind === 'diary') fields.push('longTermMemory');
    mutate(draft);
    pruneSources(draft);
    const old = fields.map(k => chat[k]);
    busy.add(chat);
    try {
      fields.forEach(k => { chat[k] = draft[k]; });
      await db.chats.put(chat);
    } catch (error) {
      fields.forEach((k, i) => { if (old[i] === undefined) delete chat[k]; else chat[k] = old[i]; });
      throw error;
    } finally { busy.delete(chat); }
  }

  function install(chat, kind, removed, incoming) {
    const removeIds = new Set(removed.map(row => row.slot));
    const rows = active(chat, kind).filter(row => !removeIds.has(row.slot));
    const slots = new Set(rows.map(row => row.slot));
    for (const row of [...incoming].sort((a, b) => a.index - b.index)) {
      if (slots.has(row.slot) || (kind === 'table' && rows.some(r => r.key === row.key))) throw new Error('已有相同的记忆，未替换。');
      slots.add(row.slot);
      let position = row.index;
      if (kind === 'table') {
        const matches = rows.map((r, i) => r.data.category === row.data.category ? i : -1).filter(i => i >= 0);
        position = matches[row.index] ?? (matches.length ? matches.at(-1) + 1 : rows.length);
      }
      rows.splice(Math.min(rows.length, position), 0, row);
    }
    if (kind === 'table') writeTable(chat, rows);
    else if (kind === 'diary') chat.longTermMemory = rows.map(row => row.data);
    else {
      const vm = chat.variableMemory;
      vm.fragments = rows.map(({ data }) => {
        if (!data.linkedMemories?.some(id => removeIds.has(id) && !slots.has(id))) return data;
        return { ...data, linkedMemories: data.linkedMemories.filter(id => !removeIds.has(id) || slots.has(id)) };
      });
      vm.stats = { ...vm.stats, totalFragments: rows.length, lastUpdated: Date.now() };
      vm._retrievalCache = window.vectorMemoryManager._emptyRetrievalCache();
    }
  }

  function archive(chat, kind, rows, whole, replaced) {
    chat.memoryBin.unshift({ id: makeId(), at: Date.now(), kind, rows: copy(rows), whole, replaced });
  }

  async function remove(chat, kind, selected, category) {
    if (!selected.length) return;
    await commit(chat, kind, draft => {
      const rows = active(draft, kind);
      const removed = rows.filter(row => selected.some(sel => kind === 'table'
        ? row.data.category === sel.category && row.index === sel.index : row.slot === sel.id));
      if (removed.length !== selected.length) throw new Error('记忆发生变化，请重新选择。');
      for (const row of removed) {
        if (category) row.custom = copy(draft.structuredMemory._customCategories[category]);
        archive(draft, kind, [row], false, false);
      }
      install(draft, kind, removed, []);
      if (category) window.structuredMemoryManager.deleteCustomCategory(draft, category);
    });
  }

  function current(chat, kind, row, whole) {
    const rows = active(chat, kind);
    if (whole && row.batch) return rows.filter(r => r.batch === row.batch);
    return rows.filter(r => r.slot === row.slot && r.batch === row.batch);
  }

  function exchange(chat, kind, row, whole, incoming, restoreId, verify) {
    return commit(chat, kind, draft => {
      verify?.();
      const outgoing = current(draft, kind, row, whole);
      if (restoreId) {
        const i = draft.memoryBin.findIndex(item => item.id === restoreId);
        if (i < 0) throw new Error('这份记忆已过期或已移除。');
        draft.memoryBin.splice(i, 1);
      }
      if (outgoing.length) archive(draft, kind, outgoing, whole, true);
      if (kind === 'table') {
        for (const item of incoming) {
          if (item.custom && !draft.structuredMemory._customCategories[item.data.category]) {
            draft.structuredMemory._customCategories[item.data.category] = copy(item.custom);
          }
        }
      }
      install(draft, kind, outgoing, copy(incoming));
    });
  }

  const restore = (chat, item) => exchange(chat, item.kind, item.rows[0], item.whole, item.rows, item.id);
  const erase = (chat, item) => commit(chat, null, draft => {
    draft.memoryBin = draft.memoryBin.filter(row => row.id !== item.id);
  });

  async function cleanExpired() {
    for (const chat of Object.values(state.chats)) {
      if (!chat.memoryBin?.length || trash(chat).length === chat.memoryBin.length || busy.has(chat)) continue;
      try { await commit(chat, null, () => {}); }
      catch (error) { console.warn('清理已到期的记忆失败', error); }
    }
  }

  async function configure(chat, globalValue, ownValue) {
    if (!days(globalValue) || (ownValue !== null && !days(ownValue))) throw new Error('保留天数请填写正整数。');
    if (state.chats[chat.id] !== chat) throw new Error('角色已变化，请重新打开。');
    const settings = { ...chat.settings };
    if (ownValue === null) delete settings.memoryBinDays;
    else settings.memoryBinDays = ownValue;
    await db.transaction('rw', db.globalSettings, db.chats, async () => {
      await db.globalSettings.put({ ...state.globalSettings, memoryBinDays: globalValue });
      await db.chats.put({ ...chat, settings });
    });
    state.globalSettings.memoryBinDays = globalValue;
    chat.settings = settings;
    await cleanExpired();
  }

  window.MemoryRevisions = { makeId, globalDays, retention, expires, trash, tableRows, active, current, trackTable, trackVector,
    resolve, editTable, pruneSources, remove, restore, erase, exchange, cleanExpired, configure };
})();
