// View and source metadata are copied as scalars. Never pass live records to the worker.
(function () {
  'use strict';
  const phones = { ephone: 'EPhone 主手机', cphone: 'CPhone 角色手机', myphone: 'MyPhone 我的手机' };
  const shared = { chat: 'QQ 对话', list: 'QQ 列表', diary: '日记', memo: '备忘录', album: '相册描述',
    browser: '浏览记录与文章', shopping: '购物记录', map: '地图足迹', usage: '应用记录', music: '音乐' };
  const views = {
    ephone: { chat: '普通聊天', offline: '线下聊天', list: '聊天列表', quote: '引用消息',
      thoughts: '心声', jottings: '散记', post: '空间动态', comment: '评论' },
    cphone: { ...shared, bilibili: 'B 站本地标题', reddit: '论坛本地标题' },
    myphone: shared
  };
  const original = ['ephone.chat', 'ephone.offline', 'ephone.thoughts', 'ephone.jottings', 'cphone.chat', 'myphone.chat'];
  const rendered = new WeakMap(), controls = new WeakMap();
  function meta(config) {
    const { item = {}, source, view, phone = 'ephone', chatId, ownerId } = config;
    return {
      rrView: phone + '.' + view, rrChatId: ownerId || chatId,
      rrOrigin: source === 'external' ? 'external' : item.rrOrigin || source || '',
      rrEdited: !!item.rrEdited, rrMode: item.rrMode || '',
      ...(config.type ? { type: config.type } : {}),
      ...(config.isGroup != null ? { isGroup: !!config.isGroup } : {})
    };
  }

  function messageMeta(msg, chatId) {
    const chat = typeof state !== 'undefined' && state.chats?.[chatId];
    const ownerId = chat?.isGroup && msg.role === 'assistant'
      ? window.CharacterIdentity?.member?.(chat, msg)?.id : undefined;
    return meta({ item: msg, chatId, ownerId, view: msg.type === 'offline_text' ? 'offline' : 'chat' });
  }

  function open(config) {
    const { item } = config;
    if (!item || !config.save || meta(config).rrOrigin === 'external') return;
    const dialog = document.createElement('dialog');
    dialog.className = 'rr-item-dialog';
    dialog.setAttribute('aria-label', '正则设置');
    dialog.innerHTML = `<form>
      <h2>正则设置</h2>
      <label>内容来源<select name="origin">
        <option value="">未指定</option><option value="ai">AI 生成</option><option value="user">用户输入</option>
      </select></label>
      <p>修改文字不会改变来源。来源不明时，选择后才会应用新规则。</p>
      <label>此条内容<select name="mode">
        <option value="">跟随每条规则</option><option value="on">修改后仍生效</option><option value="off">停用正则</option>
      </select></label>
      <p>这里的选择优先于规则里的修改后设置。仍需符合角色、来源和界面范围。</p>
      <p role="alert"></p>
      <footer><button type="button">取消</button><button type="submit">保存</button></footer>
    </form>`;
    const form = dialog.querySelector('form');
    const { origin, mode } = form.elements;
    origin.value = meta(config).rrOrigin;
    mode.value = item.rrMode || '';
    const submit = form.querySelector('[type=submit]');
    form.querySelector('[type=button]').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.oncancel = e => { if (submit.disabled) e.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const old = { rrOrigin: item.rrOrigin, rrMode: item.rrMode };
      submit.disabled = form.querySelector('[type=button]').disabled = true;
      if (origin.value) item.rrOrigin = origin.value;
      else delete item.rrOrigin;
      if (mode.value) item.rrMode = mode.value;
      else delete item.rrMode;
      try {
        await config.save(item);
      } catch (error) {
        for (const [key, val] of Object.entries(old)) {
          if (val === undefined) delete item[key]; else item[key] = val;
        }
        form.querySelector('[role=alert]').textContent = '未能保存，请重试。' + (error.message || '');
        submit.disabled = form.querySelector('[type=button]').disabled = false;
        return;
      }
      dialog.close();
      await config.refresh?.();
    };
    (document.getElementById('phone-screen') || document.body).append(dialog);
    dialog.showModal();
  }

  function button(host, config, after = false) {
    if (!host) return;
    controls.get(host)?.remove();
    if (!config.item || !config.save || meta(config).rrOrigin === 'external') return;
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'rr-item-control';
    trigger.textContent = '正则设置';
    for (const type of ['pointerdown', 'mousedown', 'touchstart', 'contextmenu']) {
      trigger.addEventListener(type, e => e.stopPropagation());
    }
    trigger.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      open(config);
    });
    if (after) host.after(trigger); else host.append(trigger);
    controls.set(host, trigger);
    return trigger;
  }

  async function attach(el, config) {
    if (!el) return;
    const { item = {}, chatId, text = el.textContent, field = 'content' } = config;
    const token = {};
    rendered.set(el, token);
    el.classList.remove('rr-rendered', 'rr-rich');
    if (config.settings) button(el, config, true);
    const metadata = meta(config);
    if (!['user', 'ai'].includes(metadata.rrOrigin) || !text || metadata.rrMode === 'off') return;
    try {
      const raw = String(text);
      const time = item.timestamp ?? item.date;
      const timestamp = Number.isFinite(Number(time)) ? Number(time) : Date.parse(time);
      const result = await window.applyRenderingRulesDetailed(raw, chatId, {
        messageId: item.id ?? item.timestamp, timestamp: Number.isFinite(timestamp) ? timestamp : undefined,
        role: config.role || item.role || (metadata.rrOrigin === 'ai' ? 'assistant' : 'user'),
        field, type: 'text', fieldKey: config.fieldKey || '', ...metadata, rrAdditional: true
      });
      if (rendered.get(el) !== token || (!result.excluded && result.content === raw)) return;
      el.classList.add('rr-rendered');
      if (result.excluded) el.textContent = '';
      else if (result.isHtml) {
        el.classList.add('rr-rich');
        el.innerHTML = window.RenderingRuleRuntime.sanitizeNewHtml(result.content);
      } else el.textContent = result.content;
      return result;
    } catch (error) {
      console.warn('正则显示失败，保留原文', error);
    }
  }

  window.RuleViews = { phones, views, original, meta, messageMeta, attach, button, open };
})();
