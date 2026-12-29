// ============================================================
// reading-room.js
// 来源：script.js 第 52560~53310 行（DOMContentLoaded 内部）
// 功能：阅读室 —— openReadingRoom、initReadingSession、closeReadingRoom、
//       renderReadingRoom、showNextPage、showPrevPage、importBook、
//       decodeTextFile、handleBookFileUpload、handlePageJump、
//       saveReadingProgress、openBookLibrary、renderBookLibrary、
//       loadBookFromLibrary、addGreenRiverToShelf、removeGreenRiverFromShelf、
//       deleteBookFromLibrary、processImportedText、makeDraggable、
//       minimizeReadingRoom、restoreReadingRoom、debounce、
//       prepareReadingRequest、updateReadingContextOnScroll
// ============================================================

(function () {
  // state 和 db 通过全局作用域访问（window.state/window.db，由 init-and-state.js 初始化）

  // ========== 闭包变量 ==========

  const readingState = {};
  let renderedPage;
  let lastRequestOrder = 0;

  function getReadingDisplaySettings(chatFontSize) {
    const defaults = { fontSize: Number(chatFontSize) || 13, lineHeight: 1.8, theme: 'default', spoilerProtection: true, spoilerPrompt: true };
    try {
      return { ...defaults, ...JSON.parse(localStorage.getItem('reading-display-settings') || '{}') };
    } catch (_) {
      return defaults;
    }
  }

  function applyReadingDisplaySettings(contentEl, settings) {
    contentEl.style.fontSize = `${Math.min(24, Math.max(12, Number(settings.fontSize) || 13))}px`;
    contentEl.style.lineHeight = String(Math.min(2.2, Math.max(1.4, Number(settings.lineHeight) || 1.8)));
    contentEl.classList.remove('reading-theme-paper', 'reading-theme-white', 'reading-theme-dark');
    if (settings.theme && settings.theme !== 'default') contentEl.classList.add(`reading-theme-${settings.theme}`);
  }

  // ========== 来源：script.js 第 52560~53310 行 ==========

  function openReadingRoom() {
    if (!state.activeChatId) return;
    const chatId = state.activeChatId;
    const overlay = document.getElementById('reading-overlay');
    const windowEl = document.getElementById('reading-window');
    const restoreBtn = document.getElementById('reading-restore-btn');

    const session = readingState[chatId];


    if (session && session.isActive) {
      overlay.style.display = 'flex';
      if (session.isMinimized) {
        restoreReadingRoom();
      } else if (renderedPage?.session !== session) {
        renderReadingRoom(chatId);
      }
      updateReadingContextOnScroll();
      return;
    }


    initReadingSession(chatId);
    renderReadingRoom(chatId);


    overlay.style.display = 'flex';
    windowEl.classList.remove('minimized');
    restoreBtn.style.display = 'none';




    const phoneScreen = document.getElementById('phone-screen');
    const windowRect = windowEl.getBoundingClientRect();


    const top = (phoneScreen.clientHeight - windowRect.height) / 2;
    const left = (phoneScreen.clientWidth - windowRect.width) / 2;


    windowEl.style.top = `${top}px`;
    windowEl.style.left = `${left}px`;
    windowEl.style.transform = '';
    updateReadingContextOnScroll();
  }


  function initReadingSession(chatId) {
    readingState[chatId] = {
      isActive: true,
      isMinimized: false,
      title: '未选择书籍',
      contentLines: [],
      currentPage: 0,
      totalPages: 0,
      linesPerPage: 15,
      structuredPages: [],
      isStructuredStory: false,
      currentChapterTitle: '',
      annotations: { notes: [] },
      page: null
    };
  }

  function buildStructuredReadingPages(chapters, targetChars = 1100) {
    const pages = [];
    (chapters || []).forEach((chapter, chapterIndex) => {
      const normalized = window.GreenRiverStoryEngine
        ? window.GreenRiverStoryEngine.ensureChapter(chapter, chapterIndex)
        : chapter;
      const commentMap = window.GreenRiverStoryEngine ? window.GreenRiverStoryEngine.paragraphCommentMap(normalized) : new Map();
      const titleUnit = { type: 'title', chapterId: normalized.id, chapterTitle: normalized.title, text: normalized.title };
      const units = (normalized.paragraphs || []).map(paragraph => ({
        type: 'paragraph', chapterId: normalized.id, chapterTitle: normalized.title, paragraphId: paragraph.id, text: paragraph.text,
        comments: commentMap.get(paragraph.id) || []
      }));
      let currentPage = [titleUnit];
      let currentSize = 80;
      units.forEach(unit => {
        const unitSize = Math.max(20, unit.text.length);
        if (currentPage.length > 1 && currentSize + unitSize > targetChars) {
          pages.push(currentPage);
          currentPage = [];
          currentSize = 0;
        }
        currentPage.push(unit);
        currentSize += unitSize;
      });
      if (currentPage.length) pages.push(currentPage);
    });
    return pages;
  }


  function closeReadingRoom() {
    const chatId = state.activeChatId;
    if (!chatId || !readingState[chatId] || !readingState[chatId].isActive) return;


    updateReadingContextOnScroll();
    window.ReadingMemory?.leave(chatId, readingState[chatId].activeBookId);
    document.getElementById('reading-overlay').style.display = 'none';
    document.getElementById('reading-restore-btn').style.display = 'none';
    document.getElementById('reading-window').classList.remove('minimized');


    readingState[chatId].isActive = false;
    document.getElementById('reading-notes-modal').classList.remove('visible');
    console.log("读书会话已关闭。");
  }





  function getReadingPage(session, number) {
    const start = number * session.linesPerPage;
    const units = session.isStructuredStory
      ? session.structuredPages[number] || []
      : session.contentLines.slice(start, start + session.linesPerPage).map(text => ({ text }));
    const separator = session.isStructuredStory ? '\n\n' : '\n';
    return { ...ReadingPage.create(units, separator), number, separator };
  }

  // 回忆时重新定位原文，和实际阅读页共用分页规则。不要拿整章简介、段评或私人笔记替代正文。
  function readingLayout(book) {
    const isStructuredStory = Boolean(book.linkedStoryId && Array.isArray(book.structuredChapters));
    const structuredPages = isStructuredStory ? buildStructuredReadingPages(book.structuredChapters) : [];
    const contentLines = isStructuredStory ? [] : (book.content || '').split(/\r\n?|\n/).map(line => line.replace(/ +/g, ' '));
    const linesPerPage = 15;
    const totalPages = Math.max(1, isStructuredStory ? structuredPages.length : Math.ceil(contentLines.length / linesPerPage));
    return { isStructuredStory, structuredPages, contentLines, linesPerPage, totalPages };
  }
  window.readingBookPages = book => {
    const layout = readingLayout(book);
    return { ...layout, page: number => getReadingPage(layout, number) };
  };

  function renderReadingRoom(chatId) {
    const session = readingState[chatId];
    if (!session) return;

    const contentEl = document.getElementById('reading-content');
    applyReadingDisplaySettings(contentEl, getReadingDisplaySettings(state.chats[chatId]?.settings?.fontSize));

    const titleEl = document.getElementById('reading-title');
    const pageIndicator = document.getElementById('page-indicator');
    const prevBtn = document.getElementById('prev-page-btn');
    const nextBtn = document.getElementById('next-page-btn');

    titleEl.textContent = session.title;

    const page = getReadingPage(session, session.currentPage);
    const previous = session.page;
    const samePage = previous?.number === session.currentPage && previous.key === page.key;
    session.page = { ...page, seen: samePage ? previous.seen : [] };
    renderedPage = { chatId, session };
    const oldScroll = samePage ? previous.scrollTop ?? contentEl.scrollTop : 0;
    session.currentChapterTitle = page.sources[0]?.chapterTitle || '';
    contentEl.replaceChildren();
    if (!page.sources.length) {
      contentEl.innerHTML = '<p style="text-align:center; padding-top:50px; color:#888;">点击"导入"按钮，<br>从本地.txt文件或网络URL加载书籍内容。</p>';
    }
    page.sources.forEach((unit, index) => {
      const source = document.createElement('span');
      source.className = 'reading-source';
      source.dataset.start = unit.start;
      if (!session.isStructuredStory) {
        if (index) contentEl.append(page.separator);
        contentEl.append(source);
        return;
      }
      const paragraph = document.createElement(unit.type === 'title' ? 'h3' : 'p');
      paragraph.className = unit.type === 'title' ? 'reading-chapter-heading' : 'reading-structured-paragraph';
      paragraph.append(source);
      if (unit.type === 'paragraph' && unit.comments?.length) {
        const button = document.createElement('button');
        button.className = 'reading-comment-button';
        button.textContent = `💬 ${unit.comments.length}`;
        button.title = '查看段评';
        button.onclick = () => showCustomAlert('段评', unit.comments.map(comment => `${comment.name || '读者'}：${comment.content || ''}`).join('\n\n'));
        paragraph.append(button);
      }
      contentEl.append(paragraph);
    });
    renderReadingMarks(session);
    contentEl.scrollTop = oldScroll;
    updateReadingContextOnScroll();

    pageIndicator.textContent = session.totalPages > 0
      ? `${session.currentPage + 1} / ${session.totalPages}${session.currentChapterTitle ? ` · ${session.currentChapterTitle}` : ''}`
      : '0 / 0';
    prevBtn.disabled = session.currentPage === 0;
    nextBtn.disabled = session.currentPage >= session.totalPages - 1;
  }

  // showNextPage 旧版（同步版，无 notifyAiOfPageTurn）已删除
  // 保留下方的 async 版本

  async function showPrevPage() {
    const chatId = state.activeChatId;
    const session = readingState[chatId];
    if (session && session.currentPage > 0) {
      await goToReadingPage(chatId, session.currentPage - 1);
      if (typeof notifyAiOfPageTurn === 'function') await notifyAiOfPageTurn(chatId, session);
    }
  }


  function importBook() {

    document.getElementById('book-upload-input').click();
  }

  async function decodeTextFile(arrayBuffer) {
    const uint8array = new Uint8Array(arrayBuffer);


    if (uint8array.length >= 3 && uint8array[0] === 0xEF && uint8array[1] === 0xBB && uint8array[2] === 0xBF) {
      console.log("检测到 UTF-8 BOM，使用 UTF-8 解码。");
      return new TextDecoder('utf-8').decode(uint8array);
    }
    if (uint8array.length >= 2 && uint8array[0] === 0xFF && uint8array[1] === 0xFE) {
      console.log("检测到 UTF-16 LE BOM，使用 UTF-16 LE 解码。");
      return new TextDecoder('utf-16le').decode(uint8array);
    }
    if (uint8array.length >= 2 && uint8array[0] === 0xFE && uint8array[1] === 0xFF) {
      console.log("检测到 UTF-16 BE BOM，使用 UTF-16 BE 解码。");
      return new TextDecoder('utf-16be').decode(uint8array);
    }


    try {
      console.log("未检测到BOM，尝试使用 UTF-8 解码...");

      const decoded = new TextDecoder('utf-8', {
        fatal: true
      }).decode(uint8array);
      console.log("UTF-8 解码成功。");
      return decoded;
    } catch (e) {
      console.log("UTF-8 解码失败，将尝试 GBK (ANSI) 解码...");

      try {
        const decoded = new TextDecoder('gbk').decode(uint8array);
        console.log("GBK 解码成功。");
        return decoded;
      } catch (err) {
        console.error("所有解码尝试均失败:", err);

        throw new Error("无法识别的文件编码。请尝试将文件转换为 UTF-8 格式后重新导入。");
      }
    }
  }

  function cleanImportedBookTitle(value) {
    return String(value || '')
      .replace(/^\uFEFF/, '')
      .replace(/\.txt$/i, '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim();
  }

  function isTemporaryBookFilename(title) {
    const normalized = cleanImportedBookTitle(title)
      .replace(/^[{(]|[})]$/g, '')
      .replace(/\s*\(\d+\)$/, '');

    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(normalized)
      || /^[0-9a-f]{32}$/i.test(normalized);
  }

  function inferBookTitleFromText(textContent) {
    const lines = String(textContent || '')
      .replace(/^\uFEFF/, '')
      .split(/\r\n?|\n/)
      .slice(0, 20)
      .map(line => line.trim())
      .filter(Boolean);

    for (const line of lines) {
      const labeledTitle = line.match(/^(?:【\s*)?(?:书名|小说名|作品名|标题)(?:\s*】)?\s*[：:]\s*(.+)$/i);
      if (labeledTitle) return cleanImportedBookTitle(labeledTitle[1]).replace(/^《|》$/g, '').trim();

      const bracketedTitle = line.match(/^《([^》]{1,80})》(?:\s|$)/);
      if (bracketedTitle) return cleanImportedBookTitle(bracketedTitle[1]);
    }

    const firstLine = lines[0] || '';
    const looksLikeMetadata = /^(?:作者|简介|内容简介|文案|版权|来源|网址|URL)\s*[：:]/i.test(firstLine);
    const looksLikeChapter = /^(?:第\s*[0-9一二三四五六七八九十百千万零〇两]+\s*[章节卷回部篇]|chapter\s+\d+)/i.test(firstLine);
    const looksLikeSeparator = /^[-_=*#·]{3,}$/.test(firstLine);
    const looksLikeUrl = /^(?:https?:\/\/|www\.)/i.test(firstLine);

    if (firstLine.length <= 80 && !looksLikeMetadata && !looksLikeChapter && !looksLikeSeparator && !looksLikeUrl) {
      return cleanImportedBookTitle(firstLine).replace(/^《|》$/g, '').trim();
    }

    return '';
  }

  async function resolveImportedBookTitle(fileName, textContent) {
    const fileTitle = cleanImportedBookTitle(fileName);
    if (fileTitle && !isTemporaryBookFilename(fileTitle)) return fileTitle;

    const inferredTitle = inferBookTitleFromText(textContent);
    if (inferredTitle) return inferredTitle;

    const enteredTitle = await showCustomPrompt(
      '填写书名',
      '文件选择器没有提供原始书名，请输入这本书的名称。',
      ''
    );
    if (enteredTitle === null) return null;

    const cleanedTitle = cleanImportedBookTitle(enteredTitle);
    if (!cleanedTitle) {
      await showCustomAlert('无法导入', '书名不能为空。');
      return null;
    }
    return cleanedTitle;
  }

  async function handleBookFileUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    const chatId = state.activeChatId;

    try {

      const arrayBuffer = await file.arrayBuffer();

      const textContent = await decodeTextFile(arrayBuffer);

      const title = await resolveImportedBookTitle(file.name, textContent);
      if (!title) return;

      const newBookId = await db.readingLibrary.add({
        title: title,
        content: textContent,
        lastOpened: Date.now()
      });

      if (state.activeChatId === chatId) await loadBookFromLibrary(newBookId);
      if (document.getElementById('reading-library-modal').classList.contains('visible')) {
        renderBookLibrary();
      }
    } catch (error) {

      console.error("导入书籍失败:", error);
      await showCustomAlert("导入失败", error.message);
    } finally {
      event.target.value = null;
    }
  }
  async function handlePageJump() {
    const chatId = state.activeChatId;
    if (!chatId) return;
    const session = readingState[chatId];
    if (!session || session.totalPages <= 1) return;
    const bookId = session.activeBookId;

    const targetPageStr = await showCustomPrompt(
      '页面跳转',
      `请输入想跳转的页码 (1 - ${session.totalPages})`,
      session.currentPage + 1
    );

    if (targetPageStr === null) return;

    const targetPage = parseInt(targetPageStr);

    if (isNaN(targetPage) || targetPage < 1 || targetPage > session.totalPages) {
      alert("请输入一个有效的页码！");
      return;
    }

    if (state.activeChatId === chatId && readingState[chatId] === session && session.activeBookId === bookId) {
      await goToReadingPage(chatId, targetPage - 1);
    }
  }

  function goToReadingPage(chatId, page) {
    const session = readingState[chatId];
    updateReadingContextOnScroll();
    window.ReadingMemory?.leave(chatId, session.activeBookId);
    session.currentPage = page;
    renderReadingRoom(chatId);
    return saveReadingProgress(session.activeBookId, page, chatId);
  }

  async function saveReadingProgress(bookId, pageNumber, chatId = state.activeChatId) {
    if (!bookId) return;
    try {
      await db.transaction('rw', db.readingLibrary, async () => {
        const book = await db.readingLibrary.get(bookId);
        if (!book) return;
        await db.readingLibrary.update(bookId, {
          currentPage: pageNumber,
          currentPagesByChat: { ...book.currentPagesByChat, [chatId]: pageNumber }
        });
      });
    } catch (error) {
      console.error(`保存书籍(ID: ${bookId})的阅读进度失败:`, error);
    }
  }

  async function showNextPage() {
    const chatId = state.activeChatId;
    const session = readingState[chatId];
    if (session && session.currentPage < session.totalPages - 1) {
      await goToReadingPage(chatId, session.currentPage + 1);
      if (typeof notifyAiOfPageTurn === 'function') await notifyAiOfPageTurn(chatId, session);
    }
  }





  async function openBookLibrary() {

    document.getElementById('reading-library-search-input').value = '';

    await renderBookLibrary();
    document.getElementById('reading-library-modal').classList.add('visible');
  }


  async function renderBookLibrary(searchTerm = '') {
    const listEl = document.getElementById('reading-library-list');
    let books = await db.readingLibrary.orderBy('lastOpened').reverse().toArray();
    listEl.innerHTML = '';


    if (searchTerm) {
      books = books.filter(book =>
        book.title.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }


    if (books.length === 0) {
      const message = searchTerm ?
        '找不到匹配的书籍' :
        '书库是空的，点击"导入新书"添加第一本吧！';
      listEl.innerHTML = `<p style="text-align:center; color: var(--text-secondary); padding: 50px 0;">${message}</p>`;
      return;
    }

    books.forEach(book => {
      const item = document.createElement('div');
      item.className = 'existing-group-item';
      const name = document.createElement('span');
      name.className = 'group-name';
      name.style.cursor = 'pointer';
      name.dataset.bookId = book.id;
      name.textContent = book.title;
      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'delete-group-btn';
      deleteBtn.dataset.bookId = book.id;
      deleteBtn.title = '删除书籍';
      deleteBtn.textContent = '×';
      item.appendChild(name);
      item.appendChild(deleteBtn);
      listEl.appendChild(item);
    });
  }


  // 找到 loadBookFromLibrary 函数，替换整个函数
  async function loadBookFromLibrary(bookId) {
    const chatId = state.activeChatId;
    const session = readingState[chatId];
    if (!session?.isActive) return;
    const load = session.load = Symbol();

    let book = await db.readingLibrary.get(bookId);
    if (!book) {
      alert('找不到这本书！');
      return;
    }

    // --- 【核心新增逻辑：同步绿江内容】 ---
    if (book.linkedStoryId) {
      try {
        const grStory = await db.grStories.get(book.linkedStoryId);
        if (grStory) {
          if (window.GreenRiverStoryEngine) window.GreenRiverStoryEngine.normalizeStory(grStory);
          console.log(`[同步] 正在从绿江同步《${grStory.title}》的最新章节...`);

          // 拼接所有章节内容
          // 格式：
          // 第1章 标题
          // 正文...
          let fullContent = "";
          grStory.chapters.forEach((ch, idx) => {
            const title = ch.title || `第 ${idx + 1} 章`;
            fullContent += `\n\n========== ${title} ==========\n\n`;
            fullContent += ch.content;
          });

          // 更新内存里的临时对象
          book.title = grStory.title; // 同步标题
          book.content = fullContent; // 同步内容
          book.structuredChapters = grStory.chapters.map(chapter => ({
            id: chapter.id,
            title: chapter.title,
            summary: chapter.summary,
            paragraphs: chapter.paragraphs.map(paragraph => ({ id: paragraph.id, text: paragraph.text })),
            readerComments: chapter.readerComments
          }));

          // 同时更新数据库，保持缓存最新
          await db.readingLibrary.update(bookId, {
            title: grStory.title,
            content: fullContent,
            structuredChapters: book.structuredChapters,
            lastOpened: Date.now()
          });
        } else {
          console.warn("关联的绿江作品已被删除，保留最后一次缓存的内容。");
        }
      } catch (e) {
        console.error("同步绿江内容失败:", e);
      }
    } else {
      // 普通书籍只更新时间
      await db.readingLibrary.update(bookId, {
        lastOpened: Date.now()
      });
    }
    // -------------------------------------

    if (state.activeChatId !== chatId || readingState[chatId] !== session || !session.isActive || session.load !== load) return;
    const latestBook = await db.readingLibrary.get(bookId);
    if (state.activeChatId !== chatId || readingState[chatId] !== session || !session.isActive || session.load !== load || !latestBook) return;
    window.ReadingMemory?.leave(chatId, session.activeBookId);
    session.page = null;
    session.activeBookId = bookId;
    session.annotations = { notes: [], ...latestBook.readingAnnotationsByChat?.[chatId] };
    session.title = book.title;
    Object.assign(session, readingLayout(book));

    const pagesByChat = latestBook.currentPagesByChat;
    session.currentPage = Math.trunc(Number(pagesByChat ? pagesByChat[chatId] : latestBook.currentPage)) || 0;

    // 防止页码越界（比如同步后内容变短了，虽然一般是变长）
    if (session.currentPage >= session.totalPages) {
      session.currentPage = session.totalPages - 1;
    }
    if (session.currentPage < 0) session.currentPage = 0;

    renderReadingRoom(chatId);

    document.getElementById('reading-library-modal').classList.remove('visible');
  }

  async function addGreenRiverToShelf(storyId, btnElement) {
    try {
      const story = await db.grStories.get(storyId);
      if (!story) return;
      if (window.GreenRiverStoryEngine) window.GreenRiverStoryEngine.normalizeStory(story);

      // 防止重复添加
      const existing = await db.readingLibrary.where('linkedStoryId').equals(storyId).first();
      if (existing) {
        alert("该书籍已在书架中。");
        return;
      }

      let fullContent = "";
      story.chapters.forEach((ch, idx) => {
        const title = ch.title || `第 ${idx + 1} 章`;
        fullContent += `\n\n========== ${title} ==========\n\n`;
        fullContent += ch.content;
      });

      if (!fullContent) fullContent = "(暂无内容，请作者赶快更新...)";

      await db.readingLibrary.add({
        title: story.title,
        content: fullContent,
        lastOpened: Date.now(),
        currentPage: 0,
        linkedStoryId: story.id,
        structuredChapters: story.chapters.map(chapter => ({
          id: chapter.id,
          title: chapter.title,
          summary: chapter.summary,
          paragraphs: chapter.paragraphs.map(paragraph => ({ id: paragraph.id, text: paragraph.text })),
          readerComments: chapter.readerComments
        }))
      });

      // 【核心修改】更新按钮UI为"已添加"状态，并绑定移除事件
      if (btnElement) {
        btnElement.textContent = "✓ 已在书架";
        btnElement.classList.add('added');
        // 重新绑定 onclick 为移除函数
        btnElement.onclick = (e) => {
          e.stopPropagation();
          removeGreenRiverFromShelf(storyId, btnElement);
        };
      }

      await showCustomAlert("收藏成功", `《${story.title}》已加入书架，并开启同步更新。`);

    } catch (e) {
      console.error("加入书架失败:", e);
      alert("加入失败: " + e.message);
    }
  }

  // 记得把这个函数暴露给全局，否则 HTML onclick 找不到
  window.addGreenRiverToShelf = addGreenRiverToShelf;
  // 【新增】从"一起读"书架中移除绿江作品
  async function removeGreenRiverFromShelf(storyId, btnElement) {
    try {
      // 查找对应的书架记录
      const bookRecord = await db.readingLibrary.where('linkedStoryId').equals(storyId).first();

      if (!bookRecord) {
        // 数据库里可能已经被删了，直接更新UI
        if (btnElement) resetBtnToAddState(storyId, btnElement);
        return;
      }

      const confirmed = await showCustomConfirm(
        "移出书架",
        `确定要将《${bookRecord.title}》从"一起读"书架中移除吗？\n(绿江APP中的原稿不会被删除)`,
        { confirmButtonClass: 'btn-danger', confirmText: '移出' }
      );

      if (confirmed) {
        // 删除书架记录
        await db.readingLibrary.delete(bookRecord.id);

        // 更新 UI 为"未添加"状态
        if (btnElement) {
          resetBtnToAddState(storyId, btnElement);
        }

        await showCustomAlert("已移除", "书籍已从书架移出。");
      }
    } catch (e) {
      console.error("移除失败:", e);
    }
  }

  // 辅助函数：重置按钮为"加入"状态
  function resetBtnToAddState(storyId, btn) {
    btn.textContent = "+ 加入共读";
    btn.classList.remove('added');
    btn.onclick = (e) => {
      e.stopPropagation();
      addGreenRiverToShelf(storyId, btn);
    };
  }

  // 暴露给全局
  window.removeGreenRiverFromShelf = removeGreenRiverFromShelf;
  async function deleteBookFromLibrary(bookId) {
    const book = await db.readingLibrary.get(bookId);
    if (!book) return;

    const confirmed = await showCustomConfirm('删除书籍', `确定要删除《${book.title}》吗？`, {
      confirmButtonClass: 'btn-danger'
    });
    if (confirmed) {
      await db.readingLibrary.delete(bookId);
      await renderBookLibrary();
    }
  }

  function processImportedText(title, textContent) {
    const chatId = state.activeChatId;
    if (!chatId) return;

    const session = readingState[chatId];
    session.page = null;
    session.activeBookId = undefined;
    session.annotations = { notes: [] };
    session.title = title.replace(/\.txt$/i, '');
    session.isStructuredStory = false;
    session.structuredPages = [];
    session.currentChapterTitle = '';
    session.contentLines = textContent.split(/\r\n?|\n/);
    session.totalPages = Math.ceil(session.contentLines.length / session.linesPerPage);
    session.currentPage = 0;

    renderReadingRoom(chatId);
  }



  function makeDraggable(windowEl, headerEl) {
    let pos1 = 0,
      pos2 = 0,
      pos3 = 0,
      pos4 = 0;
    let isDragging = false;
    let hasMoved = false;
    const phoneScreen = document.getElementById('phone-screen');

    const startDrag = (e) => {

      if (windowEl !== headerEl && e.target.closest('button')) {
        return;
      }

      isDragging = true;
      hasMoved = false;

      const event = e.type === 'touchstart' ? e.touches[0] : e;
      pos3 = event.clientX;
      pos4 = event.clientY;


      windowEl.style.top = `${windowEl.offsetTop}px`;
      windowEl.style.left = `${windowEl.offsetLeft}px`;
      windowEl.style.transform = '';

      document.addEventListener('mouseup', endDrag);
      document.addEventListener('mousemove', elementDrag);
      document.addEventListener('touchend', endDrag);

      document.addEventListener('touchmove', elementDrag, {
        passive: false
      });
    };

    const elementDrag = (e) => {
      if (!isDragging) return;

      const event = e.type === 'touchmove' ? e.touches[0] : e;
      const diffX = event.clientX - pos3;
      const diffY = event.clientY - pos4;


      if (!hasMoved && (Math.abs(diffX) > 5 || Math.abs(diffY) > 5)) {
        hasMoved = true;
      }


      if (hasMoved && e.cancelable) {
        e.preventDefault();
      }

      pos1 = pos3 - event.clientX;
      pos2 = pos4 - event.clientY;
      pos3 = event.clientX;
      pos4 = event.clientY;

      let newTop = windowEl.offsetTop - pos2;
      let newLeft = windowEl.offsetLeft - pos1;

      const maxTop = phoneScreen.clientHeight - windowEl.offsetHeight - 10;
      const maxLeft = phoneScreen.clientWidth - windowEl.offsetWidth - 10;
      newTop = Math.max(10, Math.min(newTop, maxTop));
      newLeft = Math.max(10, Math.min(newLeft, maxLeft));

      windowEl.style.top = newTop + "px";
      windowEl.style.left = newLeft + "px";
    };

    const endDrag = () => {
      document.removeEventListener('mouseup', endDrag);
      document.removeEventListener('mousemove', elementDrag);
      document.removeEventListener('touchend', endDrag);
      document.removeEventListener('touchmove', elementDrag);

      if (!isDragging) return;
      isDragging = false;

      // 保存观影对话框的位置
      if (windowEl.id === 'watch-together-chat-float' && watchTogetherState.isActive && watchTogetherState.chatId) {
        const chat = state.chats[watchTogetherState.chatId];
        if (chat) {
          if (!chat.watchTogetherSettings) {
            chat.watchTogetherSettings = {};
          }
          chat.watchTogetherSettings.position = {
            top: windowEl.style.top,
            left: windowEl.style.left
          };
          saveChatsToIndexedDB();
        }
      }

      if (!hasMoved) {

        windowEl.click();
      }
    };

    headerEl.addEventListener('mousedown', startDrag);

    headerEl.addEventListener('touchstart', startDrag, {
      passive: false
    });
  }



  function minimizeReadingRoom() {
    const session = readingState[state.activeChatId];
    if (!session || !session.isActive) return;

    updateReadingContextOnScroll();
    document.getElementById('reading-window').classList.add('minimized');
    document.getElementById('reading-restore-btn').style.display = 'flex';
    session.isMinimized = true;
  }


  function restoreReadingRoom() {
    const session = readingState[state.activeChatId];
    if (!session || !session.isActive) return;

    document.getElementById('reading-overlay').style.display = 'flex';
    document.getElementById('reading-restore-btn').style.display = 'none';
    document.getElementById('reading-window').classList.remove('minimized');
    session.isMinimized = false;
    if (renderedPage?.session !== session) renderReadingRoom(state.activeChatId);
    updateReadingContextOnScroll();
  }

  function switchReadingChat(nextChatId) {
    if (nextChatId === state.activeChatId) return;
    updateReadingContextOnScroll();
    window.ReadingMemory?.leave(state.activeChatId, readingState[state.activeChatId]?.activeBookId);
    document.getElementById('reading-overlay').style.display = 'none';
    document.getElementById('reading-notes-modal').classList.remove('visible');
    if (!readingState[nextChatId]?.isMinimized) return;
    document.getElementById('reading-overlay').style.display = 'flex';
    document.getElementById('reading-restore-btn').style.display = 'flex';
    document.getElementById('reading-window').classList.add('minimized');
  }




  function debounce(func, delay) {
    let timeout;
    return function (...args) {
      const context = this;
      clearTimeout(timeout);
      timeout = setTimeout(() => func.apply(context, args), delay);
    };
  }



  function matchesPage(anchor, page) {
    return Boolean(anchor && page && anchor.page === page.number && anchor.key === page.key);
  }

  function renderReadingMarks(session) {
    const { page, annotations } = session;
    const sent = annotations.lastSent;
    const cutoff = annotations.cutoff;
    ReadingPage.paint(
      document.getElementById('reading-content'), page,
      matchesPage(sent, page) ? sent.ranges : [],
      annotations.notes.filter(note => matchesPage(note, page)),
      matchesPage(cutoff, page) ? cutoff.offset : null
    );
    document.getElementById('reading-discussion-tools').hidden = !page.text.trim();
    const status = document.getElementById('reading-char-position');
    status.disabled = !sent || sent.page >= session.totalPages;
    status.textContent = sent ? `CHAR 已读到这里 · 第 ${sent.page + 1} 页` : 'CHAR 尚未收到正文';
    document.getElementById('reading-clear-cutoff').hidden = !matchesPage(cutoff, page);
  }

  function updateReadingContextOnScroll() {
    const chatId = state.activeChatId;
    const session = readingState[chatId];
    if (!session?.isActive || session.isMinimized || renderedPage?.chatId !== chatId || renderedPage.session !== session) return;
    const container = document.getElementById('reading-content');
    const visible = ReadingPage.visibleRanges(container);
    session.page.scrollTop = container.scrollTop;
    session.page.visible = visible;
    if (visible.length) session.page.seen = ReadingPage.mergeRanges(session.page.text, [...session.page.seen, ...visible]);
    if (visible.length) window.ReadingMemory?.observe(chatId, session, visible);
  }

  function prepareReadingRequest(chatId) {
    const session = readingState[chatId];
    if (!session?.isActive || !session.page?.text.trim()) return null;
    const { page, annotations } = session;
    const settings = getReadingDisplaySettings();
    let selection;
    if (state.activeChatId === chatId && !session.isMinimized && renderedPage?.session === session) {
      updateReadingContextOnScroll();
      selection = ReadingPage.selection(document.getElementById('reading-content'));
    }
    const cutoff = matchesPage(annotations.cutoff, page) ? annotations.cutoff : null;
    const seen = cutoff?.selection ? ReadingPage.mergeRanges(page.text, [...page.seen, cutoff.selection]) : page.seen;
    const observed = settings.spoilerProtection === false ? [{ start: 0, end: page.text.length }] : seen;
    const ranges = ReadingPage.excerpt(page.text, selection ? [selection] : observed, cutoff?.offset);
    const text = ranges.map(({ start, end }) => page.text.slice(start, end)).join('\n…\n');
    const label = selection ? '用户刚刚选中的原文' : '本次可讨论的正文';
    const remembering = session.activeBookId && window.ReadingMemory?.config(state.chats[chatId], session.activeBookId).settings.enabled;
    const agency = remembering
      ? '    你可以依照自己的人设形成独立感受，自然决定是否表达。不要替用户说话、行动或编造用户的想法、态度与反应。\n' : '';
    const allowed = remembering && !selection ? '本次提供的原文、共读记忆和用户明确谈到的内容' : '本次提供的原文和用户明确谈到的内容';
    const context = `
    - **书名**: 《${session.title || '未知书籍'}》
    - **页码**: 第 ${page.number + 1} 页
    - **${label}**: ${text ? JSON.stringify(text) : '（这次没有提供正文）'}
    # 一起读书
    你正在以自己的身份和用户共读。用读者的视角分享感想、评论或提问，保持角色人设，避免扮演书中人物或续写原作。
${agency}${settings.spoilerPrompt === false ? '' : '    # 防剧透\n    只根据' + allowed + '讨论。即使认识原作，也不要透露片段之外的剧情、人物身份、反转或结局。没有收到正文时，可以先请用户说说读到了哪里。\n'}`;
    const order = lastRequestOrder = Math.max(Date.now(), lastRequestOrder + 1);
    return { chatId, session, bookId: session.activeBookId, context, selected: Boolean(selection), excerpt: { page: page.number, key: page.key, ranges, order } };
  }

  async function saveReadingAnnotation(chatId, bookId, field, update) {
    if (bookId) {
      await db.transaction('rw', db.readingLibrary, async () => {
        const book = await db.readingLibrary.get(bookId);
        if (!book) return;
        const byChat = book.readingAnnotationsByChat || {};
        const annotations = byChat[chatId] || {};
        await db.readingLibrary.update(bookId, {
          readingAnnotationsByChat: { ...byChat, [chatId]: { ...annotations, [field]: update(annotations[field]) } }
        });
      });
    }
    if (readingState[chatId]?.activeBookId === bookId) {
      const session = readingState[chatId];
      session.annotations = { ...session.annotations, [field]: update(session.annotations[field]) };
      if (renderedPage?.session === session) renderReadingMarks(session);
    }
  }

  function recordReadingRequest(request) {
    if (!request?.excerpt.ranges.length) return;
    const { chatId, bookId, excerpt, session } = request;
    if (!bookId && (readingState[chatId] !== session || !matchesPage(excerpt, session.page))) return;
    return saveReadingAnnotation(chatId, bookId, 'lastSent', previous => previous?.order >= excerpt.order ? previous : excerpt)
      .catch(error => console.warn('保存 CHAR 阅读位置失败:', error));
  }

  async function locateReadingPosition() {
    const chatId = state.activeChatId;
    const session = readingState[chatId];
    const sent = session?.annotations.lastSent;
    if (!sent || sent.page >= session.totalPages) return;
    if (sent.page !== session.currentPage) await goToReadingPage(chatId, sent.page);
    if (renderedPage?.session !== session || state.activeChatId !== chatId || session.currentPage !== sent.page) return;
    const container = document.getElementById('reading-content');
    const marker = container.querySelector('[data-reading-sent-end]');
    if (marker) {
      container.scrollTop += marker.getBoundingClientRect().top - container.getBoundingClientRect().top - container.clientHeight / 2;
    } else {
      showCustomAlert('阅读位置已变动', '原文更新后，上次的高亮位置无法对应到这一页。');
    }
  }

  function openReadingNotes(point, existingId) {
    const chatId = state.activeChatId;
    const session = readingState[chatId];
    if (!session?.page?.text.trim() || renderedPage?.session !== session) return;
    updateReadingContextOnScroll();

    const { page, activeBookId } = session;
    const container = document.getElementById('reading-content');
    const modal = document.getElementById('reading-notes-modal');
    const input = document.getElementById('reading-note-input');
    const quote = document.getElementById('reading-note-quote');
    const list = document.getElementById('reading-note-list');
    const status = document.getElementById('reading-note-status');
    const save = document.getElementById('reading-note-save');
    const share = document.getElementById('reading-note-share');
    const remove = document.getElementById('reading-note-delete');
    const cutoff = document.getElementById('reading-note-cutoff');
    const closeButton = document.getElementById('reading-note-close');
    const selected = ReadingPage.selection(container);
    const position = selected?.end ?? (point ?? page.visible?.at(-1)?.end);
    const draftAnchor = Number.isInteger(position) && position > 0 ? {
      page: page.number, key: page.key, range: selected || ReadingPage.anchorAt(page, position)
    } : null;
    const existing = session.annotations.notes.find(note =>
      note.id === existingId || (!selected && matchesPage(note, page) && position > note.range.start && position <= note.range.end)
    );
    let anchor;
    let noteId;
    let busy = false;

    function close() {
      modal.classList.remove('visible');
      document.getElementById('reading-open-notes').focus({ preventScroll: true });
    }

    function choose(note) {
      noteId = note?.id;
      anchor = note || draftAnchor;
      input.value = note?.text || '';
      quote.textContent = note?.quote || (anchor && page.text.slice(anchor.range.start, anchor.range.end).trim().slice(0, 160))
        || '请先在正文中选中文字或滚动到要标记的位置。';
      status.textContent = '';
      remove.hidden = !noteId;
      cutoff.disabled = !anchor;
      save.disabled = !anchor;
    }

    function renderList() {
      const items = session.annotations.notes.slice().reverse().map(note => {
        const item = document.createElement('button');
        item.type = 'button';
        item.textContent = `第 ${note.page + 1} 页 · ${note.text.slice(0, 60)}`;
        item.addEventListener('click', () => choose(note));
        return item;
      });
      list.replaceChildren(...items);
      list.hidden = !items.length;
    }

    function run(action) {
      return async () => {
        if (busy || state.activeChatId !== chatId || readingState[chatId] !== session || session.activeBookId !== activeBookId) return;
        busy = true;
        status.textContent = '';
        try {
          await action();
        } catch (error) {
          console.warn('更新阅读笔记失败:', error);
          status.textContent = '操作失败，请重试。';
        } finally {
          busy = false;
        }
      };
    }

    choose(existing);
    renderList();
    modal.classList.add('visible');
    closeButton.onclick = close;
    closeButton.focus({ preventScroll: true });
    modal.onkeydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.getElementById('reading-note-new').onclick = () => choose(null);
    cutoff.onclick = run(async () => {
      const target = { page: anchor.page, key: anchor.key, offset: anchor.range.end };
      if (anchor === draftAnchor && selected) target.selection = selected;
      if (!matchesPage(target, getReadingPage(session, target.page))) {
        status.textContent = '原文已更新，请重新选中要标记的位置。';
        return;
      }
      await saveReadingAnnotation(chatId, activeBookId, 'cutoff', () => target);
      if (state.activeChatId === chatId && session.activeBookId === activeBookId && target.page !== session.currentPage) {
        await goToReadingPage(chatId, target.page);
      }
      close();
    });
    save.onclick = run(async () => {
      const value = input.value.trim();
      if (!value) {
        status.textContent = '先写一点笔记再保存。';
        return;
      }
      const note = {
        page: anchor.page, key: anchor.key, range: anchor.range,
        id: noteId || (window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`),
        quote: quote.textContent, text: value
      };
      await saveReadingAnnotation(chatId, activeBookId, 'notes', (notes = []) => [...notes.filter(item => item.id !== note.id), note]);
      choose(note);
      renderList();
      status.textContent = '笔记已保存。';
    });
    remove.onclick = run(async () => {
      const id = noteId;
      await saveReadingAnnotation(chatId, activeBookId, 'notes', (notes = []) => notes.filter(note => note.id !== id));
      choose(null);
      renderList();
      status.textContent = '已删除笔记。';
    });
    share.onclick = run(async () => {
      const value = input.value.trim();
      if (!value) {
        status.textContent = '先写一点笔记再发送。';
        return;
      }
      await window.addUserChatText(state.chats[chatId], `【《${session.title}》阅读笔记】\n${value}`);
      modal.classList.remove('visible');
      if (state.activeChatId === chatId) minimizeReadingRoom();
    });
  }


  // ========== 全局暴露 ==========

  window.readingState = readingState;
  window.openReadingRoom = openReadingRoom;
  window.initReadingSession = initReadingSession;
  window.closeReadingRoom = closeReadingRoom;
  window.renderReadingRoom = renderReadingRoom;
  window.showNextPage = showNextPage;
  window.showPrevPage = showPrevPage;
  window.importBook = importBook;
  window.decodeTextFile = decodeTextFile;
  window.handleBookFileUpload = handleBookFileUpload;
  window.handlePageJump = handlePageJump;
  window.saveReadingProgress = saveReadingProgress;
  window.openBookLibrary = openBookLibrary;
  window.renderBookLibrary = renderBookLibrary;
  window.loadBookFromLibrary = loadBookFromLibrary;
  window.addGreenRiverToShelf = addGreenRiverToShelf;
  window.removeGreenRiverFromShelf = removeGreenRiverFromShelf;
  window.resetBtnToAddState = resetBtnToAddState;
  window.deleteBookFromLibrary = deleteBookFromLibrary;
  window.processImportedText = processImportedText;
  window.makeDraggable = makeDraggable;
  window.minimizeReadingRoom = minimizeReadingRoom;
  window.restoreReadingRoom = restoreReadingRoom;
  window.debounce = debounce;
  window.prepareReadingRequest = prepareReadingRequest;
  window.recordReadingRequest = recordReadingRequest;
  window.updateReadingContextOnScroll = updateReadingContextOnScroll;
  window.switchReadingChat = switchReadingChat;

  function openReadingDisplaySettings() {
    const chat = state.chats[state.activeChatId];
    const settings = getReadingDisplaySettings(chat?.settings?.fontSize);
    const modal = document.getElementById('reading-display-settings-modal');
    const fontRange = document.getElementById('reading-font-size-range');
    const lineRange = document.getElementById('reading-line-height-range');
    const fontValue = document.getElementById('reading-font-size-value');
    const lineValue = document.getElementById('reading-line-height-value');
    const theme = document.getElementById('reading-theme-select');
    const spoilerProtection = document.getElementById('reading-spoiler-protection');
    const spoilerPrompt = document.getElementById('reading-spoiler-prompt');
    fontRange.value = settings.fontSize;
    lineRange.value = settings.lineHeight;
    theme.value = settings.theme;
    spoilerProtection.checked = settings.spoilerProtection !== false;
    spoilerPrompt.checked = settings.spoilerPrompt !== false;
    fontValue.textContent = `${fontRange.value}px`;
    lineValue.textContent = lineRange.value;
    fontRange.oninput = () => { fontValue.textContent = `${fontRange.value}px`; };
    lineRange.oninput = () => { lineValue.textContent = lineRange.value; };
    modal.classList.add('visible');
    document.getElementById('cancel-reading-display-settings').onclick = () => modal.classList.remove('visible');
    document.getElementById('save-reading-display-settings').onclick = () => {
      localStorage.setItem('reading-display-settings', JSON.stringify({
        fontSize: Number(fontRange.value),
        lineHeight: Number(lineRange.value),
        theme: theme.value,
        spoilerProtection: spoilerProtection.checked,
        spoilerPrompt: spoilerPrompt.checked
      }));
      modal.classList.remove('visible');
      if (state.activeChatId && readingState[state.activeChatId]) renderReadingRoom(state.activeChatId);
    };
  }
  window.openReadingDisplaySettings = openReadingDisplaySettings;
  const readingDisplaySettingsBtn = document.getElementById('reading-display-settings-btn');
  if (readingDisplaySettingsBtn) readingDisplaySettingsBtn.onclick = openReadingDisplaySettings;
  document.getElementById('reading-char-position')?.addEventListener('click', locateReadingPosition);
  document.getElementById('reading-open-notes')?.addEventListener('mousedown', event => event.preventDefault());
  document.getElementById('reading-open-notes')?.addEventListener('click', () => openReadingNotes());
  document.getElementById('reading-clear-cutoff')?.addEventListener('click', () => {
    const chatId = state.activeChatId;
    const session = readingState[chatId];
    if (!session) return;
    saveReadingAnnotation(chatId, session.activeBookId, 'cutoff', () => null).catch(() => {
      showCustomAlert('取消截止点失败', '请重试。');
    });
  });
  document.getElementById('reading-content')?.addEventListener('contextmenu', event => {
    const container = event.currentTarget;
    const position = ReadingPage.positionAtPoint(container, event.clientX, event.clientY);
    if (position === null && !ReadingPage.selection(container)) return;
    event.preventDefault();
    openReadingNotes(position);
  });
  document.getElementById('reading-content')?.addEventListener('click', event => {
    const note = event.target.closest('[data-reading-note-id]');
    if (note && !ReadingPage.selection(event.currentTarget)) openReadingNotes(null, note.dataset.readingNoteId);
  });

  // ========== 从 script.js 迁移：toggleReadingFullscreen ==========
  function toggleReadingFullscreen() {
    const readingWindow = document.getElementById('reading-window');
    const readingOverlay = document.getElementById('reading-overlay');

    if (readingWindow && readingOverlay) {
      readingWindow.classList.toggle('fullscreen');
      readingOverlay.classList.toggle('fullscreen-active');
      updateReadingContextOnScroll();
    }
  }
  window.toggleReadingFullscreen = toggleReadingFullscreen;

})();
