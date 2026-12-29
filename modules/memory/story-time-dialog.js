(function () {
  'use strict';
  const story = window.StoryTime, engine = window.MemoryWorldTime;
  const byId = id => document.getElementById(id);
  let saving = false;
  const nameOf = chat => (chat.isGroup?'群聊 · ':'') + (chat.name || chat.originalName || chat.id);
  function choose(chat,rows,target,enabled,shared) {
    const dialog = document.createElement('dialog');
    dialog.className = 'story-time-dialog';
    dialog.setAttribute('aria-labelledby','story-title');
    dialog.innerHTML = `<form>
      <header><h2 id="story-title">历史记录怎么处理？</h2><div data-role></div></header>
      <section>
        <p>${shared?'所有跟随全局时钟的角色和群聊都会同步新时间。下面的选择只影响历史记录。':'保存后，本聊天将使用'+(enabled?'世界时间':'现实时间')+'。'}<strong>未勾选的记录保留原来的时间，界面和发给 AI 的日期都不变。</strong></p>
        <p>比如世界时间是 1366 年，旧总结仍是 2026 年，AI 可能同时看到两个年份，算错时间间隔或写错剧情日期。</p>
        ${shared?`<label>历史记录转换范围
          <select name="scope">
            <option value="none">不转换任何历史记录</option>
            <option value="current">只转换当前聊天</option>
            <option value="all">所有跟随全局时钟的聊天</option>
            <option value="custom">自己勾选角色和群聊</option>
          </select>
        </label><div data-chats hidden></div><p data-selection role="status"></p>`:''}
        <div data-categories>
          <div class="story-all"><strong>要转换的记录</strong><button type="button" data-all>全选</button><button type="button" data-none>全不选</button></div>
          <div data-groups></div>
        </div>
        <p data-wallet hidden>只转换能确认属于所选聊天的账单。旧账单无法确认归属时保持原样，余额和金额不变。</p>
        <div data-controls hidden>
          <label data-manual hidden>手动改过或可能手填的日期怎么处理？
            <select name="manual"><option value="">请选择</option><option value="keep">保留原样</option><option value="include">一起转换</option></select>
          </label>
          <label>日期处理<select name="dateMode">
            ${enabled?'':'<option value="restore">恢复实际记录时间或转换前的原日期</option>'}
            <option value="elapsed">自然流逝，保留日期间隔</option>
            <option value="fixed">统一到同一天</option>
            <option value="individual">逐条自定义，只改填写的记录</option>
          </select></label>
          <div data-batch>
            <label>时分秒<select name="timeMode"><option value="keep">沿用原来的时分秒</option><option value="elapsed">按时间间隔自然流逝</option><option value="fixed">统一到基准时刻</option></select></label>
            <label><input type="checkbox" name="customBase"> 自定义整批记录的基准时间</label>
            <input aria-label="基准时间" type="datetime-local" step="1" name="base" value="${story.input(target)}" hidden>
          </div>
          <details><summary>逐条自定义</summary><p>单独填写的时间优先。只记录日期的条目只改年月日。</p><div data-items></div>
          <button type="button" data-more>显示更多</button></details>
        </div>
      </section>
      <footer><button type="button" data-cancel>取消</button><button type="submit" data-save>不转换，保存设置</button></footer>
    </form>`;
    const el = s=>dialog.querySelector(s);
    const form = el('form'), f = form.elements;
    el('[data-role]').textContent = (shared?'全局世界时钟':nameOf(chat)) + ' · ' + story.input(target).replace('T',' ');
    for (const [key,name] of Object.entries(story.categories)) {
      el('[data-groups]').insertAdjacentHTML('beforeend',`<label><input type="checkbox" name="group" value="${key}"> ${name}（<span></span>）</label>`);
    }
    const boxes = [...dialog.querySelectorAll('[name=group]')];
    const groups = ()=>boxes.filter(b=>b.checked).map(b=>b.value);
    function updateCounts() {
      for (const box of boxes) {
        const count = rows.filter(row=>row.group===box.value).length;
        box.disabled = !count;
        box.checked = false;
        box.nextElementSibling.textContent = count;
      }
      el('[data-categories]').hidden = !!shared && !rows.length;
    }
    let chosenChats = [], loading = false, revision = 0;
    if (shared) {
      for (const item of shared.chats) {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.name = 'chat';
        checkbox.value = item.id;
        label.append(checkbox,nameOf(item)+(item===chat?'（当前聊天）':''));
        el('[data-chats]').append(label);
      }
    }
    async function selectScope() {
      const current = ++revision;
      const scope = f.scope.value;
      el('[data-chats]').hidden = scope!=='custom';
      const selected = new Set([...dialog.querySelectorAll('[name=chat]:checked')].map(b=>b.value));
      chosenChats = scope==='current'?[chat]:scope==='all'?shared.chats:
        scope==='custom'?shared.chats.filter(item=>selected.has(String(item.id))):[];
      const status = el('[data-selection]');
      loading = chosenChats.length>0;
      rows = [];
      f.manual.value = '';
      updateCounts();
      render();
      status.textContent = loading?'正在读取所选聊天的历史记录…':scope==='custom'?'请勾选要转换的聊天。':'';
      if (!loading) return;
      try {
        const result = await shared.rowsFor(chosenChats);
        if (current!==revision || !dialog.open) return;
        rows = result;
        status.textContent = rows.length ? '已选 '+chosenChats.length+' 个聊天，请勾选要转换的记录。':'所选聊天没有可转换的记录。';
        loading = false;
        updateCounts();
        render();
      } catch (error) {
        if (current===revision) status.textContent = '读取失败，请重新选择。'+error.message;
      }
    }
    let items, offset;
    function more() {
      for (const r of items.slice(offset,offset+40)) {
        const label = document.createElement('label');
        label.textContent = (r.chat?nameOf(r.chat)+' · ':'')+story.categories[r.group]+' · '+r.label+(r.manual?'（手动）':'')+' ｜ '+(r.dayOnly?story.day(r.date):story.input(r.date).replace('T',' '));
        const field = document.createElement('input');
        field.type = r.dayOnly ? 'date' : 'datetime-local';
        field.step = '1';
        field.value = r.custom || '';
        field.oninput = ()=>{r.custom=field.value;};
        label.append(field);
        el('[data-items]').append(label);
      }
      offset += 40;
      el('[data-more]').hidden = offset >= items.length;
    }
    function render() {
      const chosen = groups();
      const selected = rows.filter(r=>chosen.includes(r.group));
      const manual = selected.some(r=>r.manual);
      el('[data-controls]').hidden = !chosen.length;
      el('[data-wallet]').hidden = !chosen.includes('wallet');
      el('[data-manual]').hidden = !manual;
      f.manual.required = manual;
      const mode = f.dateMode.value;
      const batch = ['elapsed','fixed'].includes(mode);
      el('[data-batch]').hidden = !batch;
      f.base.hidden = !f.customBase.checked;
      f.base.disabled = !chosen.length || !batch || !f.customBase.checked;
      f.base.required = !f.base.disabled;
      el('[data-save]').textContent = chosen.length ? '保存并转换' : '不转换，保存设置';
      el('[data-save]').disabled = loading || (shared && f.scope.value==='custom' && !chosenChats.length);
      if (mode==='individual') el('details').open = true;
      items = selected.filter(r=>!r.manual || f.manual.value==='include');
      offset = 0;
      el('[data-items]').replaceChildren();
      if (el('details').open) more();
    }
    el('details').ontoggle = ()=>{ if (el('details').open && !offset) more(); };
    el('[data-more]').onclick = more;
    el('[data-all]').onclick = ()=>{ boxes.forEach(b=>b.checked=!b.disabled); render(); };
    el('[data-none]').onclick = ()=>{ boxes.forEach(b=>b.checked=false); render(); };
    form.onchange = event=>{
      if (['scope','chat'].includes(event.target.name)) selectScope();
      else if (event.target.name && event.target!==f.base) render();
    };
    updateCounts();
    render();
    (byId('phone-screen') || document.body).append(dialog);
    return new Promise(resolve=>{
      let result = null;
      dialog.onclose = ()=>{ dialog.remove(); resolve(result); };
      el('[data-cancel]').onclick = ()=>dialog.close();
      form.onsubmit = event=>{
        event.preventDefault();
        if (el('[data-save]').disabled) return;
        result = { chatIds:chosenChats.map(item=>item.id), groups:groups(), includeManual:f.manual.value==='include', dateMode:f.dateMode.value,
          individual:f.dateMode.value==='individual', timeMode:f.timeMode.value, base:f.base.disabled?'':f.base.value };
        dialog.close();
      };
      dialog.showModal();
    });
  }
  function refresh(root,chat,previewOnly=false) {
    const editor = root.querySelector('.story-clock');
    if (!editor) return;
    const el = selector=>editor.querySelector(selector);
    const clock = engine.clock(chat);
    el('[data-clock-preview]').textContent = engine.format(clock.time,clock.timeZone);
    if (previewOnly) return;
    const mode = engine.config(chat).clockMode;
    el('[data-clock-mode]').value = mode;
    el('[data-clock-scope]').textContent = {
      real:'本聊天跟随设备的现实时间，不影响其他聊天。',
      global:'修改会同步到所有使用全局世界时钟的角色和群聊。' +
        (clock.enabled ? '' : '尚未设置，当前使用现实时间。填写日期后点「应用时间」。'),
      independent:'修改只影响本聊天。'
    }[mode];
    el('[data-clock-controls]').hidden = el('[data-clock-actions]').hidden = mode === 'real';
    el('[data-clock-zone-row]').hidden = mode !== 'independent';
    el('[data-clock-zone]').value = clock.timeZone;
    const values = engine.parts(clock.time,clock.timeZone);
    editor.querySelectorAll('[data-part]').forEach(input=>input.value=values[input.dataset.part]);
    el('[data-clock-rate]').value = clock.rate;
    el('[data-clock-action="pause"]').disabled = !clock.enabled;
    el('[data-clock-action="pause"]').textContent = clock.paused?'继续世界时间':'暂停世界时间';
    el('[data-clock-status]').textContent = clock.enabled?(clock.paused?'已暂停':'运行中'):'尚未应用';
    el('[data-clock-action="rate"]').disabled = !clock.enabled;
  }
  async function save(editor, chat, action) {
    const el = s=>editor.querySelector(s);
    const real = Date.now();
    const clock = engine.clock(chat,real);
    const c = engine.config(chat);
    const next = {...c,inherit:chat.settings.memoryTime?.inherit!==false};
    if (action === 'mode') {
      next.clockMode = el('[data-clock-mode]').value;
      if (next.clockMode === c.clockMode) return false;
      if (next.clockMode === 'independent' && !next.clock) {
        next.clock = {anchorTime:clock.time,anchorReal:real,rate:clock.rate,timeZone:clock.timeZone,
          paused:clock.paused,pausedAt:clock.paused?real:null,pauseHistory:[]};
      }
      // Joining a clock changes only this chat. It never edits the shared time.
      return story.change(chat,next);
    }
    if (c.clockMode==='real' || el('[data-clock-mode]').value!==c.clockMode ||
        (!clock.enabled && action!=='apply')) return false;
    const rateField = el('[data-clock-rate]');
    const rate = action==='pause' ? clock.rate : Number(rateField.value);
    if (action!=='pause' && (!rateField.checkValidity() || !Number.isFinite(rate) || rate<0))
      throw Error('请填写大于或等于 0 的流逝倍率');
    let anchorTime, timeZone = clock.timeZone;
    if (action==='apply') {
      const fields = [...editor.querySelectorAll('[data-part]')];
      if (fields.some(field=>!field.checkValidity())) throw Error('请检查年份、月份、日期、小时和分钟');
      const date = fields.map((field,i)=>String(Number(field.value)).padStart(i===0?4:2,'0'));
      if (c.clockMode==='independent') timeZone = engine.zone(el('[data-clock-zone]').value.trim());
      anchorTime = engine.parseInput(date.slice(0,3).join('-')+'T'+date.slice(3).join(':'),timeZone);
    }
    const paused = action==='pause' ? !clock.paused : clock.paused;
    if (c.clockMode==='global') {
      if (action!=='pause') return story.changeGlobal(chat,{anchorTime,rate,paused});
      for (const item of Object.values(window.state.chats)) {
        if (engine.config(item).clockMode === 'global') engine.flush(item);
      }
      engine.saveGlobalClock({rate,paused});
      return true;
    }
    const pauseHistory = [...(c.clock?.pauseHistory || [])];
    if (clock.paused && !paused && c.clock?.pausedAt) pauseHistory.push({start:c.clock.pausedAt,end:real});
    next.clock = {anchorTime:anchorTime ?? clock.time,anchorReal:real,timeZone,rate,paused,
      pausedAt:paused?(c.clock?.pausedAt || real):null,pauseHistory:pauseHistory.slice(-100)};
    if (action!=='pause') return story.change(chat,next,{edit:action});
    await engine.saveConfig(chat,next);
    return true;
  }
  function bind(root,chat) {
    const editor = byId('world-clock-editor').content.firstElementChild.cloneNode(true);
    if (root.closest('#memory-time-settings-host')) root.prepend(editor);
    else {
      editor.querySelectorAll('[id]').forEach(field=>field.removeAttribute('id'));
      root.querySelector('[data-memory-time-advanced]').prepend(editor);
    }
    async function run(action) {
      if (saving) { refresh(root,chat); return; }
      saving = true;
      editor.inert = true;
      try {
        if (window.state.chats[chat.id] !== chat) throw Error('请重新打开聊天设置');
        const saved = await save(editor,chat,action);
        window.MemoryWorldTimeUI.refreshAll();
        if (saved) window.showToast?.(action!=='mode' && engine.config(chat).clockMode==='global'
          ? '已更新全局世界时钟' : '已保存本聊天的时间设置','success');
      } catch(error) {
        if (action!=='apply') refresh(root,chat);
        window.showToast?.(error.message,'error');
      } finally { saving = false; editor.inert = false; }
    }
    editor.querySelector('[data-clock-mode]').addEventListener('change',()=>run('mode'));
    editor.querySelectorAll('[data-clock-action]').forEach(btn=>btn.addEventListener('click',()=>run(btn.dataset.clockAction)));
  }
  window.StoryTimeDialog = { choose, refresh, bind };
})();
