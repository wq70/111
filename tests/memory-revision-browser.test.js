const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');

async function scenario() {
  const errors = [];
  window.addEventListener('error', event => errors.push(event.message));
  window.addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const wait = async (predicate, message) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error(message);
  };
  const byId = id => document.getElementById(id);
  const action = id => byId(id).click();

  const $ = sel => document.querySelector(sel);
  const text = () => byId('memory-revision-dialog').textContent;
  const click = label => {
    const button = [...document.querySelectorAll('#memory-revision-dialog button')].find(b => b.textContent === label);
    check(button && !button.disabled, '不能点 ' + label + ': ' + text());
    button.click();
  };
  const screen = title => wait(() => byId('mr-title').textContent === title, '未打开 ' + title);
  const verify = () => {
    const modal = byId('memory-revision-dialog');
    const box = modal.getBoundingClientRect();
    check(modal.open && innerWidth === 320 && box.left >= 12 && box.top >= 12 &&
      Math.abs(box.right + box.left - innerWidth) < 2 && Math.abs(box.bottom + box.top - innerHeight) < 2,
      '窄屏弹窗未居中 ' + JSON.stringify(box));
    for (const node of [modal, byId('mr-body'), byId('mr-actions')]) {
      check(node.clientWidth >= node.scrollWidth, node.id + ' 横向溢出');
    }
    return getComputedStyle(modal).backgroundColor;
  };
  let answer = '', prompt = '', requests = 0;
  const nativeFetch = window.fetch;
  try {
    await wait(() => window.__appInitCompleted, '网页未就绪');
    byId('intro-screen').style.display = 'none';
    byId('ephone-auth-screen').classList.add('hidden');
    byId('phone-screen').style.display = 'block';
    await window.loadAllDataFromDB();
    Object.assign(state.apiConfig, { proxyUrl: location.origin, apiKey: 'test', model: 'test' });
    window.fetch = async (url, options) => {
      if (!String(url).endsWith('/v1/chat/completions')) return nativeFetch(url, options);
      requests++;
      prompt = JSON.parse(options.body).messages.map(m => m.content).join('\n');
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: answer } }] });
    };
    const api = window.MemoryRevisions;
    if (location.search) {
      const saved = state.chats['demo'];
      check(api.globalDays() === 12 && api.retention(saved) === 3, '刷新丢失保留天数');
      check(!saved.memoryBin.some(r => r.id === 'expired') && saved.memoryBin.length, '未正确清理过期记录');
      check(!(await db.chats.get('demo')).memoryBin.some(r => r.id === 'expired'), '到期清理未写入');
      check(saved.lastMemorySummaryTimestamp === saved.history[999].timestamp, '刷新丢失进度');
      saved.settings.memoryMode = 'diary';
      saved.settings.enableStructuredMemory = false;
      const before = requests;
      const end = saved.history.at(-1).timestamp;
      for (let i = 1; i <= 299; i++) saved.history.push({ timestamp: end + i, role: 'user', type: 'text', content: '后续消息-' + i });
      await checkAndTriggerAutoSummary(saved.id);
      check(requests === before, '第1499条提前触发了自动总结');
      saved.history.push({ timestamp: end + 300, role: 'user', type: 'text', content: '第1500条结束' });
      answer = '{"summary":"第三份日记"}';
      await checkAndTriggerAutoSummary(saved.id);
      check(saved.longTermMemory.at(-1).content === '第三份日记' && prompt.includes('第1500条结束') &&
        prompt.includes('消息标记-1001。') && !prompt.includes('消息标记-1000。'), '第1500条没有按原进度触发');
      await nativeFetch('/test-report', { method: 'POST', body: 'PASS' });
      return;
    }
    const now = Date.now() - 3600000;
    const history = Array.from({ length: 1200 }, (_, i) => ({
      timestamp: now + i * 1000, id: 'id' + i, role: 'user', type: 'text', content: '消息标记-' + (i + 1) + '。'
    }));
    const chat = { id: 'demo', name: '小夏', originalName: '小夏', relationship: { status: 'friend' },
      settings: { memoryMode: 'diary', enableAutoMemory: true, autoMemoryInterval: 500, enableDiaryMode: true },
      normalMemory: { settings: { automatic: 'off' } }, history: history.slice(0, 500), longTermMemory: [] };
    state.chats.demo = chat;
    await db.chats.put(chat);
    await window.openChat(chat.id);
    answer = '{"summary":"原版日记"}';
    await checkAndTriggerAutoSummary(chat.id);
    chat.history = history.slice(0, 1000);
    answer = '{"summary":"后来的日记"}';
    await checkAndTriggerAutoSummary(chat.id);
    chat.history = history;
    check(chat.longTermMemory.length === 2, '自动总结失败');
    action('open-memory-screen-btn');
    await wait(() => $('#original-memory-list .mr-redo'), '日记缺少入口');
    const redo = () => document.querySelectorAll('#original-memory-list .mr-redo')[1].click();
    const preview = async label => {
      click(label);
      await wait(() => ['对比新旧记忆', '未能重新总结'].includes(byId('mr-title').textContent), '没有预览');
      check(byId('mr-title').textContent === '对比新旧记忆', text());
      verify();
    };
    const closed = () => wait(() => !byId('memory-revision-dialog').open, '弹窗未关闭');
    const progress = () => check(chat.lastMemorySummaryTimestamp === history[999].timestamp && chat.longTermMemory.at(-1).content === '后来的日记', '覆盖了后续日记或进度');
    window.applyTheme('light');
    redo();
    const light = verify();
    check(text().includes('500 条'), '范围不完整');
    answer = '{"summary":"新版日记"}';
    await preview('开始总结');
    check(prompt.includes('消息标记-1。') && prompt.includes('消息标记-500。') && !prompt.includes('消息标记-501。'), '总结的范围错了');
    check(text().includes('原版日记') && text().includes('新版日记') && chat.longTermMemory[0].content === '原版日记', '预览修改了日记');
    click('取消');
    progress();
    check(!chat.memoryBin?.length, '取消也进入回收站');
    window.applyTheme('dark');
    redo();
    check(verify() !== light, '深色模式无变化');
    await preview('开始总结');
    click('确认替换');
    await closed();
    progress();
    check(chat.longTermMemory[0].content === '新版日记' && !normalMemoryManager.serialize(chat).includes('原版日记'), '角色仍能读到旧版');
    action('memory-open-bin');
    await screen('记忆回收站');
    verify();
    check(text().includes('保留 7 天'), '默认值不是七天');
    $('.mr-config').click();
    const [global, own] = document.querySelectorAll('#mr-body input');
    global.value = '12'; own.value = '3';
    click('保存'); await screen('记忆回收站');
    check(api.retention(chat) === 3 && api.retention({ settings: {} }) === 12, '单独设置优先失败');
    $('.mr-item').click();
    verify();
    click('恢复原记忆'); await screen('记忆回收站');
    check(chat.longTermMemory[0].content === '原版日记' && text().includes('新版日记'), '还原没有交换版本');
    $('.mr-item').click(); click('彻底删除'); click('彻底删除'); await screen('记忆回收站');
    check(chat.memoryBin.length === 0, '彻底删除无效');
    action('mr-close');
    document.querySelectorAll('#original-memory-list .delete-memory-btn')[1].click();
    await wait(() => byId('custom-modal-overlay').classList.contains('visible'), '没有删除确认');
    action('custom-modal-confirm');
    await wait(() => chat.longTermMemory.length === 1 && document.querySelectorAll('#original-memory-list .mr-redo').length === 1, '日记没删除');
    progress();
    action('memory-open-bin'); await screen('记忆回收站');
    $('.mr-item').click(); click('重新总结'); await preview('开始总结');
    click('确认放回'); await closed(); progress();
    const first = history.shift();
    const count = requests;
    redo();
    await wait(() => text().includes('找不到完整'), '原消息缺失时仍可重做');
    check(count === requests, '缺失来源仍发起请求');
    history.unshift(first);
    action('mr-close');
    answer = '{"summary":"预览后有改动"}';
    redo(); await preview('开始总结');
    const lost = history.pop();
    const missing = history.shift();
    click('确认替换');
    await wait(() => byId('mr-status').textContent.includes('完整'), '确认前没有复查原文');
    check(chat.longTermMemory[0].content === '新版日记', '原消息缺失仍然保存了预览');
    history.unshift(missing); history.push(lost);
    action('mr-close');
    redo(); await preview('开始总结');
    chat.longTermMemory[0].content = '稍后修改';
    click('确认替换');
    await wait(() => byId('mr-status').textContent.includes('变化'), '没有检测到后续编辑');
    check(chat.longTermMemory[0].content === '稍后修改', '预览覆盖了新编辑');
    chat.longTermMemory[0].content = '新版日记';
    action('mr-close');
    answer = '无效返回';
    redo(); click('开始总结'); await screen('未能重新总结'); action('mr-close');
    check(chat.longTermMemory[0].content === '新版日记', '失败清空了原文');

    chat.settings.memoryMode = 'structured';
    answer = '[20260101]D:买花\n[20260101]E:出门散步';
    chat.history = history.slice(0, 500);
    await triggerStructuredMemorySummary(chat.id);
    chat.history = history;
    answer = '[20260102]P:明天开会';
    await executeStructuredSummary(chat, history.slice(500,1000), true);
    action('open-memory-screen-btn');
    const table = () => $('#structured-memory-container .sm-item-row[data-category=D] .mr-redo').click();
    table();
    answer = '[20260101]D:买百合花';
    await preview('仅这一条');
    click('确认替换'); await closed();
    check(chat.structuredMemory.decisions[0].includes('百合花') && chat.structuredMemory.events['202601'].includes('散步'), '单条替换失败');
    table();
    answer = '[20260101]D:改买菊花\n[20260101]M:开心\n[20260101]P:明天见面';
    await preview('整批重做'); click('确认替换'); await closed();
    check(!chat.structuredMemory.events['202601'] && chat.structuredMemory.plans.length === 2 && chat.structuredMemory.plans.some(v => v.includes('开会')), '整批替换影响了其他表格记忆');
    await api.restore(chat, chat.memoryBin[0]);
    check(chat.structuredMemory.events['202601'].includes('散步') && chat.structuredMemory.plans.length === 1, '无法还原整批表格');
    check(chat.lastStructuredMemoryTimestamp === history[999].timestamp, '表格进度变化');
    const removeFromList = async (selector, count) => {
      $(selector).click();
      await wait(() => byId('custom-modal-overlay').classList.contains('visible'), '缺少删除确认 ' + selector);
      action('custom-modal-confirm');
      await wait(() => document.querySelectorAll(selector).length === count, '删除失败 ' + selector);
    };
    const recover = async () => {
      action('memory-open-bin'); await screen('记忆回收站');
      $('.mr-item').click(); click('恢复原记忆'); await screen('记忆回收站');
      action('mr-close');
    };
    renderStructuredMemoryView();
    await removeFromList('.sm-item-row[data-category=D] .sm-delete-btn', 0);
    check(!structuredMemoryManager.serializeForPrompt(chat).includes('百合花'), '表格仍读取回收站');
    await recover();
    check(chat.structuredMemory.decisions[0].includes('百合花'), '恢复表格失败');
    chat.settings.memoryMode = 'vector';
    const manager = window.vectorMemoryManager;
    const result = (...items) => JSON.stringify(items.map(([category, content], i) => ({category, content, timeBasis:'message', sourceMessageIds:[i + 1]})));
    manager.getEmbedding = async () => null;
    answer = result(['E', '去公园'], ['P', '学习法语']);
    await executeVectorExtractionInBatches(chat, history.slice(0, 500), true);
    answer = result(['I', '收到一只猫咪玩偶']);
    await executeVectorExtractionInBatches(chat, history.slice(500,1000), true);
    check(chat.variableMemory.fragments.length === 3, '向量提取失败 ' + chat.variableMemory.extractionTask.error);
    action('open-memory-screen-btn');
    const vector = () => [...document.querySelectorAll('.vm-item-row')].find(row => row.textContent.includes('公园')).querySelector('.mr-redo').click();
    vector(); answer = result(['E','公园划船']);
    await preview('仅这一条'); click('确认替换'); await closed();
    check(chat.variableMemory.fragments.some(f => f.content === '公园划船') && chat.variableMemory.fragments.length === 3, '向量单条替换失败');
    vector(); answer = result(['L', '河边公园']);
    await preview('整批重做'); click('确认替换'); await closed();
    check(chat.variableMemory.fragments.length === 2 && chat.variableMemory.fragments.some(f => f.content.includes('玩偶')), '向量整批误删');
    check(chat.variableMemory.settings.lastExtractedMsgIndex === 999, '向量进度变化');
    await api.restore(chat, chat.memoryBin[0]);
    check(chat.variableMemory.fragments.length === 3, '向量整批恢复失败');
    renderVectorMemoryView();
    const removedId = $('.vm-delete-frag-btn').dataset.id;
    const removedText = chat.variableMemory.fragments.find(f => f.id === removedId).content;
    await removeFromList('.vm-delete-frag-btn', 2);
    check(!manager.serializeForPromptSync(chat, removedText).includes(removedText), '向量检索读到了回收站');
    await recover();
    check(chat.variableMemory.fragments.some(f => f.id === removedId), '恢复向量记忆失败');
    progress();
    chat.memoryBin.push({...chat.memoryBin[0], id:'expired', at: Date.now() - 4 * 86400000});
    await db.chats.put(chat);
    location.search = 'reload=1';
  } catch (error) {
    await nativeFetch('/test-report', { method: 'POST', body: [error.stack, text().slice(0,250), ...errors].join('\n') });
  }
}

