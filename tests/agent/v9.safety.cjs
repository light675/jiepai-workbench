'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {tmp}=require('../../qa/lab.cjs'),{project,until}=require('../../qa/node-tasks.cjs');
const {labHub}=require('../../qa/hub.cjs');
const {openDatabase,migrations,verifyBackup,restore}=require('../../agent/database.cjs');
const {offboard}=require('../../agent/node-proof.cjs'),{alive}=require('../../agent/managed-process.cjs');
const info=(a,r)=>a.store().db.prepare('SELECT * FROM node_jobs WHERE id=?').get(r.id);
const revoke=(a,d)=>a.post('/nodes/decision',{node:d.id,revision:d.current.revision,expected:d.access.revision,action:'unlink',confirmed:true});
test('V9-02 · 派工总开关默认关闭，匿名服务和成员席位不能管理设备',async t=>{
  const a=await labHub(t);await a.login();
  assert.equal((await a.get()).dispatch,false);
  await a.post('/nodes/jobs/preview',{},403);
  const seat=await a.post('/seats',{member:'alpha',confirmed:true,minutes:5});
  await a.get('/nodes',{},403,{headers:{'x-jiepai-seat':seat.secret}});
  await a.post('/nodes/invite',{minutes:1,confirmed:true},403,{headers:{'x-jiepai-seat':seat.secret}});
});
test('V9-02 · 在途解除项目授权、权限过期与全局停止都核验进程退出，其他设备身份仍可用',async t=>{
  const a=await project(t),d=await a.device('示例任务端',{delay:9500}),x=await a.device('示例其他端',{delay:9500});
  const r=await a.dispatch(d),pid=await until(()=>info(a,r).pid);
  await revoke(a,d);
  assert.equal((await a.wait(r,'cancelled')).remote.confirmed,true);assert.equal(alive(pid),false);
  assert.equal((await a.node(d.id)).live,true);
  const r2=await a.dispatch(x,{},'srv'),pid2=await until(()=>info(a,r2).pid);
  a.store().db.prepare('UPDATE node_access SET expires=? WHERE device=?').run(Date.now()-100,x.id);
  assert.equal((await a.wait(r2,'cancelled')).remote.confirmed,true);assert.equal(alive(pid2),false);
  const y=await a.device('示例第三端',{delay:9500}),r3=await a.dispatch(y,{},'doc'),pid3=await until(()=>info(a,r3).pid);
  await a.call('/controls/all',{mode:'stopped'});
  assert.equal((await a.wait(r3,'cancelled')).remote.confirmed,true);assert.equal(alive(pid3),false);
  assert.equal(a.store().db.prepare("SELECT count(*) n FROM capacity_holds WHERE state='held'").get().n,0);
});
test('V9-03 · 撤销后连接不可重建，离线终止证明需原密钥与作业号，未核实前禁止迁移',async t=>{
  const a=await project(t),d=await a.device('示例撤销',{delay:6000});
  const r=await a.dispatch(d),pid=await until(()=>info(a,r).pid);
  await a.act(d.current,'revoke');
  await until(()=>d.link.blocked());await d.driver.closed;
  assert.equal(alive(pid),false);
  const job=info(a,r);assert.equal(job.confirmed,0);assert.equal(job.terminate,1);
  assert.equal((await a.run(r.id)).status,'interrupted');
  const file=path.join(a.home,'stop.json');
  offboard(d.cfg,d.keys,r.id,file);
  const proof=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.doesNotMatch(JSON.stringify(proof),/BEGIN|return 1|PRIVATE-STAYS/);
  const confirm=(value,status)=>a.post('/nodes/jobs/stop-proof',{id:r.id,proof:value,confirmed:true},status);
  await confirm({...proof,data:{...proof.data,id:randomUUID()}},400);
  await confirm({...proof,signature:Buffer.alloc(64).toString('base64')},400);
  await confirm(proof,200);await confirm(proof,400);
  assert.equal((await a.run(r.id)).remote.confirmed,true);
  assert.equal(info(a,r).step,'done');
});
test('V9-06 · V8 原库升级失败整体回滚，V9 迁移前备份可复原至独立目录',t=>{
  const dir=tmp(t),prior=migrations.slice(0,8),live=openDatabase({dir,list:prior});
  live.db.prepare("INSERT INTO controls VALUES('example','stopped',5,'user')").run();
  live.close();
  assert.throws(()=>openDatabase({dir,list:migrations.slice(0,9),beforeCommit:()=>{throw Error('示例故障');}}));
  const old=openDatabase({dir,list:prior});
  assert.equal(old.version,8);
  assert.ok(!old.db.prepare("SELECT 1 FROM sqlite_master WHERE name='node_jobs'").get());old.close();
  const updated=openDatabase({dir,list:migrations.slice(0,9)});
  const backup=updated.preMigration;
  assert.equal(updated.version,9);
  assert.equal(updated.db.prepare("SELECT mode FROM controls WHERE scope='example'").get().mode,'stopped');
  updated.close();
  assert.equal(verifyBackup(backup.file),8);
  const dest=path.join(tmp(t),'restore');
  restore(backup.file,dest);
  const restored=openDatabase({dir:dest,list:prior});
  try{assert.equal(restored.db.prepare("SELECT mode FROM controls WHERE scope='example'").get().mode,'stopped');}finally{restored.close();}
});


test('V9-02 · 暂停派发保留已启动的原进程，暂停整个项目请求真实停止',async t=>{
  const a=await project(t),d=await a.device('示例暂停',{delay:2750});
  const first=await a.dispatch(d);
  const pid=await until(()=>info(a,first).pid);
  const pending=await a.dispatch(d,{},'doc');
  assert.equal(pending.remote.device,null);
  await a.post('/controls',{mode:'paused'});
  assert.equal(alive(pid),true);
  await a.wait(first);
  assert.equal((await a.run(pending.id)).status,'queued');
  await a.post('/controls',{mode:'open'});
  const pid2=await until(()=>info(a,pending).pid);
  await a.post('/controls/project');
  await a.wait(pending,'cancelled');
  assert.equal(alive(pid2),false);
});
