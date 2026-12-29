// 生成阶段只使用原批次消息。沿用现有总结请求、解析和向量生成，预览通过后才交换记录。
(() => {
  'use strict';
  const api = window.MemoryRevisions;
  const changed = '原记忆已变化，请重新打开后再试。';
  const empty = '没有生成有效的新记忆，原记忆未改变。';

  function describe(kind, row) {
    const { category, name, value, content } = row.data;
    if (kind === 'diary') return content;
    if (kind === 'vector') return (window.vectorMemoryManager.DEFAULT_CATEGORIES[category]?.name || category) + ' · ' + content;
    const label = window.structuredMemoryManager.DEFAULT_CATEGORIES[category]?.name || category;
    return label + ' · ' + (name ? name + (category === 'F' ? ' = ' : ' ') : '') + value;
  }

  function scope(chat, kind, row, whole, item) {
    const selected = api.current(chat, kind, row, whole);
    const expected = JSON.stringify(selected.map(r => [r.slot, r.batch, r.data]));
    function check() {
      if (state.chats[chat.id] !== chat || (item && !api.trash(chat).some(r => r.id === item.id))) throw new Error(changed);
      const now = api.current(chat, kind, row, whole);
      if ((!item && !now.some(r => r.slot === row.slot)) ||
          JSON.stringify(now.map(r => [r.slot, r.batch, r.data])) !== expected) throw new Error(changed);
      return api.resolve(chat, row);
    }
    return { chat, kind, row, whole, item, selected, check };
  }

  function instruction(job, messages) {
    const { whole, kind, row, item } = job;
    if (whole) return '\n请只依据这批原对话重新提取，不引用此后的对话。';
    const data = row.data;
    const evidence = new Set(data.sourceMessageKeys);
    const numbers = messages.map((m, i) => evidence.has(window.MemoryExtractionSupport.sourceKey(m)) ? i + 1 : 0).filter(Boolean);
    const hint = item ? (row.ordinal ? '定位到原对话里这一分类的第 ' + row.ordinal + ' 项。' : '') : '\n原条目仅用来定位目标，内容可能有误：' + JSON.stringify(describe(kind, row));
    return '\n本次只重新提取一条记忆。保留原输出格式，分类为 ' + data.category +
      '。仅依据所提供的原对话，不能补入其他话题。' + (numbers.length ? '重点查看消息 ' + numbers.join('、') + '。' : '') + hint;
  }

  async function diary(job, source, messages) {
    const data = job.row.data;
    const text = await triggerAutoSummary(source.id, false, null, { messages, author: job.chat.originalName });
    if (typeof text !== 'string' || !text.trim()) throw new Error(empty);
    return [{ ...job.row, data: { ...data, content: text.trim(), bodyEdited: false } }];
  }

  function assign(job, rows) {
    if (!rows.length) throw new Error(empty);
    if (!job.whole && (rows.length !== 1 || rows[0].data.category !== job.row.data.category)) {
      throw new Error('返回结果与选中的单条记忆不符，未替换。');
    }
    const base = job.selected.length ? job.selected : (job.whole && job.item ? job.item.rows : [job.row]);
    const used = new Set(), counts = new Map();
    return rows.map((row, index) => {
      const previous = !job.whole ? job.row : base.find(r => !used.has(r.slot) && r.data.category === row.data.category);
      if (previous) used.add(previous.slot);
      const slot = previous?.slot || api.makeId();
      const batch = job.row.batch;
      if (job.kind === 'vector') {
        row.data.id = slot;
        row.data.revisionBatch = batch;
        row.data.createdAt = previous?.data.createdAt ?? job.row.data.createdAt;
      }
      const ordinal = job.whole ? (counts.get(row.data.category) || 0) + 1 : job.row.ordinal;
      counts.set(row.data.category, ordinal);
      return { ...row, batch, slot, ordinal, index: previous?.index ?? (job.row.index + index), custom: previous?.custom };
    });
  }

  async function table(job, source, messages) {
    const manager = window.structuredMemoryManager;
    const draft = { ...source, history: messages, structuredMemory: null, memoryRowLinks: [] };
    const mem = manager.getStructuredMemory(draft);
    mem._customCategories = structuredClone(source.structuredMemory?._customCategories || {});
    if (job.row.custom) mem._customCategories[job.row.data.category] = job.row.custom;
    for (const code of Object.keys(mem._customCategories)) mem._custom[code] = [];
    const entries = await executeStructuredSummary(draft, messages, false, { instruction: instruction(job, messages) });
    if (!entries?.length) throw new Error(empty);
    if (!job.whole && entries.length !== 1) throw new Error('没有返回单条记忆，未替换。');
    manager.mergeEntries(draft, entries);
    const protectedRows = api.active(job.chat, 'table').filter(r => !job.selected.some(sel => sel.slot === r.slot));
    const rows = api.tableRows(draft).filter(row => !protectedRows.some(other =>
      other.key === row.key || (other.data.category === row.data.category &&
      (row.data.category === 'R' || (row.data.category === 'F' && row.data.name === other.data.name)))));
    return assign(job, rows);
  }

  async function vector(job, source, messages, batchSize) {
    const manager = window.vectorMemoryManager;
    const vm = source.variableMemory;
    const draft = { ...source, history: messages, variableMemory: { ...vm, fragments: [], stats: { ...vm.stats },
      settings: { ...vm.settings }, _retrievalCache: manager._emptyRetrievalCache(), _migrated: true } };
    const size = job.whole && batchSize > 0 ? batchSize : messages.length;
    for (let offset = 0; offset < messages.length; offset += size) {
      const start = Math.max(0, offset - 5);
      const part = messages.slice(start, offset + size);
      const result = await executeVectorExtraction(draft, part, false, {
        preview: true, signal: job.signal, contextCount: offset - start, instruction: instruction(job, part)
      });
      if (!Array.isArray(result) || (!job.whole && result.length !== 1)) throw new Error(empty);
      await manager.mergeExtractedMemories(draft, result, null, { signal: job.signal });
    }
    return assign(job, api.active(draft, 'vector'));
  }

  async function generate(job) {
    const { source, messages, batchSize } = job.check();
    const run = { diary, table, vector }[job.kind];
    const rows = await run(job, source, messages, batchSize);
    job.check();
    return { rows, apply: () => api.exchange(job.chat, job.kind, job.row, job.whole, rows, null, job.check) };
  }

  Object.assign(api, { describe, scope, generate });
})();
