(function () {
  const SAVING = 'cphoneQQSaveAndRemember';
  const HISTORY = 'simulatedConversations';
  const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const nameKey = value => text(value, 160).normalize('NFKC').toLowerCase();
  const enabled = chat => chat?.[SAVING] === true;
  const hasHistory = chat => Array.isArray(chat?.[HISTORY]) && chat[HISTORY].length > 0;
  const people = thread => thread.type === 'group' ? thread.participants : [thread.participant];
  const title = thread => thread.type === 'group' ? thread.groupName : thread.participant.name;
  const preview = message => message?.type === 'sticker' ? '[表情：' + (message.meaning || '表情') + ']' : text(message?.content, 1000);
  const latest = thread => thread.messages.at(-1)?.timestamp || 0;

  function read(chat) {
    return (hasHistory(chat) ? chat[HISTORY] : []).flatMap((thread, index) => {
      if (!thread || !['private_npc', 'group'].includes(thread.type) || !Array.isArray(thread.messages)) return [];
      if (thread.type === 'group' && (!thread.groupName || !Array.isArray(thread.participants))) return [];
      if (thread.type === 'private_npc' && !thread.participant?.name) return [];
      const messages = thread.messages.filter(message => message && typeof message === 'object');
      const contacts = people(thread).filter(person => typeof person?.name === 'string');
      if (!contacts.length) return [];
      const identity = { id: thread.id || 'legacy-' + index, messages };
      return [{ ...thread, ...identity, ...(thread.type === 'group' ? { participants: contacts } : { participant: contacts[0] }) }];
    });
  }

  function currentNpcs(chat, npcs) {
    return npcs.filter(npc => npc.associatedWith?.includes(chat.id));
  }

  function resolvePerson(person, npcs) {
    if (person.npcId != null) return npcs.find(npc => String(npc.id) === String(person.npcId));
    const matches = npcs.filter(npc => nameKey(npc.name) === nameKey(person.name));
    return matches.length === 1 ? matches[0] : undefined;
  }

  function withCurrentPeople(thread, npcs) {
    const contacts = people(thread).map(person => {
      const npc = resolvePerson(person, npcs);
      return npc ? { ...person, npcId: npc.id, name: npc.name, persona: npc.persona } : person;
    });
    return thread.type === 'group' ? { ...thread, participants: contacts } : { ...thread, participant: contacts[0] };
  }

  function clock(chat) {
    const info = window.TimeAwareness?.getClockInfo(chat);
    const timeZone = info?.characters[0]?.timeZone ?? info?.user.timeZone;
    const timestamp = info?.timestamp ?? Date.now();
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    function parts(time) {
      const fields = Object.fromEntries(formatter.formatToParts(time).map(part => [part.type, part.value]));
      return { timestamp: time, dateKey: fields.year + '-' + fields.month + '-' + fields.day, timeText: fields.hour + ':' + fields.minute };
    }
    return { ...parts(timestamp), parts };
  }

  function memoryContext(chat) {
    if (!enabled(chat)) return '';
    const now = clock(chat);
    const threads = read(chat).filter(thread => latest(thread) && latest(thread) <= now.timestamp)
      .sort((a, b) => latest(b) - latest(a)).slice(0, 4);
    if (!threads.length) return '';
    const notes = threads.map(thread => {
      const messages = thread.messages.slice(-4).map(message =>
        [message.dateKey, message.timeText, (message.sender || '') + '：' + preview(message).slice(0, 120)].filter(Boolean).join(' ')
      );
      return { 对话: title(thread), 要点: text(thread.memory, 240), 最近消息: messages };
    });
    return '# 你在自己手机 QQ 上经历过的事\n' +
      '以下是你的聊天记录与约定。把它们当作角色经历；提到时间时按记录的日期理解。结合当前话题自然地使用，只将已确认的约定当作事实。\n' +
      JSON.stringify(notes);
  }

  function describeThread(thread) {
    return {
      id: thread.id,
      name: title(thread),
      contacts: people(thread).map((person, index) => ({
        speaker: 'p' + (index + 1), name: person.name, persona: text(person.persona, 400)
      })),
      memory: text(thread.memory, 240),
      messages: thread.messages.slice(-12).map(message => ({
        when: [message.dateKey, message.timeText].filter(Boolean).join(' '),
        sender: message.sender,
        content: preview(message).slice(0, 350)
      }))
    };
  }

  function newThread(entry, npcs) {
    const group = entry.type === 'group';
    if (!group && entry.type !== 'private_npc') return null;
    const groupName = text(entry.groupName, 80);
    if (group && (!groupName || !Array.isArray(entry.participants))) return null;
    const contacts = (group ? entry.participants.slice(0, 6) : [entry.participant]).map(person => {
      const name = text(person?.name, 80);
      const npc = npcs.find(item => String(item.id) === String(person?.npcId)) || (name && resolvePerson({ name }, npcs));
      return { name: npc?.name || name, npcId: npc?.id, persona: text(npc?.persona || person?.persona, 500),
        avatar_prompt: text(person?.avatar_prompt, 240) };
    });
    if (contacts.some(person => !person.name) || contacts.length < (group ? 2 : 1) ||
        new Set(contacts.map(person => nameKey(person.name))).size !== contacts.length) return null;
    const id = globalThis.crypto?.randomUUID?.() || 'qq-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    const identity = { id, type: entry.type, messages: [] };
    return group ? { ...identity, groupName, participants: contacts } : { ...identity, participant: contacts[0] };
  }

  function sameThread(a, b) {
    if (a.type !== b.type) return false;
    if (a.type === 'private_npc') return samePerson(a.participant, b.participant);
    return nameKey(a.groupName) === nameKey(b.groupName) && a.participants.length === b.participants.length &&
      a.participants.every(person => b.participants.some(other => samePerson(person, other)));
  }

  function samePerson(a, b) {
    if (a.npcId != null && b.npcId != null) return String(a.npcId) === String(b.npcId);
    return nameKey(a.name) === nameKey(b.name);
  }

  function merge(threads, entries, { chat, npcs, targetId, now }) {
    const result = threads.map(thread => withCurrentPeople(thread, npcs));
    const updated = new Set();
    const myName = chat.originalName || chat.name;
    for (const entry of entries) {
      if (updated.size >= (targetId ? 1 : 2)) break;
      if (!Array.isArray(entry?.messages) || (targetId && entry.threadId !== targetId)) continue;
      const candidate = entry.threadId ? result.find(thread => thread.id === entry.threadId) : newThread(entry, npcs);
      if (!candidate) continue;
      const thread = result.find(item => item.id === candidate.id) || result.find(item => sameThread(item, candidate)) || candidate;
      if (updated.has(thread.id)) continue;
      const contacts = people(candidate);
      const earlier = now.parts(now.timestamp - 15 * 60000);
      const when = !targetId && !thread.messages.length && earlier.dateKey === now.dateKey ? earlier : now;
      const messages = entry.messages.slice(0, 12).flatMap(message => {
        const senderId = text(message?.sender, 32);
        const sender = senderId === 'char' ? myName : contacts.find((_, index) => senderId === 'p' + (index + 1))?.name;
        if (!sender) return [];
        const timing = { sender, fromChar: senderId === 'char', rrOrigin: 'ai', timestamp: when.timestamp, dateKey: when.dateKey, timeText: when.timeText };
        const meaning = text(message.meaning, 160);
        if (message.type === 'sticker' && meaning && state.userStickers.some(sticker => sticker.name === meaning)) {
          return [{ ...timing, type: 'sticker', meaning }];
        }
        const content = text(message.content, 1000);
        return content ? [{ ...timing, type: 'text', content }] : [];
      });
      if (!messages.length) continue;
      const appended = { ...thread, messages: [...thread.messages, ...messages] };
      if (typeof entry.memory === 'string') appended.memory = text(entry.memory, 240);
      const index = result.indexOf(thread);
      if (index < 0) result.push(appended);
      else result[index] = appended;
      updated.add(thread.id);
    }
    if (!updated.size) throw new Error('没有收到可用的聊天消息，请重试。');
    return result;
  }

  async function request(chat, threads, targetId, signal) {
    const { proxyUrl, apiKey, model } = state.apiConfig;
    if (!proxyUrl || !apiKey || !model) throw new Error('请先在 API 设置中配置模型。');
    const allNpcs = await db.npcs.toArray();
    const npcs = currentNpcs(chat, allNpcs);
    const now = clock(chat);
    const known = threads.map(thread => withCurrentPeople(thread, npcs));
    const relevant = targetId ? known.filter(thread => thread.id === targetId) :
      [...known].sort((a, b) => latest(b) - latest(a)).slice(0, 8);
    if (targetId && !relevant.length) throw new Error('这段对话已不存在。');
    const limit = window.ShortTermMemory?.effectiveLimit(chat) ?? (parseInt(chat.settings.maxMemory) || 10);
    const history = await filterHistoryWithDoNotSendRules(chat.history.slice(-limit), chat.id);
    const worldBook = state.worldBooks.filter(book => book.isGlobal || chat.settings.linkedWorldBookIds?.includes(book.id))
      .flatMap(book => (book.content || []).filter(entry => entry.enabled !== false).map(entry => entry.content));
    const system = [
      '模拟角色“' + (chat.originalName || chat.name) + '”在自己手机 QQ 上的日常对话。角色当地时间：' + now.dateKey + ' ' + now.timeText + '。',
      targetId ? '只续写指定会话，沿用 threadId，只返回新的 3 至 8 条简短消息。' :
        '生成今天 1 至 2 段新的日常互动，每段只返回 3 至 8 条简短的新消息。优先续写既有会话和未完成的约定，沿用 threadId。有需要时再新增联系人。',
      '对话发生在今天，符合当前时段。自然承接旧话题，可以聊自己的生活；不要重复旧消息或总围绕用户。',
      '只输出 JSON 数组。已有会话格式：[{"threadId":"已有 id","messages":[{"sender":"char","content":"消息"},{"sender":"p1","content":"回复"}],"memory":"更新后的对话要点"}]。',
      '创建私聊时省略 threadId，使用 {"type":"private_npc","participant":{"name":"姓名","npcId":"绑定NPC的id","persona":"简短人设"},"messages":[...],"memory":"..."}。群聊改用 type=group、groupName 及 participants 数组。',
      'sender 用 char 代表角色自己，p1、p2 按联系人顺序代表其他人。memory 用不超过 120 字概括已发生的事和仍有效的约定，顺延仍有效的旧信息，更新取消或完成事项。无要点时用空字符串。涉及今天、明天的约定请写具体日期。',
      '角色人设：' + chat.settings.aiPersona,
      '角色长期记忆：' + (getMemoryContextForPrompt(chat) || '无'),
      '世界书：' + worldBook.join('\n'),
      '绑定 NPC：' + JSON.stringify(npcs.slice(0, 24).map(npc => ({ id: npc.id, name: npc.name, persona: text(npc.persona, 400) }))),
      '与用户的近期互动：' + JSON.stringify(history.filter(message => !message.isHidden).map(message => ({
        role: message.role, content: text(message.content, 220)
      }))),
      '手机中现有会话：' + JSON.stringify(relevant.map(describeThread)),
      getStickerContextForPrompt(chat),
      '使用可用表情时，消息格式为 {"sender":"char","type":"sticker","meaning":"可用表情含义"}。'
    ].join('\n\n');

    const messages = [{ role: 'user', content: targetId ? '让这段对话继续。' : '更新今天的 QQ 聊天。' }];
    const settings = state.globalSettings;
    const body = { model, messages: [{ role: 'system', content: system }, ...messages] };
    if (settings.apiTemperatureEnabled !== false) body.temperature = settings.apiTemperature ?? 0.95;
    if (settings.apiTopPEnabled && settings.apiTopP !== undefined) body.top_p = settings.apiTopP;
    if (settings.apiMaxTokensEnabled && settings.apiMaxTokens > 0) body.max_tokens = settings.apiMaxTokens;
    if (settings.apiPresencePenaltyEnabled && settings.apiPresencePenalty !== undefined) body.presence_penalty = settings.apiPresencePenalty;
    if (settings.apiFrequencyPenaltyEnabled && settings.apiFrequencyPenalty !== undefined) body.frequency_penalty = settings.apiFrequencyPenalty;
    const config = proxyUrl.includes('generativelanguage')
      ? toGeminiRequestData(model, apiKey, system, messages)
      : { url: proxyUrl + '/v1/chat/completions', data: {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey }, body: JSON.stringify(body)
      } };
    const apiTrace = globalThis.ApiCallInspector?.step(null, targetId ? '续写指定对话' : '更新今天的对话', {
      path: '查手机 → QQ 生活', trigger: '手动操作', chat, metadataOnly: true,
      target: targetId ? { id: targetId, name: title(relevant[0]), type: 'QQ 对话' } : undefined,
      objects: relevant.map(thread => ({ id: thread.id, name: title(thread), type: '发送给模型的 QQ 对话' }))
    });
    const response = await fetch(config.url, { ...config.data, signal, apiTrace, skipApiHistory: !apiTrace });
    if (!response.ok) throw new Error('API 请求失败（' + response.status + '），请稍后重试。');
    const entries = parseAiResponse(getGeminiResponseText(await response.json()));
    return { entries, options: { chat, npcs, targetId, now } };
  }

  async function update(chat, changes) {
    if (!await db.chats.update(chat.id, changes)) throw new Error('角色数据已不存在。');
    Object.assign(chat, changes);
  }

  async function save(chat, { entries, options }, signal) {
    let result;
    await db.transaction('rw', db.chats, async () => {
      const stored = await db.chats.get(chat.id);
      if (signal.aborted || !enabled(stored)) return;
      result = merge(read(stored), entries, options);
      await db.chats.update(chat.id, { [HISTORY]: result });
    });
    if (result) chat[HISTORY] = result;
  }

  window.CPhoneQQ = { enabled, hasHistory, read, currentNpcs, resolvePerson, withCurrentPeople, title,
    latest, preview, request, merge, save, memoryContext,
    setSaving: (chat, value) => update(chat, { [SAVING]: value }),
    clear: chat => update(chat, { [HISTORY]: [] }) };
}());
