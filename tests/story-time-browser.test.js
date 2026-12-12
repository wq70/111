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
  const check = (value, message) => { if (!value) throw Error(message); };
  const wait = async (predicate, message) => {
    for (let i=0;i<180;i++) {
      if (await predicate()) return;
      await new Promise(done=>setTimeout(done,25));
    }
    throw Error(message+' '+document.querySelector('.toast')?.textContent);
  };
  const id = name=>document.getElementById(name);
  const dialog = ()=>document.querySelector('.story-time-dialog[open]');
  const click = selector=>dialog().querySelector(selector).click();
  const open = async (year,month,date)=>{
    if (!id('custom-time-toggle').checked) id('custom-time-toggle').click();
    [year,month,date,14,30].forEach((v,i)=>id('custom-'+['year','month','day','hour','minute'][i]+'-input').value=v);
    id('custom-time-rate').value=0;
    id('custom-time-apply').click();
    await wait(dialog,'未打开时间选择');
  };
  try {
    await wait(()=>window.__appInitCompleted,'网页入口未完成初始化');
    id('intro-screen').style.display='none';
    id('ephone-auth-screen').classList.add('hidden');
    id('phone-screen').style.display='block';
    await window.loadAllDataFromDB();
    Object.assign(state.apiConfig,{proxyUrl:location.origin,apiKey:'test-key',model:'test-model'});
    const t = Date.now()-86400000;
    const date = StoryTime.day(new Date(t));
    const role = {id:'role_a',name:'小月',originalName:'小月',relationship:{status:'friend'},
      settings:{enableTimePerception:true},history:Array.from({length:6},(_,i)=>({timestamp:t+i,content:'回忆'+i,type:'text',role:i%2?'assistant':'user'})),
      longTermMemory:[{timestamp:t,content:date+' 见面',normalMemorySource:{start:t,end:t}}],
      todoList:[{id:1,date,time:'12:30',creator:'user',content:'买菜',timestamp:t}]};
    const other = {id:'role_b',name:'另一个角色',history:[],settings:{}};
    Object.assign(state.chats,{role_a:role,role_b:other});
    await db.chats.bulkPut([role,other]);
    localStorage.setItem('coupleDiaries_role_a',JSON.stringify([{timestamp:t,title:'旧日记'}]));
    await db.userTransactions.bulkAdd([{chatId:'role_a',timestamp:t,description:'旧账'},{chatId:'role_b',timestamp:t}]);
    await window.openChat(role.id);
    id('chat-settings-btn').click();
    await wait(()=>id('chat-settings-screen').classList.contains('active') && StoryTimeDialog.active,'未打开聊天设置');
    const chat=state.chats.role_a;
    await open(1366,5,10);
    check(dialog().textContent.includes('AI') && dialog().textContent.includes('2026'),'未告知混合日期风险');
    check(dialog().querySelector('[data-save]').textContent.includes('不转换'),'默认应不转换');
    click('[data-cancel]');
    await wait(()=>!id('custom-time-toggle').checked,'取消后没有还原开关');
    await open(1366,5,10);
    click('[data-all]');
    const form = dialog().querySelector('form');
    check(form.elements.manual.required,'没有询问手动日期');
    form.elements.manual.value='include';
    form.elements.manual.dispatchEvent(new Event('change',{bubbles:true}));
    for (const dark of [true,false]) {
      id('phone-screen').classList.toggle('dark-mode',dark);
      const box = dialog().getBoundingClientRect();
      check(box.left>8 && box.right<innerWidth-8 && box.top>8 && box.bottom<innerHeight-8 && Math.abs(box.left+box.right-innerWidth)<3,'窄屏弹窗未居中');
      const section=dialog().querySelector('section');
      check(section.scrollWidth<=section.clientWidth+1,'弹窗水平溢出');
      check(getComputedStyle(dialog()).colorScheme==='dark'===dark,'主题没有切换');
    }
    click('[data-save]');
    await wait(()=>StoryTime.now(chat).getFullYear()===1366,'没有保存世界时间');
    await wait(()=>document.querySelector('#chat-messages .timestamp')?.textContent?.includes(StoryTime.time(new Date(t)).slice(0,5)),'消息时间显示错误');
    const dbRole=await db.chats.get(role.id);
    check(StoryTime.day(new Date(StoryTime.message(dbRole.history[0])))==='1366-05-09','聊天日期未转换');
    check(dbRole.history[0].timestamp===t,'改变了消息的原始标识');
    check(dbRole.longTermMemory[0].content==='1366-05-09 见面','正文未转换');
    check(dbRole.todoList[0].date==='1366-05-09' && dbRole.todoList[0].time==='12:30','待办转换失败');
    check(new Date(JSON.parse(localStorage.getItem('coupleDiaries_role_a'))[0].timestamp).getFullYear()===1366,'情侣日记未转换');
    const bills=await db.userTransactions.toArray();
    check(new Date(bills[0].storyTime).getFullYear()===1366 && bills[1].storyTime===undefined,'钱包串角色');
    check(!MemoryWorldTime.clock(other).enabled,'其他角色时间改变');
    const normal = window.normalMemoryManager.serialize(chat,{includeTimestamp:true});
    check(normal.includes('1366') && !normal.includes(String(new Date().getFullYear())),'原对话现实日期混入总结 '+normal);
    await window.initBillListUI();
    check(document.querySelector('#alipay-transaction-list').textContent.includes('1366年5月'),'钱包月份显示错误');
    id('bill-date-input').value = '1366-05';
    id('bill-date-input').dispatchEvent(new Event('change'));
    await wait(()=>document.querySelectorAll('.bill-item').length===1,'按世界月份筛选失败');
    chat.history.push({role:'user',type:'text',timestamp:Date.now(),content:'一起去公园'});
    check(StoryTime.day(new Date(StoryTime.message(chat.history.at(-1))))==='1366-05-10','新消息没有使用世界时间');
    const manager=window.structuredMemoryManager;
    const entries=manager.parseMemoryEntries('[13660510]E:去公园\n[660509]D:出门',chat);
    manager.mergeEntries(chat,entries);
    const prompt=manager.serializeForPrompt(chat);
    check(prompt.includes('[13660510]') && prompt.includes('[13660509]') && !/2066|2026/.test(prompt),'结构化日期错误 '+prompt);
    const table=document.createElement('div');
    manager.renderMemoryTable(chat,table);
    check(table.textContent.includes('1366年05月'),'表格显示错误');
    await window.triggerAutoSummary(chat.id,true);
    const request=await (await fetch('/test-last-request')).json();
    check(request.prompt.includes('1366') && !request.prompt.includes(String(new Date().getFullYear())),'日记提示词不正确 '+request.prompt.slice(-600));
    check(new Date(chat.longTermMemory.at(-1).storyTime).getFullYear()===1366 && chat.longTermMemory.at(-1).content==='一起去公园','生成的总结时间错误');
    await processTransaction(1,'income','测试',role.id);
    check(new Date((await db.userTransactions.toArray()).at(-1).storyTime).getFullYear()===1366,'新交易日期错误');
    await open(2088,3,20);
    click('[data-save]');
    await wait(()=>StoryTime.now(chat).getFullYear()===2088,'未修改时钟');
    check(new Date(StoryTime.message(chat.history[0])).getFullYear()===1366,'不转换改写了记录');
    await open(2088,4,20);
    click('[value=messages]');
    const mode=dialog().querySelector('[name=dateMode]');
    mode.value='individual';
    mode.dispatchEvent(new Event('change',{bubbles:true}));
    const first=dialog().querySelector('[data-items] input');
    first.value='1412-03-02T12:30:00';
    first.dispatchEvent(new Event('input',{bubbles:true}));
    click('[data-save]');
    await wait(()=>StoryTime.now(chat).getMonth()===3,'未应用单条设置');
    check(new Date(StoryTime.message(chat.history[0])).getFullYear()===1412 && new Date(StoryTime.message(chat.history[1])).getFullYear()===1366,'单条修改错误');
    id('custom-time-toggle').click();
    await wait(dialog,'关闭时缺少询问');
    click('[data-all]');
    dialog().querySelector('[name=manual]').value='include';
    click('[data-save]');
    await wait(()=>!MemoryWorldTime.clock(chat).enabled,'未关闭');
    check(StoryTime.message(chat.history[0])===t && chat.longTermMemory[0].content===date+' 见面','原始日期没有恢复');
    check((await db.userTransactions.toArray()).every(b=>b.storyTime==null),'账单没有还原');
    await open(1366,5,10);
    click('[data-save]');
    await wait(()=>StoryTime.now(chat).getFullYear()===1366,'不能重新启用');
    const own = document.querySelector('#memory-time-settings-host [data-memory-clock-date]');
    own.value = '1366-06-01T11:22';
    document.querySelector('#memory-time-settings-host [data-memory-clock-apply]').click();
    await wait(dialog,'独立世界时钟入口没有弹窗');
    click('[data-cancel]');
    await wait(()=>!own.disabled,'取消后未恢复设置');
    check(StoryTime.day(StoryTime.now(chat))==='1366-05-10','取消后仍改变时间');
    await openTodoList();
    openTodoEditor();
    check(id('todo-date-input').value==='1366-05-10','待办默认日期错误');
    enterCoupleSpace(chat.id);
    await wait(()=>id('couple-space-iframe').contentWindow?.coupleToday?.()==='1366-05-10','情侣空间没有同步');
    check(errors.length===0,errors.join('\n'));
    await fetch('/test-report',{method:'POST',body:'PASS'});
  } catch(error) {
    await fetch('/test-report',{method:'POST',body:[error.stack,...errors].join('\n')});
  }
}
test('世界时间从聊天设置到历史记录、总结、待办、情侣空间和钱包', { timeout: 45_000 }, async t => {
  const browser = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium']
    .find(file => file && fs.existsSync(file));
  if (!browser) return t.skip('需要 Chromium 浏览器');
  const dexie = fs.readFileSync(require.resolve('dexie'));
  const mimeTypes = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  let report;
  const result = new Promise(resolve => { report = resolve; });
  let lastRequest = { count: 0, prompt: '' };
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/') {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<iframe src="/index.html" style="border:0;width:360px;height:760px"></iframe>');
    }
    if (['/test-dexie.js', '/test-empty.js', '/test-scenario.js'].includes(pathname)) {
      res.setHeader('Content-Type', 'text/javascript');
      if (pathname === '/test-scenario.js') return res.end('(' + scenario.toString() + ')()');
      return res.end(pathname === '/test-dexie.js' ? dexie : '');
    }
    if (pathname === '/test-last-request') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(lastRequest));
    }
    if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString('utf8');
      if (pathname === '/test-report') {
        report(body);
        return res.end('ok');
      }
      if (pathname === '/v1/chat/completions') {
        const messages = JSON.parse(body).messages;
        lastRequest = { count: lastRequest.count + 1, prompt: messages.map(message => message.content).join('\n') };
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({summary:'一起去公园'}) }, finish_reason: 'stop' }] }));
      }
    }
    let asset;
    try { asset = fs.readFileSync(path.join(root, decodeURIComponent(pathname).slice(1))); }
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ephone-story-time-'));
  const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-sandbox',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' });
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
      if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('ephone-story-time-')) return;
      try { fs.rmSync(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
      catch (_) { /* Chromium may still be closing on Windows. */ }
    });
    child.kill();
  }
});
