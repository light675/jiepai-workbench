'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const https=require('node:https');
const {createHash}=require('node:crypto');
const {labHub}=require('../../qa/hub.cjs');
const {migrations}=require('../../agent/database.cjs');
const {client,ORIGIN}=require('../../ops/oracle/client.cjs');

// Keep the production origin fixed. Redirect the test's transport only to the
// throwaway hub and leaf on the same loopback IP, never to a desktop session.
function localTransport(t,hub,legacy=false){
  const request=https.request,calls=[];
  t.mock.method(https,'request',function(url,options,respond){
    assert.ok(url.startsWith(ORIGIN+'/'));
    assert.equal(options.rejectUnauthorized,true);
    assert.equal(options.minVersion,'TLSv1.2');
    assert.equal(typeof options.checkServerIdentity,'function');
    const path=url.slice(ORIGIN.length);
    calls.push(path);
    const headers={...options.headers,origin:hub.origin};
    if(legacy)delete headers['x-jiepai-bootstrap'];
    return request(hub.origin+path,{...options,headers},respond);
  });
  return calls;
}

test('甲骨文连接 · 仅通过同源认证后返回桌面握手，登录页、拒绝和普通会话均无额外信息',async t=>{
  const a=await labHub(t),header={'x-jiepai-bootstrap':'1'};
  const page=await a.raw('/',{headers:header});
  assert.doesNotMatch(page.text,/jiepai-runtime|desktop|nonce/);
  const auth=(secret,code,opt={})=>a.auth('login',{secret},code,{...header,...opt});
  for(const item of [await auth('0'.repeat(64),401),await auth(a.secret,403,{origin:'https://wrong.invalid'}),
    await auth(a.secret,403,{'x-jiepai-auth':'0'})]){
    assert.equal(item.headers['set-cookie'],undefined);
    assert.ok(!item.body.desktop&&!item.body.nonce);
  }
  assert.equal((await a.login()).body.desktop,undefined);
  assert.equal((await a.call('/health')).nonce,undefined);
  await a.auth('logout',{});
});

for(const legacy of [false,true])test('甲骨文连接 · '+(legacy?'旧主控兼容原先三次请求':'新主控一次请求完成登录、握手和健康检查')+'，注销后不可复用',async t=>{
  const a=await labHub(t);
  const calls=localTransport(t,a,legacy),c=client(a.tls.ca);
  try{
    const login=await c.login(a.secret,true);
    const health=login.health||await c.api('/health');
    assert.deepEqual(calls,legacy?['/hub/login','/','/api/agent/health']:['/hub/login']);
    if(legacy)assert.equal(login.assets,undefined);
    else{
      const expected=[];
      for(const route of ['/hub/workspace.js','/hub/workspace.css','/data.js']){
        const asset=await c.request(route);
        assert.equal(asset.headers['content-encoding'],undefined);
        expected.push(createHash('sha256').update(asset.text,'utf8').digest('hex'));
      }
      assert.deepEqual(login.assets,expected);
    }
    assert.equal(health.ready,true);
    assert.equal(health.hub,true);
    assert.equal(health.version,migrations.length);
    assert.deepEqual(await c.api('/health'),health);
    assert.ok(c.sessionCookie().startsWith('__Host-jp-'));
  }finally{await c.logout();}
  assert.equal(c.sessionCookie(),'');
  await assert.rejects(c.api('/health'),{code:'LOGIN'});
  await c.logout();
});

test('甲骨文连接 · 静态资源摘要缺失或格式异常时仍可认证并从网络读取原资源',async t=>{
  const assets=require('../../agent/hub-assets.cjs'),prepare=assets.prepare;
  let bundle;
  t.mock.method(assets,'prepare',list=>(bundle=prepare(list)));
  const a=await labHub(t),calls=localTransport(t,a);
  const [js,css,data]=bundle.digests;
  for(const bad of [undefined,null,js,[js,css],[js,css,data,js],[js,null,data],[js,[css],data],
    [js,'A'.repeat(64),data],[js,css,data.slice(1)],[js+'\n',css,data]]){
    bundle.digests=bad;
    const c=client(a.tls.ca);
    calls.length=0;
    try{
      const login=await c.login(a.secret,true);
      assert.equal(login.assets,undefined);
      assert.equal(login.health.ready,true);
      assert.deepEqual(calls,['/hub/login']);
      assert.equal(createHash('sha256').update((await c.request('/data.js')).text).digest('hex'),data);
      assert.deepEqual(await c.api('/health'),login.health);
    }finally{await c.logout();}
  }
});

test('甲骨文连接 · 明确返回的损坏握手不可降级，不会重复提交登录',async t=>{
  const a=await labHub(t),c=client(a.tls.ca);
  const calls=localTransport(t,a);
  t.mock.method(a.hub().runtime,'desktopBootstrap',()=>({health:{ready:true,hub:true,version:migrations.length},nonce:'broken'}));
  try{
    await assert.rejects(c.login(a.secret,true),{code:'BAD_BOOTSTRAP'});
    assert.deepEqual(calls,['/hub/login']);
    await assert.rejects(c.api('/health'),{code:'RELOAD'});
  }finally{await c.logout();}
});

test('甲骨文连接 · 可信凭据不能发送给另一张回环证书',async t=>{
  const a=await labHub(t),b=await labHub(t);
  const c=client(a.tls.ca),calls=localTransport(t,b);
  let requests=0;
  b.hub().server.on('request',()=>{requests++;});
  try{
    await assert.rejects(c.login(a.secret,true),e=>['CERTIFICATE_MISMATCH','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(e.code));
    assert.equal(requests,0);
    assert.deepEqual(calls,['/hub/login']);
    assert.equal(c.sessionCookie(),'');
  }finally{await c.logout();}
});
