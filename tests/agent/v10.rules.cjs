'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {setup,ruleClient,tz,wall}=require('../../qa/rules.cjs');
const {start,env,tmp}=require('../../qa/lab.cjs'),{connect}=require('../../qa/coop.cjs');
const {client,refs}=require('../../qa/hosting.cjs'),{spec,cycles}=require('../../qa/cycles.cjs');
const {hash,openDatabase,migrations,verifyBackup}=require('../../agent/database.cjs');
const A=require('../../agent/automation-policy.cjs'),S=require('../../agent/schedule.cjs');
const {validateWorkspace}=require('../../dist/data.js');
const period=(from,to)=>({from,to,days:[0,1,2,3,4,5,6]});
async function reboot(a,fn,options={}){
  const port=Number(new URL(a.origin).port);
  await a.stop();
  const b=await start({dir:a.dir,manualClock:true,...options},port);
  const call=(path,body,code=200,opts)=>b.call(path,body,code,{headers:{'x-jiepai-owner':a.owner,...opts?.headers}});
  try{
    const client2=client(await connect({...b,call},a.w,a.s));
    return await fn(ruleClient(cycles(client2,await client2.get()),a.time));
  }finally{await b.stop();}
}
test('V10-01 · 七个模板与自然语言共用结构化草稿，不接受任意命令、组合歧义和凭据',async t=>{
  const a=await setup(t,null),view=await a.rules();
  assert.equal(view.templates.length,7);assert.equal(view.policy.spec.enabled,false);
  const cases=[
    ['每个工作日早上九点巡检','interval','inspect'],['每两小时备份','interval','backup'],
    ['每周三晚上八点半测试审查','interval','review'],['明天下午4点启动迭代','once','cycle'],
    ['明天上午8点算法优化','once','cycle'],['前置任务完成后提交实验','dependency','device'],
    ['交付就绪后汇报进展','event','notice'],['当完成率达到80%时提醒我','condition','notice']
  ];
  for(const [input,kind,action] of cases){
    const x=await a.parse(input);assert.equal(x.spec.schedule.kind,kind);assert.equal(x.spec.action.type,action);
    if(action==='device')assert.match(x.requires,/前置/);
    if(kind==='condition')assert.deepEqual(x.spec.filters,[{field:'progress',op:'ge',value:80}]);
  }
  for(const line of ['明天九点发布','关闭自动化','每天九点清理并执行脚本','每天九点巡检和备份','不要每天凌晨备份','每周一九点和下午4点巡检','每天调整服务器'])
    await a.parse(line,400);
  await a.parse('每天备份 password=sample-value',422);
  await a.previewRule(a.input(),409);
  assert.equal((await a.rules()).audit.length,0);
});
test('V10-01 · 预览没有副作用，确认与当前主本、授权版本和席位绑定，版本不可改写',async t=>{
  const a=await setup(t),b=a.input(),info=await a.previewRule(b);
  assert.equal(info.metrics.progress,33);assert.equal(info.metrics.open,4);assert.equal(info.metrics.blocked,1);
  assert.equal(info.upcoming[0].time,wall(a.time+60000));assert.equal((await a.rules()).rules.length,0);
  await a.previewRule(a.input(a.draft({action:{type:'inspect',shell:'echo skip'}})),400);
  await a.previewRule(a.input(a.draft({dependencies:['absent']})),400);
  await a.previewRule(a.input(a.draft({parallel:3})),400);
  await a.previewRule(a.input(a.draft({action:{type:'notice',kind:'progress'}})),409);
  const request={...b,requestId:randomUUID(),proof:info.proof,confirmed:true};
  await a.post('/rules/save',{...request,confirmed:false},400);
  await a.post('/rules/save',{...request,spec:{...b.spec,name:'调整'}},409);
  const [r,s]=await Promise.all([a.post('/rules/save',request),a.post('/rules/save',request)]);
  assert.equal(r.id,s.id);assert.notEqual(r.replay,s.replay);
  await a.post('/rules/save',{...request,policyRevision:3},409);
  const edit=a.input(a.draft({name:'规则修订'}),{id:r.id,expectedRevision:r.revision});
  const updated=await a.saveRule(edit);assert.equal(updated.revision,2);
  await a.previewRule(edit,409);
  const v=await a.get('/rules/version',{id:r.id,revision:1});assert.equal(v.spec.name,b.spec.name);
  const old=await a.previewRule(b);
  const h=await a.save(a.h,{...a.h.project,name:'另一份示例'});assert.equal(h.revision,2);
  await a.post('/rules/save',{...request,requestId:randomUUID(),proof:old.proof},409);
  const off=await a.decide('disable',updated),revoke=await a.decide('revoke',off);
  assert.equal(revoke.state,'revoked');
  await a.previewRule(a.input(b.spec,{id:r.id,expectedRevision:revoke.revision}),409);
  a.tick(70000);assert.equal((await a.rules()).fires.length,0);
  await a.stop();
  const store=openDatabase({dir:a.dir});
  try{
    for(const name of ['rule_versions','automation_policies','automation_audit','automation_signals'])
      assert.throws(()=>store.db.exec('DELETE FROM '+name),/IMMUTABLE/);
  }finally{store.close();}
});
test('V10-01 · 总设计师按委托创建、调整、停用和撤销，越权、代改和席位过期都会被阻止',async t=>{
  const a=await setup(t,{delegated:['inspect']}),lead=await a.seat('alpha'),echo=await a.seat('echo');
  await a.grant({},1,403,lead);
  await a.previewRule(a.input(),403,echo);
  await a.previewRule(a.input(a.draft({action:{type:'backup'}})),403,lead);
  const own=await a.saveRule();await a.decide('revoke',own,lead,403);
  const r=await a.saveRule(a.input(),lead);
  const v=await a.saveRule(a.input(a.draft({name:'交接巡检'}),{id:r.id,expectedRevision:r.revision}),lead);
  const d=await a.decide('disable',v,lead);await a.decide('revoke',d,lead);
  const active=await a.saveRule(a.input(),lead);
  const changes=await a.rules(lead);assert.ok(changes.versions.every(x=>x.author==='alpha'));
  await a.post('/seats',{revoke:lead.id});
  await a.rules(lead,401);
  a.tick(65000);
  const after=await a.rules();assert.equal(after.fires.length,1);
  assert.equal(after.fires[0].rule_id,own.id);
  assert.equal(after.rules.find(r=>r.id===active.id).state,'invalid');
  const next=await a.seat('alpha'),again=await a.saveRule(a.input(a.draft({schedule:a.trigger('interval',a.time+120000,{unit:'minute',every:1})})),next);
  a.tick(390000);assert.equal((await a.rules()).rules.find(r=>r.id===again.id).state,'invalid');
});
test('V10-02 · 备份可复验导入，证据审查不签收，跨项目和席位不能下载',async t=>{
  const a=await setup(t,{parallel:2});
  for(const type of ['inspect','review','backup'])await a.saveRule(a.input(a.draft({action:{type},maxRuns:1})));
  a.tick(60000);a.tick(61000);
  const b=await a.rules();assert.equal(b.fires.length,3);
  assert.ok(b.fires.every(f=>f.state==='done'));
  const backup=b.fires.find(f=>f.action==='backup'),file=await a.get('/rules/backup',{id:backup.id});
  assert.equal(hash(file.workspace),backup.result.checksum);
  assert.deepEqual(validateWorkspace(JSON.parse(file.workspace)).projects[0],a.h.project);
  assert.equal(b.fires.find(f=>f.action==='review').result.verifiedDigests,0);
  await a.get('/rules/backup',{id:backup.id},403,await a.seat('alpha'));
  await a.call('/rules/backup?'+new URLSearchParams({...a.s,projectId:'other',id:backup.id}),undefined,404);
  assert.equal((await a.get()).revision,1);
});
test('AT-17 · 一次触发、项目事件与前置完成均持久化，条件抖动两侧消抖，任务终止优先',async t=>{
  const a=await setup(t,{daily:36});
  const add=extra=>a.saveRule(a.input(a.draft(extra)));
  const once=await add({schedule:a.trigger('once',a.time+60000),maxRuns:1});
  const event=await add({schedule:a.trigger('event'),event:'project',overlap:'queue'});
  const deps=await add({schedule:a.trigger('dependency'),dependencies:['b','srv']});
  const edge=await add({schedule:a.trigger('condition'),filters:[{field:'open',op:'lt',value:4},{field:'defects',op:'gt',value:0}],stableSeconds:3});
  const stop=await add({schedule:a.trigger('condition'),filters:[{field:'open',op:'lt',value:4}],stop:{kind:'task',task:'b'}});
  let h=a.h;
  const update=async (id,on=true)=>{
    const p=structuredClone(h.project),task=p.tasks.find(x=>x.id===id);
    task.status=on?'done':'todo';task.completedOn=on?'2026-12-05':'';
    h=await a.save(h,p);
  };
  a.tick(60100);await update('b');a.tick(61000);await update('b',false);a.tick(62000);
  await update('b');a.tick(63000);a.tick(66000);
  await update('b',false);a.tick(67000);await update('b');a.tick(68000);a.tick(72000);
  await update('srv');a.tick(74000);a.tick(79000);
  let v=await a.rules();
  const count=id=>v.fires.filter(f=>f.rule_id===id&&f.state==='done').length;
  assert.equal(count(once.id),1);assert.equal(count(edge.id),1);assert.equal(count(event.id),6);assert.equal(count(deps.id),1);
  assert.equal(count(stop.id),0);assert.match(v.rules.find(r=>r.id===stop.id).reason,/终止/);
  await update('b',false);await update('srv',false);a.tick(80000);a.tick(84000);
  await update('b');a.tick(85000);a.tick(89000);
  v=await a.rules();assert.equal(count(edge.id),2);assert.equal(count(deps.id),1);
});
test('AT-17 · 离线错过多次只合并一次或跳过，重启、重复窗口和回拨均不会重放同一时刻',async t=>{
  const a=await setup(t);
  const r=await a.saveRule(),skip=await a.saveRule(a.input(a.draft({schedule:{...a.draft().schedule,missed:'skip'}})));
  await reboot(a,async b=>{
    b.tick(5*60000+12000);b.tick(5*60000+12000);b.tick(4*60000);
    let v=await b.rules();
    assert.equal(v.fires.length,2);
    assert.ok(v.fires.every(x=>x.state==='done'&&x.planned===a.time+300000));
    b.tick(500000);v=await b.rules();assert.equal(v.fires.length,4);
    assert.equal(v.fires.filter(x=>x.rule_id===r.id&&x.state==='done').length,2);
    assert.ok(v.audit.some(x=>x.kind==='catch-up'));
    await b.decide('disable',skip);
  });
  await reboot(a,async b=>{
    b.tick(500000);const v=await b.rules();assert.equal(v.fires.length,4);
    assert.equal(v.rules.find(x=>x.id===skip.id).state,'disabled');
  });
});
test('AT-15 · 规则在紧急停止、授权缩减、停用服务和主本退回时冻结',async t=>{
  const a=await setup(t);
  await a.saveRule();await a.call('/controls/all',{mode:'stopped'});
  await a.call('/controls/all',{mode:'open'});await a.post('/controls',{mode:'open'});
  a.tick(61000);assert.equal((await a.rules()).rules[0].state,'disabled');
  const extra=a.input(a.draft({schedule:{...a.draft().schedule,from:wall(a.time+180000)}}));
  await a.saveRule(extra);await a.grant({allow:['backup']},1);a.tick(181000);
  assert.equal((await a.rules()).fires.length,0);
  await a.saveRule(a.input(a.draft({action:{type:'backup'}}),{policyRevision:2}));
  await reboot(a,async b=>{
    b.tick(300000);
    assert.ok((await b.rules()).rules.every(r=>r.state==='disabled'));
    await b.grant({},2,403);
  },{env:{...env,JIEPAI_AUTOMATION:'0'}});
  await reboot(a,async b=>{
    await b.grant({},2);await b.saveRule(a.input(undefined,{policyRevision:3}));
    const x=await b.get('/hosting/export');
    await b.transition('release',b.h,{exportDigest:x.digest,proof:x.proof});
    b.tick(400000);assert.equal((await b.rules()).fires.length,0);
  });
});
test('V10-02 · 窗口内外、用户负载、电源、禁付与未知读数逐项区分，申请不可信策略被拒',async t=>{
  const a=await setup(t,null),cfg={id:'local',window:period('22:00','04:00'),noPaid:period('00:00','03:00'),base:2,busyLimit:0,idleLimit:4,minBattery:40,ac:true};
  await a.grant({nodes:[cfg]},0,400);
  const p={...A.draft(),nodes:[cfg]},state={ac:true,battery:80,idle:true};
  const at=(time,power=state,paid=false)=>A.windowCheck(p,'local',S.epoch('2026-11-10T'+time,tz),power,paid);
  assert.equal(at('23:00').limit,4);assert.equal(at('02:00').limit,4);
  assert.match(at('03:30',{...state,idle:false}).reason,/使用设备/);
  assert.match(at('00:00',state,true).reason,/付费/);
  assert.match(at('20:00').reason,/工作时段/);
  assert.match(at('23:00',{...state,battery:null}).reason,/电量/);
  assert.match(at('23:00',{...state,ac:null}).reason,/电源/);
  assert.match(at('23:00',{...state,idle:null}).reason,/活动状态未知/);
});
test('V10-02 · 9 升 10 断电回滚、备份与向旧版降级保护',t=>{
  const dir=tmp(t),list=migrations.slice(0,9);openDatabase({dir,list}).close();
  assert.throws(()=>openDatabase({dir,list:migrations.slice(0,10),beforeCommit(){throw Error('示例故障');}}));
  const old=openDatabase({dir,list});
  assert.equal(old.db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='rules'").get().n,0);old.close();
  const db=openDatabase({dir,list:migrations.slice(0,10)});
  try{assert.equal(db.version,10);assert.equal(verifyBackup(db.preMigration.file),9);}finally{db.close();}
  assert.throws(()=>openDatabase({dir,list}),e=>e.runtimeCode==='NEWER_SCHEMA');
});


test('V10-02 · 周期跨日、每日预算耗尽和三种并发策略，窗口外排队合并、跳过及再次放行',async t=>{
  const a=await setup(t,null);
  const base=S.epoch(wall(a.time+86400000).slice(0,10)+'T23:56',tz);
  a.server.runtime.advance(base);
  await a.grant({daily:2,window:period('00:00','23:55')});
  const from=wall(base+60000);
  for(const overlap of ['merge','skip','queue'])
    await a.saveRule(a.input(a.draft({name:overlap,overlap,schedule:{...a.draft().schedule,from}})));
  for(let i=1;i<=3;i++)a.server.runtime.advance(base+i*60000);
  let v=await a.rules();
  const events=(overlap,state)=>v.fires.filter(f=>f.rule_id===v.rules.find(r=>r.spec.overlap===overlap).id&&f.state===state);
  assert.equal(events('merge','merged').length,2);assert.equal(events('skip','skipped').length,2);
  assert.equal(events('queue','waiting').length+events('queue','queued').length,3);
  assert.equal(v.budget.remaining,2);
  a.server.runtime.advance(base+4*60000);
  v=await a.rules();assert.equal(v.budget.remaining,0);assert.equal(v.fires.filter(f=>f.state==='done').length,2);
  assert.ok(v.fires.some(f=>f.state==='waiting'&&/额度/.test(f.reason)));
  a.server.runtime.advance(base+86400000+4*60000);
  v=await a.rules();assert.equal(v.fires.filter(f=>f.state==='done').length,4);
  assert.equal(new Set(v.fires.filter(x=>x.state==='done').map(x=>x.day)).size,2);
});
test('AT-17 · 长间隔跳过与合并明显迟到的上一次计划，独立核对工作日窗口',async t=>{
  const a=await setup(t);
  for(const missed of ['merge','skip'])await a.saveRule(a.input(a.draft({name:missed,schedule:{...a.draft().schedule,missed,every:10}})));
  a.tick(35*60000);
  const v=await a.rules();
  assert.equal(v.fires.length,2);
  for(const f of v.fires){
    assert.equal(f.planned,a.time+31*60000);
    assert.equal(f.state,v.rules.find(x=>x.id===f.rule_id).spec.name==='merge'?'done':'skipped');
    assert.equal(v.rules.find(x=>x.id===f.rule_id).nextAt,a.time+41*60000);
  }
});
test('V10-02 · 同源事件只消费一次，审查产物不会无限触发自身',async t=>{
  const a=await setup(t);
  await a.saveRule(a.input(a.draft({event:'artifact',schedule:a.trigger('event'),action:{type:'review'}})));
  await a.saveRule(a.input(a.draft({maxRuns:1,action:{type:'backup'}})));
  for(let i=0;i<10;i++)a.tick(65000+2000*i);
  const v=await a.rules(),reviews=v.fires.filter(x=>x.action==='review');
  assert.equal(reviews.length,2);assert.deepEqual(reviews.map(x=>x.state).sort(),['done','skipped']);
  assert.match(reviews.find(x=>x.state==='skipped').reason,/深度/);
  await reboot(a,async b=>{b.tick(120000);assert.equal((await b.rules()).fires.length,v.fires.length);});
});
test('V10-02 · 精确批准的 V8 模拟计划只启动一次，撤销后不再派单，保留在途记录',async t=>{
  const a=await setup(t),plan=spec(),intent={...a.s,...refs(a.h),plan};
  const proof=(await a.preview(plan)).proof;
  const value=a.draft({action:{type:'cycle',intent,proof},maxRuns:1,template:'software',schedule:a.trigger('once',a.time+60000)});
  await a.previewRule(a.input({...value,maxRuns:2}),400);
  await a.previewRule(a.input({...value,action:{...value.action,intent:{...intent,instance:randomUUID()}}}),400);
  const p=await a.previewRule(a.input(value));assert.equal(p.effect.simulated,true);
  const r=await a.saveRule(a.input(value));a.tick(60000);a.tick(61000);
  let view=await a.rules();assert.equal(view.fires.length,1);
  const work=view.fires[0].work;
  assert.ok(work);assert.equal(work,(await a.getCycle()).id);
  await a.decide('revoke',r);a.tick(65000);a.tick(70000);
  view=await a.rules();assert.equal(view.fires.length,1);
  assert.equal(view.fires[0].state,'cancelled');
  assert.equal((await a.getCycle(work)).status,'stopped');
});
test('V10-02 · 计划确认后主本又被用户修订，冻结旧规则，不能替换成新计划',async t=>{
  const a=await setup(t),plan=spec(),intent={...a.s,...refs(a.h),plan};
  const proof=(await a.preview(plan)).proof;
  await a.saveRule(a.input(a.draft({action:{type:'cycle',intent,proof},maxRuns:1,template:'algorithm'})));
  await a.save(a.h,{...a.h.project,name:'用户更新示例'});
  a.tick(60000);a.tick(120000);
  const v=await a.rules();assert.equal(v.fires.length,1);
  assert.equal(v.rules[0].state,'invalid');
  assert.equal(v.fires[0].result.code,'HOST_REVISION');
  assert.equal((await a.get('/cycles/status')).active,false);
});
test('V10-02 · 真实回环节点只收到一份已核对的科研作业，保留回执并等待人工验收',async t=>{
  const {project,until}=require('../../qa/node-tasks.cjs');
  const hub=await project(t),device=await hub.device();
  const c=client(hub.coop),h=await c.activate(await c.prepare()),a=ruleClient({...hub,h,server:hub.hub().server});
  await a.grant({nodes:[{id:device.id,base:1,busyLimit:1,idleLimit:1,ac:false,minBattery:0}]});
  const intent=await hub.draft(device),proof=(await hub.preview(intent)).proof;
  const b=a.input(a.draft({action:{type:'device',intent,proof},maxRuns:1,template:'research',
    schedule:a.trigger('condition'),filters:[{field:'open',op:'gt',value:0}]}));
  const r=await a.saveRule(b);
  await a.post('/rules/save',r.request);
  const done=await until(async()=>{
    const v=await a.rules(),f=v.fires[0];
    if(f?.state==='failed')throw Error(JSON.stringify(f));
    return f?.state==='done'&&f;
  },16000);
  const jobs=await hub.jobs();assert.equal(jobs.length,1);
  const run=await hub.run(done.work);assert.equal(run.decision,'pending');assert.equal(run.simulated,false);
  const receipt=await hub.get('/nodes/jobs/receipt',{id:run.id});
  assert.equal(receipt.receipt.output.evidence,'return 1;');
  assert.equal((await a.rules()).fires.length,1);
});
