'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {setup,refs,client}=require('../../qa/hosting.cjs');
const {transfer,catalog,connect}=require('../../qa/coop.cjs');
const {start,tmp,delegation}=require('../../qa/lab.cjs');
const {openDatabase,migrations,verifyBackup}=require('../../agent/database.cjs');
const {validateWorkspace}=require('../../dist/data.js');
const {hash}=require('../../agent/database.cjs');
const {stable}=require('../../dist/project-access.js');
test('V8-01 · 单项目预检、原值映射和附加前置不丢失；未确认时不切换来源',async t=>{
  const w=transfer(),p=w.projects[0];p.role='cad';
  Object.assign(p.tasks[3],{start:'',due:'',drawing:'AB-3',revision:'B',review:'复核',subject:'数学',moduleName:'network',branch:'demo',
    progressLog:[{note:'a',recordedAt:'2025-01-01T01:00:00.000Z'},{note:'b',recordedAt:'2026-01-02T01:00:00.000Z'}]});
  const a=await setup(t,w);await a.sync();
  const v=await a.inspect();assert.equal(v.summary.role,'cad');
  assert.deepEqual(v.summary.counts,{tasks:7,requirements:1,defects:1,notes:2});
  assert.deepEqual(v.extra,[['join',['b','srv']]]);
  assert.equal((await a.get()).status,'personal');
  const input={...a.body(),proof:v.proof,requestId:randomUUID(),confirmed:false};
  await a.post('/hosting/prepare',input,400);
  const changed=structuredClone(p);changed.name='不同';await a.post('/hosting/prepare',{...input,project:changed,confirmed:true},409);
  assert.equal((await a.get()).status,'personal');
  const h=await a.post('/hosting/prepare',{...input,confirmed:true});
  assert.equal(h.status,'prepared');assert.deepEqual((await a.post('/hosting/prepare',{...input,confirmed:true})).project,p);
  await a.transition('activate',h,{proof:v.proof,rawDigest:'0'.repeat(64)},409);
  await a.save(h,p,{},409);await a.call('/bindings',{...delegation(a.origin,w),...a.s},409);
  const live=await a.activate(h);assert.equal(live.status,'active');
  assert.equal(live.summary.digest,v.summary.digest);assert.deepEqual(live.project,p);
  const out=await a.get('/hosting/export');assert.equal(out.digest,hash(stable(out.data)));
  assert.deepEqual(out.detail.extra,[{task:'join',predecessors:['b','srv']}]);assert.deepEqual(out.data.projects,[p]);
  assert.deepEqual(validateWorkspace(out.data),out.data);
  assert.equal((await a.get('/hosting/history')).items.length,1);
});
test('V8-01 · 损坏关联、凭据字段、冒领工作区和跨代次切换均被拒绝',async t=>{
  const a=await setup(t),p=structuredClone(a.w.projects[0]);
  p.tasks[3].dependency='missing';await a.inspect(a.body(p),422);
  p.tasks[3].dependency='a';p.local={apiKey:'test'};await a.inspect(a.body(p),422);
  delete p.local;p.name='password='+'synthetic-unusable';await a.inspect(a.body(p),422);
  const h=await a.activate(await a.prepare());
  await a.get('/hosting',{},403,await a.seat('gamma'));
  assert.equal((await a.get('/hosting',{projectId:'other'})).status,'personal');
  assert.equal((await a.save(h,h.project,{projectId:'other'},409)).error,'HOST_STATE');
  assert.equal((await a.call('/bindings',{...delegation(a.origin,a.w),...a.s,generation:randomUUID()},409)).error,'HOST_GENERATION');
  const edited=structuredClone(a.w);edited.projects[0].tasks[3].title='旧页数据';
  await a.call('/bindings',{...delegation(a.origin,edited),...a.s},409);
  await a.sync(catalog(edited),1,false,409);
  assert.deepEqual((await a.get()).project,h.project);
});
test('V8-01 · 同时修改同一修订只能成功一次，重放不增版，导出核对后才能退回',async t=>{
  const a=await setup(t),h=await a.activate(await a.prepare());
  const ids=[randomUUID(),randomUUID()],cases=ids.map((requestId,i)=>({...h.project,name:'示例 '+i}));
  const results=await Promise.all(ids.map((requestId,i)=>a.save(h,cases[i],{requestId},[200,409])));
  assert.equal(results.filter(r=>r.error==='HOST_REVISION').length,1);
  const n=results.findIndex(x=>x.revision===2),v=await a.save(h,cases[n],{requestId:ids[n]});
  assert.deepEqual(v.project,cases[n]);assert.equal((await a.get('/hosting/history')).items.length,2);
  await a.save(h,cases[1-n],{requestId:ids[n]},409);
  const before=await a.get('/hosting/export');
  const after=await a.save(v,{...v.project,description:'切换后新增工作'});
  await a.transition('release',v,{proof:before.proof,exportDigest:before.digest},409);
  await a.transition('release',after,{proof:before.proof,exportDigest:before.digest},409);
  const out=await a.get('/hosting/export');
  const release=await a.transition('release',after,{proof:out.proof,exportDigest:out.digest});assert.equal(release.status,'draining');
  await a.save(after,after.project,{},409);
  await a.transition('finish',release,{exportDigest:before.digest},409);
  assert.equal((await a.get()).status,'draining');
  const finished=await a.transition('finish',release,{exportDigest:out.digest});
  assert.equal(finished.status,'returned');assert.equal(finished.project.description,'切换后新增工作');
  assert.equal((await a.get()).status,'personal');assert.equal((await a.get('/hosting',{hostId:finished.id})).status,'returned');
  assert.equal((await a.get('/hosting/history')).items.length,3);
});
test('V8-01 · 有在途运行、待验收、待回写时不允许切换；托管时拒绝浏览器伪回执',async t=>{
  const a=await setup(t),view=await a.inspect(),b=await a.freeze();
  const r=await a.call('/runs',{executor:'mock',mode:'stage',member:'gamma',scenario:'success',requestId:randomUUID(),bindingId:b.bindingId,expectedRevision:b.revision});
  assert.equal((await a.inspect()).blockers[0].n,1);
  await a.prepare({proof:view.proof},409);await a.drain();assert.equal((await a.inspect()).blockers[0].n,1);
  await a.review('b','reject','none',r.id);
  const h=await a.activate(await a.prepare());
  const fresh=await a.freeze('srv'),other=await a.call('/runs',{executor:'mock',mode:'stage',member:'gamma',scenario:'success',requestId:randomUUID(),
    bindingId:fresh.bindingId,expectedRevision:fresh.revision});
  await a.drain();
  const accepted=await a.review('srv','complete','none',other.id);
  const out=await a.get('/hosting/export');
  await a.transition('release',h,{proof:out.proof,exportDigest:out.digest},409);
  const ack=await a.call('/applications/'+accepted.application.id+'/ack',{version:accepted.version,status:'applied',marker:accepted.application.id},409);
  assert.equal(ack.error,'HOSTED');
  const result=await a.apply(h,other.id),dup=await a.apply(h,other.id);
  assert.equal(result.run.application.status,'applied');assert.equal(result.host.revision,2);assert.deepEqual(dup.host,result.host);
  assert.equal(result.host.project.tasks.find(t=>t.id==='srv').progressLog.length,1);
  assert.equal(result.host.project.tasks.find(t=>t.id==='srv').status,'done');
  assert.equal(a.w.projects[0].tasks.find(t=>t.id==='srv').status,'todo');
});
test('V8-01 · 预备与退回中断均可重启重读或中止，备份保留任务映射',async t=>{
  const a=await setup(t),pending=await a.prepare(),port=Number(new URL(a.origin).port);
  await a.stop();
  async function reopen(work){
    const app=await start({dir:a.dir,manualClock:true},port);
    try{
      const call=(url,body,code=200)=>app.call(url,body,code,{headers:{'x-jiepai-owner':a.owner}});
      return await work(client(await connect({...app,call},a.w,a.s)));
    }finally{await app.stop();}
  }
  const release=await reopen(async c=>{
    const h=await c.get();assert.equal(h.id,pending.id);assert.equal(h.status,'prepared');
    await c.transition('abort',h);assert.equal((await c.get()).status,'personal');
    const live=await c.activate(await c.prepare()),out=await c.get('/hosting/export');
    return c.transition('release',live,{proof:out.proof,exportDigest:out.digest});
  });
  await reopen(async c=>{
    assert.deepEqual(await c.get(),release);
    const out=await c.get('/hosting/export');
    await c.transition('finish',release,{exportDigest:out.digest});
  });
  const db=openDatabase({dir:a.dir});
  try{
    assert.equal(verifyBackup(db.backup().file),migrations.length);
    assert.throws(()=>db.db.exec('DELETE FROM hosted_revisions'),/IMMUTABLE_REVISION/);
  }finally{db.close();}
});
test('V8-07 · V7 迁移中断事务回滚后可重新升级，禁用新结构不能打开新版主本',t=>{
  const dir=tmp(t),prior=migrations.slice(0,7);
  openDatabase({dir,list:prior}).close();
  assert.throws(()=>openDatabase({dir,beforeCommit:n=>{if(n===8)throw Error('测试中断');}}));
  const old=openDatabase({dir,list:prior});try{assert.equal(old.version,7);}finally{old.close();}
  const next=openDatabase({dir});try{assert.equal(verifyBackup(next.preMigration.file),7);}finally{next.close();}
  assert.throws(()=>openDatabase({dir,list:prior}),e=>e.runtimeCode==='NEWER_SCHEMA');
});


