'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {once}=require('node:events'),{DatabaseSync}=require('node:sqlite');
const {tmp}=require('../../qa/lab.cjs');
const Upstream=require('../../agent/opencode-upstream.cjs');
const key='synthetic-credential-only-12345';

async function loopback(t,handle){
  const server=http.createServer(handle);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
  return 'http://127.0.0.1:'+server.address().port;
}

test('OpenCode 上游 · 仅允许 HTTPS 或本机 HTTP，凭据仅经请求头发送',async t=>{
  const endpoint='https://provider.invalid/api/v1';
  assert.equal(Upstream.endpoint(endpoint+'/'),endpoint);
  for(const invalid of ['http://provider.invalid/v1','http://127.0.0.1.invalid/v1','http://192.0.2.1/v1',
    'https://user:pass@provider.invalid/v1',endpoint+'?key=test',endpoint+'#frag','file:///v1',endpoint+'/{env:VALUE}'])
    assert.throws(()=>Upstream.endpoint(invalid));
  const fake=t.mock.method(globalThis,'fetch',async()=>Response.json({data:[{id:'example'}]}));
  await assert.rejects(Upstream.list('demo',{endpoint:'http://provider.invalid/v1',key}));
  await assert.rejects(Upstream.list('demo',{endpoint,key:key+'\r\nInjected: header'}));
  assert.equal(fake.mock.callCount(),0);
  assert.deepEqual(await Upstream.list('demo',{endpoint,key}),['demo/example']);
  const [url,options]=fake.mock.calls[0].arguments;
  assert.equal(String(url),endpoint+'/models');
  assert.equal(options.method,'GET');assert.equal(options.body,undefined);
  assert.equal(options.redirect,'manual');assert.equal(options.credentials,'omit');
  assert.equal(new Headers(options.headers).get('authorization'),'Bearer '+key);
});

test('OpenCode 上游 · 重定向绝不携带账号继续访问，响应回显不能写入目录',async t=>{
  const requests=[];
  const root=await loopback(t,(req,res)=>{
    requests.push(req.url);
    if(req.url==='/redirect/models'){
      res.writeHead(307,{location:'/other/models'});return res.end();
    }
    res.end(JSON.stringify({models:[key,'prefix-'+key+'-suffix','name/'+key,
      'model-a','model-a','../bad','__proto__','bad#variant',{id:'model-b'}]}));
  });
  await assert.rejects(Upstream.list('demo',{endpoint:root+'/redirect',key}),{catalogWarning:'UPSTREAM_UNAVAILABLE'});
  assert.deepEqual(requests,['/redirect/models']);
  assert.deepEqual(await Upstream.list('demo',{endpoint:root+'/v1',key}),['demo/model-a','demo/model-b']);
});

test('OpenCode 上游 · 黑名单优先，过滤旧目录与无效模型，保留成功的独立供应商',async t=>{
  const root=await loopback(t,(req,res)=>{
    if(req.url==='/denied/models'){res.writeHead(403);return res.end(key);}
    res.end(JSON.stringify([{id:'allowed'},'hidden','unlisted',{id:'nested/model'},'allowed']));
  });
  const good={endpoint:root+'/v1',key,only:['nested/model','hidden','allowed'],except:['hidden']};
  const denied={endpoint:root+'/denied',key};
  const stale=['demo/removed','denied/removed','opencode/kept-free'];
  const fresh=await Upstream.discover({providers:{demo:good,denied}},stale);
  assert.deepEqual(fresh.catalog,['demo/allowed','demo/nested/model','opencode/kept-free']);
  assert.equal(fresh.catalogWarning,'UPSTREAM_AUTH');
  assert.ok(!JSON.stringify(fresh).includes(key));
  await assert.rejects(Upstream.discover({providers:{denied}},['denied/removed']),{catalogWarning:'UPSTREAM_AUTH'});
  await assert.rejects(Upstream.list('demo',{...good,only:['hidden']}),{catalogWarning:'UPSTREAM_EMPTY'});
});

