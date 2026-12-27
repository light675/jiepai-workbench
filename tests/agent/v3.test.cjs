'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {R,scope,trio,setup}=require('../../qa/team.cjs');
const {tmp}=require('../../qa/lab.cjs');
const {ready}=require('../../qa/ui-agent.cjs');
const {validate}=require('../../agent/resource-policy.cjs');
const {openDatabase,migrations,verifyBackup}=require('../../agent/database.cjs');
test('V3-01 · 四个预设与自定义、七职责、多实例、代理与唯一接管人',async t=>{
  const {save,call,query,s,lead,tester,config}=await setup(t);
  for(const key of ['lite','standard','research','contest','custom']){
    const c=R.preset(key),result=await call('/teams/preview',{...s,config:c});
    assert.equal(result.members.length,c.members.length);assert.ok(result.lead);
  }
  assert.equal(new Set(R.preset('standard').members.map(x=>x.kind)).size,7);
  config.members.push({...R.member('custom',lead.id),role:'UI 设计',temporary:true});
  const saved=await save(config);
  assert.equal(saved.lead,lead.id);
  const takeover={...s,action:'transfer',expectedRevision:1,member:tester.id};
  const changed=await call('/teams',takeover);
  assert.equal(changed.lead,tester.id);
  assert.equal(changed.members.find(m=>m.id===lead.id).parent,tester.id);
  assert.equal(changed.members.filter(m=>!m.parent).length,1);
  assert.equal(changed.members.find(m=>m.id===tester.id).session,saved.members[2].session);
  assert.equal((await call('/teams',takeover,409)).error,'TEAM_CHANGED');
  assert.equal((await call('/teams'+query+'&revision=1')).lead,lead.id);
});
test('V3-01 · 任意深度汇报环、代理环、双总设计师、伪造角色与越权被拒',async t=>{
  const {save,call,query}=await setup(t);
  for(const [mutate,status,code] of [
    [x=>x.writer.parent=x.tester.id,422,'CYCLE'],
    [x=>x.tester.proxy=x.lead.id,422,'CYCLE'],
    [x=>x.config.members.push(R.member('director')),422,'DIRECTOR'],
    [x=>x.tester.grants.push('write'),403,'GRANT'],
    [x=>x.tester.toolIds.push(x.tool.id),403,'TOOL_DENIED'],
    [x=>x.node.grants=['read'],403,'TOOL_DENIED'],
    [x=>x.tester.nodes=[],403,'NODE_DENIED'],
    [x=>x.tester.parent=randomUUID(),422,'REFERENCE'],
    [x=>x.tester.role='总设计师',400,'INVALID'],
    [x=>x.tester.temporary=true,400,'INVALID'],
    [x=>x.tester.parent='',422,'ROOT']
  ]){
    const x=trio();if(code==='CYCLE')x.tester.parent=x.writer.id;
    mutate(x);assert.equal((await save(x.config,0,status)).error,code);
  }
  assert.equal((await call('/teams'+query)).revision,0);
});
test('V3-02 · 同账号跨节点和跨项目共用额度组，未采样不写作零，其他用户分开',async t=>{
  const {save,call,config,s}=await setup(t);
  const team=await save(config),models=team.members[1].effective.models;
  assert.notEqual(models[0].node,models[1].node);assert.equal(models[0].quota,models[1].quota);
  assert.equal(team.quotas.length,1);assert.equal(team.quotas[0].quality,'unknown');assert.equal(team.quotas[0].remaining,null);
  config.accounts[0].alias+=' ';
  const other={...scope(),projectId:'同名项目',action:'save',expectedRevision:0,config};
  const second=await call('/teams',other);
  assert.equal(second.quotas[0].id,models[0].quota);assert.notEqual(second.members[0].session,team.members[0].session);
  const user=await call('/teams',{...other,...s},200,{headers:{'x-jiepai-owner':randomUUID()}});
  assert.notEqual(user.quotas[0].id,models[0].quota);
});
test('V3-02 · 全部协议可登记，伪造可用、地址含凭据与非本地明文端点拒绝',async t=>{
  const {save,model,config}=await setup(t);
  const baseline=config.models.length;
  const channels=Object.keys(R.channels);
  assert.ok(channels.includes('agy'));
  for(const channel of channels)config.models.push({...model,id:randomUUID(),channel,endpoint:'http://127.0.0.1:11434/v1'});
  const agy=config.models.find(m=>m.channel==='agy');
  assert.equal((await save(config,0,422)).error,'ENDPOINT');
  agy.endpoint='';
  for(const bad of ['http://demo.invalid','https://a:b@demo.invalid','https://demo.invalid/v1?key=demo','not a URL']){
    model.endpoint=bad;assert.equal((await save(config,0,422)).error,'ENDPOINT');
  }
  model.endpoint='';model.verified=true;await save(config,0,400);delete model.verified;
  config.members[0].persona='password=synthetic-only';await save(config,0,422);config.members[0].persona='';
  const saved=(await save(config)).config.models;
  assert.equal(saved.length,baseline+channels.length);
  assert.deepEqual([...new Set(saved.map(m=>m.channel))].sort(),channels.sort());
});
test('V3-03 · 模拟预检无真实授权，组合权限、停用工具与节点、并发和预算按小值计算',async t=>{
  const {save,call,s,config,writer,model,second,tool,other}=await setup(t);
  writer.parallel=9;writer.tokens=20000;config.tokens=10000;writer.cents=300;
  const result=await save(config),effective=result.members[1].effective;
  assert.deepEqual(effective.limits,{parallel:2,minutes:15,tokens:10000,cents:0});
  assert.equal(effective.models[0].parallel,1);
  assert.equal(effective.models[0].verified,false);
  const testProbe=(overrides={},code=200)=>call('/teams/probe',{...s,input:{member:writer.id,model:model.id,toolIds:[tool.id],real:false,...overrides}},code);
  assert.equal((await testProbe()).simulated,true);
  assert.equal((await testProbe({real:true},409)).error,'NOT_VERIFIED');
  assert.equal((await testProbe({model:second.id},403)).error,'TOOL_DENIED');
  assert.equal((await testProbe({model:randomUUID()},403)).error,'MODEL_DENIED');
  tool.enabled=false;other.enabled=false;await save(config,1);
  assert.equal((await testProbe({},403)).error,'TOOL_DENIED');
  assert.equal((await testProbe({model:second.id},409)).error,'DISABLED_RESOURCE');
});
test('V3-03 · 同模型不同角色，切换模型仍保留会话与身份，私聊影响标志跟随现任总设计师',async t=>{
  const {config,save,writer,tester,call,s,query}=await setup(t);
  const before=await save(config);
  assert.equal(before.members[1].effective.models[0].id,before.members[2].effective.models[0].id);
  const msg={...s,channel:writer.id,taskId:'b',text:'保留交接',impact:false,id:randomUUID()};
  await call('/messages',msg);await call('/messages',{...msg,id:randomUUID(),text:'修订交付条件',impact:true});
  writer.models.reverse();writer.name=tester.name;
  const after=await save(config,1);
  assert.deepEqual(after.members.map(x=>x.session),before.members.map(x=>x.session));
  const list=id=>call('/messages'+query+'&channel='+id);
  assert.equal((await list(writer.id)).items.length,2);assert.equal((await list(tester.id)).items.length,0);
  await call('/teams',{...s,action:'transfer',member:tester.id,expectedRevision:2});
  assert.equal((await list(tester.id)).items[0].text,'修订交付条件');
  await call('/messages',{...msg,id:randomUUID(),channel:'alpha'},400);
});
test('V3-04 · 导出白名单不携带私人数据与节点，导入重分配身份，无需外部资源',async t=>{
  const {config,save,writer,call,s,query,tool}=await setup(t);
  writer.persona='个人记忆 PRIVATE';writer.description='工程目录 Z:\\private\\test';writer.name='敏感昵称';
  tool.source='private-path';config.nodes[0].name='机器一';
  const team=await save(config),data=await call('/teams/export'+query);
  const raw=JSON.stringify(data);
  for(const name of ['PRIVATE','Z:','敏感昵称','机器一','演示账号',writer.id,team.quotas[0].id,'private-path','persona','deviceToken'])
    assert.ok(!raw.includes(name),name);
  const fresh=(await call('/teams/import',{...s,template:data})).config;
  assert.equal(fresh.members[1].parent,fresh.members[0].id);assert.notEqual(fresh.members[1].id,writer.id);
  assert.equal(fresh.models.length+fresh.accounts.length+fresh.tools.length,0);validate(fresh);
  data.members[1].apiKey='demo';await call('/teams/import',{...s,template:data},400);
});
test('V3-04 · 临时成员有在途任务或待验收不得撤下，完成后保留记录，可按版本恢复',async t=>{
  const {save,config,writer,call,s,query,binding,dispatch,server}=await setup(t);
  writer.temporary=true;await save(config);
  const b=await binding();
  await dispatch(b,'gamma',400);
  const r=await dispatch(b,writer.id);const copy=structuredClone(config);copy.members.splice(1,1);
  assert.equal((await save(copy,1,409)).error,'OUTSTANDING');
  server.runtime.advance(Date.now()+500);server.runtime.advance(Date.now()+5000);
  assert.equal((await save(copy,1,409)).error,'OUTSTANDING');
  const detail=await call('/runs/'+r.id);
  const info=await call('/teams'+query);
  assert.equal(info.revision,1);
  assert.equal((await call('/teams',{...s,action:'disable',expectedRevision:1},409)).error,'OUTSTANDING');
  await call('/runs/'+r.id+'/reviews',{decision:'reject',version:detail.version,reason:'回收试验'});
  const released=await save(copy,1);
  assert.equal(released.members.some(m=>m.id===writer.id),false);
  assert.equal((await call('/runs/'+r.id)).reviewReason,'回收试验');
  assert.ok((await call('/teams'+query+'&revision=1')).members.some(m=>m.id===writer.id));
});
test('V3-04 · 两窗口同时更新只有一个版本成功，重叠操作不重复产生版本',async t=>{
  const {config,save,call,s,query}=await setup(t);
  await save(config);
  const payload={...s,action:'save',expectedRevision:1,config};
  const invoke=name=>call('/teams',{...payload,config:{...config,name}},[200,409]);
  const responses=await Promise.all([invoke('团队一'),invoke('团队二')]);
  assert.equal(responses.filter(x=>x.error==='TEAM_CHANGED').length,1);
  assert.equal((await call('/teams'+query)).versions.length,2);
});
test('V3-04 · 并发超额回滚，解除运行后释放名额，停用和还原保持历史',async t=>{
  const {save,config,writer,call,s,query,binding,dispatch}=await setup(t);
  writer.temporary=true;await save(config);
  const other=ready();other.projects[0].tasks.push({...other.projects[0].tasks.at(-1),id:'c',number:5});
  const first=await dispatch(await binding(),writer.id);
  const b=await binding('c',other);
  assert.equal((await dispatch(b,writer.id,409)).error,'CAPACITY');
  assert.equal((await call('/runs'+query)).records.length,1);
  await call('/runs/'+first.id+'/actions',{action:'cancel'});
  const second=await dispatch(b,writer.id);await call('/runs/'+second.id+'/actions',{action:'cancel'});
  const copy=structuredClone(config);copy.members.splice(1,1);await save(copy,1);
  assert.equal((await save(config,2,409)).error,'RETIRED_MEMBER');
  await call('/teams',{...s,action:'disable',expectedRevision:2});
  assert.equal((await call('/teams/roster'+query)).enabled,false);
  const restored=await call('/teams',{...s,action:'restore',version:1,expectedRevision:3});
  assert.equal(restored.members[1].id,writer.id);assert.equal(restored.versions.length,4);
  assert.equal((await call('/runs/'+first.id)).member,writer.id);
});
test('V3-04 · V2 迁移前保留可核验库，团队版本不可直接覆盖',t=>{
  const dir=tmp(t),old=openDatabase({dir,list:migrations.slice(0,2)});
  old.db.prepare('INSERT INTO controls VALUES(?,?,?,?)').run('x','stopped',1,'y');old.close();
  const store=openDatabase({dir});
  try{
    assert.equal(verifyBackup(store.preMigration.file),2);assert.ok(store.version>=3);
    assert.equal(store.db.prepare('SELECT mode FROM controls WHERE scope=?').get('x').mode,'stopped');
    store.db.prepare('INSERT INTO team_versions VALUES(?,?,?,?,?,?,?)').run('scope',1,1,'{}','x'.repeat(64),'save',1);
    assert.throws(()=>store.db.exec('DELETE FROM team_versions'),/IMMUTABLE_TEAM/);
  }finally{store.close();}
});
