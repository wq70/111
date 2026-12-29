// 隔离书库和模型，不接触本机已有角色、书籍或服务账号。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function scenario() {
  const $ = id => document.getElementById(id);
  const rm = id => $('rm-' + id);
  const click = id => rm(id).click();
  const change = (id, value) => {
    rm(id).value = value;
    rm(id).dispatchEvent(new Event('input'));
    rm(id).dispatchEvent(new Event('change'));
  };
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const check = (ok, reason) => { if (!ok) throw new Error(reason + ' | ' + rm('status').textContent); };
  const dialog = $('reading-memory-dialog');
  const verify = (name) => {
    const box = dialog.getBoundingClientRect();
    check(dialog.open && rm('title').textContent === name, '打开 ' + name);
    check(innerWidth === 320 && box.left >= 12 && box.top >= 12 && box.right <= innerWidth - 12 && box.bottom <= innerHeight - 12,
      '窄屏留边 ' + name + JSON.stringify(box));
    check(Math.abs(box.left * 2 + box.width - innerWidth) < 2 && Math.abs(box.top * 2 + box.height - innerHeight) < 2, '居中 ' + name);
    for (const node of [dialog, rm('body'), rm('form')]) check(node.scrollWidth <= node.clientWidth, '横向溢出 ' + name + '/' + node.id);
  };
  const submit = async name => { check(!rm('submit').disabled, '确认按钮应可用'); click('submit'); await tick(); verify(name); };

  window.state = { activeChatId: 'a', chats: { a: { name: '小澄' } } };
  const books = [{ id: 1, title: '书名含有 <标签>' }, { id: 2, title: '长书名'.repeat(60) }];
  const first = { entries: [], pendingChars: 0, pendingDiscussion: true };
  const second = { entries: [], pendingChars: 30 };
  let character = { enabled: false, daily: false, auto: 'off', threshold: null, mergeCount: null, keepSources: true };
  let seq = 0, fail = true;
  const store = (chatId, id) => {
    check(chatId === 'a' && [1, 2].includes(id), '角色或书籍错位');
    return id === 1 ? first : second;
  };
  const insert = (row, kind, text) => row.entries.push({ kind, text, id: ++seq, createdAt: seq, level: kind === 'merge' ? 1 : 0 });
  const event = busy => window.dispatchEvent(new CustomEvent('reading-memory-status', {
    detail: { chatId: 'a', bookId: 1, busy, status: busy ? '整理中' : '已完成' }
  }));
  window.ReadingMemory = {
    list: async () => books, currentBook: () => 1, parseRange: ReadingMemorySource.parseRange,
    view: async (chatId, id) => {
      const row = store(chatId, id);
      return structuredClone({ ...row, character, settings: row.override || character, title: books[id-1].title,
        seenPages: 2, seenChars: 900, totalPages: 500, hasChapters: id === 1, busy: false, status: '' });
    },
    configure: async (chatId, id, scope, settings) => {
      if (scope === 'character') character = settings;
      else store(chatId, id).override = scope === 'inherit' ? null : settings;
    },
    add: async (chatId, id, text) => insert(store(chatId, id), 'manual', text),
    edit: async (chatId, id, key, text) => { store(chatId, id).entries.find(e => e.id === key).text = text; },
    remove: async (chatId, id, key) => { const row = store(chatId, id); row.entries = row.entries.filter(e => e.id !== key); },
    backfill: async (chatId, id, args) => {
      check(args.from === 1 && args.to === 280 && args.instruction.includes('三百'), '补充页码应使用最终手动确认值');
      if (fail) { fail = false; throw new Error('模拟请求失败'); }
      insert(store(chatId, id), 'backfill', '补齐前文');
    },
    summarize: async (chatId, id) => {
      const row = store(chatId, id);
      event(true);
      row.pendingDiscussion = false;
      insert(row, 'summary', '新讨论');
      event(false);
    },
    merge: async (chatId, id, ids, keep) => {
      const row = store(chatId, id);
      check(keep && ids.length === 2 && ids.every(key => row.entries.some(e => e.id === key)), '合并来源');
      for (const entry of row.entries) if (ids.includes(entry.id)) entry.mergedInto = seq + 1;
      insert(row, 'merge', '合并后的记忆');
    }
  };
  $('reading-open-memory').click();
  await tick();
  verify('共读记忆');
  const light = getComputedStyle(dialog).backgroundColor;
  check(rm('summary').disabled && rm('backfill').disabled && !rm('manual').disabled, '关闭时的权限');
  click('character');
  verify('角色统一设置');
  check(!rm('enabled').checked && !rm('daily').checked, '两个开关默认关闭');
  click('enabled'); change('auto', 'pages'); change('threshold', 3);
  click('auto-merge'); change('count', 5);
  await submit('共读记忆');
  check(character.enabled && !character.daily && character.threshold === 3 && character.mergeCount === 5, '角色配置');
  change('book', 2); await tick();
  click('book-settings');
  verify('本书单独设置');
  click('daily'); change('auto', 'chapter');
  check(!rm('chapter-note').hidden, '无章节的书应提示');
  change('auto', 'chars'); change('threshold', 500);
  await submit('共读记忆');
  check(second.override.daily && second.override.threshold === 500 && !character.daily && !first.override, '单本覆盖');
  click('book-settings'); click('inherit'); await submit('共读记忆');
  check(!second.override, '恢复跟随');
  click('close');
  $('phone-screen').classList.add('dark-mode');
  $('memory-open-reading').click(); await tick();
  verify('共读记忆');
  check(getComputedStyle(dialog).backgroundColor !== light && rm('book').value === '1', '第二入口使用同一本书和暗色主题');
  click('manual');
  verify('手动补充');
  change('text', '<b>角色的感受</b>');
  await submit('查看与管理记忆');
  check(!rm('entries').querySelector('b'), '记忆按纯文本显示');
  rm('entries').querySelector('button').click();
  verify('编辑记忆'); change('text', '改过的感受');
  event(true); event(false);
  check(rm('text').value === '改过的感受', '状态变更不得覆盖草稿');
  await submit('查看与管理记忆');
  check(first.entries[0].text === '改过的感受', '编辑保存');
  click('back'); click('backfill');
  verify('用 AI 补充');
  change('instruction', '帮我补前三百页');
  check(rm('from').value === '1' && rm('to').value === '300', '识别中文范围');
  change('to', 280);
  await submit('用 AI 补充');
  check(rm('status').textContent === '模拟请求失败' && rm('to').value === '280', '补充失败保留草稿');
  await submit('查看与管理记忆');
  click('back'); click('summary');
  verify('手动总结');
  check(rm('summary-info').textContent.includes('新讨论'), '没有新原文也要允许总结新讨论');
  await submit('查看与管理记忆');
  click('back'); click('merge');
  verify('合并总结');
  const checks = rm('options').querySelectorAll('input');
  checks[0].click(); check(rm('submit').disabled, '防止合并单条');
  checks[1].click(); await submit('查看与管理记忆');
  check(first.entries.length === 4 && !second.entries.length, '合并保留原件，书籍隔离');
  click('back'); click('merge');
  check(rm('options').children.length === 2, '保留的合并来源不重复参与');
  first.entries[0].available = false;
  click('close'); $('reading-open-memory').click(); await tick();
  check(rm('merge').disabled, '超过截止点的来源不参与合并');
  click('history');
  check(rm('entries').textContent.includes('暂不可调用'), '受限记忆仍能管理');
  rm('entries').querySelector('button').click();
  click('delete'); verify('删除记忆'); click('back');
  check(first.entries.length === 4, '返回撤销删除');
  click('delete'); await submit('查看与管理记忆');
  check(first.entries.length === 3, '确认后删除');
  click('back'); event(true); click('character'); click('enabled');
  await submit('共读记忆');
  check(!character.enabled, '后台任务进行时允许关闭');
  click('close');
}

