// Calendar dates are projected into local wall time for the existing date widgets.
// Message timestamps remain stable database keys, even for a frozen world clock.
(function () {
  'use strict';
  const engine = window.MemoryWorldTime;
  const pad = n => String(n).padStart(2, '0');
  const day = date => String(date.getFullYear()).padStart(4, '0') + '-' + pad(date.getMonth()+1) + '-' + pad(date.getDate());
  const time = date => [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':');
  const input = date => day(date) + 'T' + time(date);
  const resolve = chat => typeof chat === 'object' ? chat : window.state?.chats?.[chat];
  function now(chat, real = Date.now()) {
    const role = resolve(chat);
    if (!role) return new Date(real);
    const clock = engine.clock(role, real);
    return clock.enabled ? engine.localDate(clock.time, clock.timeZone) : new Date(real);
  }
  function stamp(chat, real = Date.now()) {
    const role = resolve(chat);
    return role && engine.clock(role, real).enabled ? { storyTime: now(role, real).getTime() } : {};
  }
  function transaction(chatId) {
    return chatId ? { chatId, ...stamp(chatId) } : {};
  }
  function message(m) {
    const snapshot = m?.memoryClock;
    if (snapshot?.displayWorld) return engine.localDate(snapshot.worldTime,snapshot.timeZone).getTime();
    return snapshot?.timeSource === 'world' && snapshot.linked
      ? engine.localDate(snapshot.worldTime, snapshot.timeZone).getTime() : m?.timestamp;
  }
  function promptStamp(m) {
    return m?.memoryClock?.displayWorld || m?.memoryClock?.timeSource === "world" ? input(new Date(message(m))).replace("T"," ") : m?.timestamp;
  }
  function parse(value) {
    if (!value) throw Error('请填写完整的日期和时间');
    const date = new Date(value.length === 10 ? value + 'T00:00:00' : value);
    if (!Number.isFinite(+date) || day(date) !== value.slice(0,10)) throw Error('日期无效，请检查年月日');
    return date;
  }
  // Use calendar days, avoiding an accidental one-day shift across daylight saving changes.
  function convert(value, source, target, options) {
    const old = new Date(value);
    const civil = d => Date.parse(input(d) + "Z") + d.getMilliseconds();
    const shifted = new Date(civil(target) + civil(old) - civil(source));
    const elapsed = new Date(shifted.toISOString().slice(0,-1));
    const result = new Date(+target);
    if (options.dateMode === 'elapsed') {
      const ordinal = d => Date.parse(day(d) + 'T00:00:00Z') / 86400000;
      result.setDate(result.getDate() + ordinal(old) - ordinal(source));
    }
    const clock = options.timeMode === 'elapsed' ? elapsed : options.timeMode === 'fixed' ? target : old;
    if (options.timeMode === 'elapsed' && options.dateMode === 'elapsed' && !options.dayOnly) return elapsed;
    result.setHours(clock.getHours(), clock.getMinutes(), clock.getSeconds(), clock.getMilliseconds());
    return result;
  }
  const categories = { messages:'聊天时间戳', summaries:'总结条目时间', body:'总结正文中的日期', todos:'待办', couple:'情侣空间', wallet:'钱包' };
  const spaceTypes = { Diaries:'日记', Album:'相册', Anniv:'纪念日', Checklist:'清单', Messages:'留言', Timeline:'时光轴',
    Moods:'心情', Letters:'信件', Garden:'花园', Locations:'地点', Sleep:'睡眠', Finance:'账本' };
  const asDate = value => typeof value === 'number' ? new Date(value) : new Date(/^\d{4}-\d\d-\d\d$/.test(value) ? value + 'T00:00:00' : value);
  function compactDate(code) {
    const full = code.length === 6 ? '20' + code : code;
    return asDate(full.slice(0,4) + '-' + full.slice(4,6) + '-' + full.slice(6));
  }
  function collect(chat, bills, stores) {
    const rows = [], finalize = [];
    const config = engine.config(chat);
    const zoneHere = engine.zone();
    function row(group, label, date, original, write, manual = false, dayOnly = false) {
      if (date == null || !Number.isFinite(+asDate(date))) return;
      rows.push({ group, label: String(label || categories[group]).slice(0,64), date:asDate(date),
        original: asDate(original ?? date), write, manual, dayOnly });
    }
    function field(group, label, obj, key, manual = false) {
      const value = obj[key];
      if (value == null || value === '') return;
      const dateOnly = typeof value === 'string' && value.length === 10;
      const original = obj.realDates?.[key] ?? value;
      row(group, label, value, original, (d, restore, custom) => {
        obj.realDates ??= {};
        obj.realDates[key] = original;
        obj[key] = restore ? original : typeof value === 'number' ? +d : dateOnly ? day(d) : value.endsWith('Z') ? d.toISOString() : input(d);
        if (custom) obj.storyManual = true;
      }, manual || obj.storyManual, dateOnly);
    }
    for (const m of chat.history || []) {
      const snap = m.memoryClock;
      row('messages', m.content || m.type, message(m), m.timestamp, (d, restore, custom, zone) => {
        const c = config;
        m.memoryClock = { timelineId:c.timelineId, timelineName:c.timelineName, ...snap, realTime:m.timestamp,
          linked:true, displayWorld:!restore, timeSource:restore ? 'real' : 'world', timeZone:restore ? zoneHere : zone,
          worldTime:restore ? m.timestamp : engine.fromLocalDate(d,zone), manual:custom,
          policy:{ explicitPriority:c.explicitPriority, undated:c.undated, ...snap?.policy, relativeBasis:'world' } };
      }, snap?.manual || m.timeEdited);
    }
    function recorded(item, group, label, manual = false) {
      row(group, label, item.storyTime ?? item.timestamp, item.timestamp, (d, restore, custom) => {
        if (restore) delete item.storyTime; else item.storyTime = +d;
        item.storyManual = custom;
      }, manual || item.storyManual || item.source === 'manual');
    }
    // Only replace explicit dates. Never send private history to a model to rewrite it.
    function textDates(item, key, label, manual) {
      const text = item[key];
      if (typeof text !== 'string') return;
      const dates = [];
      const pattern = /(?<!\d)(\d{4})(年|[-/.])(\d{1,2})(月|[-/.])(\d{1,2})(日?)(?!\d)/g;
      for (const match of text.matchAll(pattern)) {
        const [,y,a,m,b,d,suffix] = match;
        const iso = y + '-' + pad(m) + '-' + pad(d);
        if (!Number.isFinite(+asDate(iso)) || day(asDate(iso)) !== iso) continue;
        const backupKey = key + ':' + dates.length;
        const previous = item.originalTextDates?.[backupKey];
        const original = previous?.last === match[0] ? previous.original : match[0];
        const parts = original.match(/\d+/g);
        const slot = { index:match.index, before:match[0] };
        dates.push(slot);
        row('body', label || text.slice(Math.max(0,match.index-10),match.index+32), iso, parts[0]+'-'+pad(parts[1])+'-'+pad(parts[2]), (next,restore,custom) => {
          slot.after = restore ? original : day(next).slice(0,4) + a + String(next.getMonth()+1).padStart(m.length,'0') + b + String(next.getDate()).padStart(d.length,'0') + suffix;
          item.originalTextDates ??= {};
          if (restore) {
            delete item.originalTextDates[backupKey];
            if (!Object.keys(item.originalTextDates).length) delete item.originalTextDates;
          } else item.originalTextDates[backupKey] = { original, last:slot.after, manual:custom };
        }, manual || previous?.manual, true);
      }
      if (dates.length) finalize.push(() => {
        for (const slot of dates.reverse()) if (slot.after) item[key] = item[key].slice(0,slot.index) + slot.after + item[key].slice(slot.index+slot.before.length);
      });
    }
    for (const archive of [chat,...Object.values(chat.groupMemory?.members || {})]) {
      for (const m of archive.longTermMemory || []) {
        recorded(m,'summaries',m.content);
        textDates(m,'content',null,m.source === 'manual' || m.bodyEdited);
      }
      for (const f of archive.variableMemory?.fragments || []) {
        const manual = f.timeBasis === 'manual';
        for (const key of ['memoryTime','memoryTimeEnd','plannedTime']) {
          if (!Number.isFinite(f[key])) continue;
          const zone = f.memoryTimeZone || engine.zone();
          const value = engine.localDate(f[key],zone);
          const original = f.realDates?.[key] ?? +value;
          row('summaries',f.content,value,original,(d,restore,custom) => {
            f.realDates ??= {}; f.realDates[key] = original;
            f[key] = engine.fromLocalDate(d,zone);
            f.clockVersion = 1;
            f.timelineId ??= config.timelineId;
            f.memoryTimeZone = zone;
            f.timeSource = restore ? 'real' : 'world';
            if (custom) f.timeBasis = 'manual';
          },manual);
        }
        textDates(f,'content',null,manual);
      }
      if (archive.structuredMemory) structuredRows(archive.structuredMemory,row,textDates,finalize);
    }
    for (const t of chat.todoList || []) {
      if (!t.date) continue;
      const old = t.realDates || { date:t.date, time:t.time };
      const point = obj => obj.date + 'T' + (obj.time || '00:00');
      row('todos', t.content, point(t), point(old), (d,restore,custom) => {
        t.realDates = old;
        t.date = restore ? old.date : day(d);
        t.time = restore ? old.time : t.time || custom ? time(d).slice(0,5) : '';
        t.storyManual = custom;
      }, t.storyManual || t.creator === 'user', !t.time);
    }
    for (const bill of bills) recorded(bill,'wallet',bill.description);
    function visitSpace(obj,label) {
      if (!obj || typeof obj !== 'object') return;
      const title = label + ' ' + (obj.title || obj.content || obj.description || '');
      for (const key of ['createdAt','timestamp','doneAt','completedAt','date','sleepAt','wakeAt','time','startDate','endDate','customCreatedAt','readAt']) {
        if (typeof obj[key] === 'string' && !/^\d{4}-\d\d-\d\d/.test(obj[key])) continue;
        field('couple', title, obj, key, ['date','sleepAt','wakeAt','startDate','endDate','customCreatedAt'].includes(key));
      }
      for (const [key,value] of Object.entries(obj)) {
        if (key !== 'realDates' && value && typeof value === 'object') visitSpace(value,label);
      }
    }
    for (const store of stores) {
      const from = rows.length;
      visitSpace(store.roleData,store.label);
      for (let i=from;i<rows.length;i++) rows[i].store = store;
    }
    return { rows,finalize };
  }
  function structuredRows(mem,row,textDates,finalize) {
    const prior = mem._storyDates || {};
    const updated = {};
    const counts = new Map();
    function entry(text, write, group) {
      const key = JSON.stringify([group,text.replace(/[\[(]\d{6,8}[\])]/g,'')]);
      counts.set(key,(counts.get(key)||0)+1);
      const id = key + counts.get(key);
      const item = { text, originalTextDates:prior[id]?.body };
      const slots = [];
      for (const match of text.matchAll(/(?<=[\[(])(?:\d{8}|\d{6})(?=[\])])/g)) {
        const old = prior[id]?.dates?.[slots.length];
        const original = old?.last === match[0] ? old.original : match[0];
        const slot = { original, last:match[0], manual:old?.manual };
        slots.push(slot);
        row('summaries',text,compactDate(match[0]),compactDate(original),(d,restore,custom) => {
          slot.last = restore ? original : day(d).replaceAll('-','');
          slot.manual = custom;
        },old?.manual || mem._manualDates?.includes(match[0]),true);
      }
      textDates(item,'text',text,mem._manualDates?.some(code=>text.includes(code)));
      finalize.push(() => {
        let i = 0;
        const result = item.text.replace(/(?<=[\[(])(?:\d{8}|\d{6})(?=[\])])/g, () => slots[i++].last);
        write(result);
        if (slots.some(s=>s.original!==s.last || s.manual) || item.originalTextDates) {
          const newKey = JSON.stringify([group,result.replace(/[\[(]\d{6,8}[\])]/g,'')]);
          updated[newKey + id.slice(key.length)] = { dates:slots,body:item.originalTextDates };
        }
      });
    }
    for (const [k,v] of Object.entries(mem.facts || {})) entry(v,s=>mem.facts[k]=s,'fact'+k);
    for (const k of ['plans','emotions','decisions']) (mem[k] || []).forEach((v,i)=>entry(v,s=>mem[k][i]=s,k));
    if (mem.relationship) entry(mem.relationship,s=>mem.relationship=s,'relationship');
    for (const [k,list] of Object.entries(mem._custom || {})) list.forEach((v,i)=>entry(v,s=>list[i]=s,k));
    const events = {};
    const append = (key,s) => { events[key] = events[key] ? events[key]+'|'+s : s; };
    for (const [ym,list] of Object.entries(mem.events || {})) {
      for (const v of list.split('|')) {
        const match = v.match(/^\[(\d\d)\](.*)$/s);
        if (!match || !/^(?:\d{4}|\d{6})$/.test(ym)) { finalize.push(()=>append(ym,v)); continue; }
        entry('['+ym+match[1]+']'+match[2],s=>{
          const [,code,body] = s.match(/^\[(\d+)\](.*)$/s);
          append(code.slice(0,-2),'['+code.slice(-2)+']'+body);
        },'event');
      }
    }
    finalize.push(()=>{
      mem.events = events;
      if (Object.keys(updated).length) mem._storyDates = updated;
      else delete mem._storyDates;
    });
  }
  function spaces(id,cache) {
    const result = [];
    for (const [type,label] of Object.entries({Spaces:'建立空间',CustomOverrides:'手动纪念日',...spaceTypes})) {
      const key = 'couple'+type+(type==='Spaces'?'':'_'+id);
      // All roles in coupleSpaces must edit the same draft, then write it only once.
      if (!cache.has(key)) {
        const raw = localStorage.getItem(key);
        let data;
        try { data = JSON.parse(raw); } catch { continue; }
        if (!data || (type === "Spaces" && !Array.isArray(data))) continue;
        cache.set(key,{key,raw,data,label});
      }
      const store = cache.get(key);
      const roleData = type==='Spaces' ? store.data.filter(s=>s.charId===id) : store.data;
      result.push({...store,roleData});
    }
    return result;
  }
  function apply(plan, options, source, target, zone) {
    let count = 0;
    for (const r of plan.rows) {
      if (!options.groups.includes(r.group) || (r.manual && !options.includeManual)) continue;
      if (options.individual && !r.custom) continue;
      const restore = !r.custom && options.dateMode === 'restore';
      const d = r.custom ? parse(r.custom) : restore ? r.original : convert(r.date,source,target,{...options,dayOnly:r.dayOnly});
      if (!(d.getFullYear()>=1 && d.getFullYear()<=9999)) throw Error('有记录超出年份范围，请改用统一日期或逐条设置。');
      r.write(d,restore,!!r.custom,zone);
      if (r.store) r.store.changed = true;
      count++;
    }
    if (count && options.groups.some(g=>g==='summaries'||g==='body')) plan.finalize.forEach(fn=>fn());
    return count;
  }
  const keys = ['history','todoList','longTermMemory','structuredMemory','variableMemory','groupMemory'];
  const snapshot = chat => JSON.stringify(Object.fromEntries(keys.filter(k=>chat[k]).map(k=>[k,chat[k]])));
  // Older transactions may lack an owner. Require both a unique name and a matching chat record.
  function billOwner(bill) {
    if (bill.chatId != null) return bill.chatId;
    if (!bill.description) return;
    const matches = Object.values(window.state.chats).filter(role=>!role.isGroup && [role.name,role.originalName].some(name=>
      name && (['转账给-','亲属卡转账-给','收到转账-','转账退款-','红包-'].some(prefix=>bill.description===prefix+name) ||
        bill.description.startsWith('亲属卡消费-'+name+'-'))));
    if (matches.length!==1 || !matches[0].name) return;
    const chat = matches[0];
    const found = (chat.history || []).some(m=> Math.abs(m.timestamp-bill.timestamp)<60000 &&
      ((m.type==='transfer' && Number(m.amount)===Number(bill.amount)) ||
        (typeof m.content==='string' && m.content.includes('亲属卡消费了 ¥'+Number(bill.amount).toFixed(2)))));
    if (found) return chat.id;
  }
  const ownsBill = (bill,chat) => billOwner(bill) === chat.id;
  const followsGlobal = chat => engine.config(chat).clockMode === 'global';
  function clockState(chat) {
    const {clockMode,clock} = engine.config(chat);
    return JSON.stringify([clockMode,clock]);
  }
  function conversionPlans(candidates,shared) {
    const cache = new Map(), stores = new Map();
    const ids = new Set(candidates.map(item=>item.id));
    let ledger;
    async function loadBills() {
      const bills = await window.db.userTransactions.filter(b=>b.chatId==null || ids.has(b.chatId)).toArray();
      const byChat = new Map(candidates.map(item=>[item.id,[]]));
      for (const bill of bills) {
        byChat.get(billOwner(bill))?.push(bill);
      }
      return byChat;
    }
    async function rowsFor(chats) {
      const byChat = await (ledger ??= loadBills());
      return chats.flatMap(chat=>{
        if (!ids.has(chat.id)) throw Error('所选聊天已发生变化，请重新选择。');
        if (!cache.has(chat.id)) {
          engine.flush(chat);
          const before = snapshot(chat);
          const draft = structuredClone(Object.fromEntries(keys.filter(k=>chat[k]).map(k=>[k,chat[k]])));
          const bills = byChat.get(chat.id);
          const originals = new Map(bills.map(b=>[b.id,JSON.stringify(b)]));
          const spaceData = spaces(chat.id,stores);
          const plan = collect({...draft,settings:chat.settings},bills,spaceData);
          if (shared) for (const row of plan.rows) row.chat = chat;
          cache.set(chat.id,{chat,before,draft,bills,originals,stores:spaceData,plan});
        }
        return cache.get(chat.id).plan.rows;
      });
    }
    return {rowsFor,cache};
  }
  async function change(chat,next,{global,edit}={}) {
    const real = Date.now();
    const source = now(chat,real);
    const previous = clockState(chat);
    const beforeGlobal = JSON.stringify(engine.globalSnapshot());
    const future = {settings:{memoryTime:next}};
    const clock = global ? engine.globalClock(real) : engine.clock(future,real);
    const target = global ? engine.localDate(global.anchorTime ?? clock.time,clock.timeZone) : now(future,real);
    const followers = () => Object.values(window.state.chats).filter(followsGlobal);
    const chats = global ? followers() : [chat];
    if (!chats.includes(chat)) throw Error('时钟类型已改变，请重新打开设置。');
    const {rowsFor,cache} = conversionPlans(chats,!!global);
    const options = await window.StoryTimeDialog.choose(chat,global?[]:await rowsFor(chats),
      target,!!global || clock.enabled,global?{chats,rowsFor}:null);
    if (!options) return false;

    const selected = global ? (options.groups.length ? options.chatIds : []) : [chat.id];
    const plans = selected.map(id=>cache.get(id));
    if ((options.groups.length && !plans.length) || plans.some(p=>!p))
      throw Error('请重新选择要转换的聊天。');
    function verify() {
      if (previous!==clockState(chat) || window.state.chats[chat.id]!==chat ||
          ((global || followsGlobal(chat) || next?.clockMode==='global') &&
            JSON.stringify(engine.globalSnapshot())!==beforeGlobal)) throw Error('时钟刚刚有变化，请重新设置。');
      for (const p of plans) {
        if (window.state.chats[p.chat.id]!==p.chat || (global && !followsGlobal(p.chat)) || snapshot(p.chat)!==p.before)
          throw Error('聊天或记录刚刚有变化，请重新选择，避免覆盖新内容。');
      }
    }
    verify();
    const changed = new Map();
    const base = options.base ? parse(options.base) : target;
    for (const p of plans) {
      if (options.groups.length) apply(p.plan,options,source,base,clock.timeZone);
      for (const store of p.stores) if (store.changed) changed.set(store.key,store);
      p.fields = Object.fromEntries(Object.keys(p.draft)
        .filter(k=>JSON.stringify(p.draft[k])!==JSON.stringify(p.chat[k])).map(k=>[k,p.draft[k]]));
    }
    // Applying a rate should not count time spent in the dialog at the new rate.
    if (edit) {
      const savedAt = Date.now();
      if (edit==='rate') next.clock.anchorTime = engine.clock(chat,savedAt).time;
      next.clock.anchorReal = savedAt;
    }
    if (global) for (const item of chats) if (followsGlobal(item)) engine.flush(item);
    const written = [];
    let restoreClock;
    const save = async()=>{
      for (const p of plans) {
        if (!global) {
          const settings = {...chat.settings,memoryTime:next};
          await window.db.chats.put({...chat,settings,...p.fields});
        } else if (Object.keys(p.fields).length && !await window.db.chats.update(p.chat.id,p.fields)) {
          throw Error('所选聊天已不存在，请重新选择。');
        }
        if (options.groups.includes('wallet')) {
          for (const bill of p.bills) {
            if (p.originals.get(bill.id)===JSON.stringify(bill)) continue;
            const saved = await window.db.userTransactions.get(bill.id);
            if (p.originals.get(bill.id)!==JSON.stringify(saved)) throw Error('账单已经改变，请重试。');
            await window.db.userTransactions.update(bill.id,{chatId:p.chat.id,storyTime:bill.storyTime,storyManual:bill.storyManual});
          }
        }
      }
      verify();
      for (const s of changed.values()) {
        if (localStorage.getItem(s.key)!==s.raw) throw Error('情侣空间有新记录，请重新设置。');
        localStorage.setItem(s.key,JSON.stringify(s.data));
        written.push(s);
      }
      if (global) restoreClock = engine.saveGlobalClock(global);
    };
    try {
      if (plans.length) await window.db.transaction('rw',window.db.chats,window.db.userTransactions,save);
      else await save();
    } catch(error) {
      restoreClock?.();
      for (const s of written.reverse()) localStorage.setItem(s.key,s.raw);
      throw error;
    }
    if (!global) chat.settings.memoryTime = next;
    for (const p of plans) {
      Object.assign(p.chat,p.fields);
      engine.observe(p.chat);
      if (p.fields.history && window.state.activeChatId === p.chat.id) {
        window.renderChatInterface?.(p.chat.id,{preserveScroll:true}).catch(error=>console.warn("时间已保存，刷新聊天显示失败",error));
      }
    }
    for (const item of chats) {
      if (item.variableMemory) item.variableMemory._retrievalCache = { query:'',resultIds:[],timestamp:0,msgCount:0 };
    }
    return true;
  }
  const changeGlobal = (chat,global)=>change(chat,null,{global});
  window.StoryTime = { now, day, time, stamp, transaction, message, promptStamp, ownsBill, collect, convert, apply, change, changeGlobal, categories, input };
})();
