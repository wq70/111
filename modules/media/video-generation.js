/* Keep large files out of message history. Only the initial, interactive enqueue may POST a new job. */
(() => {
  'use strict';
  const api = window.VideoProviders;
  const active = new Set();
  const defaults = {mode:'text', ratio:'16:9', seconds:'8', resolution:'720p', audio:true,
    seed:'', positive:'', negative:'', media:[]};
  let token = '';
  const config = () => {
    const c = {...state.apiConfig?.videoGeneration};
    if (c.format === 'cloud' || (c.format === 'auto' && !c.endpoint)) c.key = token;
    return c;
  };
  const enabled = () => {
    const c = config();
    if (!c.enabled || !c.key || !c.model) return false;
    try { return Boolean(api.connection(c)); } catch { return false; }
  };
  const prompt = (chat, socialOnly = false, allowPost = true) => {
    if (!enabled() || chat.isOnlineFriend) return '';
    const actions = [];
    if (!socialOnly) actions.push('在聊天中可以根据情境主动发视频，也可以应用户要求拍视频。使用 {"type":"ai_video","prompt":"描述要生成的画面、动作、镜头和需要的声音或台词"}。');
    if (allowPost) actions.push('在允许发动态时，可以使用 {"type":"qzone_post","postType":"ai_video","content":"动态配文","prompt":"视频画面、动作和声音描述"}。');
    const lang = api.connection(config()).kind === 'cloud' ? '视频的 prompt 使用英文，保留台词的原语言。' : '';
    return '\n\n【视频生成】' + actions.join('') + lang + '结合角色设定写具体场景，遵守原有发言人身份和格式规则。不要编造视频网址。';
  };
  const readFile = file => new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error('素材读取失败。'));
    reader.readAsDataURL(file);
  });
  const fingerprint = c => api.connection(c).create + '|' + api.connection(c).kind + '|' + c.model;
  function storedConfig(c) {
    const cloud = c.format === 'cloud' || (!c.endpoint && c.format === 'auto');
    if (c.enabled) api.connection(c);
    return {...c,key:cloud ? '' : c.key};
  }
  function useSaved(c) {
    const cloud = c.format === 'cloud' || (!c.endpoint && c.format === 'auto');
    token = cloud ? c.key : '';
    if (c.enabled) return recover();
  }
  async function save(c) {
    const videoGeneration = storedConfig(c);
    const updated = await db.apiConfig.update('main',{videoGeneration});
    if (!updated) await db.apiConfig.put({...state.apiConfig, id:'main', videoGeneration});
    state.apiConfig.videoGeneration = videoGeneration;
    await useSaved(c);
  }
  async function preset(actor) {
    const table = db.videoGenerationPresets;
    const row = actor != null && await table.get('actor:' + actor) || await table.get('global');
    return {...defaults, ...row?.params};
  }
  function validate(p,c) {
    const count = p.media.length;
    if (p.seed !== '' && (!/^\d+$/.test(p.seed) || +p.seed > 4294967295)) throw Error('随机种子请填 0 到 4294967295 的整数，或留空。');
    if (p.mode === 'image' && count !== 1) throw Error('请选一张起始图片。');
    if (p.mode === 'frames' && count !== 2) throw Error('请依次选择首帧和尾帧。');
    if (p.mode === 'reference' && (!count || count > 3)) throw Error('请选择 1 至 3 张参考图。');
    if (p.mode === 'extend' && !count && !p.previous) throw Error('请先选择要续写的视频。');
    if (count && p.source && p.source !== api.connection(c).origin) throw Error('视频站点已更换。请检查预设并重新保存，确认允许向新站点发送素材。');
    if (api.connection(c).kind === 'cloud') {
      if (p.mode === 'reference' && p.seconds !== '8') throw Error('谷歌云参考图模式需要选择 8 秒。');
      if (p.mode === 'reference' && c.model.includes('lite')) throw Error('轻量版不支持参考图，请换用其他模型。');
      if (p.resolution === '4k' && /-fast-|-lite-/.test(c.model)) throw Error('此型号请选择 720p 或 1080p。');
    }
  }
  const announce = job => window.dispatchEvent(new CustomEvent('vg-update',{detail:job}));
  const sleep = ms => new Promise(ok => setTimeout(ok,ms));
  async function update(job,fields) {
    Object.assign(job,fields);
    await db.generatedVideoJobs.put(job);
    announce(job);
  }
  const explain = e => e instanceof TypeError || e.name === 'TimeoutError'
    ? '网络中断、站点不允许网页直连或请求超时。' : e.name === 'QuotaExceededError'
    ? '本机存储空间不足。' : e instanceof SyntaxError ? '服务返回的内容无法读取。' : e.message;
  async function run(job,c,initial) {
    if (active.has(job.id)) return;
    active.add(job.id);
    try {
      let request = initial;
      const end = Date.now() + 30 * 60 * 1000;
      while (Date.now() < end) {
        if (!request) {
          if (!job.remote) throw Error('未获得任务编号。');
          request = api.query(c,job.remote);
        }
        const res = await api.send(request, api.connection(c).kind === 'chat' ? 1200000 : 120000);
        const result = await api.receive(res,c,job.remote,v => announce({...job,progress:v}));
        if (result.id) job.remote = String(result.id);
        if (result.b64 || result.url || result.blob) {
          await update(job,{status:'downloading',progress:100});
          const blob = await api.download(result,c);
          if (!blob.size || (blob.type && !/^(video\/|application\/octet-stream)/.test(blob.type))) throw Error('服务商返回的视频为空或格式不正确。');
          const file = blob.type.startsWith('video/') ? blob : blob.slice(0,blob.size,'video/mp4');
          const data = await readFile(file);
          await db.generatedVideoFiles.put({id:job.id,created:job.created,data});
          await update(job,{status:'done',error:''});
          return;
        }
        await update(job,{status:'waiting',progress:result.progress,error:''});
        request = null;
        await sleep(5000);
      }
      throw Error('等待较久，可以稍后继续查询。');
    } catch (e) {
      const canQuery = job.remote && !e.terminal;
      const error = explain(e) + (!canQuery && !e.terminal ? ' 请先核对平台记录，重新提交可能再次扣费。' : '');
      try { await update(job,{status:canQuery ? 'paused' : 'failed',error}); }
      catch { announce({...job,status:'failed',error}); }
    } finally { active.delete(job.id); }
  }
  async function resume(job) {
    const c = config();
    if (!enabled() || fingerprint(c) !== job.route) throw Error('请先恢复原视频接口、模型及有效授权，再继续查询。');
    if (!job.remote || job.status === 'done') return;
    void run(job,c,null);
  }
  async function recover() {
    const list = await db.generatedVideoJobs.where('status').anyOf('submitting','waiting','downloading','paused').toArray();
    for (const job of list) {
      if (active.has(job.id)) continue;
      if (!job.remote) {
        if (job.status === 'downloading' && (await db.generatedVideoFiles.get(job.id))?.created === job.created) await update(job,{status:'done'});
        else await update(job,{status:'failed',error:'中断前未取得可查询的任务编号。请核对服务商记录，避免重复扣费。'});
      } else if (enabled() && fingerprint(config()) === job.route) await resume(job);
      else await update(job,{status:'paused',error:'请恢复原接口和授权后继续查询。'});
    }
  }
  async function enqueue({actor,name,description,params,id,chatId}) {
    const c = config();
    if (!enabled()) throw Error('请在模型设置里启用并保存视频连接。');
    if (typeof description !== 'string' || !description.trim()) throw Error('缺少视频画面描述。');
    const p = params || await preset(actor);
    if (!enabled() || fingerprint(c) !== fingerprint(config()) || config().key !== c.key)
      throw Error('视频接口已变化，请重新确认。');
    validate(p,c);
    const full = [description.trim(),p.positive].filter(Boolean).join('\n');
    const request = api.build(c,p,full,p.media,p.previous);
    const job = {id:id || crypto.randomUUID(),actor,name,description,full,chatId,
      route:fingerprint(c),model:c.model,created:Date.now(),status:'submitting',mode:p.mode,ratio:p.ratio,resolution:p.resolution};
    if (id) {
      if (active.has(id)) throw Error('视频仍在生成中。');
      const old = await db.generatedVideoJobs.get(id);
      if (old?.status === 'done') {
        // Preserve the previous take in the album, even if regeneration subsequently fails.
        const copyId = crypto.randomUUID();
        await db.transaction('rw',db.generatedVideoJobs,db.generatedVideoFiles, async () => {
          const file = await db.generatedVideoFiles.get(id);
          if (file) {
            await db.generatedVideoFiles.put({...file,id:copyId});
            await db.generatedVideoJobs.put({...old,id:copyId});
          }
          await db.generatedVideoJobs.put(job);
        });
      } else await db.generatedVideoJobs.put(job);
    } else await db.generatedVideoJobs.add(job);
    announce(job);
    void run(job,c,request);
    return job;
  }
  async function message(chat,action,base) {
    if (!enabled() || chat.isOnlineFriend || !action.prompt || typeof action.prompt !== 'string') return null;
    try {
      const job = await enqueue({actor:chat.isGroup ? base.senderId : chat.id,chatId:chat.id,
        name:base.senderName,description:action.prompt});
      return {...base,type:'ai_video',videoJob:job.id,content:'[视频] ' + action.prompt};
    } catch (e) {
      return {...base,type:'text',content:'[视频未提交] ' + explain(e)};
    }
  }
  async function post(chat,action,target) {
    const msg = await message(chat,action,{senderId:target.authorId,senderName:target.authorOriginalName});
    if (!msg) return false;
    if (msg.videoJob) target.videoJob = msg.videoJob;
    else { target.type = 'shuoshuo'; target.content = msg.content; }
    return true;
  }
  function card(id) {
    if (!/^[\da-f-]{36}$/i.test(id)) return '[视频文件不在本机]';
    return '<ephone-video data-id="' + id + '"></ephone-video>';
  }
  window.VideoGeneration = {enabled,config,save,storedConfig,useSaved,defaults,prompt,preset,validate,readFile,enqueue,message,post,card,resume,recover,fingerprint,explain};
})();
