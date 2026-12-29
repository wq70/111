const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Dexie = require('dexie');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');

const pages = (...lines) => lines.join('\n'.repeat(15));
const content = pages('红伞被藏起蓝帽', '院里有秘密', '门边有旧信', '城外是终点');

async function fixture(t, book = {}, settings = {}) {
  const db = new Dexie('reading-memory', { indexedDB: new IDBFactory(), IDBKeyRange });
  db.version(1).stores({ chats: '&id', readingLibrary: '++id, title, lastOpened, linkedStoryId' });
  await db.open();
  t.after(() => db.close());
  const chat = { id: 'a', history: [] };
  const state = { activeChatId: 'a', chats: { a: chat, b: { id: 'b', history: [] } } };
  const first = { id: 1, title: '同名书', lastOpened: 1, content, ...book };
  await db.readingLibrary.bulkAdd([first, { id: 2, title: first.title, lastOpened: 2, content: '另一本书' }]);
  const calls = [];
  const ai = { async generate(request) {
    await request.checkActive();
    calls.push(request);
    return '记忆' + calls.length;
  } };
  const context = vm.createContext({
    db, state, setTimeout, clearTimeout, CustomEvent, ReadingMemoryAI: ai,
    document: { getElementById() { return null; }, addEventListener() {} },
    addEventListener() {}, dispatchEvent() {}
  });
  context.window = context;
  for (const name of ['reading-page', 'reading-room', 'memory/extraction-support', 'memory/reading-memory-source', 'memory/reading-memory', 'memory/reading-memory-recall']) {
    const filename = path.join(__dirname, '..', 'modules', name + '.js');
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  }
  const api = context.ReadingMemory;
  const { page } = context.readingBookPages(first);
  if (settings) await api.configure('a', 1, 'character', { enabled: true, auto: 'off', ...settings });
  function show(i, ...parts) {
    const p = page(i);
    const session = { isActive: true, activeBookId: 1, page: p, annotations: first.readingAnnotationsByChat?.a || {} };
    context.readingState.a = session;
    api.observe('a', session, (parts.length ? parts : [[0, p.text.length]]).map(([start, end]) => ({ start, end })));
  }
  async function ready() {
    await api.flush('a', 1);
    for (let i = 0; i < 100; i++) {
      const view = await api.view('a', 1);
      if (!view.busy) return view;
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.fail('共读记忆任务没有结束');
  }
  return { db, api, chat, calls, ai, page, show, ready, context };
}

test('没有讨论也能找出长篇前文，跳过的页、未读段尾和笔记不参与回忆', async t => {
  const { chat, show, ready, context, page, db, api } = await fixture(t, {
    content: pages('窗外响起了雨声。'.repeat(420) + '她悄悄把围巾系在木桥上。' + '雨停了。'.repeat(550),
      '跳页的秘密', '风车在转。这里是未读段尾。', '不要泄露'),
    readingAnnotationsByChat: { a: { notes: [{ text: '私人笔记' }] } }
  });
  show(0);
  show(2, [0, 5]);
  await ready();
  const query = [{ role: 'user', content: '她把围巾放哪了？' }];
  const request = { bookId: 1, excerpt: { page: 2, key: page(2).key, ranges: [{ start: 0, end: 5 }] } };
  const recall = input => context.ReadingMemoryRecall.context(chat, input, query);
  const output = await recall(request);
  assert.match(output, /木桥/);
  assert.doesNotMatch(output, /跳页的秘密|未读段尾|不要泄露|私人笔记/);
  assert.ok(output.length < 4200);
  assert.doesNotMatch(await recall({ ...request, selected: true }), /木桥/);
  assert.equal(await recall(null), '');
  await api.configure('a', 1, 'character', { enabled: true, daily: true, auto: 'off' });
  assert.match(await recall(null), /木桥/);
  await api.configure('a', 1, 'book', { enabled: true, daily: false, auto: 'off' });
  assert.equal(await recall(null), '');
  assert.match(await recall(request), /木桥/);
  await db.readingLibrary.update(1, { content: pages('原来的第一页被替换', '跳过', '替换过的第三页') });
  assert.doesNotMatch(await recall(request), /木桥|替换/);
});

test('共读调用只读当前书，退出后遵守单本书与角色的两个开关', async t => {
  const { api, chat, context, ready, show, page, db } = await fixture(t, {}, { daily: true });
  await api.add('a', 1, '第一本书的补记');
  await api.add('a', 2, '同名书的另一个版本');
  await api.add('b', 1, '其他角色的感想');
  show(0);
  await ready();
  await api.summarize('a', 1);
  const recall = req => context.ReadingMemoryRecall.context(chat, req, []);
  const req = { bookId: 1, excerpt: { page: 1, key: page(1).key, ranges: [] } };
  assert.match(await recall(req), /第一本书的补记/);
  assert.doesNotMatch(await recall(req), /另一个版本|其他角色/);
  await db.readingLibrary.update(1, { readingAnnotationsByChat: { a: { cutoff: { page: 0, key: page(0).key, offset: 2 } } } });
  assert.match(await recall(req), /红伞/);
  assert.doesNotMatch(await recall(req), /记忆1|蓝帽/);
  await api.configure('a', 2, 'book', { enabled: false, daily: true, auto: 'off' });
  assert.doesNotMatch(await recall(null), /另一个版本|其他角色|记忆1|蓝帽/);
  await api.configure('a', 1, 'character', { enabled: false, daily: true, auto: 'off' });
  assert.equal(await recall(req), '');
  assert.equal(await recall(null), '');
});

test('默认不记录，角色设置可由单书覆盖和恢复，同名书与其他聊天独立', async t => {
  const { db, api, show, ready, calls } = await fixture(t, {}, null);
  show(0);
  assert.equal((await ready()).seenChars, 0);
  await assert.rejects(api.summarize('a', 1), /开启/);
  await api.configure('a', 1, 'character', { enabled: true, auto: 'off' });
  await api.configure('a', 1, 'book', { enabled: false, auto: 'off' });
  assert.equal((await api.view('a', 2)).settings.enabled, true);
  assert.equal((await api.view('b', 1)).settings.enabled, false);
  show(0);
  assert.equal((await ready()).seenChars, 0);
  await api.configure('a', 1, 'inherit');
  show(0);
  await api.summarize('a', 1);
  assert.equal(calls.length, 1);
  assert.equal((await api.view('b', 1)).seenChars, 0);
  assert.equal((await api.view('a', 2)).entries.length, 0);
  assert.equal((await db.chats.get('a')).readingMemorySettings.character.enabled, true);
});

test('翻页后只总结显示过的片段，重读不重复，跳页、页内空缺和私人笔记不泄露', async t => {
  const { db, show, ready, api, calls } = await fixture(t, {
    readingAnnotationsByChat: { a: { notes: [{ text: '私人笔记' }] } }
  });
  show(0, [0, 1]);
  show(0, [0, 2], [5, 7]);
  api.leave('a', 1);
  show(2, [0, 2]);
  const view = await ready();
  assert.equal(view.seenPages, 2);
  assert.equal(view.pendingChars, 6);
  await api.summarize('a', 1);
  const input = calls[0].materials.join('\n');
  assert.match(input, /红伞\n…\n蓝帽/);
  assert.match(input, /门边/);
  assert.doesNotMatch(input, /被藏起|秘密|旧信|终点|私人笔记/);
  assert.equal((await db.readingLibrary.get(1)).readingAnnotationsByChat.a.notes[0].text, '私人笔记');
  show(0, [0, 2]);
  await assert.rejects(api.summarize('a', 1), /没有新的/);
  show(0, [1, 6]);
  await api.summarize('a', 1);
  assert.match(calls[1].materials.join(''), /被藏起/);
  assert.doesNotMatch(calls[1].materials.join(''), /红伞|蓝帽/);
  assert.equal((await ready()).pendingChars, 0);
});

test('补记页码识别中文、全角数字、单页、前几页和区间，拒绝倒序及越界', async t => {
  const { api } = await fixture(t);
  for (const [input, from, to] of [
    ['帮我补前两百零三页', 1, 203], ['截至第十二页', 1, 12], ['第３页 至 第十九页', 3, 19],
    ['第三十页', 30, 30], ['十页到二十页', 10, 20], ['第 １０ — ２１ 页', 10, 21],
    ['从第三页开始到第五页', 3, 5], ['第九页起至第十二页', 9, 12]
  ]) assert.deepEqual({ ...api.parseRange(input, 300) }, { from, to }, input);
  for (const input of ['只总结主角', '第三章', '第零页', '第八页到第五页', '前301页',
    '第三页和第五页', '第三页到第五页，再第九页', '前两页和第七页']) {
    assert.equal(api.parseRange(input, 300), null, input);
  }
});

test('旧书上次页码不推算已读范围，补记只取指定页，已有总结优先，重复补记不重发原文', async t => {
  const { api, show, ready, calls } = await fixture(t, { currentPage: 3, currentPagesByChat: { a: 3 } });
  assert.equal((await ready()).seenPages, 0);
  await assert.rejects(api.summarize('a', 1), /没有新的/);
  for (const [from, to] of [[0, 1], [2, 1], [1, 5], [1, 1.5]]) {
    await assert.rejects(api.backfill('a', 1, { from, to }), /起止页/);
  }
  show(1, [0, 2]);
  await api.summarize('a', 1);
  const range = { from: 2, to: 3, instruction: '找出旧信' };
  await api.backfill('a', 1, range);
  const input = calls[1].materials.join('');
  assert.equal(calls[1].instruction, range.instruction);
  assert.match(input, /记忆1/);
  assert.match(input, /有秘密/);
  assert.match(input, /门边有旧信/);
  assert.doesNotMatch(input, /院里|红伞|终点/);
  await api.backfill('a', 1, range);
  assert.doesNotMatch(calls[2].materials.join(''), /院里|秘密|旧信/);
  const view = await ready();
  assert.equal(view.seenPages, 2);
  assert.equal(view.pendingChars, 0);
});

test('自动总结会在下次补入上一页稍后发生的讨论，删除后不再自动花费重建', async t => {
  const { api, chat, calls, show, ready } = await fixture(t, {}, { auto: 'pages', threshold: 1 });
  show(0);
  const initial = await ready();
  const message = { role: 'user', content: '伞的颜色有点奇怪' };
  api.tagMessage(chat, message);
  chat.history.push(message);
  assert.equal((await ready()).pendingDiscussion, true);
  show(1);
  const later = await ready();
  assert.match(calls[1].materials.join(''), /伞的颜色有点奇怪/);
  assert.equal(later.pendingDiscussion, false);
  await api.remove('a', 1, initial.entries[0].id);
  show(2);
  await ready();
  assert.equal(calls.length, 3);
  assert.doesNotMatch(calls[2].materials.join(''), /红伞|有点奇怪/);
});

test('删除大总结不触发重复自动合并，原记录仍可手动选择', async t => {
  const { api, calls, show, ready } = await fixture(t, {}, { auto: 'pages', threshold: 1, mergeCount: 2, keepSources: true });
  show(0);
  show(1);
  const root = (await ready()).entries.at(-1);
  await api.remove('a', 1, root.id);
  show(2);
  const { entries } = await ready();
  assert.equal(calls.length, 4);
  assert.equal(entries.length, 3);
  await api.merge('a', 1, entries.slice(0, 2).map(e => e.id), true);
  assert.equal((await ready()).entries.at(-1).level, 1);
});

test('按字数只累积新读内容，达到阈值自动总结，再次阅读不触发', async t => {
  const { show, ready, calls } = await fixture(t, {}, { auto: 'chars', threshold: 5 });
  show(0, [0, 3]);
  assert.equal((await ready()).pendingChars, 3);
  show(0, [1, 4]);
  assert.equal((await ready()).pendingChars, 4);
  assert.equal(calls.length, 0);
  show(0, [4, 5]);
  assert.equal((await ready()).pendingChars, 0);
  assert.equal(calls.length, 1);
  assert.match(calls[0].materials.join(''), /红伞被藏起/);
  show(0);
  assert.equal((await ready()).pendingChars, 2);
  assert.equal(calls.length, 1);
});

test('按页总结只计完整已读页，已打开但没读完的下一页留到以后', async t => {
  const { show, ready, calls } = await fixture(t, {}, { auto: 'pages', threshold: 2 });
  show(0);
  show(1, [0, 2]);
  show(2, [0, 2]);
  assert.equal((await ready()).entries.length, 0);
  show(1, [2, 5]);
  const view = await ready();
  assert.equal(view.entries.length, 1);
  assert.equal(view.pendingChars, 2);
  assert.deepEqual(Object.keys(view.entries[0].coverage), ['0', '1']);
  assert.doesNotMatch(calls[0].materials.join(''), /门边|旧信/);
});

test('按章总结识别同页标题，第一章读完时不提前总结第二章开头', async t => {
  const text = '第一章 入城\n红伞\n第二章 离城\n蓝帽';
  const { show, ready, calls } = await fixture(t, { content: text }, { auto: 'chapter' });
  show(0, [0, text.indexOf('伞')]);
  assert.equal((await ready()).entries.length, 0);
  show(0, [text.indexOf('伞'), text.indexOf('蓝帽')]);
  assert.equal((await ready()).entries.length, 1);
  assert.match(calls[0].materials.join(''), /红伞/);
  assert.doesNotMatch(calls[0].materials.join(''), /第二章|离城|蓝帽/);
  show(0);
  assert.equal((await ready()).entries.length, 2);
  assert.match(calls[1].materials.join(''), /第二章 离城\n蓝帽/);
  assert.doesNotMatch(calls[1].materials.join(''), /红伞/);
});

test('绿江跨页章节读完才总结，原文不带章节摘要、段评或下一章', async t => {
  const { show, ready, calls } = await fixture(t, {
    linkedStoryId: 'story',
    structuredChapters: [
      { id: 'one', title: '启程', summary: '完整剧情', readerComments: ['读者意见'], paragraphs: [
        { id: 'a', text: '晨'.repeat(1099) }, { id: 'b', text: '到了车站' }
      ] },
      { id: 'two', title: '重逢', paragraphs: [{ id: 'c', text: '未读内容' }] }
    ]
  }, { auto: 'chapter' });
  show(0);
  const first = await ready();
  assert.equal(first.totalPages, 3);
  assert.equal(first.entries.length, 0);
  show(1);
  assert.equal((await ready()).entries.length, 1);
  const input = calls[0].materials.join('');
  assert.match(input, /启程/);
  assert.match(input, /到了车站/);
  assert.doesNotMatch(input, /完整剧情|读者意见|重逢|未读内容/);
});

for (const keepSources of [true, false]) {
  test('四份逐页总结自动合并两层，手动内容不参与，' + (keepSources ? '保留' : '不保留') + '来源', async t => {
    const { api, show, ready, calls } = await fixture(t, {}, { auto: 'pages', threshold: 1, mergeCount: 2, keepSources });
    await api.add('a', 1, '单独记录');
    for (let i = 0; i < 4; i++) show(i);
    const { entries, pendingChars } = await ready();
    assert.deepEqual(calls.map(c => c.mode), ['summary', 'summary', 'merge', 'summary', 'summary', 'merge', 'merge']);
    assert.equal(entries.length, keepSources ? 8 : 2);
    assert.equal(pendingChars, 0);
    assert.equal(entries[0].text, '单独记录');
    assert.equal(entries.filter(e => !e.mergedInto).length, 2);
    const root = entries.at(-1);
    assert.equal(root.level, 2);
    assert.deepEqual(Object.keys(root.coverage), ['0', '1', '2', '3']);
    const input = calls.at(-1).materials.join('');
    assert.match(input, /记忆3/);
    assert.match(input, /记忆6/);
    assert.doesNotMatch(input, /记忆[1245]|单独记录|红伞/);
    if (keepSources) assert.equal(entries.filter(e => e.mergedInto === root.id).length, 2);
  });
}

test('手动合并可保留来源，删除合并结果后能重新选择，移除来源后仅剩新结果', async t => {
  const { api, ready, calls } = await fixture(t);
  await api.add('a', 1, '第一次猜测');
  await api.add('a', 1, '后来的想法');
  const ids = (await ready()).entries.map(e => e.id);
  await assert.rejects(api.merge('a', 1, ids.slice(0, 1), true), /至少两份/);
  await api.merge('a', 1, ids, true);
  const { entries } = await ready();
  assert.equal(entries.length, 3);
  await assert.rejects(api.merge('a', 1, ids, true), /尚未合并/);
  await api.remove('a', 1, entries.at(-1).id);
  await api.edit('a', 1, ids[0], '修正后的猜测');
  await api.merge('a', 1, ids, false);
  assert.equal((await ready()).entries.length, 1);
  assert.match(calls[1].materials.join(''), /修正后的猜测/);
  assert.doesNotMatch(calls[1].materials.join(''), /第一次猜测/);
});

test('即便选择不保留来源，自动合并失败时也不丢已保存的总结，重试成功后才移除', async t => {
  const { api, ai, show, ready } = await fixture(t, {}, { mergeCount: 2, keepSources: false });
  const generate = ai.generate;
  ai.generate = async request => {
    if (request.mode === 'merge') throw Error('合并失败');
    return generate(request);
  };
  show(0);
  await api.summarize('a', 1);
  show(1);
  await assert.rejects(api.summarize('a', 1), /合并失败/);
  const previous = await ready();
  assert.deepEqual(previous.entries.map(e => e.text), ['记忆1', '记忆2']);
  assert.equal(previous.pendingChars, 0);
  ai.generate = generate;
  await api.merge('a', 1, previous.entries.map(e => e.id), false);
  const merged = await ready();
  assert.deepEqual(merged.entries.map(e => e.text), ['记忆3']);
  assert.equal(merged.pendingChars, 0);
});

test('当前页截止点同时限制已读记录、总结和补记，原文变更后旧标记失效', async t => {
  const { api, db, show, ready, calls, page } = await fixture(t);
  const cutoff = { page: 0, key: page(0).key, offset: 2 };
  await db.readingLibrary.update(1, { readingAnnotationsByChat: { a: { cutoff } } });
  show(0);
  assert.equal((await ready()).seenChars, 2);
  await assert.rejects(api.backfill('a', 1, { from: 1, to: 2 }), /截止点/);
  await api.summarize('a', 1);
  assert.equal(calls.length, 1);
  assert.match(calls[0].materials.join(''), /红伞/);
  assert.doesNotMatch(calls[0].materials.join(''), /蓝帽/);
  await db.readingLibrary.update(1, { content: '换过的原文' });
  assert.equal((await ready()).seenChars, 0);
  await assert.rejects(api.summarize('a', 1), /没有新的/);
});

test('只整理当前书已读页的真实讨论，排除撤回、隐藏、禁止发送和未关联的普通聊天', async t => {
  const { api, chat, context, show, calls, page } = await fixture(t);
  show(0);
  const sendToBook = (message, bookId = 1, i = 0) => {
    const m = { role: 'user', ...message };
    api.tagMessage(chat, m, { bookId, excerpt: { page: i, key: page(i).key } });
    chat.history.push(m);
  };
  chat.history.push({ role: 'user', content: '私下聊天' });
  sendToBook({ content: '这是他的伞吗' });
  sendToBook({ role: 'assistant', content: '我也猜是' });
  sendToBook({ content: '隐藏聊天', isHidden: true });
  sendToBook({ content: '已撤回', isRecalled: true });
  sendToBook({ content: '不发送' });
  sendToBook({ content: '跨书' }, 2);
  sendToBook({ content: '未读页' }, 1, 1);
  context.filterHistoryWithDoNotSendRules = async messages => messages.filter(m => m.content !== '不发送');
  await api.summarize('a', 1);
  const input = calls[0].materials.join('');
  assert.match(input, /用户：这是他的伞吗/);
  assert.match(input, /角色：我也猜是/);
  assert.doesNotMatch(input, /私下聊天|隐藏聊天|已撤回|不发送|跨书|未读页/);
  await assert.rejects(api.summarize('a', 1), /没有新的/);
  sendToBook({ content: '又想起了一件事' });
  await api.summarize('a', 1);
  assert.match(calls[1].materials.join(''), /又想起了一件事/);
  assert.doesNotMatch(calls[1].materials.join(''), /这是他的伞吗|我也猜是|红伞/);
});

test('失败可重试，整理中重复请求被拒绝，人工改动不被过期结果覆盖', async t => {
  const { api, show, ready, ai } = await fixture(t);
  show(0);
  const generate = ai.generate;
  ai.generate = async () => { throw Error('模拟服务失败'); };
  await assert.rejects(api.summarize('a', 1), /模拟服务失败/);
  const failed = await ready();
  assert.equal(failed.entries.length, 0);
  assert.equal(failed.pendingChars, 7);
  ai.generate = async () => {
    await assert.rejects(api.summarize('a', 1), /正在整理/);
    await api.add('a', 1, '人工补充');
    return '过期结果';
  };
  await assert.rejects(api.summarize('a', 1), /已变化/);
  ai.generate = generate;
  await api.summarize('a', 1);
  const result = await ready();
  assert.deepEqual(result.entries.map(e => e.text), ['人工补充', '记忆1']);
  assert.equal(result.pendingChars, 0);
});
