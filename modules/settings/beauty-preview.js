// 仅在无脚本的独立页面中预览。桌面、列表和聊天共用当前应用的结构与样式。
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const screens = { home: 'home-screen', list: 'chat-list-screen', chat: 'chat-interface-screen' };
  const copies = new WeakMap();

  function previewChat() {
    const current = state.chats[state.activeChatId];
    if (current) return current;
    return Object.values(state.chats).filter(chat => !chat.isOnlineFriend && !chat.isGroupChat)
      .sort((a, b) => (b.history?.at(-1)?.timestamp || 0) - (a.history?.at(-1)?.timestamp || 0))[0];
  }

  function clean(root) {
    root.querySelectorAll('script, iframe, object, embed, link, base, meta, audio, video, style').forEach(el => el.remove());
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const attr of el.getAttributeNames()) {
        if (/^(on|href$|xlink:href$|srcdoc$|action$|autofocus$|formaction$|contenteditable$)/i.test(attr))
          el.removeAttribute(attr);
      }
      if (el.matches('textarea,input')) {
        el.value = '';
        el.removeAttribute('value');
        el.textContent = '';
      }
    }
  }

  function styles(doc, preset, chat, view) {
    const pending = [];
    for (const sheet of document.head.querySelectorAll('link[rel="stylesheet"],style')) {
      if (sheet.disabled || sheet.id === 'preview-bubble-style') continue;
      if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
      const copy = doc.importNode(sheet, true);
      if (copy.id === 'global-custom-style' || copy.id === 'custom-bubble-style') copy.textContent = '';
      if (sheet.href) {
        copy.href = sheet.href;
        pending.push(new Promise(resolve => { copy.onload = copy.onerror = resolve; }));
      }
      doc.head.append(copy);
    }
    function tag(id) {
      const el = doc.getElementById(id) || doc.head.appendChild(doc.createElement('style'));
      el.id = id;
      return el;
    }
    const global = preset.type === 'global_css';
    const context = view === 'chat' ? chat : null;
    tag('global-custom-style').textContent = replaceAppearanceVariables(
      global ? preset.value : state.globalSettings.globalCss, context, 'css');
    if (context) {
      tag('custom-bubble-style');
      applyScopedCss(global ? chat.settings.customCss : preset.value.custom, '#chat-messages', 'custom-bubble-style', chat, doc);
    }
    return Promise.all(pending);
  }

  async function populateChat(page, chat, preset, alive) {
    const messages = page.querySelector('#chat-messages');
    messages.replaceChildren();
    if (!chat) {
      page.querySelector('#chat-header-title').textContent = '聊天';
      messages.textContent = '还没有可预览的聊天';
      return;
    }
    const settings = chat.settings;
    const base = preset.type === 'bubble_theme' ? preset.value.base : settings.theme;
    messages.dataset.theme = base || 'default';
    messages.dataset.chatId = chat.id;
    messages.style.setProperty('--chat-font-size', (settings.fontSize || 13) + 'px');
    messages.style.removeProperty('--custom-user-bg');
    messages.style.removeProperty('--custom-ai-bg');
    if (base?.startsWith('custom_')) {
      const colors = JSON.parse(localStorage.getItem('custom_bubble_themes') || '[]').find(t => t.id === base);
      if (colors) {
        messages.style.setProperty('--custom-user-bg', colors.userColor);
        messages.style.setProperty('--custom-ai-bg', colors.aiColor);
      }
    }
    const bg = settings.background || state.globalSettings.globalChatBackground;
    page.classList.toggle('has-chat-wallpaper', Boolean(bg));
    page.style.backgroundImage = bg ? 'url(' + JSON.stringify(bg) + ')' : 'none';
    page.style.backgroundColor = bg ? 'transparent' : 'var(--chat-page-bg, #f0f2f5)';
    page.querySelector('#chat-header-title').textContent = chat.name;
    page.querySelector('#chat-header-status').style.display = chat.isGroup ? 'none' : 'flex';
    page.querySelector('#chat-lock-overlay').style.display = 'none';
    page.querySelector('#chat-input-area').style.visibility = 'visible';

    // 进入详情时原消息节点已释放，使用聊天自身的消息渲染器。副本不能写回聊天。
    const history = [];
    const max = state.globalSettings.chatRenderWindow || 50;
    for (let i = chat.history.length - 1; i >= 0 && history.length < max; --i) {
      const msg = chat.history[i];
      if (!msg.isHidden && msg.type !== 'thought_chain_block') history.unshift(msg);
    }
    const copy = { ...chat, settings: { ...settings }, history: structuredClone(history), rrSave: async () => {} };
    let last;
    for (const msg of copy.history) {
      if (!alive()) return;
      const stamp = window.StoryTime?.message(msg) ?? msg.timestamp;
      if (last != null && Math.abs(stamp - last) > 600000 && typeof createSystemTimestampElement === 'function')
        messages.append(createSystemTimestampElement(stamp, copy).cloneNode(true));
      last = stamp;
      const node = await createMessageElement(msg, copy, true);
      if (node) messages.append(node.cloneNode(true));
    }
    if (!messages.childElementCount) messages.textContent = '这段聊天还没有可显示的消息';
  }

  function clear(host) {
    copies.get(host)?.disconnect();
    copies.delete(host);
    host.replaceChildren();
  }

  async function render(host, preset, view) {
    clear(host);
    const frame = document.createElement('iframe');
    frame.title = preset.name + '效果预览';
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.tabIndex = -1;
    const loaded = new Promise(resolve => frame.onload = resolve);
    frame.srcdoc = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="referrer" content="no-referrer">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\' file: \'unsafe-inline\'; img-src data: blob: https: http: file:; font-src data: blob: https: http: file:; form-action \'none\'; base-uri \'none\'">' +
      '</head><body></body></html>';
    const phone = byId('phone-screen');
    const fit = () => {
      const width = phone.offsetWidth || innerWidth;
      const height = phone.offsetHeight || innerHeight;
      frame.style.width = width + 'px';
      frame.style.height = height + 'px';
      frame.style.transform = 'translate(-50%, -50%) scale(' + Math.min(host.clientWidth / width, host.clientHeight / height) + ')';
    };
    const observer = new ResizeObserver(fit);
    copies.set(host, observer);
    observer.observe(host);
    observer.observe(phone);
    host.append(frame);
    fit();
    const alive = () => frame.isConnected && copies.get(host) === observer;
    await loaded;
    if (!alive()) return;
    const doc = frame.contentDocument;
    doc.documentElement.className = document.documentElement.className;
    doc.documentElement.style.cssText = document.documentElement.style.cssText;
    doc.body.className = document.body.className;
    doc.body.style.cssText = document.body.style.cssText;
    const chat = previewChat();
    const ready = styles(doc, preset, chat, view);
    const shell = doc.importNode(phone, false);
    shell.style.display = 'flex';
    const page = doc.importNode(byId(screens[view]), true);
    page.classList.add('active');
    page.style.removeProperty('display');
    if (view === 'chat') await populateChat(page, chat, preset, alive);
    if (view === 'list') {
      page.querySelectorAll('.chat-list-view:not(#messages-view)').forEach(el => el.remove());
      page.querySelector('#messages-view').classList.add('active');
      for (const id of ['main-chat-list-header','chat-list-bottom-nav']) page.querySelector('#' + id).style.display = 'flex';
      page.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === 'messages-view'));
    }
    if (!alive()) return;
    shell.append(doc.importNode(byId('status-bar'), true), page);
    clean(shell);
    doc.body.append(shell);
    doc.addEventListener('click', event => event.preventDefault(), true);
    const messages = page.querySelector('#chat-messages');
    if (messages) {
      const scroll = () => { if (alive()) messages.scrollTop = messages.scrollHeight; };
      messages.addEventListener('load', scroll, true);
      doc.fonts?.ready.then(scroll);
    }
    await ready;
    if (!alive()) return;
    window.EPhonePalette?.stylePreview?.(doc);
    if (messages) messages.scrollTop = messages.scrollHeight;
    frame.classList.add('ready');
  }
  window.BeautyPreview = { render, clear };
})();
