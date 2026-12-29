(() => {
  const rolesByMode = {user: ['user'], char: ['char'], both: ['user', 'char']};
  const labels = {user: 'USER', char: 'CHAR'};
  const chatPhotoProviders = {
    naiimag: 'novelai-enabled',
    googleimag: 'google-imagen-enabled',
    openaiimag: 'openai-image-enabled'
  };
  const photoSubjects = {user: '你的照片', char: '角色自己的照片', both: '你和角色的合照'};
  const geminiModel = 'gemini-3.1-flash-image';
  const googleOrigin = 'https://generativelanguage.googleapis.com';
  const byId = id => document.getElementById(id);

  function isPrivateCharacterChat(chat) {
    return chat && !chat.isGroup && !chat.isOnlineFriend && !chat.isGroupChat;
  }

  function isProviderEnabled(provider) {
    return Object.hasOwn(chatPhotoProviders, provider) &&
      localStorage.getItem(chatPhotoProviders[provider]) === 'true';
  }

  function chatPhotoProvider(requested = 'ai_image', chat) {
    // 角色可能沿用旧消息里的服务名。单聊不能调用已经关闭的生图服务。
    if (requested !== 'ai_image') {
      return isPrivateCharacterChat(chat) && !isProviderEnabled(requested) ? 'ai_image' : requested;
    }
    return Object.keys(chatPhotoProviders).find(isProviderEnabled) || 'ai_image';
  }

  function assistantPhotoPrompt(chat, {background = false} = {}) {
    if (!isPrivateCharacterChat(chat)) return '';
    const action = background ? '-   **发照片**: `{"type":"ai_image","description":"画面描述"}`' : '';
    if (chatPhotoProvider() === 'ai_image') return action;
    return action + '\n\n【照片里的人】当你决定在这个单聊发图时，如果画面只有你自己，在该图片对象里加 "photo_subject":"char"；如果画面只有正在和你聊天的用户，加 "photo_subject":"user"；如果画面只有你和正在和你聊天的用户两个人，加 "photo_subject":"both"。其他画面省略 photo_subject。根据照片里的实际人物填写，并保留原有的画面描述。';
  }

  function providerInfo(provider, mode) {
    if (!Object.hasOwn(rolesByMode, mode)) throw new Error('请选择画面人物。');
    if (provider === 'naiimag') {
      if (mode === 'both') throw new Error('NovelAI 只能参考一人的脸。合照请选择 GPT Image 或 Gemini 图像。');
      const settings = getNovelAISettings();
      const model = localStorage.getItem('novelai-model') || 'nai-diffusion-4-5-full';
      const connection = window.NovelAIConnection;
      const target = connection.resolve(settings);
      if (!localStorage.getItem('novelai-api-key')) throw new Error('请先填写 NovelAI 生图 Key。');
      if (!target.official || target.protocol !== 'native' || !/^nai-diffusion-4-5-(?:full|curated)$/i.test(model) ||
          connection.familyOf(model, settings.model_family) !== 'v45') {
        throw new Error('请在 NovelAI 生图设置中选择官方原生接口和 V4.5 Full 或 Curated。');
      }
      const recipient = new URL(connection.proxyUrl(target.url, settings)).origin;
      return {recipient, description: 'NovelAI 角色参考会额外消耗点数。'};
    }
    if (provider === 'openaiimag') {
      const settings = getOpenAIImageSettings();
      const model = localStorage.getItem('openai-image-model') || settings.model;
      if (!localStorage.getItem('openai-image-api-key')) throw new Error('请先填写 GPT 生图 Key。');
      if (!/^gpt-image-(?:2(?:[.-]|$)|1\.5(?:-|$))/i.test(model)) {
        throw new Error('请在 GPT 生图设置中选择支持图片编辑的 GPT Image 模型。');
      }
      const recipient = new URL(getOpenAIImageEditsUrl(settings.endpoint)).origin;
      return {recipient, description: '中转站需要支持 /v1/images/edits 和多图输入。'};
    }
    if (provider === 'googleimag') {
      if (!localStorage.getItem('google-imagen-api-key')) throw new Error('请先在 Google 生图设置中填写 Gemini API Key。');
      if (new URL(getGoogleImagenSettings().endpoint).origin !== googleOrigin) {
        throw new Error('Gemini 锁脸当前使用官方 Google 生图地址。');
      }
      return {recipient: googleOrigin, description: '使用 Gemini 3.1 Flash Image。'};
    }
    throw new Error('请选择生图服务。');
  }

  async function withImage(blob, draw) {
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('无法读取参考图。');
      return await draw(image);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function drawToCanvas(image, width, height, background) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    const drawnWidth = image.naturalWidth * scale;
    const drawnHeight = image.naturalHeight * scale;
    ctx.drawImage(image, (width - drawnWidth) / 2, (height - drawnHeight) / 2, drawnWidth, drawnHeight);
    return canvas;
  }

  function normalizeImage(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 16 * 1024 * 1024) {
      throw new Error('请选择 16 MB 以内的 JPG、PNG 或 WebP 图片。');
    }
    return withImage(file, image => {
      const scale = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = drawToCanvas(image, width, height, '#fff');
      return new Promise((resolve, reject) => canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('参考图处理失败。'));
      }, 'image/jpeg', 0.92));
    });
  }

  function prepareNovelReference(blob) {
    return withImage(blob, image => {
      const ratio = image.naturalWidth / image.naturalHeight;
      const [width, height] = ratio < 0.82 ? [1024, 1536] : ratio > 1.22 ? [1536, 1024] : [1472, 1472];
      return drawToCanvas(image, width, height, '#000').toDataURL('image/png').split(',')[1];
    });
  }

  function imagePrompt(prompt, references) {
    const people = references.map(({role}, i) => `Reference image ${i + 1} shows ${labels[role]}.`).join(' ');
    const cast = references.length === 2
      ? 'Generate one image with both USER and CHAR as two distinct people. Keep each face matched to its own reference, without blending or swapping their features.'
      : `Generate one image of ${labels[references[0].role]}. Keep their facial identity recognizable.`;
    return `${people} ${cast} Follow this scene for the framing, lighting, expression and pose: ${prompt}`;
  }

  async function generateGeminiImage(prompt, references, apiTrace) {
    const settings = getGoogleImagenSettings();
    const key = getRandomValue(localStorage.getItem('google-imagen-api-key'));
    const parts = [{text: [prompt, settings.positivePrompt].filter(Boolean).join('\n')}];
    for (const {role, image} of references) {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(new Error('无法读取参考图。'));
        reader.readAsDataURL(image);
      });
      parts.push({text: `${labels[role]} identity reference`}, {inlineData: {mimeType: image.type, data}});
    }
    const response = await fetch(`${googleOrigin}/v1beta/models/${geminiModel}:generateContent`, {
      apiTrace,
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
      body: JSON.stringify({
        contents: [{parts}],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: {aspectRatio: settings.aspectRatio || '1:1'}
        }
      }),
      signal: AbortSignal.timeout(180000),
      credentials: 'omit',
      redirect: 'error'
    });
    if (!response.ok) throw new Error(`Gemini 生图请求失败（HTTP ${response.status}）。`);
    const data = await response.json();
    const images = data.candidates?.flatMap(candidate => candidate.content?.parts || []) || [];
    const image = images.find(part => !part.thought && part.inlineData?.data)?.inlineData;
    if (!image || !['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType)) {
      throw new Error('Gemini 没有返回可用图片。');
    }
    return {imageUrl: `data:${image.mimeType};base64,${image.data}`, fullPrompt: prompt, model: geminiModel, mimeType: image.mimeType};
  }

  async function readReferences(chatId, mode) {
    return Promise.all(rolesByMode[mode].map(async role => {
      const row = await db.imageReferences.get([chatId, role]);
      return {role, image: row?.image};
    }));
  }

  async function generateWithReferences(chatId, provider, mode, prompt, recipient, references, apiTrace) {
    apiTrace ||= globalThis.ApiCallInspector?.step(null, '使用角色参考图生成图片', {
      path: '生图 → 角色参考图', chat: window.state?.chats?.[chatId], target: { id: chatId, type: '参考图所属会话' }
    });
    let result;
    if (provider === 'naiimag') {
      const reference = await prepareNovelReference(references[0].image);
      if (providerInfo(provider, mode).recipient !== recipient) throw new Error('生图地址已更换，请重新生成。');
      result = await generateNaiImageFromPrompt(prompt, mode === 'char' ? chatId : undefined, reference, apiTrace);
    } else {
      const fullPrompt = imagePrompt(prompt, references);
      if (providerInfo(provider, mode).recipient !== recipient) throw new Error('生图地址已更换，请重新生成。');
      result = provider === 'openaiimag'
        ? await generateOpenAIImageFromPrompt(fullPrompt, references, apiTrace)
        : await generateGeminiImage(fullPrompt, references, apiTrace);
    }
    return {...result, imageReference: {mode, recipient}};
  }

  async function generate(chatId, provider, mode, prompt, expectedRecipient, apiTrace) {
    const {recipient} = providerInfo(provider, mode);
    if (expectedRecipient && expectedRecipient !== recipient) {
      throw new Error('生图服务的地址已更换。请从锁脸生图面板重新选择服务。');
    }
    const references = await readReferences(chatId, mode);
    const missing = references.find(({image}) => !(image instanceof Blob));
    if (missing) throw new Error(`请添加 ${labels[missing.role]} 参考图。`);
    return generateWithReferences(chatId, provider, mode, prompt, recipient, references, apiTrace);
  }

  async function generateAssistantPhoto(chat, mode, provider, prompt, apiTrace) {
    if (!isPrivateCharacterChat(chat) || typeof mode !== 'string' || !Object.hasOwn(photoSubjects, mode)) return;
    if (!isProviderEnabled(provider)) return;
    try {
      const references = await readReferences(chat.id, mode);
      if (!isProviderEnabled(provider)) return;
      const missing = references.filter(({image}) => !(image instanceof Blob));
      if (missing.length) {
        return {failure: {mode, reason: 'missing', missingRole: missing.length === 1 ? missing[0].role : 'both'}};
      }
      let recipient;
      try {
        ({recipient} = providerInfo(provider, mode));
      } catch {
        return {failure: {mode, reason: 'unsupported'}};
      }
      const result = await generateWithReferences(chat.id, provider, mode, prompt, recipient, references, apiTrace);
      return {image: {...result, type: provider, prompt}};
    } catch {
      return {failure: {mode, reason: 'failed'}};
    }
  }

  const noticeDialog = byId('assistant-photo-notice');
  const failureDescriptions = {
    missing: role => role === 'both' ? '还没上传你和角色的参考图' :
      (role === 'char' ? '还没上传角色的参考图' : '还没上传你的参考图'),
    unsupported: () => '当前生图服务或配置不支持锁脸',
    failed: () => '生图服务未能生成可用的锁脸图片'
  };
  let displayedNotice;

  function showAssistantPhotoNotice(chatId) {
    if (!noticeDialog || displayedNotice || document.hidden || state.activeChatId !== chatId ||
        !byId('chat-interface-screen')?.classList.contains('active')) return;
    const chat = state.chats[chatId];
    if (!isPrivateCharacterChat(chat) || chatPhotoProvider() === 'ai_image') return;
    const messages = chat.history.filter(message => {
      const failure = message.imageReferenceFailure;
      return message.role === 'assistant' && failure && typeof failure.mode === 'string' &&
        typeof failure.reason === 'string' && Object.hasOwn(photoSubjects, failure.mode) &&
        Object.hasOwn(failureDescriptions, failure.reason);
    });
    if (!messages.length) return;
    const reasons = messages.map(({imageReferenceFailure: {mode, reason, missingRole}}) =>
      `${photoSubjects[mode]}：${failureDescriptions[reason](missingRole || mode)}。`);
    byId('assistant-photo-notice-reasons').textContent = [...new Set(reasons)].join('\n');
    noticeDialog.showModal();
    displayedNotice = {chatId, messages};
  }

  noticeDialog?.addEventListener('close', async () => {
    if (!displayedNotice) return;
    const {chatId, messages} = displayedNotice;
    const acknowledged = new Map(messages.map(message => [message.timestamp, message.imageReferenceFailure]));
    for (const message of messages) delete message.imageReferenceFailure;
    try {
      await db.chats.where('id').equals(chatId).modify(chat => {
        for (const message of chat.history) {
          const failure = acknowledged.get(message.timestamp);
          if (failure && message.imageReferenceFailure?.mode === failure.mode &&
              message.imageReferenceFailure?.reason === failure.reason) {
            delete message.imageReferenceFailure;
          }
        }
      });
    } catch (error) {
      for (const message of messages) message.imageReferenceFailure = acknowledged.get(message.timestamp);
      console.error('保存锁脸提示状态失败:', error);
      return;
    } finally {
      displayedNotice = undefined;
    }
    showAssistantPhotoNotice(state.activeChatId);
  });

  window.CharacterImageReferences = {generate, chatPhotoProvider, assistantPhotoPrompt, generateAssistantPhoto, showAssistantPhotoNotice};

  const dialog = byId('image-reference-dialog');
  const openButton = byId('open-image-reference-btn');
  if (!dialog || !openButton) return;
  const form = byId('image-reference-form');
  const modeInput = byId('image-reference-mode');
  const providerInput = byId('image-reference-provider');
  const promptInput = byId('image-reference-prompt');
  const resultImage = byId('image-reference-result');
  const status = byId('image-reference-status');
  const send = byId('image-reference-send');
  const slots = [...dialog.querySelectorAll('[data-reference-role]')];
  let chatId;
  let result;
  let busy = false;

  function clearResult() {
    result = null;
    resultImage.hidden = true;
    resultImage.removeAttribute('src');
    send.hidden = true;
  }

  function refreshOptions() {
    const novelOption = byId('image-reference-novel-option');
    novelOption.disabled = modeInput.value === 'both';
    if (providerInput.selectedOptions[0]?.disabled) providerInput.value = 'openaiimag';
    try {
      const info = providerInfo(providerInput.value, modeInput.value);
      status.textContent = `${info.recipient} · ${info.description}`;
    } catch (error) {
      status.textContent = error.message;
    }
  }

  async function refreshSlot(slot) {
    const role = slot.dataset.referenceRole;
    const row = await db.imageReferences.get([chatId, role]);
    const img = slot.querySelector('img');
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    if (row?.image) img.src = URL.createObjectURL(row.image);
    else img.removeAttribute('src');
    img.hidden = !row?.image;
    slot.querySelector('[data-remove-reference]').hidden = !row?.image;
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    const controls = [...form.elements];
    controls.forEach(control => { control.disabled = true; });
    try {
      await action();
    } catch (error) {
      status.textContent = error.message || '操作失败，请重试。';
    } finally {
      controls.forEach(control => { control.disabled = false; });
      busy = false;
    }
  }

  openButton.addEventListener('click', () => {
    const chat = state.chats[state.activeChatId];
    if (!chat || dialog.open) return;
    if (!isPrivateCharacterChat(chat)) {
      showCustomAlert('锁脸生图', '请在与 CHAR 的单聊中使用锁脸生图。');
      return;
    }
    if (chatId !== chat.id) {
      form.reset();
      chatId = chat.id;
    }
    clearResult();
    refreshOptions();
    dialog.showModal();
    run(() => Promise.all(slots.map(refreshSlot)));
  });

  byId('image-reference-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  resultImage.addEventListener('load', () => {
    if (dialog.open && !resultImage.hidden) resultImage.scrollIntoView({block: 'nearest'});
  });
  dialog.addEventListener('close', () => {
    clearResult();
    for (const slot of slots) {
      const img = slot.querySelector('img');
      if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
      img.removeAttribute('src');
      img.hidden = true;
      slot.querySelector('[data-remove-reference]').hidden = true;
    }
  });
  for (const input of [modeInput, providerInput]) input.addEventListener('change', refreshOptions);

  for (const slot of slots) {
    const role = slot.dataset.referenceRole;
    const input = slot.querySelector('input');
    input.addEventListener('change', () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      run(async () => {
        const image = await normalizeImage(file);
        await db.imageReferences.put({chatId, role, image});
        await refreshSlot(slot);
        refreshOptions();
      });
    });
    slot.querySelector('[data-remove-reference]').addEventListener('click', () => run(async () => {
      await db.imageReferences.delete([chatId, role]);
      await refreshSlot(slot);
      refreshOptions();
    }));
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const prompt = promptInput.value.trim();
      if (!prompt) throw new Error('请填写画面描述。');
      const type = providerInput.value;
      const mode = modeInput.value;
      const {recipient} = providerInfo(type, mode);
      status.textContent = '正在生成图片…';
      const image = await generate(chatId, type, mode, prompt, recipient);
      result = {...image, type, prompt};
      resultImage.src = result.imageUrl;
      resultImage.hidden = false;
      send.hidden = false;
      status.textContent = '图片已生成。';
    });
  });

  send.addEventListener('click', () => run(async () => {
    const chat = state.chats[chatId];
    if (!result || !chat || state.activeChatId !== chatId) throw new Error('请回到生成这张图片的聊天。');
    const lastTimestamp = chat.history.at(-1)?.timestamp;
    const message = {...result, role: 'user', timestamp: Math.max(Date.now(), (Number(lastTimestamp) || 0) + 1)};
    if (!await db.chats.update(chatId, {history: [...chat.history, message]})) {
      throw new Error('聊天已删除，无法发送图片。');
    }
    chat.history.push(message);
    clearResult();
    dialog.close();
    await appendMessage(message, chat);
    renderChatList();
  }));
})();
