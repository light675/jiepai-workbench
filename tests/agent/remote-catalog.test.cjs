'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {once}=require('node:events');
const {labHub,until}=require('../../qa/hub.cjs');
const {fixture,driver}=require('../../qa/real-lab.cjs');
const CLI=require('../../agent/cli.cjs'),N=require('../../agent/node-worker.cjs');
const W=require('../../agent/node-wire.cjs'),Peer=require('../../agent/crew-peer.cjs');
const Probes=require('../../agent/remote-probes.cjs');

test('OpenCode 配对工作端 · 更换专用账号后重新 GET /v1/models，无需重连、重启或手填模型',async t=>{
  const a=await labHub(t,{dispatch:true});
  await a.login();
  const requests=[];
  const upstream=http.createServer((req,res)=>{
    requests.push([req.method,req.url]);
    const count=({'Bearer isolated-first':10,'Bearer isolated-next':27})[req.headers.authorization];
    if(!count){res.writeHead(401);return res.end('private upstream diagnostic');}
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({data:Array.from({length:count},(_,i)=>({id:'model-'+i}))}));
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  t.after(()=>new Promise(done=>{upstream.close(done);upstream.closeAllConnections();}));
  const d=a.prepare('隔离目录工作端'),profileFile=path.join(d.dir,'private.json');
  const endpoint='http://127.0.0.1:'+upstream.address().port+'/v1';
  const rotate=key=>fs.writeFileSync(profileFile,JSON.stringify({providers:{
    isolated:{endpoint,key,models:['stale-item']}
  }}),{mode:0o600});
  rotate('isolated-first');
  const resource={...fixture('opencode'),mode:'read',terms:'role',model:'@role',binaryHash:'a'.repeat(64),profileFile};
  d.cfg.adapters=[{name:'test',id:'opencode',grade:'B',type:'opencode',timeout:resource.timeoutSec,resource}];
  fs.writeFileSync(d.config,JSON.stringify(d.cfg),{mode:0o600});
  // Exercise the actual CLI probe with a test executable. Only the external
  // binary is substituted. The HTTP listener above is the sole model source.
  const cli=driver();
  t.mock.method(cli,'start',()=>assert.fail('不得执行推理'));
  t.mock.method(CLI,'cli',()=>cli);
  const link=a.hold(await N.start(d.config,(await a.invite()).code));
  await a.act(await until(async()=>{const p=await a.node(d.id);return p?.canApprove&&p;}),'approve');
  await until(()=>link.online()&&a.node(d.id).then(x=>x.live));
  const session=a.store().network.clients.get(d.id);
  const id=(await a.call('/global-team')).scans[0].id;
  assert.deepEqual(requests,[]);
  const scan=async expectedRevision=>{
    const data=await a.call('/global-team/scan',{expectedRevision,confirmed:true,selected:[id]});
    const node=await a.node(d.id),item=data.scans[0];
    assert.equal(item.id,id);
    assert.deepEqual(node.capabilities.adapters[0].catalog,item.catalog);
    assert.doesNotMatch(JSON.stringify([node,data]),/isolated-(first|next|invalid)|private upstream diagnostic|stale-item|127\.0\.0\.1:/);
    assert.equal(a.store().network.clients.get(d.id),session);
    return item;
  };
  assert.equal((await scan(0)).catalog.length,10);
  rotate('isolated-next');
  const expanded=await scan(1);
  assert.equal(expanded.catalog.length,27);
  assert.ok(expanded.catalog.includes('isolated/model-26'));
  rotate('isolated-invalid');
  const denied=await scan(2);
  assert.deepEqual(denied.catalog,[]);
  assert.match(denied.reason,/验证|认证|API Key/);
  rotate('isolated-first');
  assert.equal((await scan(3)).catalog.length,10);
  assert.deepEqual(requests,Array.from({length:4},()=>['GET','/v1/models']));
  assert.equal(cli.start.mock.callCount(),0);
});

test('OpenCode 工作端 · 同一 TLS 会话内刷新、撤下旧模型、失败清空、恢复，全程不启动推理',async t=>{
  const a=await labHub(t,{dispatch:true});
  await a.login();
  const d=a.prepare('隔离目录工作端');
  const resource={...fixture('opencode'),mode:'read',terms:'role',model:'@role',binaryHash:'a'.repeat(64),
    alias:'isolated account',provider:'opencode'};
  const tool={name:'test opencode',id:'opencode',grade:'B',type:'opencode',timeout:resource.timeoutSec,resource};
  d.cfg.adapters=[tool];
  fs.writeFileSync(d.config,JSON.stringify(d.cfg),{mode:0o600});
  // The real paired worker, hub, transport and capability store stay in use.
  // Substitute only the account boundary to avoid a developer's credentials.
  let next,probes=0,starts=0;
  t.mock.method(CLI,'cli',()=>({
    async probe(){
      probes++;
      if(next instanceof Error)throw next;
      return {version:'1.2.3',...next};
    },
    start(){starts++;assert.fail('扫描不允许发起推理');}
  }));
  const link=a.hold(await N.start(d.config,(await a.invite()).code));
  await a.act(await until(async()=>{const p=await a.node(d.id);return p?.canApprove&&p;}),'approve');
  await until(()=>link.online()&&a.node(d.id).then(x=>x.live));
  const store=a.store(),net=store.network,session=net.clients.get(d.id);
  const refresh=()=>store.remoteProbes.catalog(net.admin,d.id,tool.id);
  const saved=async()=>(await a.node(d.id)).capabilities.adapters[0];
  assert.equal(session.catalogResult,true);
  assert.equal(probes,0);
  next={catalog:['opencode/old-free']};
  assert.deepEqual((await refresh()).catalog,next.catalog);
  next={catalog:Array.from({length:41},(_,i)=>'internal/model-'+i),catalogWarning:'UPSTREAM_PARTIAL'};
  const check=await refresh();
  assert.deepEqual(check.catalog,next.catalog);
  assert.equal(check.catalogWarning,'UPSTREAM_PARTIAL');
  assert.deepEqual((await saved()).catalog,next.catalog);
  assert.equal(Peer.boundSelection({model:next.catalog[40],terms:'included'},tool,check).model,next.catalog[40]);
  assert.throws(()=>Peer.boundSelection({model:'opencode/old-free',terms:'free'},tool,check),{code:'NO_MODEL'});
  // No capability delta on the next pulse. The previous warning must clear.
  next={catalog:next.catalog};
  assert.equal((await refresh()).catalogWarning,undefined);
  next=Object.assign(Error('private upstream diagnostic'),{catalogWarning:'UPSTREAM_AUTH'});
  await assert.rejects(refresh(),{code:'PROBE_FAILED',details:{catalogWarning:'UPSTREAM_AUTH'}});
  assert.equal((await saved()).status,'unavailable');
  assert.deepEqual((await saved()).catalog,[]);
  next=Object.assign(Error('private upstream diagnostic'),{catalogWarning:'private upstream diagnostic'});
  await assert.rejects(refresh(),{code:'PROBE_FAILED',details:undefined});
  next={catalog:['invalid']};
  await assert.rejects(refresh(),{code:'PROBE_FAILED'});
  next={catalog:['internal/recovered']};
  assert.deepEqual((await refresh()).catalog,next.catalog);
  // A peer without the negotiation header uses the original request/result.
  session.catalogResult=false;
  next={catalog:['internal/legacy'],catalogWarning:'UPSTREAM_PARTIAL'};
  const legacy=await refresh();
  assert.deepEqual(legacy.catalog,next.catalog);
  assert.equal(legacy.catalogWarning,undefined);
  assert.equal(net.clients.get(d.id),session);
  assert.equal(probes,8);assert.equal(starts,0);
});

test('OpenCode 工作端 · 目录摘要必须匹配当前心跳，仅接收约定的警告码',()=>{
  const {message}=Probes.create({},{}),adapter={id:'worker',status:'connected',catalog:['internal/model1']};
  let result;
  const probe={detail:true,id:'id',source:{adapter:adapter.id,policy:'p'},resolve:value=>{result=value;}};
  const session={probe,info:{policy:'p',adapters:[adapter]}};
  const frame={id:'id',adapter:adapter.id,ok:true,catalogDigest:W.catalogDigest(adapter)};
  message(session,{...frame,catalogDigest:W.catalogDigest({...adapter,catalog:['internal/model2']})});
  assert.equal(result,false);
  assert.throws(()=>message(session,{...frame,catalogWarning:'private diagnostic'}));
  for(const catalogWarning of ['UPSTREAM_AUTH','UPSTREAM_EMPTY','UPSTREAM_FORMAT','UPSTREAM_UNAVAILABLE','UPSTREAM_PARTIAL']){
    message(session,{...frame,catalogWarning});
    assert.equal(probe.catalogWarning,catalogWarning);
    assert.equal(result,true);
  }
});
