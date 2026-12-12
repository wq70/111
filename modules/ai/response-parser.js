  const aiResponseJsonFence = /```json\s*([\s\S]*?)\s*```/;

  function findEmbeddedAiResponseArray(text) {
    const start = text.indexOf('[');
    const lastObjectEnd = text.lastIndexOf('}');
    if (start === -1 || lastObjectEnd <= start) return null;
    const end = text.indexOf(']', lastObjectEnd);
    return end === -1 ? null : { start, text: text.slice(start, end + 1) };
  }

  function decodeThoughtChainInJson(raw, { reasoning, matches = [] }) {
    if (!matches.some(match => match.content.includes('\\'))) return reasoning;

    const fence = raw.match(aiResponseJsonFence);
    const candidates = [{ start: 0, text: raw }];
    if (fence?.[1]) candidates.push({ start: fence.index + fence[0].indexOf(fence[1]), text: fence[1] });
    const embedded = findEmbeddedAiResponseArray(raw);
    if (embedded) candidates.push(embedded);
    const array = candidates.find(({ text }) => {
      if (!text.startsWith('[') || !text.endsWith(']')) return false;
      try {
        return Array.isArray(JSON.parse(text));
      } catch (_) {
        return false;
      }
    });
    if (!array) return reasoning;

    const strings = Array.from(array.text.matchAll(/"(?:[^"\\]|\\.)*"/g), match => {
      const start = array.start + match.index;
      return { start, end: start + match[0].length };
    });
    return matches.map(({ full, content, index }) => {
      // 只解码原本位于 JSON 字符串内的标签内容，保留数组外的反斜杠。
      if (!content.includes('\\') || !strings.some(({ start, end }) => index > start && index + full.length < end)) {
        return content;
      }
      try {
        return JSON.parse(`"${content}"`).trim();
      } catch (_) {
        return content;
      }
    }).filter(Boolean).join('\n\n');
  }

  function parseAiResponse(content, { cleanTextFallback = false, cleanFallbackAfterParsing = false } = {}) {
    if (!content) return [{
      type: 'text',
      content: '(AI返回了空内容)'
    }];

    let trimmedContent = content.trim();
    let prefixResults = [];
    let reasoningMatches = [];
    const stripThoughtTags = text => text.replace(/<(thinking|think)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').trim();

    if (typeof ThoughtChainManager !== 'undefined' && typeof ThoughtChainManager.extractReasoning === 'function') {
      const extraction = ThoughtChainManager.extractReasoning(trimmedContent);
      if (extraction.error) console.warn('思考内容提取配置无效，已保留原始回复:', extraction.error);
      const reasoning = decodeThoughtChainInJson(trimmedContent, extraction);
      if (reasoning) prefixResults.push({ type: 'thought_chain_block', content: reasoning });
      trimmedContent = extraction.body;
      reasoningMatches = extraction.matches || [];
      if (cleanTextFallback) {
        for (const match of reasoningMatches) {
          if (match.full) trimmedContent = trimmedContent.replace(match.full, '');
        }
      }
      if (!trimmedContent && prefixResults.length) return prefixResults;
    } else {
      // 旧环境兼容：保持历史 <thinking> 提取能力。
      const thinkingMatch = trimmedContent.match(/^(?:<thinking>)?([\s\S]*?)<\/thinking>/i);
      if (thinkingMatch && thinkingMatch[1]) {
        prefixResults.push({
          type: 'thought_chain_block',
          content: thinkingMatch[1].trim()
        });
        if (cleanTextFallback) trimmedContent = trimmedContent.slice(thinkingMatch[0].length);
        reasoningMatches = [{ full: thinkingMatch[0] }];
      }
    }

    if (cleanTextFallback) {
      trimmedContent = stripThoughtTags(trimmedContent);
    } else if (cleanFallbackAfterParsing) {
      trimmedContent = trimmedContent.replace(/^\s*<(thinking|think)\b[^>]*>[\s\S]*?<\/\1\s*>\s*/i, '');
    }

    const markdownMatch = trimmedContent.match(aiResponseJsonFence);

    if (markdownMatch && markdownMatch[1]) {

      trimmedContent = markdownMatch[1].trim();
      console.log("解析器：已启用 Markdown 提取模式。");
    }


    if (trimmedContent.startsWith('[') && trimmedContent.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmedContent);
        if (Array.isArray(parsed)) {
          console.log("解析成功：标准JSON数组格式。");
          return prefixResults.concat(parsed);
        }
      } catch (e) {
        console.warn("标准JSON数组解析失败，将尝试强力提取...");
      }
    }


    const embeddedArray = findEmbeddedAiResponseArray(trimmedContent);
    if (embeddedArray) {
      try {
        const parsed = JSON.parse(embeddedArray.text);
        if (Array.isArray(parsed)) {
          console.log("解析成功：通过强力提取 [ ... } ... ] 模式。");
          return prefixResults.concat(parsed);
        }
      } catch (e) {
        console.warn("强力提取 [ ... } ... ] 失败，将尝试提取单个对象...");
      }
    }


    const jsonMatches = trimmedContent.match(/{[^{}]*}/g);
    if (jsonMatches) {
      const results = [];
      for (const match of jsonMatches) {
        try {
          const parsedObject = JSON.parse(match);
          results.push(parsedObject);
        } catch (e) {
          if (!cleanTextFallback && !cleanFallbackAfterParsing) console.warn("跳过一个无效的JSON片段:", match);
        }
      }

      if (results.length > 0) {
        console.log("解析成功：通过强力提取 {...} 模式。");
        return prefixResults.concat(results);
      }
    }


    if (cleanFallbackAfterParsing) {
      for (const match of reasoningMatches) {
        if (match.full) trimmedContent = trimmedContent.replace(match.full, '');
      }
      trimmedContent = stripThoughtTags(trimmedContent);
    }
    if (cleanTextFallback || cleanFallbackAfterParsing) {
      return prefixResults.concat({ type: 'text', content: trimmedContent, textFallback: true });
    }
    console.error("所有解析方案均失败！将返回原始文本。原始回复:", content);
    return prefixResults.concat([{
      type: 'text',
      content: content
    }]);
  }

  function splitUnstructuredGroupDialogue(content, chat) {
    const text = content.trim();
    if (!text) return [];
    const asText = (content, name) => ({ type: 'text', content, name, recoveredGroupText: true });
    if (/^[\[{]/.test(text) || /^\s*```/m.test(text)) return [asText(text)];

    const dialogue = [];
    let unattributed = [];
    for (const line of text.split(/\r?\n/)) {
      const match = line.trim().match(/^(?:\*\*)?([^:：]{1,80}?)[：:](?:\*\*)?\s*(\S.*)$/);
      const name = match?.[1].replace(/\*\*$/, '').trim();
      if (!name || name === chat.name || !window.CharacterIdentity.candidates(name, chat.members || []).length) {
        unattributed.push(line);
        continue;
      }
      const preceding = unattributed.join('\n').trim();
      if (preceding) dialogue.push(asText(preceding));
      unattributed = [];
      dialogue.push(asText(match[2], name));
    }
    const remaining = unattributed.join('\n').trim();
    if (remaining) dialogue.push(asText(remaining));
    return dialogue;
  }

  function parseGroupChatReply(content, chat) {
    const messages = [];
    const pending = new Set();
    if (typeof content !== 'string' || !content.trim()) return { messages, pending };

    const getText = action => [action.content, action.message].find(value => typeof value === 'string' && value.trim());
    const actions = parseAiResponse(content, { cleanFallbackAfterParsing: true }).flatMap(action => {
      if (typeof action === 'string') return splitUnstructuredGroupDialogue(action, chat);
      if (!action || (action.type && action.type !== 'text')) return [action];
      const text = getText(action);
      if (!text) return [action];
      if (action.textFallback === true) return splitUnstructuredGroupDialogue(text, chat);
      if ((typeof action.name === 'string' && action.name.trim()) || String(action.actorId ?? action.senderId ?? '')) return [action];
      const dialogue = splitUnstructuredGroupDialogue(text, chat);
      return dialogue.some(part => part.name) ? dialogue : [action];
    });
    for (const action of actions) {
      if (!action || typeof action !== 'object' || Array.isArray(action)) continue;
      const text = getText(action);
      if (action.type === 'text' || (!action.type && text)) {
        if (!text) continue;
        action.type = 'text';
        action.content = text;
        const id = action.actorId ?? action.senderId;
        const hasId = id != null && String(id) !== '';
        const members = chat.members || [];
        const name = typeof action.name === 'string' ? action.name.trim() : '';
        const speaker = hasId || (name && name !== chat.name)
          ? window.CharacterIdentity.resolve(id, name, members)
          : (!name && !action.recoveredGroupText && members.length === 1 ? members[0] : null);
        if (speaker) {
          action.actorId = speaker.id;
          action.name = speaker.originalName || speaker.name;
        } else {
          action.name = name;
          pending.add(action);
        }
      }
      messages.push(action);
    }

    const visibleActions = messages.filter(action => !['thought_chain', 'thought_chain_block', 'character_todo'].includes(action.type));
    const retryAction = visibleActions.every(action => pending.has(action)) ? visibleActions.at(-1) : null;
    return { messages, pending, retryAction };
  }

  function getModelApiErrorDetail(payload) {
    const error = payload?.error ?? payload;
    const message = typeof error === 'string' ? error : error?.message || payload?.message || payload?.detail;
    const code = error?.code ?? error?.type ?? payload?.code;
    return {
      message: typeof message === 'string' ? message.trim().slice(0, 500) : '',
      code: typeof code === 'string' || typeof code === 'number' ? code : undefined
    };
  }

  async function getChatApiHttpError(response) {
    const status = `API 返回错误: ${response.status} ${response.statusText || ''}`.trim();
    let body;
    try {
      body = (await response.text()).trim();
    } catch (_) {
      return new Error(status);
    }
    if (!body) return new Error(status);
    if (/text\/html/i.test(response.headers?.get?.('content-type') || '') || /^<(?:[!?/]|[a-z])/i.test(body)) {
      return new Error(`${status} - 服务器返回了 HTML 错误页面。`);
    }
    let detail;
    try {
      detail = getModelApiErrorDetail(JSON.parse(body));
    } catch (_) {
      detail = { message: body.slice(0, 500) };
    }
    const error = new Error(detail.message ? `${status} - ${detail.message}` : status);
    if (detail.code != null) error.code = detail.code;
    return error;
  }

  function getStreamDeltaText(delta) {
    if (!delta) return '';

    if (typeof delta.content === 'string') {
      return delta.content;
    }

    if (Array.isArray(delta.content)) {
      return delta.content.map(part => {
        if (typeof part === 'string') return part;
        if (typeof part?.text === 'string') return part.text;
        return '';
      }).join('');
    }

    return '';
  }

  async function readOpenAiStreamResponse(response, onChunk, onMetadata) {
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('当前响应不支持流式读取。');
    }

    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';

    function throwStreamError(payload) {
      const { message, code } = getModelApiErrorDetail(payload);
      const error = new Error(message ? `API 流式回复失败: ${message}` : 'API 流式回复返回了错误。');
      if (code != null) error.code = code;
      throw error;
    }

    function processEventBlock(block) {
      const lines = block.split(/\r?\n/);
      const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trim());
      if (lines.some(line => /^event:\s*error\s*$/.test(line))) {
        const payload = data.join('\n');
        let error = payload;
        try { error = JSON.parse(payload); } catch (_) { /* 错误事件也可能是纯文本 */ }
        throwStreamError(error);
      }

      for (const payload of data) {
        if (!payload) continue;
        if (payload === '[DONE]') return true;

        let json;
        try {
          json = JSON.parse(payload);
        } catch (_) {
          console.warn('流式分片解析失败，已跳过。');
          continue;
        }
        if (json?.error || json?.type === 'error') throwStreamError(json);
        if (typeof onMetadata === 'function') onMetadata(json.type === 'message_start' ? json.message : json);
        const deltaText = json.type === 'content_block_delta' && json.delta?.type === 'text_delta'
          ? json.delta.text
          : getStreamDeltaText(json?.choices?.[0]?.delta);
        if (!deltaText) continue;

        fullText += deltaText;
        if (typeof onChunk === 'function') onChunk(fullText, json);
      }

      return false;
    }

    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        const eventBlocks = buffer.split(/\r?\n\r?\n/);
        buffer = eventBlocks.pop() || '';
        if (eventBlocks.some(processEventBlock)) break;

        if (done) {
          if (buffer.trim()) processEventBlock(buffer);
          break;
        }
      }
      if (!fullText.trim()) throw new Error('流式响应没有返回可用文本。');
      return fullText;
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }


