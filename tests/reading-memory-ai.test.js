const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const gemini = 'https://generativelanguage.googleapis.com/v1beta/models';
const result = text => ({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
const page = '【第 1 页 · 已读原文】\n门边放着红伞。';

function setup(answer = () => result('红伞的来历未知。')) {
  const chat = { id: 'a', originalName: '小林', settings: { aiPersona: '喜欢推理', myNickname: '小清', myPersona: '私人人设' },
    history: [{ role: 'user', content: '无关聊天' }] };
  const state = { globalSettings: {}, apiConfig: {
    proxyUrl: 'https://chat.invalid/', apiKey: 'main', model: 'chat',
    secondaryProxyUrl: 'https://summary.invalid', secondaryApiKey: 'aux', secondaryModel: 'other'
  } };
  const requests = [], progress = [];
  const context = vm.createContext({
    window: { ApiCallInspector: { step: (base, action, data) => ({ ...base, action, ...data }) } },
    state, AbortController, setTimeout, clearTimeout, GEMINI_API_URL: gemini, getRandomValue: key => key,
    fetch: async (url, options) => {
      const call = { url, ...options, body: JSON.parse(options.body) };
      requests.push(call);
      return { ok: true, json: () => answer(call, requests.length) };
    }
  });
  for (const script of ['ai/generation-adjustments', 'ai/context-and-uploads', 'memory/extraction-support', 'memory/reading-memory-ai']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'modules', script + '.js'), 'utf8'), context);
  }
  const run = options => context.window.ReadingMemoryAI.generate({
    chat, title: '谜案', mode: 'summary', materials: [page], onProgress: value => progress.push(value), ...options
  });
  return { run, chat, state, requests, progress };
}

test('共读使用当前角色的聊天设置，材料与指令隔离，不带私人资料和无关聊天', async () => {
  const f = setup(() => result('<think>草稿</think>红伞的来历未知。'));
  const materials = [page, '【真实讨论 · 第 1 页】\n用户：这是谁的伞？'];
  f.chat.apiOverride = { enabled: true, proxyUrl: 'https://role.invalid/', apiKey: 'role', model: 'custom' };
  assert.equal(await f.run({ materials }), '红伞的来历未知。');
  const [call] = f.requests;
  assert.equal(call.url, 'https://role.invalid/v1/chat/completions');
  assert.equal(call.headers.Authorization, 'Bearer role');
  assert.equal(call.body.model, 'custom');
  assert.equal(call.apiTrace.path, '一起读书 → 共读记忆');
  const [system, input] = call.body.messages;
  assert.match(system.content, /严禁替用户发言/);
  assert.match(system.content, /没有交流也可以有独立的想法/);
  assert.match(system.content, /不得使用外部知识/);
  assert.doesNotMatch(system.content, /红伞|喜欢推理/);
  assert.deepEqual(JSON.parse(input.content), { 书名: '谜案', 角色: '小林', 用户: '小清', 角色人设: '喜欢推理', 材料: materials });
  f.chat.apiOverride.enabled = false;
  await f.run();
  assert.equal(f.requests[1].url, 'https://chat.invalid/v1/chat/completions');
});

test('旧书补记传递用户指定的重点和有据记录，合并保留来源和认知变化', async () => {
  const f = setup();
  const materials = ['【已有共读记忆 · 第 1–5 页】\n猜测伞属于房主。', '【用户指定补读 · 第 6 页】\n伞落在长椅上。'];
  const instruction = '补充前六页，留意红伞';
  await f.run({ mode: 'backfill', materials, instruction });
  const [system, user] = f.requests[0].body.messages;
  assert.match(system.content, /不能扩大已确认的范围/);
  assert.match(system.content, /不能仅凭正文虚构/);
  assert.equal(JSON.parse(user.content).补记描述, instruction);
  assert.deepEqual(JSON.parse(user.content).材料, materials);
  await f.run({ mode: 'merge', materials });
  const merge = f.requests[1].body.messages;
  assert.match(merge[0].content, /不得把后来才知道的真相倒写/);
  assert.match(merge[0].content, /严禁替用户发言/);
  assert.doesNotMatch(merge[1].content, /喜欢推理/);
});

