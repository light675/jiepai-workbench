'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {labHub,until}=require('../../qa/hub.cjs');
const {configure,launch,assignment,files}=require('../../qa/node-tasks.cjs');
const W=require('../../agent/node-wire.cjs'),P=require('../../agent/node-packet.cjs'),{resources,limits}=require('../../agent/worker-tools.cjs');
async function lab(t,opt={}){
  const a=await labHub(t);
  const d=launch(configure(a.prepare(),opt));
  const packets=[];
  d.driver.online({send:(type,b)=>packets.push({type,...b}),pulse(){}});
  a.hold(d.driver);
  return {...d,hold:a.hold,packets,send:q=>d.driver.message(q),read:id=>d.driver.inspect(id)};
}
test('V9-03 · 节点执行真实只读检查，先准备再确认，重连与重复启动都不重跑，清单和证据由另一端独立核对',async t=>{
  const d=await lab(t),o=assignment(d);
  assert.throws(()=>launch(d));
  d.send(o.offer);
  assert.equal(d.read(o.task.id).state,'preparing');
  assert.equal(d.read(o.task.id).pid,null);
  d.send(o.cmd('start'));
  const started=await until(()=>d.read(o.task.id).pid);
  d.send(o.cmd('start'));
  assert.equal(d.read(o.task.id).pid,started);
  d.driver.offline();
  await until(()=>['success','failed'].includes(d.read(o.task.id).state));
  const row=d.read(o.task.id);
  assert.equal(row.state,'success',row.reason);
  assert.equal(JSON.parse(row.logs).length,2);
  assert.ok(!row.receipt.includes('PRIVATE-STAYS'));
  const receipt=JSON.parse(row.receipt);
  const plan={...o.task,manifest:d.tools.capabilities().roots[0].manifest,version:receipt.version};
  const diff=P.verify(receipt,plan);
  assert.equal(diff.digest,plan.baseline);
  receipt.after[0].text='other';
  assert.throws(()=>P.verify(receipt,plan));
  await d.driver.close();
  const second=launch(d);d.hold(second.driver);
  second.driver.message(o.offer);second.driver.message(o.cmd('start'));
  assert.equal(second.driver.inspect(o.task.id).seq,row.seq);
  assert.equal(fs.readFileSync(path.join(d.repo,'sum.js'),'utf8'),files[0].text);
});
test('V9-03 · 错设备、私有路径、配置漂移、复用编号、超出时间与资源范围均拒绝',async t=>{
  const d=await lab(t);
  const o=assignment(d,{target:randomUUID()});
  assert.throws(()=>d.send(o.offer));
  assert.throws(()=>P.upload([{name:'../sum.js',text:'abc'}]));
  assert.throws(()=>P.upload([{name:'sum.js',text:'PASSWORD=DO-NOT-SEND'}]));
  assert.throws(()=>P.upload([...files,...files]));
  assert.throws(()=>resources(limits({maxLoad:55}),{load:88}));
  for(const fields of [{timeout:50},{write:['sum.js']},{adapter:'shell'},{command:'INVALID'},{expires:Date.now()-100},{baseline:W.random()},
    {mode:'sync',files:[{name:'unlisted.txt',text:'XYZ'}]}]){
    const job=assignment(d,fields);
    d.send(job.offer);assert.equal(d.read(job.task.id).state,'refused');
    assert.throws(()=>d.send(assignment(d,{id:job.task.id}).offer));
  }
  const job=assignment(d);
  d.send(job.offer);
  fs.appendFileSync(path.join(d.repo,'sum.js'),'// changed');
  d.send(job.cmd('start'));
  await until(()=>d.read(job.task.id).state==='failed');
  assert.equal(d.read(job.task.id).pid,null);
  const changed=assignment(d);fs.appendFileSync(d.script,'\n// changed');
  d.send(changed.offer);assert.equal(d.read(changed.task.id).state,'refused');
});
test('V9-03 · 仅同步白名单内数据，在途作业撤回时核对进程退出；错误的摘要不能转交',async t=>{
  const d=await lab(t,{source:'local original',delay:5000}),x=P.upload(files);
  const o=assignment(d,{mode:'sync',files,baseline:x.digest});
  d.send(o.offer);d.send(o.cmd('start'));
  const pid=await until(()=>d.read(o.task.id).pid);
  assert.throws(()=>d.send({...o.cmd('abort'),stamp:W.random()}));
  d.send(o.cmd('abort'));
  await until(()=>d.read(o.task.id).state==='cancelled');
  assert.equal(require('../../agent/managed-process.cjs').alive(pid),false);
  assert.equal(fs.readFileSync(path.join(d.repo,'sum.js'),'utf8'),'local original');
  assert.ok(!d.read(o.task.id).receipt);
});
