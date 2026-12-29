// A read-only phone preview. Use the real page's theme, never its private text or controls.
(function () {
  'use strict';
  const esc = window.RenderingRuleEngine.escapeHtml;
  const pageNames = { list: 'qq', chat: 'qq-conversation', shopping: 'taobao', map: 'amap',
    diary: 'diary-detail', memo: 'memo-detail', browser: 'browser-article' };
  function copyStyle(to, id, props) {
    const from = document.getElementById(id);
    if (!from) return;
    const style = getComputedStyle(from);
    for (const prop of props) {
      if (style[prop] && style[prop] !== 'rgba(0, 0, 0, 0)' && style[prop] !== 'none') to.style[prop] = style[prop];
    }
  }

  function applyBubbleTheme(bubble, theme, user) {
    if (theme.startsWith('custom_')) {
      try {
        const themes = JSON.parse(localStorage.getItem('custom_bubble_themes') || '[]');
        const saved = themes.find(entry => entry.id === theme);
        if (saved) bubble.style.backgroundColor = user ? saved.userColor : saved.aiColor;
      } catch { /* Leave the standard bubble style in place. */ }
      return;
    }
    if (theme === 'default' || !/^[\w-]+$/.test(theme)) return;
    const selector = `#chat-messages[data-theme="${theme}"] .message-bubble.${user ? 'user' : 'ai'} .content`;
    for (const style of document.styleSheets) {
      if (!style.href || !/\/css\/[^?#]+\.css(?:[?#]|$)/.test(style.href)) continue;
      let rules;
      try { rules = style.cssRules; } catch { continue; }
      for (const rule of rules) {
        if (rule.selectorText !== selector) continue;
        bubble.style.backgroundColor = rule.style.backgroundColor;
        bubble.style.color = rule.style.color;
        return;
      }
    }
  }

  function show(host, result, meta, chat) {
    const [phone, view] = meta.rrView.split('.');
    const name = esc(chat?.name || '角色');
    const isUser = meta.role === 'user';
    const { phones, views } = window.RuleViews;
    const title = views[phone][view];
    const screen = document.createElement('section');
    screen.className = 'rrp-screen';
    screen.dataset.view = view;
    screen.dataset.phone = phone;
    screen.setAttribute('aria-label', phones[phone] + ' · ' + title + '预览');
    const date = new Date();
    const shortDate = esc(date.toLocaleDateString('zh-CN', { month:'long', day:'numeric' }));
    const time = date.toTimeString().slice(0, 5);
    const initials = `<span class="rrp-avatar">${isUser ? '我' : esc((chat?.name || '角').slice(0, 1))}</span>`;
    const content = '<div class="rrp-text"></div>';
    let heading = title, foot = '', body;
    const isChat = ['chat','offline','quote'].includes(view);
    if (isChat) {
      heading = name;
      const quote = view === 'quote';
      body = `<div class="rrp-date">${shortDate}　${time}</div>
        <div class="rrp-chat ${isUser ? 'rrp-self' : ''}">${initials}
          <div class="rrp-bubble">${quote ? '<div class="rrp-quoted">' + content + '</div>回复' : content}</div>
        </div>`;
      foot = `<div class="rrp-input"><span>＋</span><div>${phone === 'ephone' ? '输入消息' : '模拟对话'}</div><span>☺</span></div>`;
    } else if (view === 'list') {
      heading = '消息';
      body = `<div class="rrp-row">${initials}<div><b>${name}</b>${content}</div><small>${time}</small></div>`;
    } else if (view === 'post' || view === 'comment') {
      heading = '空间';
      body = `<div class="rrp-cover"></div><div class="rrp-row">${initials}<div><b>${name}</b>
        ${view === 'post' ? content : '<p>今天的记录</p>'}<small>刚刚</small>
        ${view === 'comment' ? '<div class="rrp-quoted">评论' + content + '</div>' : ''}</div></div>`;
    } else if (view === 'thoughts' || view === 'jottings') {
      heading = name;
      body = `<div class="rrp-paper"><h3>心声</h3>${view === 'thoughts' ? content : '…'}
        <h3>散记</h3>${view === 'jottings' ? content : '…'}</div>`;
    } else if (view === 'diary' || view === 'memo' || view === 'browser') {
      const label = view === 'browser' ? '文章' : title;
      heading = label;
      body = `<div class="rrp-paper"><h3>${label}</h3><small>${shortDate}　${time}</small>${content}</div>`;
    } else if (view === 'album') {
      body = `<div class="rrp-photo" aria-label="照片占位"></div><div class="rrp-paper">${content}<small>${shortDate}</small></div>`;
    } else {
      const symbol = { shopping: '购', map: '⌖', usage: '◷', music: '♫', bilibili: '▶', reddit: '帖' }[view] || '·';
      body = `<div class="rrp-row"><span class="rrp-avatar">${symbol}</span><div>${content}<small>${shortDate}</small></div></div>`;
    }
    screen.innerHTML = `<div class="rrp-bar">${time}<span>${phones[phone].split(' ')[0]}</span></div>
      <div class="rrp-top"><span>‹</span><b>${heading}</b><span>···</span></div>
      <div class="rrp-body">${body}</div>${foot}<div class="rrp-home"></div>`;
    const slot = screen.querySelector('.rrp-text');
    if (result.excluded) slot.hidden = true;
    else if (result.isHtml) slot.innerHTML = window.RenderingRuleRuntime.sanitizeNewHtml(result.content);
    else slot.textContent = result.content;
    const prefix = phone === 'myphone' ? 'myphone' : 'char';
    if (phone !== 'ephone') {
      copyStyle(screen, prefix + '-' + (pageNames[view] || view) + '-screen', ['backgroundColor','backgroundImage','fontFamily']);
      const paper = screen.querySelector('.rrp-paper');
      if (paper) {
        const target = prefix + '-' + (view === 'browser' ? 'article' : view + '-detail') + '-content';
        copyStyle(paper, target, ['backgroundColor','backgroundImage','borderRadius','color','fontFamily']);
        copyStyle(slot, target, ['fontFamily','fontSize','lineHeight','color']);
      }
    }
    if (isChat) {
      screen.dataset.theme = chat?.settings?.theme || 'default';
      applyBubbleTheme(screen.querySelector('.rrp-bubble'), screen.dataset.theme, isUser);
      screen.style.setProperty('--chat-font-size', (Number(chat?.settings?.fontSize) || 13) + 'px');
      const background = chat?.settings?.background || state.globalSettings?.globalChatBackground;
      if (background && phone === 'ephone') screen.style.backgroundImage = 'url(' + JSON.stringify(background) + ')';
    }
    const avatar = screen.querySelector('.rrp-avatar');
    const path = isUser ? chat?.settings?.myAvatar : chat?.settings?.aiAvatar;
    if (avatar && path && ['chat','offline','quote','list','post','comment'].includes(view)) {
      const image = new Image();
      image.alt = '';
      image.onload = () => avatar.replaceChildren(image);
      image.src = path;
    }
    screen.addEventListener('click', event => {
      if (event.target.closest('a')) event.preventDefault();
      event.stopPropagation();
    });
    const enlarge = document.createElement('button');
    enlarge.className = 'settings-mini-btn';
    enlarge.type = 'button';
    enlarge.textContent = '放大预览';
    enlarge.onclick = () => {
      const dialog = document.createElement('dialog');
      dialog.className = 'rr-item-dialog rrp-large';
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '完成';
      close.onclick = () => dialog.close();
      dialog.append(close, screen);
      dialog.onclose = () => {
        if (host.contains(enlarge)) host.prepend(screen);
        dialog.remove();
      };
      document.getElementById('phone-screen').append(dialog);
      dialog.showModal();
    };
    host.replaceChildren(screen, enlarge);
  }
  window.RulePreview = { show };
})();
