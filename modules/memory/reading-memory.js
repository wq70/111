(function () {
  'use strict';
  const Source = window.ReadingMemorySource;
  const defaults = { enabled: false, daily: false, auto: 'off', threshold: null, mergeCount: null, keepSources: true };
  const jobs = new Map(), buffers = new Map();
  const keyFor = (chatId, bookId) => JSON.stringify([chatId, bookId]);
  const newId = () => window.crypto?.randomUUID?.() || Date.now() + '-' + Math.random();
  const currentBook = chatId => window.readingState?.[chatId]?.isActive ? window.readingState[chatId].activeBookId : null;
  const chatFor = id => {
    const chat = state.chats[id];
    if (!chat) throw new Error('找不到当前角色，请重新打开聊天。');
    return chat;
  };
  function config(chat, bookId) {
    const pref = chat?.readingMemorySettings;
    const character = { ...defaults, ...pref?.character };
    const override = pref?.books?.[bookId] || null;
    return { character, override, settings: override ? { ...defaults, ...override } : character };
  }
  function validate(settings) {
    const auto = settings.auto;
    if (!['pages', 'chars', 'chapter', 'off'].includes(auto)) throw new Error('请选择总结方式。');
    const byCount = ['pages','chars'].includes(auto);
    const threshold = byCount ? Number(settings.threshold) : null;
    if (byCount && !(Number.isSafeInteger(threshold) && threshold > 0)) throw new Error('请填写大于零的整数。');
    const mergeCount = settings.mergeCount == null ? null : Number(settings.mergeCount);
    if (mergeCount !== null && !(Number.isSafeInteger(mergeCount) && mergeCount >= 2)) throw new Error('每次至少合并两份记忆。');
    return { enabled: !!settings.enabled, daily: !!settings.daily, auto, threshold, mergeCount, keepSources: settings.keepSources !== false };
  }
  async function configure(chatId, bookId, scope, settings) {
    const chat = chatFor(chatId);
    await flush(chatId, bookId);
    const old = chat.readingMemorySettings;
    const next = { character: old?.character, books: { ...old?.books } };
    if (scope === 'character') next.character = validate(settings);
    else if (scope === 'book') next.books[bookId] = validate(settings);
    else if (scope === 'inherit') delete next.books[bookId];
    else throw new Error('请选择设置范围。');
    chat.readingMemorySettings = next;
    try { await db.chats.put(chat); }
    catch (error) {
      if (chat.readingMemorySettings === next) chat.readingMemorySettings = old;
      throw error;
    }
    if (state.activeChatId === chatId) window.updateReadingContextOnScroll?.();
  }

  function memoryFor(book, chatId) {
    return book.readingMemoriesByChat?.[chatId] || { marks: {}, entries: [], revision: 0 };
  }
  async function bookFor(bookId) {
    const book = await db.readingLibrary.get(bookId);
    if (!book) throw new Error('书库里已找不到这本书。');
    return book;
  }
  // 与原有阅读进度、截止点和笔记使用同一条书库记录，事务内只改本聊天的记忆字段。
  async function mutate(chatId, bookId, change, editing = true) {
    return db.transaction('rw', db.readingLibrary, async () => {
      const book = await bookFor(bookId);
      const memory = memoryFor(book, chatId);
      if (change(memory, book) === false) return false;
      if (editing) memory.revision = (memory.revision || 0) + 1;
      await db.readingLibrary.update(bookId, {
        readingMemoriesByChat: { ...book.readingMemoriesByChat, [chatId]: memory }
      });
      return true;
    });
  }
  function report(chatId, bookId, busy, status) {
    const key = keyFor(chatId, bookId);
    const job = { ...jobs.get(key), busy, status };
    jobs.set(key, job);
    window.dispatchEvent(new CustomEvent('reading-memory-status', { detail: { chatId, bookId, busy, status } }));
  }
  function observe(chatId, session, visible) {
    const bookId = session.activeBookId;
    if (!bookId || !config(state.chats[chatId], bookId).settings.enabled) return;
    const page = session.page;
    const cutoff = session.annotations.cutoff;
    const end = cutoff?.page === page.number && cutoff.key === page.key ? cutoff.offset : page.text.length;
    const ranges = Source.clip(page.text, visible, 0, end);
    if (!ranges.length) return;
    const key = keyFor(chatId, bookId);
    const buffer = buffers.get(key) || { chatId, bookId, pages: new Map() };
    const prior = buffer.pages.get(page.number);
    const before = prior?.page.key === page.key ? prior.ranges : [];
    if (!Source.subtract(page.text, ranges, before).length) return;
    buffer.pages.set(page.number, { page, ranges: ReadingPage.mergeRanges(page.text, [...before, ...ranges]) });
    buffers.set(key, buffer);
    clearTimeout(buffer.timer);
    buffer.timer = setTimeout(() => leave(chatId, bookId), 450);
  }
  async function flush(chatId, bookId) {
    const key = keyFor(chatId, bookId);
    const buffer = buffers.get(key);
    if (!buffer) return;
    clearTimeout(buffer.timer);
    buffers.delete(key);
    const changed = await mutate(chatId, bookId, (memory, book) => {
      if (!config(chatFor(chatId), bookId).settings.enabled) return false;
      const cutoff = book.readingAnnotationsByChat?.[chatId]?.cutoff;
      let changed = false;
      for (const { page, ranges } of buffer.pages.values()) {
        const end = cutoff?.page === page.number && cutoff.key === page.key ? cutoff.offset : page.text.length;
        changed = Source.include(memory.marks, page, Source.clip(page.text, ranges, 0, end)) || changed;
      }
      return changed;
    }, false);
    const { settings } = config(state.chats[chatId], bookId);
    if (changed && settings.enabled && settings.auto !== 'off') schedule(chatId, bookId);
  }
  function leave(chatId, bookId) {
    if (!bookId) return;
    flush(chatId, bookId).catch(error => report(chatId, bookId, false, '阅读记录保存失败。' + error.message));
  }
  function drain() {
    for (const { chatId, bookId } of buffers.values()) leave(chatId, bookId);
  }
  window.addEventListener('pagehide', drain);
  document.addEventListener('visibilitychange', () => { if (document.hidden) drain(); });

  async function list(chatId) {
    chatFor(chatId);
    const books = [];
    await db.readingLibrary.orderBy('lastOpened').reverse().each(({ id, title }) => books.push({ id, title }));
    return books;
  }
  async function view(chatId, bookId) {
    const chat = chatFor(chatId);
    await flush(chatId, bookId);
    const book = await bookFor(bookId);
    const memory = memoryFor(book, chatId);
    const src = Source.source(book, chatId);
    const { seenChars, seenPages, pendingChars, seen } = Source.stats(src, memory);
    const done = discussed(memory);
    const pendingDiscussion = (await discussion(chat, bookId, src, seen, done)).ids.length > 0;
    const job = jobs.get(keyFor(chatId, bookId));
    return { ...config(chat, bookId), title: book.title, totalPages: src.totalPages,
      hasChapters: Source.chapterStarts(src).length > 0,
      entries: memory.entries.map(e => ({ ...e, available: src.available(e) })), seenChars, seenPages, pendingChars, pendingDiscussion,
      busy: !!job?.busy, status: job?.status || '' };
  }

  // 只保存书与原消息的关联，不复制历史、不抓取阅读笔记。发起请求后翻页也不会错绑回复。
  function tagMessage(chat, message, request) {
    if (!chat || !message || message.isHidden || message.isExcluded || !['user','assistant'].includes(message.role)
      || (message.type && !['text','voice_message'].includes(message.type)) || typeof message.content !== 'string') return;
    const bookId = request ? request.bookId : currentBook(chat.id);
    if (!bookId || !config(chat, bookId).settings.enabled) return;
    const page = request ? request.excerpt : window.readingState[chat.id].page;
    if (!page?.key) return;
    const end = (request ? page.ranges : page.visible)?.at(-1)?.end;
    message.readingRef = { chatId: chat.id, bookId, page: request ? page.page : page.number, key: page.key, end };
  }
  function discussed(memory) {
    return new Set([...(memory.retired?.discussions || []),
      ...memory.entries.filter(e => !e.mergedInto).flatMap(e => e.discussions || [])]);
  }
  async function discussion(chat, bookId, src, scope, done) {
    const messages = (chat.history || []).filter(m => {
      const ref = m.readingRef;
      return ref?.chatId === chat.id && ref.bookId === bookId && scope[ref.page]?.key === ref.key &&
        (!ref.end || scope[ref.page].ranges.some(r => ref.end > r.start && ref.end <= r.end)) &&
        src.page(ref.page).key === ref.key && !m.isHidden && !m.isExcluded && !m.isRecalled && !m.recalled &&
        ['user','assistant'].includes(m.role) && (!m.type || ['text','voice_message'].includes(m.type)) && typeof m.content === 'string';
    });
    const filtered = messages.length && window.filterHistoryWithDoNotSendRules
      ? await window.filterHistoryWithDoNotSendRules(messages, chat.id) : messages;
    const materials = [], ids = [], references = [];
    for (const m of filtered) {
      if (!m.content?.trim() || !m.readingRef) continue;
      const id = window.MemoryExtractionSupport.sourceKey(m);
      if (done.has(id)) continue;
      const name = m.role === 'user' ? '用户' : '角色' + (m.senderName ? '（' + m.senderName + '）' : '');
      const { page, key, end } = m.readingRef;
      references.push({ page, key, end: end || scope[page].ranges.at(-1).end });
      materials.push('【真实讨论 · 第 ' + (m.readingRef.page + 1) + ' 页 · 仅提取与本书有关的内容】\n' + name + '：' + m.content);
      ids.push(id);
    }
    return { materials, ids, references };
  }

  function entry(kind, text, coverage = {}, discussions = [], level = 0) {
    const pages = Object.keys(coverage).map(i => Number(i) + 1);
    if (!text?.trim()) throw new Error('请填写记忆内容。');
    return { id: newId(), text: text.trim(), createdAt: Date.now(), kind, level, coverage, discussions,
      from: pages[0] || null, to: pages.at(-1) || null };
  }
  function add(chatId, bookId, text) {
    return mutate(chatId, bookId, memory => { memory.entries.push(entry('manual', text)); });
  }
  function edit(chatId, bookId, id, text) {
    return mutate(chatId, bookId, memory => {
      const found = memory.entries.find(e => e.id === id);
      if (!found) throw new Error('这条记忆已不存在。');
      if (!text.trim()) throw new Error('请填写记忆内容。');
      found.text = text.trim();
    });
  }
  function remove(chatId, bookId, id) {
    return mutate(chatId, bookId, (memory, book) => {
      const removed = memory.entries.find(e => e.id === id);
      if (!removed) throw new Error('这条记忆已不存在。');
      memory.entries = memory.entries.filter(e => e !== removed);
      // 仅保留处理过的位置和消息指纹，避免翻页后重新付费生成刚删掉的内容。
      if (!removed.mergedInto && removed.kind !== 'manual') {
        const retired = memory.retired ||= { coverage: {}, discussions: [] };
        const src = Source.source(book, chatId);
        for (const [i, record] of Object.entries(removed.coverage || {})) {
          const p = src.page(Number(i));
          if (p.key === record.key) Source.include(retired.coverage, p, record.ranges);
        }
        retired.discussions = [...new Set([...retired.discussions, ...removed.discussions])];
      }
      for (const e of memory.entries) if (e.mergedInto === id) {
        e.mergedInto = removed.mergedInto || null;
        e.skipAutoMerge = true;
      }
    });
  }
  const label = e => '【已有共读记忆' + (e.from ? ' · 第 ' + e.from + '–' + e.to + ' 页' : ' · 手动补充') + '】\n' + e.text;
  function autoGroup(entries, count) {
    if (!count) return;
    const levels = new Map();
    for (const e of entries) {
      if (e.mergedInto || e.skipAutoMerge || e.kind === 'manual') continue;
      if (!levels.has(e.level)) levels.set(e.level, []);
      const group = levels.get(e.level);
      group.push(e);
      if (group.length === count) return group.map(item => item.id);
    }
  }

  async function generate(chatId, bookId, action) {
    const chat = chatFor(chatId);
    const { settings } = config(chat, bookId);
    const book = await bookFor(bookId);
    const memory = memoryFor(book, chatId), src = Source.source(book, chatId);
    const check = (latest, current) => {
      if (!settings.enabled || !config(chatFor(chatId), bookId).settings.enabled) throw new Error('请先开启共读记忆。');
      if (latest.revision !== memory.revision || JSON.stringify(config(chatFor(chatId), bookId).settings) !== JSON.stringify(settings) ||
        JSON.stringify(current.readingAnnotationsByChat?.[chatId]?.cutoff) !== JSON.stringify(book.readingAnnotationsByChat?.[chatId]?.cutoff)
        || current.content !== book.content) throw new Error('原文、记忆或设置已变化，请重新操作。');
    };
    const checkActive = async () => {
      const current = await bookFor(bookId);
      check(memoryFor(current, chatId), current);
    };
    check(memory, book);
    const active = memory.entries.filter(e => !e.mergedInto && src.available(e));
    let mode = action.mode, ids = action.ids;
    let coverage = {}, discussions = [], references = [], materials = [], level = 0;
    const keep = action.keep ?? settings.keepSources;
    if (mode === 'auto') {
      ids = autoGroup(active, settings.mergeCount);
      if (ids) mode = 'merge';
      else if (settings.auto !== 'off') {
        const batch = Source.autoBatch(src, Source.stats(src, memory), settings);
        if (!batch) return false;
        coverage = batch;
        mode = 'summary';
      } else return false;
    }
    if (mode === 'merge') {
      const chosen = active.filter(e => ids.includes(e.id));
      if (chosen.length < 2 || chosen.length !== ids.length) throw new Error('请选择至少两份尚未合并、原文和截止点仍有效的记忆。');
      materials = chosen.map(label);
      level = Math.max(...chosen.map(e => e.level)) + 1;
      for (const e of chosen) {
        for (const [i, record] of Object.entries(e.coverage || {})) Source.include(coverage, src.page(Number(i)), record.ranges);
        discussions.push(...(e.discussions || []));
        references.push(...(e.references || []));
      }
    } else {
      const progress = Source.stats(src, memory);
      let scope;
      if (mode === 'backfill') {
        const { from, to } = action;
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from || to > src.totalPages) {
          throw new Error('请核对需要补充的起止页。');
        }
        for (let i = from - 1; i < to; i++) {
          const p = src.page(i);
          if (src.limit(p) < p.text.length) throw new Error('范围包含阅读截止点，请缩小范围或先取消截止点。');
          Source.include(coverage, p, Source.clip(p.text, [{ start: 0, end: p.text.length }]));
        }
        if (!Object.keys(coverage).length) throw new Error('指定范围内没有正文。');
        scope = coverage;
        const prior = active.filter(e => e.from && e.from >= from && e.to <= to &&
          (e.references || []).every(ref => ref.page + 1 >= from && ref.page + 1 <= to));
        materials.push(...prior.map(label));
        // 优先用已有记录；仅对没有被总结的区间补取原文。
        const missing = Source.stats(src, { marks: coverage, entries: prior }).pending;
        materials.push(...Source.textParts(src, missing, '用户指定补读'));
      } else {
        if (action.mode !== 'auto') coverage = progress.pending;
        scope = progress.seen;
        if (action.mode === 'auto') {
          // 上一页可能先达到自动总结条件，随后才发生讨论。下一批补入这些发言，不带上后续待总结的页。
          scope = { ...coverage };
          for (const [i, record] of Object.entries(progress.seen)) {
            const p = src.page(Number(i));
            Source.include(scope, p, Source.subtract(p.text, record.ranges, progress.pending[i]?.ranges || []));
          }
        }
        materials = Source.textParts(src, coverage, '已读原文');
      }
      const done = discussed(memory);
      const chatParts = await discussion(chat, bookId, src, scope, done);
      discussions = chatParts.ids;
      references = chatParts.references;
      materials.push(...chatParts.materials);
      if (!materials.length) throw new Error('还没有新的已读正文或讨论。旧书可以用「补充历史记忆」。');
    }
    const onProgress = message => report(chatId, bookId, true, message);
    const text = await window.ReadingMemoryAI.generate({ chat, title: book.title, mode, materials,
      instruction: action.instruction, onProgress, checkActive });
    const result = entry(mode, text, coverage, discussions, level);
    result.references = references;
    await mutate(chatId, bookId, (latest, current) => {
      check(latest, current);
      if (mode === 'merge') {
        const chosen = new Set(ids);
        if (!keep) latest.entries = latest.entries.filter(e => !chosen.has(e.id));
        for (const e of latest.entries) {
          if (chosen.has(e.id) || (!keep && chosen.has(e.mergedInto))) e.mergedInto = result.id;
        }
      }
      if (mode === 'backfill') {
        for (const [i, record] of Object.entries(coverage)) Source.include(latest.marks, src.page(Number(i)), record.ranges);
      }
      latest.entries.push(result);
    });
    return true;
  }

  // 同一本书的任务串行。合并只取同一层未合并的条目，保留的来源不会被反复计入。
  async function run(chatId, bookId, action) {
    const key = keyFor(chatId, bookId);
    const job = jobs.get(key);
    if (job?.busy) {
      if (action.mode === 'auto') { job.again = true; return; }
      throw new Error('这本书正在整理记忆，请稍后再试。');
    }
    report(chatId, bookId, true, '正在整理共读记忆…');
    let saved = false;
    try {
      await flush(chatId, bookId);
      do {
        jobs.get(key).again = false;
        const changed = await generate(chatId, bookId, action);
        saved ||= changed;
        action = { mode: 'auto' };
        if (!changed && !jobs.get(key).again) break;
      } while (config(chatFor(chatId), bookId).settings.enabled);
      report(chatId, bookId, false, saved ? '共读记忆已保存' : '');
    } catch (error) {
      const status = (saved ? '前面的记忆已保存，后续整理未完成。' : '') + error.message;
      report(chatId, bookId, false, status);
      throw new Error(status);
    }
  }
  function schedule(chatId, bookId) {
    run(chatId, bookId, { mode: 'auto' }).catch(error => console.warn('[共读记忆]', error.message));
  }

  window.ReadingMemory = {
    currentBook, list, view, configure, observe, leave, tagMessage, flush, config, memoryFor,
    add, edit, remove, parseRange: Source.parseRange,
    summarize: (chatId, bookId) => run(chatId, bookId, { mode: 'summary' }),
    merge: (chatId, bookId, ids, keep) => run(chatId, bookId, { mode: 'merge', ids, keep }),
    backfill: (chatId, bookId, { from, to, instruction }) => run(chatId, bookId, { mode: 'backfill', from, to, instruction })
  };
})();
