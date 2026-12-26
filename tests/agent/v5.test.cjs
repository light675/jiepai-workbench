'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const WS=require('ws');
const {build,catalog}=require('../../qa/coop.cjs');
const {tmp}=require('../../qa/lab.cjs');
const {openDatabase,migrations,verifyBackup}=require('../../agent/database.cjs');
const {configFixture}=require('../../qa/real-lab.cjs');
const {leaseMs}=require('../../agent/queue.cjs');
const minutes={consensus:'复用编号',differences:'重试次数',decision:'重复上传必须幂等',responsible:'gamma',deadline:'周五验收',newTitle:'验证断线续传'};
test('V5-02 · 模型进程退出不表示证据可用，区分文件名、无效引文和拿新文冒充原文',()=>{
  const {collect}=require('../../agent/workbox.cjs');
  const snapshot={files:[{name:'client.cjs',text:'const x=1;'}]};
  const before={summary:'修改返回值',file:'client.cjs',evidence:'x=1;',edits:[{before:'x=1;',after:'x=2;',file:'client.cjs'}]};
  for(const [patch,code] of [[{file:'server.cjs'},'PROOF_FILE'],[{evidence:'x'},'PROOF_LENGTH'],
    [{evidence:'x=2;'},'PROOF_AFTER'],[{evidence:'line 1: x=1;'},'PROOF_QUOTE']]){
    assert.throws(()=>collect(null,snapshot,{...before,...patch},['client.cjs']),e=>e.status===422&&e.code===code);
  }
});
test('V5-01 · 双端并行，驳回或仅有验收决定时集成不得提前启动，重派并回写后才放行',async t=>{
  const a=await build(t);await a.sync();
  await a.order('b',{paths:['client']});await a.order('srv',{paths:['server']});await a.order('join');
  const q=await a.pulse();
  assert.equal(q.orders.filter(o=>o.runId).length,2);assert.equal((await a.get('join')).state,'waiting');
  assert.notEqual((await a.get('b')).member,(await a.get('srv')).member);
  await a.drain();await a.review('b');const prev=await a.get('srv');
  await a.review('srv','reject');await a.pulse();assert.equal((await a.get('join')).runId,null);
  await a.order('srv',{previous:prev.id});await a.drain();
  const r=await a.review('srv','complete','none');await a.pulse();
  assert.equal((await a.get('join')).runId,null);
  const url='/applications/'+r.application.id;
  await a.call(url+'/prepare',{version:r.version,generation:a.s.generation,digest:r.digest});await a.pulse();
  assert.equal((await a.get('join')).runId,null);
  await a.call(url+'/ack',{status:'applied',version:r.version,marker:r.application.id});
  await a.pulse();const join=await a.run((await a.get('join')).runId);
  assert.equal(join.status,'queued');
  const refs=join.dispatchContext.prerequisites;
  assert.deepEqual(refs.filter(x=>x.artifact).map(x=>x.taskId).sort(),['b','srv']);
  assert.equal(refs.filter(x=>x.source==='personal').length,3);
  assert.equal((await a.get('srv')).previous,prev.id);
});
test('V5-01 · 只采纳进度或回写冲突不能解锁，旧手工派工入口没有绕行权限',async t=>{
  const a=await build(t);await a.sync();
  await a.order('b');await a.order('srv');await a.drain();await a.review('b','progress');await a.review('srv','complete','conflict');
  const b=await a.freeze('join'),body={requestId:randomUUID(),bindingId:b.bindingId,expectedRevision:b.revision,member:'alpha',executor:'mock',scenario:'success',mode:'project'};
  assert.equal((await a.call('/runs',body,409)).error,'DEPENDENCY');
  const tasks=catalog();tasks.find(i=>i.id==='b').status='done';tasks.find(i=>i.id==='srv').status='done';await a.sync(tasks,1);
  assert.equal((await a.call('/runs',body,409)).error,'DEPENDENCY');
  assert.equal((await a.get('b')).state,'progress');assert.equal((await a.get('srv')).state,'conflict');
});
test('V5-01 · 悬空、自引用、跨项目、互依和隐式父子等待都回滚，母任务仍须单独确认',async t=>{
  const a=await build(t);await a.sync();
  for(const [id,patch,expected] of [['b',{extra:['missing']},'DANGLING'],['b',{extra:['b']},'SELF'],['b',{projectId:'q'},'CROSS_PROJECT'],
    ['b',{extra:['join']},'CYCLE'],['a1',{extra:['a']},'CYCLE']]){
    const tasks=catalog();Object.assign(tasks.find(x=>x.id===id),patch);
    assert.equal((await a.sync(tasks,1,false,409)).error,expected);
  }
  const tasks=catalog();tasks[0].status='todo';
  await a.sync(tasks,1);await a.order('b');await a.pulse();assert.equal((await a.get('b')).state,'waiting');
  await a.order('a',{},409);
  await a.sync(catalog(),2);await a.pulse();assert.ok((await a.get('b')).runId);
  assert.equal((await a.sync(tasks,2,false,409)).error,'PLAN_CHANGED');
});
test('V5-01 · 切换串行及恢复并发保留所有附加前置，撤销完成使下游处于待复核',async t=>{
  const a=await build(t);await a.sync(catalog(),0,true);
  await a.order('b');await a.order('srv');await a.order('join');
  let state=await a.pulse();assert.equal(state.orders.filter(x=>x.runId).length,1);
  await a.sync(catalog(),1,false);await a.drain();
  await a.review('b');await a.review('srv');const job=await a.get('join');assert.ok(job.runId);
  state=await a.list();const tasks=state.graph.tasks;
  assert.deepEqual(tasks.find(x=>x.id==='join').extra,['b','srv']);
  tasks.find(x=>x.id==='srv').status='todo';await a.sync(tasks,state.graph.revision,true);
  assert.match((await a.run(job.runId)).recheck,/前置/);a.advance(500);assert.equal((await a.run(job.runId)).status,'cancelled');
});
test('V5-02 · 两个席位并发抢单，单次租约，错误角色不消耗资源，重复请求不创建第二单',async t=>{
  const a=await build(t);await a.sync();const b=await a.seat('beta'),m=await a.seat('gamma');
  const spec=await a.spec('b',{method:'claim',paths:['SRC/send.js']});
  const [one,two]=await Promise.all([a.call('/orders',spec),a.call('/orders',spec)]);
  assert.equal(one.id,two.id);await a.pulse();
  const o=await a.get('b');assert.equal(o.state,'claimable');
  const results=await Promise.all([b,m].map(auth=>a.action(o,'claim',{},[200,409],auth)));
  assert.equal(results.filter(x=>x.runId).length,1);assert.equal(results.filter(x=>x.error==='ORDER_CHANGED').length,1);
  assert.ok((await a.get('b')).leaseUntil>Date.now());assert.equal((await a.call('/runs'+a.query)).active.length,1);
  await a.order('srv',{method:'claim',role:'tester'});await a.pulse();
  assert.equal((await a.action(await a.get('srv'),'claim',{},409,b)).error,'ROLE');
  assert.equal((await a.get('srv')).runId,null);
  assert.equal((await a.call('/orders',{...spec,paths:[]},409)).error,'REQUEST_REUSED');
});
test('V5-02 · 相同文件夹与大小写冲突排队，插队、暂停、改派、确认停止后重新接管',async t=>{
  const a=await build(t);await a.sync();
  const first=await a.order('b',{paths:['Src'],scenario:'delay',method:'assign',member:'beta'});
  const o=await a.order('srv',{paths:['src/Retry.js']});
  const held=await a.action(first,'pause');
  const changed=await a.action(held,'reassign',{member:'gamma'});assert.equal(changed.member,'gamma');assert.ok(changed.held);
  await a.action(o,'front');await a.action(changed,'resume');await a.pulse();
  const running=await a.get('srv');assert.equal(running.state,'running');assert.match((await a.get('b')).reason,/占用/);
  assert.equal((await a.action(running,'reassign',{member:'alpha'},409)).error,'CHECK_REQUIRED');
  const paused=await a.action(running,'pause');assert.equal(paused.state,'paused');await a.pulse();assert.equal((await a.get('b')).runId,null);
  const resumed=await a.action(paused,'resume');const cancelled=await a.action(resumed,'takeover');
  assert.equal(cancelled.state,'cancelled');await a.pulse();assert.equal((await a.get('b')).state,'running');
});
test('V5-02 · 租约超时保持范围排他，核对后人工续租，紧急停止不因调度恢复而重启',async t=>{
  const a=await build(t);await a.sync();
  await a.order('b',{scenario:'delay',paths:['src']});await a.order('srv',{paths:['src/test.js']});
  await a.pulse();a.advance(leaseMs+200);
  const lost=await a.get('b');assert.equal(lost.state,'interrupted');assert.equal((await a.get('srv')).runId,null);
  a.advance(0);await a.pulse();assert.equal((await a.get('b')).state,'interrupted');
  assert.equal((await a.get('b')).leaseUntil,lost.leaseUntil);
  const live=await a.action(lost,'check');assert.equal(live.state,'running');
  await a.call('/controls/all',{mode:'stopped'});await a.pulse();
  assert.equal((await a.get('b')).state,'cancelled');assert.equal((await a.list()).control,'stopped');
  await a.call('/controls/all',{mode:'open'});await a.pulse();assert.equal((await a.get('srv')).runId,null);
  await a.call('/controls',{...a.s,mode:'open'});await a.pulse();assert.ok((await a.get('srv')).runId);
});
test('V5-02 · 成员提议须审批，席位不能操作他人项目或直接运行，撤权即时生效',async t=>{
  const a=await build(t);await a.sync();
  const writer=await a.seat('gamma'),lead=await a.seat('alpha');
  const proposed=await a.order('b',{},200,writer);
  await a.pulse();assert.equal((await a.get('b')).state,'proposed');
  await a.action(proposed,'approve',{},403,writer);
  await a.action(proposed,'approve',{},200,lead);await a.pulse();assert.ok((await a.get('b')).runId);
  await a.call('/orders'+a.query.replace('projectId=p','projectId=q'),undefined,403,writer);
  await a.call('/runs'+a.query,undefined,403,writer);
  await a.call('/seats',{...a.s,revoke:writer.id});await a.call('/orders'+a.query,undefined,401,writer);
});
test('V5-03 · 影响计划的私聊更新上下游，未批准提议不生效，总设计师按用户要求重排，非关联任务仍可验收',async t=>{
  const a=await build(t);await a.sync();
  await a.order('b');await a.order('doc');await a.order('join');await a.drain();
  const r=await a.run((await a.get('b')).runId);
  await a.msg({channel:'gamma',text:'普通提问'});assert.equal((await a.list()).directives.length,0);
  const lead=await a.seat('alpha');
  await a.msg({channel:'gamma',text:'改动协议编号',impact:true});
  const d=(await a.list()).directives[0];
  assert.equal(d.revision,1);assert.equal((await a.get('join')).state,'decision');
  assert.match((await a.run(r.id)).recheck,/修订/);
  await a.call('/runs/'+r.id+'/reviews',{version:r.version,decision:'complete'},409);await a.review('doc');
  const body={...a.s,id:d.id,action:'dismiss',revision:1,reason:'重新排队并同步接口'};
  assert.equal((await a.call('/directives',body,403,lead)).error,'USER_FIRST');
  await a.call('/directives',{...body,action:'accept'},200,lead);
  await a.order('b');await a.pulse();const fresh=await a.run((await a.get('b')).runId);
  assert.equal(fresh.dispatchContext.rules[0].body,'改动协议编号');
  await a.msg({channel:'alpha',text:'按另一方案委派',purpose:'delegate'},200,lead);
  const newer=(await a.list()).directives[0];assert.equal(newer.status,'proposed');
  assert.equal((await a.call('/directives',{...body,id:newer.id,revision:2,action:'accept'},409,lead)).error,'USER_FIRST');
});
test('V5-03 · 项目主题、双人私聊与归档，引用、附件和点名的访问边界，跨会话不可直接引用',async t=>{
  const a=await build(t),member=await a.seat('gamma'),tester=await a.seat('delta');
  const topic=await a.call('/topics',{...a.s,kind:'pair',label:'重传方案',audience:['gamma','beta']},200,member);
  const data=Buffer.from('透明的验收附件').toString('base64');
  const post={...a.s,channel:topic.id,name:'规范.md',mime:'text/markdown',data,confirmed:true};
  const file=await a.call('/attachments',post);assert.equal(file.channel,topic.id);
  const img=await a.call('/attachments',{...post,mime:'image/png',name:'示例.png',
    data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4//8/AwAI/AL+NmaAMAIAAAAASUVORK5CYII='});
  const first=await a.msg({channel:topic.id,mentions:['gamma'],attachments:[file.id,img.id]});
  const next=await a.msg({channel:topic.id,ref:first.id,text:'已复核'},200,member);
  assert.ok(next.seq>first.seq);
  const load=auth=>a.call('/messages'+a.query+'&channel='+topic.id,undefined,auth===tester?403:200,auth);
  assert.equal((await load(member)).items[1].quote.text,'本轮验证');
  assert.equal((await load(tester)).error,'PRIVATE');
  const download=a.query+'&id='+file.id;
  assert.equal((await a.call('/attachments'+download,undefined,200,member)).data,data);
  await a.call('/attachments'+download,undefined,403,tester);
  await a.msg({ref:first.id},403);await a.msg({attachments:[file.id]},403);await a.msg({channel:topic.id,mentions:['delta']},400);
  await a.call('/attachments',{...post,data:Buffer.from('password=not-for-chat').toString('base64')},422);
  await a.call('/topics',{...a.s,id:topic.id,action:'archive'});await a.msg({channel:topic.id},409);
  await a.call('/topics',{...a.s,id:topic.id,action:'restore'});assert.equal((await load(member)).items.length,2);
  const calls=await a.call('/calls'+a.query);assert.equal(calls.items.length,0);
});
test('V5-03 · 已确认公告需要生效范围、来源与版本替代链，成员无权悄悄更换',async t=>{
  const a=await build(t);await a.sync();
  const body={...a.s,code:'协议',body:'字节序',affected:['srv'],source:'设计复核'};
  const r=await a.call('/bulletins',body);assert.deepEqual(r.affected,['srv','join']);
  await a.call('/bulletins',body,409);await a.call('/bulletins',{...body,supersedes:r.id},403,await a.seat('gamma'));
  const n=await a.call('/bulletins',{...body,supersedes:r.id,body:'确认大端序'});
  assert.equal(n.revision,2);assert.equal((await a.call('/bulletins'+a.query)).items[0].supersedes,r.id);
});
test('V5-04 · 真实 WebSocket 限同源、凭单一次使用、断线按序补齐且不携带工作区私聊正文',async t=>{
  const a=await build(t);const url=a.origin.replace('http:','ws:')+'/api/agent/stream';
  const stolen=new WS(url,{origin:'http://127.0.0.1:2'});
  const [error]=await once(stolen,'error');assert.match(error.message,/403/);
  async function connect(ticket,after=0,fail=false){
    const socket=new WS(url,{origin:a.origin});await once(socket,'open');
    const pending=once(socket,fail?'close':'message',{signal:AbortSignal.timeout(5000)});
    socket.send(JSON.stringify({ticket,after}));
    const [payload]=await pending;
    if(fail)assert.equal(payload,1008);
    return {socket,...(fail?{}:JSON.parse(payload.toString()))};
  }
  const {ticket}=await a.call('/stream-ticket',a.s);
  const first=await connect(ticket);assert.equal(first.items.length,0);
  const wait=once(first.socket,'message',{signal:AbortSignal.timeout(5000)});
  await a.msg({text:'只在会话里可见'});
  const live=JSON.parse((await wait)[0].toString());assert.doesNotMatch(JSON.stringify(live),/只在会话/);
  first.socket.terminate();await connect(ticket,0,true);
  const x=await a.msg();await a.msg({projectId:'q'});const y=await a.msg();
  const second=await connect((await a.call('/stream-ticket',a.s)).ticket,live.after);
  assert.deepEqual(second.items.map(i=>i.entity),[x.id,y.id]);assert.ok(second.items[0].seq>live.after);
  const none=await connect((await a.call('/stream-ticket',a.s)).ticket,second.after);
  assert.deepEqual(none.items,[]);second.socket.terminate();none.socket.terminate();
});
test('V5-05 · 首轮独立、用户旁听、审计异议、记录人纪要、在任总设计师批准后生成任务决定',async t=>{
  const a=await build(t);await a.sync();
  const lead=await a.seat('alpha'),sec=await a.seat('echo'),audit=await a.seat('sigma');
  let r=await a.meeting({taskId:'b'},audit);assert.equal(r.state,'proposed');
  await a.stage(r,'convene',{},audit,403);
  r=await a.stage(r,'convene',{},lead);
  r=await a.stage(r,'speak',{kind:'opinion',text:'锁定前不可见'},lead);
  assert.equal((await a.read(r,sec)).statements.length,0);assert.equal((await a.read(r)).statements.length,0);
  assert.equal((await a.read(r,lead)).statements.length,1);
  await a.stage(r,'lock',{},lead,409);await a.stage(r,'speak',{kind:'opinion',text:'改答'},lead,409);
  r=await a.stage(r,'speak',{kind:'opinion',text:'记录风险'},sec);
  r=await a.stage(r,'speak',{kind:'opinion',text:'存在重复请求'},audit);
  r=await a.stage(r,'lock',{},lead);
  assert.equal(r.turn,2);assert.equal(r.statements.length,3);
  r=await a.stage(r,'speak',{kind:'objection',text:'反对忽略日志'},audit);
  r=await a.stage(r,'speak',{kind:'review',text:'请复核两端'});
  await a.stage(r,'next',{},lead,409);
  r=await a.stage(r,'minutes',{},lead);
  await a.stage(r,'summarize',{minutes},audit,403);
  r=await a.stage(r,'summarize',{minutes},sec);
  assert.equal(r.summary.dissent[0].text,'反对忽略日志');assert.equal((await a.list()).directives.length,0);
  await a.stage(r,'approve',{text:'尝试越权'},sec,403);await a.stage(r,'approve',{text:'未经签署'},undefined,403);
  r=await a.stage(r,'approve',{text:'保留日志及异议，先做验证'},lead);
  assert.ok(r.draftId);assert.equal((await a.list()).directives[0].source,r.id);
  await a.stage(r,'terminate',{text:'重复提交'},undefined,409);
});
test('V5-05 · 预算耗尽和用户终止，不完整的首轮不能被批准或重复消费',async t=>{
  const a=await build(t),lead=await a.seat('alpha');
  let r=await a.meeting({budget:1});
  r=await a.stage(r,'speak',{kind:'opinion',text:'保留回执'},lead);
  assert.equal(r.remaining,0);
  assert.equal((await a.stage(r,'speak',{kind:'opinion',text:'未能提交'},await a.seat('echo'),409)).error,'BUDGET');
  r=await a.stage(r,'lock');assert.equal(r.state,'minutes');
  r=await a.stage(r,'summarize',{minutes,recorded:true});
  assert.equal((await a.stage(r,'approve',{text:'仍要批准'},lead,409)).error,'INCOMPLETE');
  const stopped=await a.stage(r,'terminate',{text:'预算不足，暂不修改'});
  assert.equal(stopped.state,'terminated');assert.equal(stopped.used,1);assert.equal((await a.list()).directives.length,0);
});
test('V5-05 · CLI 测试替身仅对命名成员运行一次，预览不扣费，授权文件版本变化时拒绝执行',async t=>{
  const fixture=configFixture(t),a=await build(t,{env:fixture.env,driver:fixture.driver});
  const {config,writer,code}=fixture;
  await a.sync();await a.call('/teams',{...a.s,expectedRevision:0,action:'save',config});
  await a.call('/execution/activate',{...a.s,code});
  const check=await a.call('/execution/probe',{...a.s,resource:'codex'});
  const unaddressed=await a.msg({channel:'team',text:'请分析'});
  const target={...a.s,channel:'team',resource:'codex',member:writer.id,model:config.models[0].id,teamRevision:1,checkId:check.id,taskId:'b'};
  const preview=body=>a.call('/calls/preview',body);
  assert.equal((await a.call('/calls/preview',{...target,messageId:unaddressed.id},403)).error,'NOT_NAMED');
  const m=await a.msg({mentions:[writer.id],files:['src/retry.cjs']});
  const body={...target,messageId:m.id,includeFiles:true},p=await preview(body);
  assert.equal(p.plan.fixture,true);assert.match(p.input,/maxAttempts/);
  const list=async()=> (await a.call('/calls'+a.query)).items;
  assert.equal((await list()).length,0);
  const request={...body,proof:p.proof,confirmed:true,requestId:randomUUID()};
  const [c,d]=await Promise.all([a.call('/calls',request),a.call('/calls',request)]);
  assert.equal(c.id,d.id);
  for(let i=0;i<100&&(await list())[0].state==='running';i++)await new Promise(ok=>setTimeout(ok,50));
  const calls=await list();assert.equal(calls.length,1);assert.equal(calls[0].state,'succeeded',calls[0].reason);
  const messages=await a.call('/messages'+a.query+'&channel=team');assert.equal(messages.items.at(-1).purpose,'fixture');
  require('node:fs').appendFileSync(require('node:path').join(fixture.root,'src/retry.cjs'),'\n// updated');
  assert.equal((await a.call('/calls',{...request,requestId:randomUUID()},409)).error,'FILE_CHANGED');
});
test('V5-06 · V4 升级自动备份，保留会话、控制状态及旧库可读性',t=>{
  const dir=tmp(t),old=openDatabase({dir,list:migrations.slice(0,4)});
  old.db.prepare("INSERT INTO messages(id,scope,channel,speaker,body,task_id,impact,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(randomUUID(),'p','alpha','user','迁移样例','',0,1);
  old.db.prepare("INSERT INTO controls VALUES('p','stopped',1,'u')").run();old.close();
  const db=openDatabase({dir});
  try{
    assert.equal(verifyBackup(db.preMigration.file),4);assert.equal(db.db.prepare('SELECT body FROM messages').get().body,'迁移样例');
    assert.equal(db.db.prepare('SELECT mode FROM controls').get().mode,'stopped');
  }finally{db.close();}
});
test('V5-01 · 原始前置未确认时允许入队，确认后补齐最新快照，只允许改变前置完成状态',async t=>{
  const a=await build(t);
  a.w.projects[0].tasks[0].status='todo';a.w.projects[0].tasks[0].completedOn='';
  await a.sync(catalog(a.w));await a.order('b');await a.pulse();
  assert.equal((await a.get('b')).state,'waiting');
  a.w.projects[0].tasks[0].status='done';a.w.projects[0].tasks[0].completedOn='2026-01-10';
  await a.sync(catalog(a.w),1);await a.pulse();
  const o=await a.get('b');assert.equal(o.state,'waiting');
  const context=require('../../dist/project-access.js').context(a.w,'p','b');
  const bad=structuredClone(context);bad.task.title='其他任务';
  await a.action(o,'refresh',{context:bad},400);
  const next=await a.action(o,'refresh',{context});assert.equal(next.revision,2);
  await a.pulse();const job=await a.run((await a.get('b')).runId);
  assert.equal(job.input.context.predecessor.status,'done');assert.equal(job.revision,2);
});
test('V5-02 · 缩小 CLI 读写清单，非授权范围、同文件直接派发和过期确认不得绕过队列',async t=>{
  const files=['src/retry.cjs','src/test.cjs'],f=configFixture(t,'slow',{files,write:files});
  require('node:fs').writeFileSync(require('node:path').join(f.root,files[1]),'const value=1;');
  const a=await build(t,{driver:f.driver,env:f.env});
  await a.sync();
  await a.call('/teams',{...a.s,action:'save',expectedRevision:0,config:f.config});
  await a.call('/execution/activate',{...a.s,code:f.code});
  const check=await a.call('/execution/probe',{...a.s,resource:'opencode'});
  const spec={member:f.writer.id,resource:'opencode',model:f.config.models[1].id,checkId:check.id,write:[files[0]],files:[files[0]]};
  const fields=async id=>({bindingId:(await a.freeze(id)).bindingId,expectedRevision:1,teamRevision:1});
  const b=await fields('b'),other=await fields('srv');
  assert.equal((await a.call('/execution/preview',{...b,...spec,write:[files[1]]},403)).error,'FILE_DENIED');
  await a.call('/execution/preview',{...b,...spec,files:['other.cjs']},403);
  const v=await a.call('/execution/preview',{...b,...spec}),p=await a.call('/execution/preview',{...other,...spec});
  assert.doesNotMatch(v.input,/const value=1/);
  const raw={...other,...spec,proof:p.proof,mode:'stage',executor:'opencode',requestId:randomUUID(),confirmed:true};
  assert.equal((await a.call('/runs',{...raw,files},409)).error,'BASE_CHANGED');
  const req={...a.s,...b,requestId:randomUUID(),mode:'stage',method:'assign',member:spec.member,executor:'opencode',
    candidates:[{...spec,proof:v.proof}],confirmation:true,paths:[],planRevision:1};
  await a.call('/orders',req);
  const q=await a.pulse();assert.ok(q.orders[0].runId);
  assert.equal((await a.call('/runs',raw,409)).error,'WRITE_BUSY');
  await a.call('/controls/project',a.s);
  const done=await require('../../qa/cli-workflow.cjs').wait(a.call,q.orders[0].runId);
  assert.equal(done.status,'cancelled');await a.pulse();assert.equal((await a.get('b')).leaseUntil,null);
});
test('V5-05 · 会议模型调用在启动前预留预算，首轮输入不包含他人意见，中止时保留用量与退出回执',async t=>{
  const f=configFixture(t,'slow'),a=await build(t,{env:f.env,driver:f.driver});
  await a.call('/teams',{...a.s,expectedRevision:0,action:'save',config:f.config});
  await a.call('/execution/activate',{...a.s,code:f.code});
  const check=await a.call('/execution/probe',{...a.s,resource:'codex'});
  let r=await a.meeting({members:[f.lead.id,f.writer.id],chair:f.lead.id,secretary:f.writer.id,budget:2});
  r=await a.stage(r,'speak',{speaker:f.lead.id,recorded:true,text:'隐藏的独立计划',kind:'opinion'});
  const body={...a.s,channel:r.id,meetingId:r.id,kind:'opinion',member:f.writer.id,resource:'codex',model:f.config.models[0].id,teamRevision:1,checkId:check.id};
  const v=await a.call('/calls/preview',body);
  assert.doesNotMatch(v.input,/隐藏的独立计划/);
  await a.call('/calls',{...body,proof:v.proof,confirmed:true,requestId:randomUUID()});
  assert.equal((await a.read(r)).remaining,0);
  await a.call('/calls/preview',body,409);
  await a.stage(r,'terminate',{text:'中止原调用'});
  for(let i=0;i<100;i++){
    const x=(await a.call('/calls'+a.query)).items[0];
    if(x.state==='cancelled')break;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.equal((await a.call('/calls'+a.query)).items[0].state,'cancelled');
  assert.equal((await a.read(r)).statements.length,0);assert.equal((await a.read(r)).used,2);
});