test('OpenCode 上游 · 区分空目录、认证失败、异常格式、过大响应及取消',async t=>{
  let response;
  const root=await loopback(t,(_req,res)=>{res.writeHead(response.status);res.end(response.body);});
  for(const [status,body,code] of [
    [200,'{"data":[]}','UPSTREAM_EMPTY'],[200,'[]','UPSTREAM_EMPTY'],
    [401,key,'UPSTREAM_AUTH'],[503,key,'UPSTREAM_UNAVAILABLE'],
    [200,'','UPSTREAM_FORMAT'],[200,'{"error":"'+key+'"}','UPSTREAM_FORMAT'],
    [200,'{"data":{},"models":"bad"}','UPSTREAM_FORMAT'],[200,'{broken','UPSTREAM_FORMAT'],
    [200,'{"has_more":true,"data":[{"id":"first-page"}]}','UPSTREAM_FORMAT'],
    [200,JSON.stringify({data:['test'],extra:'a'.repeat(2*1024*1024)}),'UPSTREAM_FORMAT']
  ]){
    response={status,body};
    await assert.rejects(Upstream.list('demo',{endpoint:root,key}),error=>{
      assert.equal(error.catalogWarning,code);
      assert.ok(!String(error).includes(key)&&!JSON.stringify(error).includes(key));return true;
    });
  }
  await assert.rejects(Upstream.list('demo',{endpoint:root,key},AbortSignal.abort()),{reason:'CANCELLED'});
});

// All home, XDG and OpenCode paths below point into the disposable fixture.
function profile(t){
  const root=tmp(t),config=path.join(root,'config'),data=path.join(root,'data');
  const vars={HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
    XDG_CONFIG_HOME:config,XDG_DATA_HOME:data,OPENCODE_CONFIG:'',OPENCODE_CONFIG_DIR:''};
  for(const [name,value] of Object.entries(vars)){
    const before=process.env[name];
    process.env[name]=value;
    t.after(()=>{if(before===undefined)delete process.env[name];else process.env[name]=before;});
  }
  for(const base of [config,data])fs.mkdirSync(path.join(base,'opencode'),{recursive:true,mode:0o700});
  const write=(name,text)=>fs.writeFileSync(path.join(config,'opencode',name),text,{mode:0o600});
  write('opencode.json',JSON.stringify({provider:{demo:{npm:'@ai-sdk/openai-compatible',
    options:{baseURL:'https://provider.invalid/v1',apiKey:'file-value-only'},
    whitelist:['allowed','hidden'],blacklist:['hidden']}}}));
  const file=path.join(data,'opencode','opencode.db');
  const rows=(...values)=>{
    const db=new DatabaseSync(file);
    try{
      db.exec('CREATE TABLE IF NOT EXISTS credential (integration_id TEXT, active INTEGER, value TEXT); DELETE FROM credential;');
      const insert=db.prepare('INSERT INTO credential VALUES (?, ?, ?)');
      for(const row of values)insert.run(...row);
    }finally{db.close();}
    fs.chmodSync(file,0o600);
  };
  return {rows,write,file};
}
const credential=(value,id='demo',active=1)=>[id,active,JSON.stringify({type:'key',key:value})];

test('OpenCode 凭据 · 只读取同名有效凭据，优先于配置文件，换钥即生效且不改源库',t=>{
  const {rows,file}=profile(t);
  assert.equal(Upstream.personal().providers.demo.key,'file-value-only');
  assert.equal(fs.existsSync(file),false);
  rows(['other',1,'{unrelated'],['demo',0,'{inactive'],credential(key));
  const before=fs.readFileSync(file);
  const current=Upstream.personal();
  assert.equal(current.issue,false);
  assert.equal(current.providers.demo.key,key);
  assert.deepEqual(current.providers.demo.only,['allowed','hidden']);
  assert.deepEqual(current.providers.demo.except,['hidden']);
  assert.deepEqual(fs.readFileSync(file),before);
  rows(credential('rotated-test-key'));
  assert.equal(Upstream.personal().providers.demo.key,'rotated-test-key');
});

test('OpenCode 凭据 · 同名多条有效记录、错误格式或无效密钥不回退旧值',async t=>{
  const {rows}=profile(t);
  for(const records of [[credential(key),credential('other-active')],[['demo',1,'{broken']],
    [['demo',1,JSON.stringify({type:'oauth',key})]],[credential('')],[credential('invalid\nheader')]]){
    rows(...records);
    const current=Upstream.personal();
    assert.equal(current.issue,true);
    assert.equal(current.providers.demo,undefined);
    assert.deepEqual((await Upstream.discover(current,['demo/old','opencode/kept-free'])).catalog,['opencode/kept-free']);
  }
});

test('OpenCode 凭据 · 后置 JSONC 禁用同名供应商，不访问其凭据，也不保留旧配置',async t=>{
  const {rows,write}=profile(t);
  rows(credential(key),credential('conflicting-key'));
  write('opencode.jsonc','{\n // Disabled by the operator\n "disabled_providers": ["demo",],\n}');
  const current=Upstream.personal();
  assert.equal(current.providers.demo,undefined);
  assert.equal(current.issue,false);
  assert.deepEqual(await Upstream.discover(current,['demo/old','opencode/kept-free']),{catalog:['opencode/kept-free']});
});
