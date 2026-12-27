'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {storeFixture}=require('../../qa/lab.cjs');
const {build,transfer,connect}=require('../../qa/coop.cjs');
const cli=require('../../qa/cli-workflow.cjs');
const C=require('../../agent/capacity.cjs');
const M=require('../../agent/matching.cjs');
const {hash}=require('../../agent/database.cjs');
const {quotaId}=require('../../agent/resource-policy.cjs');
const actor={source:'http://127.0.0.1:18101',owner:hash('governor')};
const cap=a=>a.call('/capacity'+a.query);
const stat=(a,extra='')=>a.call('/capacity/stats'+a.query+'&all=1'+extra);
async function sample(a,extra={},status=200,options){
  const p=(await cap(a)).pools[0];
  return a.call('/capacity/sample',{...a.s,quota:p.quota,expectedRevision:p.revision,parallel:2,reserved:0,used:0,
    kind:'reported',remaining:1,origin:'合成读数',until:Date.now()+1800000,confirmed:true,...extra},status,options);
}
const rules=(a,data,target='project',rev=0,status=200)=>a.call('/capacity/rules',
  {...a.s,target,rules:data,expectedRevision:rev,confirmed:true},status);
async function direct(a,id='b'){
  const b=await a.freeze(id);
  return {bindingId:b.bindingId,expectedRevision:b.revision,executor:'mock',member:'gamma',scenario:'success',mode:'project',requestId:randomUUID()};
}
async function pair(t){
  const a=await build(t),other=transfer();other.projects[0].id=other.selected='second';
  const b=await connect(a,other,{...a.s,projectId:'second'});
  return [a,b];
}
test('V8-04 · 同一账号跨项目竞争最后一次额度，网络重放保持一个预留，执行前取消释放',async t=>{
  const [a,b]=await pair(t);
  assert.equal((await cap(a)).pools[0].remaining,null);
  assert.equal((await cap(a)).pools[0].quota,(await cap(b)).pools[0].quota);
  await sample(a);
  const bodies=await Promise.all([direct(a),direct(b)]);
  const records=await Promise.all(bodies.map(v=>a.call('/runs',v,[200,409])));
  const win=records.findIndex(x=>x.id);
  assert.equal(records[1-win].error,'BUDGET');
  assert.equal((await a.call('/runs',bodies[win])).id,records[win].id);
  assert.equal((await cap(b)).pools[0].active,1);
  await a.call('/runs/'+records[win].id+'/actions',{action:'cancel'});
  assert.equal((await cap(a)).pools[0].remaining,1);
  const run=await b.call('/runs',bodies[1-win]);
  b.advance(500);b.advance(2300);
  assert.equal((await b.run(run.id)).status,'succeeded');
  const x=(await cap(a)).pools[0];
  assert.deepEqual([x.remaining,x.active,x.used],[0,0,1]);
  const group=(await stat(a)).items[0];
  assert.deepEqual([group.samples,group.released,group.succeeded,group.firstRate],[1,1,1,null]);
  await sample(a,{expectedRevision:0},409);
  await sample(a,{used:1,remaining:5});
  assert.equal((await cap(b)).pools[0].remaining,5);
});
test('V8-04 · 全局、项目、单次、每日及节点限制叠加，等待名额时保留原排期，关键任务可用预留',async t=>{
  const [a,b]=await pair(t);await a.sync();await b.sync();
  await sample(a,{remaining:3,parallel:1,reserved:1});
  await a.order('b',{difficulty:'C'});await a.pulse();
  const first=await a.get('b');assert.equal(first.runId,null);assert.match(first.reason,/关键任务/);
  await b.order('b',{difficulty:'S'});await b.pulse();
  const core=await b.get('b');assert.ok(core.runId);assert.ok(core.critical);
  await b.drain();
  await rules(a,{daily:{calls:1}},'global');
  await sample(a,{remaining:2});
  await a.pulse();assert.match((await a.get('b')).reason,/全局当日/);
  await rules(a,{daily:{calls:2}},'global',1);
  await rules(a,{single:{seconds:2}});
  await a.pulse();assert.match((await a.get('b')).reason,/单次时长/);
  await rules(a,{nodes:[{node:'local',parallel:1,minDiskMB:999999999,minFreeMB:0,maxCpu:100,from:0,to:0}]},'project',1);
  await a.pulse();assert.match((await a.get('b')).reason,/资源不足/);
  await rules(a,{single:{seconds:4},total:{tokens:0},daily:{cents:0}},'project',2);await a.pulse();
  const started=await a.get('b');
  assert.equal(started.id,first.id);assert.ok(started.runId);
  const record=(await cap(a)).history[0];
  assert.equal(record.info.difficulty,'C');
  assert.equal(record.info.route[0].eligible,true);
  assert.equal(record.info.details.project,3);
  assert.equal((await stat(a,'&group=scope')).items.length,2);
  assert.equal((await stat(a,'&difficulty=S&kind=execution')).items.length,1);
  assert.equal((await stat(a,'&kind=meeting')).items.length,0);
});
test('V8-04 · 同一额度组跨模型、逻辑节点，未知费用与不可信的精度不能绕开上限',t=>{
  const store=storeFixture(t),db=store.db,req={actor,store};
  const q=quotaId(actor,{provider:'provider',alias:'Shared'});
  assert.equal(q,quotaId(actor,{provider:'Provider',alias:'shared'}));
  const s={instance:randomUUID(),generation:randomUUID(),projectId:'a'};
  const a=require('../../agent/records.cjs').scope(actor,s);
  const policy={...req,method:'POST',body:{...s,confirmed:true,target:'global',expectedRevision:0,rules:{conference:{calls:1},daily:{parallel:1}}}};
  C.route(policy,'/capacity/rules');
  const first={id:randomUUID(),quota:q,kind:'meeting',member:'delta',role:'tester',model:'A',node:'local-a',
    seconds:10,terms:'free',meeting:'topic',local:false};
  const second={...first,id:randomUUID(),model:'B',node:'remote-b'};
  const reserve=(key,j)=>store.write(()=>C.reserve(req,key,j));
  reserve(a,first);
  assert.throws(()=>reserve('b',second),/并发/);
  assert.equal(reserve(a,first).id,first.id);
  assert.throws(()=>reserve(a,{...first,seconds:18}),/同一请求/);
  store.write(()=>C.finish(db,first.id,'interrupted'));
  assert.equal(C.balance(db,q,Date.now()).active,1);
  store.write(()=>C.finish(db,first.id,'failed'));
  assert.throws(()=>reserve('b',second),/会议/);
  assert.throws(()=>reserve('b',{...second,meeting:'else',terms:'paid'}),/付费/);
  const paid={...second,meeting:'else',terms:'paid',cents:5};
  reserve('b',paid);
  store.write(()=>C.finish(db,paid.id,'succeeded'));
  const x=C.stats(db,actor,a,{all:'1',group:'node'}).items.find(x=>x.name==='remote-b');
  assert.equal(x.cents,null);assert.equal(x.tokens,null);
  assert.equal(x.unknownCents,1);
  // A missing invoice stays unknown in statistics. Budget accounting must still
  // keep the entire five-cent ceiling, so a second five-cent request exceeds nine.
  const update={...policy,body:{...policy.body,expectedRevision:1,rules:{total:{cents:9}}}};
  C.route(update,'/capacity/rules');
  assert.throws(()=>reserve(a,{...paid,id:randomUUID()}),/可靠上界|超过预算/);
});
test('V8-04 · 普通任务受限换用授权候选，核心任务保留原方案，能力、截止、历史与防饥饿',t=>{
  const store=storeFixture(t),req={actor,store},now=Date.now();
  const first=M.mock(actor,'gamma',2,{model:'unstable',grade:'A',reasons:['额度未知']});
  const second=M.mock(actor,'delta',3,{model:'candidate',grade:'A',node:'node2'});
  const task={difficulty:'B',deadline:now+30000};
  const pick=M.choose(req,'a',task,[first,second],now);
  assert.equal(pick.entry.model,'candidate');
  assert.deepEqual(pick.trace[0].reasons,['额度未知']);
  assert.throws(()=>M.choose(req,'a',{...task,critical:true},[first,second],now),/保留原资源/);
  assert.throws(()=>M.choose(req,'a',{...task,difficulty:'S'},[second],now),/最低能力/);
  assert.throws(()=>M.choose(req,'a',{...task,deadline:now+2900},[second],now),/时限/);
  const fresh={rank:999,created_at:now},old={rank:0,created_at:now-10*3600000};
  assert.equal(M.sort([fresh,old],now)[0],old);
  assert.equal(M.sort([fresh,{...old,rank:998,created_at:now,deadline:now+30000}],now)[0].rank,998);
});


