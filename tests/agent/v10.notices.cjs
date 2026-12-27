'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const path=require('node:path'),{setTimeout:pause}=require('node:timers/promises');
const {notices,example}=require('../../qa/notifications.cjs');
const {start,env,tmp}=require('../../qa/lab.cjs'),{client}=require('../../qa/hosting.cjs');
const {connect}=require('../../qa/coop.cjs'),{wall,tz}=require('../../qa/rules.cjs');
const {restore,openDatabase}=require('../../agent/database.cjs');
const S=require('../../agent/schedule.cjs'),C=require('../../agent/notice-content.cjs');
const A=require('../../agent/automation-policy.cjs'),R=require('../../agent/records.cjs');
const {signal,attach}=require('../../agent/project-signals.cjs');
async function restoreClient(a,fn,dir=a.dir,options={}){
  const port=Number(new URL(a.origin).port);
  await a.stop();
  const b=await start({dir,manualClock:true,...options},port);
  const call=(path,body,code=200,opts)=>b.call(path,body,code,{headers:{'x-jiepai-owner':a.owner,...opts?.headers}});
  try{return await fn(notices(client(await connect({...b,call},a.w,a.s))));}
  finally{await b.stop();}
}
test('V10-03 · 暂无入口、协议与凭据时仅保存引用，真实通道不可启用，连接检查和预览均不投递',async t=>{
  const a=await example(t),check=await a.delivery('check',{transport:'oracle'});
  assert.equal(check.sent,false);assert.equal(check.available,false);assert.match(check.note,/实机联调待完成/);
  const config={transport:'oracle',profile:'existing-bot',credentialRef:'vault:bot-main',enabled:false,confirmed:true,expectedRevision:0};
  await a.delivery('connection',{...config,credentialRef:'unsafe-unapproved-value'},400);
  await a.delivery('connection',{...config,url:'http://127.0.0.1/'},400);
  await a.delivery('connection',{...config,enabled:true},409);
  await a.delivery('connection',config);
  const view=await a.read();
  assert.equal(view.connections[1].connected,false);
  assert.deepEqual(view.connections[1].config,{profile:'existing-bot',credentialRef:'vault:bot-main',enabled:false});
  await a.route(a.target('production',{transport:'oracle'}),{},409);
  const r=await a.route(),preview=await a.noticePreview(a.compose(r));assert.equal(preview.sent,false);
  a.tick(80000);assert.equal((await a.read()).outbox.length,0);
});
test('AT-18 · 双项目、双目标与测试隔离，同一请求并发重放只入队一次',async t=>{
  const a=await example(t),x=await a.route(a.target('target-one')),test=await a.route(a.target('target-test',{purpose:'test',events:[]}));
  const second=structuredClone(a.w);second.selected=second.projects[0].id='second';
  const b=notices(client(await connect(a,second,{instance:a.s.instance,generation:a.s.generation})));
  const y=await b.route(b.target('target-two'));
  await b.noticePreview(b.compose(x),409);await a.noticePreview(a.compose(y),409);
  const template=a.compose(test,{intent:'test',text:''});
  await a.noticePreview(a.compose(test),400);await a.noticePreview(a.compose(x,{intent:'test',text:''}),400);
  await a.route(a.target('target-one',{purpose:'test',events:[]}),{},409);
  const request={...template,proof:(await a.noticePreview(template)).proof,requestId:randomUUID(),confirmed:true};
  await a.delivery('submit',{...request,confirmed:false},400);
  const [s,z]=await Promise.all([a.delivery('submit',request),a.delivery('submit',request)]);
  assert.equal(s.id,z.id);assert.notEqual(s.replay,z.replay);
  await a.delivery('submit',{...request,target:x.id},409);
  const alpha=await a.send(a.compose(x)),beta=await b.send(b.compose(y,{text:'仅供第二项目复核'}));
  assert.equal((await a.read()).outbox.length,2);assert.equal((await b.read()).outbox.length,1);
  a.tick(61000);
  const first=await a.wait(alpha.id),other=await b.wait(beta.id),sample=await a.wait(s.id);
  assert.equal(first.content.targetRef,'target-one');assert.equal(other.content.targetRef,'target-two');
  assert.notEqual(first.content.projectId,other.content.projectId);assert.equal(sample.content.targetRef,'target-test');
  assert.match(sample.content.title,/连接测试/);assert.doesNotMatch(sample.content.summary,/末级/);
  assert.doesNotMatch(JSON.stringify(await a.read()),/仅供第二|target-two/);
  assert.equal(first.status,'simulated');assert.match(first.receipt,/^sim-/);assert.notEqual(first.receipt,other.receipt);
});
test('V10-03 · 十类通知、总设计师自定义消息、拒绝私密正文和回传操作',async t=>{
  const a=await example(t),r=await a.route(a.target('private-stage',{delegate:true}));
  const alpha=await a.seat('alpha'),gamma=await a.seat('gamma');
  await a.conn('offline',1,{},403,alpha);
  await a.noticePreview(a.compose(r),403,gamma);
  await a.noticePreview(a.compose(r,{kind:'delivery',text:''}),403,alpha);
  const limits=await a.read(alpha);
  assert.equal(limits.outbox,undefined);assert.equal(limits.items.length,1);
  for(const text of ['C:\\Users\\Example\\private.txt','/home/person/work','敏感数据 139 0000 0000','password=sample-only',
    'function demo() { return 0; }','https://example.invalid','示例账号 test','项目内部密钥','person@example.invalid','核对 0x123456789'])
    await a.noticePreview(a.compose(r,{text}),[400,422]);
  await a.delivery('receive',{kind:'control'},404);
  for(const kind of C.kinds){
    const data=a.compose(r,{kind,text:kind==='custom'?'完成阶段审核，请确认':''});
    await a.send(data,kind==='custom'?alpha:undefined);
  }
  const view=await a.read();assert.equal(view.outbox.length,10);assert.ok(view.outbox.every(r=>r.status==='queued'));
  const lead=view.outbox.find(x=>x.kind==='custom');assert.equal(lead.actor,'alpha');
  for(const row of view.outbox){
    assert.equal(row.content.kind,row.kind);assert.match(row.content.summary,/末级完成 2\/6/);
    assert.doesNotMatch(JSON.stringify(row.content),/ZTransfer|断线恢复|客户端|服务端|提示词|用户资料/);
  }
});
test('AT-18 · 项目事件与出站记录原子提交，重复事件、事务失败和摘要抖动不重复投递',async t=>{
  const a=await example(t),r=await a.route(a.target('same-event',{dedupSeconds:120}));
  await a.stop();const store=openDatabase({dir:a.dir}),db=store.db;
  const detach=attach(store);store.notices=require('../../agent/notifications.cjs').create(store,env);
  try{
    const key=db.prepare('SELECT scope FROM notice_targets WHERE id=?').get(r.id).scope;
    const fire=id=>signal(db,key,'failure','internal-run','run.failed',Date.now(),id,{privateNote:'NEVER-SEND'});
    const select=table=>db.prepare('SELECT count(*) n FROM '+table+' WHERE scope=?').get(key).n;
    const before=select('automation_signals');
    assert.throws(()=>store.write(()=>{fire('simulated-event');throw Error('事务故障');}),/事务故障/);
    assert.equal(select('automation_signals'),before);assert.equal(select('notice_outbox'),0);
    store.write(()=>{fire('simulated-event');assert.equal(fire('simulated-event').duplicate,true);fire('second-event');});
    assert.equal(select('automation_signals'),before+2);
    const rows=db.prepare('SELECT * FROM notice_outbox ORDER BY rowid').all();
    assert.deepEqual(rows.map(x=>x.status),['queued','suppressed']);
    assert.doesNotMatch(JSON.stringify(rows),/NEVER-SEND|internal-run/);
    assert.throws(()=>db.exec("UPDATE notice_outbox SET envelope='{}'"),/SEALED/);
    assert.throws(()=>db.exec('DELETE FROM notice_log'),/SEALED/);
  }finally{detach();store.notices.close();store.close();}
});
test('AT-18 · 明确未接收才重试，数次失败停止，离线不阻塞项目编辑，人工重发保留关联',async t=>{
  const a=await example(t,'offline'),r=await a.route();
  const s=await a.send(a.compose(r));
  a.tick(60000);
  const h=await a.save(a.h,{...a.h.project,name:'离线时已编辑示例'});assert.equal(h.revision,2);
  let row=await a.wait(s.id,'retry');
  assert.ok(row.nextAt>a.time+60000);
  a.tick(66000);row=await a.wait(s.id,'retry');assert.equal(row.attempts,2);
  a.tick(72000);row=await a.wait(s.id,'failed');assert.equal(row.attempts,3);
  a.tick(120000);assert.equal((await a.read()).outbox.length,1);
  await a.conn('online',1);
  const revised=await a.route(a.target(),{id:r.id,expectedRevision:1,connectionRevision:2});
  const data=a.compose(revised,{intent:'resend',text:'',original:s.id});
  const next=await a.send(data);await a.noticePreview(data,409);
  a.tick(121000);
  const done=await a.wait(next.id);
  assert.equal(done.original,s.id);assert.match(done.reason,/模拟/);
  assert.equal((await a.read()).counts.failed,1);
});
test('AT-18 · 短时失联只补一次，人工重试和自动重试使用不同记录',async t=>{
  const a=await example(t,'transient'),r=await a.route(),s=await a.send(a.compose(r));
  a.tick(60000);const wait=await a.wait(s.id,'retry');
  a.server.runtime.advance(wait.nextAt-1);assert.equal((await a.read()).outbox[0].attempts,1);
  a.server.runtime.advance(wait.nextAt);assert.equal((await a.wait(s.id)).attempts,2);
  await a.stop();const store=openDatabase({dir:a.dir});
  try{assert.equal(store.db.prepare('SELECT count(*) n FROM notice_simulator').get().n,1);}
  finally{store.close();}
});
for(const mode of ['lost','timeout'])test('AT-18 · '+mode+' 接收证据丢失后未知单列，重启只查回执，禁止盲重发',async t=>{
  const a=await example(t,mode),r=await a.route(),s=await a.send(a.compose(r));
  a.tick(60000);const unknown=await a.wait(s.id,'unknown');
  assert.equal(unknown.receipt,null);assert.equal(unknown.attempts,1);
  const data=a.compose(r,{intent:'resend',original:s.id,text:''}),v=await a.noticePreview(data);
  assert.equal(v.uncertain,true);
  await a.send(data,undefined,{proof:v.proof},400);
  await restoreClient(a,async b=>{
    b.server.runtime.advance(a.time+3600000);
    const snapshot=await b.read();assert.equal(snapshot.outbox.length,1);assert.equal(snapshot.counts.unknown,1);
    const result=await b.delivery('reconcile',{id:s.id,confirmed:true});
    assert.equal(result.status,'simulated');
    const record=await b.wait(s.id);
    assert.equal(record.attempts,1);assert.match(record.receipt,/^sim-/);
    await b.noticePreview(data,409);
  });
});
test('V10-03 · 接收已落库但服务在回执前退出，保留不确定状态并按请求核对',async t=>{
  const a=await example(t,'timeout'),r=await a.route(),s=await a.send(a.compose(r));
  a.tick(65000);await pause(80);
  assert.equal((await a.read()).outbox[0].status,'sending');
  await restoreClient(a,async b=>{
    assert.equal((await b.read()).counts.unknown,1);
    await b.delivery('reconcile',{id:s.id,confirmed:true});assert.ok((await b.wait(s.id)).receipt);
  });
});
test('V10-03 · 静默跨午夜、业务时区、定时汇报、日总结和发送额度',async t=>{
  const a=await example(t);
  const at=S.epoch(wall(Date.now()+S.day).slice(0,10)+'T23:58',tz);
  const advance=ms=>a.server.runtime.advance(at+ms);
  advance(0);
  const r=await a.route(a.target('night',{minutes:1,dailyAt:'00:00',limit:1,quiet:{from:'22:00',to:'00:01',days:[0,1,2,3,4,5,6]}}));
  advance(60000);advance(120000);
  const q=await a.read();assert.equal(q.counts.queued,3);
  assert.equal(q.outbox.filter(x=>x.kind==='daily').length,1);
  assert.ok(q.outbox.every(x=>x.nextAt===at+180000));
  advance(180000);await pause(80);
  const next=await a.read();assert.equal(next.counts.simulated,1);
  assert.equal(next.items.find(x=>x.id===r.id).budget.remaining,0);
  assert.equal(next.outbox.filter(x=>x.status==='queued'&&/用尽/.test(x.reason)).length,3);
});
test('V10-03 · 定时规则绑定具体目标修订，授权撤回不改投，旧项目通知和待发项一并冻结',async t=>{
  const a=await example(t),r=await a.route();
  await a.grant({allow:['notice']});
  await a.saveRule(a.input(a.draft({action:{type:'notice',kind:'progress'}})));
  a.tick(60000);
  const first=(await a.read()).outbox[0];assert.equal(first.target,r.id);
  await a.wait(first.id);
  const p=await a.send(a.compose(r));
  await a.route({enabled:false},{id:r.id,expectedRevision:1});
  const other=await a.route(a.target('another'));
  a.tick(120000);const view=await a.read();
  assert.equal(view.outbox.find(x=>x.id===p.id).status,'frozen');
  assert.deepEqual(view.outbox.filter(x=>x.kind==='progress').map(x=>x.target),[r.id]);
  assert.deepEqual(view.outbox.filter(x=>x.target===other.id).map(x=>x.kind),['failure']);
  assert.doesNotMatch(view.outbox[0].content.summary,/双端检查完毕|demo-lab/);
  assert.equal((await a.rules()).rules[0].state,'invalid');
  await a.delivery('freeze',{confirmed:true});
  assert.ok((await a.read()).items.every(x=>!x.active));
});
test('AT-19 · 从独立备份恢复到新位置，旧通知和触发器冻结，重复启动不能触发',async t=>{
  const a=await example(t),r=await a.route();await a.send(a.compose(r));
  await a.grant();await a.saveRule();await a.stop();
  const db=openDatabase({dir:a.dir}),dest=path.join(tmp(t),'new');
  try{restore(db.backup().file,dest);}finally{db.close();}
  for(let i=0;i<2;i++)await restoreClient(a,async b=>{
    b.server.runtime.advance(a.time+120000);
    const n=await b.read(),rules=await b.get('/rules');
    assert.equal(n.counts.frozen,1);assert.equal(n.items[0].active,false);
    assert.equal(rules.rules[0].state,'disabled');assert.equal(rules.fires.length,0);assert.equal(rules.policy.spec.enabled,false);
  },dest);
});


