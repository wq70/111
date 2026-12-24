(() => {
  'use strict';
  const vg = window.VideoGeneration, api = window.VideoProviders;
  const get = id => document.getElementById('vg-' + id);
  const make = (tag,text,cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  function bind(btn,fn,notice) {
    btn.addEventListener('click',async e => {
      e.stopPropagation();
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); }
      catch (err) { notice.textContent = vg.explain(err); }
      finally { btn.disabled = false; }
    });
  }
  function button(label,fn,notice,cls) {
    const btn = make('button',label,cls);
    btn.type = 'button';
    bind(btn,fn,notice);
    return btn;
  }
  function panel(title,html = '') {
    const dialog = make('dialog','','vg-dialog');
    const head = make('header');
    const body = make('div','','vg-form');
    const footer = make('footer','','vg-actions');
    const notice = make('small');
    notice.setAttribute('role','status');
    const close = () => dialog.close();
    head.append(make('strong',title),button('关闭',close,notice));
    body.innerHTML = html;
    dialog.append(head,body,notice,footer);
    document.body.append(dialog);
    dialog.addEventListener('close',() => dialog.remove(),{once:true});
    dialog.showModal();
    const find = name => body.querySelector('[name="' + name + '"]');
    return {body,notice,footer,close,find,dialog};
  }
  function setupCard(el,job) {
    el.replaceChildren();
    if (!job) return el.append(make('small','此设备没有对应的视频。'));
    const status = make('small');
    const actions = make('div','','vg-actions');
    const act = (name,fn) => actions.append(button(name,fn,status));
    if (job.status === 'done') {
      const play = make('video');
      play.controls = true;
      play.playsInline = true;
      play.preload = 'metadata';
      play.onerror = () => {status.textContent = '浏览器无法播放此格式，请下载查看。';};
      el.append(play);
      const source = async () => {
        const file = await db.generatedVideoFiles.get(job.id);
        if (!file?.data) throw Error('视频文件不在此设备上。');
        return file.data;
      };
      const load = () => source().then(data => { if (play.isConnected) play.src = data; })
        .catch(err => {status.textContent = err.message;});
      if (window.IntersectionObserver) {
        el.observer = new IntersectionObserver(entries => {
          if (entries.some(entry => entry.isIntersecting)) {
            el.observer.disconnect();
            load();
          }
        });
        el.observer.observe(play);
      } else load();
      act('下载',async () => {
        const a = make('a');
        a.href = await source();
        a.download = 'Veo-' + job.created + (a.href.startsWith('data:video/webm') ? '.webm' : '.mp4');
        a.click();
      });
      if (vg.enabled() && ['native','cloud','videos'].includes(api.connection(vg.config()).kind)) act('续写',async () => {
        const c = vg.config();
        const kind = api.connection(c).kind;
        if (!['native','cloud','videos'].includes(kind)) throw Error('当前接口没有通用的视频续写方式。');
        if (kind === 'videos' && (!job.remote || !job.route.startsWith(api.connection(c).create + '|')))
          throw Error('请使用生成原视频的站点和原任务编号。');
        await compose(job,kind === 'videos' ? [] : [await source()]);
      });
    } else {
      const num = parseFloat(job.progress);
      const progress = Number.isFinite(num) ? ' · ' + Math.max(0,Math.min(100,num)) + '%' : '';
      status.textContent = job.error || ({submitting:'正在提交',waiting:'正在生成',downloading:'正在保存到本机'}[job.status] || '等待处理') + progress;
    }
    act('提示词',() => {
      const view = panel('视频提示词');
      view.body.append(make('small',job.model),make('p',job.full));
    });
    if (job.status === 'paused') act('继续查询',() => vg.resume(job));
    if (['done','failed','paused'].includes(job.status)) {
      act(job.status === 'done' ? '重新生成' : '重新提交',() => compose(job));
    }
    el.append(actions,status);
  }
  class VideoCard extends HTMLElement {
    connectedCallback() {
      this.onclick = e => e.stopPropagation();
      this.onJob = e => { if (e.detail.id === this.dataset.id) this.show(e.detail); };
      window.addEventListener('vg-update',this.onJob);
      this.textContent = '读取视频…';
      db.generatedVideoJobs.get(this.dataset.id).then(job => {
        if (this.isConnected && !this.rendered) this.show(job);
      }).catch(() => {this.textContent = '无法读取视频。';});
    }
    show(job) {
      this.rendered = true;
      this.observer?.disconnect();
      setupCard(this,job);
    }
    disconnectedCallback() {
      this.rendered = false;
      this.observer?.disconnect();
      window.removeEventListener('vg-update',this.onJob);
    }
  }
  customElements.define('ephone-video',VideoCard);

  async function album() {
    const view = panel('视频相册');
    const entries = await db.generatedVideoJobs.orderBy('created').reverse().toArray();
    if (!entries.length) view.body.append(make('small','还没有视频。角色发来的视频和测试结果会保存在这里。'));
    const more = button('查看更多',showNext,view.notice);
    function showNext() {
      for (const job of entries.splice(0,12)) {
        const item = make('section','','vg-item');
        item.append(make('small',(job.name || '测试生成') + ' · ' + new Date(job.created).toLocaleString()));
        item.insertAdjacentHTML('beforeend',vg.card(job.id));
        view.body.append(item);
      }
      more.hidden = !entries.length;
    }
    view.footer.append(more);
    showNext();
  }
  async function compose(job,extendMedia) {
    if (!vg.enabled()) throw Error('请先启用并保存视频连接。');
    const p = await vg.preset(job?.actor);
    if (extendMedia) Object.assign(p,{mode:'extend',media:extendMedia,previous:job.remote,
      resolution:job.resolution || p.resolution,ratio:job.ratio || p.ratio,source:''});
    const view = panel(extendMedia ? '续写视频' : job ? '重新生成视频' : '测试生成',
      '<label>画面描述<textarea rows="5" name="description" placeholder="描述镜头中的人物、动作和声音"></textarea></label>');
    const route = vg.fingerprint(vg.config());
    const input = view.find('description');
    input.value = extendMedia ? '' : job?.description || '';
    view.body.append(make('small',api.connection(vg.config()).origin + ' · ' + vg.config().model + ' · ' + (extendMedia ? '续写会提交原视频或任务编号，并将新视频放入相册。' :
      '使用当前' + (job?.actor ? '角色或全局' : '全局') + '参数和所选素材。') + ' 本次提交可能产生费用。'));
    const action = button('确认生成',async () => {
      if (vg.fingerprint(vg.config()) !== route) throw Error('视频连接有变动，请重新打开。');
      const result = await vg.enqueue({params:p, description:input.value, id:extendMedia ? null : job?.id,
        name:job?.name || '测试生成',actor:job?.actor,chatId:job?.chatId});
      view.body.innerHTML = vg.card(result.id);
      view.notice.textContent = '可以关闭窗口，稍后在视频相册查看。';
      action.remove();
    },view.notice,'vg-primary');
    view.footer.append(action);
    input.focus();
  }

  async function params() {
    const v = panel('生成参数',`
      <label>应用范围<select name="scope"><option value="global">全局设置</option></select></label>
      <small name="binding"></small>
      <label>生成方式<select name="mode">
        <option value="text">文字生成视频</option><option value="image">图片生成视频</option>
        <option value="reference">参考图（最多三张）</option><option value="frames">首帧和尾帧</option>
        <option value="extend">续写本地视频</option>
      </select></label>
      <div name="media"></div>
      <div class="vg-grid">
        <label>视频比例<select name="ratio"><option>16:9</option><option>9:16</option></select></label>
        <label>时长（秒）<select name="seconds"><option>4</option><option>6</option><option>8</option></select></label>
        <label>画质<select name="resolution"><option>720p</option><option>1080p</option><option value="4k">4K</option></select></label>
        <label>声音<select name="audio"><option value="true">开启</option><option value="false">关闭</option></select></label>
      </div>
      <label>随机种子（控制随机变化）<input name="seed" inputmode="numeric" placeholder="留空随机"></label>
      <label>正面提示词<textarea name="positive" rows="2" placeholder="补充画面风格、人物特征等"></textarea></label>
      <label>负面提示词<textarea name="negative" rows="2" placeholder="希望避免的画面元素"></textarea></label>
      <small>模型支持的参数不同。原生兼容格式由服务商决定声音和随机种子。谷歌云参考图模式请选择 8 秒。视频续写的时长由平台决定。</small>
      <details><summary>管理参数预设</summary>
        <label>已存预设<select name="library"><option value="">选择预设</option></select></label>
        <label>预设名称<input name="title" maxlength="60"></label>
        <div class="vg-actions" name="buttons"></div>
      </details>`);
    const f = v.find, table = db.videoGenerationPresets;
    const people = new Map();
    for (const chat of Object.values(state.chats || {})) {
      if (chat.isOnlineFriend) continue;
      for (const person of chat.isGroup ? chat.members || [] : [chat]) {
        if (person.id != null) people.set('actor:' + person.id,person.name || person.originalName || String(person.id));
      }
    }
    for (const [id,name] of people) f('scope').add(new Option(name,id));
    const fields = Object.keys(vg.defaults).filter(k => k !== 'media');
    const settings = readConfig(), official = cloud(settings);
    const kind = official ? 'cloud' : (settings.format === 'auto'
      ? /\/v1beta\b/.test(settings.endpoint) ? 'native' : 'videos' : settings.format);
    f('mode').querySelector('[value="reference"]').disabled = official && settings.model.includes('lite');
    f('mode').querySelector('[value="extend"]').disabled = !['native','cloud'].includes(kind);
    f('resolution').querySelector('[value="4k"]').disabled = official && /-fast-|-lite-/.test(settings.model);
    f('audio').disabled = f('seed').disabled = kind === 'native';
    let media = [], selection = 0;
    function mediaFields() {
      const host = f('media'), mode = f('mode').value;
      if (mode === 'reference' && official) f('seconds').value = '8';
      f('seconds').disabled = (mode === 'reference' && official) || mode === 'extend';
      f('seconds').parentElement.hidden = mode === 'extend';
      host.replaceChildren();
      host.hidden = mode === 'text';
      if (host.hidden) return;
      const isVideo = mode === 'extend';
      const labels = mode === 'frames' ? ['首帧','尾帧'] : mode === 'reference' ? ['参考图 1','参考图 2','参考图 3'] : [isVideo ? '原视频（MP4）' : '起始图片'];
      host.append(make('small',isVideo ? '本地续写适用于谷歌云等支持视频输入的接口。视频兼容格式请从相册点“续写”。' : '角色发视频时会将已选素材发送给当前视频服务。'));
      labels.forEach((label,i) => {
        const row = make('label',label);
        const input = make('input');
        input.type = 'file';
        input.accept = isVideo ? 'video/mp4' : 'image/png,image/jpeg,image/webp';
        row.append(input);
        input.onchange = async () => {
          const file = input.files[0];
          if (!file) return;
          const version = selection;
          try {
            if (!input.accept.split(',').includes(file.type)) throw Error('请选择指定格式的文件。');
            const data = await vg.readFile(file);
            if (version !== selection) return;
            media[i] = data;
            mediaFields();
          } catch(e) { v.notice.textContent = vg.explain(e); }
        };
        if (media[i]) {
          const preview = make(isVideo ? 'video' : 'img');
          preview.src = media[i];
          if (isVideo) preview.controls = true;
          row.append(preview,button('移除',() => {media[i] = null; mediaFields();},v.notice));
        }
        host.append(row);
      });
    }
    f('mode').onchange = () => {selection++; media = []; mediaFields();};
    function fill(p) {
      selection++;
      for (const key of fields) f(key).value = String(p[key] ?? vg.defaults[key]);
      media = [...(p.media || [])];
      mediaFields();
    }
    function read() {
      const p = Object.fromEntries(fields.map(k => [k,f(k).value.trim()]));
      p.audio = p.audio === 'true';
      p.media = media.filter(Boolean);
      const c = readConfig();
      if (p.media.length) p.source = api.connection(c).origin;
      if (f('mode').selectedOptions[0]?.disabled || f('resolution').selectedOptions[0]?.disabled)
        throw Error('当前模型不支持所选生成方式或画质，请调整后保存。');
      if (c.key && c.model) vg.validate(p,c);
      else if (p.mode !== 'text') throw Error('请先填写并保存视频连接。');
      return p;
    }
    async function selectScope() {
      const scope = f('scope').value;
      const chosen = await table.get(scope);
      const p = chosen?.params || await vg.preset();
      if (scope !== f('scope').value) return;
      fill(p);
      f('binding').textContent = scope === 'global' ? '未单独设置的角色使用全局参数。' :
        chosen ? '该角色已单独设置。' : '当前跟随全局，保存后单独应用。';
      reset.hidden = scope === 'global' || !chosen;
      v.notice.textContent = '';
    }
    f('scope').onchange = selectScope;
    const reset = button('跟随全局',async () => {await table.delete(f('scope').value); await selectScope();},v.notice);
    const library = f('library');
    for (const item of await table.where('id').startsWith('named:').toArray()) library.add(new Option(item.id.slice(6),item.id));
    f('buttons').append(button('载入预设',async () => {
      const item = library.value && await table.get(library.value);
      if (!item) throw Error('请先选择预设。');
      fill(item.params);
      f('title').value = library.value.slice(6);
      v.notice.textContent = '已载入，点保存后应用到所选范围。';
    },v.notice),button('另存预设',async () => {
      const name = f('title').value.trim();
      if (!name) throw Error('请填写预设名称。');
      const id = 'named:' + name;
      if (await table.get(id)) throw Error('名称已存在，请换一个名称。');
      await table.add({id,params:read()});
      library.add(new Option(name,id));
      library.value = id;
      v.notice.textContent = '已存为预设，点保存后应用。';
    },v.notice));
    v.footer.append(reset,button('保存',async () => {
      await table.put({id:f('scope').value,params:read()});
      v.close();
      get('notice').textContent = '生成参数已保存。';
    },v.notice,'vg-primary'));
    await selectScope();
  }

  const mapping = {endpoint:'endpoint',model:'model',format:'format',key:'key',region:'region',
    project:'project',encoding:'encoding',modelsUrl:'model-url'};
  function readConfig() {
    const c = Object.fromEntries(Object.entries(mapping).map(([key,id]) => [key,get(id).value.trim()]));
    return {...c,enabled:get('enabled').checked,full:get('address').value === 'full'};
  }
  const cloud = c => c.format === 'cloud' || (c.format === 'auto' && !c.endpoint);
  const builtin = ['veo-3.1-generate-001','veo-3.1-fast-generate-001','veo-3.1-lite-generate-001'];
  function options(list) { get('models').replaceChildren(...list.map(m => new Option(m,m))); }
  function init() {
    if (!get('settings') || get('settings').dataset.ready) return;
    get('settings').dataset.ready = 'true';
    const saved = vg.config(), notice = get('notice');
    for (const [key,id] of Object.entries(mapping)) if (saved[key] != null) get(id).value = saved[key];
    get('enabled').checked = !!saved.enabled;
    get('address').value = saved.full ? 'full' : 'auto';
    let previous;
    function layout() {
      const c = readConfig(), official = cloud(c);
      let origin = '';
      try {origin = new URL(c.endpoint).origin;} catch {}
      const target = official ? 'cloud' : origin;
      if (previous !== target) {
        if (previous !== undefined && previous) get('key').value = '';
        options(official ? builtin : []);
        previous = target;
      }
      get('cloud').hidden = !official;
      get('advanced').hidden = official;
      get('key-label').textContent = official ? '谷歌云临时访问令牌' : 'API Key（视频服务密钥）';
      get('endpoint').disabled = c.format === 'cloud';
      get('details').hidden = !c.enabled;
    }
    layout();
    get('endpoint').oninput = layout;
    get('format').onchange = layout;
    get('enabled').onchange = async () => {
      layout();
      if (get('enabled').checked) notice.textContent = '填写后请点“保存连接”。';
      else {
        try { await vg.save({...vg.config(),enabled:false}); notice.textContent = '已关闭，不再提交新任务。'; }
        catch (e) {notice.textContent = vg.explain(e);}
      }
    };
    bind(get('list'),async () => {
      const c = readConfig(), list = cloud(c) ? builtin : await api.models(c);
      options(list);
      notice.textContent = cloud(c) ? '已列出谷歌云内置模型，实际权限以项目为准。' : '读到 ' + list.length + ' 个模型，可选择或手填。';
      get('model').focus();
    },notice);
    bind(get('save'),async () => {
      await vg.save(readConfig());
      notice.textContent = '视频连接已保存。拉取模型不会生成视频。';
    },notice);
    bind(get('params'),params,notice);
    bind(get('test'),() => {
      const c = readConfig();
      if (!vg.enabled() || vg.fingerprint(c) !== vg.fingerprint(vg.config()) || c.key !== vg.config().key || c.encoding !== vg.config().encoding)
        throw Error('请先保存当前视频连接。');
      return compose();
    },notice);
    bind(get('album'),album,notice);
    bind(get('gallery-entry'),album,notice);
    vg.recover().catch(e => {notice.textContent = vg.explain(e);});
  }
  function pendingConfig() {
    if (!get('settings')?.dataset.ready) return null;
    const current = readConfig(), saved = vg.config();
    if (!current.enabled || Object.keys(current).every(k => current[k] === saved[k])) return null;
    return current;
  }
  window.VideoGenerationUI = {init,readConfig,pendingConfig};
  if (window.__appInitCompleted) init();
  else window.addEventListener('ephone-video-ready',init,{once:true});
})();
