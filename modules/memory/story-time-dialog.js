(function () {
  'use strict';
  const story = window.StoryTime, engine = window.MemoryWorldTime;
  const byId = id => document.getElementById(id);
  const fieldIds = ['year','month','day','hour','minute'].map(k=>'custom-'+k+'-input');
  let active, saving = false;
  function choose(chat,rows,target,enabled) {
    const dialog = document.createElement('dialog');
    dialog.className = 'story-time-dialog';
    dialog.setAttribute('aria-labelledby','story-title');
    dialog.innerHTML = `<form>
      <header><h2 id="story-title">历史记录怎么处理？</h2><div data-role></div></header>
      <section>
        <p>保存后，新记录将使用${enabled?'这个角色的世界时间':'现实时间'}。<strong>未勾选的记录保留原来的时间，界面和发给 AI 的日期都不变。</strong></p>
        <p>比如世界时间是 1366 年，旧总结仍是 2026 年，AI 可能同时看到两个年份，算错时间间隔或写错剧情日期。</p>
        <div class="story-all"><strong>要转换的记录</strong><button type="button" data-all>全选</button><button type="button" data-none>全不选</button></div>
        <div data-groups></div>
        <p data-wallet hidden>只转换能确认属于这个角色的账单。旧账单无法确认归属时保持原样，余额和金额不变。</p>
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
    el('[data-role]').textContent = (chat.name || chat.originalName) + ' · ' + story.input(target).replace('T',' ');
    for (const [key,name] of Object.entries(story.categories)) {
      const count = rows.filter(r=>r.group===key).length;
      el('[data-groups]').insertAdjacentHTML('beforeend',`<label><input type="checkbox" name="group" value="${key}" ${count?'':'disabled'}> ${name}（${count}）</label>`);
    }
    const boxes = [...dialog.querySelectorAll('[name=group]')];
    const groups = ()=>boxes.filter(b=>b.checked).map(b=>b.value);
    let items, offset;
    function more() {
      for (const r of items.slice(offset,offset+40)) {
        const label = document.createElement('label');
        label.textContent = story.categories[r.group]+' · '+r.label+(r.manual?'（手动）':'')+' ｜ '+(r.dayOnly?story.day(r.date):story.input(r.date).replace('T',' '));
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
      f.base.disabled = !batch || !f.customBase.checked;
      f.base.required = !f.base.disabled;
      el('[data-save]').textContent = chosen.length ? '保存并转换' : '不转换，保存设置';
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
    form.onchange = event=>{ if (event.target.name && event.target!==f.base) render(); };
    render();
    (byId('phone-screen') || document.body).append(dialog);
    return new Promise(resolve=>{
      let result = null;
      dialog.onclose = ()=>{ dialog.remove(); resolve(result); };
      el('[data-cancel]').onclick = ()=>dialog.close();
      form.onsubmit = event=>{
        event.preventDefault();
        result = { groups:groups(), includeManual:f.manual.value==='include', dateMode:f.dateMode.value,
          individual:f.dateMode.value==='individual', timeMode:f.timeMode.value, base:f.base.disabled?'':f.base.value };
        dialog.close();
      };
      dialog.showModal();
    });
  }
  function refresh(chat) {
    if (!active || active.id!==chat.id) return;
    const clock = engine.clock(chat);
    const values = engine.parts(clock.time,clock.timeZone);
    byId('custom-time-toggle').checked = clock.enabled;
    byId('custom-time-settings-group').style.display = clock.enabled?'block':'none';
    fieldIds.forEach((id,i)=>byId(id).value=values[['year','month','day','hour','minute'][i]]);
    byId('custom-time-preview').textContent = clock.enabled ? engine.format(clock.time,clock.timeZone) : '请填写日期后点「应用时间」';
    byId('custom-time-rate').value = clock.rate;
    byId('custom-time-pause-btn').disabled = !clock.enabled;
    byId('custom-time-pause-btn').textContent = clock.paused?'继续世界时间':'暂停世界时间';
    byId('custom-time-pause-status').textContent = clock.enabled?(clock.paused?'已暂停':'运行中'):'尚未应用';
    byId('custom-time-rate-apply').disabled = !clock.enabled;
  }
  function mount(chat) {
    active = chat;
    refresh(chat);
  }
  async function save(action) {
    const chat = active;
    if (!chat || saving) return;
    saving = true;
    try {
      const clock = engine.clock(chat);
      const c = engine.config(chat);
      const real = Date.now();
      const rate = Number(byId('custom-time-rate').value);
      if (action!=='off' && (!Number.isFinite(rate) || rate<0)) throw Error('流逝倍率不能小于零');
      const next = {...c,inherit:chat.settings.memoryTime?.inherit!==false,clockMode:action==='off'?'real':'independent'};
      if (action!=='off') {
        const date = fieldIds.map((id,i)=>byId(id).value.padStart(i===0?4:2,'0'));
        if (action==="apply" && fieldIds.some(id=>!byId(id).value || !byId(id).checkValidity())) throw Error("请检查年份、月份、日期、小时和分钟");
        const anchorTime = action==='apply' ? engine.parseInput(date.slice(0,3).join('-')+'T'+date.slice(3).join(':'),clock.timeZone) : clock.time;
        const paused = action==='pause' ? !clock.paused : clock.paused;
        const pauseHistory = [...(c.clock?.pauseHistory || [])];
        if (clock.paused && !paused && c.clock?.pausedAt) pauseHistory.push({start:c.clock.pausedAt,end:real});
        next.clock = {anchorTime,anchorReal:real,timeZone:clock.timeZone,rate:action==='pause'?clock.rate:rate,
          paused,pausedAt:paused?(c.clock?.pausedAt || real):null,pauseHistory:pauseHistory.slice(-100)};
      }
      if (action==='pause') await engine.saveConfig(chat,next);
      else if (!await story.change(chat,next)) { refresh(chat); return; }
      window.MemoryWorldTimeUI.refreshAll(chat);
      refresh(chat);
      window.showToast?.('已保存这个角色的时间设置','success');
    } catch(error) {
      if (action!=='apply') refresh(chat);
      window.showToast?.(error.message,'error');
    } finally { saving = false; }
  }
  byId('custom-time-apply')?.addEventListener('click',()=>save('apply'));
  function toggle(on) {
    if (on) byId('custom-time-settings-group').style.display='block';
    else if (engine.clock(active).enabled) save('off');
    else refresh(active);
  }
  window.StoryTimeDialog = { choose, refresh, mount, save, toggle, get active(){return active;} };
})();
