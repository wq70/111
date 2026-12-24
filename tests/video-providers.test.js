const test = require('node:test');
const assert = require('node:assert/strict');
require('../modules/media/video-providers');
const api = global.VideoProviders;
const config = {key:'example', format:'auto',model:'veo-3.1-generate-001',endpoint:'https://videos.invalid'};
const cloud = {...config,endpoint:'',project:'example',region:'us-central1'};
const raw = {...config,endpoint:config.endpoint + '/v1beta'};
const params = {mode:'text',seconds:'8',resolution:'720p',ratio:'9:16',audio:true,negative:'noise',seed:'121'};
const pic = 'data:image/png;base64,QUJD';
const clip = 'data:video/mp4;base64,Rk9P';

test('谷歌云正式版、参考图和任务查询',async () => {
  const req = api.build(cloud,{...params,mode:'reference'},'walk',[pic,pic,pic]);
  const j = JSON.parse(req.body);
  assert.equal(req.headers.Authorization,'Bearer example');
  assert.equal(j.instances[0].referenceImages.length,3);
  assert.equal(j.instances[0].referenceImages[1].image.bytesBase64Encoded,'QUJD');
  assert.equal(j.parameters.seed,121);
  assert.equal(j.parameters.generateAudio,true);
  const id = api.connection(cloud).prefix + '/operations/example';
  const task = api.parse({name:id},cloud);
  const check = api.query(cloud,task.id);
  assert.match(check.url,/:fetchPredictOperation$/);
  assert.deepEqual(JSON.parse(check.body),{operationName:id});
  assert.throws(() => api.query(cloud,'other-project/operations/example'));
  const result = api.parse({done:true,response:{videos:[{bytesBase64Encoded:'Rk9P',mimeType:'video/mp4'}]}},cloud,id);
  assert.equal(await (await api.download(result,cloud)).text(),'FOO');
});
test('谷歌云首尾帧、图片和视频续写各自提交对应素材',() => {
  const instance = (mode,media) => JSON.parse(api.build(cloud,{...params,mode},'walk',media).body).instances[0];
  assert.equal(instance('image',[pic]).image.mimeType,'image/png');
  assert.equal(instance('frames',[pic,pic]).lastFrame.bytesBase64Encoded,'QUJD');
  assert.equal(instance('extend',[clip]).video.mimeType,'video/mp4');
});
test('原生兼容站点的创建、任务地址、内嵌结果及失败状态',() => {
  const req = api.build(raw,params,'test',[]);
  assert.equal(req.headers['x-goog-api-key'],'example');
  assert.equal(req.url,config.endpoint + '/v1beta/models/veo-3.1-generate-001:predictLongRunning');
  assert.equal(api.connection({...raw,endpoint:req.url}).create, req.url);
  const id = 'models/veo/operations/task';
  assert.equal(api.query(raw,id).url,raw.endpoint + '/' + id);
  assert.equal(api.parse({done:true,response:{generateVideoResponse:{generatedSamples:[{video:{uri:'https://result.invalid/f.mp4'}}]}}},raw,id).url,'https://result.invalid/f.mp4');
  assert.throws(() => api.parse({done:true,response:{raiMediaFilteredCount:1}},cloud,id),/服务商/);
});
test('视频兼容表单、JSON、下载和续写',() => {
  const req = api.build(config,{...params,mode:'image'},'test',[pic]);
  assert.equal(req.url,config.endpoint + '/v1/videos');
  assert.equal(req.body.get('size'),'720x1280');
  assert.equal(req.body.get('input_reference').type,'image/png');
  const json = api.build({...config,encoding:'json'},{...params,mode:'frames'},'test',[pic,pic]);
  assert.equal(JSON.parse(json.body).input_reference.length,2);
  assert.equal(api.parse({id:'x',status:'completed'},config).url,req.url + '/x/content');
  assert.equal(api.build(config,{...params,mode:'extend'},'test',[],'x').url,req.url + '/x/remix');
});
test('通用视频接口的嵌套编号、进度及视频网址',() => {
  const c = {...config,endpoint:config.endpoint + '/v1/video/create'};
  const req = api.build(c,params,'test',[]);
  assert.equal(req.url,c.endpoint);
  const status = api.parse({data:{task_id:'xyz',progress:32}},c);
  assert.equal(status.progress,32);
  assert.equal(api.query(c,status.id).url,config.endpoint + '/v1/video/query?id=xyz');
  assert.equal(api.parse({data:{status:'SUCCESS',result:{video_url:'https://cdn.invalid/1.mp4?a=2'}}},c,status.id).url,'https://cdn.invalid/1.mp4?a=2');
});
test('聊天格式接收分段进度与视频链接',async () => {
  const c = {...config,endpoint:config.endpoint + '/v1/chat/completions'};
  const req = api.build(c,params,'test',[]);
  assert.equal(JSON.parse(req.body).messages[0].content,'test');
  const parts = ['生成 46%', '[查看](https://cdn.invalid/', 'a.mp4)'];
  const data = parts.map(content => 'data: ' + JSON.stringify({choices:[{delta:{content}}]}) + '\n\n').join('') + 'data: [DONE]';
  const res = new Response(data,{headers:{'content-type':'text/event-stream'}});
  let progress;
  assert.equal((await api.receive(res,c,null,v => {progress = v;})).url,'https://cdn.invalid/a.mp4');
  assert.equal(progress,'46');
});
test('不向异站发送凭证，不因请求失败尝试另一次付费生成',async t => {
  const reqs = [];
  t.mock.method(global,'fetch',async (url,opts) => {
    reqs.push({url,opts});
    return new Response('video',{headers:{'content-type':'video/mp4'}});
  });
  await api.download({url:'https://cdn.invalid/1.mp4'},config);
  assert.deepEqual(reqs[0].opts.headers,{});
  await api.download({url:config.endpoint + '/v1/videos/test/content'},config);
  assert.equal(reqs[1].opts.headers.Authorization,'Bearer example');
  await assert.rejects(api.models({...config,modelsUrl:'https://cdn.invalid/list'}));
  assert.throws(() => api.connection({...config,endpoint:'http://other.invalid'}));
  assert.equal(reqs.length,2);
});
