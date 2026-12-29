// ============================================================
// qzone.js
// 来源：script.js 第 5156~5935 行 + 26917~26930 行 + 28677~28720 行
//       （DOMContentLoaded 内部）
// 功能：QQ空间动态系统 —— renderQzoneScreen、saveQzoneSettings、
//       createOrUpdatePostElement、renderQzonePosts、loadMoreQzonePosts、
//       openQzoneStickerPanel、closeQzoneStickerPanel、sendQzoneStickerComment、
//       openRepostModal、hideRepostModal、handleConfirmRepost、
//       displayFilteredFavorites、renderFavoritesScreen、resetCreatePostModal、
//       clearQzoneReplyContext、filterVisiblePostsForAI、
//       updateSinglePostInDOM、formatPostTimestamp
// ============================================================

(function () {
  // state 通过全局作用域访问（window.state，由 init-and-state.js 初始化）

  // 暴露到 window，供 init-event-bindingsB.js / init-features.js 跨文件访问
  window.qzonePostsRenderCount = window.qzonePostsRenderCount || 0;
  window.qzonePostsCache = window.qzonePostsCache || [];

  const QZONE_RENDER_WINDOW = 10;

  // qzoneStickerPanelState 在 init-and-state.js 中赋值 panelEl/gridEl
  // 这里先确保 window 上有该对象，供本模块函数使用
  if (!window.qzoneStickerPanelState) {
    window.qzoneStickerPanelState = {
      isOpen: false,
      activePostId: null,
      panelEl: null,
      gridEl: null
    };
  }
  const qzoneStickerPanelState = window.qzoneStickerPanelState;

  window.isLoadingMorePosts = window.isLoadingMorePosts || false;

  let repostTargetId = null;

  // ========== 来源：script.js 第 5151~5155 行 ==========
  function renderXSocialScreen() {
    console.log("渲染X社交页面");
  }
  window.renderXSocialScreenProxy = renderXSocialScreen;
  window.renderXSocialScreen = renderXSocialScreen;

  // ========== 来源：script.js 第 5156~5165 行 ==========

  function renderQzoneScreen() {
    if (state && state.qzoneSettings) {
      const settings = state.qzoneSettings;
      document.getElementById('qzone-nickname').textContent = settings.nickname;
      document.getElementById('qzone-avatar-img').src = settings.avatar;
      document.getElementById('qzone-banner-img').src = settings.banner;
    }
  }
  window.renderQzoneScreenProxy = renderQzoneScreen;

  async function saveQzoneSettings() {
    window.refreshAppearanceVariables?.();
    if (db && state.qzoneSettings) {
      await db.qzoneSettings.put(state.qzoneSettings);
    }
  }

  function formatPostTimestamp(timestamp) {
    if (!timestamp) return '';
    const now = new Date();
    const date = new Date(timestamp);
    const diffSeconds = Math.floor((now - date) / 1000);
    const diffMinutes = Math.floor(diffSeconds / 60);
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffMinutes < 1) return '刚刚';
    if (diffMinutes < 60) return `${diffMinutes}分钟前`;
    if (diffHours < 24) return `${diffHours}小时前`;
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    if (now.getFullYear() === year) {
      return `${month}-${day} ${hours}:${minutes}`;
    } else {
      return `${year}-${month}-${day} ${hours}:${minutes}`;
    }
  }



















  // 动态、转发语和每条评论各有自己的来源。只写入规则设置，避免覆盖弹窗期间新增的评论。
  function attachPostRules(postEl, post) {
    const rules = window.RuleViews;
    if (!rules) return;
    function bind(node, item, text, view, path = '', checkComment = null) {
      if (!node || !text || STICKER_REGEX.test(text)) return;
      const author = view === 'comment' ? item.commenterId : item.authorId;
      if (view === 'comment') node.addEventListener('click', event => {
        if (event.target.closest('summary, a, button')) event.stopPropagation();
      });
      rules.attach(node, {
        view, item, text, phone: 'ephone', chatId: author || 'global', settings: true,
        role: author === 'user' ? 'user' : author ? 'assistant' : undefined,
        save: async () => {
          const changes = { [path + 'rrOrigin']: item.rrOrigin, [path + 'rrMode']: item.rrMode };
          await db.transaction('rw', db.qzonePosts, async () => {
            const fresh = await db.qzonePosts.get(post.id);
            if (!fresh || (checkComment && !checkComment(fresh))) {
              throw new Error('这条内容已变动，请重新打开。');
            }
            await db.qzonePosts.update(post.id, changes);
          });
        },
        refresh: () => updateSinglePostInDOM(post.id)
      });
    }
    const repost = post.type === 'repost';
    if (repost) bind(postEl.querySelector(':scope > .post-content'), post, post.repostComment, 'post');
    const main = repost ? post.originalPost : post;
    const text = main.type === 'shuoshuo' ? main.content : main.publicText || main.content;
    bind(postEl.querySelector('.post-main-content > .post-content'), main, text, 'post', repost ? 'originalPost.' : '');
    let legacyIndex = 0;
    for (const [index, comment] of (post.comments || []).entries()) {
      const target = postEl.querySelector('[data-rr-comment="' + index + '"]');
      if (typeof comment === 'string') {
        // 旧版字符串不带作者，保持原始存储格式。旧评论的顺序独立于可删除的新版评论。
        const n = legacyIndex++;
        const item = post.rrLegacyComments?.['c' + n] || {};
        bind(target, item, comment, 'comment', 'rrLegacyComments.c' + n + '.',
          fresh => fresh.comments?.filter(value => typeof value === 'string')[n] === comment);
      } else if (comment?.text) {
        bind(target, comment, comment.text, 'comment', 'comments.' + index + '.', fresh => {
          const current = fresh.comments?.[index];
          return current && current.timestamp === comment.timestamp && current.text === comment.text &&
            current.commenterId === comment.commenterId;
        });
      }
    }
  }

  async function createOrUpdatePostElement(post) {
    const existingPostContainer = document.querySelector(`.qzone-post-container[data-post-id="${post.id}"]`);
    const isUpdating = !!existingPostContainer;

    const postContainer = isUpdating ? existingPostContainer : document.createElement('div');
    if (!isUpdating) {
      postContainer.className = 'qzone-post-container';
      postContainer.dataset.postId = post.id;
    }

    const postEl = isUpdating ? postContainer.querySelector('.qzone-post-item') : document.createElement('div');
    if (!isUpdating) {
      postEl.className = 'qzone-post-item';
    }

    let authorAvatar = '',
      authorNickname = '',
      commentAvatar = state.qzoneSettings.avatar;


    if (post.authorId === 'user') {
      authorAvatar = state.qzoneSettings.avatar;
      authorNickname = state.qzoneSettings.nickname;
    } else if (state.chats[post.authorId]) {
      const authorChat = state.chats[post.authorId];
      authorAvatar = authorChat.settings.aiAvatar || defaultAvatar;
      authorNickname = window.CharacterIdentity.display(authorChat.originalName, authorChat.id);
    } else if (String(post.authorId).startsWith('npc_')) {

      const npcId = parseInt(String(post.authorId).replace('npc_', ''));
      if (!isNaN(npcId)) {
        const npc = await db.npcs.get(npcId);
        if (npc) {
          authorAvatar = npc.avatar || defaultGroupMemberAvatar;
          authorNickname = npc.name;
        } else {
          authorNickname = post.authorOriginalName || '未知NPC';
          authorAvatar = defaultGroupMemberAvatar;
        }
      }
    } else {

      authorNickname = getDisplayNameByOriginalName(post.authorOriginalName);
      authorAvatar = defaultAvatar;
    }


    function renderOriginalPostContent(targetPost) {
      let innerContentHtml = '';
      const publicTextHtml = targetPost.publicText ? `<div class="post-content">${parseMarkdown(targetPost.publicText).replace(/\n/g, '<br>')}</div>` : '';

      if (targetPost.type === 'shuoshuo') {
        innerContentHtml = `<div class="post-content" style="margin-bottom: 10px;">${parseMarkdown(targetPost.content).replace(/\n/g, '<br>')}</div>`;
      } else if (targetPost.type === 'ai_video' && window.VideoGeneration) {
        innerContentHtml = (publicTextHtml || (targetPost.content ? '<div class="post-content">' + parseMarkdown(targetPost.content) + '</div>' : '')) + window.VideoGeneration.card(targetPost.videoJob);
      } else if (targetPost.type === 'image_post' && targetPost.imageUrl) {

        innerContentHtml = publicTextHtml ? `${publicTextHtml}<div style="margin-top:10px;"><img src="${targetPost.imageUrl}" class="chat-image"></div>` : `<img src="${targetPost.imageUrl}" class="chat-image">`;
      } else if (targetPost.type === 'text_image') {

        const postImageUrl = state.globalSettings.enableAiDrawing && targetPost.image_prompt ? getPollinationsImageUrl(targetPost.image_prompt) : 'https://i.postimg.cc/KYr2qRCK/1.jpg';
        innerContentHtml = publicTextHtml ? `${publicTextHtml}<div style="margin-top:10px;"><img src="${postImageUrl}" class="chat-image" style="cursor: pointer;" data-hidden-text="${targetPost.hiddenContent}"></div>` : `<img src="${postImageUrl}" class="chat-image" style="cursor: pointer;" data-hidden-text="${targetPost.hiddenContent}">`;
      } else if (targetPost.type === 'naiimag' || targetPost.type === 'googleimag' || targetPost.type === 'openaiimag') {

        const imageUrls = targetPost.imageUrls || (targetPost.imageUrl ? [targetPost.imageUrl] : []);

        if (imageUrls.length > 0) {
          const imageCount = imageUrls.length;
          let imagesHtml = '';

          // 使用统一的多图布局（包括单张图片）
          imagesHtml = `<div class="post-images-grid grid-${imageCount}">`;
          imageUrls.forEach((url, index) => {
            imagesHtml += `<img src="${escapeHTML(url || '')}" class="naiimag-image" alt="图片${index + 1}" loading="lazy" onerror="this.src='https://i.postimg.cc/KYr2qRCK/1.jpg'; this.alt='图片加载失败';">`;
          });
          imagesHtml += '</div>';

          innerContentHtml = publicTextHtml ? `${publicTextHtml}${imagesHtml}` : imagesHtml;
        }
      }
      // 兜底：未知类型但有 content 或 publicText 时，显示文字内容
      if (!innerContentHtml) {
        const fallbackText = targetPost.content || targetPost.publicText || '';
        if (fallbackText) {
          innerContentHtml = `<div class="post-content" style="margin-bottom: 10px;">${parseMarkdown(fallbackText).replace(/\n/g, '<br>')}</div>`;
        }
      }
      return innerContentHtml;
    }

    let mainContentHtml;

    if (post.type === 'repost') {
      const repostCommentHtml = post.repostComment ? `<div class="post-content">${post.repostComment.replace(/\n/g, '<br>')}</div>` : '';
      let originalAuthorAvatar = defaultAvatar;
      let originalAuthorNickname = '原作者';
      if (post.originalPost.authorId === 'user') {
        originalAuthorAvatar = state.qzoneSettings.avatar;
        originalAuthorNickname = state.qzoneSettings.nickname;
      } else {
        const originalAuthorChat = state.chats[post.originalPost.authorId];
        if (originalAuthorChat) {
          originalAuthorAvatar = originalAuthorChat.settings.aiAvatar || defaultAvatar;
        }
        originalAuthorNickname = getDisplayNameByOriginalName(post.originalPost.authorOriginalName, post.originalPost.authorId);
      }
      mainContentHtml = `
                    ${repostCommentHtml}
                    <div class="reposted-content-wrapper">
                        <div class="post-header">
                            <img src="${originalAuthorAvatar}" class="post-avatar">
                            <div class="post-info">
                                <span class="post-nickname">@${originalAuthorNickname}</span>
                                <span class="post-timestamp">${formatPostTimestamp(post.originalPost.timestamp)}</span>
                            </div>
                        </div>
                        <div class="post-main-content">${renderOriginalPostContent(post.originalPost)}</div>
                    </div>
                `;
    } else {
      mainContentHtml = `<div class="post-main-content">${renderOriginalPostContent(post)}</div>`;
    }

    let likesHtml = '';
    if (window.CharacterIdentity.likeLabels(post).length > 0) {
      const displayLikes = window.CharacterIdentity.likeLabels(post).map(escapeHTML).join('、');
      likesHtml = `<div class="post-likes-section"><svg class="like-icon" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg><span>${displayLikes} 觉得很赞</span></div>`;
    }


    let commentsHtml = '';
    if (post.comments && post.comments.length > 0) {
      commentsHtml = '<div class="post-comments-container">';
      post.comments.forEach((comment, index) => {

        if (typeof comment === 'object' && comment !== null && comment.commenterName) {
          const commenterOriginalName = comment.commenterName;

          const commenterDisplayName = window.CharacterIdentity.commentDisplay(comment);

          let innerCommentContent;
          if (STICKER_REGEX.test(comment.text)) {
            innerCommentContent = `<img src="${comment.text}" class="comment-sticker" alt="sticker">`;
          } else {
            innerCommentContent = '<span data-rr-comment="' + index + '">' + parseMarkdown(comment.text) + '</span>';
          }

          let commentLineHtml = '';

          if (comment.replyTo) {
            const repliedToDisplayName = getDisplayNameByOriginalName(comment.replyTo, comment.replyToId);
            commentLineHtml = `<span class="commenter-name">${commenterDisplayName}</span> 回复 <span class="commenter-name">${repliedToDisplayName}</span>: ${innerCommentContent}`;
          } else {
            commentLineHtml = `<span class="commenter-name">${commenterDisplayName}</span>: ${innerCommentContent}`;
          }

          commentsHtml += `<div class="comment-item" data-post-id="${post.id}" data-comment-index="${index}" data-commenter-id="${escapeHTML(String(comment.commenterId || ''))}" data-commenter-original-name="${escapeHTML(commenterOriginalName)}" data-commenter-display-name="${escapeHTML(commenterDisplayName)}">
                                            <div class="comment-text">${commentLineHtml}</div>
                                            <span class="comment-delete-btn" data-comment-index="${index}">×</span>
                                         </div>`;

        } else {

          commentsHtml += `<div class="legacy-comment-item">
                                            <span class="comment-text" data-rr-comment="${index}">${String(comment?.text ?? comment)}</span>
                                         </div>`;
        }
      });
      commentsHtml += '</div>';
    }


    const userOriginalName = state.qzoneSettings.nickname;
    const isLikedByUser = window.CharacterIdentity.likedBy(post, 'user');
    const isFavoritedByUser = state.favoritedPostIds && state.favoritedPostIds.has(post.id);

    let repostIconHtml = '';
    if (post.type !== 'repost') {
      repostIconHtml = `
                    <span class="action-icon repost">
                        <svg viewBox="0 0 24 24"><path d="M17 2.1l4 4-4 4 M3 11.5v-3a4 4 0 0 1 4-4h13 M7 21.9l-4-4 4-4 M21 12.5v3a4 4 0 0 1-4 4H4"></path></svg>
                    </span>`;
    }

    postEl.innerHTML = `
                <div class="post-header">
                    <img src="${authorAvatar}" class="post-avatar" data-author-id="${post.authorId}">
                    <div class="post-info">
                        <span class="post-nickname">${authorNickname}</span>
                        <span class="post-timestamp">${formatPostTimestamp(post.timestamp)}</span>
                    </div>
                    <div class="post-actions-btn" title="更多操作">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                        <circle cx="5" cy="12" r="2"></circle>
                        <circle cx="12" cy="12" r="2"></circle>
                        <circle cx="19" cy="12" r="2"></circle>
                      </svg>
                    </div>
                </div>
                ${mainContentHtml}
                <div class="post-feedback-icons">
                    ${repostIconHtml}
                    <span class="action-icon like ${isLikedByUser ? 'active' : ''}"><svg viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg></span>
                    <span class="action-icon favorite ${isFavoritedByUser ? 'active' : ''}"><svg viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"></path></svg></span>
                </div>
                ${likesHtml}
                ${commentsHtml}
                <div class="post-footer">
                    <div class="comment-section">
                        <img src="${commentAvatar}" class="comment-avatar">
                        <input type="text" class="comment-input" placeholder="友善的评论是交流的起点">
                        <button class="comment-sticker-btn">
        <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="10"></circle>
            <path d="M8 14 Q 12 16 16 14"></path>
            <line x1="9" y1="9" x2="9.01" y2="9"></line>
            <line x1="15" y1="9" x2="15.01" y2="9"></line>
        </svg>
        </button>
                        <div class="at-mention-popup"></div>
                    </div>
                    <button class="comment-send-btn">发送</button>
                </div>
            `;

    attachPostRules(postEl, post);
    if (!isUpdating) {
      const deleteAction = document.createElement('div');
      deleteAction.className = 'qzone-post-delete-action';
      deleteAction.innerHTML = '<span>删除</span>';
      postContainer.appendChild(postEl);
      postContainer.appendChild(deleteAction);
    }

    return postContainer;
  }


  async function updateSinglePostInDOM(postId) {
    const postData = await db.qzonePosts.get(postId);
    if (!postData) {

      const postContainer = document.querySelector(`.qzone-post-container[data-post-id="${postId}"]`);
      if (postContainer) {
        postContainer.remove();
      }
      return;
    }


    const cacheIndex = window.qzonePostsCache.findIndex(p => p.id === postId);
    if (cacheIndex > -1) {
      window.qzonePostsCache[cacheIndex] = postData;
    }


    const favorites = await db.favorites.where('type').equals('qzone_post').toArray();
    state.favoritedPostIds = new Set(favorites.map(fav => fav.content.id));


    await createOrUpdatePostElement(postData);
  }





  async function renderQzonePosts() {
    const postsListEl = document.getElementById('qzone-posts-list');
    if (!postsListEl) return;

    const [postsFromDb, favorites] = await Promise.all([
      db.qzonePosts.orderBy('timestamp').reverse().filter(post => !post.isDeleted).toArray(),
      db.favorites.where('type').equals('qzone_post').toArray()
    ]);
    window.qzonePostsCache = postsFromDb;
    state.favoritedPostIds = new Set(favorites.map(fav => fav.content.id));

    postsListEl.innerHTML = '';
    window.qzonePostsRenderCount = 0;

    if (window.qzonePostsCache.length === 0) {
      postsListEl.innerHTML = '<p style="text-align:center; color: var(--text-secondary); padding: 30px 0;">这里空空如也，快来发布第一条说说吧！</p>';
      return;
    }


    loadMoreQzonePosts();
  }




  async function loadMoreQzonePosts() {
    if (window.isLoadingMorePosts) return;
    window.isLoadingMorePosts = true;

    const postsListEl = document.getElementById('qzone-posts-list');
    if (!postsListEl) {
      window.isLoadingMorePosts = false;
      return;
    }

    showLoader(postsListEl, 'bottom');


    setTimeout(async () => {
      hideLoader(postsListEl);

      const nextSliceStart = window.qzonePostsRenderCount;
      const nextSliceEnd = window.qzonePostsRenderCount + QZONE_RENDER_WINDOW;
      const postsToAppend = window.qzonePostsCache.slice(nextSliceStart, nextSliceEnd);

      const fragment = document.createDocumentFragment();
      for (const post of postsToAppend) {
        const postElement = await createOrUpdatePostElement(post);
        fragment.appendChild(postElement);
      }
      postsListEl.appendChild(fragment);

      window.qzonePostsRenderCount += postsToAppend.length;

      window.isLoadingMorePosts = false;
    }, 500);
  }



  function openQzoneStickerPanel(postId, buttonElement) {
    const panel = qzoneStickerPanelState.panelEl;
    const grid = qzoneStickerPanelState.gridEl;


    grid.innerHTML = '';
    if (state.userStickers.length === 0) {
      grid.innerHTML = '<p style="text-align:center; color: var(--text-secondary); grid-column: 1 / -1; padding-top: 20px;">请先在聊天界面的<br>表情面板中添加表情包</p>';
    } else {
      state.userStickers.forEach(sticker => {
        const item = document.createElement('div');
        item.className = 'sticker-item';
        item.style.backgroundImage = `url(${sticker.url})`;
        item.title = sticker.name;
        grid.appendChild(item);
      });
    }




    const btnRect = buttonElement.getBoundingClientRect();
    const phoneScreenRect = document.getElementById('phone-screen').getBoundingClientRect();

    panel.style.display = 'flex';
    const panelRect = panel.getBoundingClientRect();
    const panelHeight = panelRect.height;
    const panelWidth = panelRect.width;


    panel.style.top = `${btnRect.top - panelHeight - 5 - phoneScreenRect.top}px`;


    const desiredLeftPosition = btnRect.left - phoneScreenRect.left;


    if (desiredLeftPosition + panelWidth > phoneScreenRect.width) {

      panel.style.left = 'auto';
      panel.style.right = '5px';
    } else {

      panel.style.left = `${desiredLeftPosition}px`;
      panel.style.right = 'auto';
    }




    qzoneStickerPanelState.isOpen = true;
    qzoneStickerPanelState.activePostId = postId;
  }



  function closeQzoneStickerPanel() {

    if (qzoneStickerPanelState.isOpen) {

      qzoneStickerPanelState.panelEl.style.display = 'none';


      qzoneStickerPanelState.isOpen = false;
      qzoneStickerPanelState.activePostId = null;
    }
  }







  // 动态通知是隐藏的聊天记录，不经过提示词模板替换。用户称呼与 {{user_nickname}} 一致。
  function formatNotice(chat, notice, viewer = chat) {
    const nickname = chat.settings?.myNickname || '我';
    const { kind, postId, summary, text } = notice;
    if (kind === 'post') {
      return `[系统提示：${nickname}刚刚发布了一条动态(ID: ${postId})，内容摘要是：“${summary}”。${notice.instruction || '请结合人设、世界观和最近聊天内容评论。'}]`;
    }

    let owner = '';
    if (notice.authorId === 'user') {
      owner = `${nickname}发布的`;
    } else if (notice.authorId && notice.authorId === viewer.id) {
      owner = '你的';
    } else if (notice.authorId || notice.authorName) {
      const author = state.chats[notice.authorId];
      const name = author ? window.CharacterIdentity.display(author.originalName, author.id) : notice.authorName;
      if (name) owner = `${name}发布的`;
    }
    if (kind === 'panel') {
      return `[系统提示：'${nickname}' 在${owner}动态(ID: ${postId}, 内容摘要: "${summary}")下发送了一个表情评论，意思是："${text}"。请你对此作出回应。]`;
    }
    const post = `${owner}动态“${summary}”`;
    const action = kind === 'sticker' ? `在${post}下，发送了一个表情评论，意思是：“${text}”`
      : kind === 'reply' ? `在${post}下，回复了'${notice.replyName}'的评论，内容是：“${text}”`
      : `评论了${post}，内容是：“${text}”`;
    return `[系统提示：用户'${nickname}'刚刚${action}。请你对此作出回应。]`;
  }

  function noticeMessage(chat, notice) {
    return { role: 'system', isHidden: true, timestamp: Date.now(), qzoneNotice: notice, content: formatNotice(chat, notice) };
  }

  function commentSummary(post, panel) {
    return (post.publicText || post.content || (panel ? '[图片动态]' : '')).substring(0, 30);
  }

  async function notifyComment(post, comment, sticker, panel = false) {
    const kind = panel ? 'panel' : sticker ? 'sticker' : comment.replyTo ? 'reply' : 'comment';
    const notice = {
      kind, postId: post.id, authorId: post.authorId, authorName: post.authorOriginalName,
      commentTimestamp: comment.timestamp, summary: commentSummary(post, panel),
      replyName: kind === 'reply' ? window.CharacterIdentity.display(comment.replyTo, comment.replyToId) : undefined,
      text: sticker ? sticker.name : comment.text
    };
    for (const id of window.CharacterIdentity.notificationIds(post, comment)) {
      const chat = state.chats[id];
      if (!chat || chat.isGroup) continue;
      chat.history.push(noticeMessage(chat, notice));
      await db.chats.put(chat);
    }
  }

  // 只识别旧版程序写入的完整通知，不能替换用户正文、动态摘要或其他事件里的“你”。
  function legacyNotice(content) {
    if (typeof content !== 'string' || !content.startsWith('[系统提示：')) return null;
    const post = content.match(/^\[系统提示：[\s\S]*?刚刚发布了一条动态\(ID: (\d+)\)，内容摘要是：“([\s\S]*)”。(请结合人设、世界观和最近聊天内容评论。|请你【结合自己的角色设定、世界观和你们的最近聊天内容】，对这条动态发表一条自然的评论。)\]$/);
    if (post) return { kind: 'post', postId: Number(post[1]), summary: post[2], instruction: post[3] };
    if (!content.endsWith('。请你对此作出回应。]')) return null;
    const panel = content.match(/^\[系统提示：'([\s\S]*?)' 在你的动态\(ID: (\d+), 内容摘要: "([\s\S]{0,30})"\)下发送了一个表情评论，意思是："([\s\S]*)"。请你对此作出回应。\]$/);
    if (panel) return { kind: 'panel', user: panel[1], postId: Number(panel[2]), summary: panel[3], text: panel[4] };
    const match = content.match(/^\[系统提示：用户'([\s\S]*?)'刚刚(在|评论了)你的动态“([\s\S]{0,30})”(下，回复了'([\s\S]*?)'的评论，内容是|下，发送了一个表情评论，意思是|，内容是)：“([\s\S]*)”。请你对此作出回应。\]$/);
    if (!match) return null;
    const kind = match[2] === '评论了' ? 'comment' : match[5] !== undefined ? 'reply' : 'sticker';
    return { kind, user: match[1], summary: match[3], replyName: match[5], text: match[6] };
  }

  function matchesComment(notice, comment, post, chat) {
    if (!comment || typeof comment !== 'object') return false;
    if (comment.commenterId ? comment.commenterId !== 'user' : comment.commenterName !== notice.user) return false;
    // 除帖子作者外，只有被回复者应当收到这条通知。
    if (post.authorId !== chat.id) {
      if (comment.replyToId ? comment.replyToId !== chat.id : !comment.replyTo ||
          ![chat.name, chat.originalName, ...(chat.nameHistory || [])].includes(comment.replyTo)) return false;
    }
    if (notice.kind === 'reply') {
      const replyName = window.CharacterIdentity.display(comment.replyTo, comment.replyToId);
      const previousNames = state.chats[comment.replyToId]?.nameHistory || [];
      if (![comment.replyTo, replyName, ...previousNames].includes(notice.replyName)) return false;
    } else if (notice.kind === 'comment' && (comment.replyTo || comment.replyToId)) return false;
    if (notice.kind === 'panel' || notice.kind === 'sticker') {
      return (comment.meaning || state.userStickers.find(s => s.url === comment.text)?.name) === notice.text;
    }
    return comment.text === notice.text;
  }

  // 旧文字通知没有动态编号。只在需要时扫描一次，逐条核对，摘要相同且无法区分时不猜作者。
  async function recoverAuthors(chat, pending) {
    const matches = new Map(pending.map(notice => [notice, []]));
    const visit = post => {
      for (const notice of pending) {
        if (notice.postId != null && notice.postId !== post.id) continue;
        if (commentSummary(post, notice.kind === 'panel') !== notice.summary) continue;
        if (notice.postId == null && !post.comments?.some(comment => matchesComment(notice, comment, post, chat))) continue;
        matches.get(notice).push({ postId: post.id, authorId: post.authorId, authorName: post.authorOriginalName });
      }
    };
    try {
      if (pending.some(notice => notice.postId == null)) {
        await db.qzonePosts.each(visit);
      } else {
        const ids = [...new Set(pending.map(notice => notice.postId))];
        for (const post of await db.qzonePosts.bulkGet(ids)) if (post) visit(post);
      }
    } catch (error) {
      console.warn('旧动态通知无法核对作者，保留原内容并省略归属。', error);
      return;
    }
    for (const [notice, candidates] of matches) {
      if (candidates.length === 1) Object.assign(notice, candidates[0]);
    }
  }

  // 只在内存中记住已经核实的身份，昵称每轮重新读取。原聊天记录不变。
  const resolvedLegacy = new WeakMap();

  function readNotice(message) {
    if (!message?.isHidden || message.role !== 'system') return null;
    if (message.qzoneNotice) return message.qzoneNotice;
    const cached = resolvedLegacy.get(message);
    return cached && cached.content === message.content ? cached.notice : legacyNotice(message.content);
  }

  async function forHistory(chat, history, viewer = chat) {
    if (!chat || chat.isGroup) return history;
    const notices = new Map();
    const pending = [];
    for (const message of history) {
      const notice = readNotice(message);
      if (!notice) continue;
      if (!message.qzoneNotice && !notice.authorId && notice.kind !== 'post') {
        // 普通评论只通知原作者，回复和表情还可能通知另一个角色。
        if (notice.kind === 'comment') notice.authorId = chat.id;
        else pending.push(notice);
      }
      notices.set(message, notice);
    }
    if (!notices.size) return history;
    if (pending.length) await recoverAuthors(chat, pending);
    return history.map(message => {
      const notice = notices.get(message);
      if (!notice) return message;
      if (!message.qzoneNotice && notice.authorId) resolvedLegacy.set(message, { content: message.content, notice });
      return { ...message, content: formatNotice(chat, notice, viewer) };
    });
  }

  async function removeCommentNotice(post, comment) {
    for (const id of window.CharacterIdentity.notificationIds(post, comment)) {
      const chat = state.chats[id];
      if (!chat) continue;
      // 新旧记录可能同文。先找带有明确动态编号和评论时间的新通知。
      let index = chat.history.findIndex(message => {
        const notice = message.qzoneNotice;
        return message.isHidden && message.role === 'system' && notice && notice.kind !== 'post' &&
          notice.postId === post.id && notice.commentTimestamp === comment.timestamp;
      });
      if (index < 0) {
        const candidates = [];
        chat.history.forEach((message, i) => {
          if (message.qzoneNotice || message.timestamp < comment.timestamp) return;
          const old = readNotice(message);
          if (!old || old.kind === 'post' || (old.postId != null && old.postId !== post.id)) return;
          if (old.summary === commentSummary(post, old.kind === 'panel') && matchesComment(old, comment, post, chat)) {
            candidates.push(i);
          }
        });
        if (candidates.length !== 1) continue;
        index = candidates[0];
      }
      chat.history.splice(index, 1);
      await db.chats.put(chat);
    }
  }

  function belongsToPost(message, postId) {
    return readNotice(message)?.postId === postId;
  }

  window.QzoneNotices = { noticeMessage, notifyComment, removeCommentNotice, belongsToPost, forHistory };

  async function sendQzoneStickerComment(postId, sticker) {
    if (!sticker || !sticker.url) return;

    const post = await db.qzonePosts.get(postId);
    if (!post) {
      console.error("sendQzoneStickerComment: 找不到帖子:", postId);
      return;
    }

    if (!post.comments) {
      post.comments = [];
    }

    const newComment = {
      rrOrigin: 'user',
      commenterId: 'user',
      commenterName: state.qzoneSettings.nickname,
      text: sticker.url,
      meaning: sticker.name,
      timestamp: Date.now(),
      replyTo: currentQzoneReplyContext?.postId === postId ? currentQzoneReplyContext.replyToName : null,
      replyToId: currentQzoneReplyContext?.postId === postId ? currentQzoneReplyContext.replyToId : null
    };

    post.comments.push(newComment);

    await db.qzonePosts.update(postId, {
      comments: post.comments
    });

    closeQzoneStickerPanel();
    await renderQzonePosts();

    await notifyComment(post, newComment, sticker, true);
  }

  function openRepostModal(postId) {
    repostTargetId = postId;
    document.getElementById('repost-comment-input').value = '';
    document.getElementById('repost-modal').classList.add('visible');
  }


  function hideRepostModal() {
    document.getElementById('repost-modal').classList.remove('visible');
    repostTargetId = null;
  }


  async function handleConfirmRepost() {
    if (!repostTargetId) return;

    const comment = document.getElementById('repost-comment-input').value.trim();
    const originalPost = await db.qzonePosts.get(repostTargetId);

    if (!originalPost) {
      alert("错误：找不到要转发的原始动态。");
      hideRepostModal();
      return;
    }

    const newPost = {
      rrOrigin: 'user',
      type: 'repost',
      timestamp: Date.now(),
      authorId: 'user',
      repostComment: comment,
      originalPost: originalPost,
      visibleGroupIds: null
    };

    await db.qzonePosts.add(newPost);
    hideRepostModal();
    await renderQzonePosts();
    alert('转发成功！');
  }





  const favoriteString = value => typeof value === 'string' ? value : '';
  const favoriteText = value => escapeHTML(favoriteString(value));

  function favoriteImageUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    if (/^data:image\/[\w.+-]+[;,]/i.test(value)) return value;
    try {
      const url = new URL(value, document.baseURI);
      return url.protocol === 'https:' || url.protocol === 'http:' ? value : '';
    } catch {
      return '';
    }
  }

  function getFavoriteAuthor(item) {
    const { content, favoriteAuthor } = item;
    if (favoriteAuthor && typeof favoriteAuthor.name === 'string' && typeof favoriteAuthor.source === 'string') {
      return { name: favoriteAuthor.name, source: favoriteAuthor.source, avatar: favoriteImageUrl(favoriteAuthor.avatar) || defaultAvatar };
    }
    const getChat = id => typeof id === 'string' && Object.hasOwn(state.chats, id) ? state.chats[id] : null;

    if (item.type === 'chat_message') {
      const chat = getChat(item.chatId);
      const source = chat ? `来自与 ${chat.name} 的聊天` : '来自聊天';
      if (content.role === 'user') {
        const name = chat?.isGroup ? (chat.settings.myNickname || '我') : '我';
        return { name, source, avatar: chat?.settings.myAvatar || (chat?.isGroup ? defaultMyGroupAvatar : defaultAvatar) };
      }
      if (chat?.isGroup) {
        const member = window.CharacterIdentity.member(chat, content);
        return { name: content.senderName || member?.name || '群成员', source, avatar: member?.avatar || defaultGroupMemberAvatar };
      }
      return { name: chat?.name || favoriteString(content.senderName) || '聊天消息', source, avatar: chat?.settings.aiAvatar || defaultAvatar };
    }

    if (item.type === 'qzone_post') {
      const source = '来自动态';
      if (content.authorId === 'user') return { name: state.qzoneSettings.nickname, source, avatar: state.qzoneSettings.avatar };
      const chat = getChat(content.authorId);
      const name = chat ? window.CharacterIdentity.display(content.authorOriginalName, content.authorId) : favoriteString(content.authorOriginalName) || '未知用户';
      return { name, source, avatar: chat?.settings.aiAvatar || defaultAvatar };
    }

    const name = favoriteString(content.characterName) || '角色';
    const type = { char_diary: '日记', char_browser_article: '浏览记录', char_memo: '备忘录' }[item.type];
    return { name, source: type ? `来自 ${name} 的${type}` : '', avatar: getChat(content.characterId)?.settings.aiAvatar || defaultAvatar };
  }

  function favoriteImage(value, alt = '收藏图片') {
    const url = favoriteImageUrl(value);
    return url ? `<img src="${escapeHTML(url)}" class="chat-image" alt="${alt}" loading="lazy">` : '';
  }

  function renderFavoriteChatContent(card, item) {
    const message = item.content;
    const content = card.querySelector('.fav-card-content');
    const imageParts = Array.isArray(message.content) ? message.content.filter(part => part?.type === 'image_url') : [];
    const imageUrls = imageParts.length ? imageParts.map(part => part.image_url?.url) : [message.imageUrl];
    const images = imageUrls.map(url => favoriteImage(url)).join('');
    if (images) content.insertAdjacentHTML('beforeend', images);

    if (message.type === 'voice_message' && /^data:audio\/[\w.+-]+[;,]/i.test(favoriteString(message.audioData))) {
      const player = document.createElement('audio');
      player.controls = true;
      player.preload = 'none';
      player.src = message.audioData;
      content.appendChild(player);
    }

    if (message.type === 'video_message' && message.video?.mediaId) {
      const player = document.createElement('video');
      player.controls = true;
      player.playsInline = true;
      player.preload = 'none';
      const poster = favoriteImageUrl(message.video.poster);
      if (poster) player.poster = poster;
      void window.FavoritesTransfer.videoSource(item).then(src => {
        if (src) {
          player.src = src;
          content.appendChild(player);
        } else {
          content.append('（原视频已找不到）');
        }
      }).catch(error => console.error('读取收藏视频失败', error));
    }
  }

  function displayFilteredFavorites(items) {
    const listEl = document.getElementById('favorites-list');
    listEl.innerHTML = '';

    if (items.length === 0) {
      const searchTerm = document.getElementById('favorites-search-input').value;
      const message = searchTerm ? '未找到相关收藏' : '你的收藏夹是空的，<br>快去动态或聊天中收藏喜欢的内容吧！';
      listEl.innerHTML = `<p style="text-align:center; color: var(--text-secondary); padding: 50px 0;">${message}</p>`;
      return;
    }

    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'favorite-item-card';
      card.dataset.favid = item.id;

      const author = getFavoriteAuthor(item);
      const headerHtml = `<img src="${escapeHTML(favoriteImageUrl(author.avatar) || defaultAvatar)}" class="avatar" alt=""><div class="info"><div class="name">${favoriteText(author.name)}</div></div>`;
      let contentHtml = '', footerHtml = '';

      if (item.type === 'qzone_post') {
        const post = item.content;
        const publicTextHtml = post.publicText ? `<div class="post-content">${favoriteText(post.publicText).replace(/\n/g, '<br>')}</div>` : '';
        if (post.type === 'shuoshuo') {
          contentHtml = `<div class="post-content">${favoriteText(post.content).replace(/\n/g, '<br>')}</div>`;
        } else if (post.type === 'text_image') {
          const postImageUrl = state.globalSettings.enableAiDrawing && typeof post.image_prompt === 'string' && post.image_prompt
            ? getPollinationsImageUrl(post.image_prompt) : 'https://i.postimg.cc/KYr2qRCK/1.jpg';
          contentHtml = `${publicTextHtml}<img src="${escapeHTML(postImageUrl)}" class="chat-image" style="cursor: pointer;" alt="收藏图片" data-hidden-text="${favoriteText(post.hiddenContent)}">`;
        } else {
          const images = Array.isArray(post.imageUrls) && post.imageUrls.length ? post.imageUrls : [post.imageUrl];
          contentHtml = `${publicTextHtml}${images.map(url => favoriteImage(url)).join('')}`;
        }




        let likesHtml = '';

        const likeLabels = window.CharacterIdentity.likeLabels({
          likes: Array.isArray(post.likes) ? post.likes.filter(name => typeof name === 'string') : [],
          likeActors: Array.isArray(post.likeActors) ? post.likeActors.filter(actor => typeof actor?.name === 'string') : []
        });
        if (likeLabels.length > 0) {

          likesHtml = `
                            <div class="post-likes-section">
                                <svg class="like-icon" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>
                                <span>${likeLabels.map(favoriteText).join('、')} 觉得很赞</span>
                            </div>`;
        }



        let commentsHtml = '';
        if (Array.isArray(post.comments) && post.comments.length > 0) {
          commentsHtml = '<div class="post-comments-container">';
          post.comments.forEach((comment, index) => {

            if (typeof comment?.commenterName === 'string' && comment.commenterName) {

              const commenterOriginalName = comment.commenterName;
              const commenterDisplayName = window.CharacterIdentity.commentDisplay(comment);

              let innerCommentContent;
              if (STICKER_REGEX.test(favoriteString(comment.text)) && favoriteImageUrl(comment.text)) {
                innerCommentContent = `<img src="${favoriteText(comment.text)}" class="comment-sticker" alt="sticker">`;
              } else {
                innerCommentContent = favoriteText(comment.text);
              }

              let commentLineHtml = '';
              if (typeof comment.replyTo === 'string' && comment.replyTo) {
                const repliedToDisplayName = getDisplayNameByOriginalName(comment.replyTo, favoriteString(comment.replyToId));
                commentLineHtml = `<span class="commenter-name">${favoriteText(commenterDisplayName)}</span> 回复 <span class="commenter-name">${favoriteText(repliedToDisplayName)}</span>: ${innerCommentContent}`;
              } else {
                commentLineHtml = `<span class="commenter-name">${favoriteText(commenterDisplayName)}</span>: ${innerCommentContent}`;
              }

              const postId = typeof post.id === 'number' ? String(post.id) : favoriteString(post.id);
              commentsHtml += `<div class="comment-item" data-post-id="${escapeHTML(postId)}" data-comment-index="${index}" data-commenter-id="${favoriteText(comment.commenterId)}" data-commenter-original-name="${favoriteText(commenterOriginalName)}" data-commenter-display-name="${favoriteText(commenterDisplayName)}">
                                        <div class="comment-text">${commentLineHtml}</div>
                                        <span class="comment-delete-btn" data-comment-index="${index}">×</span>
                                     </div>`;

            } else {


              commentsHtml += `<div class="legacy-comment-item">
                                        <span class="comment-text">${favoriteText(comment)}</span>
                                     </div>`;
            }
          });
          commentsHtml += '</div>';
        }



        footerHtml = `${likesHtml}${commentsHtml}`;



      } else if (item.type === 'chat_message') {
        const msg = item.content;
        const sticker = STICKER_REGEX.test(favoriteString(msg.content)) && favoriteImageUrl(msg.content);
        if (sticker) {
          contentHtml = `<img src="${escapeHTML(sticker)}" class="sticker-image" alt="收藏表情" style="max-width: 80px; max-height: 80px;">`;
        } else {
          const text = Array.isArray(msg.content) ? msg.content.map(part => favoriteString(part?.text)).filter(Boolean).join('\n') : favoriteString(msg.content);
          contentHtml = favoriteText(text || msg.video?.name).replace(/\n/g, '<br>');
        }
      } else if (item.type === 'char_diary') {
        const diary = item.content;
        const formattedContent = parseMarkdown(favoriteText(diary.content)).replace(/\n/g, '<br>');
        contentHtml = `
                <span class="diary-title">${favoriteText(diary.title)}</span>
                <div class="fav-card-content-full">${formattedContent}</div>
            `;
      } else if (item.type === 'char_browser_article') {
        const article = item.content;
        contentHtml = `
            <span class="diary-title">${favoriteText(article.title)}</span>
            <div class="memo-content-preview">${favoriteText(article.content).replace(/\n/g, '<br>')}</div>
        `;
      } else if (item.type === 'char_memo') {
        const memo = item.content;
        contentHtml = `
        <span class="memo-title">${favoriteText(memo.title)}</span>
        <div class="memo-content-preview">${favoriteText(memo.content).replace(/\n/g, '<br>')}</div>
    `;
      }


      card.innerHTML = `
                    <div class="fav-card-header">${headerHtml}<div class="source">${favoriteText(author.source)}</div></div>
                    <div class="fav-card-content">${contentHtml}</div>
                    ${footerHtml}`;

      listEl.appendChild(card);
      if (item.type === 'chat_message') renderFavoriteChatContent(card, item);
    }
  }




  async function renderFavoritesScreen() {

    allFavoriteItems = await db.favorites.orderBy('timestamp').reverse().toArray();


    const searchInput = document.getElementById('favorites-search-input');
    const clearBtn = document.getElementById('favorites-search-clear-btn');
    searchInput.value = '';
    clearBtn.style.display = 'none';


    displayFilteredFavorites(allFavoriteItems);
  }



  function resetCreatePostModal() {
    document.getElementById('post-public-text').value = '';
    document.getElementById('post-image-preview').src = '';
    document.getElementById('post-image-description').value = '';
    document.getElementById('post-image-preview-container').classList.remove('visible');
    document.getElementById('post-image-desc-group').style.display = 'none';
    document.getElementById('post-local-image-input').value = '';
    document.getElementById('post-hidden-text').value = '';
    document.getElementById('switch-to-image-mode').click();
  }

  // ========== 来源：script.js 第 26917~26930 行 ==========

  function clearQzoneReplyContext(postContainer) {
    currentQzoneReplyContext = null;
    if (postContainer) {

      const input = postContainer.querySelector('.comment-input');
      if (input) {
        input.placeholder = '友善的评论是交流的起点';
      }
    }
  }

  // ========== 来源：script.js 第 28677~28720 行 ==========

  function filterVisiblePostsForAI(allPosts, viewerChat) {
    if (!viewerChat || !viewerChat.id) return [];

    const viewerGroupId = viewerChat.groupId;
    const viewerId = viewerChat.id;

    return allPosts.filter(post => {

      if (post.authorId === 'user') {
        if (post.visibleGroupIds && post.visibleGroupIds.length > 0) {
          return viewerGroupId && post.visibleGroupIds.includes(viewerGroupId);
        }
        return true;
      }




      if (String(post.authorId).startsWith('npc_')) {

        if (Array.isArray(post.visibleTo)) {
          return post.visibleTo.includes(viewerId);
        }

        return false;
      }




      const authorChat = state.chats[post.authorId];
      if (!authorChat) {
        return false;
      }
      const authorGroupId = authorChat.groupId;

      const inSameGroup = authorGroupId && viewerGroupId && authorGroupId === viewerGroupId;
      const bothUnGrouped = !authorGroupId && !viewerGroupId;

      return inSameGroup || bothUnGrouped;
    });
  }

  // ========== 全局暴露（供 script.js 中其他模块调用） ==========

  window.renderQzoneScreen = renderQzoneScreen;
  window.saveQzoneSettings = saveQzoneSettings;
  window.formatPostTimestamp = formatPostTimestamp;
  window.createOrUpdatePostElement = createOrUpdatePostElement;
  window.updateSinglePostInDOM = updateSinglePostInDOM;
  window.renderQzonePosts = renderQzonePosts;
  window.loadMoreQzonePosts = loadMoreQzonePosts;
  window.openQzoneStickerPanel = openQzoneStickerPanel;
  window.closeQzoneStickerPanel = closeQzoneStickerPanel;
  window.sendQzoneStickerComment = sendQzoneStickerComment;
  window.openRepostModal = openRepostModal;
  window.hideRepostModal = hideRepostModal;
  window.handleConfirmRepost = handleConfirmRepost;
  window.displayFilteredFavorites = displayFilteredFavorites;
  window.getFavoriteAuthor = getFavoriteAuthor;
  window.renderFavoritesScreen = renderFavoritesScreen;
  window.resetCreatePostModal = resetCreatePostModal;
  window.clearQzoneReplyContext = clearQzoneReplyContext;
  window.filterVisiblePostsForAI = filterVisiblePostsForAI;
  window.openClearPostsSelectorModal = openClearPostsSelectorModal;
  window.handleConfirmClearPosts = handleConfirmClearPosts;

  // ========== 清空动态选择器 ==========

  async function openClearPostsSelectorModal() {
    const modal = document.getElementById('clear-posts-modal');
    const listEl = document.getElementById('clear-posts-list');
    listEl.innerHTML = '';

    const options = [];

    options.push({
      text: '清空所有动态 (危险)',
      value: 'all',
      isDanger: true
    });

    const myNickname = state.qzoneSettings.nickname || '我';
    options.push({
      text: `仅清空 ${myNickname} 的动态 (用户)`,
      value: 'user'
    });

    Object.values(state.chats).forEach(chat => {
      if (!chat.isGroup) {
        options.push({
          text: `仅清空 ${chat.name} 的动态 (角色)`,
          value: chat.id
        });
      }
    });

    try {
      const npcs = await db.npcs.toArray();
      if (npcs.length > 0) {
        options.push({
          isSeparator: true,
          text: 'NPC 列表'
        });
        npcs.forEach(npc => {
          options.push({
            text: `仅清空 ${npc.name} 的动态 (NPC)`,
            value: `npc_${npc.id}`
          });
        });
      }
    } catch (e) {
      console.error("加载NPC列表失败:", e);
    }

    options.forEach(opt => {
      if (opt.isSeparator) {
        const separator = document.createElement('div');
        separator.textContent = opt.text;
        separator.style.cssText = `
                padding: 10px 18px 5px;
                font-size: 13px;
                font-weight: 500;
                color: var(--text-secondary);
                background-color: #f0f2f5;
                border-top: 1px solid var(--border-color);
                border-bottom: 1px solid var(--border-color);
                margin-top: 5px;
            `;
        listEl.appendChild(separator);
        return;
      }

      const item = document.createElement('div');
      item.className = 'clear-posts-item';
      if (opt.isDanger) {
        item.classList.add('danger-option');
      }
      item.dataset.targetId = opt.value;
      item.innerHTML = `
            <div class="checkbox"></div>
            <span class="name">${opt.text}</span>
        `;
      listEl.appendChild(item);
    });

    modal.classList.add('visible');
  }

  async function handleConfirmClearPosts() {
    const selectedItems = document.querySelectorAll('#clear-posts-list .clear-posts-item.selected');
    if (selectedItems.length === 0) {
      alert("请至少选择一个要清空的范围。");
      return;
    }

    const targetIds = Array.from(selectedItems).map(item => item.dataset.targetId);

    let targetNames = [];
    if (targetIds.includes('all')) {
      targetNames.push('所有动态');
    } else {
      if (targetIds.includes('user')) {
        targetNames.push(`"${state.qzoneSettings.nickname}"`);
      }
      targetIds.forEach(id => {
        const character = state.chats[id];
        if (character) {
          targetNames.push(`"${character.name}"`);
        }
      });
    }
    const confirmMessage = `此操作将永久删除 ${targetNames.join('、 ')} 的所有动态，且无法恢复！`;

    const confirmed = await showCustomConfirm(
      '确认清空动态？',
      confirmMessage, {
      confirmButtonClass: 'btn-danger',
      confirmText: '确认清空'
    });

    if (!confirmed) return;

    try {
      if (targetIds.includes('all')) {
        await db.qzonePosts.clear();
      } else {
        await db.qzonePosts.where('authorId').anyOf(targetIds).delete();
      }

      window.qzonePostsCache = await db.qzonePosts.orderBy('timestamp').reverse().toArray();
      window.qzonePostsRenderCount = 0;
      await renderQzonePosts();

      document.getElementById('clear-posts-modal').classList.remove('visible');
      await showCustomAlert('操作成功', '选定范围内的动态已被清空。');

    } catch (error) {
      console.error("清空动态时出错:", error);
      await showCustomAlert('操作失败', `清空动态时发生错误: ${error.message}`);
    }
  }

})();
