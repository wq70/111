const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function fixture() {
  const storage = new Map();
  const chat = {id:'a',name:'甲',settings:{},history:[]};
  const other = {id:'b',name:'乙',settings:{},history:[]};
  const window = {state:{chats:{a:chat,b:other}}};
  const context = vm.createContext({window, structuredClone,localStorage:{
    getItem:key=>storage.get(key) ?? null, setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)
  }});
  for(const name of ['world-memory-time','story-time']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../modules/memory/'+name+'.js'),'utf8'),context);
  }
  const story = window.StoryTime;
  const zone = window.MemoryWorldTime.zone();
  const date = value=>new Date(value);
  const real = date('2026-12-12T16:15:10'), world = date('1366-05-10T09:25:30');
  function change(groups,options={},source=real,target=world) {
    return story.apply(story.collect(chat,[],[]),{groups,dateMode:'elapsed',timeMode:'keep',...options},source,target,zone);
  }
  return {chat,other,storage,window,story,zone,date,real,world,change};
}

test('批量基准可统一日期、保留或推算时分秒，也能回到原值',()=>{
  const {chat,date,real,world,story,change}=fixture();
  const original=+date('2026-12-11T15:10:00');
  chat.history.push({timestamp:original,content:'前一天'});
  const stamp=()=>story.input(new Date(story.message(chat.history[0])));
  change(['messages']);
  assert.equal(stamp(),'1366-05-09T15:10:00');
  change(['messages'],{dateMode:'fixed',timeMode:'fixed'},world,date('1500-08-01T12:00:00'));
  assert.equal(stamp(),'1500-08-01T12:00:00');
  change(['messages'],{dateMode:'restore'},world,real);
  assert.equal(story.message(chat.history[0]),original);
  change(['messages'],{timeMode:'elapsed'});
  assert.equal(stamp(),'1366-05-09T08:20:20');
  assert.equal(chat.history[0].timestamp,original);
});

test('结构化的月、日、正文分开转换，跨世纪还原包含旧六位日期的条目',()=>{
  const {chat,change,real,world}=fixture();
  const mem = chat.structuredMemory = {events:{2612:'[11]见面|[12]散步'},facts:{行程:'于2026年12月11日见面(261211)'},plans:['看海(20261212)']};
  const before=structuredClone(mem);
  change(['summaries']);
  assert.equal(mem.events['136605'],'[09]见面|[10]散步');
  assert.equal(mem.facts.行程,'于2026年12月11日见面(13660509)');
  assert.equal(mem.plans[0],'看海(13660510)');
  change(['body']);
  assert.equal(mem.facts.行程,'于1366年05月09日见面(13660509)');
  change(['summaries','body'],{dateMode:'restore'},world,real);
  assert.deepEqual(JSON.parse(JSON.stringify(mem)),before);
});

test('不选或只选某类时保留其他记录，手动项需要明确选择',()=>{
  const {chat,story,change,real,world}=fixture();
  const manual = {timestamp:+real,source:'manual',content:'2026-12-12 见面，2026/12/13 散步'};
  chat.longTermMemory=[manual];
  chat.todoList=[{creator:'user',date:'2026-12-11',time:'13:30'}];
  const before=JSON.stringify(chat);
  change([]);
  change(['summaries','body','todos']);
  assert.equal(JSON.stringify(chat),before);
  change(['body'],{includeManual:true});
  assert.equal(manual.content,'1366-05-10 见面，1366/05/11 散步');
  assert.equal(manual.storyTime,undefined);
  assert.equal(chat.todoList[0].date,'2026-12-11');
  change(['body'],{dateMode:'restore',includeManual:true},world,real);
  assert.equal(manual.content,'2026-12-12 见面，2026/12/13 散步');
  const plan=story.collect(chat,[],[]);
  plan.rows.find(r=>r.group==='todos').custom='1410-02-12T08:35:00';
  story.apply(plan,{individual:true,groups:['todos'],includeManual:true},real,world);
  assert.equal(chat.todoList[0].date,'1410-02-12');
  assert.equal(chat.todoList[0].time,'08:35');
});

