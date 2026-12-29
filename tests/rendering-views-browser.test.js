const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');

async function scenario() {
  const errors = [];
  window.addEventListener('error', e => errors.push(e.message));
  window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
  const id = name => document.getElementById(name);
  const one = selector => document.querySelector(selector);
  const check = (v, msg) => { if (!v) throw Error(msg); };
  async function wait(fn, message) {
    for (let i = 0; i < 160; i++) {
      if (await fn()) return;
      await new Promise(done => setTimeout(done, 30));
    }
    throw Error(message + ' ' + id('rr-test-status')?.textContent + ' ' + id('rr-test-trace')?.textContent);
  }
  function choose(key, value) {
    id(key).value = value;
    id(key).dispatchEvent(new Event('change', {bubbles:true}));
  }
  try {
    await wait(() => window.__appInitCompleted, '初始化');
    id('intro-screen').style.display = 'none';
    id('ephone-auth-screen').classList.add('hidden');
    id('phone-screen').style.display = 'block';
    await window.loadAllDataFromDB();
    const t = Date.now();
    const msg = {role:'assistant', type:'text', content:'状态：晴', timestamp:t, rrOrigin:'ai'};
    const diary = {date:'12月26日', title:'日记', content:'状态：晴'};
    const chat = {id:'test_a', name:'角色甲', originalName:'角色甲', settings:{enableThoughts:true,theme:'pink_blue'},
      relationship:{status:'friend'}, history:[msg], myPhoneDiaries:[diary], diary:[{...diary, id:'a',rrOrigin:'ai'}] };
    state.chats[chat.id] = chat;
    state.activeChatId = chat.id;
    await db.chats.put(chat);
    await openRenderingRulesScreen();
    id('add-new-rule-btn').click();
    await wait(() => id('rule-editor-modal').classList.contains('visible'), '打开编辑器');
    check(!id('rr-origin-ai').checked && !id('rr-origin-user').checked && id('rr-after-edit').checked,'默认来源和编辑开关');
    check(id('rr-view-ephone.chat').checked && id('rr-view-ephone.offline').checked && !id('rr-view-myphone.diary').checked,'默认界面');
    check(id('rr-origin-hint').textContent.includes('保存'),'未选来源提醒');
    id('rule-name-input').value = '界面检查';
    id('rule-regex-input').value = '状态：(.+)';
    id('rule-template-input').value = '天气：$1';
    id('save-rule-btn').click();
    await wait(() => !id('rule-editor-modal').classList.contains('visible'), '空来源保存');
    const rule = (await db.renderingRules.toArray()).find(r=>r.name==='界面检查');
    check(rule.options.targets.origins.length === 0,'空选择写入');
    check((await createMessageElement(msg, chat)).textContent.includes('状态：晴'),'暂不生效');
    await openRuleEditor(rule.id);
    id('rr-origin-ai').click();
    id('rr-after-edit').click();
    one('#rr-ranges [data-all=all]').click();
    check(id('rr-all-cphone').checked && id('rr-view-myphone.diary').checked, '全选');
    id('rr-all-myphone').click();
    check(!id('rr-view-myphone.diary').checked && id('rr-view-cphone.diary').checked,'手机独立全选');
    id('rr-all-myphone').click();
    one('.rule-scope-cb[value="global"]').click();
    one('.rule-scope-cb[value="test_a"]').click();
    choose('rr-action','card');
    id('rr-preview-panel').open = true;
    choose('rr-test-chat', chat.id);
    choose('rr-test-phone','myphone');
    choose('rr-test-view','diary');
    id('rr-test-input').value = msg.content;
    for (const [phone, views] of Object.entries(RuleViews.views)) {
      choose('rr-test-phone',phone);
      for (const view of Object.keys(views)) {
        choose('rr-test-view',view);
        id('rr-test').click();
        const target = '#rr-device-host .rrp-screen[data-phone="'+phone+'"][data-view="'+view+'"]';
        await wait(()=>one(target+' .rr-card'), '预览 '+phone+' '+view);
        const device = one(target);
        check(device.scrollWidth <= device.clientWidth + 2,'横向溢出 '+phone+' '+view);
        if (view === 'chat') check(device.querySelector('.rrp-bubble').style.backgroundColor, '读取聊天主题');
      }
    }
    choose('rr-test-phone','myphone');
    choose('rr-test-view','diary');
    id('rr-test').click();
    await wait(() => one('#rr-device-host [data-view=diary] .rr-card'), '手机内卡片');
    for (const dark of [false,true]) {
      id('phone-screen').classList.toggle('dark-mode', dark);
      id('rr-device-host').scrollIntoView({block:'center'});
      await new Promise(r => setTimeout(r, 320));
      const body = one('#rule-editor-modal .modal-body');
      const rect = one('#rule-editor-modal .modal-content').getBoundingClientRect();
      check(rect.left>0 && rect.right<innerWidth && rect.width>200,'编辑器窄屏边距 '+JSON.stringify(rect));
      check(body.scrollWidth <= body.clientWidth + 3, '编辑器溢出 '+body.scrollWidth+'/'+body.clientWidth);
      one('#rr-device-host button').click();
      const large = one('dialog.rrp-large[open]');
      check(large && large.querySelector('.rrp-screen[data-phone=myphone][data-view=diary] .rr-card'),'放大预览');
      const bounds = large.getBoundingClientRect();
      check(bounds.left > 0 && bounds.right < innerWidth && bounds.top > 0 && bounds.bottom < innerHeight, '放大预览溢出');
      large.querySelector('button').click();
      await wait(() => one('#rr-device-host .rr-card'), '关闭预览');
    }
    id('save-rule-btn').click();
    await wait(() => !id('rule-editor-modal').classList.contains('visible'), '保存多界面');
    await openRuleEditor(rule.id);
    check(id('rr-origin-ai').checked && !id('rr-after-edit').checked && id('rr-all-myphone').checked, '重新打开编辑页保留选择');
    id('cancel-rule-editor-btn').click();
    showMessageActions(t);
    id('message-rule-settings-btn').click();
    check(one('dialog.rr-item-dialog[open] [name=origin]').value === 'ai','长按设置来源');
    one('dialog.rr-item-dialog[open] [type=button]').click();
    check((await createMessageElement(msg, chat)).querySelector('.rr-card'),'主手机聊天');
    const mirror = {...chat, id:'temp_myphone_user_chat',rrChatId:chat.id,rrPhone:'myphone'};
    check((await createMessageElement(msg, mirror)).querySelector('.rr-card'),'模拟手机按原角色匹配');
    const list = createChatListItem(chat);
    id('chat-list').append(list);
    await wait(() => list.querySelector('.last-msg .rr-card'), '主手机消息列表');
    check(getComputedStyle(list.querySelector('.last-msg')).whiteSpace !== 'nowrap','列表卡片被截断');
    const offline = {...msg, type:'offline_text'};
    check((await createMessageElement(offline,chat)).querySelector('.rr-card'),'线下文字');
    const quote = {...msg, timestamp:t+10,content:'我的引用',quote:msg};
    const reply = await createMessageElement(quote, chat);
    await wait(()=>reply.querySelector('.quoted-content .rr-card'),'引用消息');
    const groupMsg = {...msg,senderId:chat.id,senderName:chat.name};
    const group = {id:'test_g',isGroup:true,name:'群聊',settings:{},members:[{id:chat.id,name:chat.name}],history:[groupMsg]};
    state.chats[group.id] = group;
    check((await createMessageElement(groupMsg,group)).querySelector('.rr-card'),'群聊按发言角色匹配');
    check(RuleViews.messageMeta(groupMsg,group.id).rrChatId === chat.id,'群聊上下文所属角色');
    const post = {id:17,authorId:chat.id,type:'shuoshuo',content:msg.content,timestamp:t,rrOrigin:'ai',
      comments:[{commenterName:chat.name,commenterId:chat.id,text:msg.content,timestamp:t,rrOrigin:'ai'},
        {commenterName:'我',commenterId:'user',text:msg.content,timestamp:t+1,rrOrigin:'user'}]};
    const postNode = await createOrUpdatePostElement(post);
    await wait(()=>postNode.querySelector('.post-main-content .rr-card') && postNode.querySelector('[data-rr-comment="0"] .rr-card'),'空间动态及评论');
    check(!postNode.querySelector('[data-rr-comment="1"] .rr-card'),'评论不沿用动态的来源');
    recordResponseThoughts(chat, {heartfelt_voice:msg.content, random_jottings:msg.content});
    await showCharacterProfileModal(chat.id);
    check(one('#profile-heartfelt-voice .rr-card') && one('#profile-random-jottings .rr-card'),'心声与散记');
    const thought = await createThoughtCard(chat.thoughtsHistory.at(-1),chat.id);
    check(thought.querySelectorAll('.rr-card').length===2,'历史心声与散记');
    id('character-profile-modal').classList.remove('visible');
    activeMyPhoneCharacterId = chat.id;
    showScreen('myphone-screen');
    chat.myPhoneSimulatedQQConversations = [{name:'联系人',messages:[{...msg,role:'user'}],lastMessage:msg.content}];
    await renderMyPhoneSimulatedQQ();
    await wait(()=>id('myphone-chat-list').querySelectorAll('.rr-card').length===2,'我的手机列表');
    await openMyPhoneConversation(0);
    check(one('#myphone-conversation-messages .rr-card'),'AI 代写的用户发言');
    openMyPhoneDiary(0);
    const content = id('myphone-diary-detail-content');
    check(!content.querySelector('.rr-card'), '来源不明不处理');
    const settings = async (origin, mode) => {
      content.nextElementSibling.click();
      const dialog = one('dialog.rr-item-dialog[open]');
      check(dialog,'单篇设置入口');
      const f = dialog.querySelector('form');
      f.elements.origin.value = origin; f.elements.mode.value = mode;
      f.requestSubmit();
      await wait(()=>!dialog.open, '保存单篇选择');
    };
    await settings('ai','');
    await wait(()=>content.querySelector('.rr-card'),'指定旧内容来源');
    diary.rrEdited = true;
    openMyPhoneDiary(0);
    check(!content.querySelector('.rr-card'), '修改后停用');
    await settings('ai','on');
    await wait(()=>content.querySelector('.rr-card'),'单篇优先');
    check((await db.chats.get(chat.id)).myPhoneDiaries[0].rrMode === 'on','单篇设置持久保存');
    await settings('ai','off');
    check(content.textContent === msg.content && !content.querySelector('.rr-card'),'单篇停用恢复原文');
    await settings('user','on');
    check(content.textContent === msg.content && diary.content === msg.content,'换来源恢复原文');
    activeCharacterId = chat.id;
    renderCharMemoDetail(chat,{content:msg.content,title:'备忘',rrOrigin:'ai'});
    await wait(()=>id('char-memo-detail-content').querySelector('.rr-card'),'备忘录卡片');
    check(id('char-memo-detail-content').value===msg.content,'备忘录原文');
    renderCharDiaryDetail(chat, chat.diary[0]);
    await wait(()=>id('char-diary-detail-content').querySelector('.rr-card'),'角色手机日记');
    chat.simulatedBilibiliFeed = [{title:msg.content,rrOrigin:'external'},{title:msg.content,rrOrigin:'ai'}];
    renderCharBilibiliScreen();
    await wait(()=>one('#char-bilibili-list .rr-card'),'本地标题');
    check(!one('#char-bilibili-list .bilibili-item:first-child .rr-item-control') &&
      !one('#char-bilibili-list .bilibili-item:first-child .rr-card'),'外部结果不可处理');
    const legacy = {name:'原规则',chatId:['global'],isEnabled:true,regex:'保留',template:'旧效果'};
    const legacyId = await db.renderingRules.add(legacy);
    await openRuleEditor(legacyId);
    id('save-rule-btn').click();
    await wait(()=>!id('rule-editor-modal').classList.contains('visible'),'旧规则保存');
    check(!(await db.renderingRules.get(legacyId)).options?.targets,'旧规则没有被自动扩大');
    const unknown = {role:'assistant',timestamp:t+4,type:'text',content:'保留'};
    check((await createMessageElement(unknown,chat)).textContent.includes('旧效果'),'旧规则仍处理原聊天');
    const memo = {title:'原文',rrOrigin:'ai',content:'保留'};
    renderCharMemoDetail(chat,memo);
    await new Promise(done=>setTimeout(done,100));
    check(id('char-memo-detail-content').textContent==='保留','旧规则不能扩展到备忘录');
    check(!errors.length,errors.join('\n'));
    await fetch('/test-report',{method:'POST',body:'PASS'});
  } catch(error) {
    await fetch('/test-report',{method:'POST',body:[error.stack,...errors].join('\n')});
  }
}

