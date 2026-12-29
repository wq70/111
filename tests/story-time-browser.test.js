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
  const editor = ()=>id('memory-time-settings-host').querySelector('.story-clock');
  const mode = ()=>editor().querySelector('[data-clock-mode]');
  const select = (field,value)=>{
    field.value=value;
    field.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const changeMode = async (chat,value)=>{
    select(mode(),value);
    await wait(dialog,'切换时钟时未询问历史记录');
    check(!dialog().querySelector('[name=scope]'),'只切换本聊天时不应询问全局转换');
    click('[data-save]');
    await wait(()=>MemoryWorldTime.config(chat).clockMode===value,'时钟类型未保存 '+value);
  };
  const scope = async (value,role)=>{
    select(dialog().querySelector('[name=scope]'),value);
    if (role) {
      check(dialog().querySelector('[data-save]').disabled,'未勾选角色时不应提交');
      click('[name=chat][value="'+role+'"]');
    }
    await wait(()=>!dialog().querySelector('[data-save]').disabled,'未读取转换记录');
  };
  const open = async (year,month,date)=>{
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
    await wait(()=>id('chat-settings-screen').classList.contains('active') && editor(),'未打开聊天设置');
    const chat=state.chats.role_a;
    check(mode().value==='global' && editor().querySelectorAll('[data-clock-action=apply]').length===1,'缺少统一的全局时钟入口');
    check(id('custom-time-pause-btn').disabled && id('custom-time-rate-apply').disabled,'未启用就可以暂停');
    await open(1366,5,10);
    check(dialog().textContent.includes('AI') && dialog().textContent.includes('2026'),'未告知混合日期风险');
    check(dialog().querySelector('[data-save]').textContent.includes('不转换'),'默认应不转换');
    click('[data-cancel]');
    await wait(()=>!document.querySelector('.story-time-dialog') && !MemoryWorldTime.clock(chat).enabled,'取消后误设全局时间');
    await changeMode(chat,'independent');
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
    select(dialog().querySelector('[name=dateMode]'),'individual');
    const first=dialog().querySelector('[data-items] input');
    first.value='1412-03-02T12:30:00';
    first.dispatchEvent(new Event('input',{bubbles:true}));
    click('[data-save]');
    await wait(()=>StoryTime.now(chat).getMonth()===3,'未应用单条设置');
    check(new Date(StoryTime.message(chat.history[0])).getFullYear()===1412 && new Date(StoryTime.message(chat.history[1])).getFullYear()===1366,'单条修改错误');
    select(mode(),'real');
    await wait(dialog,'关闭时缺少询问');
    click('[data-all]');
    dialog().querySelector('[name=manual]').value='include';
    click('[data-save]');
    await wait(()=>!MemoryWorldTime.clock(chat).enabled,'未关闭');
    check(StoryTime.message(chat.history[0])===t && chat.longTermMemory[0].content===date+' 见面','原始日期没有恢复');
    check((await db.userTransactions.toArray()).every(b=>b.storyTime==null),'账单没有还原');
    check(id('custom-time-settings-group').hidden,'现实时间仍可编辑');
    await changeMode(chat,'independent');
    await open(1366,5,10);
    click('[data-save]');
    await wait(()=>StoryTime.now(chat).getFullYear()===1366,'不能重新启用');
    const own = id('custom-month-input');
    own.value = '6';
    id('custom-time-apply').click();
    await wait(dialog,'独立世界时钟入口没有弹窗');
    click('[data-cancel]');
    await wait(()=>own.value==='5','取消后未恢复设置');
    check(StoryTime.day(StoryTime.now(chat))==='1366-05-10','取消后仍改变时间');
    const before = JSON.stringify(chat.settings.memoryTime.clock);
    await changeMode(chat,'global');
    const group = {id:'team',name:'大家',isGroup:true,settings:{},history:[{timestamp:t,type:'text',content:'群聊消息'}]};
    const independent = {id:'own',name:'独立',settings:{memoryTime:{clockMode:'independent',clock:JSON.parse(before)}},history:[]};
    const reality = {id:'real',name:'现实',settings:{memoryTime:{clockMode:'real'}},history:[]};
    other.history.push({timestamp:t,content:'乙的记录',type:'text'});
    Object.assign(state.chats,{team:group,own:independent,real:reality});
    await db.chats.bulkPut([other,group,independent,reality]);
    const yearOf = item=>StoryTime.now(item).getFullYear();
    const sentYear = item=>new Date(StoryTime.message(item.history[0])).getFullYear();
    const previous = JSON.stringify(chat.history);
    for (const dark of [true,false]) {
      id('phone-screen').classList.toggle('dark-mode',dark);
      check(editor().clientWidth>0 && editor().scrollWidth<=editor().clientWidth+1,'时钟窄屏溢出');
      check(mode().getBoundingClientRect().bottom<=id('custom-year-input').getBoundingClientRect().top,'时钟类型没有在日期上方');
      check(getComputedStyle(editor()).colorScheme==='dark'===dark,'时钟主题错误');
    }
    await open(1800,6,9);
    check(dialog().querySelector('[name=scope]').value==='none' && dialog().querySelector('[data-categories]').hidden,'默认应不转换全局历史');
    click('[data-save]');
    await wait(()=>yearOf(chat)===1800,'初次全局设置未生效');
    check([chat,other,group].every(item=>yearOf(item)===1800 && MemoryWorldTime.config(item).clockMode==='global'),'时钟没有共享');
    check(yearOf(independent)===1366 && !MemoryWorldTime.clock(reality).enabled,'误改独立或现实时间');
    check(JSON.stringify(chat.history)===previous && sentYear(other)===new Date(t).getFullYear(),'未选中时转换了记录');
    await openVectorMemorySettings(other);
    const secondary = id('vm-settings-screen');
    secondary.querySelector('[data-memory-time-expand]').click();
    const secondClock = secondary.querySelector('.story-clock');
    check(secondClock.clientWidth>0 && secondClock.scrollWidth<=secondClock.clientWidth+1,'记忆设置的时钟在窄屏溢出');
    for (const dark of [true,false]) {
      document.documentElement.classList.toggle('ephone-night',dark);
      check(getComputedStyle(secondClock).colorScheme==='dark'===dark,'记忆设置时钟主题错误');
    }
    check(secondClock.querySelector('[data-clock-mode]').value==='global' && secondClock.querySelector('[data-part=year]').value==='1800','从另一角色的记忆设置未读到全局时钟');
    check(document.querySelectorAll('#custom-time-apply').length===1,'两个入口的按钮编号重复');
    secondClock.querySelector('[data-clock-action=pause]').click();
    await wait(()=>!secondClock.inert && MemoryWorldTime.clock(chat).paused,'另一个角色暂停没有同步');
    check(id('custom-time-pause-status').textContent==='已暂停' && !dialog(),'聊天设置的暂停状态未刷新');
    secondClock.querySelector('[data-clock-action=pause]').click();
    await wait(()=>!secondClock.inert && !MemoryWorldTime.clock(chat).paused,'记忆设置继续没有同步');
    id('vm-settings-back').click();
    id('custom-time-rate').value='2';
    id('custom-time-rate-apply').click();
    await wait(dialog,'应用倍率没有显示转换选择');
    click('[data-save]');
    await wait(()=>MemoryWorldTime.clock(other).rate===2,'倍率没有同步');
    id('custom-time-pause-btn').click();
    await wait(()=>MemoryWorldTime.clock(group).paused,'群聊没有暂停');
    check(!dialog() && [chat,other].every(item=>MemoryWorldTime.clock(item).paused) && !MemoryWorldTime.clock(independent).paused,'暂停串到独立时间或弹出了对话框');
    await open(1801,6,9);
    await scope('current');
    click('[value=messages]');
    select(dialog().querySelector('[name=manual]'),'include');
    select(dialog().querySelector('[name=dateMode]'),'fixed');
    click('[data-save]');
    await wait(()=>sentYear(chat)===1801,'当前聊天历史未转换');
    check(MemoryWorldTime.clock(other).paused && yearOf(other)===1801 && sentYear(other)===new Date(t).getFullYear(),'只选当前聊天影响了其他历史');
    id('custom-time-pause-btn').click();
    await wait(()=>!MemoryWorldTime.clock(other).paused,'全局时间未继续');
    check(!dialog() && mode().value==='global' && yearOf(group)===1801,'继续后时间或类型错误');
    await open(1802,6,9);
    check(dialog().querySelectorAll('[name=chat]').length===3,'手选范围包含未跟随的聊天');
    await scope('custom','role_b');
    for (const dark of [true,false]) {
      id('phone-screen').classList.toggle('dark-mode',dark);
      const box = dialog().getBoundingClientRect();
      check(box.top>8 && box.left>8 && box.bottom<innerHeight-8 && box.right<innerWidth-8 && Math.abs(box.left+box.right-innerWidth)<3,'手选角色时弹窗未居中');
      const section = dialog().querySelector('section');
      check(section.scrollWidth<=section.clientWidth+1 && getComputedStyle(dialog()).colorScheme==='dark'===dark,'手选角色时溢出或明暗主题错误');
    }
    click('[value=messages]');
    select(dialog().querySelector('[name=dateMode]'),'fixed');
    click('[data-save]');
    await wait(()=>sentYear(other)===1802,'手选角色未转换');
    check(sentYear(chat)===1801 && sentYear(group)===new Date(t).getFullYear(),'手选误改其他历史');
    await open(1803,6,9);
    await scope('all');
    click('[value=messages]');
    select(dialog().querySelector('[name=manual]'),'include');
    select(dialog().querySelector('[name=dateMode]'),'fixed');
    click('[data-save]');
    await wait(()=>sentYear(group)===1803,'全选没有转换群聊');
    for (const item of [chat,other,group]) {
      const saved = await db.chats.get(item.id);
      check(sentYear(saved)===1803 && yearOf(saved)===1803 && MemoryWorldTime.config(saved).clockMode==='global','全局保存后重新读取失败');
    }
    check(JSON.stringify(chat.settings.memoryTime.clock)===before,'全局操作覆盖了原来的独立时钟');
    await changeMode(chat,'independent');
    check(yearOf(chat)===1366 && yearOf(other)===1803,'切回独立时钟没有保留旧时间');
    id('custom-time-pause-btn').click();
    await wait(()=>!editor().inert && MemoryWorldTime.clock(chat).paused,'独立暂停失败');
    check(!MemoryWorldTime.clock(other).paused && !dialog(),'独立暂停干扰全局');
    await changeMode(chat,'global');
    check(yearOf(chat)===1803 && !MemoryWorldTime.clock(chat).paused,'切回全局跳回旧时间');
    await changeMode(chat,'independent');
    const reloaded = await db.chats.get(chat.id);
    check(yearOf(reloaded)===1366 && MemoryWorldTime.clock(reloaded).paused,'重新读取时独立时钟丢失');
    check(yearOf(await db.chats.get(other.id))===1803,'重新读取时全局时钟丢失');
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
test('全局和独立时钟、四种转换范围、聊天和记忆设置、总结、待办、情侣空间和钱包', { timeout: 65_000 }, async t => {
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
    const timeout = new Promise(done => { deadline = setTimeout(() => done('网页测试超时'), 50_000); });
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
