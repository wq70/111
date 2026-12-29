const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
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
    throw Error(message + ' ' + id('beauty-manager')?.innerText);
  }
  try {
    await wait(() => window.__appInitCompleted, '初始化');
    id('intro-screen').style.display = 'none';
    id('ephone-auth-screen').classList.add('hidden');
    id('phone-screen').style.display = 'block';
    await window.loadAllDataFromDB();

    const dialog = id('beauty-manager');
    const inside = selector => dialog.querySelector(selector);
    const button = key => inside('[data-bm="' + key + '"]');
    const click = key => button(key).click();
    const page = name => dialog.open && dialog.dataset.page === name && !dialog.hasAttribute('aria-busy');
    const manage = type => one('[data-beauty-type="' + type + '"] [data-beauty="manage"]').click();
    const checkLayout = () => {
      const r = dialog.getBoundingClientRect();
      check(r.left > 8 && r.top > 8 && r.bottom < innerHeight-8 && Math.abs(r.left*2+r.width-innerWidth)<2,'弹窗居中留边');
      check(dialog.scrollWidth <= dialog.clientWidth + 1,'窄屏不溢出');
    };
    const chat = { id: 'test_a', name: '预览角色', originalName:'角色甲', settings:{theme:'pink_blue', customCss:''},
      isGroup:false, longTermMemory:[], status:{text:'在线'}, relationship:{status:'friend'}, history:[
        {role:'user', type:'text', content:'真实用户消息', timestamp:Date.now()-2000},
        {role:'assistant', type:'text', content:'隐藏消息内容', isHidden:true, timestamp:Date.now()-1000},
        {role:'assistant', type:'text', content:'最近的实际回复', timestamp:Date.now()}] };
    window.applyDefaultChatSettings?.(chat);
    state.chats[chat.id] = chat;
    state.activeChatId = chat.id;
    await db.chats.put(chat);
    await renderChatList();
    const table = db.appearancePresets;
    const read = type => table.where('type').equals(type).toArray();
    const global = 'global_css', bubble = 'bubble_theme';
    const css = '.message-bubble .content { color: rgb(12, 98, 147) !important; }';
    const globalCss = '#home-screen, #chat-list-screen, #chat-interface-screen { outline: 4px solid rgb(10, 20, 30) !important; }';
    const oldId = await table.add({name:'青瓷', type:bubble, value:{base:'default',custom:css}});
    const globalId = await table.add({name:'青瓷', type:global, value:globalCss});
    const font = await table.add({name:'青瓷', type:'font', value:'test'});
    const samples = {"rar":"UmFyIRoHAM+QcwAADQAAAAAAAAD6lHQAgCwAQAAAAEAAAAACglaSiAAAAAAUMAwAIAAAAHJhci10ZXN0LmNzcy5tZXNzYWdlLWJ1YmJsZSAuY29udGVudCB7IGNvbG9yOiByZ2IoMTIsIDk4LCAxNDcpICFpbXBvcnRhbnQ7IH3EPXsAQAcA","7z":"N3q8ryccAARnmPhQqAAAAAAAAAAgAAAAAAAAAAkSVJ4BAD8ubWVzc2FnZS1idWJibGUgLmNvbnRlbnQgeyBjb2xvcjogcmdiKDEyLCA5OCwgMTQ3KSAhaW1wb3J0YW50OyB9AAAAgTMHrg/SJpj9QMCQ0v99aU2DgY+dxXqaybbfvOAsZcmr2aNQYODWVs3UpycRMTSaP/YjDMfabylhSIE+NvYfEuBkOXyrUOkuTmDTOci0MWdIUZt44MTgXfK8hU0IbEb2PIAXBkQBCWQABwsBAAEjAwEBBV0AEAAADH4KAe9yt9IAAA==","zip":"UEsDBBQAAAAAAHdpm10AAAAAAAAAAAAAAAAHAAAAbmVzdGVkL1BLAwQKAAAIAAB3aZtdglaSiEAAAABAAAAAEQAAAG5lc3RlZC/nvo7ljJYuY3NzLm1lc3NhZ2UtYnViYmxlIC5jb250ZW50IHsgY29sb3I6IHJnYigxMiwgOTgsIDE0NykgIWltcG9ydGFudDsgfVBLAQI/ABQAAAAAAHdpm10AAAAAAAAAAAAAAAAHACQAAAAAAAAAEAAAAAAAAABuZXN0ZWQvCgAgAAAAAAABABgA3zAwxMCV3QEAAAAAAAAAAAAAAAAAAAAAUEsBAj8ACgAACAAAd2mbXYJWkohAAAAAQAAAABEAJAAAAAAAAAAgAAAAJQAAAG5lc3RlZC/nvo7ljJYuY3NzCgAgAAAAAAABABgA4GswxMCV3QEAAAAAAAAAAAAAAAAAAAAAUEsFBgAAAAACAAIAvAAAAJQAAAAAAA==","docx":"UEsDBBQAAAAAAHdpm10AAAAAAAAAAAAAAAAFAAAAd29yZC9QSwMEFAAAAAgAd2mbXbV9l1SeAAAA0gAAABEAAAB3b3JkL2RvY3VtZW50LnhtbEWPXQrCMBCErxL7pFCbtog/tfYuSRrTQpINmy1VxLubCOLLtywzzDD92o2gFqc9sYezPnbrrZiIQsd5VJN2IlYQtE/aHdAJSi8avgKOAUHpGGdvnOVtXR+5E7MvhhQpYXzmGzIwg4bKJbMwei8XKa1mlQJPufbFFFjAjqGR26Yt2eVcsuZw2rHN7AIgCU9X9u55TsnEL0Pir4n/VwwfUEsBAj8AFAAAAAAAd2mbXQAAAAAAAAAAAAAAAAUAJAAAAAAAAAAQAAAAAAAAAHdvcmQvCgAgAAAAAAABABgA3zAwxMCV3QEAAAAAAAAAAAAAAAAAAAAAUEsBAj8AFAAAAAgAd2mbXbV9l1SeAAAA0gAAABEAJAAAAAAAAAAgAAAAIwAAAHdvcmQvZG9jdW1lbnQueG1sCgAgAAAAAAABABgArZMwxMCV3QEAAAAAAAAAAAAAAAAAAAAAUEsFBgAAAAACAAIAugAAAPAAAAAAAA==","gz":"H4sIAAAAAAAACtPLTS0uTkxP1U0qTUrKSVXQS87PK0nNK1GoVkjOz8kvslIoSk/SMDTSUbC00FEwNDHXVFDMzC3ILypJzCuxVqgFAIJWkohAAAAA"};
    const files = [new File([css],'青瓷.css'), new File([css],'青瓷.txt'),
      new File([JSON.stringify({name:'星空',value:{base:'pink_blue',custom:css}})],'test.json'),
      new File(['# 说明\n\x60\x60\x60css\n'+css+'\n\x60\x60\x60'],'蓝色.md'),
      new File(['<script>window.unexpected=true</script><style>'+css+'</style>'],'网页.html'),
      new File(['这里不是美化'],'说明.txt')];
    for (const [kind, data] of Object.entries(samples)) {
      files.push(new File([Uint8Array.from(atob(data), c=>c.charCodeAt(0))], '测试.'+kind));
    }
    const putFiles = files => {
      const transfer = new DataTransfer();
      files.forEach(file=>transfer.items.add(file));
      const input = inside('input[type=file]');
      check(input.multiple, '支持多选');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', {bubbles:true}));
    };
    const find = value => {
      const search = inside('input[type=search]');
      search.value = value;
      search.dispatchEvent(new Event('input'));
    };
    const ready = () => page('preview') && inside('iframe.ready') && !button('apply').disabled;
    const doc = () => inside('iframe').contentDocument;
    await window.openChat(chat.id);
    id('chat-settings-btn').click();
    await wait(()=>id('chat-settings-screen').classList.contains('active'),'从聊天顶栏进入详情');
    manage(bubble);
    await wait(()=>page('list'), '聊天管理入口');
    checkLayout();
    check(inside('[role=switch]').checked, '先预览默认开启');
    putFiles(files);
    await wait(()=>page('result'), '导入结果');
    const records = await read(bubble);
    check(records.length===11, '十种格式导入 ' + dialog.innerText + ' ' + records.map(r=>r.name));
    check(!window.unexpected && records.some(r=>r.name==='青瓷 (2)') && dialog.innerText.includes('说明.txt'), '不执行脚本、重名、读不到的文件');
    click('choose');
    check(dialog.querySelectorAll('.bm-row').length===10,'只显示导入的美化');
    find('星空');
    click('pick');
    await wait(ready, '聊天预览');
    checkLayout();
    check(doc().getElementById('chat-messages').innerText.includes('最近的实际回复') && !doc().body.textContent.includes('隐藏消息内容'), '真实可见消息');
    check(doc().getElementById('chat-messages').dataset.theme==='pink_blue', '保留基础主题');
    const content = doc().querySelector('.message-bubble .content');
    check(content && doc().defaultView.getComputedStyle(content).color==='rgb(12, 98, 147)', '消息样式实际生效');
    check(!chat.settings.customCss, '预览不修改当前聊天');
    click('back');
    click('pick');
    await wait(ready,'再次预览');
    click('apply');
    await wait(()=>!dialog.open,'应用聊天美化');
    check((await db.chats.get(chat.id)).settings.customCss===css, '只保存到当前聊天');
    manage(bubble);
    await wait(()=>page('list'),'重新打开列表');
    find('星空'); click('edit');
    inside('input[type=text]').value='星河';
    inside('form').requestSubmit();
    await wait(()=>page('list'),'改名');
    check((await read(bubble)).find(r=>r.name==='星河')?.value.custom===css,'只改名称');
    find('青瓷');
    click('batch');click('all');click('delete');
    check(dialog.innerText.includes('3 份'),'只选择搜索结果');
    click('back');
    check(await table.get(oldId),'取消删除');
    click('delete');click('confirm');
    await wait(()=>page('list'),'删除');
    check(!(await table.get(oldId)) && await table.get(globalId) && await table.get(font),'其他分组不受影响');
    find('星河');click('batch');click('all');click('delete');click('confirm');
    await wait(()=>page('list'),'删除正在用的美化');
    check((await db.chats.get(chat.id)).settings.customCss===css,'删除不改变正在用的效果');
    inside('[role=switch]').click();
    find('蓝色');click('pick');
    await wait(()=>!dialog.open,'关闭预览直接应用');
    manage(bubble);
    await wait(()=>page('list'),'记住开关');
    check(!inside('[role=switch]').checked,'记住关闭预览');
    click('close');
    window.EPhoneNight.apply('dark');
    state.activeChatId = null;
    showScreen('home-screen');
    id('icon-img-wallpaper').click();
    await wait(()=>id('wallpaper-screen').classList.contains('active'),'从桌面进入全局外观');
    manage(global);
    await wait(()=>page('list'),'全局入口');
    checkLayout();
    check(inside('[role=switch]').checked,'全局预览独立开启');
    check(getComputedStyle(dialog).backgroundColor==='rgb(28, 28, 30)','深色背景');
    const before = state.globalSettings.globalCss;
    putFiles([new File([JSON.stringify({globalCss, wallpaper:'不可覆盖壁纸'})],'主题.json')]);
    await wait(()=>page('result'), '全局导入结果');
    click('done');
    check(state.globalSettings.globalCss===before && state.globalSettings.wallpaper!=='不可覆盖壁纸','仅保存不应用');
    manage(global);
    await wait(()=>page('list'),'全局重新打开');
    find('主题');click('pick');
    for (const [view, screen] of [['home','home-screen'],['list','chat-list-screen'],['chat','chat-interface-screen']]) {
      if (view!=='home') inside('[data-view="'+view+'"]').click();
      await wait(()=>ready() && doc().getElementById(screen),view+'预览');
      const target = doc().getElementById(screen);
      check(doc().defaultView.getComputedStyle(target).outlineWidth==='4px',view+'美化效果');
      check(target.classList.contains('active') && doc().getElementById('phone-screen').classList.contains('dark-mode'),'深色页面副本');
      if (view==='chat') check(target.innerText.includes('最近的实际回复'),'全局预览显示最近对话');
      checkLayout();
    }
    check(state.globalSettings.globalCss===before, '预览不污染原页面');
    click('apply');
    await wait(()=>!dialog.open,'应用全局');
    check((await db.globalSettings.get('main')).globalCss===globalCss,'全局保存');
    const select = id('css-preset-select');
    const applied = select.value;
    select.value = globalId;
    select.dispatchEvent(new Event('change'));
    await wait(ready,'原选择框也先预览');
    click('close');
    await wait(()=>select.value===applied, '取消恢复选择');
    const many = Array.from({length:150}, (_,i)=>({type:global, name:'收藏 '+i, value:globalCss}));
    many.push({type:global, name:'长名称'.repeat(30), value:globalCss});
    await table.bulkAdd(many);
    const chatCount = (await read(bubble)).length;
    manage(global);
    await wait(()=>page('list'),'长列表');
    const scroll = inside('.bm-list');
    check(scroll.clientHeight > 0 && scroll.scrollHeight > scroll.clientHeight && scroll.scrollWidth <= scroll.clientWidth+1,'长列表内部滚动');
    find('收藏 149');
    check(scroll.querySelectorAll('.bm-row').length===1,'搜到列表末尾');
    click('edit');
    inside('input[type=text]').value='收藏 148';
    inside('form').requestSubmit();
    await wait(()=>page('list'),'修改为同名');
    check((await read(global)).some(r=>r.name==='收藏 148 (1)'),'改名重名也保留');
    click('batch');
    find('收藏 148');
    click('all');
    find('收藏 147');
    check(!button('all').checked,'切换筛选不选中别的美化');
    click('delete');
    check(dialog.innerText.includes('收藏 148 (1)') && !dialog.innerText.includes('收藏 147'),'删除前列出选中的名称');
    click('confirm');
    await wait(()=>page('list'),'全局批量删除');
    check((await read(global)).length===151 && (await read(bubble)).length===chatCount && await table.get(font),'只删指定项目');
    click('close');
    let opened = false;
    inside('input[type=file]').addEventListener('click',event=>{opened=true;event.preventDefault();},{once:true});
    one('[data-beauty-type="global_css"] [data-beauty="import"]').click();
    check(opened,'从外观设置直接选择文件');
    putFiles([new File(['非样式文字'],'无效.txt'),new File(['broken'],'坏文件.zip')]);
    await wait(()=>page('result'),'无效文件');
    check(button('choose').hidden && dialog.innerText.includes('无效.txt') && dialog.innerText.includes('坏文件.zip'),'失败时不提供错误的应用选项');
    click('done');
    check((await read(global)).length===151,'无效文件不入库');
    check(!errors.length, errors.join('\n'));
    await fetch('/test-report',{method:'POST',body:'PASS'});
  } catch(error) {
    await fetch('/test-report',{method:'POST',body:[error.stack,...errors].join('\n')});
  }
}