test('V8-07 · 按同一来源恢复到空目录，托管主本、两段证据、签收边界和已用额度一致，不重复派工',async t=>{
  const {restore}=require('../../agent/database.cjs');
  const {demo,spec}=require('../../qa/cycles.cjs');
  const a=await demo(t),port=a.server.address().port;
  await a.start(spec('project'));
  const complete=await a.pump(24),original=await a.get(),stats=await a.get('/capacity/stats',{to:Date.now()+3600000});
  assert.equal(complete.status,'final');assert.equal(original.revision,5);
  await a.stop();
  const destination=require('node:path').join(tmp(t),'restored');
  const db=openDatabase({dir:a.dir});
  try{
    const backup=db.backup();
    assert.equal(verifyBackup(backup.file),migrations.length);
    restore(backup.file,destination);
    assert.throws(()=>restore(backup.file,destination),e=>e.runtimeCode==='EXISTING_DIR');
  }finally{db.close();}
  const live=await start({dir:destination,manualClock:true},port);
  try{
    const call=(url,body,status=200)=>live.call(url,body,status,{headers:{'x-jiepai-owner':a.owner}});
    const copy=client(await connect({...live,call},a.w,a.s));
    live.server.runtime.advance(Date.now()+3600000);
    assert.deepEqual(await copy.get(),original);
    const next=(await copy.get('/cycles')).current;
    assert.deepEqual(next.attempts,complete.attempts);
    assert.deepEqual(next.gates,complete.gates);
    assert.equal(next.status,'final');assert.equal(next.issued,4);
    assert.deepEqual((await copy.get('/capacity/stats',{to:stats.to})).items,stats.items);
    assert.equal((await live.call('/hosting'+a.query)).status,'personal');
  }finally{await live.stop();}
});