test('旧账单仅接受唯一角色和聊天证据同时匹配，不能用当前打开的角色推断',()=>{
  const {chat,other,real,story}=fixture();
  const bill={timestamp:+real,amount:22,description:'转账给-甲'};
  assert.equal(story.ownsBill(bill,chat),false);
  chat.history.push({timestamp:+real+500,type:'transfer',amount:22});
  assert.equal(story.ownsBill(bill,chat),true);
  assert.equal(story.ownsBill(bill,other),false);
  other.name='甲';
  assert.equal(story.ownsBill(bill,chat),false);
  assert.equal(story.ownsBill({...bill,chatId:'a'},chat),true);
  assert.equal(story.ownsBill({...bill,chatId:'b'},chat),false);
});

test('写入中断时同步撤回已经写入的情侣记录，保持原聊天数据',async()=>{
  const {window,storage,chat,real,world,story,zone}=fixture();
  const original=JSON.stringify([{timestamp:+real}]);
  storage.set('coupleDiaries_a',original);
  storage.set('coupleDiaries_b',original);
  window.db={userTransactions:{filter:()=>({toArray:async()=>[]})},chats:{put:async()=>{}},
    transaction:async(mode,chats,bills,fn)=>{await fn();assert.notEqual(storage.get('coupleDiaries_a'),original);throw Error('写入失败');}};
  window.StoryTimeDialog={choose:async()=>({groups:['couple'],dateMode:'fixed',timeMode:'fixed'})};
  await assert.rejects(story.change(chat,{clockMode:'independent',clock:{anchorReal:Date.now(),anchorTime:+world,timeZone:zone,rate:0}}),/写入失败/);
  assert.equal(storage.get('coupleDiaries_a'),original);
  assert.equal(storage.get('coupleDiaries_b'),original);
  assert.equal(chat.settings.memoryTime,undefined);
});

function globalFixture() {
  const f = fixture();
  const {window,chat,other,real,world,storage,story} = f;
  const engine = window.MemoryWorldTime;
  const isolated = window.state.chats.c = {id:'c',name:'丙',settings:{memoryTime:{clockMode:'real'}},history:[]};
  const own = window.state.chats.d = {id:'d',name:'丁',settings:{memoryTime:{clockMode:'independent',
    clock:{anchorTime:+real,anchorReal:Date.now(),rate:1,paused:true}}},history:[]};
  other.settings.memoryTime = {inherit:false,clockMode:'global',linked:false,clock:{anchorTime:147}};
  const settings = JSON.stringify([chat.settings,other.settings,isolated.settings,own.settings]);
  const all = [chat,other,isolated,own];
  for (const item of all) item.history.push({timestamp:+real,content:item.name});
  const spaces = all.map(item=>({charId:item.id,createdAt:+real}));
  storage.set('coupleSpaces',JSON.stringify(spaces));
  const ledger = all.map(item=>({id:item.id,chatId:item.id,amount:17,timestamp:+real}));
  const writes = new Map();
  window.db = {
    userTransactions:{
      filter:fn=>({toArray:async()=>structuredClone(ledger.filter(fn))}),
      get:async id=>ledger.find(b=>b.id===id),
      update:async (id,patch)=>Object.assign(ledger.find(b=>b.id===id),patch)
    },
    chats:{update:async(id,fields)=>{writes.set(id,fields);return 1;}},
    transaction:async(mode,chats,bills,fn)=>fn()
  };
  const update = {anchorTime:+world,rate:0,paused:false};
  const save = ()=>story.changeGlobal(chat,update);
  window.StoryTimeDialog = {choose:async(_chat,_rows,_target,_enabled,shared)=>{
    assert.deepEqual(Array.from(shared.chats,c=>c.id),['a','b']);
    await shared.rowsFor([chat]);
    const rows = await shared.rowsFor(shared.chats);
    assert.equal(rows.filter(row=>row.group==='couple').length,2);
    return {groups:['messages','couple','wallet'],dateMode:'fixed',timeMode:'fixed',chatIds:['a','b']};
  }};
  return {...f,engine,isolated,own,ledger,writes,settings,save,all};
}