test('AT-15 · 静默等待期间撤销总设计师席位或原项目授权，出队时重新核对',async t=>{
  const a=await example(t),r=await a.route(a.target('demo-revoke',{delegate:true})),seat=await a.seat('alpha');
  const item=await a.send(a.compose(r),seat);
  await a.post('/seats',{revoke:seat.id});
  a.tick(65000);
  const record=await a.wait(item.id,'frozen');assert.equal(record.attempts,0);
  await a.grant({allow:['notice']});
  await a.saveRule(a.input(a.draft({action:{type:'notice',kind:'progress'}})));
  await a.call('/controls/all',{mode:'stopped'});a.tick(130000);
  const v=await a.read();assert.equal(v.items[0].active,false);assert.equal(v.outbox.length,1);
});
test('AT-18 · 消息授权一旦撤销或服务关闭，历史待发项不会重启重发',async t=>{
  const a=await example(t),r=await a.route(),entry=await a.send(a.compose(r));
  await restoreClient(a,async b=>{
    assert.equal((await b.read()).enabled,false);b.server.runtime.advance(Date.now()+60000);
    assert.equal((await b.wait(entry.id,'frozen')).attempts,0);
    await b.conn('online',1,{},409);
  },a.dir,{env:{...env,JIEPAI_NOTICES:'0'}});
  await restoreClient(a,async b=>{
    b.server.runtime.advance(Date.now()+180000);
    const v=await b.read();assert.equal(v.counts.frozen,1);assert.equal(v.items[0].active,false);
  });
});
