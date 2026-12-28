'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {labHub}=require('../../qa/hub.cjs');
const {prepare}=require('../../agent/hub-assets.cjs'),{webAssets}=require('../../edge-server.cjs');
const {context}=require('../../ops/oracle/desktop-main.cjs');
test('甲骨文 · 登录前和退出后拒绝组合资源，主页面的会话标识不参与压缩',async t=>{
  const a=await labHub(t);
  for(const type of ['css','js'])assert.equal((await a.raw('/hub/workspace.'+type)).code,401);
  await a.login();
  const main=await a.raw('/',{headers:{'accept-encoding':'gzip'}});
  const nonce=main.text.match(/name="jiepai-runtime" content="([a-f0-9]{64})"/)[1];
  assert.equal(main.headers['content-encoding'],undefined);
  for(const type of ['css','js']){
    const name='/hub/workspace.'+type;
    assert.ok(main.text.includes(name));
    const r=await a.raw(name);
    assert.equal(r.code,200);assert.equal(r.headers['cache-control'],'no-store');
    assert.ok(!r.text.includes(nonce)&&!r.text.includes(a.secret)&&!r.text.includes(a.cookie()));
    const no=await a.raw(name,{headers:{'accept-encoding':'gzip;q=0'}});
    assert.equal(no.headers['content-encoding'],undefined);
    assert.equal(no.text,r.text);
  }
  await a.auth('logout',{});
  assert.equal((await a.raw('/hub/workspace.js')).code,401);
});
test('甲骨文 · 资源组合保留顺序和原文，压缩包可还原，清单缺文件时停止',()=>{
  const bundle=prepare(webAssets);
  const from=f=>fs.readFileSync(path.resolve(__dirname,
    f==='xterm.js'?'../../node_modules/@xterm/xterm/lib':f==='xterm.css'?'../../node_modules/@xterm/xterm/css':'../../dist',f),'utf8');
  for(const [type,pattern] of [['js',/<script defer src="([\w-]+\.js)"><\/script>/g],['css',/<link rel="stylesheet" href="([\w-]+\.css)">/g]]){
    const rows=[...from('index.html').matchAll(pattern)].map(m=>from(m[1]));
    const text=rows.join(type==='js'?'\n;\n':'\n');
    const headers={};
    const res={setHeader:(k,v)=>{headers[k]=v;},writeHead(){return this;},end(bytes){
      assert.ok(bytes.length<Buffer.byteLength(text)/2);
      assert.equal(zlib.gunzipSync(bytes).toString('utf8'),text);
    }};
    assert.ok(bundle.serve({method:'GET',url:'/hub/workspace.'+type,headers:{'accept-encoding':'br, gzip'}},res));
    assert.equal(headers['Content-Encoding'],'gzip');
  }
  assert.throws(()=>prepare(new Map()));
});
test('桌面 · 任务选择严格限定类型，不接受附带命令、程序和路径',()=>{
  const id=crypto.randomUUID,fields={instance:id(),generation:id(),projectId:'p',hostId:id(),expectedRevision:1,
    digest:'b'.repeat(64),taskId:'t'};
  const read=d=>context(Buffer.from(JSON.stringify(d)).toString('base64'));
  const valid=read(fields);
  assert.equal(valid.host.revision,1);assert.equal(valid.scope.projectId,'p');
  for(const change of [{taskId:null},{taskId:[]},{projectId:''},{digest:'x'},{expectedRevision:1.1},
    {program:'ignored'},{cmd:'ignored'},{path:'ignored'}])assert.throws(()=>read({...fields,...change}));
});
