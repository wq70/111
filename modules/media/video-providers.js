/* Provider-specific wire formats. No fallback POSTs: a timeout can still mean a paid task. */
(function (root) {
  'use strict';
  const routes = { videos: '/v1/videos', unified: '/v1/video/create', chat: '/v1/chat/completions' };
  const nativeSuffix = /\/v1beta\/models\/[^/]+:predictLongRunning$/i;
  const safeUrl = value => {
    let u;
    try { u = new URL(value); } catch { throw Error('地址不完整，请填写包含 https:// 的地址。'); }
    if (u.username || u.password || !(u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname))))
      throw Error('请使用安全的 https 地址，凭证要填在密钥栏。');
    return u;
  };
  function connection(c, listing = false) {
    const model = String(c.model || '').trim();
    if (!listing && !model) throw Error('请填写视频模型。');
    if (!c.key?.trim()) throw Error('请填写视频服务密钥或谷歌云临时访问令牌。');
    if (c.format === 'cloud' || (!c.endpoint && c.format === 'auto')) {
      if (!c.project || !c.region || !/^[\w-]+$/.test(c.project) || !/^[a-z0-9-]+$/.test(c.region)) throw Error('请填写谷歌云项目编号和地区。');
      if (!/^veo-[\w.-]+$/.test(model)) throw Error('请选择谷歌云 Veo 模型。');
      const origin = 'https://' + c.region + '-aiplatform.googleapis.com';
      const prefix = 'projects/' + c.project + '/locations/' + c.region + '/publishers/google/models/' + model;
      return { kind:'cloud', origin, prefix, create: origin + '/v1/' + prefix + ':predictLongRunning' };
    }
    const u = safeUrl(c.endpoint);
    if (u.search || u.hash) throw Error('请去掉接口地址里的查询参数和井号。');
    const path = u.pathname.replace(/\/+$/, '');
    const match = Object.keys(routes).find(k => path.endsWith(routes[k]));
    const native = nativeSuffix.test(path) || /\/v1beta(?:\/models)?$/.test(path);
    const kind = c.format === 'auto' ? match || (native ? 'native' : 'videos') : c.format;
    if (kind !== 'native' && !Object.hasOwn(routes, kind)) throw Error('请选择连接方式。');
    const base = u.origin + path.replace(nativeSuffix, '').replace(/\/v1\/(?:videos|video\/create|chat\/completions)$/, '')
      .replace(/\/(?:v1beta(?:\/models)?|v1)$/, '');
    const suffix = kind === 'native' ? '/v1beta/models/' + encodeURIComponent(model) + ':predictLongRunning' : routes[kind];
    const create = c.full ? u.href : base + suffix;
    return {kind, create, base, origin:u.origin};
  }

  function headers(c, r, json = false) {
    const h = r.kind === 'native' ? {'x-goog-api-key': c.key.trim()} : {Authorization: 'Bearer ' + c.key.trim()};
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function encoded(url) {
    const match = /^data:([^;,]+);base64,(.+)$/.exec(url);
    if (!match) throw Error('素材读取失败，请重新选取文件。');
    return {mimeType:match[1], bytesBase64Encoded:match[2]};
  }
  function asFile(value) {
    const data = encoded(value);
    return new Blob([Uint8Array.from(atob(data.bytesBase64Encoded), ch => ch.charCodeAt(0))], {type:data.mimeType});
  }
  function build(c, p, prompt, media, previous) {
    const r = connection(c);
    const kind = r.kind;
    const {mode, ratio, seconds, resolution, audio, negative, seed} = p;
    const extend = mode === 'extend';
    const images = extend ? [] : media;
    const extras = {};
    if (negative) extras.negative_prompt = negative;
    if (seed !== '') extras.seed = Number(seed);
    let url = r.create, body;
    if (kind === 'native' || kind === 'cloud') {
      const instance = {prompt};
      if (mode === 'reference') {
        instance.referenceImages = images.map(image => ({image:encoded(image), referenceType:'asset'}));
      } else if (extend) instance.video = encoded(media[0]);
      else if (images.length) {
        instance.image = encoded(images[0]);
        if (images[1]) instance.lastFrame = encoded(images[1]);
      }
      const parameters = {aspectRatio:ratio, sampleCount:1, resolution};
      if (!extend) parameters.durationSeconds = Number(seconds);
      if (kind === 'cloud') parameters.generateAudio = audio;
      if (negative) parameters.negativePrompt = negative;
      if (seed !== '' && kind === 'cloud') parameters.seed = Number(seed);
      body = {instances:[instance], parameters};
    } else if (kind === 'videos') {
      if (extend) {
        if (!previous || !/^[\w.-]+$/.test(previous)) throw Error('此格式需要从原视频点“续写”，并使用支持续写的模型。');
        url = url.replace(/\/$/, '') + '/' + encodeURIComponent(previous) + '/remix';
      }
      const dimensions = { '720p':[1280,720], '1080p':[1920,1080], '4k':[3840,2160] }[resolution];
      const size = (ratio === '9:16' ? dimensions.reverse() : dimensions).join('x');
      const values = {model:c.model, prompt, seconds:String(seconds), size, ...extras};
      if (c.encoding === 'json') {
        body = {...values, generate_audio:audio};
        if (images.length) body.input_reference = images.length === 1 ? images[0] : images;
      } else {
        body = new FormData();
        for (const [k,v] of Object.entries(values)) body.append(k,v);
        body.append('generate_audio',String(audio));
        for (const [i,src] of images.entries()) {
          const file = asFile(src);
          body.append(images.length > 1 ? 'input_reference[]' : 'input_reference', file, 'frame' + i + '.' + file.type.split('/')[1]);
        }
      }
    } else if (kind === 'unified') {
      if (extend) throw Error('该通用格式没有统一的续写方式，请使用支持续写的连接。');
      body = {model:c.model, prompt, images, aspect_ratio:ratio, duration:Number(seconds), resolution, generate_audio:audio, ...extras};
    } else {
      if (extend) throw Error('聊天格式不支持直接续写视频。');
      const content = images.length ? [{type:'text',text:prompt}, ...images.map(url => ({type:'image_url',image_url:{url}}))] : prompt;
      body = {model:c.model, stream:true, messages:[{role:'user',content}],
        aspect_ratio:ratio, duration:Number(seconds), resolution, generate_audio:audio,...extras};
    }
    const json = !(body instanceof FormData);
    return {url, method:'POST', headers:headers(c,r,json), body:json ? JSON.stringify(body) : body};
  }
  function query(c,id) {
    const r = connection(c);
    if (!id || typeof id !== 'string' || !/^[\w./:-]+$/.test(id) || id.includes('..')) throw Error('任务编号无效。');
    if (r.kind === 'cloud') {
      if (!id.startsWith(r.prefix + '/operations/')) throw Error('任务与当前谷歌云模型不匹配。');
      return {url:r.create.replace(/:predictLongRunning$/, ':fetchPredictOperation'), method:'POST',
        headers:headers(c,r,true), body:JSON.stringify({operationName:id})};
    }
    let url;
    if (r.kind === 'native') url = r.base + '/v1beta/' + id.replace(/^\/?(v1beta\/)?/, '');
    else if (r.kind === 'unified') url = r.base + '/v1/video/query?id=' + encodeURIComponent(id);
    else url = (r.kind === 'chat' ? r.base + routes.videos : r.create.replace(/\/$/, '')) + '/' + encodeURIComponent(id);
    return {url,headers:headers(c,r)};
  }
  async function send(req, timeout = 120000) {
    const {url,...opts} = req;
    const res = await fetch(url, {...opts,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
      signal:AbortSignal.timeout(timeout),skipApiHistory:true,
      apiTrace:root.ApiCallInspector?.step(null,'视频生成',{metadataOnly:true})});
    if (!res.ok) {
      const reason = {400:'请检查模型、时长、画质和参考素材',401:'密钥无效或授权已过期',403:'没有访问权限',404:'请检查接口地址、模型名或任务有效期',429:'请检查额度和提交频率'};
      const err = Error('视频服务返回 ' + res.status + '，' + (reason[res.status] || '请核对服务商任务记录') + '。');
      err.status = res.status;
      throw err;
    }
    return res;
  }
  async function models(c) {
    const r = connection(c,true);
    if (r.kind === 'cloud') throw Error('谷歌云请从内置列表选择或直接填写模型。');
    const u = safeUrl(c.modelsUrl || r.base + (r.kind === 'native' ? '/v1beta/models' : '/v1/models'));
    if (u.origin !== r.origin) throw Error('模型列表地址需和视频接口同站，避免把密钥发送到其他网站。');
    const data = await (await send({url:u.href,headers:headers(c,r)},30000)).json();
    const list = data.data || data.models || data;
    if (!Array.isArray(list)) throw Error('站点没有提供模型清单，可直接填写模型名。');
    return list.map(m => String(m.id || m.name || m).replace(/^models\//,'')).filter(Boolean);
  }
  function parse(data, c, taskId) {
    const payload = data.data || data;
    const d = Array.isArray(payload) ? payload[0] || {} : payload;
    const id = taskId || d.task_id || d.taskId || d.id || d.name || data.task_id || data.id ||
      (typeof d === 'string' && /^[\w-]+$/.test(d) ? d : null);
    const state = String(d.status ?? data.status ?? d.state ?? '').toLowerCase();
    const output = d.response || d.result || d.output || d;
    if (data.error || d.error || /^(error|fail|failure|failed|cancelled|canceled|expired|rejected)$/.test(state) || output.raiMediaFilteredCount)
      throw Object.assign(Error('服务商未生成视频，请核对任务记录、素材和模型限制。'),{terminal:true});
    const video = output.videos?.[0] || output.generateVideoResponse?.generatedSamples?.[0]?.video ||
      output.generatedVideos?.[0]?.video || output.video || output;
    const b64 = video.bytesBase64Encoded || video.videoBytes || video.b64_json || d.b64_json;
    const content = d.choices?.[0]?.message?.content || d.content;
    const direct = video.uri || video.url || video.video_url || video.videoUrl || d.video_url || d.url || d.metadata?.url ||
      d.metadata?.video_url || d.result_url || d.content?.video_url || d.videoUrl || output.data?.url ||
      (typeof video === 'string' ? video : Array.isArray(video) ? video[0]?.url || video[0] : content);
    const url = typeof direct === 'string' && (direct.startsWith('data:video/') ? direct :
      direct.match(/https?:\/\/[^\s<>"'\])]+/i)?.[0]);
    if (b64 || url) return {id, url, b64, mime:video.mimeType};
    if (d.done || /^(completed|success|succeeded|done|finished)$/.test(state)) {
      if (connection(c).kind === 'videos' && id) return {id,url:query(c,id).url + '/content'};
      throw Error('任务已完成，但服务商未返回可下载的视频。');
    }
    if (!id) throw Error('未收到任务编号或视频，请先核对平台记录，避免重复扣费。');
    return {id:String(id),progress:d.progress ?? data.progress};
  }
  async function receive(res,c,id,onProgress) {
    const type = res.headers.get('content-type') || '';
    if (/^video\/|octet-stream/.test(type)) return {blob:await res.blob()};
    if (!type.includes('text/event-stream')) return parse(await res.json(),c,id);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '', text = '';
    const consume = line => {
      if (!line.startsWith('data:')) return;
      const raw = line.slice(5).trim();
      if (!raw || raw === '[DONE]') return;
      const part = JSON.parse(raw);
      if (part.error) throw Error('视频生成连接返回错误，请核对任务记录。');
      const chunk = part.choices?.[0]?.delta?.content || part.choices?.[0]?.message?.content || part.url || '';
      text += chunk;
      const percent = chunk.match(/(\d{1,3})%/);
      if (percent) onProgress(percent[1]);
    };
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      const lines = (pending + value).split(/\r?\n/);
      pending = lines.pop();
      lines.forEach(consume);
    }
    consume(pending);
    return parse({content:text},c,id);
  }
  async function download(result,c) {
    if (result.blob) return result.blob;
    if (result.b64) return asFile('data:' + (result.mime || 'video/mp4') + ';base64,' + result.b64);
    if (result.url.startsWith('data:video/')) return asFile(result.url);
    const u = safeUrl(result.url);
    const r = connection(c);
    const same = u.origin === r.origin;
    // Browsers strip Authorization across origins, but custom API key headers must never follow redirects.
    const response = await send({url:u.href, headers:same ? headers(c,r) : {}, redirect:same && r.kind === 'native' ? 'error' : 'follow'});
    const blob = await response.blob();
    if (blob.type && !/^(video\/|application\/octet-stream)/.test(blob.type)) throw Error('下载地址未返回视频文件。');
    return blob;
  }
  root.VideoProviders = {connection,build,query,models,send,receive,download,parse};
})(globalThis);
