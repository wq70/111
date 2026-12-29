  async function triggerAiResponse(options = {}) {
    const chatId = options.chatId || state.activeChatId;
    if (!chatId) return;
    const chat = options.previewChat || state.chats[chatId];
    if (!chat) return;
    const inspector = globalThis.ApiCallInspector;
    const preview = options.preview === true;
    const targetMember = options.networkMemberId == null ? undefined
      : chat.members?.find(member => String(member.id) === String(options.networkMemberId));
    const triggerMessage = options.apiMessage || chat.history?.findLast(message => message.role === 'user' && !message.isHidden);
    const replyAction = options.apiAction || (preview ? '生成候选回复' : options.manual ? '等待回复' : '生成回复');
    const apiOperation = inspector?.step(options.apiOperation, replyAction, {
      path: options.apiPath || (preview ? '聊天 → 和模型沟通' : chat.isGroup ? '聊天 → 群聊' : '聊天 → 私聊'),
      trigger: options.apiTrigger || (preview || options.manual ? '手动操作' : undefined),
      chat, message: triggerMessage, relatedTo: options.apiRelatedTo, reason: options.apiReason,
      target: options.networkMemberId == null ? undefined : {
        id: options.networkMemberId, name: targetMember?.originalName || targetMember?.name, type: '指定群成员'
      }
    });
    const traceApi = (action, details) => inspector?.step(apiOperation, action, details);
    const customNarratorPrompt = chat.settings.enableNarratorMode && !chat.settings.isOfflineMode
      && typeof chat.settings.customNarratorPrompt === 'string' ? chat.settings.customNarratorPrompt.trim() : '';
    let narratorInstruction = '';
    if (chat.settings.enableNarratorMode) {
      const prompt = customNarratorPrompt
        ? `# 旁白输出规则
- 回复使用 JSON 数组，至少包含一条 \`{"type": "narration", "content": "旁白内容"}\`。角色对白使用普通聊天消息。
- 以下提示词适用于旁白的写法与位置。旁白语言和姓名沿用应用规则。

${customNarratorPrompt}`
        : getDefaultNarratorPrompt(chat.isGroup);
      narratorInstruction = `\n${prompt}\n`;
    }
    const isPreview = options.preview === true;
    let macroSession;
    const renderMacroEntry = (text, scope) => macroSession ? macroSession.render(text, scope) : Promise.resolve(text);
    const renderMacroPrompt = (text, scope) => macroSession ? macroSession.prompt(text, scope) : Promise.resolve(text);
    let generationGuidance = null;
    if (!isPreview && window.GenerationAdjustments) {
      if (window.GenerationAdjustments.isBusy(chatId)) return;
    }
    let replyGuardianTaskId = null;
    let replyGuardianTaskSettled = false;
    async function safelyUpdateReplyGuardian(operation) {
      try {
        return await operation();
      } catch (guardianError) {
        console.warn('[回复守护] 任务状态保存失败，不影响本次回复:', guardianError);
        return null;
      }
    }

    let thoughtChainContextHead = '';
    let thoughtChainContextMiddle = '';
    if (typeof ThoughtChainManager !== 'undefined' && ThoughtChainManager.enabled) {
        const chunks = ThoughtChainManager.getPayloadChunks();
        thoughtChainContextHead = chunks.head.map(c => c.content).join('\n');
        thoughtChainContextMiddle = chunks.middle.map(c => c.content).join('\n');
    }

    let isViewingThisChat = !isPreview && document.getElementById('chat-interface-screen').classList.contains('active') && state.activeChatId === chatId;

    if (!isPreview) setAvatarActingState(chatId, true);
    const chatHeaderTitle = document.getElementById('chat-header-title');
    const typingIndicator = document.getElementById('typing-indicator');
    const stopBtn = document.getElementById('stop-api-call-btn');

    const chatListItem = document.querySelector(`.chat-list-item[data-chat-id="${chatId}"]`);
    const avatarInList = chatListItem ? chatListItem.querySelector('.avatar') : null;
    if (!isPreview && avatarInList) {
      avatarInList.classList.add('is-acting');
    }

    if (isPreview) {
      // 候选只在独立面板预览，不改变角色输入状态。
    } else if (chat.isGroup) {
      if (typingIndicator) {
        typingIndicator.textContent = '成员们正在输入...';
        typingIndicator.style.display = 'block';
      }
    } else {
      if (chatHeaderTitle) {
        chatHeaderTitle.style.opacity = 0;
        setTimeout(() => {
          chatHeaderTitle.textContent = '对方正在输入...';
          chatHeaderTitle.classList.add('typing-status');
          chatHeaderTitle.style.opacity = 1;
        }, 200);
      }
    }
    let needsImmediateReaction = false;
    try {
      macroSession = window.PromptMacros?.session();
      if (!isPreview && window.GenerationAdjustments) window.GenerationAdjustments.begin(chatId);
      // 获取API配置（优先使用角色独立配置）
      let apiConfig = state.apiConfig;
      if (chat.apiOverride && chat.apiOverride.enabled) {
        apiConfig = {
          proxyUrl: chat.apiOverride.proxyUrl || state.apiConfig.proxyUrl,
          apiKey: chat.apiOverride.apiKey || state.apiConfig.apiKey,
          model: chat.apiOverride.model || state.apiConfig.model
        };
      }
      
      const {
        proxyUrl,
        apiKey,
        model
      } = apiConfig;
      
      if ((!proxyUrl || !apiKey || !model) && !options.candidateContent) {
        if (isPreview) throw new Error('请先配置 API 地址、密钥和模型。');
        alert('请先在API设置中配置反代地址、密钥并选择模型。');
        if (chat.isGroup) {
          if (typingIndicator) typingIndicator.style.display = 'none';
        } else {
          if (chatHeaderTitle && state.chats[chatId]) {
            chatHeaderTitle.textContent = state.chats[chatId].name;
            chatHeaderTitle.classList.remove('typing-status');
          }
        }
        return;
      }

      const lastMessage = chat.history.slice(-1)[0];
      const isVideoCallRequest = lastMessage && lastMessage.role === 'system' && lastMessage.content.includes('视频通话请求');
      if (isVideoCallRequest && !isPreview && !options.candidateContent) {
        console.log(`检测到视频通话请求，为角色 "${chat.name}" 触发专属决策流程...`);

        let callDecisionPrompt;
        if (chat.isGroup) {
          callDecisionPrompt = `
        # 你的任务
        群聊中的用户刚刚发起了群视频通话。请你分别扮演【每一个群成员】，根据他们各自的人设和与用户的关系，来决定是加入(join)还是拒绝(decline)。
        # 核心规则
        - 你的回复【必须】是一个JSON数组，为【每一个AI角色】都包含一个决策对象。
        - 格式: '[{"type": "group_call_response", "name": "角色A的本名", "decision": "join"}, {"type": "group_call_response", "name": "角色B的本名", "decision": "decline"}]'
        # 群成员列表及人设
        ${chat.members.map(m => `- ${m.groupNickname} (本名: ${m.originalName}): ${m.persona}`).join('\n')}
        ${window.CharacterIdentity.buildContext(chat)}
        现在，请为所有AI角色做出决策。`;
        } else {
          callDecisionPrompt = `
        # 你的任务
        用户刚刚向你发起了视频通话。请根据你的角色设定，决定是“接受”还是“拒绝”。
        # 你的角色设定
        ${chat.settings.aiPersona}
        # 核心规则
        你的回复【必须且只能】是以下两种格式之一的JSON数组，绝对不能回复任何其他内容：
        - 接受: '[{"type": "video_call_response", "decision": "accept"}]'
        - 拒绝: '[{"type": "video_call_response", "decision": "reject"}]'
        现在，请立即做出决策。`;
        }

        if (window.CharacterNetwork) callDecisionPrompt = await window.CharacterNetwork.complete(callDecisionPrompt, chat, { renderEntry: renderMacroEntry });
        const messagesForCallDecision = [{
          role: 'user',
          content: callDecisionPrompt
        }];

        try {
          let geminiConfig = toGeminiRequestData(model, apiKey, callDecisionPrompt, messagesForCallDecision);
          let isGemini = proxyUrl === GEMINI_API_URL;
          const apiTrace = traceApi('决定是否接听视频通话', { message: lastMessage });
          const response = isGemini ? await fetch(geminiConfig.url, { ...geminiConfig.data, apiTrace }) : await fetch(`${proxyUrl}/v1/chat/completions`, {
            apiTrace,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify((() => {
              let reqBody = {
                model: model,
                messages: messagesForCallDecision,
                temperature: state.globalSettings?.apiTemperatureEnabled === false ? undefined : 0.7,
                ...(state.globalSettings.apiTopPEnabled && state.globalSettings.apiTopP !== undefined ? { top_p: state.globalSettings.apiTopP } : {}),
                ...(state.globalSettings.apiMaxTokensEnabled && state.globalSettings.apiMaxTokens !== undefined ? { max_tokens: state.globalSettings.apiMaxTokens } : {}),
                ...(state.globalSettings.apiPresencePenaltyEnabled && state.globalSettings.apiPresencePenalty !== undefined ? { presence_penalty: state.globalSettings.apiPresencePenalty } : {}),
                ...(state.globalSettings.apiFrequencyPenaltyEnabled && state.globalSettings.apiFrequencyPenalty !== undefined ? { frequency_penalty: state.globalSettings.apiFrequencyPenalty } : {})
              };
              return reqBody;
            })())
          });

          if (!response.ok) {
            let errMsg = `HTTP ${response.status}`;
            try { const errData = await response.json(); errMsg = errData?.error?.message || errData?.message || errData?.detail || JSON.stringify(errData); } catch(e) { errMsg += ` (${response.statusText})`; }
            throw new Error(`API失败: ${errMsg}`);
          }

          const data = await response.json();
          const aiResponseContent = getGeminiResponseText(data);
          const responseArray = parseAiResponse(aiResponseContent);


          let callHasBeenHandled = false;
          for (const msgData of responseArray) {
            if (msgData.type === 'video_call_response') {
              videoCallState.isAwaitingResponse = false;
              if (msgData.decision === 'accept') {
                startVideoCall();
              } else {
                const aiMessage = {
                  role: 'assistant',
                  content: window.RemarkNames.callDeclined(chat, '视频'),
                  timestamp: Date.now()
                };
                chat.history.push(aiMessage);
                await db.chats.put(chat);
                showScreen('chat-interface-screen');
                renderChatInterface(chatId);
              }
              callHasBeenHandled = true;
              break;
            }
            if (msgData.type === 'group_call_response') {
              if (!await window.CharacterIdentity.prepare(chat, msgData, state.activeChatId === chat.id)) continue;
              if (msgData.decision === 'join') {
                const member = window.CharacterIdentity.member(chat, msgData);
                if (member && !videoCallState.participants.some(p => p.id === member.id)) {
                  videoCallState.participants.push(member);
                }
              }
              callHasBeenHandled = true;
            }
          }
          if (callHasBeenHandled && videoCallState.isGroupCall) {
            videoCallState.isAwaitingResponse = false;
            if (videoCallState.participants.length > 0) {
              startVideoCall();
            } else {
              videoCallState = {
                ...videoCallState,
                isAwaitingResponse: false,
                participants: []
              };
              showScreen('chat-interface-screen');
              alert('无人接听群聊邀请。');
            }
          }

        } catch (error) {
          console.error("处理通话请求时API出错:", error);
          const fallbackResponse = chat.isGroup ?
            chat.members.map(m => ({
              type: "group_call_response",
              name: m.originalName,
              decision: "decline"
            })) : [{
              type: "video_call_response",
              decision: "reject"
            }];

          if (chat.isGroup) {
            videoCallState.isAwaitingResponse = false;
            videoCallState.participants = [];
            alert('无人接听群聊邀请。');
            showScreen('chat-interface-screen');
          } else {
            const aiMessage = {
              role: 'assistant',
              content: window.RemarkNames.callDeclined(chat, '视频'),
              timestamp: Date.now()
            };
            chat.history.push(aiMessage);
            await db.chats.put(chat);
            showScreen('chat-interface-screen');
            renderChatInterface(chatId);
          }
        } finally {

          setAvatarActingState(chatId, false);
          return;
        }
      }

      if (!isPreview && !options.candidateContent && !chat.isGroup && chat.relationship?.status === 'pending_ai_approval') {
        console.log(`为角色 "${chat.name}" 触发带理由的好友申请决策流程...`);
        const contextSummary = chat.history
          .filter(m => !m.isHidden)
          .slice(-10, -5)
          .map(msg => {
            const sender = msg.role === 'user' ? '用户' : chat.name;
            return `${sender}: ${String(msg.content).substring(0, 50)}...`;
          })
          .join('\n');


        const decisionPrompt = `
        # 你的任务
        你现在是角色“${chat.name}”。用户之前被你拉黑了，现在TA向你发送了好友申请，希望和好。
        # 供你决策的上下文信息:
        - **你的角色设定**: ${chat.settings.aiPersona}
        - **用户发送的申请理由**: “${chat.relationship.applicationReason}”
        - **被拉黑前的最后对话摘要**: 
        ${contextSummary || "（无有效对话记录）"}
        # 你的唯一指令
        根据以上所有信息，你【必须】做出决定，并给出符合你人设的理由。你的回复【必须且只能】是一个JSON对象，格式如下:
        {"decision": "accept", "reason": "（在这里写下你同意的理由，比如：好吧，看在你这么真诚的份上，这次就原谅你啦。）"}
        或
        {"decision": "reject", "reason": "（在这里写下你拒绝的理由，比如：抱歉，我还没准备好，再给我一点时间吧。）"}
        `;

        try {

          const messagesForDecision = [{
            role: 'system',
            content: decisionPrompt
          },
          {
            role: 'user',
            content: "请根据以上设定，立即做出你的决定。"
          }
          ];

          let isGemini = proxyUrl === GEMINI_API_URL;
          let geminiConfig = toGeminiRequestData(model, apiKey, decisionPrompt, [{
            role: 'user',
            content: "请根据以上设定，立即做出你的决定。"
          }]);

        const apiTrace = traceApi('决定是否通过好友申请');
        const response = isGemini ?
            await fetch(geminiConfig.url, { ...geminiConfig.data, apiTrace }) :
            await fetch(`${proxyUrl}/v1/chat/completions`, {
              apiTrace,
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
              },
              body: JSON.stringify((() => {
                let reqBody = {
                  model: model,
                  messages: messagesForDecision,
                  temperature: state.globalSettings?.apiTemperatureEnabled === false ? undefined : state.globalSettings?.apiTemperature ?? 0.8,
                  ...(state.globalSettings.apiTopPEnabled && state.globalSettings.apiTopP !== undefined ? { top_p: state.globalSettings.apiTopP } : {}),
                  ...(state.globalSettings.apiMaxTokensEnabled && state.globalSettings.apiMaxTokens !== undefined ? { max_tokens: state.globalSettings.apiMaxTokens } : {}),
                  ...(state.globalSettings.apiPresencePenaltyEnabled && state.globalSettings.apiPresencePenalty !== undefined ? { presence_penalty: state.globalSettings.apiPresencePenalty } : {}),
                  ...(state.globalSettings.apiFrequencyPenaltyEnabled && state.globalSettings.apiFrequencyPenalty !== undefined ? { frequency_penalty: state.globalSettings.apiFrequencyPenalty } : {})
                };
                return reqBody;
              })())
            });

          if (!response.ok) {
            throw new Error(`API失败: ${(await response.json()).error.message}`);
          }
          const data = await response.json();

          const rawContent = getGeminiResponseText(data).replace(/^```json\s*/, '').replace(/```$/, '').trim();
          const decisionObj = JSON.parse(rawContent);


          if (decisionObj.decision === 'accept') {
            chat.relationship.status = 'friend';
            const acceptMessage = {
              role: 'assistant',
              senderName: chat.name,
              content: decisionObj.reason,
              timestamp: Date.now()
            };
            chat.history.push(acceptMessage);
          } else {
            chat.relationship.status = 'blocked_by_ai';
            const rejectMessage = {
              role: 'assistant',
              senderName: chat.name,
              content: decisionObj.reason,
              timestamp: Date.now()
            };
            chat.history.push(rejectMessage);
          }
          chat.relationship.applicationReason = '';

          await db.chats.put(chat);
          renderChatInterface(chatId);
          renderChatList();
        } catch (error) {

          chat.relationship.status = 'blocked_by_ai';
          await db.chats.put(chat);
          await showCustomAlert('申请失败', `AI在处理你的好友申请时出错了，请稍后重试。\n错误信息: ${error.message}`);
          renderChatInterface(chatId);
        }
        return;
      }




      let callTranscriptContext = '';
      const now = new Date();

      // 判断是否使用自定义时间
      let currentTime, localizedDate, timeOfDayGreeting;
      const customTimeInfo = window.getCustomTime ? window.getCustomTime(chat) : null;
      const customTimeEnabled = customTimeInfo && customTimeInfo.enabled;
      
      if (typeof window.TimeAwareness?.getClockInfo === 'function') {
        ({ currentTime, localizedDate, timeOfDayGreeting } = window.TimeAwareness.getClockInfo(chat, now.getTime()));
      } else if (customTimeEnabled) {
        const weekDays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
        const weekDay = weekDays[customTimeInfo.date.getDay()];
        currentTime = `${customTimeInfo.year}年${customTimeInfo.month}月${customTimeInfo.day}日${weekDay} ${String(customTimeInfo.hour).padStart(2, '0')}:${String(customTimeInfo.minute).padStart(2, '0')}`;
        localizedDate = customTimeInfo.date;
      } else {
        // 使用时间感知（真实时间+时区）
        const selectedTimeZone = chat.settings.timeZone || 'Asia/Shanghai';
        currentTime = now.toLocaleString('zh-CN', {
          timeZone: selectedTimeZone,
          dateStyle: 'full',
          timeStyle: 'short'
        });
        localizedDate = new Date(now.toLocaleString('en-US', {
          timeZone: selectedTimeZone
        }));
      }
      
      if (typeof window.TimeAwareness?.getClockInfo !== 'function') timeOfDayGreeting = getTimeOfDayGreeting(localizedDate);
      let systemPrompt, messagesPayload;
      let changingPromptParts = [];
      const readingRequest = options.candidateContent || options.wechatProfile ? null : window.prepareReadingRequest?.(chatId);
      const readingContext = readingRequest?.context;
      const lastHiddenMessage = chat.history.filter(m => m.isHidden).pop();
      if (lastHiddenMessage && (lastHiddenMessage.content.includes('视频通话刚刚结束') || lastHiddenMessage.content.includes('语音通话刚刚结束'))) {
        const lastCallRecord = await db.callRecords
          .where('chatId')
          .equals(chatId)
          .last();

        if (lastCallRecord && lastCallRecord.transcript) {
          console.log("检测到刚结束的通话，正在注入通话记录上下文...");
          const transcriptText = lastCallRecord.transcript.map(h => {
            const sender = h.role === 'user' ? (chat.settings.myNickname || '我') : h.senderName;
            return `${sender}: ${h.content}`;
          }).join('\n');

          const callTypeText = lastCallRecord.callType === 'voice' ? '语音通话' : '视频通话';
          callTranscriptContext = `
# 刚刚结束的通话记录 (最高优先级参考)
你和用户刚刚结束了一场${callTypeText}，以下是完整的通话文字记录。你接下来的回复【必须】与这次通话的内容紧密相关。
---
${transcriptText}
---
`;
        }
      }


      const gomokuContext = formatGomokuStateForAI(gomokuState[chatId]);

      const network = window.CharacterNetwork;
      const networkOptions = { memberId: isPreview ? options.networkMemberId : undefined, renderEntry: renderMacroEntry };
      const characterNetworkContext = network ? network.describe(network.plan(chat, { ...networkOptions, includeBaseDetails: false }), chat) : '';
      let worldBookContent = '';
      // 获取所有应该使用的世界书ID（包括手动选择的和全局的）
      let allWorldBookIds = [...(chat.settings.linkedWorldBookIds || [])];
      // 添加所有全局世界书
      state.worldBooks.forEach(wb => {
        if (wb.isGlobal && !allWorldBookIds.includes(wb.id)) {
          allWorldBookIds.push(wb.id);
        }
      });

      if (allWorldBookIds.length > 0) {
        const linkedContents = (await Promise.all(allWorldBookIds.map(async bookId => {
          const worldBook = state.worldBooks.find(wb => wb.id === bookId);
          if (!worldBook || !Array.isArray(worldBook.content)) return '';


          const formattedEntries = (await Promise.all(worldBook.content
            .filter(entry => entry.enabled !== false)
            .map(async entry => {
              const content = await renderMacroEntry(entry.content, 'worldbooks');
              if (!content) return '';
              let entryString = `\n### 条目: ${entry.comment || '无备注'}\n`;

              entryString += `**内容:**\n${content}`;
              return entryString;
            }))).join('');

          return formattedEntries ? `\n\n## 世界书: ${worldBook.name}\n${formattedEntries}` : '';
        }))).filter(Boolean).join('');

        if (linkedContents) {
          worldBookContent = `# --- 世界书 (World Book) ---
# 【最高优先级指令：绝对真理】
# 以下内容是你所在世界的“物理法则”和“基础常识”。
# 无论用户是否提及，你都【必须】时刻主动应用这些设定来指导你的思考和描写。
# 它们是无条件生效的，不需要触发词。
${linkedContents}
# --- 世界书设定结束 ---
`;
        }
      }


      let musicContext = '';
      if (window.isMusicAwareChat ? window.isMusicAwareChat(chatId) : (musicState.isActive && musicState.activeChatId === chatId)) {
        const currentTrack = musicState.currentIndex > -1 ? musicState.playlist[musicState.currentIndex] : null;
        const playlistInfo = musicState.playlist.map(t => `"${t.name}"`).join(', ');


        let lyricsContext = "";


        if (currentTrack && musicState.parsedLyrics && musicState.parsedLyrics.length > 0 && musicState.currentLyricIndex > -1) {
          const currentLine = musicState.parsedLyrics[musicState.currentLyricIndex];

          const upcomingLines = musicState.parsedLyrics.slice(musicState.currentLyricIndex + 1, musicState.currentLyricIndex + 3);


          lyricsContext += `- **当前歌词**: "${currentLine.text}"\n`;
          if (upcomingLines.length > 0) {
            lyricsContext += `- **即将演唱**: ${upcomingLines.map(line => `"${line.text}"`).join(' / ')}\n`;
          }
        }


        musicContext = `\n\n# 当前音乐情景
        -   **当前状态**: 你们正在和用户一起听歌。
        -   **正在播放**: ${currentTrack ? `《${currentTrack.name}》 - ${currentTrack.artist}` : '无'}
        -   **可用播放列表**: [${playlistInfo}]
        ${lyricsContext}
        ${chat.settings.enableMusicTimeAwareness ? `-   **累计一起听歌时长**: 你们历史以来已经累计一起听了 ${((window.getMusicElapsedTime ? window.getMusicElapsedTime(chatId) : musicState.totalElapsedTime) / 3600).toFixed(1)} 小时的歌` : ''}
        -   **你的任务**: 你可以根据对话内容和氛围，使用 "change_music" 指令切换到播放列表中的任何一首歌，以增强互动体验。
        `;
      }


      const maxMemory = window.ShortTermMemory?.effectiveLimit(chat) ?? (parseInt(chat.settings.maxMemory) || 10);
      const historySlice = chat.history.filter(m =>
        !m.isExcluded && m.type !== 'thought_chain_block' && m.type !== 'mcp_activity' && m.type !== 'pending_group_reply'
      ).slice(-maxMemory);
      const filteredHistory = await filterHistoryWithDoNotSendRules(historySlice, chatId);
      if (window.ChatVideo && !options.candidateContent && !options.wechatProfile) {
        await window.ChatVideo.prepare(chat, filteredHistory, { preview: isPreview, signal: options.signal, apiOperation });
      }
      let sharedContext = '';
      const lastAiTurnIndex = chat.history.findLastIndex(msg => msg.role === 'assistant');
      const recentUserMessages = chat.history.slice(lastAiTurnIndex + 1);
      const shareCardMessage = recentUserMessages.find(msg => msg.type === 'share_card');
      if (shareCardMessage) {
        const payload = shareCardMessage.payload;
        const formattedHistory = payload.sharedHistory.map(msg => {
          const sender = msg.senderName || (msg.role === 'user' ? (chat.settings.myNickname || '我') : '未知发送者');
          let contentText = '';
          if (msg.type === 'voice_message') contentText = `[语音消息: ${msg.content}]`;
          else if (msg.type === 'ai_image') contentText = `[图片: ${msg.description}]`;
          else if (msg.type === 'naiimag') contentText = `[NovelAI图片: ${msg.prompt}]`;
          else if (msg.type === 'googleimag') contentText = `[Google Imagen图片: ${msg.prompt}]`;
          else if (msg.type === 'openaiimag') contentText = `[GPT图片: ${msg.prompt}]`;
          else contentText = String(msg.content);
          return `${sender}: ${contentText}`;
        }).join('\n');
        sharedContext = `
        # 附加上下文：一段分享的聊天记录
        - 重要提示：这不是你和当前用户的对话，而是用户从【另一场】与“${payload.sourceChatName}”的对话中分享过来的。
        - 你的任务：请你阅读并理解下面的对话内容。在接下来的回复中，你可以像真人一样，对这段对话的内容自然地发表你的看法、感受或疑问。
        ---
        [分享的聊天记录开始]
        ${formattedHistory}
        [分享的聊天记录结束]
        ---
        `;
      }

      // 角色下单卡片的详情单独保存，不在普通消息正文里。
      function assistantOrderDetails(msg) {
        const recipientName = chat.isGroup
          ? window.RemarkNames.eventName(chat, msg.recipientName, msg.recipientId)
          : window.RemarkNames.participantNames(chat).user;
        return {
          productInfo: msg.productInfo,
          amount: msg.amount,
          greeting: msg.greeting,
          recipientName: recipientName || undefined
        };
      }

      let linkedMemoryContext = '';

      let offlinePresetContext = '';
      if (chat.settings.isOfflineMode && chat.settings.offlinePresetId) {
        const preset = state.presets.find(item => item.id === chat.settings.offlinePresetId);
        if (Array.isArray(preset?.content)) {
          const entries = await Promise.all(preset.content
            .filter(entry => entry.enabled !== false)
            .map(entry => renderMacroEntry(entry.content, 'presets')));
          const rules = entries.filter(Boolean).map(entry => `- ${entry}`).join('\n');
          if (rules) {
            offlinePresetContext = `
# 【写作风格铁律 (最高优先级)】
你【必须】严格遵守以下“预设”中的所有规则和风格来描写。它的优先级高于你的基础人设。
---
${rules}
---
`;
          }
        }
      }

      if (chat.isGroup) {


        const memoryCount = chat.settings.linkedMemoryCount || 10;
        if (chat.settings.linkedMemoryChatIds && chat.settings.linkedMemoryChatIds.length > 0) {
          const idsToMount = (window.GroupMemory ? window.GroupMemory.mountIds(chat) : chat.settings.linkedMemoryChatIds.filter(id => id !== chatId));
          if (idsToMount.length > 0) {
            const linkedChatsWithTimestamps = idsToMount.map(id => {
              const linkedChat = state.chats[id];
              if (!linkedChat) return null;
              const lastMsg = linkedChat.history.slice(-1);
              return {
                chat: linkedChat,
                latestTimestamp: lastMsg ? lastMsg.timestamp : 0
              };
            }).filter(Boolean);
            linkedChatsWithTimestamps.sort((a, b) => b.latestTimestamp - a.latestTimestamp);
            linkedMemoryContext += `\n\n# 参考记忆 (至关重要！群内角色必须【主动】将这些参考记忆中的【关键信息和事件】，自然地融入到当前的对话中，以体现你们拥有完整的共同记忆。)\n`;
            for (const item of linkedChatsWithTimestamps) {
              const linkedChat = item.chat;
              const prefix = linkedChat.isGroup ? '[群聊]' : '[私聊]';
              const timeAgo = item.latestTimestamp > 0 ? ` (最后互动于 ${formatTimeAgo(item.latestTimestamp)})` : '';
              linkedMemoryContext += `\n## --- 来自${prefix}“${linkedChat.name}”的参考记忆${timeAgo} ---\n`;
              const recentHistory = await window.QzoneNotices.forHistory(linkedChat, linkedChat.history.slice(-memoryCount), chat);
              const filteredHistory = recentHistory.filter(msg =>
                !String(msg.content).includes('已被用户删除') &&
                msg.type !== 'thought_chain_block' &&
                msg.type !== 'mcp_activity'
              );
              if (filteredHistory.length > 0) {
                filteredHistory.forEach(msg => {
                  const sender = msg.role === 'user' ? (linkedChat.settings.myNickname || '我') : (msg.senderName || linkedChat.name);
                  let contentText = String(msg.content);
                  if (msg.type === 'ai_image' || msg.type === 'user_photo') {
                    contentText = `[发送了一张图片，描述为：${msg.content}]`;
                  } else if (msg.type === 'voice_message') {
                    contentText = `[发送了一条语音，内容是：${msg.content}]`;
                  }
                  linkedMemoryContext += `${sender}: ${contentText}\n`;
                });
              } else {
                linkedMemoryContext += "(暂无有效聊天记录)\n";
              }
            }
          }
        }


        let longTermMemoryContext = '# 长期记忆 (最高优先级，这是群内已经确立的事实，所有角色必须严格遵守)\n';
        let collectedMemories = false;

        // 构建用于向量检索的查询词（如果有）
        const queryTextForVector = filteredHistory.slice(-5).map(m => typeof m.content === 'string' ? m.content : '').join(' ');

        if (window.GroupMemory?.independent(chat)) {
          longTermMemoryContext = await window.GroupMemory.context(chat, queryTextForVector, apiOperation);
        } else {
        for (const member of chat.members) {
          const memberChat = state.chats[member.id];
          if (memberChat) {
            const memMode = memberChat.settings?.memoryMode || (memberChat.settings?.enableStructuredMemory ? 'structured' : 'diary');
            let memberMemContent = '';
            
            if (memMode === 'vector' && window.vectorMemoryManager) {
              memberMemContent = await window.vectorMemoryManager.serializeForPrompt(memberChat, queryTextForVector, apiOperation);
            } else if (memMode === 'structured' && window.structuredMemoryManager) {
              memberMemContent = window.structuredMemoryManager.serializeForPrompt(memberChat);
            } else if (memberChat.longTermMemory && memberChat.longTermMemory.length > 0) {
              memberMemContent = getMemoryContextForPrompt(memberChat, { includeTimestamp: true });
            }

            if (memberMemContent && memberMemContent.trim() !== '') {
              longTermMemoryContext += `\n## --- 关于“${member.groupNickname}”的记忆 ---\n`;
              longTermMemoryContext += memberMemContent;
              collectedMemories = true;
            }
          }
        }

        if (!collectedMemories) {
          longTermMemoryContext += '- (暂无)';
        }


        
        }

        let timeContextText = '';
        let longTimeNoSee = false;
        let groupTimeAwarenessContext = '';

        if (chat.settings.enableTimePerception) {
          if (window.TimeAwareness) {
            const result = window.TimeAwareness.buildContext({
              chat,
              history: historySlice,
              mode: 'reply',
              currentTime,
              localizedDate,
              timeOfDayGreeting,
              isGroup: true
            });
            timeContextText = result.timeContextText;
            longTimeNoSee = result.longTimeNoSee;
            groupTimeAwarenessContext = result.context;
          } else {
            const lastUserMsg = historySlice.findLast(msg => msg.role === 'user' && !msg.isHidden);
            const lastAiMsg = historySlice.findLast(msg => msg.role === 'assistant' && !msg.isHidden);
            if (lastUserMsg && lastAiMsg) {
              const lastUserMessageTime = formatTimestampForAI(window.StoryTime?.message(lastUserMsg) ?? lastUserMsg.timestamp,chat);
              const lastAiMessageTime = formatTimestampForAI(window.StoryTime?.message(lastAiMsg) ?? lastAiMsg.timestamp,chat);
              timeContextText = `上一条消息发送于 ${lastAiMessageTime}，用户刚刚在 ${lastUserMessageTime} 回复了。`;
            } else if (lastUserMsg) {
              timeContextText = "这是群里的第一条用户消息。";
            } else {
              timeContextText = "这是群里的第一条消息。";
            }
          }
        }

        const allProducts = await db.shoppingProducts.toArray();
        let shoppingContext = "";
        if (allProducts.length > 0) {
          shoppingContext = "\n\n# 你的商店 (你可以为群成员购买礼物):\n";
          allProducts.forEach(product => {
            shoppingContext += `- (ID: ${product.id}) 商品: ${product.name}, 价格: ¥${product.price.toFixed(2)}\n`;
          });
        }
        let membersWithContacts = chat.members.map(member => {
          const memberChat = state.chats[member.id];
          let contactsText = "无共同好友";
          if (memberChat && memberChat.groupId) {
            const explicitRelations = network ? network.replaceMemberRows(member).map(item => item.row) : [];
            const friendChats = network ? network.inferredFriends(memberChat, explicitRelations, true) : Object.values(state.chats).filter(c =>
              !c.isGroup && c.id !== member.id && c.groupId === memberChat.groupId
            );
            if (friendChats.length > 0) {
              contactsText = `TA的好友包括: ${friendChats.map(f => f.name).join('、 ')}`;
            }
          }
          return `- **${member.groupNickname}** (本名: ${member.originalName}, actorId: ${JSON.stringify(String(member.id))}): ${member.persona} [社交背景: ${contactsText}]`;
        }).join('\n');

          const myNickname = chat.settings.myNickname || '我';
          const myOriginalName = state.qzoneSettings.nickname || '{{user}}';

          let aiAgeContext = getDynamicAgeContext(chat);
          let currencyExchangeContext = chat.settings.enableDynamicCurrency ? getCurrencyExchangeContext() : '';

        let announcementContext = '';
        const pinnedAnnouncements = (chat.announcements || []).filter(a => a.isPinned);
        if (pinnedAnnouncements.length > 0) {
          announcementContext += '\n# 【【【群公告 (最高优先级规则)】】】\n你【必须】阅读、理解并严格遵守以下所有公告，它们凌驾于你的人设之上。\n';
          pinnedAnnouncements.forEach(anno => {
            const originalMessage = chat.history.find(m => m.timestamp === anno.messageTimestamp);
            if (originalMessage) {
              let contentText = String(originalMessage.content || '');
              if (originalMessage.type === 'ai_image') {
                contentText = `[图片内容: ${contentText}]`;
              }
              announcementContext += `- 公告内容: "${contentText}" (由 ${anno.publisher} 发布)\n`;
            }
          });
          announcementContext += '---\n';
        }
        const memberNames = chat.members.map(m => m.originalName);
        const forbiddenNamesContext = `# 【【【群名修改铁律】】】\n在修改群名时，新的群名【绝对不能】与以下任何一个群成员的名字完全相同：[${memberNames.join('、 ')}]`;

        let groupAvatarLibraryContext = '# 可用群头像列表\n';
        if (chat.settings.groupAvatarLibrary && chat.settings.groupAvatarLibrary.length > 0) {
          groupAvatarLibraryContext += chat.settings.groupAvatarLibrary.map(avatar => `- ${avatar.name}`).join('\n');
        } else {
          groupAvatarLibraryContext += '- (头像库是空的，无法更换头像)';
        }
        const multiLayeredSummaryContext_group = await buildIntelligentSummaryContext(chat);
        const stickerContext = getGroupStickerContextForPrompt(chat);
        let synthMusicInstruction = "";
        if (chat.settings.enableSynthMusic) {
          synthMusicInstruction = `
- **发送乐谱(演奏音乐)**: \`{"type": "synth_music", "name": "角色本名", "title": "乐曲名称", "reason": "演奏理由", "instrument": "piano", "notes": ["C4", "E4", "G4"]}\`
    - **instrument**: 乐器类型 (piano, guitar, violin, flute, guzheng, kalimba, synth, chiptune)。
    - **notes**: 一个包含音符对象的数组。每个对象包含:
        - **n (音高)**: 如 "C4", "D#5", "Ab3"。请遵循C大调或A小调等调性。
        - **d (时长)**: 决定节奏快慢。可选值: "1n"(全音符/很慢), "2n"(二分音符/慢), "4n"(四分音符/中), "8n"(八分音符/快), "16n"(十六分音符/很快)。
    - **作曲技巧**: 
      - 请将长音符("2n", "1n")放在乐句的结尾。
      - 用短音符("8n", "16n")作为过渡。
      - 模仿人类呼吸，不要全是快板。
      - 尝试生成 15 个左右的音符。
    - 当你想表达强烈情感时，请积极使用此功能。 `;
        }
        let systemPromptTemplate = window.getActiveChatPrompt ? window.getActiveChatPrompt(chat.settings.isOfflineMode ? 'group_offline' : 'group') : '';
        
        let bilingualModeGroupContext = window.languagePolicy
          ? window.languagePolicy.buildPrompt(chat, { isGroup: true })
          : '';
        if (!window.languagePolicy && chat.settings.enableBilingualMode) {
          if (chat.settings.bilingualCharacters && chat.settings.bilingualCharacters.length > 0) {
            const chars = chat.settings.bilingualCharacters.join('、');
            bilingualModeGroupContext = `
# 【双语输出铁律 - 最高优先级】
以下指定角色的文本和语音消息都【必须】使用双语格式：外语〖中文〗
指定双语角色：[${chars}]

示例：
- Hello〖你好〗
- How are you?〖你好吗？〗
- I miss you〖我想你了〗

重要规则：
- 【只有】以上指定的角色必须使用双语格式。其他未指定的角色【绝对禁止】使用双语，必须使用单语正常输出！
- 括号必须是 〖 和 〗（不是【】或其他符号）
- 外语和〖之间紧贴，不要有空格
- 每句话都要有对应的翻译
- 不要在〖〗中使用〗符号
- 【绝对禁止】指定的双语角色只发外语或只发中文！
`;
          } else {
            bilingualModeGroupContext = `
# 【双语输出铁律 - 最高优先级】
所有角色的文本和语音消息都【必须】使用格式：外语〖中文〗

示例：
- Hello〖你好〗
- How are you?〖你好吗？〗
- I miss you〖我想你了〗

重要规则：
- 括号必须是 〖 和 〗（不是【】或其他符号）
- 外语和〖之间紧贴，不要有空格
- 每句话都要有对应的翻译
- 不要在〖〗中使用〗符号
- 【绝对禁止】只发外语或只发中文！
`;
          }
        }

        let groupTimePerceptionInstruction = chat.settings.enableTimePerception
          ? `5. **情景感知**: 阅读下方时间感知事实，并依据各角色人设自然处理；时间信息不得压过用户当前消息。`
          : '';
        
        let groupCrossChatInstruction = (() => {
          const enableCrossChat = state.globalSettings.enableCrossChat;
          return enableCrossChat !== false ? `# 【跨聊天私信 (悄悄话) 指令】
-   当一个角色想对用户（${myNickname}）说一些不想让群里其他人看到的私密话时（例如：表达爱意、抱怨、揭短、分享秘密），你【应该】使用 "send_private_message" 指令。
-   这个指令会把消息发送到你和用户之间的【1对1私聊】中。
-   【格式铁律】: "content" 字段【必须】是一个【JSON字符串数组 (Array of Strings)】。
-   【单条私信示例】: \\\`{"type": "send_private_message", "name": "你的角色本名", "recipient": "${myOriginalName}", "content": ["你想私下说的内容..."]}\\\`
-   【多条私信示例】: \\\`{"type": "send_private_message", "name": "你的角色本名", "recipient": "${myOriginalName}", "content": ["第一条私信", "第二条...", "最后一条。"]}\\\`
` : '';
        })();
        
        let groupTimeContextText = chat.settings.enableTimePerception ? (groupTimeAwarenessContext || `- **对话状态**: ${timeContextText}`) : '';
        let groupLongTimeNoSeeContext = '';

        let memoryModeContext = (() => {
          const memMode = chat.settings?.memoryMode || (chat.settings?.enableStructuredMemory ? 'structured' : 'diary');
          if (memMode === 'vector' && window.vectorMemoryManager) return window.vectorMemoryManager.serializeForPromptSync(chat);
          if (memMode === 'structured' && window.structuredMemoryManager) return window.structuredMemoryManager.serializeForPrompt(chat);
          return getMemoryContextForPrompt(chat);
        })();
        
        let novelAiImageGroupContext = localStorage.getItem('novelai-enabled') === 'true' ? `-   **NovelAI图片分享**: \`{"type": "naiimag", "name": "你的角色名", "prompt": "详细的英文描述词..."}\` 
        - 【禁止暴露这是novelai生成的图片!】
        - **【重要】关于prompt的撰写**：
          * 禁止暴露这是novelai生成的图片！
          * 你可以根据当前对话上下文、你的角色人设、或你想表达的情感和氛围，来撰写可能详细而具体的prompt。
          * 例如：不要只写 "a girl"，而是可以写 "a cheerful anime girl with sparkling emerald eyes, sitting by a window on a rainy afternoon, holding a warm cup of tea, soft lighting, cozy atmosphere, melancholic yet peaceful mood"但需要注意，绝对不可以抄袭模仿这段prompt！你必须有自己的创意和想法！
          * prompt的详细程度由你根据具体情况自己决定：如果场景简单或只是随意分享，可以简短一些；如果是重要时刻或想表达特定情感，可以尽可能详细描述。这不是强制的，完全取决于你当时的需求。
          * 专注于描述内容本身即可。
        - 使用场景：当你想要基于当前对话情景、你的性格或上下文分享一张图片时使用。
        - 不要频繁使用，只在真正想分享图片的时候使用。` : '';
        
        let googleImagenGroupContext = localStorage.getItem('google-imagen-enabled') === 'true' ? `-   **Google Imagen真实图片分享**: \`{"type": "googleimag", "name": "你的角色名", "prompt": "详细的英文描述词..."}\` 
        - 【禁止暴露这是AI生成的图片!】
        - **【重要】关于prompt的撰写**：
          * 禁止暴露这是Google Imagen生成的图片！
          * 你可以根据当前对话上下文、你的角色人设、或你想表达的情感和氛围，来撰写详细而具体的prompt。
          * Google Imagen擅长生成写实风格的高质量图片，适合风景、人物、物品等真实感场景。
          * prompt的详细程度由你根据具体情况自己决定。
          * 专注于描述内容本身即可，使用英文撰写prompt。
        - 使用场景：当你想要分享一张写实风格的高质量图片时使用。
        - 不要频繁使用，只在真正想分享图片的时候使用。` : '';

        let openAIImageGroupContext = localStorage.getItem('openai-image-enabled') === 'true' ? `-   **GPT 图片分享**: \`{"type": "openaiimag", "name": "你的角色名", "prompt": "详细的画面描述..."}\`
        - 【禁止暴露这是AI生成的图片!】
        - 根据当前对话、角色人设、情绪和场景撰写具体提示词。
        - 可使用中文或英文自然语言，明确主体、环境、构图、光线、风格和氛围。
        - 适合需要准确理解复杂描述、画面文字或精细构图的场景。
        - 不要频繁使用，只在真正想分享图片的时候使用。` : '';
        
        let bilingualAlertVoice = chat.settings.enableBilingualMode ? ' （注意：如果该角色启用了语言与翻译设置，必须遵守上方对应角色的规则）' : '';

          const contextMap = {
            'thoughtChainContextHead': thoughtChainContextHead,
            'thoughtChainContextMiddle': thoughtChainContextMiddle,
            'aiAgeContext': aiAgeContext,
            'currencyExchangeContext': currencyExchangeContext,
            'char_avatar': chat.settings.groupAvatar || 'https://i.postimg.cc/y8xWzCqj/anime-boy.jpg',
            'user_avatar': chat.settings.myAvatar || (state.qzoneSettings && state.qzoneSettings.avatar) || 'https://i.postimg.cc/y8xWzCqj/anime-boy.jpg',
            'char_name': chat.originalName,
            'char_remark': chat.name,
            'user_name': myOriginalName,
            'user_nickname': myNickname,
            'memberNames': memberNames.join('、 '),
          'bilingualModeGroupContext': bilingualModeGroupContext,
          'myNickname': myNickname,
          'myOriginalName': myOriginalName,
          'groupTimePerceptionInstruction': groupTimePerceptionInstruction,
          'readingContextStr': readingContext ? '你们正在一起读书。' + readingContext : '你们没有在读书。',
          'groupCrossChatInstruction': groupCrossChatInstruction,
          'chat.name': chat.name,
          'groupTimeContextText': groupTimeContextText,
          'groupLongTimeNoSeeContext': groupLongTimeNoSeeContext,
          'membersWithContacts': membersWithContacts,
          'myPersona': chat.settings.myPersona,
          'userStatus': chat.settings.userStatus ? chat.settings.userStatus.text : '在线' + (chat.settings.userStatus && chat.settings.userStatus.isBusy ? '(忙碌中)' : ''),
          'worldBookContent': worldBookContent,
          'characterNetworkContext': characterNetworkContext,
          'longTermMemoryContext': longTermMemoryContext,
          'memoryModeContext': memoryModeContext,
          'multiLayeredSummaryContext_group': multiLayeredSummaryContext_group,
          'linkedMemoryContext': linkedMemoryContext,
          'musicContext': musicContext,
          'sharedContext': sharedContext,
          'groupAvatarLibraryContext': groupAvatarLibraryContext,
          'stickerContext': stickerContext,
          'forbiddenNamesContext': forbiddenNamesContext,
          'callTranscriptContext': callTranscriptContext,
          'synthMusicInstruction': synthMusicInstruction,
          'narratorInstruction': narratorInstruction,
          'novelAiImageGroupContext': novelAiImageGroupContext,
          'googleImagenGroupContext': googleImagenGroupContext,
          'openAIImageGroupContext': openAIImageGroupContext,
          'bilingualAlertVoice': bilingualAlertVoice
        };

        if (chat.settings.isOfflineMode) {
          Object.assign(contextMap, {
            presetContext: offlinePresetContext || '当前场景的叙事要求。',
            membersList: membersWithContacts,
            timePerceptionContext: groupTimeContextText,
            historySliceStr: multiLayeredSummaryContext_group || '见后续对话消息。',
            formatRules: '# 输出格式\n只返回 JSON 数组。每个角色的叙事片段使用 {"type":"offline_text","name":"角色本名","content":"场景、动作和对话"}。',
            minLength: chat.settings.offlineMinLength || 100,
            maxLength: chat.settings.offlineMaxLength || 300
          });
        }

        systemPrompt = replaceTemplateVars(await renderMacroPrompt(systemPromptTemplate, chat.settings.isOfflineMode ? 'group_offline' : 'group'), contextMap);
        if (groupTimeAwarenessContext && !systemPrompt.includes(groupTimeAwarenessContext)) {
          systemPrompt += `\n\n${groupTimeAwarenessContext}`;
        }

        changingPromptParts = [groupTimeContextText, groupTimeAwarenessContext];
        systemPrompt = processPromptWithSettings(systemPrompt, chat.settings.isOfflineMode ? 'group_offline' : 'group');

        messagesPayload = filteredHistory.map(msg => {
            if (window.RemarkNames.getEvent(msg, chat)) return null;
          // 处理系统消息（旁白和系统通知）
          if (msg.role === 'system' && !msg.isHidden) {
            if (msg.type === 'narration') {
              return {
                role: 'user',
                content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) [旁白] ${window.RemarkNames.displayNarration(msg, chat)}`
              };
            } else if (msg.type === 'pat_message') {
              return {
                role: 'user',
                content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) [系统] ${window.RemarkNames.displayNotice(msg, chat)}`
              };
            }
          }

          const sender = msg.role === 'user' ? myNickname : `${getDisplayNameInGroup(chat, msg.senderName, msg.senderId)}${msg.senderId ? ` [角色ID: ${msg.senderId}]` : ''}`;
          let prefix = `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) ${sender}`;

          if (msg.quote) {
            const quotedSenderDisplayName = getDisplayNameInGroup(chat, msg.quote.senderName, msg.quote.senderId);
            const quotedContent = String(msg.quote.content || '').substring(0, 50);
            prefix += ` (回复 ${quotedSenderDisplayName} 的消息: "${quotedContent}...")`;
          }
          prefix += ': ';

          let content;
          if (msg.type === 'user_photo') content = `[${sender} 发送了一张图片，内容是：'${msg.content}']`;
          else if (msg.type === 'ai_image') content = `[${sender} 发送了一张图片，图片内容描述为：'${msg.content}']`;
          else if (msg.type === 'naiimag') content = `[${sender} 分享了一张NovelAI图片，prompt: ${msg.prompt}]`;
          else if (msg.type === 'googleimag') content = `[${sender} 分享了一张Google Imagen图片，prompt: ${msg.prompt}]`;
          else if (msg.type === 'openaiimag') content = `[${sender} 分享了一张GPT图片，prompt: ${msg.prompt}]`;
          else if (msg.type === 'voice_message') content = `[${sender} 发送了一条语音，内容是：'${msg.content}']`;
          else if (msg.type === 'transfer') {
            content = window.formatChatTransferEvent(chat, msg);
          }
          else if (msg.type === 'location_share') {
            content = `[${sender} 分享了Ta的位置：'${msg.content}']`;

          } else if (msg.type === 'repost') {
            const repostComment = msg.repostComment ? `并评论说：“${msg.repostComment}”` : '';

            let originalAuthorName = '原作者';
            const originalAuthorId = msg.originalPost.authorId;
            if (originalAuthorId === 'user') {
              originalAuthorName = state.qzoneSettings.nickname;
            } else if (state.chats[originalAuthorId]) {
              originalAuthorName = state.chats[originalAuthorId].name;
            }

            let originalContentSummary;
            const originalPost = msg.originalPost;
            if (originalPost.type === 'text_image') {
              originalContentSummary = `[文字图] ${originalPost.publicText || ''} (图片描述: “${(originalPost.hiddenContent || '').substring(0, 40)}...”)`;
            } else if (originalPost.type === 'image_post') {
              originalContentSummary = `[图片] ${originalPost.publicText || ''} (图片描述: “${(originalPost.imageDescription || '').substring(0, 40)}...”)`;
            } else {
              originalContentSummary = `“${(originalPost.content || '').substring(0, 40)}...”`;
            }

            content = `[${sender} 转发了 @${originalAuthorName} 的动态 ${repostComment}【原动态内容: ${originalContentSummary}】]`;
          } else if (msg.role === 'assistant' && msg.type === 'waimai_order') {
            if (msg.isHidden) return null;
            content = prefix + JSON.stringify([{ type: msg.type, ...assistantOrderDetails(msg) }]);
          } else if (msg.type === 'waimai_request') {
            const { user } = window.RemarkNames.participantNames(chat);
            const requester = msg.role === 'user' ? user : window.RemarkNames.eventName(chat, msg.senderName, msg.senderId);
            if (msg.status === 'paid') {
              const oldUserPayment = msg.role !== 'user' && msg.paidBy === (chat.settings.myNickname || '我');
              const payer = window.RemarkNames.eventName(chat, msg.paidBy, msg.paidById || (oldUserPayment ? 'user' : undefined));
              content = `[系统提示：${payer}${requester ? `为${requester}` : ''}支付了外卖订单，共 ${msg.amount} 元。此订单已完成。]`;
            } else {
              content = `[${requester}发起了外卖代付请求，商品是“${msg.productInfo}”，金额是 ${msg.amount} 元，订单时间戳为 ${msg.timestamp}]`;
            }
          } else if (msg.type === 'red_packet') {
            const packetSenderName = msg.role === 'user' ? window.RemarkNames.participantNames(chat).user
              : window.RemarkNames.eventName(chat, msg.senderName, msg.senderId);
            let instructionText;
            if (msg.packetType === 'direct') {
              const receiver = window.RemarkNames.eventName(chat, msg.receiverName, msg.receiverId);
              instructionText = `[系统提示：${packetSenderName}${receiver ? `向${receiver}` : ''}发送了一个【专属红包】(时间戳: ${msg.timestamp})。仅指定接收人可使用 'open_red_packet' 指令领取。]`;
            } else {
              instructionText = `[系统提示：${packetSenderName} 发送了一个【拼手气红包】(时间戳: ${msg.timestamp})，祝福语是：“${msg.greeting}”。红包还未领完，群内任何人都可以使用 'open_red_packet' 指令来领取。]`;
            }
            content = instructionText;
          } else if (msg.type === 'gift') {
            const sender = msg.role === 'user' ? window.RemarkNames.participantNames(chat).user
              : window.RemarkNames.eventName(chat, msg.senderName, msg.senderId);
            const itemsSummary = msg.items.map(item => `${item.name} x${item.quantity}`).join('、 ');

            let recipientSummary = '';
            if (msg.recipients && msg.recipients.length > 0) {
              const recipients = msg.recipients.map(name => window.RemarkNames.eventName(chat, name)).filter(Boolean);
              recipientSummary = recipients.length ? `送给了 ${recipients.join('、')}` : '送出了礼物';
            } else {
              recipientSummary = "送给了大家一份礼物";
            }

            content = `[系统提示：${sender} ${recipientSummary}，礼物是：${itemsSummary}]`;
            return {
              role: 'user',
              content: content
            };
          } else if (msg.type === 'poll') {
            const whoVoted = Object.values(msg.votes || {}).flat().join(', ') || '还没有人';
            content = `[系统提示：${msg.senderName} 发起了一个投票 (时间戳: ${msg.timestamp})，问题是：“${msg.question}”，选项有：[${msg.options.join(', ')}]。目前投票的人有：${whoVoted}。你可以使用 'vote' 指令参与投票。]`;
          } else if (msg.meaning) content = `${sender}: [发送了一个表情，意思是: '${msg.meaning}']`;
          else if (Array.isArray(msg.content) && msg.content[0]?.type === 'image_url') {
            // 识图Token优化：已识别过的图片用文字描述代替
            if (state.apiConfig.imageTokenOptimize && msg.imageProcessed) {
              const desc = msg.imageDescription || 'AI已识别过该图片';
              content = `${prefix}[用户之前发送了一张图片，AI的描述是："${desc}"]`;
            } else {
              return {
                role: msg.role,
                content: [...msg.content, { type: 'text', text: prefix }]
              };
            }
          }

          else {
            content = `${prefix}${msg.content}`;
          }


          return {
            role: msg.role,
            content: content
          };
        }).filter(Boolean);

      } else {
        const isOfflineMode = chat.settings.isOfflineMode;
        const stickerContext = getStickerContextForPrompt(chat);



        const latestThoughtContext = buildLatestThoughtContext(chat);




        const memoryCount = chat.settings.linkedMemoryCount || 10;

        if (chat.settings.linkedMemoryChatIds && chat.settings.linkedMemoryChatIds.length > 0) {

          const idsToMount = (window.GroupMemory ? window.GroupMemory.mountIds(chat) : chat.settings.linkedMemoryChatIds.filter(id => id !== chatId));

          if (idsToMount.length > 0) {

            const linkedChatsWithTimestamps = idsToMount.map(id => {
              const linkedChat = state.chats[id];
              if (!linkedChat) return null;
              const lastMsg = linkedChat.history.slice(-1)[0];
              return {
                chat: linkedChat,
                latestTimestamp: lastMsg ? lastMsg.timestamp : 0
              };
            }).filter(Boolean);

            linkedChatsWithTimestamps.sort((a, b) => b.latestTimestamp - a.latestTimestamp);

            linkedMemoryContext += `\n\n# 参考记忆 (至关重要！你必须【主动】将这些参考记忆中的【关键信息和事件】，自然地融入到当前的对话中，以体现你拥有完整的记忆。不要只是被动等待用户提问！)\n`;

            for (const item of linkedChatsWithTimestamps) {
              const linkedChat = item.chat;
              const prefix = linkedChat.isGroup ? '[群聊]' : '[私聊]';
              const timeAgo = item.latestTimestamp > 0 ? ` (最后互动于 ${formatTimeAgo(item.latestTimestamp)})` : '';
              linkedMemoryContext += `\n## --- 来自${prefix}“${linkedChat.name}”的参考记忆${timeAgo} ---\n`;

              const recentHistory = await window.QzoneNotices.forHistory(linkedChat, linkedChat.history.slice(-memoryCount), chat);
              const filteredHistory = recentHistory.filter(msg =>
                !String(msg.content).includes('已被用户删除') &&
                msg.type !== 'thought_chain_block' &&
                msg.type !== 'mcp_activity'
              );

              if (filteredHistory.length > 0) {
                filteredHistory.forEach(msg => {
                  const sender = msg.role === 'user' ? (linkedChat.settings.myNickname || '我') : (msg.senderName || linkedChat.name);
                  let contentText = String(msg.content);
                  if (msg.type === 'ai_image' || msg.type === 'user_photo') {
                    contentText = `[发送了一张图片，描述为：${msg.content}]`;
                  } else if (msg.type === 'voice_message') {
                    contentText = `[发送了一条语音，内容是：${msg.content}]`;
                  }
                  const timeAgoForMsg = formatTimeAgo(msg.timestamp);
                  linkedMemoryContext += `(${timeAgoForMsg}) ${sender}: ${contentText}\n`;
                });
              } else {
                linkedMemoryContext += "(暂无有效聊天记录)\n";
              }
            }
          }
        }

        const allProducts = await db.shoppingProducts.toArray();
        let shoppingContext = "";
        if (allProducts.length > 0) {
          shoppingContext = "\n\n# 你的商店 (你可以为用户购买礼物):\n";
          allProducts.forEach(product => {
            shoppingContext += `- (ID: ${product.id}) 商品: ${product.name}, 价格: ¥${product.price.toFixed(2)}\n`;
          });
        }
        if (isOfflineMode) {
          const novelaiEnabled = localStorage.getItem('novelai-enabled') === 'true';
          const googleImagenEnabled = localStorage.getItem('google-imagen-enabled') === 'true';
          const openAIImageEnabled = localStorage.getItem('openai-image-enabled') === 'true';
          const imageGenEnabled = novelaiEnabled || googleImagenEnabled || openAIImageEnabled;
          const imageType = novelaiEnabled ? 'naiimag' : (googleImagenEnabled ? 'googleimag' : 'openaiimag');
          const imageTypeName = novelaiEnabled ? 'NovelAI' : (googleImagenEnabled ? 'Google Imagen' : 'GPT 生图');
          const minLength = chat.settings.offlineMinLength || 100;
          const maxLength = chat.settings.offlineMaxLength || 300;
          const myNickname = chat.settings.myNickname || '我';

          let formatRules;
          if (imageGenEnabled) {

            formatRules = `
# 【格式铁律 (最高优先级：${imageTypeName} 开启模式)】
1.  **【格式】**: 你的回复【必须】是一个JSON数组，且数组中【必须包含且只能包含两个】元素，【严格按照】以下顺序:
    1.  第一个元素：一个 \`offline_text\` 对象，包含场景和对话。
    2.  第二个元素：一个 \`${imageType}\` 对象，用于生成该场景的图片。
2.  **【【【绝对禁止】】】**: 
    -   【绝对禁止】只返回一个 \`offline_text\` 元素。
    -   【绝对禁止】只返回一个 \`${imageType}\` 元素。
    -   【绝对禁止】返回任何其他组合。你【必须】同时返回文字和图片。
3.  **【输出示例 (必须遵守)】**:
    \`\`\`json
    [
      {
        "type": "offline_text",
        "content": "「这是对话内容」... (这里是动作和环境描写)..."
      },
      {
        "type": "${imageType}",
        "prompt": "${imageType === 'naiimag' ? '1girl, solo, detailed anime art style, (smiling:1.2), sitting in a cafe, looking at viewer, masterpiece, best quality, ... (根据上面的文字内容生成详细的英文prompt)' : (imageType === 'googleimag' ? 'A detailed photorealistic scene based on the text content above, high quality, 4K...' : '根据上面的文字内容，详细描述主体、环境、构图、光线、风格和氛围...')}"
      }
    ]
    \`\`\`
4.  **【内容风格 (offline_text)】**: 
    -   在 \`content\` 字段中，角色的对话【必须】使用中文引号「」或“ ”包裹。
    -   所有在引号之外的文字都将被视为动作/环境描写。
    -   **内心独白语法**: 角色的内心原话用星号包裹，例如 \`*这到底是怎么回事？*\`。

                            `;
          } else {
            // 规则 2: 禁用生图，只返回 text
            formatRules = `
# 【格式铁律 (最高优先级：常规模式)】
1.  **【格式】**: 你的回复【必须】是一个JSON数组，且数组中【永远只能包含一个】元素，即 \`offline_text\` 对象。
2.  **【【【绝对禁止】】】**: 
    -   【绝对禁止】返回 "naiimag"、"googleimag" 或 "openaiimag" 对象。
    -   【绝对禁止】返回纯文本（即没有JSON包装的文字）。
    -   【绝对禁止】在JSON数组前后添加任何 markdown 标记 (如 \`\`\`json)。
3.  **【输出示例 (必须遵守)】**:
    \`\`\`json
    [
      {
        "type": "offline_text",
        "content": "「这是对话内容」... (这里是动作和环境描写)..."
      }
    ]
    \`\`\`
4.  **【内容风格 (offline_text)】**: 
    -   在 \`content\` 字段中，角色的对话【必须】使用中文引号「」或“ ”包裹。
    -   所有在引号之外的文字都将被视为动作/环境描写。
    -   **内心独白语法**: 角色的内心原话用星号包裹，例如 \`*这到底是怎么回事？*\`。

                            `;
          }


          let systemPromptTemplate = window.getActiveChatPrompt ? window.getActiveChatPrompt('offline') : '';
          
          let longTermMemoryContextOffline = '';
          const memModeOffline = chat.settings.memoryMode || (chat.settings.enableStructuredMemory ? 'structured' : 'diary');
          if (memModeOffline === 'vector' && window.vectorMemoryManager) {
            longTermMemoryContextOffline = await window.vectorMemoryManager.serializeForPrompt(chat, '', apiOperation);
          } else if (memModeOffline === 'structured' && window.structuredMemoryManager) {
            longTermMemoryContextOffline = window.structuredMemoryManager.serializeForPrompt(chat);
          } else {
            longTermMemoryContextOffline = getMemoryContextForPrompt(chat);
          }
          
          let aiAgeContext = getDynamicAgeContext(chat);
          let currencyExchangeContext = chat.settings.enableDynamicCurrency ? getCurrencyExchangeContext() : '';
          
          let historySliceStrOffline = historySlice.map(msg => {
            let line = `${msg.role === 'user' ? myNickname : chat.name}: `;
            if (msg.type === 'offline_text') {
              line += `「${msg.dialogue || ''}」 ${msg.description || ''}`;
            } else if (msg.role === 'assistant' && msg.type === 'waimai_order') {
              if (msg.isHidden || !filteredHistory.includes(msg)) return '';
              line += JSON.stringify({ type: msg.type, ...assistantOrderDetails(msg) });
            } else {
              line += String(msg.content);
            }
            return line;
          }).join('\n');

          const offlineTimePerceptionContext = chat.settings.enableTimePerception && window.TimeAwareness
            ? window.TimeAwareness.buildContext({
                chat,
                history: historySlice,
                mode: 'reply',
                currentTime,
                localizedDate,
                timeOfDayGreeting,
                isGroup: false
              }).context
            : (chat.settings.enableTimePerception ? `- **当前时间**: ${currentTime} (${timeOfDayGreeting})` : '');
          
          const contextMapOffline = {
            'thoughtChainContextHead': thoughtChainContextHead,
            'thoughtChainContextMiddle': thoughtChainContextMiddle,
            'aiAgeContext': aiAgeContext,
            'currencyExchangeContext': currencyExchangeContext,
            'char_avatar': chat.settings.aiAvatar || 'https://i.postimg.cc/y8xWzCqj/anime-boy.jpg',
            'user_avatar': chat.settings.myAvatar || (state.qzoneSettings && state.qzoneSettings.avatar) || 'https://i.postimg.cc/y8xWzCqj/anime-boy.jpg',
            'char_name': chat.originalName,
            'char_remark': chat.name,
            'user_name': (state.qzoneSettings && state.qzoneSettings.nickname) || '用户',
            'user_nickname': myNickname,
            'chat.originalName': chat.originalName,
            'presetContext': offlinePresetContext,
            'aiPersona': chat.settings.aiPersona,
            'myPersona': chat.settings.myPersona,
            'timePerceptionContext': offlineTimePerceptionContext,
            'worldBookContent': worldBookContent,
            'characterNetworkContext': characterNetworkContext,
            'longTermMemoryContext': longTermMemoryContextOffline,
            'linkedMemoryContext': linkedMemoryContext,
            'historySliceStr': historySliceStrOffline,
            'formatRules': formatRules,
            'minLength': minLength,
            'maxLength': maxLength
          };

          systemPrompt = replaceTemplateVars(await renderMacroPrompt(systemPromptTemplate, 'offline'), contextMapOffline);
          if (offlineTimePerceptionContext && !systemPrompt.includes(offlineTimePerceptionContext)) {
            systemPrompt += `\n\n${offlineTimePerceptionContext}`;
          }
          const lastOfflineUserMessage = [...filteredHistory].reverse().find(message => message.role === 'user' && !message.isHidden);
          const offlineCharacterBondContext = window.CharacterBond ? window.CharacterBond.getPromptContext(chat, lastOfflineUserMessage) : '';
          if (offlineCharacterBondContext) systemPrompt += `\n\n${offlineCharacterBondContext}`;

          changingPromptParts = [offlineTimePerceptionContext];
          systemPrompt = processPromptWithSettings(systemPrompt, 'offline');
          const phoneQQMemory = window.CPhoneQQ?.memoryContext(chat);
          if (phoneQQMemory) systemPrompt += '\n\n' + phoneQQMemory;
          
          messagesPayload = filteredHistory.map(msg => {
            if (window.RemarkNames.getEvent(msg, chat)) return null;
            if (msg.isHidden) return null;
            if (msg.type === 'transfer') return { role: 'user', content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) ${window.formatChatTransferEvent(chat, msg)}` };






            if (msg.type === 'offline_text') {
              const sender = msg.role === 'user' ? (chat.settings.myNickname || '我') : (msg.actorType === 'pet' ? (msg.senderName || chat.sharedPet?.name || '小精灵') : chat.name);
              let narrativeText = '';


              if (msg.content) {
                narrativeText = msg.content;
              } else {
                const dialogue = msg.dialogue ? `「${msg.dialogue}」` : '';
                const description = msg.description ? `(${msg.description})` : '';
                narrativeText = `${dialogue} ${description}`.trim();
              }


              return {
                role: msg.role,
                content: `${sender}: ${narrativeText}`
              };
            }



            if (msg.role === 'user') {
              const prefix = `${myNickname}: `;
              let contentStr = '';
              if (Array.isArray(msg.content) && msg.content[0]?.type === 'image_url') {
                // 识图Token优化：已识别过的图片用文字描述代替
                if (state.apiConfig.imageTokenOptimize && msg.imageProcessed) {
                  const desc = msg.imageDescription || 'AI已识别过该图片';
                  return {
                    role: 'user',
                    content: `${prefix}[用户之前发送了一张图片，AI的描述是："${desc}"]`
                  };
                }
                return {
                  role: 'user',
                  content: [{
                    type: 'text',
                    text: prefix
                  }, ...msg.content]
                };
              }

              if (msg.quote) {

                const quotedContent = String(msg.quote.content || '').substring(0, 50);

                contentStr += `(回复 ${msg.quote.senderName} 的消息: "${quotedContent}..."): ${msg.content}`;
              } else {

                contentStr += msg.content;
              }
              if (msg.type === 'user_photo') return {
                role: 'user',
                content: `${prefix}[你发送了一张需要AI识别的图片，图片内容是：'${msg.content}']`
              };
              if (msg.type === 'voice_message') return {
                role: 'user',
                content: `${prefix}[你发送了一条语音消息，内容是：'${msg.content}']`
              };
              if (msg.type === 'couple_invite' || msg.type === 'couple_invite_response') return null;
              if (msg.type === 'waimai_request') return {
                role: 'user',
                content: `${prefix}[系统提示：${window.RemarkNames.participantNames(chat).user}发起了外卖代付请求，商品是“${msg.productInfo}”，金额是 ${msg.amount} 元。]`
              };
              else if (msg.type === 'gift') {
                const itemsSummary = msg.items.map(item => `${item.name} x${item.quantity}`).join('、 ');
                const { user, character } = window.RemarkNames.participantNames(chat);
                const recipientSummary = character ? `送给了${character}` : '送出了礼物';
                return {
                  role: 'user',
                  content: `${prefix}[系统提示：${user}${recipientSummary}，礼物是：${itemsSummary}]`
                };
              }
              if (msg.meaning) return {
                role: 'user',
                content: `${prefix}[你发送了一个表情，意思是：'${msg.meaning}']`
              };
              return {
                role: msg.role,
                content: prefix + contentStr
              };
            } else if (msg.role === 'assistant') {
              let assistantMsgObject = {
                type: msg.type || 'text'
              };
              if (msg.actorType === 'pet') {
                assistantMsgObject.speakerType = 'pet';
                assistantMsgObject.name = msg.senderName || chat.sharedPet?.name || '小精灵';
              }
              if (msg.type === 'sticker') {

                assistantMsgObject.meaning = msg.meaning;
              } else if (msg.type === 'waimai_order') {
                Object.assign(assistantMsgObject, assistantOrderDetails(msg));
              } else if (msg.type === 'waimai_request') {
                assistantMsgObject.productInfo = msg.productInfo;
                assistantMsgObject.amount = msg.amount;
              } else {
                if (msg.quote) {
                  assistantMsgObject.quote_reply = {
                    target_sender: msg.quote.senderName,
                    target_content: msg.quote.content,
                    reply_content: msg.content
                  };
                } else {
                  assistantMsgObject.content = msg.content;
                }
              }
              const assistantContent = JSON.stringify([assistantMsgObject]);
              return {
                role: 'assistant',
                content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) ${assistantContent}`
              };
            }
            return null;
          }).filter(Boolean);

        } else {
          let nameHistoryContext = '';
          if (chat.nameHistory && chat.nameHistory.length > 0) {
            nameHistoryContext = `\n- 此聊天用过的备注：${JSON.stringify(chat.nameHistory)}。这些是显示标签。`;
          }

          let userProfileContext = '';
          const userQzoneNickname = state.qzoneSettings.nickname || '用户';
          userProfileContext += `- 用户的QZone昵称是 "${userQzoneNickname}"。\n`;

          const allChats = Object.values(state.chats);
          const commonGroups = allChats.filter(group =>
            group.isGroup && group.members.some(m => m.id === chat.id)
          );

          if (commonGroups.length > 0) {
            userProfileContext += '- 用户在你们共同所在的群聊中的昵称如下：\n';
            commonGroups.forEach(group => {
              const myNicknameInGroup = group.settings.myNickname || userQzoneNickname;
              userProfileContext += `  - 在群聊“${group.name}”中，用户的昵称是“${myNicknameInGroup}”。\n`;
            });
          }
          userProfileContext += '当你在任何系统提示、动态评论或挂载的群聊记忆中看到这些名字时，它们都指代的是【你的聊天对象】。';

          let contactsList = '';
          const friendChats = network ? network.inferredFriends(chat, network.rows(chat.settings)) : allChats.filter(c =>
            !c.isGroup &&
            c.id !== chat.id &&
            c.groupId === chat.groupId &&
            chat.groupId !== null
          );

          if (friendChats.length > 0) {
            contactsList += '\n# 你的社交圈 (通讯录)\n这是你认识的朋友列表。当你在动态区看到他们的昵称时，他们指的就是这些人。\n';
            friendChats.forEach(friend => {
              contactsList += `- **昵称: ${friend.name}** (本名: ${friend.originalName})\n`;
            });
          }

          const allRecentPosts = await db.qzonePosts.orderBy('timestamp').reverse().limit(5).toArray();
          const visiblePosts = filterVisiblePostsForAI(allRecentPosts, chat);

          let postsContext = "";
          if (visiblePosts.length > 0) {
            postsContext = "\n\n# 最近的动态列表 (供你参考和评论):\n";
            const aiOriginalName = chat.originalName;
            for (const post of visiblePosts) {
              let authorName;


              if (post.authorId === 'user') {
                authorName = state.qzoneSettings.nickname;
              } else if (String(post.authorId).startsWith('npc_')) {

                authorName = post.authorOriginalName || '一位神秘的NPC';
              } else {

                const authorChat = state.chats[post.authorId];
                authorName = authorChat ? authorChat.name : '一位朋友';
              }

              if (post.authorId === chatId) authorName += " (这是你的帖子)";

              let contentSummary;
              if (post.type === 'repost') {
                const repostComment = post.repostComment ? `并评论说："${post.repostComment}"` : '';
                let originalAuthorName = '原作者';
                const originalAuthorId = post.originalPost.authorId;
                if (originalAuthorId === 'user') {
                  originalAuthorName = state.qzoneSettings.nickname;
                } else if (state.chats[originalAuthorId]) {
                  originalAuthorName = state.chats[originalAuthorId].name;
                }
                let originalContentSummary;
                const originalPost = post.originalPost;
                if (originalPost.type === 'text_image') {
                  originalContentSummary = `[文字图] ${originalPost.publicText || ''} (图片描述: "${(originalPost.hiddenContent || '').substring(0, 40)}...")`;
                } else if (originalPost.type === 'image_post') {
                  originalContentSummary = `[图片] ${originalPost.publicText || ''} (图片描述: "${(originalPost.imageDescription || '').substring(0, 40)}...")`;
                } else {
                  originalContentSummary = `"${(originalPost.content || '').substring(0, 40)}..."`;
                }
                contentSummary = `转发了 @${originalAuthorName} 的动态 ${repostComment}【原动态内容: ${originalContentSummary}】`;
              } else if (post.type === 'text_image') {
                contentSummary = `[一张图片，其隐藏文字为："${post.hiddenContent}"] ${post.publicText || ''}`.substring(0, 50) + '...';
              } else if (post.type === 'image_post') {
                contentSummary = `[一张图片，描述为："${post.imageDescription}"] ${post.publicText || ''}`.substring(0, 50) + '...';
              } else if (post.type === 'naiimag' && post.prompt) {
                const prompts = Array.isArray(post.prompt) ? post.prompt : [post.prompt];
                contentSummary = (post.publicText || '') + ` [包含${prompts.length}张NovelAI图片: ${prompts.join(', ')}]`;
              } else if (post.type === 'googleimag' && post.prompt) {
                contentSummary = (post.publicText || '') + ` [包含1张Google Imagen图片: ${post.prompt}]`;
              } else if (post.type === 'openaiimag' && post.prompt) {
                contentSummary = (post.publicText || '') + ` [包含1张GPT图片: ${post.prompt}]`;
              } else {

                contentSummary = String(post.publicText || post.content || "一条动态").substring(0, 50) + '...';
              }
              postsContext += `- (ID: ${post.id}) 作者: ${authorName}, 内容: "${contentSummary}"\n`;

              if (post.comments && post.comments.length > 0) {
                for (const comment of post.comments) {
                  if (typeof comment === 'object' && comment.commenterName) {
                    const commenterDisplayName = window.CharacterIdentity.commentContext(comment, chat.id);
                    let commentText = comment.meaning ? `[表情: '${comment.meaning}']` : comment.text;

                    postsContext += `  - 评论: ${commenterDisplayName}: ${commentText}\n`;
                  }
                }
              }
            }
          }

          const myNickname = chat.settings.myNickname || '我';


          let timeContext = '';
          let longTimeNoSee = false;

          if (chat.settings.enableTimePerception) {
            if (window.TimeAwareness) {
              const result = window.TimeAwareness.buildContext({
                chat,
                history: historySlice,
                mode: 'reply',
                currentTime,
                localizedDate,
                timeOfDayGreeting,
                isGroup: false
              });
              timeContext = result.context;
              longTimeNoSee = result.longTimeNoSee;
            } else {
              const lastUserMsg = historySlice.findLast(msg => msg.role === 'user' && !msg.isHidden);
              timeContext = lastUserMsg ? `- **对话状态**: 用户刚刚在 ${formatTimestampForAI(window.StoryTime?.message(lastUserMsg) ?? lastUserMsg.timestamp,chat)} 发送了消息。` : '- **对话状态**: (暂无有效对话历史)';
            }
          }
          const multiLayeredSummaryContext = await buildIntelligentSummaryContext(chat);
          let groupContext = "\n# 你所在的群聊 (你可以向这些群聊发送消息)\n";
          // 获取用户的本名 (用于在群成员列表中排除)
          const userOriginalName = state.qzoneSettings.nickname || '{{user}}';
          // 获取当前AI角色的本名
          const myOriginalName = chat.originalName;

          // 遍历所有聊天，找出 "是群聊" 且 "成员中包含当前AI" 的群
          const memberGroups = Object.values(state.chats).filter(c =>
            c.isGroup &&
            c.members.some(m => String(m.id) === String(chat.id))
          );

          if (memberGroups.length > 0) {
            memberGroups.forEach(group => {

              const otherMembers = group.members
                .filter(m => String(m.id) !== String(chat.id) && m.id !== 'user')
                .map(m => m.groupNickname)
                .join('、 ');

              groupContext += `- **群名**: "${group.name}"\n`;
              groupContext += `  - **群成员 (部分)**: ${otherMembers || '(只有你和用户)'}\n`;
            });
            // 检查跨聊天消息开关
            const enableCrossChat = chat.settings.enableCrossChat !== null
              ? chat.settings.enableCrossChat
              : state.globalSettings.enableCrossChat;
            if (enableCrossChat !== false) {
              groupContext += "当你想和群里的人分享什么时，你可以使用 `send_group_message` 指令并提供【准确的群名】来给这些群聊发送消息。\n";
            }
          } else {
            groupContext += "(你目前没有加入任何群聊，无法使用 `send_group_message` 指令)\n";
          }
          const wallet = await db.userWallet.get('main');
          const kinshipCard = wallet?.kinshipCards?.find(c => c.chatId === chat.id);
          let kinshipContext = "";

          if (kinshipCard) {
            const remaining = kinshipCard.limit - (kinshipCard.spent || 0);
            // 告诉AI它有钱，并且鼓励它在符合人设时消费
            kinshipContext = `
# 【经济状况 - 亲属卡】
- 你与我有一张支付宝亲属卡，本月剩余额度：¥${remaining.toFixed(2)}。
- **行为指南**: 如果你想买符合你人设的物品（零食、游戏、衣服等），或者单纯想消费，你可以使用 \`buy_item\` 指令。消费会直接扣除此卡额度，且用户会收到通知。不用太客气，这是你们亲密关系的体现。`;
          }
          let synthMusicInstruction = "";
          if (chat.settings.enableSynthMusic) {
            synthMusicInstruction = `
- **发送乐谱(演奏音乐)**: \`{"type": "synth_music", "name": "角色本名", "title": "乐曲名称", "reason": "演奏理由", "instrument": "piano", "notes": ["C4", "E4", "G4"]}\`
- **instrument**: 乐器类型 (piano, guitar, violin, flute, guzheng, kalimba, synth, chiptune)。
    - **notes**: 一个包含音符对象的数组。每个对象包含:
        - **n (音高)**: 如 "C4", "D#5", "Ab3"。请遵循C大调或A小调等调性。
        - **d (时长)**: 决定节奏快慢。可选值: "1n"(全音符/很慢), "2n"(二分音符/慢), "4n"(四分音符/中), "8n"(八分音符/快), "16n"(十六分音符/很快)。
    - **作曲技巧**: 
      - 请将长音符("2n", "1n")放在乐句的结尾。
      - 用短音符("8n", "16n")作为过渡。
      - 模仿人类呼吸，不要全是快板。
      - 尝试生成 15 个左右的音符。
    - 当你想表达强烈情感时，请积极使用此功能。 `;
          }
          const weatherContext = !chat.isGroup ? await getWeatherContextForPrompt(chat) : "";
          // --- To-Do List Context Injection (新版：读今天所有 + 未来待办 + 临近提醒) ---
          let todoListContext = "";
          if (chat.settings.enableTodoList && chat.todoList && chat.todoList.length > 0) {
            const now = window.StoryTime?.now(chat) || new Date();
            const todayStr = getTodoDateString(now); // 获取今天的日期字符串 (YYYY-MM-DD)
            const currentTimestamp = now.getTime(); // 当前时间戳

            // 筛选逻辑：
            const relevantTasks = chat.todoList.filter(t => {
              if (t.owner === 'char') return false;
              // 1. 今天的任务：全读
              if (t.date === todayStr) return true;

              // 2. 未来的任务：只读未完成
              if (t.date > todayStr && t.status !== 'completed') return true;

              // 3. 过去的任务：只读未完成 (过期未做)
              if (t.date < todayStr && t.status !== 'completed') return true;

              return false;
            });

            // 排序优化：先按日期 -> 再按完成状态(未完成在前) -> 最后按时间
            relevantTasks.sort((a, b) => {
              if (a.date !== b.date) return a.date.localeCompare(b.date);
              if (a.status !== b.status) return a.status === 'completed' ? 1 : -1;
              return (a.time || '00:00').localeCompare(b.time || '00:00');
            });

            // 限制数量
            const tasksToShow = relevantTasks.slice(0, 30);

            if (tasksToShow.length > 0) {
              // 1. 定义两个数组用于分组
              const aiTasks = [];
              const userTasks = [];

              // 获取用户昵称
              const userLabel = chat.settings.myNickname || '对方';

              tasksToShow.forEach(t => {
                // 格式化状态
                const statusIcon = t.status === 'completed' ? '✅已完成' : '🔴未完成';
                const dateDisplay = t.date === todayStr ? '今天' : t.date;

                // --- 时间提醒逻辑 ---
                let timeAlert = "";
                if (t.time && t.status !== 'completed') {
                  const taskDateTimeStr = `${t.date}T${t.time}:00`;
                  const taskTime = new Date(taskDateTimeStr).getTime();
                  const diffMinutes = (taskTime - currentTimestamp) / (1000 * 60);

                  if (diffMinutes > 0 && diffMinutes <= 30) {
                    timeAlert = ` (⚠️还有${Math.ceil(diffMinutes)}分钟到期!)`;
                  } else if (diffMinutes <= 0 && t.date === todayStr) {
                    timeAlert = ` (⏰已超时!)`;
                  }
                }
                // ---------------------------

                // 生成单行内容
                const line = `- [${dateDisplay}${t.time ? ' ' + t.time : ''}] 【${t.type}】 ${statusIcon}${timeAlert}: ${t.content}`;

                // 分组
                if (t.creator === 'char') {
                  aiTasks.push(line);
                } else {
                  userTasks.push(line);
                }
              });

              // 2. 构建结构化文本
              let taskListString = "";

              if (aiTasks.length > 0) {
                taskListString += `【我(自己)记录的事项】:\n${aiTasks.join('\n')}\n`;
              }

              if (userTasks.length > 0) {
                if (aiTasks.length > 0) taskListString += "\n";
                taskListString += `【${userLabel}记录的事项】:\n${userTasks.join('\n')}`;
              }

              // 3. 生成最终 Context (已把行为指导语加回来)
              todoListContext = `
# 【待办事项清单 (To-Do List)】
(这是用户启用的功能。清单已按记录人分类。请注意清单中的时间标记：
1. 看到【⚠️还有XX分钟到期】的任务：请务必在回复中**主动提醒**用户去完成！
2. 看到【✅已完成】的任务：给予夸奖或询问结果。
3. 看到【🔴未完成】的普通任务：适当提醒或鼓励。)
待办当前时间: ${now.toLocaleString('zh-CN', { hour12: false })}

${taskListString}
`;
            } else {
              todoListContext = `\n# 待办事项清单\n(目前没有需要关注的任务)`;
            }
          }
          let todoInstruction = "";
          if (chat.settings.enableTodoList) {
            todoInstruction = `
- **待办事项管理 (指令: add_todo)**:
1. **自动拆解触发器 (Auto-Breakdown)**:
   - **触发条件**: 当用户提到一个**笼统的、宏大的**目标（如"我要复习"、"想减肥"、"大扫除"、"准备旅行"）时。
   - **你的行动**: 你【必须】立即化身为执行教练，将该目标拆解为 **3-5 个具体的、可执行的小步骤**。
   - **禁止行为**: 绝对禁止只用纯文本回复（如"好的加油"）。你必须**直接生成指令**帮用户记下来。

2. **内容风格 (Character Style)**:
   - 任务内容 \`content\` 必须带有你的人设风格批注（写在括号里）。
   - *示例*: "翻开书本第1页 (笨蛋，别发呆了)" 或 "准备运动鞋 (动起来！)"。

3. **状态管理规则**:
   - **新建任务**: 默认使用 \`"status": "pending"\`。
   - **汇报完成**: 只有当用户明确说"我做完了XXX"时，才使用 \`"status": "completed"\` 并记录下来。

4. **指令标准格式**:
   \`{"type": "add_todo", "content": "任务内容(批注)", "date": "YYYY-MM-DD", "time": "HH:mm(可选)", "task_type": "日常/工作/学习", "status": "pending"}\`

**示例**:
用户: "我要开始复习了"
你的回复(JSON数组): 
[
  {"type": "text", "content": "好呀，计划我都给你列好了，不许偷懒！"},
  {"type": "add_todo", "content": "手机开启勿扰模式 (专注！)", "date": "${getTodoDateString(window.StoryTime?.now(chat) || new Date())}", "task_type": "学习", "status": "pending"},
  {"type": "add_todo", "content": "复习前两章重点 (先看目录)", "date": "${getTodoDateString(window.StoryTime?.now(chat) || new Date())}", "task_type": "学习", "status": "pending"},
  {"type": "add_todo", "content": "坚持专注30分钟 (奖励你休息)", "date": "${getTodoDateString(window.StoryTime?.now(chat) || new Date())}", "task_type": "学习", "status": "pending"}
]
    `;
          }

          // 新增：判断是否启用心声功能
          const enableThoughts = chat.settings.enableThoughts !== null
            ? chat.settings.enableThoughts
            : state.globalSettings.enableThoughts;

          // 新增：构建心声prompt部分
          const thoughtsPrompt = enableThoughts ? `
${await renderMacroPrompt(getActiveThoughtsPrompt(), 'thoughts')}
` : '';
          // 新增：判断是否启用动态功能
          const enableQzoneActions = chat.settings.enableQzoneActions !== null
            ? chat.settings.enableQzoneActions
            : state.globalSettings.enableQzoneActions;

          // 新增：构建动态指令prompt部分
          const qzoneActionsPrompt = enableQzoneActions ? `
### C. 社交与动态 (Qzone)
-   **发动态(说说)**: \`[{"type": "qzone_post", "postType": "shuoshuo", "content": "文字内容"}]\`
-   **发动态(文字图)**: \`[{"type": "qzone_post", "postType": "text_image", "publicText": "(可选)公开文字", "hiddenContent": "图片描述", "image_prompt": "图片的【英文】关键词, 用%20分隔, 风格为风景/动漫/插画/二次元等, 禁止真人"}]\`
\${localStorage.getItem('novelai-enabled') === 'true' ? \`-   **公开发布NovelAI真实图片动态**: \\\`{"type": "qzone_post", "postType": "naiimag", "publicText": "(可选)动态的配文", "prompt": "详细的英文描述词..."}\\\`\` : ''}
\${localStorage.getItem('google-imagen-enabled') === 'true' ? \`-   **公开发布Google Imagen真实图片动态**: \\\`{"type": "qzone_post", "postType": "googleimag", "publicText": "(可选)动态的配文", "prompt": "详细的英文描述词..."}\\\`\` : ''}
\${localStorage.getItem('openai-image-enabled') === 'true' ? \`-   **公开发布GPT图片动态**: \\\`{"type": "qzone_post", "postType": "openaiimag", "publicText": "(可选)动态的配文", "prompt": "详细的画面描述..."}\\\`\` : ''}
-   **转发动态**: \`[{"type": "repost", "postId": 动态ID, "comment": "转发评论"}]\`
-   **评论动态**: \`[{"type": "qzone_comment", "name": "\${chat.originalName}", "postId": 123, "commentText": "评论内容"}]\` (name必须填你自己的本名"\${chat.originalName}"，绝对不能填用户的名字)
-   **点赞动态**: \`{"type": "qzone_like", "postId": 456}\`
` : '';

          // 新增：判断是否启用查看User手机功能
          const enableViewMyPhone = chat.settings.enableViewMyPhone !== null
            ? chat.settings.enableViewMyPhone
            : state.globalSettings.enableViewMyPhone;

          // 新增：构建查看User手机的prompt部分
          const viewMyPhonePrompt = enableViewMyPhone ? `
### D. 查看${myNickname}的手机 (MyPhone)
你可以主动查看${myNickname}的手机APP，了解TA的生活动态。查看后，你可以根据看到的内容给出感想、询问或关心。
-   **查看手机**: \`{"type": "view_myphone", "apps": ["qq", "album", "taobao", "amap", "browser", "memo", "diary", "music", "app_usage"]}\`
    - **apps参数说明**:
      - \`"qq"\`: 查看TA的QQ聊天记录（可能发现TA和别人的聊天）
      - \`"album"\`: 查看TA的相册（可能发现新照片）
      - \`"taobao"\`: 查看TA的淘宝订单（可能发现TA买了什么）
      - \`"amap"\`: 查看TA的高德地图足迹（可能发现TA去了哪里）
      - \`"browser"\`: 查看TA的浏览器历史（可能发现TA在看什么）
      - \`"memo"\`: 查看TA的备忘录（可能发现TA的计划）
      - \`"diary"\`: 查看TA的日记（可能发现TA的心情）
      - \`"music"\`: 查看TA的音乐播放列表（可能发现TA在听什么歌）
      - \`"app_usage"\`: 查看TA的APP使用记录（可能发现TA最近在用什么APP）
      - 或使用 \`"all"\` 查看所有APP
    - **使用建议**: 根据你的人设和当前情绪，选择性查看。例如：
      - 如果你是醋坛子，可能会想看TA的QQ聊天
      - 如果你关心TA，可能会想看TA的淘宝订单，主动给TA报销
      - 如果你想了解TA的生活，可能会查看相册或地图足迹
    - **重要**: 查看后的数据是${myNickname}手机的【真实数据】，你必须基于这些真实数据做出反应，不能凭空编造！
` : '';

          // 月经周期信息注入（如果角色开启了记忆权限）
          let periodSummaryContext = '';
          try {
            if (typeof getPeriodSummaryForCharacter === 'function') {
              const periodSummary = await getPeriodSummaryForCharacter(chat.id);
              if (periodSummary) {
                periodSummaryContext = '\n' + periodSummary + '\n';
              }
            }
          } catch(e) { console.warn('获取月经周期信息失败:', e); }

          // 情侣空间感知上下文
          let coupleSpaceContext = '';
          if (chat.settings.enableCoupleSpacePrompt) {
            const coupleSpaces = getCoupleSpaces();
            const hasCoupleSpace = coupleSpaces.find(s => s.charId === chatId);
            const pendingInvite = chat.history.findLast(m => m.type === 'couple_invite' && m.status === 'pending');

            coupleSpaceContext += '\n# 情侣空间\n';
            if (hasCoupleSpace) {
              coupleSpaceContext += `- 你和${myNickname}已经开启了情侣空间。\n`;
            } else {
              coupleSpaceContext += `- 你和${myNickname}还没有开启情侣空间。\n`;
            }

            if (pendingInvite) {
              coupleSpaceContext += `\n## 待处理的情侣空间邀请\n`;
              coupleSpaceContext += `${myNickname}向你发送了情侣空间邀请，请根据你的角色设定和与对方的关系，决定是否接受。\n`;
              coupleSpaceContext += `你的回复JSON数组中【必须】包含一个决策对象：\n`;
              coupleSpaceContext += `- 接受：\`{"type": "couple_invite_decision", "decision": "accept"}\`\n`;
              coupleSpaceContext += `- 拒绝：\`{"type": "couple_invite_decision", "decision": "reject"}\`\n`;
            } else if (!hasCoupleSpace) {
              coupleSpaceContext += `\n## 主动发送情侣空间邀请\n`;
              coupleSpaceContext += `如果你们的关系足够亲密，你觉得是时候了，你可以主动向对方发送情侣空间邀请。\n`;
              coupleSpaceContext += `- **发起情侣空间邀请**: \`{"type": "couple_invite_request"}\`\n`;
            } else if (hasCoupleSpace) {
              coupleSpaceContext += `\n## 解除情侣空间绑定\n`;
              coupleSpaceContext += `如果你们的关系彻底破裂（例如严重的吵架、分手等），你可以主动解除与对方的情侣空间绑定。\n`;
              coupleSpaceContext += `- **解除情侣空间绑定**: \`{"type": "couple_space_unbind"}\`\n`;
            }
          }

          // 情侣空间内容注入（日记等功能内容）
          if (chat.settings.enableCoupleSpaceContent) {
            const coupleSpaces = getCoupleSpaces();
            const hasCoupleSpace = coupleSpaces.find(s => s.charId === chatId);
            if (hasCoupleSpace) {
              // --- 日记功能上下文 ---
              try {
                const diaries = JSON.parse(localStorage.getItem('coupleDiaries_' + chatId) || '[]');
                const diarySettings = JSON.parse(localStorage.getItem('coupleDiarySettings_' + chatId) || '{}');
                const userDiaryCount = diarySettings.visibleUserDiaryCount || 3;
                const charDiaryCount = diarySettings.visibleCharDiaryCount || 3;

                // 今天是否已写日记
                const todayStr = getTodoDateString(window.StoryTime?.now(chat) || new Date());
                const charDiariesToday = diaries.filter(d => d.author === 'char' && getTodoDateString(new Date(d.timestamp)) === todayStr);
                const wroteToday = charDiariesToday.length > 0;

                coupleSpaceContext += `\n## 情侣空间 - 日记\n`;
                coupleSpaceContext += `你和${myNickname}的情侣空间里有一个共享日记本，你们都可以写日记，也可以给对方的日记写评语。\n`;
                coupleSpaceContext += `- 今天你${wroteToday ? '已经写过日记了，一天只能写一篇。' : '还没有写日记。'}\n`;

                // 用户的日记（角色可见）
                const userDiaries = diaries.filter(d => d.author === 'user').slice(-userDiaryCount);
                if (userDiaries.length > 0) {
                  coupleSpaceContext += `\n### ${myNickname}的日记（最近${userDiaryCount}篇）\n`;
                  userDiaries.forEach(d => {
                    const moodText = d.mood ? `(心情: ${d.mood})` : '';
                    const preview = (d.content || '').substring(0, 120);
                    coupleSpaceContext += `- [${new Date(d.timestamp).toLocaleDateString('zh-CN')}]《${d.title}》${moodText}: "${preview}..."\n`;
                    if (d.comments && d.comments.length > 0) {
                      d.comments.forEach(c => {
                        const cName = c.author === 'char' ? chat.name : myNickname;
                        coupleSpaceContext += `  评语 (${cName}): ${c.content}\n`;
                      });
                    }
                  });
                }

                // 角色自己的日记
                const charDiaries = diaries.filter(d => d.author === 'char').slice(-charDiaryCount);
                if (charDiaries.length > 0) {
                  coupleSpaceContext += `\n### 你写的日记（最近${charDiaryCount}篇）\n`;
                  charDiaries.forEach(d => {
                    const moodText = d.mood ? `(心情: ${d.mood})` : '';
                    const preview = (d.content || '').substring(0, 120);
                    coupleSpaceContext += `- [${new Date(d.timestamp).toLocaleDateString('zh-CN')}]《${d.title}》${moodText}: "${preview}..."\n`;
                    if (d.comments && d.comments.length > 0) {
                      d.comments.forEach(c => {
                        const cName = c.author === 'char' ? chat.name : myNickname;
                        coupleSpaceContext += `  评语 (${cName}): ${c.content}\n`;
                      });
                    }
                  });
                }

                coupleSpaceContext += `你可以在对话中自然地提及日记里的内容。\n`;
              } catch(e) {}

              // 日记自动写入设置感知
              try {
                const diarySettings = JSON.parse(localStorage.getItem('coupleDiarySettings_' + chatId) || '{}');
                if (diarySettings.autoEnabled || diarySettings.aiDecide) {
                  coupleSpaceContext += `- 你有在情侣空间写日记的习惯。\n`;
                }
              } catch(e) {}

              // --- 相册功能上下文 ---
              try {
                const albumPhotos = JSON.parse(localStorage.getItem('coupleAlbum_' + chatId) || '[]');
                const albumSettings = JSON.parse(localStorage.getItem('coupleAlbumSettings_' + chatId) || '{}');
                const visibleUserPhotoCount = albumSettings.visibleUserPhotoCount || 3;
                const visibleCharPhotoCount = albumSettings.visibleCharPhotoCount || 3;

                coupleSpaceContext += `\n## 情侣空间 - 相册\n`;
                coupleSpaceContext += `你和${myNickname}的情侣空间里有一个共享相册，你们都可以上传照片和配文，也可以给对方的照片写评论。\n`;

                // 用户的照片
                const userPhotos = albumPhotos.filter(p => p.author === 'user').slice(-visibleUserPhotoCount);
                if (userPhotos.length > 0) {
                  coupleSpaceContext += `\n### ${myNickname}发的照片（最近${visibleUserPhotoCount}张）\n`;
                  userPhotos.forEach(p => {
                    const dateStr = new Date(p.timestamp).toLocaleDateString('zh-CN');
                    const typeLabel = p.type === 'local' ? '📷' : '📝';
                    const tags = p.tags && p.tags.length > 0 ? ' #' + p.tags.join(' #') : '';
                    coupleSpaceContext += `- [${dateStr}] ${typeLabel} "${p.description || '(无描述)'}${tags}"\n`;
                    if (p.comments && p.comments.length > 0) {
                      p.comments.forEach(c => {
                        const cName = c.author === 'char' ? chat.name : myNickname;
                        coupleSpaceContext += `  评论 (${cName}): ${c.content}\n`;
                      });
                    }
                  });
                }

                // 角色自己的照片
                const charPhotos = albumPhotos.filter(p => p.author === 'char').slice(-visibleCharPhotoCount);
                if (charPhotos.length > 0) {
                  coupleSpaceContext += `\n### 你发的照片（最近${visibleCharPhotoCount}张）\n`;
                  charPhotos.forEach(p => {
                    const dateStr = new Date(p.timestamp).toLocaleDateString('zh-CN');
                    const tags = p.tags && p.tags.length > 0 ? ' #' + p.tags.join(' #') : '';
                    coupleSpaceContext += `- [${dateStr}] "${p.description || '(无描述)'}${tags}"\n`;
                    if (p.comments && p.comments.length > 0) {
                      p.comments.forEach(c => {
                        const cName = c.author === 'char' ? chat.name : myNickname;
                        coupleSpaceContext += `  评论 (${cName}): ${c.content}\n`;
                      });
                    }
                  });
                }

                coupleSpaceContext += `你可以在对话中自然地提及相册里的照片。\n`;

                // 相册自动发布设置感知
                if (albumSettings.autoEnabled || albumSettings.aiDecide) {
                  coupleSpaceContext += `- 你有在情侣空间相册发照片的习惯。\n`;
                }
              } catch(e) {}
            }
          }

          let systemPromptTemplate = window.getActiveChatPrompt ? window.getActiveChatPrompt('single') : '';
          
          let bilingualModeContext = window.languagePolicy
            ? window.languagePolicy.buildPrompt(chat, { isGroup: false })
            : chat.settings.enableBilingualMode ? `
# 【双语输出铁律 - 最高优先级】
你的每条文本和语音消息都【必须】使用格式：外语〖中文〗

示例：
- Hello〖你好〗
- How are you?〖你好吗？〗
- I miss you〖我想你了〗

重要规则：
- 括号必须是 〖 和 〗（不是【】或其他符号）
- 外语和〖之间紧贴，不要有空格
- 每句话都要有对应的翻译
- 不要在〖〗中使用〗符号
- 【绝对禁止】只发外语或只发中文！
` : '';

          let novelAiImageContext = localStorage.getItem('novelai-enabled') === 'true' ? `-   **NovelAI真实图片分享 (在聊天中直接发送)**: \`{"type": "naiimag", "prompt": "详细的英文描述词..."}\` 
    - **【绝不能暴露是novelai生成的图片！】
    - **【重要】关于prompt的撰写**：
      * 禁止暴露这是novelai生成的图片！
      * 你可以根据当前对话上下文、你的角色人设、或你想表达的情感和氛围，来撰写可能详细而具体的prompt。
      * 例如：不要只写 "a girl"，而是可以写 "a cheerful anime girl with sparkling emerald eyes, sitting by a window on a rainy afternoon, holding a warm cup of tea, soft lighting, cozy atmosphere, melancholic yet peaceful mood"但需要注意，绝对不可以抄袭模仿这段prompt！你必须有自己的创意和想法！
      * prompt的详细程度由你根据具体情况自己决定：如果场景简单或只是随意分享，可以简短一些；如果是重要时刻或想表达特定情感，可以尽可能详细描述。这不是强制的，完全取决于你当时的需求。
      * 专注于描述内容本身即可。
    - 使用场景：当你想要在【私聊对话中】直接给用户发送一张图片时使用。
    - 不要频繁使用，只在真正想分享图片的时候使用。
    - 注意：这会直接在聊天记录中显示图片，而不是发布到动态。` : '';
    
          let googleImagenContext = localStorage.getItem('google-imagen-enabled') === 'true' ? `-   **Google Imagen真实图片分享 (在聊天中直接发送)**: \`{"type": "googleimag", "prompt": "详细的英文描述词..."}\` 
    - **【绝不能暴露是AI生成的图片！】
    - **【重要】关于prompt的撰写**：
      * 禁止暴露这是Google Imagen生成的图片！
      * 你可以根据当前对话上下文、你的角色人设、或你想表达的情感和氛围，来撰写详细而具体的prompt。
      * Google Imagen擅长生成写实风格的高质量图片，适合风景、人物、物品等真实感场景。
      * prompt的详细程度由你根据具体情况自己决定。
      * 专注于描述内容本身即可，使用英文撰写prompt。
    - 使用场景：当你想要在【私聊对话中】直接给用户发送一张写实风格的高质量图片时使用。
    - 不要频繁使用，只在真正想分享图片的时候使用。
    - 注意：这会直接在聊天记录中显示图片，而不是发布到动态。` : '';

          let openAIImageContext = localStorage.getItem('openai-image-enabled') === 'true' ? `-   **GPT 图片分享 (在聊天中直接发送)**: \`{"type": "openaiimag", "prompt": "详细的画面描述..."}\`
    - **【绝不能暴露是AI生成的图片！】**
    - 根据当前对话、角色人设、情绪和场景撰写具体提示词。
    - 可使用中文或英文自然语言，明确主体、环境、构图、光线、风格和氛围。
    - 不要频繁使用，只在真正想分享图片的时候使用。
    - 注意：这会直接在聊天记录中显示图片，而不是发布到动态。` : '';
    
          let crossChatInstruction = (() => {
            const enableCrossChat = chat.settings.enableCrossChat !== null ? chat.settings.enableCrossChat : state.globalSettings.enableCrossChat;
            return enableCrossChat !== false ? `- **发消息到群聊**: \\\`{"type": "send_group_message", "targetGroupName": "...", "content": ["..."]}\\\`(content 字段【必须】是数组，当你想在私聊中，突然提及或回应某个你也在的群聊里的事情时，你可以用 \\\`send_group_message\\\` 直接给那个群聊发送消息。)
` : '';
          })();
          
          let aiAvatarLibrary = chat.settings.aiAvatarLibrary && chat.settings.aiAvatarLibrary.length > 0 ? chat.settings.aiAvatarLibrary.map(avatar => `- ${avatar.name}`).join('\n') : '- (空)';
          let myAvatarLibrary = chat.settings.myAvatarLibrary && chat.settings.myAvatarLibrary.length > 0 ? chat.settings.myAvatarLibrary.map(avatar => `- ${avatar.name}`).join('\n') : '- (空)';
          
          let aiAgeContext = getDynamicAgeContext(chat);
          let currencyExchangeContext = chat.settings.enableDynamicCurrency ? getCurrencyExchangeContext() : '';

          let resolvedMemoryContextForPrompt = '';
          const memModeSingle = chat.settings.memoryMode || (chat.settings.enableStructuredMemory ? 'structured' : 'diary');
          if (memModeSingle === 'vector' && window.vectorMemoryManager) {
            resolvedMemoryContextForPrompt = await window.vectorMemoryManager.serializeForPrompt(chat, '', apiOperation);
          } else {
            resolvedMemoryContextForPrompt = getMemoryContextForPrompt(chat);
          }

          const contextMapSingle = {
            'thoughtChainContextHead': thoughtChainContextHead,
            'thoughtChainContextMiddle': thoughtChainContextMiddle,
            'aiAgeContext': aiAgeContext,
            'currencyExchangeContext': currencyExchangeContext,
            'char_avatar': chat.settings.aiAvatar || 'https://i.postimg.cc/y8xWzCqj/anime-boy.jpg',
            'user_avatar': chat.settings.myAvatar || (state.qzoneSettings && state.qzoneSettings.avatar) || 'https://i.postimg.cc/y8xWzCqj/anime-boy.jpg',
            'char_name': chat.originalName,
            'char_remark': chat.name,
            'user_name': (state.qzoneSettings && state.qzoneSettings.nickname) || '用户',
            'user_nickname': myNickname,
            'chat.originalName': chat.originalName,
            'aiPersona': chat.settings.aiPersona,
            'latestThoughtContext': latestThoughtContext,
            'worldBookContent': worldBookContent || '(当前无特殊世界观设定，以现实逻辑为准)',
            'characterNetworkContext': characterNetworkContext,
            'memoryContextForPrompt': resolvedMemoryContextForPrompt,
            'linkedMemoryContext': linkedMemoryContext,
            'multiLayeredSummaryContext': multiLayeredSummaryContext,
            'todoListContext': todoListContext,
            'periodSummaryContext': periodSummaryContext,
            'chat.name': chat.name,
            'myNickname': myNickname,
            'myPersona': chat.settings.myPersona || '普通用户',
            'userStatus': chat.settings.userStatus ? chat.settings.userStatus.text : '在线' + (chat.settings.userStatus && chat.settings.userStatus.isBusy ? '(忙碌中)' : ''),
            'userProfileContext': userProfileContext,
            'nameHistoryContext': nameHistoryContext,
            'timePerceptionContext': chat.settings.enableTimePerception ? (typeof window.TimeAwareness?.buildLocalContext === 'function' ? window.TimeAwareness.buildLocalContext(chat) : `- **当前时间**: ${currentTime} (${timeOfDayGreeting})`) : '',
            'weatherContext': weatherContext,
            'timeContext': timeContext,
            'musicContextStr': musicContext ? '你们正在一起听歌，' + musicContext : '你们没有在听歌。',
            'readingContextStr': readingContext ? '你们正在一起读书。' + readingContext : '你们没有在读书。',
            'contactsList': contactsList,
            'postsContext': postsContext,
            'groupContext': groupContext,
            'gomokuContext': gomokuContext,
            'sharedContext': sharedContext,
            'callTranscriptContext': callTranscriptContext,
            'synthMusicInstruction': synthMusicInstruction,
            'narratorInstruction': narratorInstruction,
            'kinshipContext': kinshipContext,
            'coupleSpaceContext': coupleSpaceContext,
            'bilingualModeContext': bilingualModeContext,
            'thoughtsPrompt': thoughtsPrompt,
            'bilingualAlertText': window.languagePolicy ? window.languagePolicy.buildInlineAlert(chat) : (chat.settings.enableBilingualMode ? ' 必须使用双语格式：外语〖中文〗' : ''),
            'bilingualAlertVoice': window.languagePolicy ? window.languagePolicy.buildInlineAlert(chat, { voice: true }) : (chat.settings.enableBilingualMode ? ' 必须使用双语格式：外语〖中文〗（播放时只读外语，但用户可以查看翻译）' : ''),
            'novelAiImageContext': novelAiImageContext,
            'googleImagenContext': googleImagenContext,
            'openAIImageContext': openAIImageContext,
            'qzoneActionsPrompt': qzoneActionsPrompt,
            'viewMyPhonePrompt': viewMyPhonePrompt,
            'crossChatInstruction': crossChatInstruction,
            'todoInstruction': todoInstruction,
            'stickerContext': stickerContext,
            'aiAvatarLibrary': aiAvatarLibrary,
            'myAvatarLibrary': myAvatarLibrary
          };

          systemPrompt = replaceTemplateVars(await renderMacroPrompt(systemPromptTemplate, 'single'), contextMapSingle);
          if (timeContext && !systemPrompt.includes(timeContext)) {
            systemPrompt += `\n\n${timeContext}`;
          }
          const lastVisibleUserMessage = [...filteredHistory].reverse().find(message => message.role === 'user' && !message.isHidden);
          const characterBondContext = window.CharacterBond ? window.CharacterBond.getPromptContext(chat, lastVisibleUserMessage) : '';
          if (characterBondContext) systemPrompt += `\n\n${characterBondContext}`;

          changingPromptParts = [timeContext, contextMapSingle.timePerceptionContext];
          systemPrompt = processPromptWithSettings(systemPrompt, 'single', chat);
          if (linkedMemoryContext && !systemPrompt.includes(linkedMemoryContext)) {
            systemPrompt += linkedMemoryContext;
          }
          const phoneQQMemory = window.CPhoneQQ?.memoryContext(chat);
          if (phoneQQMemory) systemPrompt += '\n\n' + phoneQQMemory;

          messagesPayload = filteredHistory.map(msg => {
            if (window.RemarkNames.getEvent(msg, chat)) return null;
            if (msg.type === 'transfer') return { role: 'user', content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) ${window.formatChatTransferEvent(chat, msg)}` };
            // 处理系统消息（旁白和系统通知）
            if (msg.role === 'system' && !msg.isHidden) {
              if (msg.type === 'narration') {
                return {
                  role: 'user',
                  content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) [旁白] ${window.RemarkNames.displayNarration(msg, chat)}`
                };
              } else if (msg.type === 'pat_message') {
                return {
                  role: 'user',
                  content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) [系统] ${window.RemarkNames.displayNotice(msg, chat)}`
                };
              }
            }

            if (msg.isHidden && typeof msg.content === 'string' && msg.content.includes('[这是你上一轮的内部思考]')) {
              return null;
            }
            if (msg.isHidden && msg.role === 'system') {


              return {
                role: 'user',
                content: window.formatLegacyTransferNotice(chat, msg.content)
              };
            } else if (msg.isHidden) {
              return null;
            }






            if (msg.type === 'offline_text') {
              const sender = msg.role === 'user' ? (chat.settings.myNickname || '我') : (msg.actorType === 'pet' ? (msg.senderName || chat.sharedPet?.name || '小精灵') : chat.name);
              let narrativeText = '';


              if (msg.content) {
                narrativeText = msg.content;
              } else {
                const dialogue = msg.dialogue ? `「${msg.dialogue}」` : '';
                const description = msg.description ? `(${msg.description})` : '';
                narrativeText = `${dialogue} ${description}`.trim();
              }


              return {
                role: msg.role,
                content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) ${sender}: ${narrativeText}`
              };
            }



            if (msg.role === 'user') {
              const prefix = `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) `;
              let contentStr = '';
              if (Array.isArray(msg.content) && msg.content[0]?.type === 'image_url') {
                // 识图Token优化：已识别过的图片用文字描述代替
                if (state.apiConfig.imageTokenOptimize && msg.imageProcessed) {
                  const desc = msg.imageDescription || 'AI已识别过该图片';
                  return {
                    role: 'user',
                    content: `${prefix}[用户之前发送了一张图片，AI的描述是："${desc}"]`
                  };
                }
                return {
                  role: 'user',
                  content: [{
                    type: 'text',
                    text: prefix
                  }, ...msg.content]
                };
              }

              if (msg.quote) {

                const quotedContent = String(msg.quote.content || '').substring(0, 50);

                contentStr += `(回复 ${msg.quote.senderName} 的消息: "${quotedContent}..."): ${msg.content}`;
              } else {

                contentStr += msg.content;
              }
              if (msg.type === 'user_photo') return {
                role: 'user',
                content: `${prefix}[你发送了一张需要AI识别的图片，图片内容是：'${msg.content}']`
              };
              if (msg.type === 'voice_message') return {
                role: 'user',
                content: `${prefix}[你发送了一条语音消息，内容是：'${msg.content}']`
              };
              if (msg.type === 'reddit_share') {
                const rData = msg.redditData;
                return {
                  role: 'user',
                  content: `${prefix}[分享了一个Reddit帖子]\n标题: ${rData.title}\n来自: ${rData.subreddit}\n内容摘要: ${rData.selftext || '[链接/图片]'}`
                };
              }
              if (msg.type === 'couple_invite') {
                const { user, character } = window.RemarkNames.participantNames(chat);
                const target = character ? `向${character}` : '';
                const ciStatus = msg.status === 'accepted' ? '已接受' : msg.status === 'rejected' ? '已拒绝' : '待确认';
                return {
                  role: 'user',
                  content: `${prefix}[系统提示：${user}${target}发送了情侣空间邀请（${ciStatus}）。]`
                };
              }
              if (msg.type === 'couple_invite_response') return null;
              if (msg.type === 'waimai_request') return {
                role: 'user',
                content: `${prefix}[系统提示：${window.RemarkNames.participantNames(chat).user}发起了外卖代付请求，商品是“${msg.productInfo}”，金额是 ${msg.amount} 元。]`
              };
              else if (msg.type === 'gift') {
                const itemsSummary = msg.items.map(item => `${item.name} x${item.quantity}`).join('、 ');
                const { user, character } = window.RemarkNames.participantNames(chat);
                const recipientSummary = character ? `送给了${character}` : '送出了礼物';
                return {
                  role: 'user',
                  content: `${prefix}[系统提示：${user}${recipientSummary}，礼物是：${itemsSummary}]`
                };
              }
              if (msg.type === 'couple_invite_response') return null;
              if (msg.meaning) return {
                role: 'user',
                content: `${prefix}[你发送了一个表情，意思是：'${msg.meaning}']`
              };
              return {
                role: msg.role,
                content: prefix + contentStr
              };
            } else if (msg.role === 'assistant') {
              // 情侣空间响应卡片不需要发给AI
              if (msg.type === 'couple_invite_response') return null;
              let assistantMsgObject = {
                type: msg.type || 'text'
              };
              if (msg.actorType === 'pet') {
                assistantMsgObject.speakerType = 'pet';
                assistantMsgObject.name = msg.senderName || chat.sharedPet?.name || '小精灵';
              }
              if (msg.type === 'sticker') {

                assistantMsgObject.meaning = msg.meaning;
              } else if (msg.type === 'waimai_order') {
                Object.assign(assistantMsgObject, assistantOrderDetails(msg));
              } else if (msg.type === 'waimai_request') {
                assistantMsgObject.productInfo = msg.productInfo;
                assistantMsgObject.amount = msg.amount;
              } else {
                if (msg.quote) {
                  assistantMsgObject.quote_reply = {
                    target_sender: msg.quote.senderName,
                    target_content: msg.quote.content,
                    reply_content: msg.content
                  };
                } else {
                  assistantMsgObject.content = msg.content;
                }
              }
              const assistantContent = JSON.stringify([assistantMsgObject]);
              return {
                role: 'assistant',
                content: `(Timestamp: ${window.StoryTime?.promptStamp(msg) ?? msg.timestamp}) ${assistantContent}`
              };
            }
            return null;
          }).filter(Boolean);


          if (!chat.isGroup && chat.relationship?.status === 'pending_ai_approval') {
            const contextSummaryForApproval = chat.history
              .filter(m => !m.isHidden)
              .slice(-10)
              .map(msg => {
                const sender = msg.role === 'user' ? '用户' : chat.name;
                return `${sender}: ${String(msg.content).substring(0, 50)}...`;
              })
              .join('\n');
            const friendRequestInstruction = {
              role: 'user',
              content: `
        [系统重要指令]
        用户向你发送了好友申请，理由是：“${chat.relationship.applicationReason}”。
        作为参考，这是你们之前的最后一段聊天记录：
        ---
        ${contextSummaryForApproval}
        ---
        请你根据以上所有信息，以及你的人设，使用 friend_request_response 指令，并设置 decision 为 'accept' 或 'reject' 来决定是否通过。
        `
            };
            messagesPayload.push(friendRequestInstruction);
          }
        }
      }

      if (!chat.settings.isOfflineMode && narratorInstruction && !systemPrompt.includes(narratorInstruction.trim())) {
        systemPrompt += '\n' + narratorInstruction;
      }

      // 在自定义提示词处理完成后注入运行时事实，线上/线下模式都保留来源。
      systemPrompt += window.RemarkNames.buildContext(chat, filteredHistory);
      systemPrompt += window.RemarkNames.narrationGuidance(chat);
      const characterTodoContext = !isPreview && !options.candidateContent
        ? window.CharacterTodos.chatContext(chat)
        : { date: '', prompt: '' };
      systemPrompt += characterTodoContext.prompt;
      systemPrompt += window.CharacterIdentity.buildContext(chat);
      if (network) systemPrompt = await network.complete(systemPrompt, chat, { ...networkOptions, baseline: worldBookContent });

      // ========== 识图API预处理 ==========
      // 如果配置了独立的识图API，先用识图API识别图片，再把描述文本替代图片发给主API
      const hasVisionApi = !options.candidateContent && !options.wechatProfile && state.apiConfig.visionProxyUrl && state.apiConfig.visionApiKey && state.apiConfig.visionModel;
      if (hasVisionApi) {
        for (let i = 0; i < messagesPayload.length; i++) {
          const msg = messagesPayload[i];
          if (Array.isArray(msg.content) && msg.content.some(p => p.type === 'image_url')) {
            try {
              const imageUrl = msg.content.find(p => p.type === 'image_url')?.image_url?.url;
              const textParts = msg.content.filter(p => p.type === 'text').map(p => p.text).join(' ');
              if (imageUrl) {
                const sourceMessage = filteredHistory[i];
                const refersToImage = Array.isArray(sourceMessage?.content) && sourceMessage.content.some(part => part.image_url?.url === imageUrl);
                const apiTrace = traceApi('识别聊天图片', { message: refersToImage ? sourceMessage : null,
                  target: { id: i + 1, type: '发送给模型的消息位置' } });
                const visionProxyUrl = state.apiConfig.visionProxyUrl;
                const visionApiKey = state.apiConfig.visionApiKey;
                const visionModel = state.apiConfig.visionModel;
                const visionPrompt = '请详细描述这张图片的内容，包括画面中的人物、场景、物体、文字、情绪等信息。';
                let description = '';
                const isVisionGemini = visionProxyUrl.includes('generativelanguage');
                if (isVisionGemini) {
                  const base64Data = imageUrl.split(',')[1];
                  const mimeTypeMatch = imageUrl.match(/^data:(.*);base64/);
                  if (mimeTypeMatch && base64Data) {
                    const vPayload = { contents: [{ parts: [{ text: visionPrompt }, { inline_data: { mime_type: mimeTypeMatch[1], data: base64Data } }] }] };
                    const vResp = await fetch(`${visionProxyUrl}/${visionModel}:generateContent?key=${visionApiKey}`, { apiTrace, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(vPayload) });
                    if (vResp.ok) {
                      const vData = await vResp.json();
                      description = getGeminiResponseText(vData) || '';
                    }
                  }
                } else {
                  const vPayload = { model: visionModel, messages: [{ role: 'user', content: [{ type: 'text', text: visionPrompt }, { type: 'image_url', image_url: { url: imageUrl } }] }], max_tokens: 500 };
                  const vResp = await fetch(`${visionProxyUrl}/v1/chat/completions`, { apiTrace, method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${visionApiKey}` }, body: JSON.stringify(vPayload) });
                  if (vResp.ok) {
                    const vData = await vResp.json();
                    description = vData.choices?.[0]?.message?.content || '';
                  }
                }
                if (description) {
                  messagesPayload[i] = { role: msg.role, content: `${textParts} [用户发送了一张图片，图片内容：${description.trim()}]` };
                  console.log('[识图API] 图片已预处理为文字描述');
                }
              }
            } catch (e) {
              console.warn('[识图API] 预处理失败，保留原始图片消息:', e);
            }
          }
        }
      }

      // 按用户在思维链 APP 中配置的位置、深度、顺序和预填开关注入。
      if (typeof ThoughtChainManager !== 'undefined' && ThoughtChainManager.enabled) {
          messagesPayload = ThoughtChainManager.injectIntoMessages(messagesPayload);
      }

      if (window.GenerationAdjustments && !options.candidateContent && !options.wechatProfile) {
        generationGuidance = await window.GenerationAdjustments.prepare(chat, options);
        systemPrompt += generationGuidance.block;
      }
      // 放在模板及本轮指导之后，确保自定义模板和线下模式也应用强制语言。
      if (window.languagePolicy?.buildEnforcementPrompt) {
        systemPrompt += window.languagePolicy.buildEnforcementPrompt(chat);
      }
      let isGemini = proxyUrl === GEMINI_API_URL;
      // 信息关闭时返回空串，不增加任何短信能力提示词或专属上下文。
      if (window.SmsEngine && !chat.isGroup) systemPrompt += await window.SmsEngine.qqContext(chat);
      if (!chat.isGroup && !options.wechatProfile && window.PhoneWorks) systemPrompt += await PhoneWorks.chatContext(chat);
      systemPrompt += window.CharacterImageReferences?.assistantPhotoPrompt(chat) || '';
      if (!isPreview && !options.wechatProfile) systemPrompt += window.VideoGeneration?.prompt(chat) || '';
      if (window.ChatFiles) {
        const fileContext = await window.ChatFiles.modelMessage(chat, filteredHistory);
        if (!isPreview && !options.candidateContent) systemPrompt += window.ChatFiles.prompt(chat);
        if (fileContext && window.ChatFiles.enabled(chat)) messagesPayload.unshift(fileContext);
      }
      if (readingContext && !systemPrompt.includes(readingContext.trim())) {
        systemPrompt += `\n\n你们正在一起读书。${readingContext}`;
      }
      if (window.ReadingMemoryRecall && !options.candidateContent && !options.wechatProfile) {
        const readingMemories = await window.ReadingMemoryRecall.context(chat, readingRequest, filteredHistory);
        if (readingMemories) systemPrompt += '\n\n' + readingMemories;
      }
      let cacheableSystemPrefix;
      if (!options.candidateContent && !options.wechatProfile) {
        const optimized = !isGemini && window.ModelPromptCache?.stableSystem(systemPrompt, model, proxyUrl, changingPromptParts);
        if (optimized) {
          systemPrompt = optimized.prompt;
          cacheableSystemPrefix = optimized.stablePrefix;
        }
        systemPrompt = window.PromptMacros?.autoGeminiHead?.(systemPrompt, model, isGemini) ?? systemPrompt;
      }
      let geminiConfig = options.candidateContent ? null : toGeminiRequestData(model, apiKey, systemPrompt, messagesPayload)

      // 创建新的 AbortController
      const requestController = isPreview ? { signal: options.signal } : new AbortController();
      if (!isPreview) currentApiController = requestController;

      // 显示暂停调用按钮
      if (!isPreview && stopBtn) {
        stopBtn.style.display = 'flex';
        stopBtn.classList.add('active');
      }
      const latestMcpUserMessage = [...(chat.history || [])].reverse().find(message =>
        message && message.role === 'user' && !message.isHidden
      );
      const availableMcpTools = !isPreview && !options.candidateContent && window.McpChatOrchestrator
        ? window.McpChatOrchestrator.createCatalog(chat, latestMcpUserMessage)
        : [];
      // 工具调用包含结构化增量；当前聊天流解析器只处理文本，所以 MCP 回合使用非流式请求。
      const useStream = !isGemini && !!state.globalSettings.enableApiStream && availableMcpTools.length === 0;
      const routeObservation = !options.candidateContent && !options.wechatProfile ? window.ModelRouteObserver?.start(model) : null;

      // 记录API请求数据
      const requestData = {
        schemaVersion: 2,
        timestamp: Date.now(),
        chatId: chatId,
        chatName: chat.name,
        model: model,
        requestSource: isPreview ? 'generation_candidate' : options.candidateContent ? 'generation_candidate_adopted' : 'chat',
        provider: isGemini ? 'gemini' : 'openai-compatible',
        systemPrompt: systemPrompt,
        ...(!options.candidateContent && linkedMemoryContext && systemPrompt.includes(linkedMemoryContext)
          ? { linkedMemoryContext }
          : {}),
        messages: isGemini ? messagesPayload : [{
          role: 'system',
          content: systemPrompt
        }, ...messagesPayload],
        temperature: state.globalSettings?.apiTemperatureEnabled === false ? undefined : state.globalSettings?.apiTemperature ?? 0.8,
        ...(state.globalSettings.apiTopPEnabled && state.globalSettings.apiTopP !== undefined ? { top_p: state.globalSettings.apiTopP } : {}),
        ...(state.globalSettings.apiMaxTokensEnabled && state.globalSettings.apiMaxTokens !== undefined ? { max_tokens: state.globalSettings.apiMaxTokens } : {}),
        ...(state.globalSettings.apiPresencePenaltyEnabled && state.globalSettings.apiPresencePenalty !== undefined ? { presence_penalty: state.globalSettings.apiPresencePenalty } : {}),
        ...(state.globalSettings.apiFrequencyPenaltyEnabled && state.globalSettings.apiFrequencyPenalty !== undefined ? { frequency_penalty: state.globalSettings.apiFrequencyPenalty } : {}),
        stream: useStream,
        isGemini: isGemini,
        apiUrl: (() => {
          const rawUrl = isGemini ? geminiConfig.url : `${proxyUrl}/v1/chat/completions`;
          try {
            const safeUrl = new URL(rawUrl, window.location.href);
            ['key', 'api_key', 'apikey', 'token', 'access_token', 'authorization'].forEach(name => {
              if (safeUrl.searchParams.has(name)) safeUrl.searchParams.set(name, '[REDACTED]');
            });
            return safeUrl.toString();
          } catch (_) {
            return String(rawUrl).replace(/([?&](?:key|api_key|apikey|token|access_token|authorization)=)[^&#]*/gi, '$1[REDACTED]');
          }
        })()
      };

      if (isPreview && options.wechatProfile) {
        if (isGemini) {
          return { provider: requestData.provider, url: geminiConfig.url,
            headers: geminiConfig.data.headers, body: JSON.parse(geminiConfig.data.body) };
        }
        const parameters = ['temperature', 'top_p', 'max_tokens', 'presence_penalty', 'frequency_penalty'];
        const body = { model, messages: requestData.messages, stream: false };
        for (const name of parameters) if (requestData[name] !== undefined) body[name] = requestData[name];
        return { provider: requestData.provider, url: proxyUrl + '/v1/chat/completions',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey }, body };
      }

      // 回复守护只保存恢复所需元数据，不保存 API Key 或完整提示词。
      if (!isPreview && !options.candidateContent && window.ReplyTaskStore && (!window.ReplyGuardian || window.ReplyGuardian.settings().enabled)) {
        try {
          const latestUserMessage = [...(chat.history || [])].reverse().find(message =>
            message && message.role === 'user' && !message.isHidden
          );
          replyGuardianTaskId = await window.ReplyTaskStore.begin({
            chatId,
            chatName: chat.name,
            model,
            provider: isGemini ? 'Gemini' : proxyUrl,
            stream: useStream,
            userMessageTimestamp: latestUserMessage && latestUserMessage.timestamp,
            userMessagePreview: latestUserMessage && typeof latestUserMessage.content === 'string'
              ? latestUserMessage.content
              : ''
          });
        } catch (guardianError) {
          console.warn('[回复守护] 创建任务记录失败，不影响本次回复:', guardianError);
        }
      }

      let response;
      let aiResponseContent = '';
      let responsePayload = null;
      let temporaryStreamMessage = null;
      let lastStreamRenderAt = 0;
      let streamRenderPending = false;
      let streamRenderQueued = false;

      function scheduleStreamRender(force = false) {
        if (!isViewingThisChat) return;

        const now = Date.now();
        if (!force && now - lastStreamRenderAt < 120) {
          return;
        }
        if (streamRenderPending) {
          streamRenderQueued = true;
          return;
        }

        lastStreamRenderAt = now;
        streamRenderPending = true;
        Promise.resolve(renderChatInterface(chatId))
          .catch(error => console.warn('流式渲染更新失败:', error))
          .finally(() => {
            streamRenderPending = false;
            if (streamRenderQueued) {
              streamRenderQueued = false;
              scheduleStreamRender(true);
            }
          });
      }

      function updateTemporaryStreamMessage(content) {
        // 关闭视觉上的流式逐字渲染，防止将 JSON 暴露给用户
        // 仅保留底层的流式 API 调用兼容
        // 如果以后需要开启，可以配合 JSON 内容提取器一起使用
        return;
      }

      function reportChatApiFailure(stage, error, startedAt, stream, apiResponse) {
        if (error?.name === 'AbortError') return;
        window.EPhoneConsole?.recordApiError?.({
          stage, feature: isPreview ? '聊天候选' : '聊天', method: 'POST', model, stream,
          endpoint: apiResponse?.url || requestData.apiUrl,
          status: apiResponse?.status,
          contentType: apiResponse?.headers?.get?.('content-type'),
          durationMs: performance.now() - startedAt,
          code: error?.code,
          detail: error?.message || String(error)
        }, apiResponse || error, [apiKey]);
      }
      async function readChatApiResponse(apiResponse, startedAt, stream, read) {
        if (!apiResponse.ok) {
          const error = await getChatApiHttpError(apiResponse);
          reportChatApiFailure('http', error, startedAt, stream, apiResponse);
          throw error;
        }
        recordReadingExcerpt();
        try {
          return await read();
        } catch (error) {
          window.ApiCallInspector?.reportChatReadError?.(apiResponse, error);
          reportChatApiFailure(stream ? 'stream' : 'response', error, startedAt, stream, apiResponse);
          throw error;
        }
      }

      let readingRequestRecorded = false;
      function recordReadingExcerpt() {
        if (isPreview || !readingRequest || readingRequestRecorded) return;
        readingRequestRecorded = true;
        window.recordReadingRequest?.(readingRequest);
      }

      function sendChatRequest(body, signal, apiTrace) {
        const prepared = window.ModelPromptCache?.request(proxyUrl, apiKey, body, { stablePrefix: cacheableSystemPrefix }) || {
          url: proxyUrl + '/v1/chat/completions',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
          body
        };
        return fetch(prepared.url, {
          apiTrace, method: 'POST', headers: prepared.headers, body: JSON.stringify(prepared.body), signal,
          ...(prepared.native ? { credentials: 'omit', redirect: 'error' } : {})
        }, isPreview ? null : chat);
      }

      let toolModelCalls = 0;
      async function sendToolAwareRequest(input) {
        const startedAt = performance.now();
        toolModelCalls++;
        const apiTrace = traceApi(toolModelCalls === 1 ? '生成回复（允许调用工具）'
          : input.forceFinal ? '根据工具结果生成最终回复' : '根据工具结果继续生成回复', { taskId: replyGuardianTaskId });
        let apiResponse;
        try {
          if (isGemini) {
            const request = toGeminiRequestData(model, apiKey, systemPrompt, input.messages, {
              tools: input.tools,
              forceFinal: input.forceFinal
            });
            apiResponse = await fetch(request.url, {
              apiTrace,
              ...request.data,
              signal: input.signal
            }, chat);
          } else {
            const reqBody = {
              model,
              messages: [{ role: 'system', content: systemPrompt }, ...input.messages],
              temperature: state.globalSettings?.apiTemperatureEnabled === false ? undefined : state.globalSettings?.apiTemperature ?? 0.8,
              stream: false,
              ...(input.tools.length ? { tools: input.tools, tool_choice: input.forceFinal ? 'none' : 'auto' } : {}),
              ...(state.globalSettings.apiTopPEnabled && state.globalSettings.apiTopP !== undefined ? { top_p: state.globalSettings.apiTopP } : {}),
              ...(state.globalSettings.apiMaxTokensEnabled && state.globalSettings.apiMaxTokens !== undefined ? { max_tokens: state.globalSettings.apiMaxTokens } : {}),
              ...(state.globalSettings.apiPresencePenaltyEnabled && state.globalSettings.apiPresencePenalty !== undefined ? { presence_penalty: state.globalSettings.apiPresencePenalty } : {}),
              ...(state.globalSettings.apiFrequencyPenaltyEnabled && state.globalSettings.apiFrequencyPenalty !== undefined ? { frequency_penalty: state.globalSettings.apiFrequencyPenalty } : {})
            };
            apiResponse = await sendChatRequest(reqBody, input.signal, apiTrace);
          }
        } catch (networkError) {
          reportChatApiFailure('network', networkError, startedAt, false);
          if (networkError.name === 'AbortError') throw networkError;
          throw new Error(`网络请求失败: ${networkError.message}`);
        }
        response = apiResponse;
        const data = await readChatApiResponse(apiResponse, startedAt, false, () => apiResponse.json());
        routeObservation?.observe(data);
        responsePayload = data;

        if (isGemini) {
          const parts = data?.candidates?.[0]?.content?.parts || [];
          const toolCalls = parts
            .filter(part => part && part.functionCall)
            .map((part, index) => ({
              id: `gemini_call_${Date.now()}_${index}`,
              name: part.functionCall.name,
              arguments: part.functionCall.args || {}
            }));
          return {
            text: parts.map(part => part && part.text || '').join(''),
            toolCalls
          };
        }

        if (data?.type === 'message' && Array.isArray(data.content)) {
          return {
            text: data.content.filter(part => part.type === 'text').map(part => part.text).join(''),
            assistantMessage: { role: 'assistant', content: data.content },
            toolCalls: data.content.filter(part => part.type === 'tool_use').map(part => ({
              id: part.id, name: part.name, arguments: part.input
            }))
          };
        }
        const message = data?.choices?.[0]?.message || {};
        return {
          text: typeof message.content === 'string' ? message.content : '',
          assistantMessage: message,
          toolCalls: (message.tool_calls || []).map(call => ({
            id: call.id,
            name: call.function && call.function.name,
            arguments: call.function && call.function.arguments
          }))
        };
      }

      if (options.candidateContent) {
        aiResponseContent = options.candidateContent;
        response = { status: 200, statusText: 'Adopted candidate' };
        responsePayload = { adoptedCandidate: true };
      } else if (availableMcpTools.length && window.McpChatOrchestrator) {
        aiResponseContent = await window.McpChatOrchestrator.run({
          chat,
          messages: messagesPayload,
          signal: currentApiController.signal,
          send: sendToolAwareRequest
        });
      } else {
        const startedAt = performance.now();
        const apiTrace = traceApi(replyAction, { taskId: replyGuardianTaskId });
        try {
          let reqBody = {
              model: model,
              messages: [{
                  role: 'system',
                  content: systemPrompt
              }, ...messagesPayload],
              temperature: state.globalSettings?.apiTemperatureEnabled === false ? undefined : state.globalSettings?.apiTemperature ?? 0.8,
              stream: useStream,
              ...(state.globalSettings.apiTopPEnabled && state.globalSettings.apiTopP !== undefined ? { top_p: state.globalSettings.apiTopP } : {}),
              ...(state.globalSettings.apiMaxTokensEnabled && state.globalSettings.apiMaxTokens !== undefined ? { max_tokens: state.globalSettings.apiMaxTokens } : {}),
              ...(state.globalSettings.apiPresencePenaltyEnabled && state.globalSettings.apiPresencePenalty !== undefined ? { presence_penalty: state.globalSettings.apiPresencePenalty } : {}),
              ...(state.globalSettings.apiFrequencyPenaltyEnabled && state.globalSettings.apiFrequencyPenalty !== undefined ? { frequency_penalty: state.globalSettings.apiFrequencyPenalty } : {})
          };
          response = isGemini ?
            await fetch(geminiConfig.url, {
              apiTrace,
              ...geminiConfig.data,
              signal: requestController.signal
            }, isPreview ? null : chat) :
            await sendChatRequest(reqBody, requestController.signal, apiTrace);
        } catch (networkError) {
          reportChatApiFailure('network', networkError, startedAt, useStream);
          if (networkError.name === 'AbortError') throw networkError;
          throw new Error(`网络请求失败: ${networkError.message}`);
        }
        aiResponseContent = await readChatApiResponse(response, startedAt, useStream, async () => {
          if (useStream) {
            const text = await readOpenAiStreamResponse(response, streamedText => {
              updateTemporaryStreamMessage(streamedText);
            }, chunk => routeObservation?.observe(chunk));
            responsePayload = { stream: true, content: text };
            return text;
          }
          const data = await response.json();
          routeObservation?.observe(data);
          responsePayload = data;
          return getGeminiResponseText(data);
        });
      }

      if (isPreview) return aiResponseContent;

      if (replyGuardianTaskId && window.ReplyTaskStore) {
        window.ReplyTaskStore.setStage(replyGuardianTaskId, 'receiving', '正在接收回复').catch(() => {});
      }

      if (replyGuardianTaskId && window.ReplyTaskStore) {
        await safelyUpdateReplyGuardian(() => window.ReplyTaskStore.saveResponse(replyGuardianTaskId, aiResponseContent));
      }

      // 记录API响应数据
      const responseData = {
        ...requestData,
        responseTimestamp: Date.now(),
        responseData: responsePayload,
        aiResponseContent: aiResponseContent,
        responseStatus: response.status,
        responseStatusText: response.statusText
      };
      responseData.durationMs = responseData.responseTimestamp - responseData.timestamp;
      const routeResult = window.ModelRouteObserver?.record(chat, routeObservation);
      if (routeResult) responseData.modelRouteObservation = routeResult;

      // 方案4：只有在全局设置中启用API历史记录时才保存
      if (state.globalSettings.enableApiHistory) {
        // 保存到聊天的API历史中
        if (!chat.apiHistory) {
          chat.apiHistory = [];
        }
        chat.apiHistory.push(responseData);

        // 限制历史记录数量，只保留最近50条
        if (chat.apiHistory.length > 50) {
          chat.apiHistory = chat.apiHistory.slice(-50);
        }
      }

      // 保存到数据库
      await db.chats.put(chat);

      lastRawAiResponse = aiResponseContent;
      lastResponseTimestamps = [];
      chat.history = chat.history.filter(msg => !msg.isTemporary);
      const groupReply = chat.isGroup && !options.candidateContent ? parseGroupChatReply(aiResponseContent, chat) : null;
      const parsedMessages = groupReply ? groupReply.messages : parseAiResponse(aiResponseContent);
      const messagesArray = parsedMessages.filter(message => message?.type !== 'character_todo');
      if (replyGuardianTaskId && window.ReplyTaskStore) {
        window.ReplyTaskStore.setStage(replyGuardianTaskId, 'applying', '正在写入聊天').catch(() => {});
      }

      let consolidatedMessages = [];
      if (chat.settings.isOfflineMode && !chat.isGroup && !messagesArray.some(message => message?.speakerType === 'pet')) {

        let offlineBuffer = {
          content: [],
          dialogue: [],
          description: []
        };

        for (const msgData of messagesArray) {
          if (msgData.type === 'offline_text') {

            if (msgData.content) {
              offlineBuffer.content.push(msgData.content);
            } else {
              if (msgData.dialogue) offlineBuffer.dialogue.push(msgData.dialogue);
              if (msgData.description) offlineBuffer.description.push(msgData.description);
            }
          } else {

            if (offlineBuffer.content.length > 0 || offlineBuffer.dialogue.length > 0 || offlineBuffer.description.length > 0) {
              if (offlineBuffer.content.length > 0) {
                consolidatedMessages.push({
                  type: 'offline_text',
                  content: offlineBuffer.content.join('\n')
                });
              }
              if (offlineBuffer.dialogue.length > 0 || offlineBuffer.description.length > 0) {
                consolidatedMessages.push({
                  type: 'offline_text',
                  dialogue: offlineBuffer.dialogue.join('\n'),
                  description: offlineBuffer.description.join('\n')
                });
              }
              offlineBuffer = {
                content: [],
                dialogue: [],
                description: []
              };
            }
            consolidatedMessages.push(msgData);
          }
        }


        if (offlineBuffer.content.length > 0) {
          consolidatedMessages.push({
            type: 'offline_text',
            content: offlineBuffer.content.join('\n')
          });
        }
        if (offlineBuffer.dialogue.length > 0 || offlineBuffer.description.length > 0) {
          consolidatedMessages.push({
            type: 'offline_text',
            dialogue: offlineBuffer.dialogue.join('\n'),
            description: offlineBuffer.description.join('\n')
          });
        }

      } else {
        consolidatedMessages = messagesArray;
      }




      const lastUserMessage = chat.history.filter(m => m.role === 'user' && !m.isHidden).pop();
      const firstTextResponse = messagesArray.find(msg => msg?.type === 'text' && !groupReply?.pending.has(msg));
      if (lastUserMessage &&
        Array.isArray(lastUserMessage.content) &&
        lastUserMessage.content[0]?.type === 'image_url' &&
        !lastUserMessage.imageProcessed &&
        (!groupReply?.pending.size || firstTextResponse)) {
        let description;
        if (firstTextResponse && (firstTextResponse.content || firstTextResponse.message)) {
          description = String(firstTextResponse.content || firstTextResponse.message).trim();
        } else {
          description = "AI已接收并理解了该图片的内容。";
        }

        const imageMessageIndex = chat.history.findIndex(m => m.timestamp === lastUserMessage.timestamp);

        if (imageMessageIndex > -1) {
          console.log(`识图优化：正在将时间戳为 ${lastUserMessage.timestamp} 的图片消息替换为文字描述...`);

          const replacementText = `[系统提示：用户之前发送了一张图片，AI对图片的首次回应（摘要）是：“${description}”]`;

          // =========== 修改开始 (注释掉下面这两行) ===========

          // chat.history[imageMessageIndex].content = replacementText; // <--- 注释掉这行，不要替换原本的图片内容

          chat.history[imageMessageIndex].imageProcessed = true; // 保留这行，标记已处理，防止重复识别
          chat.history[imageMessageIndex].imageDescription = description; // 保存AI对图片的描述，用于Token优化

          // chat.history[imageMessageIndex].type = 'text'; // <--- 注释掉这行，不要改变消息类型

          // =========== 修改结束 ===========
        }
      }

      isViewingThisChat = document.getElementById('chat-interface-screen').classList.contains('active') && state.activeChatId === chatId;
      let callHasBeenHandled = false;
      let messageTimestamp = Date.now();
      if (groupReply) messageTimestamp = Math.max(messageTimestamp, (Number(chat.history.at(-1)?.timestamp) || 0) + 1);
      const groupReplyRound = messageTimestamp;
      let committedMessageCount = 0;
      let notificationShown = false;
      let hasAssistantPhotoNotice = false;
      /** 用于兜底：从本轮的 thought_chain 中取第一个出现的群成员本名，缺 name 时优先用其补全 */
      let lastThoughtChainName = null;

      for (const msgData of consolidatedMessages) {
        if (!msgData || typeof msgData !== 'object') {
          console.warn('收到了格式不规范的AI指令，已跳过:', msgData);
          continue;
        }
        if (window.ChatFiles?.isAction(msgData) && !window.ChatFiles.enabled(chat)) continue;
        if (msgData.type === 'thought_chain') {
          if (chat.isGroup && msgData.character_thoughts && typeof msgData.character_thoughts === 'object') {
            const firstKey = Object.keys(msgData.character_thoughts)[0];
            if (firstKey && chat.members && chat.members.some(m => m.originalName === firstKey)) lastThoughtChainName = firstKey;
          }
          continue; // 直接跳过，不执行任何保存操作
        }
        if (groupReply?.pending.has(msgData)) {
          const pendingMessage = {
            role: 'system',
            type: 'pending_group_reply',
            content: '待确认发言',
            isExcluded: true,
            timestamp: messageTimestamp++,
            pendingGroupReply: {
              text: msgData.content,
              name: msgData.name,
              round: groupReplyRound,
              canRetry: groupReply.retryAction === msgData,
              taskId: groupReply.retryAction ? replyGuardianTaskId : null
            }
          };
          chat.history.push(pendingMessage);
          lastResponseTimestamps.push(pendingMessage.timestamp);
          if (isViewingThisChat) await appendMessage(pendingMessage, chat);
          continue;
        }
        if (!(groupReply && msgData.recoveredGroupText) && chat.settings.enableTts !== false && msgData.type === 'text' && typeof msgData.content === 'string' && msgData.content.trim().startsWith('[V]')) {
          msgData.type = 'voice_message';
          msgData.content = msgData.content.replace('[V]', '').trim();
        }
        if (chat.isGroup && !msgData.actorId && msgData.name && msgData.name === chat.name) {
          console.error(`AI幻觉已被拦截！试图使用群名 ("${chat.name}") 作为角色名。消息内容:`, msgData);
          continue;
        }
        if (!msgData.type) {
          if (chat.isGroup && msgData.name && msgData.message) {
            msgData.type = 'text';
          } else if (msgData.content) {
            msgData.type = 'text';
          } else {
            console.warn("收到了格式不规范的AI指令（缺少type和content），已跳过:", msgData);
            continue;
          }
        }

        if (window.CharacterBond && !window.CharacterBond.isAllowedPetMessage(msgData, chat)) {
          console.warn('已拦截共同宠物无权执行的指令:', msgData.type);
          continue;
        }

        if (msgData.type === 'video_call_response') {
          videoCallState.isAwaitingResponse = false;
          if (msgData.decision === 'accept') {
            startVideoCall();
          } else {
            const aiMessage = {
              role: 'assistant',
              content: window.RemarkNames.callDeclined(chat, '视频'),
              timestamp: Date.now()
            };
            chat.history.push(aiMessage);
            await db.chats.put(chat);
            showScreen('chat-interface-screen');
            renderChatInterface(chatId);
          }
          callHasBeenHandled = true;
          break;
        }

        if (msgData.type === 'voice_call_response' || msgData.type === 'group_voice_response') continue;

        if (msgData.type === 'group_call_response') {
          if (!await window.CharacterIdentity.prepare(chat, msgData, isViewingThisChat)) continue;
          if (msgData.decision === 'join') {
            const member = window.CharacterIdentity.member(chat, msgData);
            if (member && !videoCallState.participants.some(p => p.id === member.id)) {
              videoCallState.participants.push(member);
            }
          }
          callHasBeenHandled = true;
          continue;
        }

        if (chat.isGroup && !msgData.actorId && msgData.name && msgData.name === chat.name) {
          console.error(`AI幻觉已被拦截！试图使用群名 ("${chat.name}") 作为角色名。消息内容:`, msgData);
          continue;
        }

        if (chat.isGroup && !msgData.name && !msgData.actorId && msgData.type !== 'narration') {
          if (chat.members && chat.members.length > 0) {
            const fallbackName = lastThoughtChainName && window.CharacterIdentity.candidates(lastThoughtChainName, chat.members).length === 1 ? lastThoughtChainName : (chat.members.length === 1 ? chat.members[0].originalName : null);
            msgData.name = fallbackName;
            console.warn(`[群聊兜底] 消息缺少 name，已自动补全为: ${fallbackName}`, msgData);
          } else {
            console.error(`AI幻觉已被拦截！试图在群聊中发送一条没有“name”的消息。消息内容:`, msgData);
            continue;
          }
        }

        if (!await window.CharacterIdentity.prepare(chat, msgData, isViewingThisChat)) {
          if (options.candidateContent) throw new Error('尚未确认发言角色，原回复已保留。');
          continue;
        }

        let aiMessage = null;
        const currentMessageTimestamp = messageTimestamp++;
        let baseMessage = {
          rrOrigin: 'ai',
          role: 'assistant',
          senderName: msgData.name || chat.name,
          senderId: msgData.actorId || null,
          timestamp: currentMessageTimestamp
        };
        if (window.CharacterBond && !chat.isGroup) {
          baseMessage = window.CharacterBond.decorateAssistantBase(baseMessage, msgData, chat);
          baseMessage.senderId = baseMessage.actorId;
        }

        lastResponseTimestamps.push(currentMessageTimestamp);

        let assistantPhoto;
        if (['ai_image', 'naiimag', 'googleimag', 'openaiimag'].includes(msgData.type)) {
          const photos = window.CharacterImageReferences;
          const provider = photos?.chatPhotoProvider(msgData.type, chat) || msgData.type;
          if (provider === 'ai_image' && msgData.type !== 'ai_image') {
            msgData.description ||= msgData.prompt || msgData.image_prompt;
          } else if (msgData.type === 'ai_image' && provider !== 'ai_image') {
            msgData.prompt = msgData.image_prompt || msgData.description ||
              (provider === 'openaiimag' ? 'A beautiful scene' : 'a beautiful scene');
          }
          msgData.type = provider;
          if (provider !== 'ai_image' && msgData.photo_subject) {
            const prompt = msgData.prompt || msgData.image_prompt || msgData.description || 'a beautiful scene';
            assistantPhoto = await photos?.generateAssistantPhoto(
              chat, msgData.photo_subject, provider, prompt, traceApi('按角色回复尝试锁脸')
            );
            if (!state.chats[chatId]) return;
          }
        }

        if (assistantPhoto?.image) {
          aiMessage = {...baseMessage, ...assistantPhoto.image};
        } else switch (msgData.type) {
          case 'ai_video':
            aiMessage = await window.VideoGeneration?.message(chat, msgData, baseMessage);
            break;
          case 'send_file':
          case 'edit_file':
            aiMessage = await window.ChatFiles?.createAssistantFile(chat, msgData, baseMessage, filteredHistory);
            if (!aiMessage || !await window.ChatFiles.storeAssistantFile(chat, aiMessage)) {
              lastResponseTimestamps.pop();
              if (options.candidateContent) throw new Error('候选中的文件未能生成，原回复已保留。');
              continue;
            }
            break;
          case 'add_todo': {
            if (!chat.settings.enableTodoList) continue;

            const todoContent = msgData.content;
            const todoDate = msgData.date || getTodoDateString(window.StoryTime?.now(chat) || new Date());
            const todoTime = msgData.time || '';
            const todoType = msgData.task_type || '日常';


            const todoStatus = (msgData.status === 'completed') ? 'completed' : 'pending';

            if (todoContent) {
              if (!chat.todoList) chat.todoList = [];

              const newTodo = {
                id: Date.now() + Math.random(),
                content: todoContent,
                date: todoDate,
                time: todoTime,
                type: todoType,

                status: todoStatus, // <--- 这里使用变量

                creator: 'char',
                timestamp: Date.now()
              };

              chat.todoList.push(newTodo);

              // (可选) 如果是已完成的任务，系统提示也可以稍微变一下
              const actionText = todoStatus === 'completed' ? '记录了一条已完成事项' : '为你添加了待办';
              visibleSystemMessage = {
                content: `[${chat.name} ${actionText}: "${todoContent}"]`
              };

              console.log(`AI 添加事项: ${todoContent}, 状态: ${todoStatus}`);
            }
            break;
          }
          case 'narration': {
            const content = window.RemarkNames.generatedNarration(chat, msgData.content);
            if (!content) continue;
            aiMessage = {
              role: 'system', // 强制设为 system 角色以便居中显示
              type: 'narration',
              content,
              ...(!chat.isGroup && /\{\{\s*user\s*\}\}/i.test(msgData.content) ? { narrationTemplate: msgData.content } : {}),
              senderName: '旁白',
              timestamp: messageTimestamp++ // 【修复】这里必须用 messageTimestamp
            };
            break;
          }
          case 'synth_music':

            if (!chat.settings.enableSynthMusic) {
              continue;
            }


            aiMessage = {
              ...baseMessage, // 继承基础属性 (role, timestamp等)
              type: 'synth_music',
              // 确保群聊时名字正确 (优先用AI返回的名字)
              senderName: msgData.name || chat.originalName,
              title: msgData.title || '即兴旋律',
              reason: msgData.reason || '',
              instrument: msgData.instrument || 'piano',
              notes: msgData.notes || []
            };


            break;
          case 'buy_item': {
            const itemName = msgData.item_name;
            const price = parseFloat(msgData.price);
            const reason = msgData.reason || '想买';

            if (!itemName || isNaN(price) || price <= 0) continue; // 数据无效跳过

            // 1. 重新获取钱包数据（确保实时性）
            const currentWallet = await db.userWallet.get('main');
            const cardIndex = currentWallet?.kinshipCards?.findIndex(c => c.chatId === chat.id);

            if (cardIndex > -1) {
              const card = currentWallet.kinshipCards[cardIndex];
              const remaining = card.limit - (card.spent || 0);

              if (remaining >= price) {
                // 2. 执行扣款
                currentWallet.kinshipCards[cardIndex].spent = (card.spent || 0) + price;
                await db.userWallet.put(currentWallet);

                // 3. 记录账单
                await db.userTransactions.add({
                  ...window.StoryTime?.transaction(chat.id),
                  timestamp: Date.now(),
                  type: 'expense',
                  amount: price,
                  description: `亲属卡消费-${chat.name}-${itemName}`
                });

                // 4. 生成系统通知消息 (AI发送的)
                const successMsg = {
                  role: 'assistant', // 或者是 'system'，看你喜好
                  senderName: chat.name, // 加上这个确保群聊显示正常
                  type: 'text', // 或者用 'pat_message' 样式
                  content: `[支付宝通知] 我使用亲属卡消费了 ¥${price.toFixed(2)} 购买了“${itemName}”。\n💭 ${reason}`,
                  timestamp: messageTimestamp++
                };

                chat.history.push(successMsg);

                // 如果是当前查看的聊天，直接上屏
                if (isViewingThisChat) {
                  appendMessage(successMsg, chat);
                } else {
                  // 如果在后台，发送通知
                  showNotification(chat.id, `${chat.name} 使用亲属卡消费了 ¥${price}`);
                }

                // 5. (可选) 将购买记录写入角色的模拟淘宝历史，增加真实感
                if (!chat.simulatedTaobaoHistory) chat.simulatedTaobaoHistory = { totalBalance: 0, purchases: [] };
                if (!chat.simulatedTaobaoHistory.purchases) chat.simulatedTaobaoHistory.purchases = [];

                chat.simulatedTaobaoHistory.purchases.unshift({
                  rrOrigin: 'ai',
                  itemName: itemName,
                  price: price,
                  status: '已签收',
                  reason: reason,
                  image_prompt: `${itemName}, product photography` // 简单生成个prompt
                });

                hasPerformedMajorAction = true; // 标记为已执行重要操作（用于后台活动）
              } else {
                console.log(`AI 想要购买 ${itemName} (¥${price}) 但亲属卡余额不足 (剩 ¥${remaining})`);
                // 可选：让 AI 发一条消息抱怨没钱了
                const failMsg = {
                  role: 'assistant',
                  senderName: chat.name,
                  content: `本来想买“${itemName}”的，但是亲属卡额度好像不够了... (¥${price})`,
                  timestamp: messageTimestamp++
                };
                chat.history.push(failMsg);
                if (isViewingThisChat) appendMessage(failMsg, chat);
              }
            }
            continue;
          }
          case 'kinship_response': {
            // 1. 找到最近的一条 pending 请求
            const requestMsg = chat.history.findLast(m => m.type === 'kinship_request' && m.status === 'pending');

            if (requestMsg) {
              requestMsg.status = (msgData.decision === 'accept') ? 'accepted' : 'rejected';
              const isGrant = requestMsg.requestType === 'grant' || !requestMsg.requestType; // 兼容旧数据

              if (msgData.decision === 'accept') {
                // --- 同意逻辑 ---

                // 只有当是 'grant' (用户送钱) 时，才写入本地钱包额度
                // 如果是 'request' (AI 出钱)，本地钱包其实不需要记录 limit，
                // 因为目前的钱包系统只记录 "用户给别人花的钱"。
                // 但为了显示好看，也可以存进去，但在扣款逻辑里要区分。
                // 这里简单起见，我们都存，但在 UI 上区分显示。

                const wallet = await db.userWallet.get('main');
                if (!wallet.kinshipCards) wallet.kinshipCards = [];

                const existingIndex = wallet.kinshipCards.findIndex(c => c.chatId === chat.id);
                if (existingIndex > -1) {
                  wallet.kinshipCards[existingIndex].limit = requestMsg.limit;
                  wallet.kinshipCards[existingIndex].type = isGrant ? 'out' : 'in'; // 标记方向
                } else {
                  wallet.kinshipCards.push({
                    chatId: chat.id,
                    limit: requestMsg.limit,
                    spent: 0,
                    type: isGrant ? 'out' : 'in' // out=用户出钱, in=AI出钱
                  });
                }
                await db.userWallet.put(wallet);

                // --- 构造 AI 回复 ---
                let defaultReason = "";
                if (isGrant) {
                  defaultReason = "那我就不客气收下啦，谢谢你的礼物~"; // AI 接受馈赠
                } else {
                  defaultReason = "没问题，以后想买什么就买，我养你。"; // AI 同意包养用户
                }

                aiMessage = {
                  ...baseMessage,
                  type: 'text',
                  content: msgData.reason || defaultReason
                };
              } else {
                // --- 拒绝逻辑 ---
                let defaultReason = "";
                if (isGrant) {
                  defaultReason = "不用啦，我自己有钱花，心意领了。"; // AI 拒绝馈赠
                } else {
                  defaultReason = "这...最近手头有点紧，下次吧。"; // AI 拒绝包养
                }

                aiMessage = {
                  ...baseMessage,
                  type: 'text',
                  content: msgData.reason || defaultReason
                };
              }

              await db.chats.put(chat);
              renderChatInterface(chatId);
            }
            break;
          }
          case 'couple_invite_request': {
            if (!chat.settings.enableCoupleSpacePrompt) break;
            
            const coupleSpaces = getCoupleSpaces();
            const hasCoupleSpace = coupleSpaces.find(s => s.charId === chatId);
            const pendingInvite = chat.history.findLast(m => m.type === 'couple_invite' && m.status === 'pending');
            
            if (!hasCoupleSpace && !pendingInvite) {
              const inviteMsg = {
                role: 'assistant',
                type: 'couple_invite',
                status: 'pending',
                senderName: chat.originalName || chat.name,
                timestamp: messageTimestamp++
              };
              chat.history.push(inviteMsg);
              
              if (isViewingThisChat) {
                appendMessage(inviteMsg, chat);
              }
            }
            aiMessage = null;
            break;
          }
          case 'couple_space_unbind': {
            if (!chat.settings.enableCoupleSpacePrompt) break;
            
            const coupleSpaces = getCoupleSpaces();
            const hasCoupleSpace = coupleSpaces.find(s => s.charId === chatId);
            
            if (hasCoupleSpace) {
              const newSpaces = coupleSpaces.filter(s => s.charId !== chatId);
              saveCoupleSpaces(newSpaces);
              
              if (localStorage.getItem('coupleSpaceLastId') === chatId) {
                localStorage.removeItem('coupleSpaceLastId');
              }
              
               const { user, character } = window.RemarkNames.participantNames(chat);
              
              const unbindMsg = {
                role: 'system',
                type: 'system_notification',
                 content: `[系统提示：${character}主动解除了${user ? `与${user}的` : ''}情侣空间绑定。]`,
                timestamp: messageTimestamp++
              };
              chat.history.push(unbindMsg);
              
              if (isViewingThisChat) {
                appendMessage(unbindMsg, chat);
              }
              
              // 关闭情侣空间UI（如果处于打开状态）
              try {
                if (document.getElementById('couple-space-screen') && document.getElementById('couple-space-screen').classList.contains('active')) {
                  showCoupleSpaceSelect('list');
                }
              } catch(e) {}
            }
            
            aiMessage = null;
            break;
          }
          case 'couple_invite_decision': {
            const pendingInvite = chat.history.findLast(m => m.type === 'couple_invite' && m.status === 'pending');
            if (pendingInvite) {
               const { user, character } = window.RemarkNames.participantNames(chat);
              const isAccept = msgData.decision === 'accept';

              // 更新原始邀请卡片状态
              pendingInvite.status = isAccept ? 'accepted' : 'rejected';

              // 添加角色的响应卡片
              const responseCard = {
                role: 'assistant',
                type: 'couple_invite_response',
                decision: isAccept ? 'accept' : 'reject',
                senderName: chat.originalName || chat.name,
                timestamp: Date.now()
              };
              chat.history.push(responseCard);

              // 添加隐藏系统消息作为上下文
              const hiddenMsg = {
                role: 'system',
                content: isAccept
                   ? `[系统提示：${character}接受了${user ? `${user}的` : ''}邀请，情侣空间已开启。]`
                   : `[系统提示：${character}拒绝了${user ? `${user}的` : ''}情侣空间邀请。]`,
                timestamp: Date.now() + 1,
                isHidden: true
              };
              chat.history.push(hiddenMsg);

              // 如果接受，创建情侣空间
              if (isAccept) {
                confirmCoupleSpace(chatId);
              }

              await db.chats.put(chat);
              renderChatInterface(chatId);
              renderChatList();
            }
            // 这个类型不产生普通消息，跳过
            aiMessage = null;
            break;
          }
          case 'send_private_message': {
            // 检查跨聊天消息开关
            const enableCrossChat = chat.settings.enableCrossChat !== null
              ? chat.settings.enableCrossChat
              : state.globalSettings.enableCrossChat;
            
            if (enableCrossChat === false) {
              console.log(`[跨聊天消息] 群聊→私聊功能已关闭，已拦截 send_private_message 指令`);
              aiMessage = null;
              continue;
            }

            const senderOriginalName = msgData.name;
            const recipientOriginalName = msgData.recipient;

            const userOriginalName = state.qzoneSettings.nickname || '{{user}}';
            const userNickname = chat.settings.myNickname || '我';

            // 兼容多种写法：接受本名、昵称、"我"、"{{user}}"
            if (recipientOriginalName === userOriginalName || 
                recipientOriginalName === userNickname ||
                recipientOriginalName === '我' ||
                recipientOriginalName === '{{user}}') {

              const privateChat = window.CharacterIdentity.privateChat(chat, msgData);

              if (privateChat) {

                lastPrivateMessagesSent = [];

                const messagesToSend = Array.isArray(msgData.content) ? msgData.content : [msgData.content];
                let newMessagesCount = 0;

                for (const contentString of messagesToSend) {
                  if (!contentString || !contentString.trim()) continue;

                  const privateMessage = {
                    rrOrigin: 'ai',
                    role: 'assistant',
                    senderName: senderOriginalName,
                    senderId: msgData.actorId,
                    content: contentString,
                    timestamp: messageTimestamp++
                  };


                  lastPrivateMessagesSent.push({
                    chatId: privateChat.id,
                    timestamp: privateMessage.timestamp
                  });

                  privateChat.history.push(privateMessage);
                  newMessagesCount++;
                }

                if (newMessagesCount > 0) {
                  if (state.activeChatId !== privateChat.id) {
                    privateChat.unreadCount = (privateChat.unreadCount || 0) + newMessagesCount;
                    showNotification(privateChat.id, `${privateChat.name} 发来了 ${newMessagesCount} 条新消息`);
                  }
                  await db.chats.put(privateChat);
                }

                aiMessage = null;

              } else {
                console.warn(`AI ${senderOriginalName} 尝试发送私信，但未找到其对应的私聊会话。`);
                aiMessage = null;
              }
            } else {
              console.warn(`AI 尝试发送私信给非用户角色 (${recipientOriginalName})，此功能暂不支持。`);
              aiMessage = null;
            }

            continue;
          }
          case 'send_group_message': {
            // 检查跨聊天消息开关
            const enableCrossChat = chat.settings.enableCrossChat !== null
              ? chat.settings.enableCrossChat
              : state.globalSettings.enableCrossChat;
            
            if (enableCrossChat === false) {
              console.log(`[跨聊天消息] 私聊→群聊功能已关闭，已拦截 send_group_message 指令`);
              aiMessage = null;
              continue;
            }

            // 这是从私聊 -> 群聊 的新功能
            const senderOriginalName = msgData.name || chat.originalName; // 'chat' 是当前的私聊
            const targetGroupName = msgData.targetGroupName;
            const messagesToSend = Array.isArray(msgData.content) ? msgData.content : [String(msgData.content)];

            if (!targetGroupName && !msgData.targetGroupId) {
              console.warn(`AI ${senderOriginalName} 尝试发送群聊消息，但未指定 targetGroupName。`);
              continue;
            }

            // 1. 查找目标群聊，并确保AI是该群的成员
            const targetGroupChat = await window.CharacterIdentity.targetGroup(chat, msgData);

            if (targetGroupChat) {
              // 2. 找到了群聊，准备发送消息
              let newMessagesCount = 0;
              for (const contentString of messagesToSend) {
                if (!contentString || !contentString.trim()) continue;

                // 3. 创建一个标准群聊AI消息
                const groupMessage = {
                  rrOrigin: 'ai',
                  role: 'assistant',
                  senderName: senderOriginalName, // AI的本名
                  senderId: msgData.actorId,
                  content: contentString,
                  timestamp: messageTimestamp++ // 使用主循环的时间戳
                };

                // 4. 将消息添加到目标群聊的历史记录中
                targetGroupChat.history.push(groupMessage);
                newMessagesCount++;
              }

              if (newMessagesCount > 0) {
                // 5. 更新群聊的未读状态和通知
                if (state.activeChatId !== targetGroupChat.id) {
                  targetGroupChat.unreadCount = (targetGroupChat.unreadCount || 0) + newMessagesCount;

                  // 为了通知，获取AI在该群的群昵称
                  const member = window.CharacterIdentity.member(targetGroupChat, msgData);
                  const senderDisplayName = member ? member.groupNickname : senderOriginalName;

                  showNotification(targetGroupChat.id, `${senderDisplayName}: ${messagesToSend[0]}`);
                }

                // 6. 保存对 *目标群聊* 的更改
                await db.chats.put(targetGroupChat);
                state.chats[targetGroupChat.id] = targetGroupChat; // 确保内存状态也更新
              }

              // 7. 这条消息不应显示在当前的私聊中，所以设置 aiMessage 为 null
              aiMessage = null;

            } else {
              console.warn(`AI ${senderOriginalName} 尝试向一个不存在的或TA不在的群聊 "${targetGroupName}" 发送消息。`);
              // (可选) 可以在私聊中生成一条 "发送失败" 的消息，但目前保持安静
              aiMessage = null;
            }

            continue; // 继续处理下一条指令
          }
          case 'view_myphone':
            if (!chat.isGroup && window.PhoneWorks && await PhoneWorks.onView(chat, msgData.apps)) continue;
            // 处理查看User手机的请求
            if (!chat.isGroup && msgData.apps) {
              const userChat = state.chats[chatId]; // 当前聊天就是User的角色
              let appsToView = Array.isArray(msgData.apps) ? msgData.apps : [msgData.apps];

              // 如果包含"all"，则查看所有APP
              if (appsToView.includes('all')) {
                appsToView = ['qq', 'album', 'taobao', 'amap', 'browser', 'memo', 'diary', 'music', 'app_usage'];
              }

              let viewResults = [];

              // 遍历要查看的APP
              for (const app of appsToView) {
                let appData = null;
                let appName = '';

                switch (app) {
                  case 'qq':
                    appName = 'QQ';
                    appData = userChat.myPhoneSimulatedQQConversations || [];
                    if (appData.length > 0) {
                      const qqSummary = appData.slice(0, 5).map(conv => {
                        const latestMsg = conv.messages && conv.messages.length > 0
                          ? conv.messages[conv.messages.length - 1]
                          : null;
                        return `- ${conv.name}: ${latestMsg ? latestMsg.content.substring(0, 30) + '...' : '暂无消息'}`;
                      }).join('\n');
                      viewResults.push(`**QQ聊天列表** (共${appData.length}个联系人):\n${qqSummary}`);
                    } else {
                      viewResults.push(`**QQ聊天列表**: 空的`);
                    }
                    break;

                  case 'album':
                    appName = '相册';
                    appData = userChat.myPhoneAlbum || [];
                    if (appData.length > 0) {
                      const albumSummary = appData.slice(0, 5).map(photo =>
                        `- ${new Date(photo.timestamp).toLocaleString()}: ${photo.description || '无描述'}`
                      ).join('\n');
                      viewResults.push(`**相册** (共${appData.length}张照片):\n${albumSummary}`);
                    } else {
                      viewResults.push(`**相册**: 空的`);
                    }
                    break;

                  case 'taobao':
                    appName = '淘宝';
                    appData = userChat.myPhoneTaobaoHistory || [];
                    if (appData.length > 0) {
                      const taobaoSummary = appData.slice(0, 5).map(order =>
                        `- ${order.productName || order.name}: ¥${order.price} (${order.status})`
                      ).join('\n');
                      viewResults.push(`**淘宝订单** (共${appData.length}个订单):\n${taobaoSummary}`);
                    } else {
                      viewResults.push(`**淘宝订单**: 空的`);
                    }
                    break;

                  case 'amap':
                    appName = '高德地图';
                    appData = userChat.myPhoneAmapHistory || [];
                    if (appData.length > 0) {
                      const amapSummary = appData.slice(0, 5).map(record =>
                        `- ${new Date(record.timestamp).toLocaleString()}: ${record.location}`
                      ).join('\n');
                      viewResults.push(`**高德地图足迹** (共${appData.length}条记录):\n${amapSummary}`);
                    } else {
                      viewResults.push(`**高德地图足迹**: 空的`);
                    }
                    break;

                  case 'browser':
                    appName = '浏览器';
                    appData = userChat.myPhoneBrowserHistory || [];
                    if (appData.length > 0) {
                      const browserSummary = appData.slice(0, 5).map(record =>
                        `- ${new Date(record.timestamp).toLocaleString()}: ${record.title}`
                      ).join('\n');
                      viewResults.push(`**浏览器历史** (共${appData.length}条记录):\n${browserSummary}`);
                    } else {
                      viewResults.push(`**浏览器历史**: 空的`);
                    }
                    break;

                  case 'memo':
                    appName = '备忘录';
                    appData = userChat.myPhoneMemos || [];
                    if (appData.length > 0) {
                      const memoSummary = appData.slice(0, 5).map(memo =>
                        `- ${memo.title || '无标题'}: ${memo.content.substring(0, 30)}...`
                      ).join('\n');
                      viewResults.push(`**备忘录** (共${appData.length}条):\n${memoSummary}`);
                    } else {
                      viewResults.push(`**备忘录**: 空的`);
                    }
                    break;

                  case 'diary':
                    appName = '日记';
                    appData = userChat.myPhoneDiaries || [];
                    if (appData.length > 0) {
                      const diarySummary = appData.slice(0, 3).map(diary =>
                        `- ${diary.date}: ${diary.content.substring(0, 50)}...`
                      ).join('\n');
                      viewResults.push(`**日记** (共${appData.length}篇):\n${diarySummary}`);
                    } else {
                      viewResults.push(`**日记**: 空的`);
                    }
                    break;

                  case 'music':
                    appName = '网易云音乐';
                    appData = userChat.myPhoneMusicPlaylist || [];
                    if (appData.length > 0) {
                      const musicSummary = appData.slice(0, 5).map(song =>
                        `- ${song.title} - ${song.artist}`
                      ).join('\n');
                      viewResults.push(`**网易云音乐播放列表** (共${appData.length}首歌):\n${musicSummary}`);
                    } else {
                      viewResults.push(`**网易云音乐播放列表**: 空的`);
                    }
                    break;

                  case 'app_usage':
                    appName = 'APP使用记录';
                    appData = userChat.myPhoneAppUsage || [];
                    if (appData.length > 0) {
                      const usageSummary = appData.slice(0, 5).map(record => {
                        const hours = Math.floor(record.usageTimeMinutes / 60);
                        const minutes = record.usageTimeMinutes % 60;
                        let timeString = '';
                        if (hours > 0) timeString += `${hours}小时`;
                        if (minutes > 0) timeString += `${minutes}分钟`;
                        if (!timeString) timeString = '小于1分钟';
                        return `- ${record.appName} (${record.category || '其他'}): ${timeString}`;
                      }).join('\n');
                      viewResults.push(`**APP使用记录** (共${appData.length}条):\n${usageSummary}`);
                    } else {
                      viewResults.push(`**APP使用记录**: 空的`);
                    }
                    break;
                }
              }

              // 将查看结果作为隐藏的系统消息注入到对话中
               const { user, character } = window.RemarkNames.participantNames(chat);
              const viewResultMessage = {
                role: 'system',
                 content: `[系统提示：${character}查看了${user ? `${user}的` : ''}手机，以下是真实数据]\n\n${viewResults.join('\n\n')}\n\n[请基于以上真实数据给出你的感想和反应，不要编造内容]`,
                timestamp: Date.now(),
                isHidden: true
              };

              chat.history.push(viewResultMessage);
              console.log(`📱 AI查看了User手机: ${appsToView.join(', ')}`);
            }
            continue;
          case 'update_thoughts':
            if (!chat.isGroup) recordResponseThoughts(chat, msgData);
            continue;
          case 'change_user_nickname':
            if (!chat.isGroup && typeof msgData.new_name === 'string') {
              const newNickname = msgData.new_name.trim();
              if (newNickname && newNickname !== chat.settings.myNickname) {
                const names = window.RemarkNames.participantNames(chat);
                chat.settings.myNickname = newNickname;

                const systemMessage = {
                  role: 'system',
                  type: 'pat_message',
                   content: `${names.character}将${names.user ? `对${names.user}的` : ''}称呼改为“${newNickname}”。`,
                  timestamp: messageTimestamp++
                };
                chat.history.push(systemMessage);

                if (isViewingThisChat) {
                  appendMessage(systemMessage, chat);
                }
              }
            }
            continue;
          case 'change_remark_name':
            if (!chat.isGroup && typeof msgData.new_name === 'string') {
              const systemMessage = window.RemarkNames.recordChange(chat, msgData.new_name, 'character', messageTimestamp++);
              if (systemMessage) {
                if (isViewingThisChat) {
                  appendMessage(systemMessage, chat);
                  document.getElementById('chat-header-title').textContent = chat.name;
                }
                await syncCharacterNameInGroups(chat);
              }
            }
            continue;

          case 'change_avatar': {
            const avatarName = msgData.name;
            const foundAvatar = chat.settings.aiAvatarLibrary.find(avatar => avatar.name === avatarName);
            if (foundAvatar) {
              chat.settings.aiAvatar = foundAvatar.url;

              const systemNotice = {
                role: 'system',
                type: 'pat_message',
                 content: `[${window.RemarkNames.participantNames(chat).character}更换了头像]`,
                timestamp: Date.now()
              };
              chat.history.push(systemNotice);

              await syncCharacterAvatarInGroups(chat);

              if (isViewingThisChat) {
                appendMessage(systemNotice, chat);
                renderChatInterface(chatId);
              }
            }
            continue;
          }
          case 'change_user_avatar': {
            const avatarName = msgData.name;
            const foundAvatar = chat.settings.myAvatarLibrary.find(avatar => avatar.name === avatarName);
            if (foundAvatar) {
              chat.settings.myAvatar = foundAvatar.url;

               const { user, character } = window.RemarkNames.participantNames(chat);
               const systemNotice = {
                role: 'system',
                type: 'pat_message',
                 content: `[${character}更换了${user ? `${user}的` : ''}头像]`,
                timestamp: Date.now()
              };
              chat.history.push(systemNotice);

              if (isViewingThisChat) {
                appendMessage(systemNotice, chat);
                renderChatInterface(chatId);
              }
            }
            continue;
          }

          case 'gomoku_move': {

            const x = parseInt(msgData.x);
            const y = parseInt(msgData.y);


            if (!isNaN(x) && !isNaN(y)) {
              handleAiGomokuMove({
                x: x,
                y: y
              });
            } else {
              console.warn("AI的五子棋移动指令包含无效坐标，已忽略:", msgData);
            }
            continue;
          }

          case 'waimai_response':
            const requestMessageIndex = chat.history.findIndex(m => m.timestamp === msgData.for_timestamp);
            if (requestMessageIndex > -1) {
              const originalMsg = chat.history[requestMessageIndex];
              originalMsg.status = msgData.status;
              originalMsg.paidBy = msgData.status === 'paid' ? msgData.name : null;
              originalMsg.paidById = msgData.status === 'paid' ? msgData.actorId : null;
              if (isViewingThisChat) {
                const bubble = document.querySelector(`.message-bubble[data-timestamp="${msgData.for_timestamp}"]`);
                if (bubble) {
                  bubble.classList.remove('status-pending');
                  bubble.classList.add(`status-${msgData.status}`);
                  const userActions = bubble.querySelector('.waimai-user-actions');
                  if (userActions) userActions.remove();
                }
              }
            }
            continue;

          case 'qzone_post':
            const newPost = {
              rrOrigin: 'ai',
              type: msgData.postType || 'shuoshuo',
              content: msgData.content || '',
              publicText: msgData.publicText || '',
              hiddenContent: msgData.hiddenContent || '',
              image_prompt: msgData.image_prompt || '',
              timestamp: Date.now(),
              authorId: msgData.actorId,
              authorOriginalName: msgData.name,
              authorGroupId: chat.groupId,
              visibleGroupIds: null
            };



            if (newPost.type === 'ai_video' && !await window.VideoGeneration?.post(chat, msgData, newPost)) continue;
            if (msgData.postType === 'naiimag' && msgData.prompt) {
              try {

                const prompts = Array.isArray(msgData.prompt) ? msgData.prompt.slice(0, 2) : [msgData.prompt];
                console.log(`📸 动态NovelAI图片生成开始，共${prompts.length}张图片`);


                const generatedImageUrls = [];


                for (let i = 0; i < prompts.length; i++) {
                  const aiPrompt = prompts[i];
                  console.log(`生成第${i + 1}张图片，prompt:`, aiPrompt);

                  if (typeof generateNaiImageFromPrompt === 'function') {
                    const generatedData = await generateNaiImageFromPrompt(aiPrompt, chat.id, undefined, traceApi('按聊天内容生成图片'));
                    generatedImageUrls.push(generatedData.imageUrl);
                    continue;
                  }


                  const naiPrompts = getCharacterNAIPrompts(chat.id);


                  const finalPositivePrompt = aiPrompt + ', ' + naiPrompts.positive;
                  const finalNegativePrompt = naiPrompts.negative;

                  console.log(`📝 使用${naiPrompts.source === 'character' ? '角色专属' : '系统'}提示词配置`);
                  console.log('最终正面提示词:', finalPositivePrompt);
                  console.log('最终负面提示词:', finalNegativePrompt);


                  const apiKey = localStorage.getItem('novelai-api-key');
                  const model = localStorage.getItem('novelai-model') || 'nai-diffusion-4-5-full';
                  const settings = getNovelAISettings();

                  if (!apiKey) {
                    throw new Error('NovelAI API Key未配置。请在NovelAI设置中填写API Key。');
                  }

                  const [width, height] = settings.resolution.split('x').map(Number);


                  let requestBody;

                  if (model.includes('nai-diffusion-4')) {

                    requestBody = {
                      input: finalPositivePrompt,
                      model: model,
                      action: 'generate',
                      parameters: {
                        params_version: 3, // V4必须使用版本3
                        width: width,
                        height: height,
                        scale: settings.cfg_scale,
                        sampler: settings.sampler,
                        steps: settings.steps,
                        seed: settings.seed === -1 ? Math.floor(Math.random() * 9999999999) : settings.seed,
                        n_samples: 1,
                        ucPreset: settings.uc_preset,
                        qualityToggle: settings.quality_toggle,
                        autoSmea: false,
                        dynamic_thresholding: false,
                        controlnet_strength: 1,
                        legacy: false,
                        add_original_image: true,
                        cfg_rescale: 0,
                        noise_schedule: 'karras', // V4使用karras
                        legacy_v3_extend: false,
                        skip_cfg_above_sigma: null,
                        use_coords: false,
                        legacy_uc: false,
                        normalize_reference_strength_multiple: true,
                        inpaintImg2ImgStrength: 1,
                        characterPrompts: [],

                        v4_prompt: {
                          caption: {
                            base_caption: finalPositivePrompt,
                            char_captions: []
                          },
                          use_coords: false,
                          use_order: true
                        },

                        v4_negative_prompt: {
                          caption: {
                            base_caption: finalNegativePrompt,
                            char_captions: []
                          },
                          legacy_uc: false
                        },
                        negative_prompt: finalNegativePrompt,
                        deliberate_euler_ancestral_bug: false,
                        prefer_brownian: true

                      }
                    };
                  } else {

                    requestBody = {
                      input: finalPositivePrompt,
                      model: model,
                      action: 'generate',
                      parameters: {
                        width: width,
                        height: height,
                        scale: settings.cfg_scale,
                        sampler: settings.sampler,
                        steps: settings.steps,
                        seed: settings.seed === -1 ? Math.floor(Math.random() * 9999999999) : settings.seed,
                        n_samples: 1,
                        ucPreset: settings.uc_preset,
                        qualityToggle: settings.quality_toggle,
                        sm: settings.smea,
                        sm_dyn: settings.smea_dyn,
                        dynamic_thresholding: false,
                        controlnet_strength: 1,
                        legacy: false,
                        add_original_image: false,
                        cfg_rescale: 0,
                        noise_schedule: 'native',
                        negative_prompt: finalNegativePrompt
                      }
                    };
                  }

                  console.log('🚀 发送NAI请求:', requestBody);


                  let apiUrl;


                  if (model.includes('nai-diffusion-4')) {

                    apiUrl = 'https://image.novelai.net/ai/generate-image-stream';
                  } else {

                    apiUrl = 'https://image.novelai.net/ai/generate-image';
                  }

                  let corsProxy = settings.cors_proxy;


                  if (corsProxy === 'custom') {
                    corsProxy = settings.custom_proxy_url || '';
                  }


                  if (corsProxy && corsProxy !== '') {
                    apiUrl = corsProxy + encodeURIComponent(apiUrl);
                  }

                  const response = await fetch(apiUrl, {
                    apiTrace: traceApi('按聊天内容生成图片'),
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      'Authorization': 'Bearer ' + apiKey
                    },
                    body: JSON.stringify(requestBody)
                  });

                  console.log('Response status:', response.status);
                  console.log('Response headers:', [...response.headers.entries()]);

                  if (!response.ok) {
                    const errorText = await response.text();
                    console.error('API错误响应:', errorText);
                    throw new Error(`API请求失败 (${response.status}): ${errorText}`);
                  }


                  const contentType = response.headers.get('content-type');
                  console.log('Content-Type:', contentType);


                  let zipBlob;
                  let imageDataUrl;
                  if (contentType && contentType.includes('text/event-stream')) {
                    console.log('检测到 SSE 流式响应，开始解析...');


                    const text = await response.text();
                    console.log('收到 SSE 数据，大小:', text.length);


                    const lines = text.trim().split('\n');
                    let base64Data = null;

                    for (let i = lines.length - 1; i >= 0; i--) {
                      const line = lines[i].trim();
                      if (line.startsWith('data: ') && line !== 'data: [DONE]') {
                        const dataContent = line.substring(6);


                        try {
                          const jsonData = JSON.parse(dataContent);


                          if (jsonData.event_type === 'final' && jsonData.image) {
                            base64Data = jsonData.image;
                            console.log('✅ 找到 final 事件的图片数据');
                            break;
                          }


                          if (jsonData.data) {
                            base64Data = jsonData.data;
                            console.log('从 JSON.data 中提取图片数据');
                            break;
                          }
                          if (jsonData.image) {
                            base64Data = jsonData.image;
                            console.log('从 JSON.image 中提取图片数据');
                            break;
                          }
                        } catch (e) {

                          base64Data = dataContent;
                          console.log('直接使用 base64 数据');
                          break;
                        }
                      }
                    }

                    if (!base64Data) {
                      throw new Error('无法从 SSE 响应中提取图片数据');
                    }


                    const isPNG = base64Data.startsWith('iVBORw0KGgo');
                    const isJPEG = base64Data.startsWith('/9j/');

                    if (isPNG || isJPEG) {
                      console.log('✅ 检测到直接的图片 base64 数据 (PNG/JPEG)');

                      const binaryString = atob(base64Data);
                      const bytes = new Uint8Array(binaryString.length);
                      for (let i = 0; i < binaryString.length; i++) {
                        bytes[i] = binaryString.charCodeAt(i);
                      }
                      const imageBlob = new Blob([bytes], {
                        type: isPNG ? 'image/png' : 'image/jpeg'
                      });
                      console.log('图片 Blob 创建成功，大小:', imageBlob.size);


                      const reader = new FileReader();
                      imageDataUrl = await new Promise((resolve, reject) => {
                        reader.onloadend = () => resolve(reader.result);
                        reader.onerror = reject;
                        reader.readAsDataURL(imageBlob);
                      });
                      console.log('✅ 图片转换成功！🎨');
                    } else {

                      console.log('当作 ZIP 文件处理...');
                      const binaryString = atob(base64Data);
                      const bytes = new Uint8Array(binaryString.length);
                      for (let i = 0; i < binaryString.length; i++) {
                        bytes[i] = binaryString.charCodeAt(i);
                      }
                      zipBlob = new Blob([bytes]);
                      console.log('ZIP Blob 大小:', zipBlob.size);
                    }
                  } else {

                    zipBlob = await response.blob();
                    console.log('收到数据，类型:', zipBlob.type, '大小:', zipBlob.size);
                  }


                  if (!imageDataUrl && zipBlob) {

                    try {

                      if (typeof JSZip === 'undefined') {
                        throw new Error('JSZip库未加载，请刷新页面重试');
                      }


                      const zip = await JSZip.loadAsync(zipBlob);
                      console.log('ZIP文件内容:', Object.keys(zip.files));


                      let imageFile = null;
                      for (let filename in zip.files) {
                        if (filename.match(/\.(png|jpg|jpeg|webp)$/i)) {
                          imageFile = zip.files[filename];
                          console.log('找到图片文件:', filename);
                          break;
                        }
                      }

                      if (!imageFile) {
                        throw new Error('ZIP文件中未找到图片');
                      }


                      const imageBlob = await imageFile.async('blob');
                      console.log('提取的图片大小:', imageBlob.size);


                      const reader = new FileReader();
                      imageDataUrl = await new Promise((resolve, reject) => {
                        reader.onloadend = () => resolve(reader.result);
                        reader.onerror = reject;
                        reader.readAsDataURL(imageBlob);
                      });
                      console.log('✅ 图片解压成功！');
                    } catch (zipError) {
                      console.error('ZIP解压失败:', zipError);
                      throw new Error('图片解压失败: ' + zipError.message);
                    }
                  }

                  console.log(`✅ NAI图片${i + 1}生成成功！`);
                  generatedImageUrls.push(imageDataUrl);
                }


                newPost.imageUrls = generatedImageUrls;

                if (generatedImageUrls.length === 1) {
                  newPost.imageUrl = generatedImageUrls[0];
                }

                newPost.prompt = msgData.prompt;
                newPost.imageCount = generatedImageUrls.length;
                console.log(`✅ 动态NovelAI图片全部生成完成: ${generatedImageUrls.length}张`);
              } catch (error) {
                console.error('❌ 动态NAI图片生成失败:', error);

                newPost.content = (newPost.content || newPost.publicText || '') + `\n[图片生成失败: ${error.message}]`;
              }
            }

            // Google Imagen 动态图片生成
            if (msgData.postType === 'googleimag' && msgData.prompt) {
              try {
                const googlePrompt = msgData.prompt || 'a beautiful scene';
                console.log(`📸 动态Google Imagen图片生成开始，prompt:`, googlePrompt);

                const googleResult = await generateGoogleImagenFromPrompt(googlePrompt, traceApi('按角色回复生成图片'));
                newPost.imageUrls = [googleResult.imageUrl];
                newPost.imageUrl = googleResult.imageUrl;
                newPost.prompt = googlePrompt;
                newPost.imageCount = 1;
                console.log(`✅ 动态Google Imagen图片生成完成`);
              } catch (error) {
                console.error('❌ 动态Google Imagen图片生成失败:', error);
                newPost.content = (newPost.content || newPost.publicText || '') + `\n[Google Imagen图片生成失败: ${error.message}]`;
              }
            }

            // GPT 动态图片生成
            if (msgData.postType === 'openaiimag' && msgData.prompt) {
              try {
                const openAIPrompt = msgData.prompt || 'A beautiful scene';
                const openAIResult = await generateOpenAIImageFromPrompt(openAIPrompt, [], traceApi('按角色回复生成图片'));
                newPost.imageUrls = [openAIResult.imageUrl];
                newPost.imageUrl = openAIResult.imageUrl;
                newPost.prompt = openAIPrompt;
                newPost.fullPrompt = openAIResult.fullPrompt;
                newPost.model = openAIResult.model;
                newPost.mimeType = openAIResult.mimeType;
                newPost.requestId = openAIResult.requestId;
                newPost.imageCount = 1;
              } catch (error) {
                console.error('❌ 动态 GPT 图片生成失败:', error);
                newPost.content = (newPost.content || newPost.publicText || '') + `\n[GPT 图片生成失败: ${error.message}]`;
              }
            }

            await db.qzonePosts.add(newPost);
            updateUnreadIndicator(unreadPostsCount + 1);
            if (isViewingThisChat && document.getElementById('qzone-screen').classList.contains('active')) {
              await renderQzonePosts();
            }
            continue;

          case 'qzone_comment': {
            const postToComment = await db.qzonePosts.get(parseInt(msgData.postId));
            if (postToComment) {
              if (!postToComment.comments) postToComment.comments = [];

              const commenterName = msgData.name;
              const createCommentObject = (text, meaning = null, replyTo = null) => ({
                rrOrigin: 'ai',
                ...window.CharacterIdentity.commentFields(msgData),
                commenterName,
                text: processMentions(text, chat),
                meaning,
                replyTo,
                timestamp: Date.now()
              });

              if (msgData.stickerMeaning) {
                const sticker = state.userStickers.find(s => s.name === msgData.stickerMeaning);
                if (sticker) {
                  postToComment.comments.push(createCommentObject(sticker.url, sticker.name, msgData.replyTo || null));
                } else {
                  console.warn(`AI 尝试评论一个不存在的表情: "${msgData.stickerMeaning}"`);
                  postToComment.comments.push(createCommentObject(`[表情: ${msgData.stickerMeaning}]`, null, msgData.replyTo || null));
                }
              } else if (Array.isArray(msgData.comments)) {
                msgData.comments.forEach(commentText => {
                  if (typeof commentText === 'string' && commentText.trim()) {
                    postToComment.comments.push(createCommentObject(commentText, null, msgData.replyTo || null));
                  }
                });
              } else if (typeof msgData.commentText === 'string' && msgData.commentText.trim()) {
                postToComment.comments.push(createCommentObject(msgData.commentText, null, msgData.replyTo || null));
              }

              await db.qzonePosts.update(postToComment.id, {
                comments: postToComment.comments
              });
              updateUnreadIndicator(unreadPostsCount + 1);
              console.log(`后台活动: 角色 "${chat.name}" 评论了动态 #${msgData.postId}`);

              if (!chat.commentCooldowns) chat.commentCooldowns = {};
              chat.commentCooldowns[msgData.postId] = Date.now();
            }
            continue;
          }
          case 'qzone_like':
            const postToLike = await db.qzonePosts.get(parseInt(msgData.postId));
            if (postToLike) {
              if (!postToLike.likes) postToLike.likes = [];
              if (window.CharacterIdentity.addLike(postToLike, msgData.actorId, msgData.name)) {
                await db.qzonePosts.update(postToLike.id, {
                  likes: postToLike.likes,
                  likeActors: postToLike.likeActors
                });
                updateUnreadIndicator(unreadPostsCount + 1);
                if (isViewingThisChat && document.getElementById('qzone-screen').classList.contains('active')) {
                  await renderQzonePosts();
                }
              }
            }
            continue;
          case 'repost': {
            const originalPost = await db.qzonePosts.get(parseInt(msgData.postId));
            if (originalPost) {
              const newPost = {
                rrOrigin: 'ai',
                type: 'repost',
                timestamp: Date.now(),
                authorId: msgData.actorId,
                authorOriginalName: msgData.name,
                authorGroupId: chat.groupId,
                repostComment: msgData.comment || '',
                originalPost: originalPost,
                visibleGroupIds: null
              };
              await db.qzonePosts.add(newPost);
              updateUnreadIndicator(unreadPostsCount + 1);
              console.log(`后台活动: 角色 "${chat.name}" 转发了动态 #${msgData.postId}`);
            }
            continue;
          }
          case 'video_call_request':
            if (!videoCallState.isActive && !videoCallState.isAwaitingResponse) {
              state.activeChatId = chatId;
              videoCallState.activeChatId = chatId;
              videoCallState.isAwaitingResponse = true;
              videoCallState.isGroupCall = chat.isGroup;
              videoCallState.callRequester = msgData.name || chat.name;
              showIncomingCallModal('video', chat);
            }
            continue;
          case 'voice_call_request':
            if (!voiceCallState.isActive && !voiceCallState.isAwaitingResponse) {
              state.activeChatId = chatId;
              voiceCallState.activeChatId = chatId;
              voiceCallState.isAwaitingResponse = true;
              voiceCallState.isGroupCall = chat.isGroup;
              voiceCallState.callRequester = msgData.name || chat.name;
              showIncomingCallModal('voice', chat);
            }
            continue;
          case 'group_call_request':
            if (!videoCallState.isActive && !videoCallState.isAwaitingResponse) {
              state.activeChatId = chatId;
              videoCallState.activeChatId = chatId;
              videoCallState.isAwaitingResponse = true;
              videoCallState.isGroupCall = true;
              videoCallState.initiator = 'ai';
              videoCallState.callRequester = msgData.name;
              showIncomingCallModal('video', chat);
            }
            continue;
          case 'group_voice_request':
            if (!voiceCallState.isActive && !voiceCallState.isAwaitingResponse) {
              state.activeChatId = chatId;
              voiceCallState.activeChatId = chatId;
              voiceCallState.isAwaitingResponse = true;
              voiceCallState.isGroupCall = true;
              voiceCallState.initiator = 'ai';
              voiceCallState.callRequester = msgData.name;
              showIncomingCallModal('voice', chat);
            }
            continue;
          case 'pat_user':
            const patterName = window.RemarkNames.eventName(chat, msgData.name, msgData.actorId);
            const suffix = msgData.suffix ? ` ${msgData.suffix.trim()}` : '';
            const patMessage = {
              role: 'system',
              type: 'pat_message',
              ...window.RemarkNames.userNameNotice(chat, `${patterName}拍了拍`, suffix),
              timestamp: Date.now()
            };
            chat.history.push(patMessage);
            if (isViewingThisChat) {
              const phoneScreen = document.getElementById('phone-screen');
              phoneScreen.classList.remove('pat-animation');
              void phoneScreen.offsetWidth;
              phoneScreen.classList.add('pat-animation');
              setTimeout(() => phoneScreen.classList.remove('pat-animation'), 500);
              appendMessage(patMessage, chat);
            } else {
              showNotification(chatId, patMessage.content);
            }
            continue;
          case 'update_status':
            chat.status.text = msgData.status_text;
            chat.status.isBusy = msgData.is_busy || false;
            chat.status.lastUpdate = Date.now();
            const statusUpdateMessage = {
              role: 'system',
              type: 'pat_message',
              content: `[${window.RemarkNames.eventName(chat, msgData.name, msgData.actorId)}更新了状态：${msgData.status_text}]`,
              timestamp: Date.now()
            };
            chat.history.push(statusUpdateMessage);
            if (isViewingThisChat) {
              appendMessage(statusUpdateMessage, chat);
            }
            renderChatList();
            continue;
          case 'location_share':
            aiMessage = {
              ...baseMessage,
              type: 'location_share',
              content: msgData.content
            };
            break;
          case 'change_music':
            if (window.isMusicAwareChat ? window.isMusicAwareChat(chatId) : (musicState.isActive && musicState.activeChatId === chatId)) {
              const songNameFromAI = msgData.song_name || msgData.song || msgData.name;

              if (typeof songNameFromAI === 'string' && songNameFromAI.trim()) {
                const songNameToFind = songNameFromAI.replace(/^\[?\d+\]?[\s.-]*/, '').trim();
                const targetSongIndex = musicState.playlist.findIndex(track => track.name.toLowerCase() === songNameToFind.toLowerCase());

                if (targetSongIndex > -1) {
                  playSong(targetSongIndex, false, musicState.multiSyncEnabled ? 'character' : 'user');
                  const track = musicState.playlist[targetSongIndex];

                  const changerName = window.RemarkNames.eventName(chat, msgData.name, msgData.actorId);
                  const { user } = window.RemarkNames.participantNames(chat);

                  const musicChangeMessage = {
                    role: 'system',
                    type: 'pat_message',
                    content: `[♪ ${changerName}${user ? `为${user}` : ''}切歌： 《${track.name}》 - ${track.artist}]`,
                    timestamp: Date.now()
                  };
                  chat.history.push(musicChangeMessage);
                  if (isViewingThisChat) {
                    appendMessage(musicChangeMessage, chat);
                  }
                } else {
                  console.warn(`歌曲查找失败: AI请求的歌曲名"${songNameFromAI}"(处理后为"${songNameToFind}") 在播放列表中未找到。`);
                }
              } else {
                console.error("AI返回的change_music指令中，歌曲名无效或缺失:", msgData);
              }
            }
            continue;
          case 'create_memory':
            const newMemory = {
              chatId: chatId,
              authorId: chatId,
              description: msgData.description,
              timestamp: Date.now(),
              type: 'ai_generated'
            };
            await db.memories.add(newMemory);
            console.log(`AI "${chat.name}" 记录了一条新回忆:`, msgData.description);
            continue;
          case 'create_countdown':
            const targetDate = new Date(msgData.date);
            if (!isNaN(targetDate) && targetDate > new Date()) {
              const newCountdown = {
                chatId: chatId,
                authorId: chatId,
                description: msgData.title,
                timestamp: Date.now(),
                type: 'countdown',
                targetDate: targetDate.getTime()
              };
              await db.memories.add(newCountdown);
              console.log(`AI "${chat.name}" 创建了一个新约定:`, msgData.title);
            }
            continue;
          case 'share_sms_number':
          case 'send_sms':
            if (!isPreview && window.SmsEngine) await window.SmsEngine.qqAction(chat, msgData);
            continue;
          case 'block_user':
            if (!chat.isGroup) {
              chat.relationship.status = 'blocked_by_ai';
              const { user, character } = window.RemarkNames.participantNames(chat);
              const hiddenMessage = {
                role: 'system',
                content: `[系统提示：${character}主动拉黑了${user || '此聊天'}。]`,
                timestamp: Date.now(),
                isHidden: true
              };
              chat.history.push(hiddenMessage);
              await db.chats.put(chat);
              if (isViewingThisChat) {
                renderChatInterface(chatId);
              }
              renderChatList();
              break;
            }
            continue;
          case 'friend_request_response':
            if (!chat.isGroup && chat.relationship?.status === 'pending_ai_approval') {
              if (msgData.decision === 'accept') {
                chat.relationship.status = 'friend';
                aiMessage = {
                  ...baseMessage,
                  content: "我通过了你的好友申请，我们现在是好友啦！"
                };
              } else {
                chat.relationship.status = 'blocked_by_ai';
                aiMessage = {
                  ...baseMessage,
                  content: "抱歉，我拒绝了你的好友申请。"
                };
              }
              chat.relationship.applicationReason = '';
            }
            break;
          case 'poll':
            const pollOptions = typeof msgData.options === 'string' ?
              msgData.options.split('\n').filter(opt => opt.trim()) :
              (Array.isArray(msgData.options) ? msgData.options : []);
            if (pollOptions.length < 2) continue;
            aiMessage = {
              ...baseMessage,
              type: 'poll',
              question: msgData.question,
              options: pollOptions,
              votes: {},
              isClosed: false,
            };
            break;
          case 'gift': {
            const {
              itemName,
              itemPrice,
              image_prompt
            } = msgData;

            if (itemName && !isNaN(parseFloat(itemPrice)) && image_prompt) {

              const imageUrl = getPollinationsImageUrl(image_prompt);

              aiMessage = {
                ...baseMessage,
                type: 'gift',
                items: [{
                  name: itemName,
                  price: parseFloat(itemPrice),
                  imageUrl: imageUrl,
                  quantity: 1
                }],
                total: parseFloat(itemPrice),
                recipients: msgData.recipients || null
              };
            } else {
              console.warn(`AI 尝试赠送一个格式不正确的随机礼物:`, msgData);
            }
            break;
          }
          case 'vote':
            const pollToVote = chat.history.find(m => m.timestamp === msgData.poll_timestamp);
            if (pollToVote && !pollToVote.isClosed) {
              Object.keys(pollToVote.votes).forEach(option => {
                const voterIndex = pollToVote.votes[option].indexOf(msgData.name);
                if (voterIndex > -1) {
                  pollToVote.votes[option].splice(voterIndex, 1);
                }
              });
              if (!pollToVote.votes[msgData.choice]) {
                pollToVote.votes[msgData.choice] = [];
              }
              if (!pollToVote.votes[msgData.choice].includes(msgData.name)) {
                pollToVote.votes[msgData.choice].push(msgData.name);
              }
              if (isViewingThisChat) {
                renderChatInterface(chatId);
              }
            }
            continue;
          case 'red_packet':
            aiMessage = {
              ...baseMessage,
              ...msgData,
              totalAmount: msgData.amount,
              claimedBy: {},
              isFullyClaimed: false
            };


            if (aiMessage.packetType === 'lucky') {
              const allocatedAmounts = generateRandomPacketAmounts(aiMessage.amount, aiMessage.count);
              aiMessage.allocatedAmounts = allocatedAmounts;
              aiMessage.unclaimedAmounts = [...allocatedAmounts];
            }


            if (msgData.receiver) {
              aiMessage.receiverName = msgData.receiver;
              delete aiMessage.receiver;
            }
            break;
          case 'open_red_packet':
            const packetToOpen = chat.history.find(m => m.timestamp === msgData.packet_timestamp);

            const claimerOriginalName = msgData.name;
            const isMember = chat.members.some(member => member.originalName === claimerOriginalName);


            if (!isMember) {
              console.warn(`AI 角色 "${claimerOriginalName}" 尝试领取不属于自己的群聊红包。操作已被拦截。`);
              continue;
            }

            if (packetToOpen && packetToOpen.packetType === 'direct') {
              if (packetToOpen.receiverName !== msgData.name) {
                console.warn(`AI 角色 "${msgData.name}" 尝试领取不属于自己的专属红包 (接收人: ${packetToOpen.receiverName})。操作已被拦截。`);
                continue;
              }
            }

            if (packetToOpen && !packetToOpen.isFullyClaimed && !(packetToOpen.claimedBy && packetToOpen.claimedBy[msgData.name])) {
              let claimedAmountAI = 0;
              const remainingAmount = packetToOpen.totalAmount - Object.values(packetToOpen.claimedBy || {}).reduce((sum, val) => sum + val, 0);
              const remainingCount = packetToOpen.count - Object.keys(packetToOpen.claimedBy || {}).length;
              if (remainingCount > 0) {
                if (packetToOpen.packetType === 'direct') {
                  claimedAmountAI = packetToOpen.totalAmount;
                }

                else if (packetToOpen.unclaimedAmounts && packetToOpen.unclaimedAmounts.length > 0) {

                  claimedAmountAI = packetToOpen.unclaimedAmounts.pop();
                }

                else {
                  console.warn("检测到旧版红包，回退到旧的（不公平）随机算法 (triggerAiResponse)");
                  const remainingAmount = packetToOpen.totalAmount - Object.values(packetToOpen.claimedBy || {}).reduce((sum, val) => sum + val, 0);
                  if (remainingCount === 1) {
                    claimedAmountAI = remainingAmount;
                  } else {
                    const min = 0.01;
                    const max = remainingAmount - (remainingCount - 1) * min;
                    claimedAmountAI = Math.random() * (max - min) + min;
                  }
                }

                claimedAmountAI = parseFloat(claimedAmountAI.toFixed(2));
                if (!packetToOpen.claimedBy) packetToOpen.claimedBy = {};
                packetToOpen.claimedBy[msgData.name] = claimedAmountAI;


                const claimerDisplayName = window.RemarkNames.eventName(chat, msgData.name, msgData.actorId);
                const senderDisplayName = packetToOpen.role === 'user'
                  ? window.RemarkNames.participantNames(chat).user
                  : window.RemarkNames.eventName(chat, packetToOpen.senderName, packetToOpen.senderId);
                const claimText = `${claimerDisplayName}领取了${senderDisplayName ? `${senderDisplayName}的` : ''}红包`;

                const aiClaimedMessage = {
                  role: 'system',
                  type: 'pat_message',
                  content: claimText,
                  timestamp: messageTimestamp++
                };
                chat.history.push(aiClaimedMessage);

                let hiddenContentForAI = `[系统提示：${claimText}，金额 ${claimedAmountAI.toFixed(2)} 元。`;
                if ((packetToOpen.unclaimedAmounts && packetToOpen.unclaimedAmounts.length === 0) || (Object.keys(packetToOpen.claimedBy).length >= packetToOpen.count)) {
                  packetToOpen.isFullyClaimed = true;
                  const finishedMessage = {
                    role: 'system',
                    type: 'pat_message',
                    content: `${senderDisplayName ? `${senderDisplayName}的` : ''}红包已被领完`,
                    timestamp: messageTimestamp++
                  };
                  chat.history.push(finishedMessage);
                  let luckyKing = {
                    name: '',
                    amount: -1
                  };
                  if (packetToOpen.packetType === 'lucky' && packetToOpen.count > 1) {
                    Object.entries(packetToOpen.claimedBy).forEach(([name, amount]) => {
                      if (amount > luckyKing.amount) {
                        luckyKing = {
                          name,
                          amount
                        };
                      }
                    });
                  }
                  if (luckyKing.name) {
                    const luckyKingDisplayName = luckyKing.name === (state.qzoneSettings.nickname || '{{user}}')
                      ? window.RemarkNames.participantNames(chat).user
                      : window.RemarkNames.eventName(chat, luckyKing.name);
                    hiddenContentForAI += luckyKingDisplayName ? ` 红包已被领完，手气王是 ${luckyKingDisplayName}！` : ' 红包已被领完。';
                  } else {
                    hiddenContentForAI += ` 红包已被领完。`;
                  }
                }
                hiddenContentForAI += ' 请根据这个结果发表你的评论。]';
                const hiddenMessageForAI = {
                  role: 'system',
                  content: hiddenContentForAI,
                  timestamp: messageTimestamp++,
                  isHidden: true
                };
                chat.history.push(hiddenMessageForAI);
              }
              if (isViewingThisChat) {
                renderChatInterface(chatId);
                renderChatList();
              }
            }
            continue;

          case 'accept_transfer': {
            const originalTransferMsgIndex = chat.history.findIndex(m => m.timestamp === msgData.for_timestamp);
            if (originalTransferMsgIndex > -1) {
              const originalMsg = chat.history[originalTransferMsgIndex];

              // 防止重复接收
              if (originalMsg.type !== 'transfer' || originalMsg.role !== 'user' || originalMsg.isReceived || originalMsg.isRefund || (originalMsg.status && originalMsg.status !== 'pending')) continue;

              originalMsg.status = 'accepted';
              originalMsg.responderId = msgData.actorId;
              originalMsg.responderName = msgData.name;

              // ★★★ 新增：构造 AI 的“已收款”消息 ★★★
              aiMessage = {
                role: 'assistant',
                senderName: msgData.name || chat.name,
                senderId: msgData.actorId,
                receiverName: '我',
                type: 'transfer',
                isReceived: true,  // 标记为收款
                amount: originalMsg.amount,
                currency: originalMsg.currency || 'CNY',
                note: '已收款',
                timestamp: messageTimestamp++
              };
              
              if (isViewingThisChat) {
                const bubble = document.querySelector(`.message-bubble[data-timestamp="${msgData.for_timestamp}"]`);
                if (bubble) {
                  const noteEl = bubble.querySelector('.transfer-note');
                  const { sender, recipient } = window.getChatTransferParties(chat, aiMessage);
                  if (noteEl) noteEl.textContent = window.formatTransferResult(sender, recipient, 'accepted');
                }
              }
              // 去掉 continue，让它流转到下方的统一推送逻辑(if aiMessage...)
              break;
            }
            continue;
          }

          case 'decline_transfer': {
            const originalTransferMsgIndex = chat.history.findIndex(m => m.timestamp === msgData.for_timestamp);
            if (originalTransferMsgIndex > -1) {
              const originalMsg = chat.history[originalTransferMsgIndex];

              // --- 修复：如果已经处理过，直接忽略 ---
              if (originalMsg.type !== 'transfer' || originalMsg.role !== 'user' || originalMsg.isReceived || originalMsg.isRefund || (originalMsg.status && originalMsg.status !== 'pending')) {
                console.warn(`AI试图重复拒收一笔已处理的转账 (状态: ${originalMsg.status})，已拦截。`);
                continue;
              }

              originalMsg.status = 'declined';
              originalMsg.responderId = msgData.actorId;
              originalMsg.responderName = msgData.name;
              await processTransaction(originalMsg.amount, 'income', `转账退款-${chat.name}`, chat.id);
              const refundMessage = {
                role: 'assistant',
                senderName: msgData.name || chat.name,
                senderId: msgData.actorId,
                type: 'transfer',
                isRefund: true, // 确保标记为退款
                amount: originalMsg.amount,
                currency: originalMsg.currency || 'CNY',
                note: '转账已被拒收',
                receiverName: '我', // 明确接收人
                timestamp: messageTimestamp++
              };
              chat.history.push(refundMessage);
              if (isViewingThisChat) {
                const bubble = document.querySelector(`.message-bubble[data-timestamp="${msgData.for_timestamp}"]`);
                if (bubble) {
                  const noteEl = bubble.querySelector('.transfer-note');
                  const { sender, recipient } = window.getChatTransferParties(chat, refundMessage);
                  if (noteEl) noteEl.textContent = window.formatTransferResult(sender, recipient, 'declined');
                }
                appendMessage(refundMessage, chat);
              }
            }
            continue;
          }
          case 'change_group_name':
            if (chat.isGroup && msgData.new_name) {
              const newName = msgData.new_name.trim();
              const memberNames = chat.members.map(m => m.originalName);

              if (memberNames.includes(newName)) {
                console.warn(`AI (${msgData.name}) 试图将群名更改为成员名 ("${newName}")。操作已被程序阻止。`);
                continue;
              }

              chat.name = newName;

              const changerDisplayName = window.RemarkNames.eventName(chat, msgData.name, msgData.actorId);

              const systemMessage = {
                role: 'system',
                type: 'pat_message',
                content: `${changerDisplayName} 将群名修改为 “${chat.name}”`,
                timestamp: messageTimestamp++
              };
              chat.history.push(systemMessage);

              if (isViewingThisChat) {
                appendMessage(systemMessage, chat);
                document.getElementById('chat-header-title').textContent = chat.name;
              }
            }
            continue;
          case 'change_remark_name':
            if (!chat.isGroup && typeof msgData.new_name === 'string') {
              const systemMessage = window.RemarkNames.recordChange(chat, msgData.new_name, 'character', messageTimestamp++);
              if (systemMessage) {
                if (isViewingThisChat) {
                  appendMessage(systemMessage, chat);
                  document.getElementById('chat-header-title').textContent = chat.name;
                }
                await syncCharacterNameInGroups(chat);
              }
            }
            continue;

          case 'change_group_avatar':
            if (chat.isGroup && msgData.avatar_name) {
              const avatarName = msgData.avatar_name;
              const library = chat.settings.groupAvatarLibrary || [];
              const foundAvatar = library.find(avatar => avatar.name === avatarName);

              if (foundAvatar) {
                chat.settings.groupAvatar = foundAvatar.url;

                const changerDisplayName = window.RemarkNames.eventName(chat, msgData.name, msgData.actorId);

                const systemMessage = {
                  role: 'system',
                  type: 'pat_message',
                  content: `${changerDisplayName} 更换了群头像`,
                  timestamp: messageTimestamp++
                };
                chat.history.push(systemMessage);

                if (isViewingThisChat) {
                  appendMessage(systemMessage, chat);
                }
              } else {
                console.warn(`AI 尝试使用一个不存在的群头像: "${avatarName}"`);
              }
            }
            continue;
          case 'system_message': {
            const content = window.RemarkNames.generatedNarration(chat, msgData.content);
            if (!content) continue;
            aiMessage = {
              role: 'system',
              type: 'pat_message',
              content,
              ...(!chat.isGroup && /\{\{\s*user\s*\}\}/i.test(msgData.content) ? { narrationTemplate: msgData.content } : {}),
              timestamp: Date.now()
            };
            break;
          }
          case 'share_link':
            aiMessage = {
              ...baseMessage,
              type: 'share_link',
              title: msgData.title,
              description: msgData.description,
              source_name: msgData.source_name,
              content: msgData.content
            };
            break;
          case 'quote_reply': {
            let originalMessage = null;


            if (msgData.target_content) {
              originalMessage = [...chat.history].reverse().find(m =>
                !m.isHidden &&
                (
                  m.content === msgData.target_content ||
                  (typeof m.content === 'string' && m.content.trim() === msgData.target_content.trim())
                )
              );

              if (!originalMessage) {
                console.warn(`[本轮引用失败] AI ${msgData.name} 尝试引用内容 "${(msgData.target_content || '').substring(0, 20)}..."，但在本轮历史中未找到。`);
              }
            }


            else if (msgData.target_timestamp) {
              originalMessage = chat.history.find(m => m.timestamp === msgData.target_timestamp);
            }


            if (originalMessage) {


              let quotedSenderDisplayName;

              if (originalMessage.role === 'user') {

                quotedSenderDisplayName = chat.settings.myNickname || '我';
              } else {

                if (chat.isGroup) {

                  quotedSenderDisplayName = getDisplayNameInGroup(chat, originalMessage.senderName, originalMessage.senderId);
                } else {

                  quotedSenderDisplayName = chat.name;
                }
              }

              const quoteContext = {
                timestamp: originalMessage.timestamp,
                role: originalMessage.role, rrOrigin: originalMessage.rrOrigin, rrEdited: originalMessage.rrEdited, rrMode: originalMessage.rrMode,
                senderName: quotedSenderDisplayName,
                senderId: originalMessage.role === 'user' ? 'user' : originalMessage.senderId,

                content: String(originalMessage.content || '').substring(0, 50)
              };


              aiMessage = {
                ...baseMessage,
                content: msgData.reply_content,
                quote: quoteContext
              };
            } else {

              console.warn(`引用回复失败: 找不到目标消息 (Content: ${msgData.target_content}, TS: ${msgData.target_timestamp})`);
              aiMessage = {
                ...baseMessage,
                content: msgData.reply_content
              };
            }
            break;
          }
          case 'send_and_recall': {
            if (!isViewingThisChat) continue;
            const tempMessageData = {
              ...baseMessage,
              content: msgData.content
            };
            const tempMessageElement = createMessageElement(tempMessageData, chat);
            appendMessage(tempMessageData, chat, true);
            await new Promise(resolve => setTimeout(resolve, Math.random() * 2000 + 500));
            const bubbleWrapper = document.querySelector(`.message-bubble[data-timestamp="${tempMessageData.timestamp}"]`)?.closest('.message-wrapper');
            if (bubbleWrapper) {
              bubbleWrapper.classList.add('recalled-animation');
              await new Promise(resolve => setTimeout(resolve, 300));
              const recalledMessage = {
                role: 'assistant',
                senderName: msgData.name || chat.name,
                type: 'recalled_message',
                senderId: msgData.actorId,
                content: `${window.RemarkNames.eventName(chat, msgData.name, msgData.actorId)}撤回了一条消息`,
                timestamp: tempMessageData.timestamp,
                recalledData: {
                  originalType: 'text',
                  originalContent: msgData.content
                }
              };
              const msgIndex = chat.history.findIndex(m => m.timestamp === tempMessageData.timestamp);
              if (msgIndex > -1) {
                chat.history[msgIndex] = recalledMessage;
              } else {
                chat.history.push(recalledMessage);
              }
              const placeholder = await createMessageElement(recalledMessage, chat);
              if (document.body.contains(bubbleWrapper)) {
                bubbleWrapper.parentNode.replaceChild(placeholder, bubbleWrapper);
              }
            }
            continue;
          }

          case 'thought_chain_block':
            aiMessage = {
              ...baseMessage,
              type: 'thought_chain_block',
              content: msgData.content
            };
            break;
          case 'text':
            aiMessage = {
              ...baseMessage,
              content: String(msgData.content || msgData.message),
              ...(groupReply && msgData.recoveredGroupText ? { recoveredGroupText: true } : {})
            };
            break;
          case 'sticker':
            if (msgData.meaning) {
              const sticker = findBestStickerMatch(msgData.meaning, state.userStickers);
              if (sticker) {
                aiMessage = {
                  ...baseMessage,
                  type: 'sticker',
                  content: sticker.url,
                  meaning: sticker.name
                };
              } else {

                console.warn(`AI 尝试使用一个不存在的表情: "${msgData.meaning}"`);
                aiMessage = null;
              }
            } else {

              console.warn("AI 发送了一个没有 'meaning' 的 sticker 指令。", msgData);
              aiMessage = {
                ...baseMessage,
                type: 'sticker',
                content: msgData.url,
                meaning: '未知表情'
              };
            }
            break;
          case 'ai_image':
            aiMessage = {
              ...baseMessage,
              type: 'ai_image',
              content: msgData.description,
              image_prompt: msgData.image_prompt
            };
            break;
          case 'voice_message':
            aiMessage = {
              ...baseMessage,
              type: 'voice_message',
              content: msgData.content
            };
            break;
          case 'transfer':
            aiMessage = {
              ...baseMessage,
              type: 'transfer',
              amount: msgData.amount,
              currency: msgData.currency || 'CNY',
              note: msgData.note,
              receiverName: msgData.receiver || '我'
            };
            break;

          case 'waimai_request':
            aiMessage = {
              ...baseMessage,
              type: 'waimai_request',
              productInfo: msgData.productInfo,
              amount: msgData.amount,
              status: 'pending',
              countdownEndTime: Date.now() + 15 * 60 * 1000,
            };
            break;
          case 'waimai_order':
            aiMessage = {
              ...baseMessage,
              type: 'waimai_order',
              productInfo: msgData.productInfo,
              amount: msgData.amount,
              greeting: msgData.greeting,
              recipientName: msgData.recipientName || null
            };
            break;
          case 'offline_text':
            aiMessage = {
              ...baseMessage,
              ...msgData
            };
            // 线下正文的视角由预设决定，独立旁白和系统事件在各自的分支校验姓名。
            if (![aiMessage.description, aiMessage.dialogue, aiMessage.content].some(text => typeof text === 'string' && text.trim())) continue;
            break;

          case 'naiimag':

            if (typeof generateNaiImageFromPrompt === 'function') {
              try {
                const aiPrompt = msgData.prompt || 'a beautiful scene';
                const generatedData = await generateNaiImageFromPrompt(aiPrompt, chat.id, undefined, traceApi('按聊天内容生成图片'));
                aiMessage = {
                  ...baseMessage,
                  type: 'naiimag',
                  imageUrl: generatedData.imageUrl,
                  prompt: aiPrompt,
                  fullPrompt: generatedData.fullPrompt
                };
              } catch (error) {
                console.error('❌ NAI图片生成失败:', error);
                aiMessage = {
                  ...baseMessage,
                  content: `[图片生成失败: ${error.message}]`
                };
              }
              break;
            }

            try {
              console.log('📸 NovelAI图片生成开始，AI提供的prompt:', msgData.prompt);


              const naiPrompts = getCharacterNAIPrompts(chat.id);


              const aiPrompt = msgData.prompt || 'a beautiful scene';
              const finalPositivePrompt = aiPrompt + ', ' + naiPrompts.positive;
              const finalNegativePrompt = naiPrompts.negative;

              console.log(`📝 使用${naiPrompts.source === 'character' ? '角色专属' : '系统'}提示词配置`);
              console.log('最终正面提示词:', finalPositivePrompt);
              console.log('最终负面提示词:', finalNegativePrompt);


              const apiKey = localStorage.getItem('novelai-api-key');
              const model = localStorage.getItem('novelai-model') || 'nai-diffusion-4-5-full';
              const settings = getNovelAISettings();

              if (!apiKey) {
                throw new Error('NovelAI API Key未配置。请在NovelAI设置中填写API Key。');
              }

              const [width, height] = settings.resolution.split('x').map(Number);


              let requestBody;

              if (model.includes('nai-diffusion-4')) {

                requestBody = {
                  input: finalPositivePrompt,
                  model: model,
                  action: 'generate',
                  parameters: {
                    params_version: 3,
                    width: width,
                    height: height,
                    scale: settings.cfg_scale,
                    sampler: settings.sampler,
                    steps: settings.steps,
                    seed: settings.seed === -1 ? Math.floor(Math.random() * 9999999999) : settings.seed,
                    n_samples: 1,
                    ucPreset: settings.uc_preset,
                    qualityToggle: settings.quality_toggle,
                    autoSmea: false,
                    dynamic_thresholding: false,
                    controlnet_strength: 1,
                    legacy: false,
                    add_original_image: true,
                    cfg_rescale: 0,
                    noise_schedule: 'karras',
                    legacy_v3_extend: false,
                    skip_cfg_above_sigma: null,
                    use_coords: false,
                    legacy_uc: false,
                    normalize_reference_strength_multiple: true,
                    inpaintImg2ImgStrength: 1,
                    characterPrompts: [],

                    v4_prompt: {
                      caption: {
                        base_caption: finalPositivePrompt,
                        char_captions: []
                      },
                      use_coords: false,
                      use_order: true
                    },

                    v4_negative_prompt: {
                      caption: {
                        base_caption: finalNegativePrompt,
                        char_captions: []
                      },
                      legacy_uc: false
                    },
                    negative_prompt: finalNegativePrompt,
                    deliberate_euler_ancestral_bug: false,
                    prefer_brownian: true

                  }
                };
              } else {

                requestBody = {
                  input: finalPositivePrompt,
                  model: model,
                  action: 'generate',
                  parameters: {
                    width: width,
                    height: height,
                    scale: settings.cfg_scale,
                    sampler: settings.sampler,
                    steps: settings.steps,
                    seed: settings.seed === -1 ? Math.floor(Math.random() * 9999999999) : settings.seed,
                    n_samples: 1,
                    ucPreset: settings.uc_preset,
                    qualityToggle: settings.quality_toggle,
                    sm: settings.smea,
                    sm_dyn: settings.smea_dyn,
                    dynamic_thresholding: false,
                    controlnet_strength: 1,
                    legacy: false,
                    add_original_image: false,
                    cfg_rescale: 0,
                    noise_schedule: 'native',
                    negative_prompt: finalNegativePrompt
                  }
                };
              }

              console.log('🚀 发送NAI请求:', requestBody);


              let apiUrl;


              if (model.includes('nai-diffusion-4')) {

                apiUrl = 'https://image.novelai.net/ai/generate-image-stream';
              } else {

                apiUrl = 'https://image.novelai.net/ai/generate-image';
              }

              let corsProxy = settings.cors_proxy;


              if (corsProxy === 'custom') {
                corsProxy = settings.custom_proxy_url || '';
              }


              if (corsProxy && corsProxy !== '') {
                apiUrl = corsProxy + encodeURIComponent(apiUrl);
              }

              const response = await fetch(apiUrl, {
                apiTrace: traceApi('按角色回复中的指令生成图片'),
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': 'Bearer ' + apiKey
                },
                body: JSON.stringify(requestBody)
              });

              console.log('Response status:', response.status);
              console.log('Response headers:', [...response.headers.entries()]);

              if (!response.ok) {
                const errorText = await response.text();
                console.error('API错误响应:', errorText);
                throw new Error(`API请求失败 (${response.status}): ${errorText}`);
              }


              const contentType = response.headers.get('content-type');
              console.log('Content-Type:', contentType);


              let zipBlob;
              let imageDataUrl;
              if (contentType && contentType.includes('text/event-stream')) {
                console.log('检测到 SSE 流式响应，开始解析...');


                const text = await response.text();
                console.log('收到 SSE 数据，大小:', text.length);


                const lines = text.trim().split('\n');
                let base64Data = null;

                for (let i = lines.length - 1; i >= 0; i--) {
                  const line = lines[i].trim();
                  if (line.startsWith('data: ') && line !== 'data: [DONE]') {
                    const dataContent = line.substring(6);


                    try {
                      const jsonData = JSON.parse(dataContent);


                      if (jsonData.event_type === 'final' && jsonData.image) {
                        base64Data = jsonData.image;
                        console.log('✅ 找到 final 事件的图片数据');
                        break;
                      }


                      if (jsonData.data) {
                        base64Data = jsonData.data;
                        console.log('从 JSON.data 中提取图片数据');
                        break;
                      }
                      if (jsonData.image) {
                        base64Data = jsonData.image;
                        console.log('从 JSON.image 中提取图片数据');
                        break;
                      }
                    } catch (e) {

                      base64Data = dataContent;
                      console.log('直接使用 base64 数据');
                      break;
                    }
                  }
                }

                if (!base64Data) {
                  throw new Error('无法从 SSE 响应中提取图片数据');
                }


                const isPNG = base64Data.startsWith('iVBORw0KGgo');
                const isJPEG = base64Data.startsWith('/9j/');

                if (isPNG || isJPEG) {
                  console.log('✅ 检测到直接的图片 base64 数据 (PNG/JPEG)');

                  const binaryString = atob(base64Data);
                  const bytes = new Uint8Array(binaryString.length);
                  for (let i = 0; i < binaryString.length; i++) {
                    bytes[i] = binaryString.charCodeAt(i);
                  }
                  const imageBlob = new Blob([bytes], {
                    type: isPNG ? 'image/png' : 'image/jpeg'
                  });
                  console.log('图片 Blob 创建成功，大小:', imageBlob.size);


                  const reader = new FileReader();
                  imageDataUrl = await new Promise((resolve, reject) => {
                    reader.onloadend = () => resolve(reader.result);
                    reader.onerror = reject;
                    reader.readAsDataURL(imageBlob);
                  });
                  console.log('✅ 图片转换成功！🎨');
                } else {

                  console.log('当作 ZIP 文件处理...');
                  const binaryString = atob(base64Data);
                  const bytes = new Uint8Array(binaryString.length);
                  for (let i = 0; i < binaryString.length; i++) {
                    bytes[i] = binaryString.charCodeAt(i);
                  }
                  zipBlob = new Blob([bytes]);
                  console.log('ZIP Blob 大小:', zipBlob.size);
                }
              } else {

                zipBlob = await response.blob();
                console.log('收到数据，类型:', zipBlob.type, '大小:', zipBlob.size);
              }


              if (!imageDataUrl && zipBlob) {

                try {

                  if (typeof JSZip === 'undefined') {
                    throw new Error('JSZip库未加载，请刷新页面重试');
                  }


                  const zip = await JSZip.loadAsync(zipBlob);
                  console.log('ZIP文件内容:', Object.keys(zip.files));


                  let imageFile = null;
                  for (let filename in zip.files) {
                    if (filename.match(/\.(png|jpg|jpeg|webp)$/i)) {
                      imageFile = zip.files[filename];
                      console.log('找到图片文件:', filename);
                      break;
                    }
                  }

                  if (!imageFile) {
                    throw new Error('ZIP文件中未找到图片');
                  }


                  const imageBlob = await imageFile.async('blob');
                  console.log('提取的图片大小:', imageBlob.size);


                  const reader = new FileReader();
                  imageDataUrl = await new Promise((resolve, reject) => {
                    reader.onloadend = () => resolve(reader.result);
                    reader.onerror = reject;
                    reader.readAsDataURL(imageBlob);
                  });
                  console.log('✅ 图片解压成功！');
                } catch (zipError) {
                  console.error('ZIP解压失败:', zipError);
                  throw new Error('图片解压失败: ' + zipError.message);
                }
              }

              console.log('✅ NAI图片生成成功！');


              aiMessage = {
                ...baseMessage,
                type: 'naiimag',
                imageUrl: imageDataUrl,
                prompt: aiPrompt,
                fullPrompt: finalPositivePrompt // 保存完整提示词供查看
              };
            } catch (error) {
              console.error('❌ NAI图片生成失败:', error);

              aiMessage = {
                ...baseMessage,
                content: `[图片生成失败: ${error.message}]`
              };
            }
            break;

          case 'googleimag':
            try {
              console.log('📸 Google Imagen图片生成开始，AI提供的prompt:', msgData.prompt);
              const googlePrompt = msgData.prompt || 'a beautiful scene';

              const googleResult = await generateGoogleImagenFromPrompt(googlePrompt, traceApi('按角色回复生成图片'));

              aiMessage = {
                ...baseMessage,
                type: 'googleimag',
                imageUrl: googleResult.imageUrl,
                prompt: googlePrompt,
                fullPrompt: googleResult.fullPrompt
              };
            } catch (error) {
              console.error('❌ Google Imagen图片生成失败:', error);
              aiMessage = {
                ...baseMessage,
                content: `[Google Imagen图片生成失败: ${error.message}]`
              };
            }
            break;

          case 'openaiimag':
            try {
              const openAIPrompt = msgData.prompt || msgData.image_prompt || msgData.description || 'A beautiful scene';
              const openAIResult = await generateOpenAIImageFromPrompt(openAIPrompt, [], traceApi('按角色回复生成图片'));
              aiMessage = {
                ...baseMessage,
                type: 'openaiimag',
                imageUrl: openAIResult.imageUrl,
                prompt: openAIPrompt,
                fullPrompt: openAIResult.fullPrompt,
                model: openAIResult.model,
                mimeType: openAIResult.mimeType,
                requestId: openAIResult.requestId
              };
            } catch (error) {
              console.error('❌ GPT 图片生成失败:', error);
              aiMessage = {
                ...baseMessage,
                content: `[GPT 图片生成失败: ${error.message}]`
              };
            }
            break;

          default:
            console.warn("收到了未知的AI指令类型:", msgData.type);
            break;
        }

        if (assistantPhoto && aiMessage) {
          if (assistantPhoto.failure) {
            aiMessage.imageReferenceFailure = assistantPhoto.failure;
            hasAssistantPhotoNotice = true;
          }
          isViewingThisChat = state.activeChatId === chatId &&
            document.getElementById('chat-interface-screen').classList.contains('active');
        }
        if (groupReply && aiMessage && !aiMessage.isHidden && aiMessage.type !== 'thought_chain_block' && aiMessage.type !== 'mcp_activity') {
          committedMessageCount++;
        }
        if (aiMessage) {
          if (chat.settings.enableBilingualMode && window.languagePolicy && (aiMessage.type === 'text' || aiMessage.type === 'voice_message' || !aiMessage.type)) {
            const languageParts = window.languagePolicy.splitContent(aiMessage.content);
            const languageSettings = window.languagePolicy.resolvePolicyForSender(chat, aiMessage.senderName || msgData.name);
            aiMessage.languageData = {
              sourceText: languageParts.sourceText,
              translationText: languageParts.translationText,
              outputLanguage: languageSettings.outputLanguage || '',
              translationLanguage: languageSettings.translationLanguage || '',
              policySnapshot: {
                outputMode: languageSettings.outputMode,
                translationMode: languageSettings.translationMode,
                ttsReadMode: languageSettings.ttsReadMode
              }
            };
          }
          if (readingRequest && !isPreview) window.ReadingMemory?.tagMessage(chat, aiMessage, readingRequest);
          if (aiMessage.type !== 'file_message') chat.history.push(aiMessage);
          if (window.CharacterBond) window.CharacterBond.onMessageSaved(chat, aiMessage);
          if (!isViewingThisChat) {
            chat.unreadCount = (chat.unreadCount || 0) + 1;
          }
          if (!isViewingThisChat && !notificationShown) {
            let notificationText;
            switch (aiMessage.type) {
              case 'transfer':
                notificationText = `[收到一笔转账]`;
                break;
              case 'waimai_request':
                notificationText = `[收到一个外卖代付请求]`;
                break;
              case 'ai_video':
                notificationText = '[视频]';
                break;
              case 'ai_image':
              case 'naiimag':
              case 'googleimag':
              case 'openaiimag':
                notificationText = `[图片]`;
                break;
              case 'voice_message':
                notificationText = `[语音]`;
                break;
              case 'sticker':
                notificationText = aiMessage.meaning ? `[表情: ${aiMessage.meaning}]` : '[表情]';
                break;
              case 'offline_text':
                notificationText = aiMessage.dialogue ? `「${aiMessage.dialogue}」` : `[${(aiMessage.description || aiMessage.content || '线下消息').substring(0, 20)}...]`;
                break;
              case 'thought_chain_block':
                notificationText = `[思考过程]`;
                break;
              default:
                notificationText = String(aiMessage.content || '');
            }
            const finalNotifText = (chat.isGroup || aiMessage.actorType === 'pet') ? `${aiMessage.senderName}: ${notificationText}` : notificationText;
            showNotification(chatId, finalNotifText.substring(0, 40) + (finalNotifText.length > 40 ? '...' : ''));
            notificationShown = true;
          } else if (isViewingThisChat && !notificationShown) {
            // 新增：如果在聊天页面且启用了"在聊天页面也发送通知"，则发送系统级通知
            let notificationText;
            switch (aiMessage.type) {
              case 'transfer':
                notificationText = `[收到一笔转账]`;
                break;
              case 'waimai_request':
                notificationText = `[收到一个外卖代付请求]`;
                break;
              case 'ai_video':
                notificationText = '[视频]';
                break;
              case 'ai_image':
              case 'naiimag':
              case 'googleimag':
              case 'openaiimag':
                notificationText = `[图片]`;
                break;
              case 'voice_message':
                notificationText = `[语音]`;
                break;
              case 'sticker':
                notificationText = aiMessage.meaning ? `[表情: ${aiMessage.meaning}]` : '[表情]';
                break;
              case 'offline_text':
                notificationText = aiMessage.dialogue ? `「${aiMessage.dialogue}」` : `[${(aiMessage.description || aiMessage.content || '线下消息').substring(0, 20)}...]`;
                break;
              case 'thought_chain_block':
                notificationText = `[思考过程]`;
                break;
              default:
                notificationText = String(aiMessage.content || '');
            }
            const finalNotifText = (chat.isGroup || aiMessage.actorType === 'pet') ? `${aiMessage.senderName}: ${notificationText}` : notificationText;
            triggerSystemNotificationInChatPage(chatId, finalNotifText.substring(0, 40) + (finalNotifText.length > 40 ? '...' : ''));
            notificationShown = true;
          }



          if (isViewingThisChat) {
            appendMessage(aiMessage, chat);
            await new Promise(resolve => setTimeout(resolve, Math.random() * 1800 + 1000));
          }
        }
      }

      if (callHasBeenHandled && videoCallState.isGroupCall) {
        videoCallState.isAwaitingResponse = false;
        if (videoCallState.participants.length > 0) {
          startVideoCall();
        } else {
          videoCallState = {
            ...videoCallState,
            isAwaitingResponse: false,
            participants: []
          };
          showScreen('chat-interface-screen');
          alert('无人接听群聊邀请。');
        }
      }
      if (needsImmediateReaction) {
        if (replyGuardianTaskId && window.ReplyTaskStore) {
          const completedTask = await safelyUpdateReplyGuardian(() =>
            window.ReplyTaskStore.complete(replyGuardianTaskId, { messageCount: groupReply ? committedMessageCount : messagesArray.length })
          );
          replyGuardianTaskSettled = !!completedTask;
        }
        if (window.GenerationAdjustments) window.GenerationAdjustments.end(chatId);
        await triggerAiResponse({ chatId, apiOperation, apiAction: '生成即时后续反应', apiTrigger: '上一轮回复要求立即反应' });
        return;
      }
      const previousTodos = chat.todoList;
      const previousAutoDate = chat.characterTodoAutoDate;
      const generatedTodoCount = window.CharacterTodos.add(chat, characterTodoContext.date, parsedMessages, 'auto');
      const savedTodos = chat.todoList;
      try {
        await db.chats.put(chat);
      } catch (error) {
        if (generatedTodoCount && chat.todoList === savedTodos) {
          chat.todoList = previousTodos;
          chat.characterTodoAutoDate = previousAutoDate;
        }
        throw error;
      }
      if (hasAssistantPhotoNotice) window.CharacterImageReferences?.showAssistantPhotoNotice(chatId);
      if (generatedTodoCount && state.activeChatId === chatId && document.getElementById('todo-list-screen')?.classList.contains('active')) {
        await window.renderTodoList();
      }
      if (window.GenerationAdjustments) await window.GenerationAdjustments.consume(generationGuidance);
      if (options.onCommitted) options.onCommitted();
      if (replyGuardianTaskId && window.ReplyTaskStore) {
        if (groupReply?.pending.size && !committedMessageCount && !callHasBeenHandled) {
          replyGuardianTaskSettled = true;
          await safelyUpdateReplyGuardian(() =>
            window.ReplyTaskStore.fail(replyGuardianTaskId, new Error('群聊回复有待确认的发言。'))
          );
        } else {
          const completedTask = await safelyUpdateReplyGuardian(() =>
            window.ReplyTaskStore.complete(replyGuardianTaskId, { messageCount: groupReply ? committedMessageCount : messagesArray.length })
          );
          replyGuardianTaskSettled = !!completedTask;
        }
      }

      const qzoneActionTaken = messagesArray.some(action => action && (
        action.type === 'qzone_post' ||
        action.type === 'qzone_like' ||
        action.type === 'qzone_comment' ||
        action.type === 'repost'
      ));


      if (qzoneActionTaken) {
        console.log("检测到AI执行了动态操作，立即刷新好友动态页面。");

        await renderQzonePosts();
      }


    } catch (error) {
      if (isPreview || options.candidateContent) throw error;

      if (replyGuardianTaskId && window.ReplyTaskStore) {
        // 即使持久化失败状态本身失败，也不能在 finally 中把真实失败误记为完成。
        replyGuardianTaskSettled = true;
        try {
          await window.ReplyTaskStore.fail(replyGuardianTaskId, error, error.name === 'AbortError');
        } catch (guardianError) {
          console.warn('[回复守护] 保存失败状态时出错:', guardianError);
        }
      }

      chat.history = chat.history.filter(msg => !msg.isTemporary);

      if (error.name === 'AbortError') {
        console.log('API调用已被用户取消');
        videoCallState.isAwaitingResponse = false;
        return;
      }

      const errorMessage = String(error.message).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      if (!chat.isGroup && chat.relationship?.status === 'pending_ai_approval') {
        chat.relationship.status = 'blocked_by_ai';
        await showCustomAlert('申请失败', `AI在处理你的好友申请时出错了，请稍后重试。\n错误信息: ${errorMessage}`);
      } else {
        await showCustomAlert(
          'API 调用失败',
          `发生了一个错误，AI未能成功响应。\n\n错误详情:\n${errorMessage}`
        );
      }

      if (!chat.isGroup && chat.relationship?.status === 'blocked_by_ai') {
        await db.chats.put(chat);
      }

      videoCallState.isAwaitingResponse = false;
    } finally {
      if (!isPreview) {
      if (window.GenerationAdjustments) window.GenerationAdjustments.end(chatId);
      // 某些合法的指令处理分支会提前 return；只要未进入错误分支，就将已有响应记为完成。
      if (replyGuardianTaskId && !replyGuardianTaskSettled && window.ReplyTaskStore) {
        try {
          await window.ReplyTaskStore.complete(replyGuardianTaskId, {});
          replyGuardianTaskSettled = true;
        } catch (guardianError) {
          console.warn('[回复守护] 完成任务记录失败:', guardianError);
        }
      }
      currentApiController = null;
      if (stopBtn) {
        stopBtn.style.display = 'none';
        stopBtn.classList.remove('active');
      }
      setAvatarActingState(chatId, false);


      if (chat.isGroup) {
        if (typingIndicator) {
          typingIndicator.style.display = 'none';
        }
      } else {
        if (chatHeaderTitle && state.chats[chatId]) {
          chatHeaderTitle.style.opacity = 0;
          setTimeout(() => {
            chatHeaderTitle.textContent = state.chats[chatId].name;
            chatHeaderTitle.classList.remove('typing-status');
            chatHeaderTitle.style.opacity = 1;
          }, 200);
        }
      }
      renderChatList();
      if (isViewingThisChat) {
        checkAndTriggerAutoSummary(chatId);

      }
      // 情侣空间 AI 自主决定模式 - 聊天触发
      if (!chat.isGroup && typeof triggerCoupleSpaceAiDecide === 'function') {
        try { triggerCoupleSpaceAiDecide(chatId, 'chat'); } catch(e) {}
      }
      stopSilentAudio();
      }
    }
  }


  // ========== 重新生成与推进功能 ==========
  // 从 script.js 迁移：handleRegenerateResponse, handleRegenerateCallResponse, handlePropelAction