test('长内容分段保留原文、页码和说话人，逐批检查状态后再合并', async () => {
  let checks = 0;
  const f = setup((call, n) => result('记忆' + n));
  f.state.apiConfig.contextWindowTokens = 4096;
  const label = '【真实讨论 · 第 2 页】\n', content = '波🌊'.repeat(3000);
  const memory = await f.run({ materials: [label + '用户：' + content], checkActive: async () => checks++ });
  assert.ok(f.requests.length > 2);
  assert.equal(memory, '记忆' + f.requests.length);
  assert.equal(f.progress.length, f.requests.length);
  assert.equal(checks, f.requests.length);
  const segments = f.requests.slice(0, -1).flatMap(call => JSON.parse(call.body.messages[1].content).材料);
  assert.equal(segments.map(s => {
    assert.ok(s.startsWith(label));
    assert.match(s, /\n(?:（接上段）)?用户：/);
    assert.doesNotMatch(s, /[\uD800-\uDFFF]$/u);
    return s.slice(s.indexOf('用户：') + 3);
  }).join(''), content);
  const last = f.requests.at(-1).body.messages;
  assert.match(last[0].content, /合并去重/);
  assert.equal(JSON.parse(last[1].content).材料.length, f.requests.length - 1);
});

test('请求前允许调用方停止，切换服务时不把后续材料转给新服务', async () => {
  const f = setup();
  await assert.rejects(f.run({ checkActive: async () => { throw Error('已关闭'); } }), /已关闭/);
  assert.equal(f.requests.length, 0);
  await assert.rejects(f.run({ materials: [page.repeat(1200)], checkActive: async () => {
    if (f.requests.length) f.state.apiConfig.proxyUrl = 'https://changed.invalid';
  } }), /聊天服务已更改/);
  assert.equal(f.requests.length, 1);
});

test('没有正文、模型只返回思考或被截断时拒绝返回不完整记忆', async () => {
  const f = setup();
  await assert.rejects(f.run({ materials: [' '] }), /没有可以整理/);
  f.state.apiConfig.contextWindowTokens = 512;
  await assert.rejects(f.run(), /容纳不下/);
  assert.equal(f.requests.length, 0);
  await assert.rejects(setup(() => result('<think>没有正文</think>')).run(), /没有返回/);
  await assert.rejects(setup(() => ({ choices: [{ finish_reason: 'length', message: { content: '部分' } }] })).run(), /没有完整返回/);
  const broken = setup((call, n) => n === 1 ? result('不应提前写入') : result(''));
  await assert.rejects(broken.run({ materials: [page.repeat(1000)] }), /没有返回/);
  assert.equal(broken.requests.length, 2);
});

test('多轮汇总覆盖所有分段，最后一轮只传入上轮结果', async () => {
  const f = setup((call, n) => result(n <= 6 ? '段落' + n + '字'.repeat(3300) : '总览' + n));
  const materials = Array.from({ length: 6 }, (_, i) => '【第 ' + (i + 1) + ' 页 · 已读原文】\n' + '雨'.repeat(7000));
  assert.equal(await f.run({ materials }), '总览9');
  const groups = f.requests.map(call => JSON.parse(call.body.messages[1].content).材料);
  assert.deepEqual(groups.slice(0, 6).flat(), materials);
  assert.deepEqual(groups.slice(6, 8).flat().map(t => t.match(/段落(\d)/)[1]), ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual(groups[8].map(t => t.split('\n')[1]), ['总览7', '总览8']);
});

test('多轮合并无法缩短时停止，避免重复调用', async () => {
  const f = setup(() => result('长'.repeat(7000)));
  await assert.rejects(f.run({ materials: ['字'.repeat(14000)] }), /无法继续合并/);
  assert.equal(f.requests.length, 2);
});

test('Gemini 沿用聊天请求助手并忽略非正文片段', async () => {
  const f = setup(() => ({ candidates: [{ finishReason: 'STOP', content: {
    parts: [{ text: '草稿', thought: true }, { text: '红伞' }, { text: '还在。' }]
  } }] }));
  f.state.apiConfig.proxyUrl = gemini;
  assert.equal(await f.run(), '红伞还在。');
  const [call] = f.requests;
  assert.ok(call.url.startsWith(gemini + '/chat:generateContent'));
  assert.deepEqual(JSON.parse(call.body.contents.at(-1).parts[0].text).材料, [page]);
});
