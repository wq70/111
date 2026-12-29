// Local, separate records. Only the definition of a work is shareable.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const data = { id:'phone-works-v1', posts:[], receipts:[], grants:{}, changes:[], works:[], privateData:{}, memories:[] };
  let ready, pending=Promise.resolve(), timer;
  const init = () => ready ||= Promise.resolve().then(()=>{
    if(!window.db)throw Error('本地存储尚未加载，请刷新网页。');
    return window.db.globalSettings.get(data.id);
  }).then(saved => {
    if (saved) Object.assign(data,saved);
    refresh();
  }).catch(error => { ready=null; throw error; });
  function save(){
    const snapshot=structuredClone(data);
    pending=pending.catch(()=>{}).then(()=>window.db.globalSettings.put(snapshot));
    return pending;
  }
  const uid=()=>crypto.randomUUID();
  const chats=()=>Object.values(window.state?.chats||{}).filter(c=>!c.isGroup);
  const chat=id=>chats().find(c=>c.id===id);
  const names=ids=>ids.map(id=>chat(id)?.name||'已移除的角色').join('、');
  const date=(id)=>getCoupleSpaceLocalDateKey(window.StoryTime?.now(id)||new Date());
  function el(tag,cls='',...children) {
    const n=document.createElement(tag);
    if(cls)n.className=cls;
    n.append(...children.filter(x=>x!=null));return n;
  }
  function notice(text){
    const n=$('pw-status');
    if($('phone-works').hidden) { showCustomAlert('提示',escape(text));return; }
    n.textContent=text;n.hidden=false;clearTimeout(timer);timer=setTimeout(()=>n.hidden=true,3800);
  }
  function escape(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  const safe=fn=>async function(...args){
    try {return await fn.apply(this,args);}
    catch(err){notice(err.message||'没有完成，请重试');}
  };
  function btn(title,fn,cls=''){
    const b=el('button',cls,title);b.type='button';
    b.onclick=safe(async ()=>{
      if(b.disabled) return;
      b.disabled=true;b.setAttribute('aria-busy','true');
      try { await fn(b); } finally {b.disabled=false;b.removeAttribute('aria-busy');}
    });return b;
  }
  function input(placeholder='',value='',type='text'){
    const n=el(type==='textarea'?'textarea':'input');if(type!=='textarea')n.type=type;
    n.placeholder=placeholder;n.value=value??'';n.setAttribute('aria-label',placeholder);return n;
  }
  function select(options,value){
    const n=el('select');
    for(const [key,label] of Object.entries(options)) n.add(new Option(label,key));
    if(value!==undefined)n.value=value;
    return n;
  }
  const note=text=>el('p','pw-note',text);
  const heading=text=>el('h3','',text);
  const row=(...nodes)=>el('div','pw-row',...nodes);
  const field=(name,control)=>el('label','pw-field',name,control);
  function check(label,checked=false){
    const box=input(label,'','checkbox');box.checked=!!checked;
    const wrap=el('label','pw-check',el('span','',label),box);
    wrap.box=box;return wrap;
  }
  function pick(list,selected=[]){
    const box=el('div','pw-pick');
    const fields=list.map(([id,label])=>{
      const item=check(label,selected.includes(id));box.append(item);return [id,item.box];
    });
    box.ids=()=>fields.filter(([,b])=>b.checked).map(([id])=>id);
    if(!fields.length)box.append(note('暂无可选对象'));
    return box;
  }
  const people=(ids=[])=>pick(chats().map(c=>[c.id,c.name]),ids);
  function close(){
    $('phone-works').hidden=true;$('pw-content').replaceChildren();refresh();
  }
  function page(title,back=close,...buttons){
    const panel=$('phone-works');panel.hidden=false;
    delete panel.dataset.workspace;
    delete panel.dataset.view;
    $('pw-title').textContent=title;$('pw-back').onclick=safe(()=>back());
    $('pw-actions').replaceChildren(...buttons);$('pw-status').hidden=true;
    const main=$('pw-content');main.replaceChildren();main.scrollTop=0;
    return main;
  }
  // Shared phone pages also use page(). Only the two workspaces opt in to these styles.
  function workspace(app,view,...args){
    const main=page(...args);
    const panel=$('phone-works');
    panel.dataset.workspace=app;
    panel.dataset.view=view;
    return main;
  }
  const symbols={
    bag:'M5 8h14l1 12H4L5 8ZM9 10V7a3 3 0 1 1 6 0v3',
    basket:'M3 10h18l-2.4 10H5.4L3 10Zm-1 0h20M7 10l4-7m6 7-4-7M10 14v2.5m4-2.5v2.5',
    calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M8 15h2m4 0h2',
    receipt:'M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-3.5-2L12 21l-3.5-2L5 21ZM9 8h6m-6 4h4',
    link:'m9 15 6-6m-4-2 2-2a4.24 4.24 0 1 1 6 6l-2 2m-4 4-2 2a4.24 4.24 0 1 1-6-6l2-2',
    heart:'M12 21C9 18 2 14 2 8.5A5.5 5.5 0 0 1 12 5.4 5.5 5.5 0 0 1 22 8.5C22 14 15 18 12 21Z',
    phone:'M8 2h8a2.5 2.5 0 0 1 2.5 2.5v15A2.5 2.5 0 0 1 16 22H8a2.5 2.5 0 0 1-2.5-2.5v-15A2.5 2.5 0 0 1 8 2Zm3 16.5h2',
    next:'m9 6 6 6-6 6',
    layout:'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 9h18M10 9v12',
    code:'m7 6-5 6 5 6m10-12 5 6-5 6M14 3l-4 18',
    magic:'M10 3Q11 11 19 12 11 13 10 21 9 13 1 12 9 11 10 3Zm9-1v6m-3-3h6m-3 11v4m-2-2h4',
    edit:'m5 14 11-11a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L10 19l-7 2Zm9-9 5 5M4.5 14.5l5 5',
    power:'M12 2v9m-5-6a9 9 0 1 0 10 0',
    export:'M12 15V2m-5 5 5-5 5 5M4 11v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7',
    import:'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    shield:'m12 2 8 3v6q0 7-8 11-8-4-8-11V5Zm-3.5 9.5L11 14l5-5',
    eye:'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
    copy:'M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-1-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 1'
  };
  function icon(name){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','pw-icon');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',symbols[name]);
    svg.append(path);return svg;
  }
  function action(name,label,fn,cls=''){
    const b=btn(label,fn,'pw-action '+cls);
    b.prepend(icon(name));return b;
  }
  function section(label,name){
    return el('h3','pw-section',name?icon(name):null,label);
  }
  function emptyState(name,label){
    const stamp=el('div','pw-empty-art',icon(name));
    stamp.setAttribute('aria-hidden','true');
    return el('div','pw-empty',stamp,note(label));
  }
  function homeApps(){
    const apps={};
    for(const img of document.querySelectorAll('#home-screen-pages img[id^="icon-img-"],#desktop-dock img[id^="icon-img-"]')){
      const label=img.closest('.desktop-app-icon,.small-widget')?.querySelector('.label,.small-widget-label');
      if(label)apps[img.id.slice(9)]=label.textContent.trim();
    }
    return apps;
  }
  async function ask(task,info,chat,label){
    const {proxyUrl,apiKey,model}=state.apiConfig;
    if(!proxyUrl||!model)throw Error('请先在小手机的 API 设置中配置 AI 服务和模型。');
    const messages=[{role:'user',content:JSON.stringify(info)}];
    const gemini=proxyUrl.includes('generativelanguage')?toGeminiRequestData(model,apiKey,task,messages):null;
    const url=gemini?.url||proxyUrl.replace(/\/$/,'')+'/v1/chat/completions';
    const request=gemini?.data||{method:'POST',headers:getCoupleSpaceRequestHeaders(apiKey),
      body:JSON.stringify({model,messages:[{role:'system',content:task},...messages]})};
    const response=await fetch(url,{...request,signal:AbortSignal.timeout(90000),
      apiTrace:window.ApiCallInspector?.step(null,label,{chat,path:label})});
    if(!response.ok)throw Error('AI 服务没有完成请求，请检查设置后重试。');
    const raw=getGeminiResponseText(await response.json());
    try {return JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/```$/,''));}
    catch {throw Error('AI 返回的格式无法识别，请重试。');}
  }
  async function context(c,history=true,memory=true){
    const result={角色:c.name,人设:c.settings?.aiPersona,日期:date(c.id)};
    if(history)result.最近对话=(c.history||[]).filter(m=>!m.isHidden&&!m.isExcluded&&typeof m.content==='string'&&(!m.type||m.type==='text')).slice(-18).map(m=>[m.role,m.content.slice(0,600)]);
    if(memory){
      const remembered=typeof getMemoryContextForPrompt==='function'?await getMemoryContextForPrompt(c):'';
      result.记忆=remembered||(await db.memories.where('chatId').equals(c.id).reverse().limit(10).toArray()).map(m=>String(m.content||m.summary||m.text||'').slice(0,800)).filter(Boolean);
    }
    return result;
  }
  async function message(c,content,extra={}){
    if(!c||chat(c.id)!==c)throw Error('角色已变更，请重新打开。');
    const msg={role:'assistant',type:'text',content:String(content).replaceAll('<','＜').replaceAll('>','＞'),
      timestamp:Math.max(Date.now(),Number(c.history.at(-1)?.timestamp||0)+1),...extra};
    c.history.push(msg);
    try{await db.chats.put(c);}catch(error){c.history.splice(c.history.indexOf(msg),1);throw error;}
    if(state.activeChatId===c.id&&$('chat-interface-screen')?.classList.contains('active'))await appendMessage(msg,c);
    else if($('chat-list-screen')?.classList.contains('active'))await renderChatList();
  }
  const latest=(kind,key)=>data.changes.findLast(x=>x.kind===kind&&x.key===key&&chat(x.actor));
  const hidden=key=>!!latest('hide',key);
  function restriction(){
    return latest('limit','qq')?.actor;
  }
  function blocked(id){
    const target=restriction();
    if(!target||id===target)return false;
    notice('目前只能给「'+names([target])+'」发消息。可在聊天设置的「权限与恢复」中恢复。');return true;
  }
  function refresh(){
    const legacy=$('pw-legacy');
    if(legacy)legacy.textContent=window.activeMyPhoneCharacterId?'回共享主页':'原有记录';
    for(const n of document.querySelectorAll('#myphone-home-screen [onclick^="openMyPhoneApp"],#myphone-home-screen [data-pw-app]')){
      const key=n.dataset.pwApp||n.getAttribute('onclick').split("'")[1];
      n.classList.toggle('pw-invisible',hidden(key));
    }
    const row=$('pw-settings-row');
    if(row)row.hidden=!!window.state?.chats?.[state.activeChatId]?.isGroup;
    const area=$('chat-input-area');
    if(area){
      const target=restriction(),off=!!target&&target!==window.state?.activeChatId;
      area.inert=off;
      let bar=$('pw-restrict');
      if(!bar){bar=el('div','pw-restrict');bar.id='pw-restrict';area.before(bar);}
      bar.hidden=!off;
      if(off)bar.replaceChildren('目前只能给「'+names([target])+'」发消息 ',btn('权限与恢复',()=>W.settings(target)));
    }
    W.decorate?.();
  }
  function legacy(){
    if(activeMyPhoneCharacterId)return openMyphoneScreen();
    renderMyPhoneCharacterSelector();showScreen('myphone-selection-screen');
  }
  const W=window.PhoneWorks={$,el,btn,input,select,note,heading,row,field,check,pick,people,notice,page,close,safe,
    workspace,icon,action,section,emptyState,
    uid,data,chat,chats,names,date,init,save,ask,context,message,latest,blocked,hidden,refresh,legacy,homeApps};
  document.addEventListener('DOMContentLoaded',()=>{
    const panel=$('phone-works');$('phone-screen').append(panel);
    init().catch(()=>notice('未能读取本机应用记录，请重新打开。'));
    const observer=new MutationObserver(refresh);
    for(const id of ['chat-interface-screen','chat-settings-screen','myphone-screen','home-screen']){
      const n=$(id);if(n)observer.observe(n,{attributes:true,attributeFilter:['class']});
    }
    document.addEventListener('click',e=>{
      if(e.target.closest('#chat-settings-btn'))setTimeout(refresh);
      if(e.target.closest('#chat-input-area')&&blocked(state.activeChatId)){e.preventDefault();e.stopImmediatePropagation();}
    },true);
  });
})();
