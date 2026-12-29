  let cphoneConversationRenderVersion = 0;
  let cphoneQQSession = null;
  const cphoneQQElement = id => document.getElementById(id);

  function isCPhoneQQScreen(screenId) {
    return screenId === 'char-qq-screen' || screenId === 'char-qq-conversation-screen';
  }

  function leaveCPhoneQQ() {
    if (!cphoneQQSession) return;
    cphoneQQSession.request?.abort();
    cphoneQQSession = null;
    cphoneConversationRenderVersion++;
    cphoneActiveConversationType = null;
    cphoneQQElement('char-chat-list').replaceChildren();
    cphoneQQElement('char-conversation-messages').replaceChildren();
  }

  function updateCPhoneQQControls(chat, session) {
    const saving = cphoneQQElement('cphone-qq-save-and-remember');
    saving.checked = CPhoneQQ.enabled(chat);
    saving.disabled = session.changing;
    const clear = cphoneQQElement('cphone-qq-clear-history');
    clear.hidden = !CPhoneQQ.hasHistory(chat);
    clear.disabled = session.changing;
    const busy = !!session.request || session.changing;
    const update = cphoneQQElement('regenerate-char-qq-btn');
    update.disabled = busy;
    update.textContent = session.request && !session.targetId ? '更新中…' : '更新今天';
    const next = cphoneQQElement('cphone-qq-continue');
    next.disabled = busy;
    next.textContent = session.request && session.targetId ? '续聊中…' : '让 TA 继续聊';
    for (const id of ['cphone-qq-list-status', 'cphone-qq-conversation-status']) {
      const status = cphoneQQElement(id);
      status.textContent = session.error;
      status.hidden = !session.error;
    }
  }

  function cphoneQQThreads(chat, session) {
    return (session.preview || CPhoneQQ.read(chat)).map(thread => CPhoneQQ.withCurrentPeople(thread, session.npcs));
  }

  function cphoneQQAvatar(src, frame) {
    const wrapper = document.createElement('span');
    wrapper.className = 'cphone-qq-avatar' + (frame ? ' has-frame' : '');
    const image = document.createElement('img');
    image.src = src;
    image.alt = '';
    wrapper.append(image);
    if (frame) {
      const overlay = document.createElement('img');
      overlay.src = frame;
      overlay.alt = '';
      overlay.className = 'cphone-qq-avatar-frame';
      wrapper.append(overlay);
    }
    return wrapper;
  }

  function cphoneQQContactAvatar(person, session) {
    const npc = CPhoneQQ.resolvePerson(person, session.npcs);
    return npc?.avatar || (state.globalSettings.enableAiDrawing && person.avatar_prompt
      ? getPollinationsImageUrl(person.avatar_prompt) : defaultGroupMemberAvatar);
  }

  function cphoneQQListItem(id, title, lastMessage, avatar, timestamp = '') {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'chat-list-item cphone-qq-list-item';
    item.dataset.conversationId = id;
    const info = document.createElement('span');
    info.className = 'info';
    const nameLine = document.createElement('span');
    nameLine.className = 'name-line';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = title;
    nameLine.append(name);
    if (timestamp) {
      const date = document.createElement('span');
      date.className = 'cphone-qq-date';
      date.textContent = timestamp;
      nameLine.append(date);
    }
    const preview = document.createElement('span');
    preview.className = 'last-msg';
    preview.textContent = lastMessage || '暂无消息';
    info.append(nameLine, preview);
    item.append(avatar, info);
    return item;
  }

  function attachCPhoneQQPreview(row, chat, message, isGroup = false) {
    if (!message || !['text', 'offline_text', undefined].includes(message.type) || typeof message.content !== 'string') return;
    window.RuleViews?.attach(row.querySelector('.last-msg'), {
      phone: 'cphone', view: 'list', chatId: chat.id, item: message,
      text: message.content, role: message.role, isGroup
    });
  }

  function charMirrorRules(chat) {
    return {
      rrPhone: 'cphone', rrChatId: chat.id,
      rrSave: () => db.chats.put(chat),
      rrRefresh: () => {
        if (state.chats[activeCharacterId] === chat && cphoneQQSession?.selectedId === 'user') {
          return openCharSimulatedConversation('user', true);
        }
      }
    };
  }

  async function renderCharSimulatedQQ() {
    const chat = state.chats[activeCharacterId];
    if (!chat) return;
    if (cphoneQQSession?.chatId !== chat.id) {
      leaveCPhoneQQ();
      cphoneQQSession = { chatId: chat.id, npcs: [], preview: null, selectedId: null,
        visibleCount: 0, request: null, targetId: null, changing: false, error: '' };
    }

    const session = cphoneQQSession;
    updateCPhoneQQControls(chat, session);
    const npcs = await db.npcs.toArray();
    if (session !== cphoneQQSession) return;
    session.npcs = CPhoneQQ.currentNpcs(chat, npcs);

    const list = cphoneQQElement('char-chat-list');
    const user = chat.settings.myNickname || state.qzoneSettings.nickname || '我';
    const recentUserMessage = chat.history.findLast(message => !message.isHidden);
    const description = CPhoneQQ.preview(recentUserMessage) || (recentUserMessage ? '收到一条消息' : '');
    const userItem = cphoneQQListItem('user', user, description,
      cphoneQQAvatar(chat.settings.myAvatar || defaultAvatar, chat.settings.myAvatarFrame));
    const threads = cphoneQQThreads(chat, session).sort((a, b) => CPhoneQQ.latest(b) - CPhoneQQ.latest(a));
    list.replaceChildren(userItem);
    attachCPhoneQQPreview(userItem, chat, recentUserMessage);
    for (const thread of threads) {
      const last = thread.messages.at(-1);
      const title = CPhoneQQ.title(thread) + (thread.type === 'group' ? '（群聊）' : '');
      const src = thread.type === 'group' ? defaultGroupAvatar : cphoneQQContactAvatar(thread.participant, session);
      const row = cphoneQQListItem(thread.id, title, CPhoneQQ.preview(last), cphoneQQAvatar(src), last?.dateKey);
      list.append(row);
      attachCPhoneQQPreview(row, chat, last, thread.type === 'group');
    }
    if (!threads.length) {
      const empty = document.createElement('p');
      empty.className = 'cphone-qq-empty';
      empty.textContent = '点击「更新今天」，看看 TA 最近和谁聊了天。';
      list.append(empty);
    }
  }

  async function handleGenerateSimulatedQQ(targetId = null) {
    const session = cphoneQQSession;
    const chat = state.chats[activeCharacterId];
    if (!chat || session?.chatId !== chat.id || session.request || session.changing) return;

    const request = new AbortController();
    const { signal } = request;
    const save = CPhoneQQ.enabled(chat);
    session.request = request;
    session.targetId = targetId;
    session.error = '';
    updateCPhoneQQControls(chat, session);
    try {
      const threads = save ? CPhoneQQ.read(chat) : session.preview || CPhoneQQ.read(chat);
      const response = await CPhoneQQ.request(chat, threads, targetId, signal);
      if (signal.aborted || session !== cphoneQQSession) return;
      if (save) {
        await CPhoneQQ.save(chat, response, signal);
      } else {
        session.preview = CPhoneQQ.merge(threads, response.entries, response.options);
      }

      if (signal.aborted || session !== cphoneQQSession) return;
      if (cphoneQQElement('char-qq-screen').classList.contains('active')) {
        await renderCharSimulatedQQ();
      } else if (session.selectedId && session.selectedId !== 'user') {
        await openCharSimulatedConversation(session.selectedId);
      }
    } catch (error) {
      if (!signal.aborted) session.error = error.message || '生成失败，请稍后重试。';
    } finally {
      if (session.request === request) {
        session.request = null;
        session.targetId = null;
      }
      if (session === cphoneQQSession) updateCPhoneQQControls(chat, session);
    }
  }

  async function changeCPhoneQQHistory(change) {
    const session = cphoneQQSession;
    const chat = state.chats[activeCharacterId];
    if (!chat || session?.chatId !== chat.id || session.changing) return;
    session.changing = true;
    session.request?.abort();
    session.request = null;
    session.targetId = null;
    session.error = '';
    updateCPhoneQQControls(chat, session);
    try {
      await change(chat);
      session.preview = null;
      if (session === cphoneQQSession) await renderCharSimulatedQQ();
    } catch (error) {
      session.error = error.message || '保存设置失败，请重试。';
    } finally {
      session.changing = false;
      if (session === cphoneQQSession) updateCPhoneQQControls(chat, session);
    }
  }

  async function clearCPhoneQQHistory() {
    const session = cphoneQQSession;
    if (!session) return;
    const confirmed = await showCustomConfirm('清除 QQ 记录和记忆？',
      '这会清除这个角色已保存的朋友和群聊记录，以及 TA 从这些记录中记住的事。',
      { confirmText: '清除', confirmButtonClass: 'btn-danger' });
    if (confirmed && session === cphoneQQSession) await changeCPhoneQQHistory(CPhoneQQ.clear);
  }

  function renderCPhoneQQThread(body, chat, thread, session) {
    const renderWindow = state.globalSettings.chatRenderWindow || 50;
    const visible = thread.messages.slice(-session.visibleCount);
    body.replaceChildren();
    if (visible.length < thread.messages.length) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'cphone-qq-action cphone-qq-load-older';
      more.textContent = '查看更早的消息';
      more.onclick = () => {
        const previousHeight = body.scrollHeight;
        session.visibleCount += renderWindow;
        renderCPhoneQQThread(body, chat, thread, session);
        body.scrollTop = body.scrollHeight - previousHeight;
      };
      body.append(more);
    }

    const contacts = thread.type === 'group' ? thread.participants : [thread.participant];
    let previousDate;
    for (const message of visible) {
      const date = message.dateKey || '日期未知';
      if (date !== previousDate) {
        const marker = document.createElement('div');
        marker.className = 'cphone-qq-day';
        marker.textContent = date;
        body.append(marker);
        previousDate = date;
      }

      const own = message.fromChar ?? (message.sender === (chat.originalName || chat.name));
      const label = own ? chat.originalName || chat.name : message.sender || (thread.type === 'group' ? '群成员' : thread.participant.name);
      const contact = contacts.find(person => person.name === message.sender);
      const avatar = own ? cphoneQQAvatar(chat.settings.aiAvatar || defaultAvatar, chat.settings.aiAvatarFrame)
        : cphoneQQAvatar(cphoneQQContactAvatar(contact || thread.participant || {}, session));
      const row = document.createElement('div');
      row.className = 'cphone-qq-message' + (own ? ' is-own' : '');
      const details = document.createElement('div');
      details.className = 'cphone-qq-message-details';
      const byline = document.createElement('div');
      byline.className = 'cphone-qq-byline';
      byline.textContent = [label, message.timeText].filter(Boolean).join(' · ');
      const bubble = document.createElement('div');
      bubble.className = 'cphone-qq-bubble';
      const sticker = message.type === 'sticker' && state.userStickers.find(item => item.name === message.meaning);
      if (sticker) {
        const img = document.createElement('img');
        img.src = sticker.url;
        img.alt = message.meaning;
        bubble.classList.add('has-sticker');
        bubble.append(img);
      } else {
        bubble.textContent = CPhoneQQ.preview(message);
      }
      details.append(byline, bubble);
      if (message.type !== 'sticker' && typeof message.content === 'string') {
        window.RuleViews?.attach(bubble, {
          phone: 'cphone', view: 'chat', chatId: chat.id, item: message, text: message.content,
          role: 'assistant', isGroup: thread.type === 'group', settings: true,
          save: async () => {
            // 临时续聊不能因为修改显示设置而写进角色的长期记录。
            if (chat.simulatedConversations?.some(saved => saved.messages?.includes(message))) {
              await db.chats.update(chat.id, { simulatedConversations: chat.simulatedConversations });
            }
          },
          refresh: () => {
            if (session === cphoneQQSession && session.selectedId === thread.id) {
              return openCharSimulatedConversation(thread.id, true);
            }
          }
        });
      }
      row.append(avatar, details);
      body.append(row);
    }
  }

  async function openCharSimulatedConversation(conversationId = cphoneQQSession?.selectedId, keepPosition = false) {
    const chat = state.chats[activeCharacterId];
    const session = cphoneQQSession;
    if (!chat || session?.chatId !== chat.id || !conversationId) return;
    const thread = conversationId === 'user' ? null : cphoneQQThreads(chat, session).find(item => item.id === conversationId);
    if (conversationId !== 'user' && !thread) return;

    const renderVersion = ++cphoneConversationRenderVersion;
    const body = cphoneQQElement('char-conversation-messages');
    const previousTop = body.scrollTop;
    const title = cphoneQQElement('char-conversation-partner-name');
    const renderWindow = state.globalSettings.chatRenderWindow || 50;
    if (session.selectedId !== conversationId) session.visibleCount = renderWindow;
    session.selectedId = conversationId;
    cphoneActiveConversationType = thread?.type || 'private_user';
    body.dataset.theme = chat.settings.theme || 'default';
    body.classList.toggle('cphone-qq-friend-messages', !!thread);
    body.replaceChildren();
    cphoneQQElement('char-conversation-input-area').hidden = !thread;
    switchToCharScreen('char-qq-conversation-screen');

    if (thread) {
      title.textContent = CPhoneQQ.title(thread);
      renderCPhoneQQThread(body, chat, thread, session);
    } else {
      title.textContent = chat.settings.myNickname || state.qzoneSettings.nickname || '我';
      isLoadingMoreCphoneMessages = false;
      const history = chat.history.slice(-(keepPosition ? Math.max(renderWindow, cphoneRenderedCount) : renderWindow));
      cphoneRenderedCount = history.length;
      const mirror = {
        ...charMirrorRules(chat),
        id: 'temp_user_chat_mirror', isGroup: false, name: chat.name,
        settings: { ...chat.settings, myAvatar: chat.settings.aiAvatar,
          myAvatarFrame: chat.settings.aiAvatarFrame, aiAvatar: chat.settings.myAvatar,
          aiAvatarFrame: chat.settings.myAvatarFrame }
      };
      for (const message of history) {
        const { role, sender, timestamp, type, content, meaning } = message;
        const mirroredRole = role === 'user' ? 'assistant' : 'user';
        const mirrored = { role: mirroredRole, timestamp, content, type: type || 'text', rrItem: message,
          senderName: sender || (mirroredRole === 'user' ? mirror.settings.myNickname : mirror.name) };
        if (type === 'sticker' && meaning) {
          const sticker = state.userStickers.find(item => item.name === meaning);
          mirrored.content = sticker ? sticker.url : '[表情: ' + meaning + ']';
          mirrored.type = sticker ? 'sticker' : 'text';
          mirrored.meaning = meaning;
        }
        const bubble = await createMessageElement(mirrored, mirror);
        if (renderVersion !== cphoneConversationRenderVersion || session !== cphoneQQSession) return;
        if (bubble) body.append(bubble);
      }
    }
    body.scrollTop = keepPosition ? previousTop : body.scrollHeight;
  }

  function bindCPhoneQQEvents() {
    cphoneQQElement('regenerate-char-qq-btn')?.addEventListener('click', () => handleGenerateSimulatedQQ());
    cphoneQQElement('cphone-qq-save-and-remember')?.addEventListener('change', event => {
      const checked = event.currentTarget.checked;
      changeCPhoneQQHistory(chat => CPhoneQQ.setSaving(chat, checked));
    });
    cphoneQQElement('cphone-qq-clear-history')?.addEventListener('click', clearCPhoneQQHistory);
    cphoneQQElement('char-chat-list')?.addEventListener('click', event => {
      if (event.target.closest('summary, a')) return;
      const item = event.target.closest('[data-conversation-id]');
      if (item) openCharSimulatedConversation(item.dataset.conversationId);
    });
    cphoneQQElement('back-to-char-qq-list-btn')?.addEventListener('click', () => {
      cphoneConversationRenderVersion++;
      cphoneActiveConversationType = null;
      switchToCharScreen('char-qq-screen');
      renderCharSimulatedQQ();
    });
    cphoneQQElement('cphone-qq-continue')?.addEventListener('click', () => {
      const targetId = cphoneQQSession?.selectedId;
      if (targetId && targetId !== 'user') handleGenerateSimulatedQQ(targetId);
    });
    cphoneQQElement('char-conversation-messages')?.addEventListener('scroll', event => {
      if (cphoneActiveConversationType !== 'private_user' || event.currentTarget.scrollTop >= 1) return;
      const total = state.chats[activeCharacterId]?.history.length || 0;
      if (total > cphoneRenderedCount) loadMoreMirroredMessages();
    });
  }

  async function loadMoreMirroredMessages() {
    if (isLoadingMoreCphoneMessages || !activeCharacterId) return;
    isLoadingMoreCphoneMessages = true;
    const renderVersion = cphoneConversationRenderVersion;

    const messagesContainer = document.getElementById('char-conversation-messages');
    const mainChar = state.chats[activeCharacterId];
    if (!mainChar) {
      isLoadingMoreCphoneMessages = false;
      return;
    }

    showLoader(messagesContainer, 'top');
    const oldScrollHeight = messagesContainer.scrollHeight;


    await new Promise(resolve => setTimeout(resolve, 500));
    if (renderVersion !== cphoneConversationRenderVersion) return;

    const totalMessages = mainChar.history.length;
    const renderWindow = state.globalSettings.chatRenderWindow || 50;
    const nextSliceEnd = totalMessages - cphoneRenderedCount;
    const nextSliceStart = Math.max(0, nextSliceEnd - renderWindow);

    const messagesToPrepend = mainChar.history.slice(nextSliceStart, nextSliceEnd);


    hideLoader(messagesContainer);

    if (messagesToPrepend.length === 0) {
      isLoadingMoreCphoneMessages = false;
      return;
    }


    for (const msg of messagesToPrepend.reverse()) {
      const mirroredMsg = {
        ...msg,
        rrItem: msg,
        role: msg.role === 'user' ? 'assistant' : 'user'
      };


      const tempChatObjectForRendering = {
        ...charMirrorRules(mainChar),
        id: 'temp_user_chat_mirror',
        isGroup: false,
        name: mainChar.name,
        settings: {
          ...mainChar.settings,
          myAvatar: mainChar.settings.aiAvatar,
          myAvatarFrame: mainChar.settings.aiAvatarFrame,
          aiAvatar: mainChar.settings.myAvatar,
          aiAvatarFrame: mainChar.settings.myAvatarFrame
        }
      };

      const messageEl = await createMessageElement(mirroredMsg, tempChatObjectForRendering);
      if (renderVersion !== cphoneConversationRenderVersion) return;
      if (messageEl) {
        messagesContainer.prepend(messageEl);
      }
    }

    cphoneRenderedCount += messagesToPrepend.length;


    const newScrollHeight = messagesContainer.scrollHeight;
    messagesContainer.scrollTop = newScrollHeight - oldScrollHeight;

    isLoadingMoreCphoneMessages = false;
  }

  async function loadMoreMyPhoneMessages() {
    if (isLoadingMoreMyPhoneMessages || !activeMyPhoneCharacterId) return;
    isLoadingMoreMyPhoneMessages = true;

    const messagesContainer = document.getElementById('myphone-conversation-messages');
    const char = state.chats[activeMyPhoneCharacterId];
    if (!char) {
      isLoadingMoreMyPhoneMessages = false;
      return;
    }

    // 只有在查看真实对话（index === -1）时才支持滚动加载
    if (myphoneActiveConversationIndex !== -1) {
      isLoadingMoreMyPhoneMessages = false;
      return;
    }

    showLoader(messagesContainer, 'top');
    const oldScrollHeight = messagesContainer.scrollHeight;

    await new Promise(resolve => setTimeout(resolve, 500));

    const totalMessages = char.history.filter(m => !m.isHidden).length;
    const renderWindow = state.globalSettings.chatRenderWindow || 50;
    const nextSliceEnd = totalMessages - myphoneRenderedCount;
    const nextSliceStart = Math.max(0, nextSliceEnd - renderWindow);

    const allVisibleMessages = char.history.filter(m => !m.isHidden);
    const messagesToPrepend = allVisibleMessages.slice(nextSliceStart, nextSliceEnd);

    hideLoader(messagesContainer);

    if (messagesToPrepend.length === 0) {
      isLoadingMoreMyPhoneMessages = false;
      return;
    }

    // 创建临时聊天对象用于渲染（角色视角）
    const tempChatObject = {
      ...myPhoneConversationRules(char, -1),
      id: 'temp_myphone_user_chat',
      isGroup: false,
      name: state.qzoneSettings.nickname || '我',
      settings: {
        ...char.settings,
        myAvatar: char.settings.myAvatar || defaultAvatar,
        myAvatarFrame: char.settings.myAvatarFrame || '',
        aiAvatar: char.settings.aiAvatar || defaultAvatar,
        aiAvatarFrame: char.settings.aiAvatarFrame || ''
      }
    };

    for (const msg of messagesToPrepend.reverse()) {
      const messageEl = await createMessageElement(msg, tempChatObject);
      if (messageEl) {
        messagesContainer.prepend(messageEl);
      }
    }

    myphoneRenderedCount += messagesToPrepend.length;

    const newScrollHeight = messagesContainer.scrollHeight;
    messagesContainer.scrollTop = newScrollHeight - oldScrollHeight;

    isLoadingMoreMyPhoneMessages = false;
  }

  function closeSimulatedTranscriptModal() {
    document.getElementById('char-qq-transcript-modal').classList.remove('visible');
  }