test('V8-04 · 替身 CLI 的限额信号锁定同账号，原探测不解锁，新探测再核验，不能把订阅成本写成零',async t=>{
  let scenario='quota';
  const a=await cli.setup(t,()=>scenario);
  const initial=await a.prepare();
  const r=await a.call('/runs',initial.body);
  const failed=await cli.wait(a.call,r.id);
  assert.equal(failed.local.outcome,'QUOTA');
  const p=(await cap(a)).pools.find(x=>x.id!== 'mock');
  assert.ok(p.blocked);
  const input={quota:p.quota,expectedRevision:p.revision,remaining:2,probeId:initial.check.id};
  assert.equal((await sample(a,input,409)).error,'PROBE_REQUIRED');
  assert.equal((await sample(a,{...input,kind:'unknown',used:null,remaining:null},409)).error,'PROBE_REQUIRED');
  scenario='success';
  const retry=await a.prepare(r.id);
  assert.equal((await a.call('/runs',retry.body,409)).error,'BUDGET');
  await sample(a,{...input,probeId:retry.check.id});
  const newRun=await a.call('/runs',retry.body);
  const done=await cli.wait(a.call,newRun.id);
  assert.equal(done.status,'succeeded');
  assert.equal(done.previousId,r.id);
  assert.equal((await cap(a)).pools.find(x=>x.id!=='mock').remaining,1);
  const detail=(await stat(a)).items[0];
  assert.equal(detail.samples,2);assert.equal(detail.cents,null);assert.equal(detail.unknownCents,2);
  assert.equal(detail.rework,1);assert.equal(detail.rate,0.5);assert.equal(detail.simulated,true);
});
test('V8-04 · 额度过期仅标记等待，定时到达不能自行补满，座席不能变更预算',async t=>{
  const a=await build(t),seat=await a.seat('alpha');
  await sample(a,{},403,seat);
  await sample(a,{until:Date.now()+500,kind:'estimate'});
  assert.equal((await cap(a)).pools[0].kind,'estimate');
  await new Promise(done=>setTimeout(done,550));
  const expired=(await cap(a)).pools[0];
  assert.equal(expired.remaining,null);assert.equal(expired.kind,'unknown');assert.equal(expired.blocked,true);
  const body=await direct(a);
  assert.equal((await a.call('/runs',body,409)).error,'BUDGET');
  await sample(a,{origin:'完成单独核验'});
  assert.equal((await a.call('/runs',body)).status,'queued');
});
test('V8-04 · 不能证明 Token 硬上界的 CLI 在启动前阻断，解除限制后使用原请求号',async t=>{
  const a=await cli.setup(t),preview=await a.prepare();
  await rules(a,{single:{tokens:1000000}});
  assert.equal((await a.call('/runs',preview.body,409)).error,'BUDGET');
  assert.equal((await cap(a)).history.length,0);
  await rules(a,{single:{cents:0}},'project',1);
  const r=await a.call('/runs',preview.body);
  const done=await cli.wait(a.call,r.id);assert.equal(done.status,'succeeded');
  const history=(await cap(a)).history;
  assert.equal(history[0].actual_tokens,done.local.stats.usage.input+done.local.stats.usage.output);
});