test('全局时钟只写一份，多角色共用的情侣空间和账单逐项转换，保留原有独立设置',async()=>{
  const {engine,storage,story,ledger,writes,settings,save,all,real,world} = globalFixture();
  assert.equal(await save(),true);
  assert.equal(engine.globalClock().time,+world);
  assert.deepEqual([...writes.keys()],['a','b']);
  assert.equal(JSON.stringify(all.map(c=>c.settings)),settings);
  const spaces = JSON.parse(storage.get('coupleSpaces'));
  all.forEach((item,index)=>{
    const expected = index<2 ? +world : +real;
    assert.equal(spaces[index].createdAt,expected);
    assert.equal(ledger[index].storyTime??ledger[index].timestamp,expected);
    assert.equal(ledger[index].amount,17);
    assert.equal(story.message(item.history[0]),expected);
    assert.equal(item.history[0].timestamp,+real);
  });
});

test('取消全局设置和直接保存新时钟均不读取其他聊天的历史和账单',async()=>{
  const {window,engine,storage,save,all} = globalFixture();
  const histories = JSON.stringify(all);
  const initial = [...storage];
  window.db.userTransactions.filter=()=>{ throw Error('不应读取账单'); };
  window.db.transaction=()=>{ throw Error('不应保存聊天'); };
  window.StoryTimeDialog.choose=async()=>null;
  assert.equal(await save(),false);
  assert.deepEqual([...storage],initial);
  window.StoryTimeDialog.choose=async()=>({groups:[],chatIds:[]});
  assert.equal(await save(),true);
  assert.equal(engine.globalClock().enabled,true);
  assert.equal(JSON.stringify(all),histories);
});

test('多角色一起保存时中断，恢复原全局暂停状态、倍率、情侣空间和聊天记录',async()=>{
  const {window,engine,storage,save,all,real,world} = globalFixture();
  engine.saveGlobalClock({anchorTime:+real,rate:3,paused:true});
  const histories = JSON.stringify(all);
  const initial = Object.fromEntries(storage);
  window.db.transaction=async(mode,chats,bills,fn)=>{
    await fn();
    assert.equal(engine.globalClock().time,+world);
    assert.notEqual(storage.get('coupleSpaces'),initial.coupleSpaces);
    throw Error('模拟提交失败');
  };
  await assert.rejects(save(),/模拟提交失败/);
  assert.deepEqual(Object.fromEntries(storage),initial);
  assert.equal(JSON.stringify(all),histories);
});

test('选择历史期间有新消息、时钟变化或聊天退出全局时，阻止旧选择覆盖新内容',async()=>{
  for (const kind of ['message','clock','mode']) {
    const {window,other,engine,storage,save,writes} = globalFixture();
    const choose = window.StoryTimeDialog.choose;
    const before = storage.get('coupleSpaces');
    window.StoryTimeDialog.choose=async(...args)=>{
      const options=await choose(...args);
      if (kind==='message') other.history.push({timestamp:Date.now(),content:'新消息'});
      if (kind==='clock') engine.saveGlobalClock({rate:4,paused:true});
      if (kind==='mode') other.settings.memoryTime.clockMode='real';
      return options;
    };
    await assert.rejects(save(),/变化/);
    assert.equal(writes.size,0);
    assert.equal(storage.get('coupleSpaces'),before);
    if (kind==='clock') assert.equal(engine.globalClock().rate,4);
  }
});