test('三部手机正则设置、预览、编辑优先级和窄屏明暗模式', {timeout:50000}, async t => {
  const browser = [process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(p=>p && fs.existsSync(p));
  if (!browser) return t.skip('需要 Chromium 浏览器');
  const root = path.resolve(__dirname,'..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(),'ephone-rule-views-'));
  let report;
  const result = new Promise(done=>{report=done;});
  const server = http.createServer(async (req,res)=>{
    const name = new URL(req.url,'http://localhost').pathname;
    if (name === '/test-report') {
      const chunks = []; for await(const chunk of req) chunks.push(chunk);
      report(Buffer.concat(chunks).toString()); return res.end('ok');
    }
    if (name === '/') {
      res.setHeader('Content-Type','text/html');
      return res.end('<iframe src="/index.html" style="width:340px;height:730px;border:0"></iframe>');
    }
    const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'};
    res.setHeader('Content-Type',(types[path.extname(name)] || 'application/octet-stream')+'; charset=utf-8');
    if (name === '/scenario.js') return res.end('('+scenario.toString()+')()');
    if (name === '/empty.js') return res.end();
    if (name === '/dexie.js') return res.end(fs.readFileSync(require.resolve('dexie')));
    if (!/^\/(index\.html|manifest\.json|(?:generated|modules|js|css|icons)\/)/.test(name)) {res.statusCode=404;return res.end();}
    let data;
    try {data = fs.readFileSync(path.join(root,name));} catch {res.statusCode=404;return res.end();}
    if (name.endsWith('/document-head.js')) data = data.toString()
      .replace('https://unpkg.com/dexie/dist/dexie.js','/dexie.js')
      .replace(/<script src=\\"https?:[^"\\]+\\"/g,'<script src=\\"/empty.js\\"');
    if (name.endsWith('/games-and-document-tail.js')) data=data.toString().replace('</body>','<script src=\\"/scenario.js\\"></script></body>');
    res.end(data);
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const child = spawn(browser,['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir='+profile,
    'http://127.0.0.1:'+server.address().port+'/'],{stdio:'ignore',windowsHide:true});
  let timer;
  try {
    const timeout = new Promise(done=>{timer=setTimeout(()=>done('浏览器检查超时'),35000);});
    const start = new Promise(done=>child.once('error',e=>done(e.message)));
    assert.equal(await Promise.race([result,timeout,start]),'PASS');
  } finally {
    clearTimeout(timer); server.closeAllConnections(); server.close();
    child.once('close',()=>{
      if (path.dirname(path.resolve(profile))===path.resolve(os.tmpdir()) && path.basename(profile).startsWith('ephone-rule-views-')) {
        try { fs.rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100}); } catch { /* Browser is still closing. */ }
      }
    });
    child.kill();
  }
});
