'use strict';
// Exercise the real pairing, signed capabilities, role store and TLS transport.
// Only the CLI boundary is substituted; the fixture cannot invoke any account.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {labHub,until}=require('../../qa/hub.cjs');
const {fixture}=require('../../qa/real-lab.cjs');
const CLI=require('../../agent/cli.cjs'),N=require('../../agent/node-worker.cjs');
const GT=require('../../agent/global-team.cjs'),Peer=require('../../agent/crew-peer.cjs');
const Permit=require('../../agent/permit.cjs'),W=require('../../agent/node-wire.cjs');
const {scope}=require('../../agent/records.cjs');
const catalog={agy:['a-first','a-second'],codex:['c-first','c-second'],opencode:['opencode/isolated-free']};
function adapter(type){
  const resource={...fixture(type),mode:'read',terms:type==='opencode'?'role':'subscription',
    model:'@role',binaryHash:'a'.repeat(64),alias:'sample '+type,provider:type};
  return {name:'test '+type,id:type,grade:'B',type,timeout:resource.timeoutSec,resource};
}
test('远程订阅目录仅限逐项核验的文本模型，不改变本机、固定模型或文件权限',()=>{
  for(const type of ['codex','agy']){
    const t=adapter(type),r=t.resource,name=catalog[type][1],check={version:'1',catalog:catalog[type]};
    const valid={model:name,terms:'subscription',cents:null};
    assert.throws(()=>Permit.resource(r));
    assert.equal(Permit.resource(r,false,true).model,'@role');
    for(const patch of [{endpoint:'https://invalid.test'},{mode:'patch'},{terms:'role'}])
      assert.throws(()=>Permit.resource({...r,...patch},false,true));
    assert.equal(Peer.boundSelection(valid,t,check).model,name);
    for(const patch of [{model:'another'},{model:'@role'},{terms:'paid'},{cents:1}])
      assert.throws(()=>Peer.boundSelection({...valid,...patch},t,check));
    const cap={policy:'a'.repeat(64),name:'node',os:'linux',arch:'arm64',version:'24',expires:Date.now()+60000,
      parallel:1,terminal:'disabled',roots:[],adapters:[{id:type,name:type,type,grade:'B',version:'1',write:false,
        terms:'subscription',model:'@role',timeout:60,status:'connected',quota:{provider:type,alias:'test'},catalog:check.catalog}]};
    assert.deepEqual(W.capabilities(cap).adapters[0].catalog,check.catalog);
    for(const patch of [{catalog:['../tool']},{catalog:[]},{catalog:['a','a']},{write:true},{terms:'role'}])
      assert.throws(()=>W.capabilities({...cap,adapters:[{...cap.adapters[0],...patch}]}));
    assert.throws(()=>W.capabilities({...cap,roots:[{id:'work',label:'work',files:['a.js'],write:[],
      modes:['sync'],manifest:[],actions:[type],entries:0,bytes:0,digest:'f'.repeat(64)}]}));
  }
  const fixed=fixture('codex');
  assert.equal(Peer.boundSelection({model:fixed.model,terms:fixed.terms},{type:'codex',resource:fixed},{version:'1'}),fixed);
});

