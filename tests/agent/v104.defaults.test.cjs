'use strict';
// Isolated HTTP contract tests. Every service and project lives in qa/lab's
// disposable storage. No user profile, installed tool, model or deployment is used.
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {setup,R}=require('../../qa/team.cjs');
const {start}=require('../../qa/lab.cjs');
const {configFixture}=require('../../qa/real-lab.cjs');

const empty={revision:0,enabled:false,name:''};
function project(app,id,owner=app.owner,base=app.s){
  const scope={...base,projectId:id};
  const query='?'+new URLSearchParams(scope);
  const call=(url,body,status=200)=>app.call(url,body,status,{headers:{'x-jiepai-owner':owner}});
  return {
    scope,query,call,
    get:(version=0)=>call('/teams'+query+(version?'&revision='+version:'')),
    save:(config,expectedRevision=0,status=200)=>call('/teams',{...scope,action:'save',config,expectedRevision},status),
    change:(action,expectedRevision,extra={})=>call('/teams',{...scope,action,expectedRevision,...extra}),
    defaults:(action,expectedRevision,expectedDefault,status=200,extra={})=>
      call('/teams/defaults',{...scope,action,expectedRevision,expectedDefault,...extra},status),
    init:(status=200)=>call('/teams/defaults',{...scope,action:'initialize'},status),
    message:(channel,text)=>call('/messages',{...scope,channel,text,taskId:'b',impact:false,id:randomUUID()}),
    history:async id=>(await call('/messages'+query+'&channel='+id)).items.map(m=>m.text)
  };
}
function identities(team){
  const list=team.members.map(m=>[m.id,m.session]);
  assert.ok(list.flat().every(Boolean));
  assert.equal(new Set(list.flat()).size,list.length*2);
  return list;
}
function distinct(...teams){
  const values=teams.flatMap(team=>identities(team).flat());
  assert.equal(new Set(values).size,values.length);
}
test('10.4 默认团队 · 新项目幂等继承，保留资源、工具和优先级，隔离私聊、人物设定与身份',async t=>{
  const app=await setup(t),source=project(app,'source'),a=project(app,'next-a'),b=project(app,'next-b');
  const {config,writer,tester,model,second,tool}=app;
  config.name='研发模板';writer.persona='私人设定甲';writer.description='仅限源项目的交付说明';
  writer.fallback=true;writer.models.reverse();tester.fallback=false;
  model.billing={kind:'included'};second.billing={kind:'metered',upperCents:9};
  const saved=await source.save(config);
  await source.message(writer.id,'只在源项目保留的消息');
  const global=await source.defaults('set',1,0);
  assert.deepEqual(global.defaults,{revision:1,enabled:true,name:config.name});
  assert.equal(global.revision,1);assert.deepEqual(global.config,saved.config);
  const pending=await a.get();
  assert.equal(pending.config,null);assert.deepEqual(pending.defaults,global.defaults);
  const initialized=await Promise.all([a.init(),a.init()]);
  assert.deepEqual(initialized.map(x=>x.created).sort(),[false,true]);
  assert.ok(initialized.every(x=>x.enabled&&x.revision===1));
  assert.deepEqual(await b.init(),{revision:1,enabled:true,created:true});
  const first=await a.get(),secondTeam=await b.get();
  distinct(saved,first,secondTeam);
  assert.deepEqual(first.versions.map(v=>v.action),['inherit']);
  assert.equal(first.quotas[0].id,saved.quotas[0].id);
  for(const k of ['accounts','models','tools','nodes'])assert.deepEqual(first.config[k],saved.config[k]);
  const [lead,w,reviewer]=first.config.members;
  assert.equal(w.parent,lead.id);assert.equal(lead.proxy,reviewer.id);
  assert.equal(w.persona,'');assert.equal(w.description,R.roles.engineer[1]);
  assert.equal(w.fallback,true);assert.equal(reviewer.fallback,false);
  assert.deepEqual(w.models,writer.models);assert.deepEqual(w.toolIds,[tool.id]);
  assert.doesNotMatch(JSON.stringify(first),/私人设定甲|仅限源项目的交付说明|只在源项目保留的消息/);
  assert.deepEqual(await a.history(w.id),[]);assert.deepEqual(await source.history(writer.id),['只在源项目保留的消息']);
  assert.ok(first.members[1].effective.models.every(x=>!x.verified&&x.status==='configured'));
  const probe={member:w.id,model:model.id,toolIds:[tool.id],real:true};
  assert.equal((await a.call('/teams/probe',{...a.scope,input:probe},409)).error,'NOT_VERIFIED');
  const roster=await a.call('/teams/roster'+a.query);
  assert.ok(!('config' in roster)&&!('defaults' in roster));assert.deepEqual(identities(roster),identities(first));
});
test('10.4 默认团队 · 同名同职责、同名不同自定义职责各自保留当前身份，重建汇报和代理引用',async t=>{
  const app=await setup(t),source=project(app,'template'),target=project(app,'existing');
  const make=roles=>{
    const config=R.preset('custom'),lead=config.members[0];
    for(const role of roles){
      const m=R.member(role==='工程师'?'engineer':'custom',lead.id);
      if(m.kind==='custom')m.role=role;
      m.name='同名成员';config.members.push(m);
    }
    return config;
  };
  const template=make(['工程师','复核','工程师','排版','复核','工程师']);
  template.members[2].parent=template.members[3].id;
  template.members[3].proxy=template.members[5].id;
  template.members[4].parent=template.members[2].id;
  template.members[6].parent=template.members[4].id;
  template.members.forEach(m=>{m.persona='源项目资料';m.description='源项目说明';});
  const original=await source.save(template);await source.defaults('set',1,0);
  const prior=make(['排版','工程师','复核','工程师','复核','翻译']);
  prior.members.forEach((m,i)=>{m.persona='本项目设定'+i;m.description='本项目说明'+i;});
  const previous=await target.save(prior);
  for(const i of [2,3,4,5])await target.message(previous.members[i].id,'本项目私聊'+i);
  const applied=await target.defaults('apply',1,1);
  const before=identities(previous),after=identities(applied);
  for(const [index,old] of [0,2,3,4,1,5].entries()){
    assert.deepEqual(after[index],before[old]);
    for(const k of ['persona','description'])assert.equal(applied.config.members[index][k],prior.members[old][k]);
    if(old>=2)assert.deepEqual(await target.history(after[index][0]),['本项目私聊'+old]);
  }
  assert.equal(applied.config.members[6].persona,'');assert.equal(applied.config.members[6].description,R.roles.engineer[1]);
  assert.ok(after[6].every(v=>!before.flat().includes(v)));
  assert.ok(!after.flat().includes(before[6][0]));
  distinct(original,applied);
  const m=applied.members;
  assert.equal(m[2].parent,m[3].id);assert.equal(m[3].proxy,m[5].id);
  assert.equal(m[4].parent,m[2].id);assert.equal(m[6].parent,m[4].id);
  assert.deepEqual(identities(await target.get(1)),before);
  assert.deepEqual(identities(await target.defaults('apply',2,1)),after);
});
test('10.4 默认团队 · 继承配置不转移本机执行授权，也不能在默认接口中夹带配置或提高权限',async t=>{
  const f=configFixture(t),app=await setup(t,{env:f.env,driver:f.driver});
  const source=project(app,'permitted'),target=project(app,'new');
  await source.save(f.config);
  await source.call('/execution/activate',{...source.scope,code:f.code});
  assert.ok((await source.call('/execution'+source.query)).authorized);
  for(const extra of [{config:f.config},{enabled:true},{grants:['network']},{confirmed:true}]){
    await source.defaults('set',1,0,400,extra);
  }
  assert.deepEqual((await source.get()).defaults,empty);
  await source.defaults('set',1,0);
  await target.init();assert.equal((await target.get()).enabled,true);
  for(const step of ['inherit','apply']){
    if(step==='apply')await target.defaults('apply',1,1);
    const denied=await target.call('/execution'+target.query);
    assert.equal(denied.authorized,false);assert.equal(denied.resources,undefined);
    assert.equal((await target.call('/execution/probe',{...target.scope,resource:'codex'},403)).error,'NO_GRANT');
  }
  const elevated=structuredClone(f.config);
  elevated.members.find(m=>m.kind==='tester').grants.push('write');
  assert.equal((await source.save(elevated,1,403)).error,'GRANT');
  assert.equal((await source.get()).revision,1);assert.equal((await target.get()).defaults.revision,1);
  assert.ok((await source.call('/execution'+source.query)).authorized);
});
test('10.4 默认团队 · 并发写入、过期版本、取消、还原和再次设置互不覆盖项目历史',async t=>{
  const app=await setup(t),a=project(app,'a'),b=project(app,'b'),c=project(app,'c');
  assert.equal((await a.defaults('set',0,0,409)).error,'NO_TEAM');
  assert.equal((await a.defaults('apply',0,0,409)).error,'NO_DEFAULT');
  assert.equal((await a.defaults('clear',0,0,409)).error,'NO_DEFAULT');
  assert.deepEqual(await c.init(),{created:false,enabled:false,revision:0});
  const left=await a.save({...R.preset('lite'),name:'方案甲'}),right=await b.save({...R.preset('standard'),name:'方案乙'});
  const writes=await Promise.all([a,b].map(p=>p.defaults('set',1,0,[200,409])));
  assert.equal(writes.filter(x=>x.error==='TEAM_CHANGED').length,1);
  const winner=writes.find(x=>x.defaults).defaults;
  assert.equal(winner.revision,1);
  const [source,other,prior]=winner.name===left.config.name?[a,b,right]:[b,a,left];
  assert.deepEqual((await other.get()).defaults,winner);
  assert.deepEqual(await other.init(),{created:false,revision:1,enabled:true});
  assert.equal((await other.get()).config.name,prior.config.name);
  const applied=await other.defaults('apply',1,1);
  assert.equal(applied.config.name,winner.name);assert.equal(applied.revision,2);
  for(const [action,version,d] of [['clear',1,1],['apply',1,1],['set',2,0],['apply',2,0]]){
    assert.equal((await other.defaults(action,version,d,409)).error,'TEAM_CHANGED');
  }
  assert.deepEqual(await other.get(),applied);
  const restored=await other.change('restore',2,{version:1});
  assert.deepEqual(restored.config,prior.config);
  assert.deepEqual(restored.versions.map(v=>v.action),['restore','apply','save']);
  assert.equal((await other.get(2)).config.name,winner.name);
  await other.change('disable',3);
  assert.equal((await other.defaults('set',4,1,409)).error,'NO_TEAM');
  assert.deepEqual(await other.init(),{created:false,revision:4,enabled:false});
  const cleared=await source.defaults('clear',1,1);
  assert.deepEqual(cleared.defaults,{enabled:false,revision:2,name:''});
  assert.equal(cleared.revision,1);assert.equal(cleared.versions.length,1);
  assert.equal((await other.get()).revision,4);
  assert.equal((await c.defaults('apply',0,2,409)).error,'NO_DEFAULT');
  assert.equal((await c.init()).created,false);
  assert.equal((await source.defaults('set',1,1,409)).error,'TEAM_CHANGED');
  assert.equal((await source.defaults('set',1,2)).defaults.revision,3);
  assert.equal((await c.init()).created,true);
  assert.equal((await c.get()).config.name,winner.name);
});
test('10.4 默认团队 · 同项目标识在不同所有者下隔离，默认、会话和额度组不交叉',async t=>{
  const app=await setup(t),owner=randomUUID();
  const a=project(app,'same'),b=project(app,'same',owner);
  const old=await a.save(app.config);await a.defaults('set',1,0);
  const emptyTeam=await b.get();
  assert.deepEqual(emptyTeam.defaults,empty);assert.equal(emptyTeam.config,null);
  assert.equal((await b.init()).created,false);
  assert.equal((await b.defaults('clear',0,0,409)).error,'NO_DEFAULT');
  assert.equal((await b.defaults('apply',0,0,409)).error,'NO_DEFAULT');
  const other=await b.save({...app.config,name:'另一用户的团队'});
  assert.notEqual(old.quotas[0].id,other.quotas[0].id);
  assert.notEqual(old.members[0].session,other.members[0].session);
  await b.defaults('set',1,0);
  const next=project(app,'next'),foreign=project(app,'next',owner);
  await next.init();await foreign.init();
  const current=await next.get(),second=await foreign.get();
  assert.equal(current.config.name,old.config.name);assert.equal(second.config.name,other.config.name);
  distinct(current,second);
  await b.defaults('clear',1,1);
  assert.equal((await next.get()).defaults.enabled,true);assert.equal((await foreign.get()).defaults.enabled,false);
});
test('10.4 默认团队 · 同一所有者换主控来源也不会继承旧默认',async t=>{
  const app=await setup(t),source=project(app,'template');
  await source.save(app.config);await source.defaults('set',1,0);await app.stop();
  const other=await start({dir:app.dir,manualClock:true});
  try{
    assert.notEqual(other.origin,app.origin);
    const newSource=project(other,'template',app.owner,app.s);
    assert.deepEqual((await newSource.get()).defaults,empty);assert.equal((await newSource.init()).created,false);
  }finally{await other.stop();}
});
test('10.4 默认团队 · 待处理责任阻止应用时保持团队及历史不变',async t=>{
  const app=await setup(t),source=project(app,'minimal'),target=project(app,app.s.projectId);
  await source.save(R.preset('custom'));await source.defaults('set',1,0);
  const saved=await target.save(app.config);
  await app.dispatch(await app.binding(),app.writer.id);
  assert.equal((await target.defaults('apply',1,1,409)).error,'OUTSTANDING');
  assert.deepEqual(await target.get(),saved);
});
