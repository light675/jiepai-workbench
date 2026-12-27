'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {demo,task,spec,cycles}=require('../../qa/cycles.cjs');
const {refs,client}=require('../../qa/hosting.cjs');
const {connect}=require('../../qa/coop.cjs');
const {service}=require('../../qa/lab.cjs');
const {ready}=require('../../qa/ui-agent.cjs');
const {configFixture,file,codeText}=require('../../qa/real-lab.cjs');
const {hash}=require('../../agent/database.cjs');
const {register,sleep}=require('../../qa/cli-workflow.cjs');
const by=(c,k)=>c.steps.find(x=>x.task===k);
const one=changes=>spec('stage',{tasks:[task('b',1,changes)]});
test('AT-13 · 同一两阶段样例的阶段模式独立确认和开启，任何角色都不能代用户最终签收',async t=>{
  const a=await demo(t),plan=spec('stage'),requestId=randomUUID();
  const p=await a.preview(plan);
  const c=await a.start(plan,{requestId,proof:p.proof});assert.equal(c.spec.phases,2);
  assert.equal((await a.start(plan,{requestId,proof:p.proof})).id,c.id);
  assert.equal((await a.start({...plan,goal:'改动'},{requestId,proof:p.proof},409)).error,'REQUEST_REUSED');
  assert.equal((await a.start({...plan,limits:'改动'},{proof:p.proof},409)).error,'ACTIVE_CYCLE');
  const gated=await a.pump(8);assert.equal(gated.status,'gate');
  assert.equal(gated.phase,1);assert.equal(gated.attempts.length,2);assert.equal(gated.issued,2);
  assert.equal(by(gated,'join').run,null);assert.equal(by(gated,'doc').round,0);
  const stage=gated.gates[0];assert.equal(stage.kind,'phase-verified');
  assert.equal(stage.report.simulated,true);assert.ok(stage.report.items.every(x=>x.decisions.every(y=>y.pass)));
  const seat=await a.seat('alpha');
  await a.cmd(gated,'confirm',{},403,seat);
  await a.cmd(gated,'sign',{},400);
  await a.cmd(gated,'confirm',{gate:randomUUID()},409);
  const confirmed=await a.cmd(gated,'confirm');
  assert.equal((await a.pump(6)).status,'ready');
  assert.equal((await a.get()).revision,3);
  await a.cmd(confirmed,'startNext');
  const end=await a.pump(6);
  assert.equal(end.phase,2);assert.equal(end.status,'gate');
  const final=await a.cmd(end,'confirm');
  assert.equal(final.status,'final');
  await a.cmd(final,'sign',{},403,seat);
  assert.equal((await a.pump(20)).status,'final');
  assert.equal((await a.cmd(final,'sign')).status,'signed');
  await a.cmd(final,'sign',{},409);
  const signed=await a.getCycle();
  assert.equal(signed.gates.filter(x=>x.actor==='user'&&x.kind==='user-signed').length,1);
  const h=await a.get();
  assert.equal(h.revision,5);
  for(const item of plan.tasks){
    const entry=h.project.tasks.find(x=>x.id===item.taskId);
    assert.equal(entry.status,'done');assert.equal(entry.progressLog.length,1);assert.match(entry.progressLog[0].note,/模拟/);
  }
});
test('AT-13 · 全项目自主推进到最终待签收，内审归档绑定原始证据，手动撤回后禁止代签',async t=>{
  const a=await demo(t),plan=spec('project');
  await a.start(plan);
  const c=await a.pump(15);
  assert.equal(c.status,'final');assert.equal(c.issued,4);assert.equal(c.phase,2);
  assert.deepEqual(c.gates.map(x=>x.kind),['final-review','phase-verified','phase-verified']);
  const join=await a.run(by(c,'join').previous);
  assert.equal(join.application.status,'applied');assert.equal(join.simulated,true);
  const deps=join.dispatchContext.prerequisites;
  assert.deepEqual(deps.map(x=>x.taskId).sort(),['a','a1','a2','b','srv']);
  assert.equal(deps.filter(x=>x.source==='personal').length,3);
  assert.ok(deps.filter(x=>x.runId).every(x=>c.attempts.some(a=>a.run_id===x.runId&&a.evidence.artifact===x.artifact)));
  const h=await a.get(),p=h.project;
  Object.assign(p.tasks.find(t=>t.id==='b'),{status:'todo',completedOn:''});
  await a.save(h,p);
  const denied=await a.cmd(c,'sign',{},409);
  assert.equal(denied.error,'GATE_INCOMPLETE');
  assert.equal((await a.get()).revision,6);
  assert.equal((await a.getCycle()).gates.filter(x=>x.kind==='user-signed').length,0);
  await a.cmd(c,'takeover');
});
test('V8-02 · 基于真实附加依赖自动分阶段；错误顺序、擅改规则、漏任务和未预览授权均拒绝',async t=>{
  const a=await demo(t),p=spec('project',{auto:true}),v=await a.preview(p);
  assert.equal(v.spec.items.find(x=>x.id==='join').phase,2);
  assert.equal(v.spec.items.find(x=>x.id==='doc').phase,1);
  await a.preview({...p,tasks:p.tasks.slice(1)},400);
  await a.preview({...p,tasks:[...p.tasks,task('a')]},400);
  await a.preview({...p,tasks:[...p.tasks,task('b')]},400);
  await a.preview({...p,auto:false,tasks:[task('b',2),task('srv'),task('join'),task('doc')]},400);
  await a.preview({...p,tasks:[task('b',1,{member:'alpha'}),...p.tasks.slice(1)]},400);
  await a.preview({...p,extra:'未允许的选项'},400);
  await a.start({...p,goal:'降低要求'},{proof:v.proof},409);
  await a.start(p,{proof:v.proof,confirmed:false},400);
  await a.start(p,{proof:v.proof});
  assert.equal((await a.pump(12)).status,'final');
});
test('V8-02 · 显式预览切换影响，已有确认点不可追溯跨越，原始目标、预算及验收记录不变',async t=>{
  const a=await demo(t);const original=await a.start(spec());
  const gate=await a.pump(4);
  await a.cmd(gate,'mode',{mode:'project',goal:'覆盖'},400);
  await a.cmd(gate,'mode',{mode:'project'},409);
  const changed=await a.adjust(gate,'mode',{mode:'project'});
  assert.equal(changed.status,'gate');assert.equal(changed.revision,2);
  assert.equal(changed.spec.maxRuns,original.spec.maxRuns);
  assert.equal((await a.pump(5)).phase,1);
  await a.cmd(gate,'confirm',{},409);
  const ready=await a.cmd(changed,'confirm');
  await a.cmd(ready,'startNext');
  const final=await a.pump(6);
  assert.equal(final.status,'final');
  assert.equal(final.versions[1].mode,'stage');
  assert.equal(final.versions[0].mode,'project');
  assert.equal(final.gates.filter(x=>x.kind==='user-confirmed').length,1);
});
test('V8-02 · 暂停保持检查点、恢复、接管和紧急停机不代签，解除全局限制也不重开原计划',async t=>{
  const a=await demo(t);
  await a.start(spec());
  const f=await a.pump(2);const paused=await a.cmd(f,'pause');
  assert.equal((await a.pump(4)).status,'paused');
  assert.equal((await a.run(f.steps[0].run)).status,'paused');
  assert.equal((await a.get()).revision,1);
  await a.cmd(paused,'resume');
  const resumed=await a.pump(4);assert.equal(resumed.status,'gate');
  await a.cmd(resumed,'takeover');assert.equal((await a.pump(3)).status,'takeover');
  const current=await a.get();
  const next=cycles(a,current);
  await next.start(one({taskId:'join',scenarios:['delay']}));
  const active=await next.pump();
  await a.call('/controls/all',{mode:'stopped'});
  assert.equal((await next.getCycle()).status,'stopped');
  assert.equal((await a.run(active.steps[0].run)).status,'cancelled');
  await a.call('/controls/all',{mode:'open'});await a.post('/controls',{mode:'open'});
  assert.equal((await next.pump(3)).issued,1);
  assert.equal((await next.getCycle()).status,'stopped');
});


