const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

// 从构建后的入口加载原页面。隔离浏览器只连接本机，远程 Dexie 使用项目安装的同名依赖。
async function exercise() {
  const frame = document.querySelector('iframe');
  const w = frame.contentWindow;
  const $ = id => w.document.getElementById(id);
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (predicate, message) => {
    for (let n = 0; n < 150; n++) {
      if (predicate()) return;
      await sleep(50);
    }
    throw new Error(message + ' ' + (w.document.getElementById('rm-status')?.textContent || '') +
      JSON.stringify([w.document.readyState, w.document.scripts.length, !!w.state, !!w.db, !!w.ReadingMemoryUI, !!w.ReadingMemoryRecall,
        w.document.body?.textContent.trim().slice(0,80), w.testErrors?.slice(0,5)]));
  };
  await until(() => w.state && w.db && w.ReadingMemoryUI && w.ReadingMemoryRecall && w.__appInitCompleted, '入口未初始化');
  await sleep(650);
  const { state, db, ReadingMemory: api } = w;
  // 空白临时资料没有用户的开屏状态。只在测试夹具里显示本地虚构角色的聊天界面。
  $('phone-screen').style.display = 'flex';
  const chat = { id: 'reading-local-fixture', name: '小雨', originalName: '小雨', history: [],
    settings: { fontSize: 14, maxMemory: 10, aiPersona: '喜欢安静地读书', myNickname: '小云' } };
  state.chats[chat.id] = chat;
  state.activeChatId = chat.id;
  await db.chats.put(chat);
  const bookId = await db.readingLibrary.add({ title: '小镇来信', lastOpened: Date.now(),
    content: ['小雨把铜钥匙放在花盆底下。', '此页从未读过。', '阿明带着风筝回来了。', '结局禁止透露。'].join('\n'.repeat(15)) });
  for (const screen of w.document.querySelectorAll('.screen.active')) screen.classList.remove('active');
  $('chat-interface-screen').classList.add('active');
  $('read-together-btn').click();
  check(w.readingState[chat.id]?.isActive, '聊天页的实际「一起读书」按钮未绑定');
  await w.loadBookFromLibrary(bookId);
  $('reading-open-memory').click();
  await until(() => $('reading-memory-dialog').open && !$('rm-character').closest('[data-view]').hidden, '共读记忆入口打不开');
  $('rm-character').click();
  check(!$('rm-enabled').checked && !$('rm-daily').checked, '初次开启状态错误');
  $('rm-enabled').click();
  $('rm-submit').click();
  await until(() => chat.readingMemorySettings?.character?.enabled && !$('rm-character').closest('[data-view]').hidden, '角色设置未保存');
  let bg;
  for (const dark of [false, true]) {
    w.EPhoneNight.apply(dark ? 'dark' : 'light');
    await sleep(300);
    const modal = $('reading-memory-dialog'), box = modal.getBoundingClientRect();
    check(box.left > 0 && box.right < w.innerWidth && box.top > 0 && box.bottom < w.innerHeight, '窄屏弹窗贴边');
    check(Math.abs((box.left + box.right) / 2 - w.innerWidth / 2) <= 1, '弹窗未居中');
    check($('rm-body').scrollWidth <= $('rm-body').clientWidth + 1, '共读管理横向溢出');
    const color = w.getComputedStyle(modal).backgroundColor;
    check(bg !== color, '明暗主题未切换 ' + color + ' ' + modal.parentElement.id);
    bg = color;
  }
  $('rm-close').click();
  await sleep(100);
  w.updateReadingContextOnScroll();
  check((await api.view(chat.id, bookId)).seenChars > 0, '实际阅读页没有记录可见文字 ' + JSON.stringify(
    ['phone-screen','chat-interface-screen','reading-window','reading-content'].map(id=>{
      const e=$(id),c=w.getComputedStyle(e);
      return [id,c.display,c.visibility,e.offsetWidth,e.offsetHeight,e.getBoundingClientRect().top];
    }).concat(w.readingState[chat.id].page.seen,w.testErrors?.slice(0,3))));
  w.showCustomPrompt = async () => '3';
  await w.handlePageJump();
  const query = [{ role: 'user', content: '还记得铜钥匙放在哪吗？', timestamp: Date.now() }];
  chat.history.push(...query);
  const request = w.prepareReadingRequest(chat.id);
  check(request.context.includes('风筝'), '第三页未出现');
  const recall = await w.ReadingMemoryRecall.context(chat, request, query);
  check(recall.includes('花盆底下') && !/从未读过|禁止透露/.test(recall), '前文丢失或跳页泄露');
  w.showCustomPrompt = async () => '1';
  await w.handlePageJump();
  const again = await w.ReadingMemoryRecall.context(chat, w.prepareReadingRequest(chat.id), query);
  check(again.includes('翻回第 1 页') && again.includes('风筝'), '回翻后没有保留已读后文');
  w.closeReadingRoom();
  check(!await w.ReadingMemoryRecall.context(chat, null, query), '日常聊天默认关闭失效');
  await api.configure(chat.id, bookId, 'book', { enabled: true, daily: true, auto: 'off' });
  const daily = await w.ReadingMemoryRecall.context(chat, null, query);
  check(daily.includes('花盆底下') && !/从未读过|禁止透露/.test(daily), '日常调用范围错误');
  check((await db.chats.get(chat.id)).readingMemorySettings.books[bookId].daily, '本书设置未持久保存');
  await api.add(chat.id, bookId, '只属于本书的手动补记');
  $('open-memory-screen-btn').click();
  await until(() => $('memory-open-reading').offsetWidth > 0, '长期记忆页面缺少入口');
  $('memory-open-reading').click();
  await until(() => $('reading-memory-dialog').open && $('rm-history').textContent.includes('1 条'), '长期记忆入口未读到同一份记忆');
  $('rm-close').click();
  state.apiConfig = { model: 'local', apiKey: 'fixture', proxyUrl: location.origin, stream: false };
  const sent = [];
  const original = w.fetch.bind(w);
  w.fetch = async (url, options) => {
    if (!String(url).includes('/chat/completions')) return original(url, options);
    sent.push(JSON.parse(options.body));
    return w.Response.json({ choices: [{ message: { content: '花盆底下' }, finish_reason: 'stop' }] });
  };
  await w.triggerAiResponse({ chatId: chat.id, preview: true });
  check(sent.length > 0 && JSON.stringify(sent).includes('花盆底下') && !/从未读过|禁止透露/.test(JSON.stringify(sent)), '实际聊天请求缺少回忆或携带未读内容');
  await api.configure(chat.id, bookId, 'book', { enabled: true, daily: false, auto: 'off' });
  sent.length = 0;
  await w.triggerAiResponse({ chatId: chat.id, preview: true });
  check(sent.length > 0 && !JSON.stringify(sent).includes('花盆底下'), '关闭日常调用后仍然发出回忆');
  sent.length = 0;
  await api.summarize(chat.id, bookId);
  const serialized = JSON.stringify(sent);
  check(sent.length === 1 && serialized.includes('风筝') && serialized.includes('花盆底下') &&
    serialized.includes('角色个人感受') && serialized.includes('用户自主权') && !/从未读过|禁止透露/.test(serialized),
    '总结没有依据已读范围和已确认提示词生成');
  const saved = await api.view(chat.id, bookId);
  check(saved.entries.length === 2 && saved.pendingChars === 0, '总结未保存');
  await api.merge(chat.id, bookId, saved.entries.map(e => e.id), true);
  const merged = await api.view(chat.id, bookId);
  check(merged.entries.length === 3 && merged.entries.at(-1).level === 1, '已合并的来源丢失');
}

