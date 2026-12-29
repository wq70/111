const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../modules/rendering-rule-engine');
const targets = { views: ['ephone.chat', 'myphone.diary', 'cphone.chat'], origins: ['ai'], afterEdit: false };
const rule = { chatId: ['a'], isEnabled: true, regex: '原文', template: '替换', options: { targets } };
const run = (meta, r = rule, id = 'a') => engine.run('原文', [r], id, {rrView:'ephone.chat', rrOrigin:'ai', ...meta}).content;

test('来源按实际输入区分，空选、未知、外部和未选页面不处理', () => {
  assert.equal(run({role:'user'}), '替换');
  assert.equal(run({role:'assistant',rrOrigin:'user'}), '原文');
  assert.equal(run({rrView:'ephone.list'}), '原文');
  assert.equal(run({}, {...rule, options:{ targets:{ ...targets, origins:[] } }}), '原文');
  const both = {...rule, options:{targets:{...targets,origins:['user','ai']}}};
  for(const rrOrigin of ['external', '', undefined]) assert.equal(run({rrOrigin},both),'原文');
  assert.equal(run({rrOrigin:'user'},both),'替换');
});
test('单篇选择覆盖修改后开关，不覆盖内容来源、角色和界面', () => {
  const meta = {rrEdited:true,rrView:'myphone.diary'};
  assert.equal(run(meta),'原文');
  assert.equal(run({...meta,rrMode:'on'}),'替换');
  assert.equal(run({...meta,rrMode:'on',rrOrigin:'user'}),'原文');
  assert.equal(run({...meta,rrMode:'on'},rule,'b'),'原文');
  assert.equal(run({...meta,rrMode:'on',rrView:'cphone.diary'}),'原文');
  assert.equal(run({rrMode:'off'}),'原文');
});
test('临时聊天按所属角色匹配，旧规则不扩展', () => {
  const meta = {rrChatId:'a',rrView:'cphone.chat'};
  assert.equal(run(meta,rule,'temp_user_chat_mirror'),'替换');
  assert.equal(run(meta,{...rule,options:undefined},'temp_user_chat_mirror'),'原文');
  for(const options of [undefined,{action:'replace'}]) {
    const old = {...rule,options,chatId:'global'};
    assert.equal(run({rrOrigin:''},old),'替换');
    assert.equal(run({rrAdditional:true,rrView:'myphone.diary'},old),'原文');
  }
});
