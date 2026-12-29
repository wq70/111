// ============================================================
// chat-list.js
// 聊天列表模块：showScreen、switchToChatListView、renderChatList、
// createChatListItem、createChatGroupContainer、loadMoreChats、
// showChatListActions、appendLoadMoreChatsButton
// 从 script.js 第 4990~5150 + 9862~10275 + 28318~28356 行拆分
// ============================================================

  var isFavoritesSelectionMode = false;

  function showScreen(screenId) {
    // 检查是否从你画我猜屏幕离开
    const currentActiveScreen = document.querySelector('.screen.active');
    if (currentActiveScreen?.id === 'character-phone-screen' && screenId !== 'character-phone-screen') {
      window.leaveCPhoneQQ?.();
    }
    if (currentActiveScreen?.id === 'font-settings-screen' && screenId !== 'font-settings-screen' && !fontLeavingAllowed) {
      void leaveFontSettings(screenId);
      return;
    }
    if (currentActiveScreen && currentActiveScreen.id === 'draw-guess-screen' && screenId !== 'draw-guess-screen') {
      // 正在离开你画我猜屏幕
      if (drawGuessState.isActive && drawGuessState.partnerId && drawGuessState.history.length > 1) {
        // 有游戏记录，将其发送到聊天历史
        (async () => {
          try {
            const chat = state.chats[drawGuessState.partnerId];
            if (chat) {
              const userNickname = chat.settings.myNickname || '我';

              // 构建游戏记录摘要
              let gameRecord = `[系统提示：刚刚你们玩了你画我猜游戏。以下是游戏的对话记录]\n\n`;

              drawGuessState.history.forEach(msg => {
                gameRecord += `${msg.sender}: ${msg.content}\n`;
              });

              // 添加为灰色系统消息和隐藏调试层
              const gameLog = {
                role: 'system',
                content: gameRecord,
                timestamp: Date.now(),
                isHidden: true,
                isGrayNotice: true
              };

              chat.history.push(gameLog);
              await db.chats.put(chat);

              console.log(`[你画我猜记录] 已将游戏记录添加到 ${chat.name} 的聊天历史中`);
            }
          } catch (error) {
            console.error('[你画我猜记录] 保存游戏记录失败:', error);
          }
        })();
      }
    }

    // 离开聊天界面时停止聊天语音条TTS（通话TTS在独立播放器上，不受影响）
    if (currentActiveScreen && currentActiveScreen.id === 'chat-interface-screen' && screenId !== 'chat-interface-screen' && screenId !== 'voice-call-screen' && screenId !== 'video-call-screen') {
      if (typeof stopChatMessageTtsOnly === 'function') stopChatMessageTtsOnly();
      // 配合 chat-interface.js 中参考并改写自 yxlforever/YYY 的离屏资源释放：
      // https://github.com/yxlforever/YYY/commit/ece2d6bec633ced55c89af3871f96c97ebf3aa7e
      if (typeof window.disposeChatMessageDom === 'function') window.disposeChatMessageDom();
    }

    if (screenId === 'chat-list-screen') {
      renderChatList();
      switchToChatListView('messages-view');
      // 检查是否有购物车清空通知
      checkPendingCartNotifications();
    }
    if (screenId === 'api-settings-screen') {
      window.renderApiSettingsProxy();
      if (typeof window.applyCleanApiSettingsLayout === 'function') {
        window.applyCleanApiSettingsLayout(state.globalSettings.cleanApiSettings);
      }
    }
    if (screenId === 'wallpaper-screen') window.renderWallpaperScreenProxy();
    if (screenId === 'world-book-screen') window.renderWorldBookScreenProxy();
    if (screenId === 'x-social-screen') window.renderXSocialScreenProxy();
    if (screenId === 'douban-screen') renderDoubanScreen();
    if (screenId === 'online-app-screen' && typeof onlineChatManager !== 'undefined') {
      onlineChatManager.renderChatList();
      onlineChatManager.showView('online-app-list-view');
    }
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const screenToShow = document.getElementById(screenId);
    if (screenToShow) screenToShow.classList.add('active');
    if (screenId === 'chat-interface-screen') {
      window.updateListenTogetherIconProxy(state.activeChatId);
      // 从聊天设置或长期记忆返回时，重新渲染当前消息并定位到最新一条。
      if (['chat-settings-screen', 'long-term-memory-screen'].includes(currentActiveScreen?.id) && state.activeChatId) {
        renderChatInterface(state.activeChatId);
      } else if (['browser-screen', 'todo-list-screen', 'shopping-screen', 'cart-screen'].includes(currentActiveScreen?.id) && state.activeChatId) {
        renderChatInterface(state.activeChatId);
      }
      window.CharacterImageReferences?.showAssistantPhotoNotice(state.activeChatId);
    }
    if (screenId === 'font-settings-screen') {
      openFontSettings();
    }
    window.refreshAppearanceVariables?.();
  }
  window.updateListenTogetherIconProxy = () => { };

  function switchToChatListView(viewId) {
    const chatListScreen = document.getElementById('chat-list-screen');
    const views = {
      'messages-view': document.getElementById('messages-view'),
      'qzone-screen': document.getElementById('qzone-screen'),
      'favorites-view': document.getElementById('favorites-view'),
      'memories-view': document.getElementById('memories-view'),
      'npc-list-view': document.getElementById('npc-list-view')
    };
    const mainHeader = document.getElementById('main-chat-list-header');
    const mainBottomNav = document.getElementById('chat-list-bottom-nav');

    if (isFavoritesSelectionMode) {
      document.getElementById('favorites-edit-btn').click();
    }


    Object.values(views).forEach(v => v.classList.remove('active'));

    if (views[viewId]) {
      views[viewId].classList.add('active');
    }


    document.querySelectorAll('#chat-list-bottom-nav .nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.view === viewId);
    });


    if (viewId === 'messages-view') {
      mainHeader.style.display = 'flex';
      mainBottomNav.style.display = 'flex';
    } else {
      mainHeader.style.display = 'none';
      mainBottomNav.style.display = 'none';
    }


    if (viewId !== 'memories-view') {
      activeCountdownTimers.forEach(timerId => clearInterval(timerId));
      activeCountdownTimers = [];
    }


    switch (viewId) {
      case 'qzone-screen':
        updateUnreadIndicator(0);
        renderQzoneScreen();
        renderQzonePosts();
        break;
      case 'favorites-view':
        views['favorites-view'].style.backgroundColor = '#f9f9f9';
        renderFavoritesScreen();
        break;
      case 'messages-view':

        break;
      case 'npc-list-view':
        renderNpcListScreen();
        break;
    }
  }



  let chatListRenderCount = 0;




  // createChatGroupContainer 和 loadMoreChats 的旧版已删除
  // 保留下方的改进版（loadMoreChats 使用全局 sortedChatListItems，有防重复加载等）

  async function renderChatList() {
    const chatListEl = document.getElementById('chat-list');
    chatListEl.innerHTML = '';


    const allChats = Object.values(state.chats).filter(chat => {
      // 过滤掉联机好友（已迁移到独立的连接APP）
      if (chat.isOnlineFriend || chat.isGroupChat) return false;
      return true;
    }).sort((a, b) => {
      const pinDiff = (b.isPinned || false) - (a.isPinned || false);
      if (pinDiff !== 0) return pinDiff;
      return (b.history.slice(-1)[0]?.timestamp || 0) - (a.history.slice(-1)[0]?.timestamp || 0);
    });

    const allGroups = await db.qzoneGroups.toArray();

    if (allChats.length === 0) {
      chatListEl.innerHTML = '<p style="text-align:center; color: #8a8a8a; margin-top: 50px;">点击右上角 "+" 或群组图标添加聊天</p>';
      return;
    }

    allGroups.forEach(group => {
      const latestChatInGroup = allChats.find(chat => chat.groupId === group.id);
      group.latestTimestamp = latestChatInGroup ? (latestChatInGroup.history.slice(-1)[0]?.timestamp || 0) : 0;
    });
    allGroups.sort((a, b) => b.latestTimestamp - a.latestTimestamp);


    sortedChatListItems = [];
    const processedChatIds = new Set();


    allChats.forEach(chat => {
      if (chat.isPinned) {
        sortedChatListItems.push({
          type: 'chatItem',
          chat
        });
        processedChatIds.add(chat.id);
      }
    });


    allGroups.forEach(group => {

      const groupChats = allChats.filter(chat =>
        !chat.isPinned &&
        !chat.isGroup &&
        chat.groupId === group.id
      );


      if (groupChats.length > 0) {
        sortedChatListItems.push({
          type: 'groupHeader',
          group
        });

        groupChats.forEach(chat => {
          sortedChatListItems.push({
            type: 'chatItem',
            chat
          });
          processedChatIds.add(chat.id);
        });
      }
    });


    allChats.forEach(chat => {
      if (!processedChatIds.has(chat.id)) {
        sortedChatListItems.push({
          type: 'chatItem',
          chat
        });
        processedChatIds.add(chat.id);
      }
    });


    chatListRenderCount = 0;
    loadMoreChats();
  }




  function createChatGroupContainer(group) {
    const groupContainer = document.createElement('div');
    groupContainer.className = 'chat-group-container';
    groupContainer.innerHTML = `
                <div class="chat-group-header">
                    <span class="arrow">▼</span>
                    <span class="group-name">${group.name}</span>
                </div>
                <div class="chat-group-content"></div>
            `;
    return groupContainer;
  }

  function appendLoadMoreChatsButton(container, sortedItems) {
    const button = document.createElement('button');
    button.id = 'load-more-chats-btn';
    button.textContent = '加载更早的会话';
    button.className = 'load-more-btn';


    button.addEventListener('click', () => loadMoreChats(sortedItems), {
      once: true
    });

    container.prepend(button);
  }


  function loadMoreChats() {
    if (isLoadingMoreChats) return;

    const chatListEl = document.getElementById('chat-list');
    const scrollContainer = document.getElementById('messages-view');
    if (!chatListEl || !scrollContainer) return;
    if (chatListRenderCount >= sortedChatListItems.length) return;

    isLoadingMoreChats = true;


    const isInitialLoad = chatListRenderCount === 0;


    const renderContent = () => {
      hideLoader(chatListEl);

      const renderWindow = state.globalSettings.chatListRenderWindow || 30;
      const nextSliceStart = chatListRenderCount;
      const nextSliceEnd = chatListRenderCount + renderWindow;
      const itemsToAppend = sortedChatListItems.slice(nextSliceStart, nextSliceEnd);

      const fragment = document.createDocumentFragment();
      let currentGroupContent = chatListEl.querySelector('.chat-group-content:last-of-type');

      itemsToAppend.forEach(item => {
        if (item.type === 'groupHeader') {
          const groupContainer = createChatGroupContainer(item.group);
          fragment.appendChild(groupContainer);
          currentGroupContent = groupContainer.querySelector('.chat-group-content');
        } else if (item.type === 'chatItem') {
          const listItem = createChatListItem(item.chat);
          // 安全渲染：跳过渲染失败的项，防止一个错误导致整个列表崩溃
          if (!listItem) return;
          if (item.chat.groupId && currentGroupContent) {
            currentGroupContent.appendChild(listItem);
          } else {
            fragment.appendChild(listItem);
            if (!item.chat.groupId) currentGroupContent = null;
          }
        }
      });

      chatListEl.appendChild(fragment);
      chatListRenderCount += itemsToAppend.length;

      chatListEl.querySelectorAll('.chat-group-header:not([data-has-listener="true"])').forEach(header => {
        header.dataset.hasListener = "true";
        header.addEventListener('click', () => {
          header.classList.toggle('collapsed');
          header.nextElementSibling.classList.toggle('collapsed');
        });
      });

      isLoadingMoreChats = false;

      if (scrollContainer.scrollHeight <= scrollContainer.clientHeight && chatListRenderCount < sortedChatListItems.length) {
        loadMoreChats();
      }
    };


    if (isInitialLoad) {

      renderContent();
    } else {

      showLoader(chatListEl, 'bottom');
      setTimeout(renderContent, 500);
    }
  }

  function createChatListItem(chat) {

    try {
      let lastMsgObj = {};
      for (let index = chat.history.length - 1; index >= 0; index--) {
        if (!chat.history[index].isHidden) {
          lastMsgObj = chat.history[index];
          break;
        }
      }
      let lastMsgDisplay;

      if (!chat.isGroup && chat.relationship?.status === 'pending_user_approval') {
        lastMsgDisplay = `<span style="color: #ff8c00;">[好友申请] ${chat.relationship.applicationReason || '请求添加你为好友'}</span>`;
      } else if (!chat.isGroup && chat.relationship?.status === 'blocked_by_ai') {
        lastMsgDisplay = `<span style="color: #dc3545;">[你已被对方拉黑]</span>`;
      } else if (chat.isGroup) {
        if (lastMsgObj.type === 'pat_message') {
          lastMsgDisplay = `[系统消息] ${lastMsgObj.content}`;
        } else if (lastMsgObj.type === 'transfer') {
          lastMsgDisplay = '[转账]';
        } else if (lastMsgObj.type === 'ai_image' || lastMsgObj.type === 'user_photo' || lastMsgObj.type === 'naiimag' || lastMsgObj.type === 'googleimag' || lastMsgObj.type === 'openaiimag') {
          lastMsgDisplay = '[照片]';
        } else if (lastMsgObj.type === 'voice_message') {
          lastMsgDisplay = '[语音]';
        } else if (typeof lastMsgObj.content === 'string' && STICKER_REGEX.test(lastMsgObj.content)) {
          lastMsgDisplay = lastMsgObj.meaning ? `[表情: ${lastMsgObj.meaning}]` : '[表情]';
        } else if (Array.isArray(lastMsgObj.content)) {
          lastMsgDisplay = `[图片]`;
        } else {
          lastMsgDisplay = String(lastMsgObj.content || '...').substring(0, 20);
        }

        if (lastMsgObj.senderName && lastMsgObj.type !== 'pat_message') {
          const senderDisplayName = getDisplayNameInGroup(chat, lastMsgObj.senderName);
          lastMsgDisplay = `${senderDisplayName}: ${lastMsgDisplay}`;
        }
      } else {
        const statusText = chat.status?.text || '在线';
        lastMsgDisplay = `[${statusText}]`;
      }

      const item = document.createElement('div');
      item.className = 'chat-list-item';
      item.dataset.chatId = chat.id;
      if (chat.isPinned) {
        item.classList.add('pinned');
      }

      const avatar = chat.isGroup ? chat.settings.groupAvatar : chat.settings.aiAvatar;
      const avatarFrameSrc = chat.isGroup ? '' : (chat.settings.aiAvatarFrame || '');
      let avatarHtml;
      if (avatarFrameSrc) {
        avatarHtml = `<div class="avatar-with-frame"><img src="${avatar || defaultAvatar}" class="avatar-img"><img src="${avatarFrameSrc}" class="avatar-frame"></div>`;
      } else {
        avatarHtml = `<img src="${avatar || defaultAvatar}" class="avatar">`;
      }
      const hasFrameClass = avatarFrameSrc ? 'has-frame' : '';
      const avatarGroupHtml = `<div class="avatar-group ${hasFrameClass}">${avatarHtml}</div>`;

      item.innerHTML = `
            ${avatarGroupHtml}
            <div class="info">
                <div class="name-line">
                    <span class="name">${escapeHTML(!chat.isGroup && window.CharacterIdentity ? window.CharacterIdentity.display(chat.originalName, chat.id) : chat.name)}</span>
                    ${chat.isGroup ? '<span class="group-tag">群聊</span>' : ''}
                </div>
                <div class="last-msg" style="color: ${chat.isGroup ? 'var(--text-secondary)' : '#b5b5b5'}; font-style: italic;">${lastMsgDisplay}</div>
            </div>
            <div class="unread-count-wrapper">
                <span class="unread-count" style="display: none;">0</span>
            </div>
        `;

      const previewText = lastMsgObj.type === 'offline_text' && !lastMsgObj.content
        ? [lastMsgObj.dialogue, lastMsgObj.description].filter(Boolean).join(' ') : lastMsgObj.content;
      if (window.RuleViews && (chat.isGroup || !['pending_user_approval', 'blocked_by_ai'].includes(chat.relationship?.status)) &&
          (!lastMsgObj.type || ['text', 'offline_text', 'quote_reply'].includes(lastMsgObj.type)) &&
          typeof previewText === 'string' && !STICKER_REGEX.test(previewText)) {
        // 在完整正文上匹配，避免截取前 20 字后破坏卡片。未命中时保留原预览或在线状态。
        const preview = item.querySelector('.last-msg');
        if (chat.isGroup && lastMsgObj.senderName) {
          const body = document.createElement('span');
          body.textContent = String(lastMsgObj.content || '...').substring(0, 20);
          preview.replaceChildren(getDisplayNameInGroup(chat, lastMsgObj.senderName) + ': ', body);
          window.RuleViews.attach(body, chatMessageRuleConfig(chat, lastMsgObj, 'list', previewText));
        } else {
          window.RuleViews.attach(preview, chatMessageRuleConfig(chat, lastMsgObj, 'list', previewText));
        }
      }
      if (window.CharacterBond) window.CharacterBond.decorateChatListItem(item, chat);

      const unreadCount = chat.unreadCount || 0;
      const unreadEl = item.querySelector('.unread-count');
      if (unreadCount > 0) {
        unreadEl.textContent = unreadCount > 99 ? '99+' : unreadCount;
        unreadEl.style.display = 'inline-flex';
      } else {
        unreadEl.style.display = 'none';
      }

      const avatarGroupEl = item.querySelector('.avatar-group');
      if (avatarGroupEl) {
        avatarGroupEl.style.cursor = 'pointer';
        avatarGroupEl.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          const nameToPat = chat.isGroup ? chat.name : chat.originalName;
          handleUserPat(chat.id, nameToPat);
        });
      }

      // 点击聊天列表项进入聊天
      item.addEventListener('click', (e) => {
        if (e.target.closest('.rr-rich summary, .rr-rich a, .rr-rich button')) return;
        openChat(chat.id);
      });

      addLongPressListener(item, async (e) => {
        const action = await showChatListActions(chat);
        switch (action) {
          case 'pin':
            chat.isPinned = !chat.isPinned;
            await db.chats.put(chat);
            renderChatList();
            break;
          case 'copy':
            try {
              const copied = await copyPrivateChat(chat.id);
              state.chats[copied.id] = copied;
              renderChatList();
              showToast('已复制角色，备注为「副本」', 'success');
            } catch (error) {
              console.error('复制角色失败', error);
              showToast('复制角色失败，请重试。', 'error');
            }
            break;
          case 'delete':
            const deleteConfirmed = await showCustomConfirm('删除对话', `确定要删除与 "${chat.name}" 的整个对话吗？此操作不可撤销。`, {
              confirmButtonClass: 'btn-danger'
            });
            if (deleteConfirmed) {
              if (musicState.isActive && musicState.activeChatId === chat.id) {
                await endListenTogetherSession(false);
              }
              await db.transaction('rw', db.chats, db.imageReferences, async () => {
                await db.chats.delete(chat.id);
                await db.imageReferences.where('chatId').equals(chat.id).delete();
              });
              delete state.chats[chat.id];
              if (state.activeChatId === chat.id) state.activeChatId = null;
              renderChatList();
            }
            break;
          default:
            break;
        }
      });
      return item;

    } catch (error) {
      console.error(`渲染聊天项 [${chat.name || '未知'}] (ID: ${chat.id}) 时出错:`, error);
      
      // 安全渲染模式：返回错误占位符而不是 null，让用户知道哪个聊天项有问题
      if (state.globalSettings.safeRenderMode) {
        const errorItem = document.createElement('div');
        errorItem.className = 'chat-list-item chat-list-item-error';
        errorItem.dataset.chatId = chat.id;
        errorItem.innerHTML = `
          <div class="avatar-group">
            <div style="width: 50px; height: 50px; border-radius: 10px; background: #ffebee; display: flex; align-items: center; justify-content: center; color: #c62828; font-size: 20px;">⚠</div>
          </div>
          <div class="info">
            <div class="name-line">
              <span class="name" style="color: #c62828;">${chat.name || '未知聊天'}</span>
            </div>
            <div class="last-msg" style="color: #e57373; font-size: 11px;">渲染失败，点击尝试修复</div>
          </div>
        `;
        errorItem.addEventListener('click', async () => {
          if (confirm(`聊天项 "${chat.name}" 渲染失败。\n\n可能的原因：数据损坏或格式不兼容。\n\n是否尝试打开此聊天？（如果打开后仍有问题，可以在聊天设置中尝试修复）`)) {
            try {
              await openChat(chat.id);
            } catch (e) {
              alert('打开聊天失败：' + e.message);
            }
          }
        });
        return errorItem;
      }
      
      return null;
    }
  }



  async function copyPrivateChat(sourceId) {
    const id = `chat_${Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')}`;
    const tables = [db.chats, db.memories, db.callRecords, db.videoAttachments, db.imageReferences, db.generationPreferences];
    return db.transaction('rw', tables, async () => {
      // IndexedDB returns a detached record. Publish it to the list only after the transaction commits.
      const copied = await db.chats.get(sourceId);
      if (!copied || copied.isGroup || copied.isOnlineFriend || copied.isGroupChat) throw new Error('只能复制单聊角色。');

      copied.id = id;
      copied.originalName ||= copied.name;
      copied.name = '副本';
      copied.unreadCount = 0;
      copied.settings ||= {};
      if (!copied.settings.linkedWorldBookIds && copied.settings.linkedWorldBookId) {
        copied.settings.linkedWorldBookIds = [copied.settings.linkedWorldBookId];
        delete copied.settings.linkedWorldBookId;
      }
      if (copied.status) copied.status.isBusy = false;
      delete copied.apiHistory;
      delete copied.mailContactId;
      if (copied.relationship) delete copied.relationship.mailContactId;
      window.normalMemoryManager?.rebindCopiedSources(copied, sourceId);

      copied.history ||= [];
      const mediaIds = [...new Set(copied.history.map(message => message.video?.mediaId).filter(Boolean))];
      const mediaMap = new Map();
      const media = (await db.videoAttachments.bulkGet(mediaIds)).filter(Boolean).map((row, index) => {
        const mediaId = `${id}_video_${index}`;
        mediaMap.set(row.id, mediaId);
        return { ...row, id: mediaId, chatId: id };
      });
      for (const message of copied.history) {
        if (message.senderId === sourceId) message.senderId = id;
        if (message.quote?.senderId === sourceId) message.quote.senderId = id;
        const mediaId = mediaMap.get(message.video?.mediaId);
        if (mediaId) message.video.mediaId = mediaId;
      }

      const memories = await db.memories.where('chatId').equals(sourceId).toArray();
      for (const memory of memories) {
        delete memory.id;
        memory.chatId = id;
        if (memory.authorId === sourceId || (!memory.authorId && memory.type === 'ai_generated')) memory.authorId = id;
      }
      const calls = (await db.callRecords.where('chatId').equals(sourceId).toArray())
        .filter(call => call.status !== 'active');
      for (const call of calls) {
        delete call.id;
        call.chatId = id;
      }
      const references = (await db.imageReferences.where('chatId').equals(sourceId).toArray()).map(row => ({ ...row, chatId: id }));
      const preferences = (await db.generationPreferences.where('chatId').equals(sourceId).toArray())
        .map((row, index) => ({ ...row, id: `${id}_preference_${index}`, chatId: id }));

      if (media.length) await db.videoAttachments.bulkAdd(media);
      if (memories.length) await db.memories.bulkAdd(memories);
      if (calls.length) await db.callRecords.bulkAdd(calls);
      if (references.length) await db.imageReferences.bulkAdd(references);
      if (preferences.length) await db.generationPreferences.bulkAdd(preferences);
      await db.chats.add(copied);
      return copied;
    });
  }

  function showChatListActions(chat) {
    return new Promise(resolve => {
      const modal = document.getElementById('chat-list-actions-modal');
      const pinBtn = document.getElementById('chat-list-action-pin');
      const copyBtn = document.getElementById('chat-list-action-copy');
      const deleteBtn = document.getElementById('chat-list-action-delete');
      const cancelBtn = document.getElementById('chat-list-action-cancel');

      pinBtn.textContent = chat.isPinned ? '取消置顶' : '置顶聊天';
      copyBtn.hidden = !!(chat.isGroup || chat.isOnlineFriend || chat.isGroupChat);

      const finish = action => {
        modal.classList.remove('visible');
        resolve(action);
      };

      pinBtn.onclick = () => finish('pin');
      copyBtn.onclick = copyBtn.hidden ? null : () => finish('copy');
      deleteBtn.onclick = () => finish('delete');
      cancelBtn.onclick = () => finish(null);
      modal.classList.add('visible');
    });
  }

  // ========== 全局暴露 ==========
  window.renderChatList = renderChatList;
  window.loadMoreChats = loadMoreChats;
  window.switchToChatListView = switchToChatListView;