test('本地网页入口双入口、实际共读记录和日常聊天请求', {timeout: 45000}, async t => {
  const browser = [process.env.CHROME_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
  if (!browser) return t.skip('未安装 Chromium 浏览器');
  const root = path.resolve(__dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'asset-manifest.json'), 'utf8'));
  const files = new Set(manifest.map(name => name.split('?')[0]));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ephone-reading-entry-'));
  let finish;
  const result = new Promise(resolve => { finish = resolve; });
  const server = http.createServer((req, res) => {
    const name = req.url.split('?')[0].slice(1);
    if (name === 'result' && req.method === 'POST') {
      let value = '';
      req.setEncoding('utf8');
      req.on('data', part => value += part);
      req.on('end', () => { res.end(); finish(value); });
      return;
    }
    res.setHeader('Content-Security-Policy', "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'");
    if (!name) {
      res.setHeader('Content-Type','text/html;charset=utf-8');
      return res.end('<iframe width="320" height="610" src="/index.html"></iframe><script>(' + exercise.toString() +
        ')().then(()=> "PASS", e => e.stack || String(e)).then(value=>fetch("/result",{method:"POST",body:value}))</script>');
    }
    if (name === 'dexie.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(fs.readFileSync(require.resolve('dexie')));
    }
    if (!files.has(name) || name.includes('..') || !fs.existsSync(path.join(root,name))) {
      res.writeHead(404);
      return res.end();
    }
    const type = { js: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json' }[name.split('.').at(-1)];
    res.setHeader('Content-Type', type ? type + ';charset=utf-8' : 'application/octet-stream');
    const file = fs.readFileSync(path.join(root, name));
    if (name === 'modules/tools/mobile-console.js') res.write("window.testErrors=[];window.addEventListener('error',e=>testErrors.push(e.message));window.addEventListener('unhandledrejection',e=>testErrors.push(String(e.reason)));\n");
    res.end(name === 'generated/html-fragments/document-head.js' ?
      file.toString().replace('https://unpkg.com/dexie/dist/dexie.js', '/dexie.js') : file);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const edge = spawn(browser, ['--headless', '--disable-gpu', '--disable-background-networking', '--no-first-run',
    '--no-default-browser-check', '--user-data-dir=' + profile, 'http://127.0.0.1:' + server.address().port],
    { stdio: 'ignore', windowsHide: true });
  const closed = new Promise(resolve => edge.on('close', resolve));
  const timer = setTimeout(() => finish('入口浏览器超时'), 35000);
  t.after(async () => {
    clearTimeout(timer);
    server.closeAllConnections();
    server.close();
    edge.kill();
    await closed;
    assert.equal(path.dirname(profile), path.resolve(os.tmpdir()));
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const status = await Promise.race([result, closed.then(() => '浏览器提前退出')]);
  assert.equal(status, 'PASS');
});
