'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {projectHar}=require('../../dist/agent-api-shapes.js');
const {build}=require('../../qa/coop.cjs');
const origin='https://sample.test',path='/api/v1/items',url=origin+path;
const scope={origin,routes:[{verb:'POST',path}],fields:['count','ok','value'],people:['gamma']};
const sample=(method='POST',target=url)=>({request:{url:target,method,headers:[{name:'Authorization',value:'SYNTHETIC_UNUSED'}],
  postData:{mimeType:'application/json',text:JSON.stringify({count:4272,ignore:'private example',value:{s:'SENSITIVE_DEMO'}})}},
  response:{status:201,content:{mimeType:'application/json',text:'{"ok":true,"email":"x@example.test"}'}}});
const grant=(a,changes={},revision=0)=>({...a.s,revision,confirmed:true,expires:Date.now()+60000,rules:{...scope,...changes}});
const rows=[[0,'POST',201,[[0,2],[2,6]],[[1,1]]]];
test('V8-06 · 原始 HAR 在本地只取明确许可的匿名结构，排除域、路径、方法、值、动态字段与重定向流量',()=>{
  const har={log:{entries:[sample('POST',url+'?ignored=private'),sample('GET'),sample('POST',url+'/'),sample('POST',origin+'/raw/..'+path),
    sample('POST','https://sample.test.evil.invalid'+path),sample('POST','https://name@sample.test'+path),sample('POST','https://sample.test:444'+path),
    sample('POST',origin+'/api/v1/%69tems'),{...sample(),_webSocketMessages:[{}]},null]}};
  assert.deepEqual(projectHar(har,scope),{rows,skipped:{outside:3,path:4,invalid:2}});
  assert.throws(()=>projectHar({log:{entries:[sample('GET')]}},scope),/没有符合/);
  assert.throws(()=>projectHar({log:{entries:Array(201).fill(sample())}},scope),/200/);
});
test('V8-06 · 未配置、未授权、禁止字段与超出范围均阻断，许可撤回后不能复用旧预览',async t=>{
  const a=await build(t);
  const status=await a.call('/api-shapes'+a.query);
  assert.equal(status.configured,false);assert.equal(status.config.active,false);
  const f={...a.s,revision:1,rows};
  await a.call('/api-shapes/preview',f,409);
  for(const extra of [{fields:['userToken']},{origin:origin+path},{origin:'http://sample.test'},{origin:'file:///'},
    {routes:[{verb:'POST',path:'/items/*'}]},{fields:['__proto__']},{routes:[{verb:'POST',path:'/v1/login?password=sensitive'}]}])
    await a.call('/api-shapes/grant',grant(a,extra),[400,422]);
  await a.call('/api-shapes/grant',grant(a));
  for(const packet of [[0,'GET',200,[],[]],[1,'POST',201,[],[]],[0,'POST',201,[[0,'actual value']],[]],[0,'POST',201,[],[[3,0]]],
    [0,'POST',201,[],[],{}],[0,'POST',201,[{field:'count',value:123}],[]]])await a.call('/api-shapes/preview',{...f,rows:[packet]},400);
  await a.call('/api-shapes/preview',{...f,log:{}},400);
  const {proof}=await a.call('/api-shapes/preview',f);
  const confirm={...f,requestId:randomUUID(),proof,confirmed:true};
  await a.call('/api-shapes/analyze',{...confirm,rows:[[0,'POST',201,[],[]]]},409);
  await a.call('/api-shapes/analyze',confirm,503);
  await a.call('/api-shapes/revoke',{...a.s,revision:1,confirmed:true});
  await a.call('/api-shapes/analyze',confirm,409);
  assert.equal((await a.call('/api-shapes'+a.query)).items.length,0);
});
test('V8-06 · 工具限定席位、授权项目和修订，席位不能开通或替换授权，旧预览不能交给别人签署',async t=>{
  const a=await build(t),g=await a.seat('gamma'),e=await a.seat('echo');
  await a.call('/api-shapes/grant',grant(a),403,g);
  await a.call('/api-shapes/grant',grant(a));
  const f={...a.s,revision:1,rows};
  await a.call('/api-shapes/preview',f,403,e);
  await a.call('/api-shapes/preview',{...f,projectId:'second'},403,g);
  await a.call('/api-shapes/preview',{...f,projectId:'second'},409);
  const {proof}=await a.call('/api-shapes/preview',f,200,g);
  await a.call('/api-shapes/analyze',{...f,proof,requestId:randomUUID(),confirmed:true},409);
  await a.call('/api-shapes/grant',grant(a,{},1));
  await a.call('/api-shapes/preview',f,409,g);
  await a.call('/api-shapes/revoke',{...a.s,revision:2,confirmed:true},403,g);
});
