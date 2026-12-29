const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');

const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');

test('浏览器：USER、CHAR 和合照只向所选生图服务发送对应的参考图', {timeout: 30000}, async t => {
  const browser = [
    process.env.CHROME_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/chromium'
  ].find(file => file && fs.existsSync(file));
  if (!browser) return t.skip('需要 Chromium 浏览器');

  const script = `
    const report = fetch.bind(window);
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const get = id => document.getElementById(id);
    const until = async predicate => {
      for (let i = 0; i < 120; i++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('等待超时：' + get('image-reference-status').textContent);
    };
    const requests = [];
    const photos = new Map();
    let referenceReads = 0;
    const chat = {id: 'chat', settings: {}, history: []};
    const other = {id: 'other', settings: {}, history: []};
    const state = {activeChatId: 'chat', chats: {chat, other}};
    let storedHistory;
    const db = {
      imageReferences: {
        get: async key => { referenceReads++; return photos.get(key.join(':')); },
        put: async row => photos.set(row.chatId + ':' + row.role, row),
        delete: async key => photos.delete(key.join(':'))
      },
      chats: {
        update: async (id, {history}) => {
          check(id === chat.id && history.length === 1, '发到错误的聊天');
          return 1;
        },
        put: async () => {},
        where: key => ({
          equals: id => ({
            modify: async change => {
              check(key === 'id' && id === chat.id, '已读状态写入了别的聊天');
              change({history: storedHistory});
            }
          })
        })
      }
    };
    const getRandomValue = value => value;
    const appendMessage = async message => { check(message.role === 'user', '应当以 USER 身份发图'); };
    const renderChatList = () => {};
    const showCustomAlert = (title, body) => { throw new Error(title + ' ' + body); };
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 4;
    const pixels = canvas.getContext('2d');
    const png = canvas.toDataURL('image/png').split(',')[1];
    window.fetch = async (url, options) => {
      requests.push({url, options});
      if (url.includes('openai.com')) return Response.json({data: [{b64_json: png}]});
      if (url.includes('googleapis.com')) {
        return Response.json({candidates: [{content: {parts: [{inlineData: {mimeType: 'image/png', data: png}}]}}]});
      }
      return Response.json({images: [png]});
    };
    localStorage.setItem('novelai-api-key', 'mock-nai');
    localStorage.setItem('google-imagen-api-key', 'mock-google');
    localStorage.setItem('openai-image-api-key', 'mock-gpt');
    localStorage.setItem('openai-image-settings', JSON.stringify({endpoint: 'https://api.openai.com/v1/images/edits'}));
    ${['novelai-connection', 'generation-providers', 'character-references', 'gallery-shell']
      .map(file => read(`modules/media/image/${file}.js`)).join('\n')}

    (async () => {
      get('open-image-reference-btn').click();
      const dialog = get('image-reference-dialog');
      const mode = get('image-reference-mode');
      const provider = get('image-reference-provider');
      check(dialog.open, '聊天工具栏没有打开面板');
      for (const [role, color] of [['user', 'red'], ['char', 'blue']]) {
        pixels.fillStyle = color;
        pixels.fillRect(0, 0, 4, 4);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const files = new DataTransfer();
        files.items.add(new File([blob], role + '.png', {type: 'image/png'}));
        const input = get('image-reference-' + role);
        input.files = files.files;
        input.dispatchEvent(new Event('change'));
        await until(() => photos.has('chat:' + role) && !input.disabled);
      }
      mode.value = 'both';
      mode.dispatchEvent(new Event('change'));
      check(get('image-reference-novel-option').disabled, '合照应禁用 NovelAI');
      get('image-reference-prompt').value = '海边合照';
      get('image-reference-form').requestSubmit();
      await until(() => !get('image-reference-send').hidden && !get('image-reference-send').disabled);
      const gpt = requests[0];
      check(gpt.url.endsWith('/v1/images/edits'), 'GPT 使用了错误路由');
      const files = gpt.options.body.getAll('image[]');
      check(files.map(file => file.name).join() === 'user.jpg,char.jpg', 'GPT 没有分开传两个人');
      check(await files[0].text() !== await files[1].text(), '两个人的参考图相同');
      get('image-reference-send').click();
      await until(() => !dialog.open);
      check(chat.history[0].imageReference.mode === 'both', '消息没保留合照模式');
      const regen = document.createElement('button');
      await handleRegenerateNaiImage(chat.history[0].timestamp, regen);
      check(requests[1].options.body.getAll('image[]').length === 2, '重新生成没保留双人参考');

      const api = window.CharacterImageReferences;
      await api.generate('chat', 'googleimag', 'both', '海边合照');
      const gemini = JSON.parse(requests[2].options.body);
      check(gemini.contents[0].parts.map(part => part.text ?? part.inlineData.mimeType).slice(1).join() ===
        'USER identity reference,image/jpeg,CHAR identity reference,image/jpeg', 'Gemini 的参考图分配错误');

      const user = photos.get('chat:user').image;
      await api.generate('chat', 'openaiimag', 'char', '角色肖像');
      check(requests[3].options.body.getAll('image[]').map(file => file.name).join() === 'char.jpg', 'CHAR 模式额外发出了 USER 图');
      await api.generate('chat', 'naiimag', 'user', 'portrait');
      const nai = JSON.parse(requests[4].options.body);
      check(user.type === 'image/jpeg' && nai.parameters.director_reference_images.length === 1, 'NAI 未附单人参考');
      check(nai.parameters.director_reference_descriptions[0].caption.base_caption === 'character', 'NAI 参考类型有误');
      await api.generate('chat', 'naiimag', 'both', 'portrait').then(
        () => { throw new Error('NovelAI 允许了双人锁脸'); },
        error => check(error.message.includes('合照'), '错误未提示替代服务')
      );
      await api.generate('chat', 'openaiimag', 'both', 'portrait', 'https://different.example').then(
        () => { throw new Error('修改地址后仍传送参考图'); },
        error => check(error.message.includes('地址'), '未明确提示地址变化')
      );
      check(requests.length === 5, '不兼容的请求到达了服务商');

      for (const [suffix, base, query] of [
        ['', '/v1', ''], ['/v1/', '/v1', ''], ['/v1/images/edits', '/v1', ''],
        ['/v1/images/generations/', '/v1', ''], ['/relay/v1/images/edits/?route=a#test', '/relay/v1', '?route=a'],
        ['/relay?route=b', '/relay/v1', '?route=b']
      ]) {
        const endpoint = 'https://api.openai.com' + suffix;
        const prefix = 'https://api.openai.com' + base + '/images/';
        check(getOpenAIImageGenerationsUrl(endpoint) === prefix + 'generations' + query, '普通生图地址错误 ' + suffix);
        check(getOpenAIImageEditsUrl(endpoint) === prefix + 'edits' + query, '锁脸地址错误 ' + suffix);
      }
      check(getOpenAIImageGenerationsUrl('/relay/v1') === location.origin + '/relay/v1/images/generations',
        '普通生图不再支持本站的相对地址');
      let relativeRejected = false;
      try { getOpenAIImageEditsUrl('/relay/v1'); } catch { relativeRejected = true; }
      check(relativeRejected, '锁脸不应向未指定站点的相对地址发送参考图');
      const beforeText = referenceReads;
      check(!api.assistantPhotoPrompt(chat) && !api.assistantPhotoPrompt(chat, {background: true}).includes('photo_subject'),
        '未开启生图时仍要求标注人物');
      check(api.assistantPhotoPrompt(chat, {background: true}).includes('ai_image'), '后台不能发文字图了');
      for (const provider of ['ai_image', 'openaiimag', 'googleimag', 'naiimag']) {
        check(api.chatPhotoProvider(provider, chat) === 'ai_image', '关闭生图后仍调用 ' + provider);
        for (const mode of ['user', 'char', 'both']) {
          check(!await api.generateAssistantPhoto(chat, mode, provider, '文字图'), '文字图触发了锁脸或失败提醒');
        }
      }
      check(referenceReads === beforeText && requests.length === 5, '文字图读取或发送了参考图');
      localStorage.setItem('openai-image-enabled', 'true');
      check(api.chatPhotoProvider() === 'openaiimag', '后台未沿用单聊生图服务');
      for (const background of [false, true]) {
        check(api.assistantPhotoPrompt(chat, {background}).includes('"photo_subject":"both"'), '未告知角色可标注合照');
      }
      for (const role of ['char', 'user']) {
        const result = await api.generateAssistantPhoto(chat, role, api.chatPhotoProvider(), '单人照片');
        check(result.image?.imageReference.mode === role, '自动生图未保存人物');
        check(requests.at(-1).options.body.getAll('image[]').map(file => file.name).join() === role + '.jpg',
          '角色自动发图使用了错误的参考图');
      }
      const together = await api.generateAssistantPhoto(chat, 'both', api.chatPhotoProvider(), '合照');
      const pair = requests.at(-1);
      check(together.image?.imageReference.mode === 'both' && pair.url === 'https://api.openai.com/v1/images/edits' &&
        pair.options.body.getAll('image[]').map(file => file.name).join() === 'user.jpg,char.jpg', '聊天合照没有带上两张参考图');
      localStorage.setItem('google-imagen-enabled', 'true');
      const googlePair = await api.generateAssistantPhoto(chat, 'both', api.chatPhotoProvider(), '合照');
      check(googlePair.image?.imageReference.mode === 'both' &&
        JSON.parse(requests.at(-1).options.body).contents[0].parts.filter(part => part.inlineData).length === 2,
        '谷歌聊天合照没传两张参考图');
      localStorage.removeItem('google-imagen-enabled');
      const beforeFallback = requests.length;
      check(!await api.generateAssistantPhoto({...chat, isGroup: true}, 'user', 'openaiimag', '群聊'),
        '群聊发出了单聊参考图');
      check(!await api.generateAssistantPhoto({...chat, isOnlineFriend: true}, 'both', 'openaiimag', '好友合照'),
        '真人好友聊天使用了参考图');
      check(!await api.generateAssistantPhoto(chat, 'other', 'openaiimag', '其他人'), '其他人触发了锁脸');
      localStorage.setItem('novelai-enabled', 'true');
      const unsupported = await api.generateAssistantPhoto(chat, 'both', api.chatPhotoProvider(), '不支持');
      localStorage.removeItem('novelai-enabled');
      check(unsupported.failure.reason === 'unsupported', '未区分服务不支持');
      const charRow = photos.get('chat:char');
      photos.delete('chat:char');
      const missingChar = await api.generateAssistantPhoto(chat, 'both', 'openaiimag', '缺少角色');
      check(missingChar.failure.missingRole === 'char', '合照未检查第二张图');
      photos.delete('chat:user');
      const missingBoth = await api.generateAssistantPhoto(chat, 'both', 'openaiimag', '两张都缺');
      check(missingBoth.failure.missingRole === 'both', '合照没识别出两张都缺');
      photos.set('chat:char', charRow);
      const missing = await api.generateAssistantPhoto(chat, 'user', 'openaiimag', '未上传');
      check(missing.failure.reason === 'missing', '未区分缺少参考图');
      check(requests.length === beforeFallback, '回退前向错误的服务发送了参考图');
      photos.set('chat:user', {image: user});
      const successfulFetch = window.fetch;
      window.fetch = async () => new Response('失败', {status: 503});
      const failed = await api.generateAssistantPhoto(chat, 'both', 'openaiimag', '生图服务请求失败');
      window.fetch = successfulFetch;
      check(failed.failure.reason === 'failed', '未区分生成失败');
      await generateOpenAIImageFromPrompt('回退为普通生图');
      check(requests.at(-1).url === 'https://api.openai.com/v1/images/generations' &&
        typeof requests.at(-1).options.body === 'string', '普通生图重复拼接了地址或发送了参考图');

      for (const {failure} of [missing, missingChar, missingBoth, unsupported, failed]) {
        chat.history.push({role: 'assistant', timestamp: chat.history.at(-1).timestamp + 1, imageReferenceFailure: failure});
      }
      storedHistory = structuredClone(chat.history);
      const notice = get('assistant-photo-notice');
      state.activeChatId = other.id;
      api.showAssistantPhotoNotice(chat.id);
      check(!notice.open, '在别的角色聊天弹出了提示');
      state.activeChatId = chat.id;
      api.showAssistantPhotoNotice(chat.id);
      check(!notice.open, '在聊天列表弹出了提示');
      get('chat-interface-screen').classList.add('active');
      localStorage.setItem('openai-image-enabled', 'false');
      api.showAssistantPhotoNotice(chat.id);
      check(!notice.open, '关闭生图后重新进入聊天仍弹出锁脸提示');
      localStorage.setItem('openai-image-enabled', 'true');
      api.showAssistantPhotoNotice(chat.id);
      const reasons = get('assistant-photo-notice-reasons').textContent;
      check(reasons.includes('你和角色的合照：还没上传角色的参考图') && reasons.includes('还没上传你和角色的参考图'),
        '没说清合照缺了谁的图');
      check(notice.open && reasons.includes('还没上传你的参考图') && reasons.includes('不支持锁脸') &&
        reasons.includes('未能生成可用的锁脸图片'), '未在当前聊天显示三个具体原因');
      notice.querySelector('button').click();
      await until(() => storedHistory.every(message => !message.imageReferenceFailure));
      api.showAssistantPhotoNotice(chat.id);
      check(!notice.open, '已经确认的提示又出现了');
      return 'PASS';
    })().then(result => report('/result', {method: 'POST', body: result}),
      error => report('/result', {method: 'POST', body: error.stack || String(error)}));
  `;
  const modals = read('src/html/modals-feature.html');
  const dialog = modals.match(/<dialog id="image-reference-dialog"[\s\S]*?<\/dialog>/)[0];
  const notice = modals.match(/<dialog id="assistant-photo-notice"[\s\S]*?<\/dialog>/)[0];
  const toolbar = read('src/html/chat-interface.html');
  const button = toolbar.match(/<button id="open-image-reference-btn"[\s\S]*?<\/button>/)[0];
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ephone-image-reference-'));
  let receive;
  const result = new Promise(resolve => { receive = resolve; });
  const server = http.createServer((req, res) => {
    if (req.url === '/result' && req.method === 'POST') {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => { res.end(); receive(body); });
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta charset="utf-8"><section id="chat-interface-screen">${button}</section>
      ${dialog}${notice}<script>${script.replace(/<\/script/gi, '<\\/script')}</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const edge = spawn(browser, ['--headless', '--disable-gpu', '--no-sandbox',
    `--user-data-dir=${path.join(folder, 'profile')}`, `http://127.0.0.1:${server.address().port}/`], {stdio: 'ignore'});
  const closed = new Promise(resolve => edge.once('close', resolve));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    edge.kill();
    await closed;
    fs.rmSync(folder, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  });
  await Promise.race([
    result.then(value => assert.equal(value, 'PASS')),
    closed.then(() => assert.fail('浏览器提前退出'))
  ]);
});
