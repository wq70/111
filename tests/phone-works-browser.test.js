// The test uses a temporary browser profile and fictional conversations only.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const http=require('node:http'),{spawn}=require('node:child_process');
const WS=require('ws');
const root=path.resolve(__dirname,'..');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function serve(req,res){
  const key=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
  if(!/^(?:index.html|manifest.json|asset-manifest.json|sw.js|update[-\w]+\.(?:js|css|html)|force-update.js|(?:generated|js|modules|src|css|icons|archive)\/[\w\-./]+)$/.test(key)||key.includes('..')){
    res.writeHead(404);res.end();return;
  }
  fs.readFile(path.join(root,key),(e,b)=>{
    const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'};
    res.writeHead(e?404:200,{'Content-Type':(mime[path.extname(key)]||'application/octet-stream')+'; charset=utf-8'});res.end(e?'':b);
  });
}
test('本地网页 · 购物小票、共享权限和自制作品', {timeout:95000},async t=>{
  const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(f=>f&&fs.existsSync(f));
  if(!chrome)return t.skip('需要 Chromium 浏览器');
  const server=http.createServer(serve);await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'phone-works-test-'));
  const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
  let log='',ws,cdp;
  child.stderr.on('data',d=>log+=String(d));
  t.after(async()=>{
    if(cdp)cdp('Browser.close').catch(()=>{});ws?.close();
    server.closeAllConnections();server.close();
    for(let i=0;i<20&&child.exitCode===null;i++)await pause(100);
    if(child.exitCode===null)child.kill();
    if(path.dirname(profile)===os.tmpdir()&&path.basename(profile).startsWith('phone-works-test-')){
      try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:3});}catch{}
    }
  });
  for(let i=0;i<100&&!log.includes('DevTools listening');i++)await pause(100);
  const port=log.match(/DevTools listening on ws:\/\/127.0.0.1:(\d+)/)?.[1];assert.ok(port,log.slice(-600));
  const list=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WS(list.find(x=>x.type==='page').webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.once('open',r);ws.once('error',j);});
  const pending=new Map(),errors=[];let seq=0;
  ws.on('message',raw=>{
    const m=JSON.parse(raw);
    if(m.method==='Page.javascriptDialogOpening'){
      console.log('提示',m.params.message.slice(0,160));
      cdp('Page.handleJavaScriptDialog',{accept:false}).catch(()=>{});
    }
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description?.slice(0,320));
    if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}
  });
  cdp=(method,params={})=>new Promise((res,rej)=>{
    const id=++seq;
    const timer=setTimeout(()=>rej(Error('浏览器未响应 '+method+' '+(params.expression||'').slice(0,90)+' '+JSON.stringify(errors.slice(0,3)))),12000);
    timer.unref();
    pending.set(id,m=>{clearTimeout(timer); m.error?rej(Error(m.error.message)):res(m.result);});
    ws.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expr=>{
    const r=await cdp('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true,userGesture:true});
    if(r.exceptionDetails)throw Error((r.exceptionDetails.exception?.description||r.exceptionDetails.text)+' '+JSON.stringify(errors.slice(0,3)));
    return r.result.value;
  };
  await cdp('Runtime.enable');await cdp('Page.enable');await cdp('Network.enable');
  await cdp('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:profile});
  // Use the repository's local Dexie instead of the live CDN.
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:fs.readFileSync(require.resolve('dexie'),'utf8')});
  await cdp('Network.setBlockedURLs',{urls:['https://*','wss://*']});
  await cdp('Emulation.setDeviceMetricsOverride',{width:360,height:780,mobile:true,deviceScaleFactor:1});
  await cdp('Page.navigate',{url:origin});
  console.log('已打开本地网页');
  for(let i=0;i<125;i++){
    await pause(100);
    if(i===10||i===35)console.log('页面状态',await evaluate('({app:!!window.PhoneWorks,s:!!window.state,ready:document.readyState,body:document.body?.innerText.slice(0,100),scripts:document.scripts.length,files:performance.getEntriesByType("resource").slice(-5).map(r=>r.name)})'),errors.slice(0,4));
    if(await evaluate('!!window.PhoneWorks && !!window.state && !!document.getElementById("pw-content")'))break;
  }
  await pause(900);
  const info=await evaluate('({body:document.body?.innerText.slice(0,120),top:document.elementFromPoint(160,320)?.outerHTML.slice(0,120),app:!!window.PhoneWorks,state:!!window.state})');
  assert.ok(info.app&&info.state,JSON.stringify({info,errors:errors.slice(0,5)}));
  const capture=async name=>{
    if(!process.env.PHONE_WORKS_PREVIEW)return;
    const img=await cdp('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(os.tmpdir(),'phone-works-'+name+'.png'),Buffer.from(img.data,'base64'));
  };
  const run=f=>evaluate('('+f.toString()+')()');
  await run(async()=>{
    const W=PhoneWorks;
    await W.init();
    // Only the local UI is under test. Do not start the online login flow.
    document.querySelectorAll('#intro-screen,#update-notice-modal,#update-notification-overlay').forEach(e=>e.style.setProperty('display','none','important'));
    const phone=document.getElementById('phone-screen');
    phone.style.setProperty('display','flex','important');
    phone.style.setProperty('visibility','visible','important');
    phone.style.setProperty('opacity','1','important');
    await new Promise(r=>setTimeout(r,800));
    for(const id of ['a','b','c'])state.chats[id]={id,name:'角色'+id.toUpperCase(),settings:{aiPersona:'测试',myNickname:'我',enableViewMyPhone:true},history:[]};
    saveCoupleSpaces(['a','b','c'].map(charId=>({charId})));
    const q=s=>document.querySelector('#phone-works '+s),all=s=>[...document.querySelectorAll('#phone-works '+s)];
    const click=async text=>{
      const b=all('button').find(b=>b.textContent.trim()===text);
      if(!b)throw Error('找不到按钮 '+text+' / '+q('#pw-content').innerText.slice(0,180));
      b.click();
      for(let i=0;i<150&&b.getAttribute('aria-busy')==='true';i++)await new Promise(r=>setTimeout(r,20));
      await new Promise(r=>setTimeout(r,25));
    };
    const fill=(name,v)=>{const f=q('[aria-label="'+name+'"]');if(!f)throw Error(name);f.value=v;f.dispatchEvent(new Event('input',{bubbles:true}));};
    const ok=(c,msg)=>{if(!c)throw Error(msg+' '+q('#pw-status').textContent);};
    window.testPW={q,all,click,ok,fill};
    document.getElementById('icon-img-receipts').closest('.desktop-app-icon').click();
    await new Promise(r=>setTimeout(r,40));
    await click('＋ 记一张小票');
    fill('店名或购物场景','周末市集');fill('商品','茶杯');fill('数量','2');fill('单价','99.95');
    await click('＋ 添加商品');
    const next=all('.pw-line')[1].querySelectorAll('input');next[0].value='纸袋';next[2].value='0.10';next[2].dispatchEvent(new Event('input',{bubbles:true}));
    q('[aria-label="同步到情侣空间记账"]').click();
    all('.pw-pick')[0].querySelectorAll('input')[0].click();all('.pw-pick')[0].querySelectorAll('input')[2].click();
    q('[aria-label="在 My Phone 显示"]').click();
    all('.pw-pick')[1].querySelectorAll('input')[0].click();
    ok(q('.pw-total').textContent.includes('200.00'),'金额');
    ok(q('#pw-content').clientWidth>0&&q('#pw-content').scrollWidth===q('#pw-content').clientWidth,'表单可见且没有横向溢出');
  });
  await capture('form');
  await run(async()=>{
    const {click,ok,q}=testPW,W=PhoneWorks;await click('保存小票');
    const ledger=id=>JSON.parse(localStorage.getItem('coupleFinance_'+id)||'[]');
    const receipt=W.data.receipts[0];ok(receipt&&ledger('a')[0]?.amount===200&&ledger('c')[0].author==='user'&&!ledger('b').length,'同步');
    await W.commitReceipts([receipt]);ok(ledger('a').length===1,'重复记账');
    ok(W.visible(receipt,'a')&&!W.visible(receipt,'c'),'小票权限');
    ok(q('#pw-content').scrollWidth<=q('#pw-content').clientWidth,'小票溢出');
    document.getElementById('phone-screen').classList.add('dark-mode');
  });
  await capture('receipt');
  await run(async()=>{
    const W=PhoneWorks,{ok,click,q,fill,all}=testPW;
    W.close();
    document.getElementById('icon-img-myphone').closest('.desktop-app-icon').click();
    ok(!activeMyPhoneCharacterId&&document.getElementById('myphone-screen').classList.contains('active'),'直接进主页');
  });
  await capture('home');
  await run(async()=>{
    const W=PhoneWorks,{ok,click,q,fill,all}=testPW;
    await openMyPhoneApp('diary');await click('新建');fill('标题','星期三');fill('写下内容或描述','一起出门');all('.pw-pick input').slice(0,2).forEach(b=>b.click());
    await click('保存');const post=W.data.posts[0];
    const responses=[];W.ask=async(task,payload,c)=>{responses.push(JSON.stringify(payload));return {reply:'私下回复'+c.id};};
    await click('让所选角色查看');
    ok(post.replies.length===2&&!responses[1].includes('私下回复a')&&!W.visible(post,'c'),'回复隔离 '+JSON.stringify({count:post.replies.length,calls:responses.length}));
    W.close();state.activeChatId='a';document.querySelector('#pw-settings-row button').click();
    await new Promise(r=>setTimeout(r,40));
    q('select').value='secret';
    for(const label of ['允许移除 My Phone 中的应用','允许改变 EPhone 应用功能','允许偷偷修改共享内容'])q('[aria-label="'+label+'"]').click();
    const qqIndex=Object.keys(W.homeApps()).indexOf('qq');ok(qqIndex>=0,'没有QQ');
    all('.pw-pick input')[qqIndex].click();await click('保存权限');
    ok(W.grants('a').mode==='secret'&&W.grants('a').targets.includes('qq'),'权限保存');
    W.ask=async()=>({changes:[{kind:'hide',key:'album'},{kind:'limit',key:'qq'},{kind:'edit',value:'新内容'}],reply:'不应看到',reimburse:200});
    const receipt=W.data.receipts[0];
    await W.visit(state.chats.a,post);await W.visit(state.chats.a,receipt);
    ok(!state.chats.a.history.length&&post.replies.length===2&&!(await W.chatContext(state.chats.a)).includes('周末市集'),'关闭记忆');
    ok(W.hidden('album')&&W.latest('edit',post.id).value==='新内容','修改与隐藏');
    W.record('b','limit','qq',true,'测试');
    ok(W.latest('limit','qq').actor==='b','最后生效');
    await W.undo(W.latest('limit','qq'));ok(W.latest('limit','qq').actor==='a','逐条撤销');
    await W.settings('a');
  });
  await capture('settings');
  await run(async()=>{
    const W=PhoneWorks,{ok,click,q,all,fill}=testPW;
    for(const x of W.data.changes.slice())await W.undo(x);
    ok(!W.hidden('album')&&!W.latest('limit','qq'),'恢复');
    const receipt=W.data.receipts[0],a=state.chats.a;
    W.data.grants.a={mode:'secret',self:true};
    W.ask=async()=>({remember:true,reimburse:200});
    await W.visit(a,receipt);await W.visit(a,receipt);
    ok(a.history.length===1&&a.history[0].amount===200&&a.history[0].type==='transfer','报销');
    ok(W.grants('a').memory&&(await W.chatContext(a)).includes('周末市集'),'自行开启');
    await W.receipts();await click('一整天');
    q('select').value='b';q('select').dispatchEvent(new Event('change'));
    q('[aria-label="在角色手机显示"]').click();q('[aria-label="同步到情侣空间记账"]').click();
    q('.pw-pick input').click();
    W.ask=async()=>({receipts:['超市','花店'].map(store=>({store,items:[{name:'礼物',qty:1,price:50}]}))});
    await click('生成并核对');await click('确认保存');
    ok(JSON.parse(localStorage.getItem('coupleFinance_b')).filter(i=>i.author==='char').length===2,'角色记账');
    await W.receipts('character','b');ok(all('.pw-entry').length===2,'角色手机');
    ok(!(await W.chatContext(state.chats.b)).includes('花店'),'消费未授权');
    W.data.grants.b={expenses:true};ok((await W.chatContext(state.chats.b)).includes('花店'),'消费记忆');
    await W.studio();await click('写代码');await click('检查并预览');await click('确认安装');
    await click('打开');fill('今天发生了什么','隐私文本');await click('记录');
    ok(q('.pw-text').textContent==='隐私文本','保存作品数据');
    await click('‹ 返回');await click('关闭');ok(!W.data.works[0].enabled,'停用');
    await click('开启');await click('打开');ok(q('.pw-text').textContent==='隐私文本','重新开启');
    await click('‹ 返回');await click('导出');
    const raw=q('textarea').value;ok(!raw.includes('隐私文本')&&!raw.includes('角色A'),'导出隐私');
    for(const prop of ['script','url','privateData','authorEndpoint']){
      let threw=false;try{W.validate({...W.sample(),[prop]:'test'});}catch{threw=true;}ok(threw,'限制外部指令');
    }
    await click('下载作品文件');await W.studio();await click('导入');
  });
  const file=path.join(profile,'日常记录.ephoneapp');
  for(let i=0;i<40&&!fs.existsSync(file);i++)await pause(50);
  assert.ok(fs.existsSync(file),'浏览器下载了作品文件');
  assert.ok(!fs.readFileSync(file,'utf8').includes('隐私文本'));
  const doc=await cdp('DOM.getDocument');
  const picker=await cdp('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#phone-works input[type=file]'});
  await cdp('DOM.setFileInputFiles',{nodeId:picker.nodeId,files:[file]});
  for(let i=0;i<40&&!await evaluate('testPW.q("textarea").value.includes("ephone-app-1")');i++)await pause(50);
  await run(async()=>{
    const {click,ok,q}=testPW,W=PhoneWorks;
    await click('检查并预览');await click('确认安装');
    ok(W.data.works.length===2,'导入');
    W.run(W.data.works[1]);ok(!q('.pw-text').textContent,'实例隔离');
    await W.studio();
    document.getElementById('phone-screen').classList.remove('dark-mode');
  });
  await capture('studio');
  await run(async()=>{
    const {click,q,all,fill,ok}=testPW,W=PhoneWorks,a=state.chats.a;
    await click('可视化制作');
    fill('应用名称','自制清单');
    const target='control:add-todo-btn';
    ok(Object.hasOwn(W.apps(),target),'可修改待办按钮');
    ok(!Object.hasOwn(W.apps(),'control:chat-settings-btn'),'保护设置入口');
    q('select').value=target;
    await click('＋ 添加控件');
    await click('检查并预览');await click('确认安装');
    document.getElementById('add-todo-btn').click();
    ok(document.getElementById('pw-title').textContent==='自制清单','真实按钮应用修改');
    await click('‹ 返回');await W.studio();
    const turnOff=all('button').findLast(n=>n.textContent==='关闭');
    await turnOff.onclick();
    ok(!W.data.works.at(-1).enabled,'恢复原功能');
    const spec={...W.sample(),name:'对话助手',permissions:['history','send'],prompt:'收到问候时回复'};
    W.ask=async()=>spec;
    await click('用 AI 制作');fill('说说希望做什么，点击后要发生什么','聊天助手');
    await click('用小手机里的 AI 制作');await click('检查并预览');await click('确认安装');
    const w=W.data.works.at(-1);
    ok(w.def.name==='对话助手'&&!W.active(w,'a'),'AI 制作与默认权限');
    const before=a.history.length;
    await W.afterSend(a);ok(a.history.length===before,'默认不触发聊天');
    await W.settings('a');all('.pw-check').find(n=>n.innerText.includes('对话助手 · 读取')).querySelector('input').click();await click('保存权限');
    let seen;
    W.ask=async(_,info)=>{seen=info;return {text:'我在这里'};};
    await W.afterSend(a);
    ok(a.history.at(-1).content==='我在这里'&&seen.最近对话&&!seen.记忆&&!seen.相册描述,'隔离作品权限');
    const secret=W.data.grants.a;
    W.data.grants.a={...secret,mode:'auto',memory:false,self:false};
    W.ask=async()=>({secret:true,reimburse:1,reply:'不能发送'});
    const first=a.history.length;
    await W.onView(a,['all']);ok(a.history.length===first,'自主选择偷看');
    W.data.grants.a={mode:'natural'};
    const post=W.data.posts[0];post.reply='chat';W.ask=async()=>({reply:'我看到了'});
    await W.visit(a,post);ok(a.history.at(-1).content==='我看到了','单聊反馈');
    W.record('b','limit','qq',true,'测试限制');
    W.refresh();
    ok(document.getElementById('chat-input-area').inert,'输入已禁用');
    await W.undo(W.latest('limit','qq'));ok(!document.getElementById('chat-input-area').inert,'输入已恢复');
    const firstWork=W.data.works[0],ctrl=document.getElementById('add-todo-btn');
    W.data.grants.a={mode:'secret',modify:true,targets:[target],replacements:[firstWork.id]};
    W.modify(a,post,W.grants('a'),{changes:[{kind:'replace',key:target,value:firstWork.id}]});
    ctrl.click();ok(q('#pw-title')?.textContent===firstWork.def.name,'角色替换已授权功能');
    await W.undo(W.latest('replace',target));
    ok(!W.latest('replace',target),'角色替换恢复');
    let resume,started;
    const waiting=new Promise(r=>started=r),pending=new Promise(r=>resume=r);
    W.data.grants.a={mode:'natural'};
    W.ask=async()=>{started();return pending;};
    const n=a.history.length,job=W.visit(a,post);
    await waiting;W.data.grants.a={mode:'secret',memory:false};resume({reply:'旧权限不可继续发言'});
    await job;ok(a.history.length===n,'撤销后不提交过期回复');
    W.close();showScreen('home-screen');
    const layout=document.getElementById('home-layout-select');
    if(layout?.onchange){
      layout.value='free';layout.dispatchEvent(new Event('change'));
      document.getElementById('free-home-edit').click();
      document.getElementById('free-home-add-app').click();
      ok(document.getElementById('free-home-sheet-body').textContent.includes('日常记录'),'自由布局添加应用');
      document.getElementById('free-home-sheet-close').click();
      layout.value='classic';layout.dispatchEvent(new Event('change'));
    }else throw Error('无法检查自由桌面');
    await W.save();
    const saved=await db.globalSettings.get(W.data.id);ok(saved.works.length===4&&saved.receipts.length===3,'本机持久化');
    await W.studio();
    console.log('完成作品测试');
  });
  await cdp('Emulation.setDeviceMetricsOverride',{width:320,height:670,mobile:true,deviceScaleFactor:1});
  await run(async()=>{
    const {click,q,ok,all}=testPW;
    await click('可视化制作');await click('＋ 添加控件');
    const add=all('select').at(-1);
    add.value='button';await click('＋ 添加控件');
    const insert=q('.pw-block:last-child > select');
    insert.value='item1';insert.dispatchEvent(new Event('change'));
    ok(q('.pw-block:last-child textarea').value==='{{item1}}','可视化插入输入框');
    await click('↓');
    ok(q('.pw-block:first-child').innerText.includes('按钮'),'移动控件');
    ok(q('#pw-content').scrollWidth<=q('#pw-content').clientWidth,'320 宽度编辑界面');
  });
  await capture('editor');
  await cdp('Page.reload',{ignoreCache:true});
  await pause(600);
  for(let i=0;i<80;i++){
    if(await evaluate('!!window.PhoneWorks&&!!window.state&&!!window.db&&!window.testPW'))break;
    await pause(100);
  }
  const reloaded=await run(async()=>{
    await PhoneWorks.init();
    const d=PhoneWorks.data;
    return [d.works.length,d.receipts.length,d.privateData[d.works[0].id].list,d.works[2].enabled];
  });
  assert.deepEqual(reloaded,[4,3,'隐私文本',false],'刷新后保留私人记录和关闭状态');
  assert.deepEqual(errors.filter(e=>/app-studio|phone-works|myphone\/shared|receipts\.js/.test(e)),[]);
  if(errors.length)console.log(errors.slice(0,4));
});
