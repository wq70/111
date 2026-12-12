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
    getItem:key=>storage.get(key) ?? null, setItem:(key,value)=>storage.set(key,value)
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