for (const local of [false,true]) test((local ? '文件入口' : '网页入口') + '美化导入、窄屏管理、真实消息及三页预览', {timeout:50000}, async t => {
  const browser = [process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(p=>p && fs.existsSync(p));
  if (!browser) return t.skip('需要 Chromium 浏览器');
  const root = path.resolve(__dirname,'..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(),'ephone-beauty-'));
  const prepare = (name, data) => {
    if (name.endsWith('/document-head.js')) data = data.toString()
      .replace('https://unpkg.com/dexie/dist/dexie.js','dexie.js')
      .replace(/<script src=\\"https?:[^"\\]+\\"/g,'<script src=\\"empty.js\\"');
    if (name.endsWith('/games-and-document-tail.js')) data=data.toString().replace('</body>','<script src=\\"scenario.js\\"></script></body>');
    return data;
  };
  let report;
  const result = new Promise(done=>{report=done;});
  const server = http.createServer(async (req,res)=>{
    const name = new URL(req.url,'http://localhost').pathname;
    if (name === '/test-report') {
      res.setHeader('Access-Control-Allow-Origin','*');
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
    res.end(prepare(name, data));
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const base = 'http://127.0.0.1:'+server.address().port+'/';
  let url = base;
  if (local) {
    const site = path.join(profile,'本地网页');
    for (const entry of require('../asset-manifest.json')) {
      const name = entry.split('?')[0];
      if (!/^(index\.html|manifest\.json|(?:generated|modules|js|css|icons)\/)/.test(name) || name.includes('..')) continue;
      const dest = path.join(site,name);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.writeFileSync(dest,prepare(name,fs.readFileSync(path.join(root,name))));
    }
    fs.copyFileSync(require.resolve('dexie'),path.join(site,'dexie.js'));
    fs.writeFileSync(path.join(site,'empty.js'),'');
    fs.writeFileSync(path.join(site,'scenario.js'),'('+scenario.toString().replaceAll("'/test-report'","'"+base+"test-report'")+')()');
    url = pathToFileURL(path.join(site,'index.html')).href;
  }
  const child = spawn(browser,['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir='+profile,
    '--window-size=1100,850', url],{stdio:'ignore',windowsHide:true});
  let timer;
  try {
    const timeout = new Promise(done=>{timer=setTimeout(()=>done('浏览器检查超时'),42000);});
    const start = new Promise(done=>child.once('error',e=>done(e.message)));
    assert.equal(await Promise.race([result,timeout,start]),'PASS');
  } finally {
    clearTimeout(timer); server.closeAllConnections(); server.close();
    child.once('close',()=>{
      if (path.dirname(path.resolve(profile))===path.resolve(os.tmpdir()) && path.basename(profile).startsWith('ephone-beauty-')) {
        try { fs.rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100}); } catch { /* Browser is still closing. */ }
      }
    });
    child.kill();
  }
});