test('共读记忆两个入口、角色与单书设置、补记与管理、窄屏明暗主题', t => {
  const browser = [process.env.CHROME_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome']
    .find(item => item && fs.existsSync(item));
  if (!browser) return t.skip('需要本机 Chromium 浏览器');
  const read = relative => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');
  const extract = (name, pattern) => read('src/html/' + name + '.html').match(pattern)[0];
  const styles = ['base', 'settings/ios-controls', 'media/reading-and-home', 'ui/night-mode', 'memory/reading-memory']
    .map(name => read('css/' + name + '.css')).join('\n');
  const html = '<!doctype html><meta charset="utf-8"><style>' + styles + '</style><div id="phone-screen">' +
    extract('chat-interface', /<button [^>]*id="reading-open-memory"[\s\S]*?<\/button>/) +
    extract('calls-and-social', /<button [^>]*id="memory-open-reading"[\s\S]*?<\/button>/) +
    extract('modals-feature', /<dialog id="reading-memory-dialog"[\s\S]*?<\/dialog>/) +
    '</div><script>' + read('modules/memory/reading-memory-source.js') + '\n' + read('modules/memory/reading-memory-ui.js') +
    '\n(' + scenario.toString() + ')().then(()=>parent.report("PASS"),error=>parent.report(error.stack));</script>';
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ephone-reading-memory-'));
  try {
    const file = path.join(temp, 'ui.html');
    fs.writeFileSync(file, '<!doctype html><meta charset="utf-8"><pre id="result">pending</pre>' +
      '<iframe style="width:320px;height:610px"></iframe><script>' +
      'function report(text){document.getElementById("result").textContent=text;}' +
      'document.querySelector("iframe").srcdoc=' + JSON.stringify(html).replace(/</g, '\\u003c') + ';</script>');
    const run = spawnSync(browser, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--user-data-dir=' + path.join(temp, 'profile'), '--dump-dom',
      '--virtual-time-budget=4000', pathToFileURL(file).href],
    { encoding: 'utf8', timeout: 25000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1]?.split('\n    at about:')[0], 'PASS');
  } finally {
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
});
