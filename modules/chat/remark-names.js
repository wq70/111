// 备注修改事实独立于聊天窗口保存，供提示词和记忆总结共同使用。
(function () {
  'use strict';

  function getEvent(message, chat) {
    if (!message || message.role !== 'system' || chat?.isGroup) return null;
    const event = message.remarkChange;
    if (event && typeof event.newName === 'string' && ['character', 'user'].includes(event.actor)) {
      return { ...event, timestamp: Number(event.timestamp ?? message.timestamp) || 0 };
    }
    // 只识别旧版程序生成的明确记录，不从普通对话、曾用名或昵称推测来源。
    const content = typeof message.content === 'string' ? message.content : '';
    if (message.type === 'pat_message' && chat?.originalName) {
      const prefix = `“${chat.originalName}” 将备注修改为 “`;
      if (content.startsWith(prefix) && content.endsWith('”')) {
        return { actor: 'character', oldName: null, newName: content.slice(prefix.length, -1), timestamp: Number(message.timestamp) || 0 };
      }
    }
    if (message.isHidden) {
      const match = content.match(/^\[系统提示：你刚刚成功将自己的备注名修改为了“([\s\S]*)”。请自然地接受这个新名字，不要对此感到惊讶。\]$/);
      if (match) return { actor: 'character', oldName: null, newName: match[1], timestamp: Number(message.timestamp) || 0 };
    }
    return null;
  }

  function getCurrentChange(chat) {
    if (!chat || chat.isGroup) return null;
    // 持久化的最新修改是当前状态的依据，不能因时钟回拨而被旧历史覆盖。
    if (chat.lastRemarkChange) {
      const latest = chat.lastRemarkChange;
      return latest.newName === chat.name && ['character', 'user'].includes(latest.actor) ? latest : null;
    }
    let latest = null;
    // 旧聊天尚无持久化来源时，从完整历史恢复，不能只查看当前上下文窗口。
    for (const message of chat.history || []) {
      const event = getEvent(message, chat);
      if (event) latest = event;
    }
    if (latest?.newName !== chat.name || !['character', 'user'].includes(latest?.actor)) return null;
    // 随聊天的下一次正常保存持久化，清理历史后仍能保留已确认的来源。
    chat.lastRemarkChange = { ...latest };
    return chat.lastRemarkChange;
  }

  function realName(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    return /^(?:用户|玩家|角色|对方|自己|我|你|他|她|TA|user|assistant|\{\{\s*(?:user|char)\s*\}\})$/i.test(name) ? '' : name;
  }

  function knownNames(chat) {
    if (chat?.isGroup) {
      return { user: realName(typeof state !== 'undefined' ? state.qzoneSettings?.nickname : ''), character: '' };
    }
    const userName = chat?.settings?.myRealName;
    return { user: typeof userName === 'string' ? userName.trim() : '', character: realName(chat?.originalName) };
  }

  // “你”只是单聊事件中的称呼，不能作为已确认的本名告诉模型。
  function participantNames(chat) {
    const names = knownNames(chat);
    if (!chat?.isGroup && !names.user) names.user = '你';
    return names;
  }

  function userNameNotice(chat, before, after) {
    const content = `${before}${participantNames(chat).user}${after}`;
    return chat.isGroup ? { content } : { content, userNameNotice: { before, after } };
  }

  function eventName(chat, name, id) {
    const names = participantNames(chat);
    if (id === 'user' || (!id && (name === '{{user}}' || name === '我'))) return names.user;
    if (!chat.isGroup) return names.character;
    const member = window.CharacterIdentity?.member(chat, { name, actorId: id });
    if (!id && names.user && name === names.user) return member ? '' : names.user;
    return realName(member?.originalName);
  }

  function narrationGuidance(chat) {
    const names = knownNames(chat);
    const people = [names.user, ...(chat.isGroup ? (chat.members || []).map(member => realName(member.originalName)) : [names.character])].filter(Boolean);
    const userIdentity = !chat.isGroup && names.user ? `其中${JSON.stringify(names.user)}是本聊天中玩家的本名。` : '';
    const identity = `\n\n【参与者姓名】已确认的本名：${people.length ? people.map(name => JSON.stringify(name)).join('、') : '暂无'}。${userIdentity}`;
    return identity;
  }

  function callDeclined(chat, kind) {
    const { user, character } = participantNames(chat);
    return `${character}拒绝了${user ? `${user}的` : ''}${kind}通话请求。`;
  }

  function generatedNarration(chat, content) {
    if (typeof content !== 'string' || !content.trim()) return '';
    const names = participantNames(chat);
    return content.replace(/\{\{\s*(user|char)\s*\}\}/gi, (token, role) =>
      (role.toLowerCase() === 'user' ? names.user : names.character) || token);
  }

  function displayNarration(message, chat, formatName = name => name) {
    if (chat.isGroup || typeof message.content !== 'string') return message.content;
    const source = typeof message.narrationTemplate === 'string' ? message.narrationTemplate : message.content;
    const names = participantNames(chat);
    return source.replace(/\{\{\s*(user|char)\s*\}\}/gi, (token, role) =>
      role.toLowerCase() === 'user' ? formatName(names.user) : (names.character ? formatName(names.character) : token));
  }

  function describe(event, chat) {
    const names = participantNames(chat);
    const character = event.characterName || names.character;
    const actor = event.actorName || names[event.actor];
    const target = event.actor === 'character' ? '自己的聊天备注' : (character ? `${character}的聊天备注` : '聊天备注');
    const change = typeof event.oldName === 'string'
      ? `从 ${JSON.stringify(event.oldName)} 修改为 ${JSON.stringify(event.newName)}`
      : `修改为 ${JSON.stringify(event.newName)}（旧备注未记录）`;
    return actor ? `${actor}将${target}${change}。` : `${target}${change}。`;
  }

  function describeFact(event, chat) {
    return `${describe(event, chat)}（执行者：${event.actor === 'character' ? '角色本人' : '玩家'}）`;
  }

  function displayNotice(message, chat) {
    const event = getEvent(message, chat);
    if (event && /^(?:用户|角色（[^）]*）)将角色在此聊天中的备注名/.test(message.content)) {
      return describe(event, chat);
    }
    const content = message.content;
    if (typeof content !== 'string') return content;
    const names = participantNames(chat);
    if (!chat.isGroup && message.role === 'system' && message.type === 'pat_message') {
      const notice = message.userNameNotice;
      if (typeof notice?.before === 'string' && typeof notice.after === 'string') {
        return `${notice.before}${names.user}${notice.after}`;
      }
      if (typeof message.narrationTemplate === 'string' || /\{\{\s*user\s*\}\}/i.test(content)) {
        return displayNarration(message, chat);
      }
      // 旧版只留下文字，只补确实能从固定句式确定缺名位置的消息。
      if (names.user) {
        const previousNames = Array.isArray(chat.nameHistory) ? chat.nameHistory : [];
        const characterNames = [names.character, chat.name, ...previousNames].filter(name => typeof name === 'string' && name);
        for (const character of characterNames) {
          const prefix = `${character}拍了拍`;
          if (content.startsWith(prefix)) {
            const suffix = content.slice(prefix.length);
            if (!suffix || suffix.startsWith(' ')) return `${prefix}${names.user}${suffix}`;
          }
          if (content === `领取了${character}的红包`) return `${names.user}${content}`;
        }
        if (content === '拍了拍自己' || content.startsWith('拍了拍自己 ') ||
            characterNames.some(name => content === `拍了拍${name}` || content.startsWith(`拍了拍${name} `))) {
          return `${names.user}${content}`;
        }
      }
    }
    const pat = content.match(/^(.+?)\s+拍了拍(?:我|\s+"([^"]+)"|自己)(.*)$/);
    if (!pat) return content;
    if (pat[2]) return `${names.user}拍了拍${eventName(chat, pat[2])}${pat[3]}`;
    if (content.startsWith(`${pat[1]} 拍了拍自己`)) return `${names.user}拍了拍自己${pat[3]}`;
    return `${eventName(chat, pat[1])}拍了拍${names.user}${pat[3]}`;
  }

  function recordChange(chat, newName, actor, timestamp = Date.now()) {
    if (!chat || chat.isGroup || typeof newName !== 'string' || !['character', 'user'].includes(actor)) return null;
    newName = newName.trim();
    if (!newName || newName === chat.name) return null;
    const names = participantNames(chat);
    const event = { actor, actorName: names[actor], characterName: names.character, oldName: chat.name, newName, timestamp };
    if (!Array.isArray(chat.nameHistory)) chat.nameHistory = [];
    if (!chat.nameHistory.includes(chat.name)) chat.nameHistory.push(chat.name);
    chat.name = newName;
    chat.lastRemarkChange = event;
    const message = { role: 'system', type: 'pat_message', content: describe(event, chat), timestamp, remarkChange: event };
    if (!Array.isArray(chat.history)) chat.history = [];
    chat.history.push(message);
    return message;
  }

  function formatMemoryEvent(message, chat) {
    const event = getEvent(message, chat);
    return event ? `[系统事件；时间戳：${globalThis.StoryTime?.promptStamp(message) ?? event.timestamp}] ${describeFact(event, chat)}` : null;
  }

  function buildContext(chat, history = []) {
    if (!chat || chat.isGroup) return '';
    const latest = getCurrentChange(chat);
    const lines = [
      '# 【当前备注与修改来源】',
      `角色本名：${JSON.stringify(chat.originalName || '')}；当前聊天备注名：${JSON.stringify(chat.name || '')}。本名与备注名独立。`,
      'change_remark_name 改你的聊天显示备注；change_user_nickname 改你对玩家的称呼。两条指令都不改本名。按事件中的执行者判断是谁改的。',
      latest ? `最近一次修改（时间戳：${latest.timestamp}）：${describeFact(latest, chat)}` : '当前备注的修改来源未知。'
    ];
    const events = [];
    for (const message of history) {
      const event = getEvent(message, chat);
      if (!event) continue;
      // 旧版同一行动包含一条可见通知和一条紧随其后的隐藏提示。
      const previous = events[events.length - 1];
      if (message.isHidden && previous && previous.actor === event.actor && previous.newName === event.newName && Math.abs(previous.timestamp - event.timestamp) <= 1) continue;
      events.push(event);
    }
    if (events.length) {
      lines.push('当前对话窗口内的备注修改事件（系统事实）：');
      for (const event of events) lines.push(`- 时间戳 ${event.timestamp}：${describeFact(event, chat)}`);
    }
    return '\n\n' + lines.join('\n');
  }

  window.RemarkNames = { getEvent, getCurrentChange, recordChange, formatMemoryEvent, buildContext, participantNames, userNameNotice, eventName, narrationGuidance, generatedNarration, displayNarration, callDeclined, displayNotice };
})();
