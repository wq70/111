const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

async function exerciseVideos() {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const until = async (description, predicate) => {
    for (let i = 0; i < 160; i++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('等待超时：' + description);
  };
  const byId = id => document.getElementById(id);

  await until('网页初始化', () => window.__appInitCompleted && byId('vg-settings').dataset.ready);
  const chat = {
    id:'video-char',name:'小岚',originalName:'小岚',isGroup:false, history:[],longTermMemory:[],
    relationship:{status:'friend'},status:{text:'在线'},settings:{aiPersona:'小岚',myPersona:'小安',maxMemory:20,enableTts:false}
  };
  window.applyDefaultChatSettings?.(chat);
  state.chats[chat.id] = chat;
  await db.chats.put(chat);
  const vg = window.VideoGeneration;
  assert(!vg.prompt(chat),'视频生成应默认关闭');
  byId('intro-screen').style.display = 'none';
  byId('phone-screen').style.display = 'block';
  state.globalSettings.cleanApiSettings = true;
  showScreen('api-settings-screen');
  document.querySelector('[data-api-tab="service"]').click();
  const el = id => byId('vg-' + id);
  el('enabled').click();
  await new Promise(r => setTimeout(r,300));
  if (!el('cloud').getBoundingClientRect().width) {
    let line = '';
    for(let n = el('cloud'); n; n=n.parentElement) line += [n.id,n.className,n.hidden,getComputedStyle(n).display].join('/')+' ';
    throw Error('谷歌云配置不可见 ' + line);
  }
  el('endpoint').value = 'https://provider.invalid/v1/videos';
  el('endpoint').dispatchEvent(new Event('input'));
  assert(el('cloud').hidden,'切换中转站隐藏谷歌云配置');
  el('model').value = 'veo';
  el('key').value = 'test-key';
  el('save').click();
  await until('保存视频连接',() => vg.enabled() && !el('save').disabled);
  for (const dark of [true,false]) {
    byId('phone-screen').classList.toggle('dark-mode',dark);
    el('params').click();
    await until('参数加载',() => document.querySelector('.vg-dialog [name=binding]')?.textContent);
    const view = document.querySelector('.vg-dialog'), rect = view.getBoundingClientRect();
    assert(rect.left > 0 && rect.right < innerWidth && rect.top > 0 && rect.bottom < innerHeight, '弹窗应四面留边');
    assert(view.querySelector('.vg-form').scrollWidth <= view.querySelector('.vg-form').clientWidth + 1,'手机宽度下参数不溢出');
    assert(getComputedStyle(view).backgroundColor === (dark ? 'rgb(29, 29, 32)' : 'rgb(255, 255, 255)'), '跟随主题');
    if (dark) {
      const scope = view.querySelector('[name=scope]');
      scope.value = 'actor:' + chat.id;
      await scope.onchange();
      view.querySelector('[name=positive]').value = '测试角色风格';
      view.querySelector('.vg-primary').click();
    } else view.close();
    await until('参数窗口关闭',() => !view.isConnected);
  }
  assert((await vg.preset(chat.id)).positive === '测试角色风格', '角色参数独立');
  assert(!(await vg.preset()).positive,'未覆盖全局');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const stream = canvas.captureStream(10), recorder = new MediaRecorder(stream,{mimeType:'video/webm'});
  const parts = [];
  recorder.ondataavailable = e => parts.push(e.data);
  recorder.start();
  const ctx = canvas.getContext('2d');
  for (const color of ['red','blue','green']) {
    ctx.fillStyle = color;
    ctx.fillRect(0,0,48,48);
    await new Promise(resolve => setTimeout(resolve,140));
  }
  await new Promise(resolve => {recorder.onstop = resolve; recorder.stop();});
  stream.getTracks().forEach(t => t.stop());
  const clip = new Blob(parts,{type:'video/webm'});
  assert(clip.size > 0,'本地生成播放样本');
  const realFetch = window.fetch.bind(window);
  const requests = [], submissions = [];
  let outcome = 'queued';
  let actions = [{type:'ai_video',prompt:'在公园散步'},{type:'text',content:'后续文字'}];
  let polls = 0;
  window.fetch = async (url,opts) => {
    if (String(url).startsWith('https://chat.invalid/')) {
      requests.push(JSON.parse(opts.body));
      return Response.json({choices:[{message:{content:JSON.stringify(actions)}}]});
    }
    if (String(url).startsWith('https://provider.invalid/')) {
      if (url.endsWith('/models')) return Response.json({data:[{id:'veo'}]});
      if (opts.method === 'POST') {
        submissions.push(opts.body);
        if (outcome === 'fail') return Response.json({status:'failed'});
        if (outcome === 'file') return new Response(clip);
        return Response.json({id:'job-' + submissions.length,status:'queued'});
      }
      polls++;
      return Response.json({status:'completed',video_url:'https://media.invalid/video.webm'});
    }
    if (String(url).startsWith('https://media.invalid/')) {
      assert(!opts.headers.Authorization,'不同站点不携带密钥');
      return new Response(clip);
    }
    return realFetch(url,opts);
  };
  el('list').click();
  await until('模型列表',() => el('models').options.length === 1);
  await window.openChat(chat.id);
  state.apiConfig = {...state.apiConfig,proxyUrl:'https://chat.invalid',apiKey:'test',model:'chat-test'};
  state.globalSettings.enableApiStream = false;
  await window.triggerAiResponse({chatId:chat.id,manual:true});
  assert(JSON.stringify(requests[0]).includes('ai_video'),'包含视频提示');
  assert(submissions.length === 1 && submissions[0].get('prompt').includes('测试角色风格'),'角色提交一次，附带正面提示词');
  const message = chat.history.find(m => m.videoJob);
  assert(message && chat.history.at(-1).content === '后续文字', '聊天不等待视频生成');
  assert(!JSON.stringify(message).includes('test-key'),'消息无密钥');
  await until('聊天中真实视频可播放',() => document.querySelector('ephone-video video')?.readyState >= 1);
  const player = document.querySelector('ephone-video video');
  player.muted = true;
  await player.play();
  assert(polls === 1,'只查询一次');
  const row = await db.generatedVideoJobs.get(message.videoJob);
  await db.generatedVideoJobs.put({...row,id:crypto.randomUUID(),remote:'existing',status:'waiting'});
  await vg.recover();
  await until('断点恢复',async () => (await db.generatedVideoJobs.where('status').equals('done').count()) === 2);
  assert(submissions.length === 1 && polls === 2,'恢复只查不重发');
  el('album').click();
  await until('相册展示两段视频',() => document.querySelectorAll('.vg-dialog video').length === 2);
  document.querySelector('.vg-dialog').close();
  chat.settings.backgroundQzoneOnly = false;
  chat.lastActionTimestamp = 0;
  actions = [{type:'ai_video',prompt:'主动分享'}];
  await window.triggerInactiveAiAction(chat.id);
  assert(submissions.length === 2,'后台主动视频');
  chat.settings.backgroundQzoneOnly = true;
  chat.lastActionTimestamp = 0;
  actions.push({type:'qzone_post',postType:'ai_video',prompt:'晚霞',content:'今天的云'});
  await window.triggerInactiveAiAction(chat.id);
  const posts = await db.qzonePosts.toArray();
  assert(submissions.length === 3 && posts.some(p => p.videoJob),'只发动态时排除聊天视频');
  await window.renderQzonePosts();
  await until('动态显示视频卡片',() => document.querySelector('.post-main-content ephone-video'));
  const group = {...chat,id:'group-test',isGroup:true,history:[],name:'伙伴们',lastActionTimestamp:0,
    members:[{id:chat.id,name:chat.name,originalName:chat.name,groupNickname:chat.name,persona:'小岚'}],
    settings:{...chat.settings,backgroundQzoneOnly:false}};
  state.chats[group.id] = group;
  await db.chats.put(group);
  actions = [{type:'ai_video',name:chat.name,actorId:chat.id,prompt:'群聊视频'}];
  await window.triggerGroupAiAction(group.id);
  assert(group.history.some(item => item.videoJob && item.senderId === chat.id),'群聊发视频使用正确的发言人');
  assert(submissions.at(-1).get('prompt').includes('测试角色风格'),'群聊沿用成员的独立预设');
  const btn = (root,text) => [...root.querySelectorAll('button')].find(b => b.textContent === text);
  const card = () => document.querySelector('ephone-video[data-id="' + message.videoJob + '"]');
  await until('主动发送后聊天界面正常重载',() => card()?.querySelector('video'));
  let href;
  document.addEventListener('click',e => {
    if(e.target.tagName === 'A' && e.target.download) {e.preventDefault(); href=e.target.href;}
  });
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {href = this.href;};
  btn(card(),'下载').click();
  await until('本地视频下载',() => href?.startsWith('data:video/webm'));
  HTMLAnchorElement.prototype.click = click;
  btn(card(),'提示词').click();
  assert(document.querySelector('.vg-dialog').textContent.includes('测试角色风格'),'查看实际提交提示词');
  document.querySelector('.vg-dialog').close();
  const before = submissions.length;
  outcome = 'fail';
  btn(card(),'重新生成').click();
  await until('询问是否重新提交',() => document.querySelector('.vg-dialog .vg-primary'));
  assert(submissions.length === before,'未确认前不扣费');
  document.querySelector('.vg-dialog .vg-primary').click();
  await until('失败状态',() => btn(card(),'重新提交'));
  document.querySelector('.vg-dialog').close();
  const oldTakes = await db.generatedVideoJobs.filter(j => j.description === message.content.slice(5) && j.status === 'done').toArray();
  assert(oldTakes.length >= 2 && oldTakes.every(j => j.id !== message.videoJob),'重新生成失败保留原视频');
  outcome = 'file';
  btn(card(),'重新提交').click();
  await until('确认重试',() => document.querySelector('.vg-dialog .vg-primary'));
  document.querySelector('.vg-dialog .vg-primary').click();
  await until('重试后显示视频',() => card().querySelector('video'));
  document.querySelector('.vg-dialog').close();
  assert(submissions.length === before + 2,'失败和重试只各提交一次');
  const saved = vg.config();
  await vg.save({...saved,endpoint:'',format:'cloud',region:'us-central1',project:'demo',model:'veo-3.1-fast-generate-001',key:'temporary'});
  assert(!(await db.apiConfig.get('main')).videoGeneration.key && vg.config().key === 'temporary','谷歌云临时授权不写入数据库');
  await vg.save(saved);
  el('enabled').click();
  await until('关闭开关',() => !vg.enabled());
  assert(!await vg.message(chat,actions[0],{}) && !vg.prompt(chat),'关闭后不再提交');
}
test('本地网页入口：角色主动视频、相册、进度、播放与恢复', { timeout: 65000 }, async t => {
  const root = path.resolve(__dirname, '..');
  const browser = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(file => file && fs.existsSync(file));
  if (!browser) return t.skip('需要 Chromium 浏览器');
  const mobile = path.join(root, 'mobile');
  let jszip;
  try { jszip = require.resolve('jszip/dist/jszip.min.js', { paths: [mobile] }); }
  catch (_) { return t.skip('需要 mobile 的 JSZip 依赖'); }
  const vendor = {
    'unpkg.com/dexie': require.resolve('dexie'),
    'jszip.min.js': jszip,
    'crypto-js.min.js': path.join(mobile, 'node_modules/crypto-js/crypto-js.js'),
    'mammoth.browser.min.js': path.join(mobile, 'node_modules/mammoth/mammoth.browser.min.js')
  };
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  let report;
  const finished = new Promise(resolve => { report = resolve; });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/__check-video-generation') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      report(JSON.parse(Buffer.concat(chunks)));
      return res.writeHead(204).end();
    }
    if (url.pathname === '/__video-test.js') {
      return res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(
        `document.addEventListener('DOMContentLoaded', () => (${exerciseVideos.toString()})()
          .then(() => null, error => error.stack || error.message)
          .then(error => fetch('/__check-video-generation', { method:'POST', body:JSON.stringify({error}) }))); `);
    }
    const file = url.pathname.startsWith('/__vendor/') ? vendor[decodeURIComponent(url.pathname.slice(10))]
      : path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    let data = fs.readFileSync(file);
    if (url.pathname.endsWith('/document-head.js')) {
      const [, prefix, fragment] = data.toString().match(/^(.*? = )(.*);\s*$/s);
      const html = JSON.parse(fragment).replace(/<script\b([^>]*?)src="(https?:\/\/[^"]+)"([^>]*)><\/script>/gi,
        (_tag, before, src, after) => {
          const key = Object.keys(vendor).find(name => src.includes(name));
          return key ? `<script ${before}src="/__vendor/${encodeURIComponent(key)}"${after}></script>` : '';
        }) + '<script src="/__video-test.js" defer></script>';
      data = prefix + JSON.stringify(html) + ';';
    }
    res.writeHead(200, { 'Content-Type': (type[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' }).end(data);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ephone-video-test-'));
  const child = spawn(browser, ['--headless', '--disable-gpu', '--window-size=390,844',
    '--no-first-run', '--disable-background-networking', '--user-data-dir=' + profile, 'http://127.0.0.1:' + server.address().port], { stdio: 'ignore', windowsHide:true });
  try {
    const report = await Promise.race([finished, new Promise(resolve => setTimeout(() => resolve({error:'浏览器未返回结果'}),35000).unref())]);
    assert.equal(report.error, null);
  } finally {
    child.kill();
    server.closeAllConnections();
    server.close();
  }
});