test('V8-03 · 连续目标保留部分达标的最佳结果，失败两次自动召开独立专题会，已通过分支不重复调度',async t=>{
  const a=await demo(t);
  const criteria=['引文正确','验收清单完整'].map(label=>({kind:'simulation',label}));
  await a.start(spec('stage',{tasks:[task('b',1,{criteria,scenarios:['incomplete','failure','failure','success']}),task('srv',1,{member:'beta'})]}));
  const stalled=await a.pump(11),s=by(stalled,'b');
  assert.equal(s.status,'meeting');assert.equal(s.round,3);
  assert.equal(by(stalled,'srv').round,1);
  assert.equal(s.best.score,1);assert.equal(s.best.round,1);
  assert.equal((await a.run(s.best.run)).decision,'rejected');
  const rows=stalled.attempts.filter(x=>x.task_id==='b');
  assert.equal(rows.length,3);assert.deepEqual(rows.map(x=>x.score),[0,0,1]);
  for(const i of [0,1])assert.equal((await a.run(rows[i].run_id)).previousId,rows[i+1].run_id);
  const req=await a.get('/meetings',{id:s.meeting});
  assert.equal(req.budget,8);assert.equal(req.state,'independent');
  assert.equal(req.used,0);
  let m=req;
  const seats=new Map();
  for(const id of req.members){
    const seat=await a.seat(id);seats.set(id,seat);
    m=await a.stage(m,'speak',{kind:'opinion',text:'第 '+id+' 位独立核对原始证据。'},seat);
    assert.equal(m.statements.length,1);
  }
  const lead=seats.get('alpha');
  m=await a.stage(m,'lock',{},lead);
  m=await a.stage(m,'speak',{kind:'objection',text:'不能用摘要代替核验'},seats.get('sigma'));
  m=await a.stage(m,'minutes',{},lead);
  m=await a.stage(m,'summarize',{minutes:{consensus:'保留原件',differences:'重试方式',decision:'基于原始证据补齐清单',
    responsible:'gamma',deadline:'下次检查'}},seats.get('echo'));
  m=await a.stage(m,'approve',{text:'维持原验收标准'},lead);
  assert.ok(m.used<=m.budget);assert.equal(m.summary.dissent.length,1);
  const current=await a.pump();
  await a.adjust(current,'recheck',{taskId:'b'});
  const end=await a.pump(6);
  assert.equal(end.status,'gate');
  assert.equal(by(end,'b').best.score,2);
  assert.equal(by(end,'srv').round,1);
  assert.equal((await a.run(by(end,'b').previous)).dispatchContext.rules.at(-1).source,s.meeting);
  assert.equal(end.attempts.length,5);
});
test('V8-02 · 任务临时指令即时失效旧结果，独立分支继续，汇合不提前开始',async t=>{
  const a=await demo(t);
  const start=await a.start(spec('project'));
  const prioritized=await a.adjust(start,'priority',{taskId:'srv',priority:999});
  assert.equal(prioritized.spec.items.find(x=>x.id==='srv').priority,999);
  const c=await a.pump(2),old=by(c,'b').run;
  const update=await a.adjust(c,'instruction',{taskId:'b',instruction:'增加空输入边界检查'});
  assert.equal(by(update,'b').hold,true);
  assert.equal(by(update,'join').hold,true);
  const snapshot=await a.pump(2);
  assert.equal(by(snapshot,'srv').status,'passed');
  assert.equal(by(snapshot,'join').round,0);
  assert.ok((await a.run(old)).recheck);
  assert.equal((await a.get()).project.tasks.find(x=>x.id==='b').status,'todo');
  const ok=await a.adjust(snapshot,'recheck',{taskId:'b'});
  await a.adjust(ok,'recheck',{taskId:'join'});
  const done=await a.pump(10);
  assert.equal(done.status,'final');
  assert.ok((await a.run(by(done,'b').previous)).dispatchContext.rules.some(x=>x.body.includes('空输入')));
});
test('V8-03 · 阶段目标达到总量上限后停止，恢复不提高阈值，未被同意的补充范围不得执行',async t=>{
  const a=await demo(t);
  await a.start({...one({scenarios:['failure']}),maxRuns:1});
  const c=await a.pump(8);assert.equal(c.status,'held');assert.equal(c.issued,1);
  await a.cmd(c,'resume',{maxRuns:3},400);
  await a.post('/cycles/impact',{id:c.id,version:c.version,action:'mode',mode:'project'},400);
  await a.cmd(c,'resume');const again=await a.pump(4);
  assert.equal(again.status,'held');assert.equal(again.issued,1);
  assert.equal((await a.get()).revision,1);
  const out=await a.get('/hosting/export');
  await a.transition('release',a.h,{proof:out.proof,exportDigest:out.digest},409);
  await a.cmd(again,'stop');
  const ended=await a.transition('release',a.h,{proof:out.proof,exportDigest:out.digest});
  assert.equal(ended.status,'draining');
});
test('V8-05 · 总设计师交接发生于运行中，迟到结果待人工核对，旧代次没有业务写入权',async t=>{
  const a=await demo(t);await a.start(one({}));
  await a.pump(2);
  const hold=(await a.get('/supervision')).lease;
  const body={expected:hold.epoch,action:'hold',confirmed:true,reason:'进行接管演练'};
  const held=await a.post('/supervision/leader',body);
  const attempts=await Promise.all(['primary','backup'].map(action=>a.post('/supervision/leader',
    {...body,expected:held.lease.epoch,action},[200,409])));
  assert.equal(attempts.filter(x=>x.lease).length,1);
  const c=await a.pump(2);assert.equal(c.steps[0].status,'recheck');
  assert.equal((await a.get()).revision,1);
  await a.adjust(c,'associate',{taskId:'b'});
  const checked=await a.pump(3);assert.equal(checked.status,'gate');
  assert.equal((await a.get()).revision,2);
});
test('V8-03 · 替身真实进程产生受控文件，完整摘要比对成功；摘要错误不能仅凭零退出码验收',async t=>{
  const f=configFixture(t,'success'),app=await service(t,{env:f.env,driver:f.driver});
  const a=client(await connect(app,ready())),reg=await register(app,f,'opencode',a.s);
  const h=await a.activate(await a.prepare()),q=cycles(a,h);
  async function recipe(expected){
    const probe=await reg.probe();
    return spec('project',{executor:'cli',maxRounds:1,maxRuns:1,allowNetwork:true,
      tasks:[{taskId:'b',phase:1,files:[file],write:[file],criteria:[{kind:'sha256',expected,label:'完整内容等于用户指定结果',file}],
        candidates:[{resource:reg.resource.id,model:reg.model.id,member:f.writer.id,checkId:probe.id}]}]});
  }
  async function end(){
    const until=Date.now()+18000;
    do{const x=await q.getCycle();if(x.status!=='running')return x;await sleep(120);}while(Date.now()<until);
    throw Error('替身没有回执');
  }
  await q.start(await recipe(hash('目标与实际结果不一致')));
  const bad=await end();
  assert.equal(bad.status,'held');assert.equal(bad.attempts[0].status,'rejected');
  const failed=await a.run(bad.steps[0].previous);
  assert.equal(failed.decision,'rejected');assert.equal(failed.local.exitCode,0);
  assert.equal((await a.get()).revision,1);
  await q.cmd(bad,'stop');
  await q.start(await recipe(hash(codeText.replace('return 1;','return 3;'))));
  const good=await end();
  assert.equal(good.status,'final');assert.ok(good.spec.simulated);
  assert.equal(good.attempts[0].score,1);
  assert.equal(good.gates[0].report.simulated,true);
  assert.equal((await a.get()).revision,2);
});