test('V8-04 · 单独账号预算跨项目原子核对，修订失效或账号伪造均阻止覆盖',async t=>{
  const [a,b]=await pair(t);
  const {quota}= (await cap(a)).pools[0];
  const set=(v,rev,extra={},expected=200)=>v.call('/capacity/rules',{...v.s,quota,expectedRevision:rev,target:'account',confirmed:true,
    rules:{daily:{calls:1},single:{seconds:60},total:{cents:0}},...extra},expected);
  await set(a,0);
  await set(b,0,{},409);await set(b,1,{quota:'f'.repeat(64)},400);
  assert.equal((await cap(b)).pools[0].budget.revision,1);
  const bodies=await Promise.all([direct(a),direct(b)]);
  const results=await Promise.all(bodies.map(body=>a.call('/runs',body,[200,409])));
  const denied=results.find(x=>x.error);
  assert.equal(results.filter(x=>x.id).length,1);assert.match(denied.message,/账号当日调用次数/);
  assert.equal(denied.details.accountRevision,1);
  await set(b,1,{rules:{single:{seconds:0}}});
  const failure=await a.call('/runs',bodies[results.indexOf(denied)],409);
  assert.match(failure.message,/账号单次时长/);
  await set(a,2,{rules:{}});
  assert.ok((await b.call('/runs',bodies[results.indexOf(denied)])).id);
});