test('长期记忆实际网页入口，窄屏明暗主题，重新总结预览与回收站', { timeout: 45_000 }, async t => {
  const browser = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium']
    .find(file => file && fs.existsSync(file));
  if (!browser) return t.skip('需要 Chromium 浏览器');
  const dexie = fs.readFileSync(require.resolve('dexie'));
  const mimeTypes = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  let report;
  const result = new Promise(resolve => { report = resolve; });
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/') {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<iframe src="/index.html" style="border:0;width:320px;height:680px"></iframe>');
    }
    if (['/test-dexie.js', '/test-empty.js', '/test-scenario.js'].includes(pathname)) {
      res.setHeader('Content-Type', 'text/javascript');
      if (pathname === '/test-scenario.js') return res.end('(' + scenario.toString() + ')()');
      return res.end(pathname === '/test-dexie.js' ? dexie : '');
    }
    if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString('utf8');
      if (pathname === '/test-report') {
        report(body);
        return res.end('ok');
      }

    }
    let asset;
    try {
      const file = path.resolve(root, decodeURIComponent(pathname).slice(1));
      if (!file.startsWith(root + path.sep) || !/^\/(?:index\.html|manifest\.json|sw\.js|generated\/|css\/|modules\/|js\/|icons\/|update-|online-service\.js|force-update\.js)/.test(pathname)) {
        res.writeHead(404).end(); return;
      }
      asset = fs.readFileSync(file);
    }
    catch (_) { res.statusCode = 404; return res.end(); }
    const mimeType = mimeTypes[path.extname(pathname)];
    if (mimeType) res.setHeader('Content-Type', mimeType + '; charset=utf-8');
    if (pathname === '/generated/html-fragments/document-head.js') {
      asset = asset.toString().replace('https://unpkg.com/dexie/dist/dexie.js', '/test-dexie.js')
        .replace(/<script src=\\"https?:[^"\\]+\\"/g, '<script src=\\"/test-empty.js\\"');
    }
    if (pathname === '/generated/html-fragments/games-and-document-tail.js') {
      asset = asset.toString().replace('</body>', '<script src=\\"/test-scenario.js\\"></script></body>');
    }
    res.end(asset);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ephone-memory-redo-'));
  const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore', windowsHide: true });
  child.once('exit', code => report('测试浏览器提前退出 ' + code));
  let deadline;
  try {
    const timeout = new Promise(done => { deadline = setTimeout(() => done('网页测试超时'), 30_000); });
    const startup = new Promise(done => child.once('error', error => done(error.message)));
    assert.equal(await Promise.race([result, timeout, startup]), 'PASS');
  } finally {
    clearTimeout(deadline);
    server.closeAllConnections();
    server.close();
    child.once('close', () => {
      const target = path.resolve(profile);
      if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('ephone-memory-redo-')) return;
      try { fs.rmSync(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
      catch (_) { /* Chromium may still be closing on Windows. */ }
    });
    child.kill();
  }
});