test('V8-04 · 授权候选读数到期只重新探测一次，未经余额核对不执行，原计划在核对后自动继续',async t=>{
  const f=configFixture(t,'success'),app=await service(t,{env:f.env,driver:f.driver,manualClock:true});
  const a=client(await connect(app,ready())),reg=await register(app,f,'opencode',a.s);
  const h=await a.activate(await a.prepare()),q=cycles(a,h),probe=await reg.probe();
  const account=async()=>(await a.get('/capacity')).pools.find(x=>x.id!=='mock');
  const pool=await account();
  const base={quota:pool.quota,kind:'reported',origin:'合成读数',remaining:2,used:0,parallel:1,reserved:0,confirmed:true};
  await a.post('/capacity/sample',{...base,expectedRevision:0,resetAt:Date.now()+450});
  const plan=spec('project',{executor:'cli',maxRounds:1,maxRuns:1,allowNetwork:true,
    tasks:[{taskId:'b',phase:1,files:[file],write:[file],criteria:[{kind:'sha256',expected:hash(codeText.replace('return 1;','return 3;')),label:'授权范围内的完整目标',file}],
      candidates:[{resource:reg.resource.id,model:reg.model.id,member:f.writer.id,checkId:probe.id}]}]});
  const id=(await q.start(plan)).id;
  await sleep(525);
  const advance=()=>app.server.runtime.advance(Date.now());
  advance();let p=await account();
  const until=Date.now()+12000;
  while(Date.now()<until&&p.probes[0]?.id===probe.id){advance();await sleep(75);p=await account();}
  assert.notEqual(p.probes[0]?.id,probe.id);assert.ok(p.blocked);assert.equal(p.remaining,null);
  for(let i=0;i<8;i++)advance();
  assert.equal((await account()).probes[0].id,p.probes[0].id);
  assert.equal((await q.getCycle()).issued,0);
  await a.post('/capacity/sample',{...base,expectedRevision:1,until:Date.now()+1800000,probeId:p.probes[0].id});
  let c=await q.getCycle();
  const deadline=Date.now()+12000;
  while(Date.now()<deadline&&c.status==='running'){advance();await sleep(80);c=await q.getCycle();}
  assert.equal(c.status,'final');assert.equal(c.id,id);assert.equal(c.issued,1);
  assert.equal(c.attempts.length,1);assert.equal((await account()).remaining,1);
});