test('独立工作端入口 · 冷启动直连已配对主控，不依赖预加载模块或目录探测',async t=>{
  const a=await labHub(t,{dispatch:true});
  await a.login();
  const {device:d,link}=await a.add();
  link.close();
  await until(async()=>!(await a.node(d.id)).live);
  const child=require('node:child_process').spawn(process.execPath,[
    require.resolve('../../agent/node-worker.cjs'),'start',d.config
  ],{windowsHide:true,stdio:['ignore','ignore','pipe']});
  let diagnostics='';
  child.stderr.on('data',s=>{diagnostics+=s;});
  try{
    await until(async()=>{
      assert.equal(child.exitCode,null,diagnostics);
      return (await a.node(d.id)).live;
    });
    assert.doesNotMatch(diagnostics,/circular dependency/);
  }finally{
    if(child.exitCode===null&&child.signalCode===null){
      const closed=require('node:events').once(child,'close');
      child.kill('SIGTERM');await closed;
    }
  }
});
test('回环工作端 · 独立配对、按需获取订阅目录，保存后重启和心跳不启动 CLI，首条对话只检查选中的工具',async t=>{
  const a=await labHub(t,{dispatch:true});
  await a.login();
  const d=a.prepare('测试工作端'),probes=[],calls=[];
  d.cfg.adapters=Object.keys(catalog).map(adapter);
  fs.writeFileSync(d.config,JSON.stringify(d.cfg),{mode:0o600});
  t.mock.method(CLI,'cli',()=>({
    async probe(resource){
      probes.push(resource.channel);
      return {version:'1.2.3',catalog:catalog[resource.channel]};
    },
    start({resource,onText}){
      calls.push(resource);
      onText('{"summary":"测');onText('{"summary":"测试"}');
      return {done:Promise.resolve({output:{summary:'测试'},observedModel:resource.model})};
    }
  }));
  const first=a.hold(await N.start(d.config,(await a.invite()).code));
  const pending=await until(async()=>{const p=await a.node(d.id);return p?.canApprove&&p;});
  await a.act(pending,'approve');
  await until(()=>first.online()&&a.node(d.id).then(x=>x.live));
  const initial=await a.call('/global-team');
  assert.deepEqual(probes,[]);assert.equal(initial.scans.length,3);
  const selected=initial.scans.map(x=>x.id);
  const scanned=await a.call('/global-team/scan',{expectedRevision:0,confirmed:true,selected});
  assert.deepEqual(probes,Object.keys(catalog));
  const {roles,teams,defaultTeam}=scanned;
  const types=['agy','codex','opencode'];
  for(const [i,type] of types.entries()){
    const tool=scanned.scans.find(x=>x.channel===type);
    assert.deepEqual(tool.catalog,catalog[type]);
    assert.equal(tool.canPublic,type==='opencode');
    roles[i].models=[{tool:tool.id,name:catalog[type].at(-1)}];
  }
  await a.call('/global-team',{expectedRevision:1,config:{roles,teams,defaultTeam,chat:true}});
  await a.post('/global-team/apply',{expectedRevision:2,expectedTeam:0,team:defaultTeam});
  assert.equal(calls.length,0);
  first.close();
  await until(async()=>!(await a.node(d.id)).live);
  probes.length=0;
  const next=a.hold(await N.start(d.config));
  await until(()=>next.online()&&a.node(d.id).then(x=>x.live));
  next.pulse();next.pulse();
  const current=await a.node(d.id);
  assert.equal(current.capabilities.terminal,'disabled');assert.deepEqual(current.capabilities.roots,[]);
  assert.ok(current.capabilities.adapters.every(x=>x.status==='configured'&&!x.catalog.length));
  const restored=await a.call('/global-team');
  assert.deepEqual(restored.roles,roles);
  assert.deepEqual(restored.scans.map(x=>x.catalog),scanned.scans.map(x=>x.catalog));
  assert.deepEqual(probes,[]);
  const store=a.store(),actor=store.network.admin,key=scope(actor,a.s),peer=Peer.hub(store.network);
  t.mock.method(store.crew,'message',peer.message);
  const members=require('../../agent/teams.cjs').state(store.db,key).config.members;
  for(const [i,type] of types.entries()){
    const member=members.find(x=>x.kind===roles[i].kind);
    const choice=Peer.remoteChoice({store,actor},key,member.id,GT);
    assert.equal(choice.s.crewStream,true);
    const chunks=[];
    const out=await peer.run(choice,randomUUID(),'测试',new AbortController().signal,{onText:text=>chunks.push(text)});
    assert.deepEqual(out,{output:{summary:'测试'}});
    assert.deepEqual(chunks,['{"summary":"测','{"summary":"测试"}']);
    assert.deepEqual(probes,types.slice(0,i+1));
    assert.equal(calls[i].channel,type);assert.equal(calls[i].model,catalog[type].at(-1));
    assert.equal(calls[i].roleSelected,true);
  }
  assert.equal((await a.node(d.id)).access.revision,current.access.revision);
});

test('流式预览 · 丢弃无关设备、项目、会话、过期序号、超限、敏感与取消后的片段，旧工作端只接收原请求',async()=>{
  const s={id:randomUUID(),session:randomUUID(),epoch:1,crewStream:true,info:{policy:'p',parallel:1},metrics:{running:[]}};
  const frames=[],preview=[],id=randomUUID(),controller=new AbortController();
  const h=Peer.hub({assertCurrent:x=>assert.equal(x,s),send:(s,type,body)=>!!frames.push({type,...body})});
  const packet={policy:'p',expires:Date.now()+10000};
  const args={s,scope:'project-a',packet},opts={onText:x=>preview.push(x)};
  const result=h.run(args,id,'input',controller.signal,opts);
  const frame={type:'crew-result',id,session:s.session,epoch:1,stream:frames[0].stream,seq:1,text:'可见'};
  assert.match(frame.stream,/^[a-f0-9]{64}$/);
  for(const bad of [{epoch:2},{stream:'b'},{id:randomUUID()},{session:randomUUID()},{text:'测'.repeat(40000)}])
    h.message(s,{...frame,...bad});
  h.message({...s},frame);h.message(s,frame);h.message(s,frame);
  h.message(s,{...frame,seq:2,text:'password=not-a-real-secret'});
  controller.abort();
  h.message(s,{...frame,seq:3,text:'取消后'});
  h.message(s,{type:'crew-result',id,session:s.session,epoch:1,error:'CANCELLED'});
  assert.equal((await result).error,'CANCELLED');
  assert.deepEqual(preview,['可见']);assert.equal(frames[1].type,'crew-stop');
  s.crewStream=false;
  const old=h.run(args,id,'input',new AbortController().signal,opts);
  assert.equal(frames[2].stream,undefined);
  h.message(s,{type:'crew-result',id,session:s.session,epoch:1,output:{summary:'完整回答'}});
  assert.equal((await old).output.summary,'完整回答');
  s.crewStream=true;
  const failing=h.run(args,id,'input',new AbortController().signal,{onText:async()=>{throw Error('preview');}});
  h.message(s,{...frame,stream:frames[3].stream});
  h.message(s,{type:'crew-result',id,session:s.session,epoch:1,output:{summary:'保留最终回答'}});
  assert.equal((await failing).output.summary,'保留最终回答');
});

test('历史工程 · 已授权的固定 Codex 在重启后按预览、确认或有效队列需要重新检查，不改原授权',async t=>{
  const {project}=require('../../qa/node-tasks.cjs'),R=require('../../dist/agent-roster.js');
  const a=await project(t),r={...fixture('codex'),binaryHash:'a'.repeat(64)};
  let probes=0,runs=0;
  t.mock.method(CLI,'cli',()=>({
    async probe(resource){assert.equal(resource.model,r.model);probes++;return {version:'1.2.3'};},
    start({resource}){
      assert.equal(resource.model,r.model);runs++;
      return {done:Promise.resolve({output:{summary:'检查示例',file:'sum.js',evidence:'return 1;',edits:[]},observedModel:r.model})};
    }
  }));
  const d=await a.device('历史工程',{adapters:[{type:r.channel,id:r.id,resource:r,name:'固定模型',grade:'B',timeout:r.timeoutSec}]});
  const config=R.preset('lite'),member=config.members[1],grants=['read','network'];
  const account={id:randomUUID(),provider:r.provider,alias:r.alias};
  const model={id:randomUUID(),channel:'codex',node:d.id,name:r.model,endpoint:'',parallel:1,account:account.id,enabled:true};
  config.accounts.push(account);config.models.push(model);config.nodes.push({...R.node('历史设备'),id:d.id,type:'remote',grants});
  Object.assign(member,{nodes:[d.id],grants,models:[model.id]});
  await a.post('/teams',{config,action:'save',expectedRevision:0});
  const fields={member:member.id,teamRevision:1,adapter:r.id};
  const disconnect=async peer=>{
    peer.close();await until(async()=>!(await a.node(d.id)).live);
  };
  const restart=async()=>{
    const peer=a.hold(await N.start(d.config));
    await until(()=>peer.online()&&a.node(d.id).then(x=>x.live));
    return peer;
  };
  await disconnect(d.link);await d.driver.closed;probes=0;
  const second=await restart(),draft=await a.draft(d,fields);
  assert.equal(probes,0);
  await a.preview({...draft,root:'invalid'},403);
  assert.equal(probes,0);
  const preview=await a.preview(draft);
  assert.equal(preview.plan.options[0].model,r.model);assert.equal(probes,1);assert.equal(runs,0);
  await disconnect(second);
  const third=await restart();
  const submitted=await a.submit(draft,preview.proof);
  assert.equal((await a.wait(submitted)).remote.device,d.id);assert.equal(probes,2);assert.equal(runs,1);
  await disconnect(third);
  const queued=await a.dispatch(d,fields,'srv');
  assert.equal(queued.status,'queued');
  await restart();
  assert.equal((await a.wait(queued)).remote.device,d.id);assert.equal(probes,3);assert.equal(runs,2);
  assert.equal((await a.node(d.id)).access.revision,d.current.access.revision);
});
