'use strict';
// 双端演示的故障注入仅使用隔离主控、两条自有 WSS 连接、本机只读检查器和合成额度读数。
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {labHub,until,pause}=require('./hub.cjs');
const {register}=require('./node-tasks.cjs');
const {alive}=require('../agent/managed-process.cjs');
const {R}=require('./team.cjs');
const source='const committed = [0,1];\n';
function payload(delay){
  return `'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const text=fs.readFileSync('sum.js','utf8');
const evidence='const committed = [0,1];';
assert.equal(text.trim(),evidence);
const known=new Set(JSON.parse(text.slice(text.indexOf('['),text.lastIndexOf(']')+1)));
assert.deepEqual([0,1,2].filter(i=>!known.has(i)),[2]);
console.log(JSON.stringify({note:'ZTransfer 示例只缺第 2 号分片'}));
setTimeout(()=>console.log(JSON.stringify({summary:'ZTransfer 示例回执表复核完成，应补传第 2 号分片',file:'sum.js',evidence,edits:[]})),`+delay+');';
}
async function prepare(t,options,team){
  const hub=await labHub(t,{dispatch:true,...options});await hub.login();
  const d=await register(t,hub,'示例回执检查',{source,payload:payload(8200)});
  const peer=await register(t,hub,'示例独立复核',{source,payload:payload(80)});
  if(team)for(const n of [d,peer]){
    team.config.nodes.push({...R.node(n.cfg.name||n.cfg.label||'示例节点 '+n.id.slice(0,4)),id:n.id,type:'remote',grants:['read','test']});
    team.tester.nodes.push(n.id);team.architect.nodes.push(n.id);
  }
  return {hub,d,peer,team};
}
async function sample(a,team,remaining,probeId){
  const pools=(await a.get('/capacity')).pools;
  const p=pools.find(p=>p.id===(team?.config.accounts[0].id||'mock'));
  assert.ok(p);
  return a.post('/capacity/sample',{quota:p.quota,expectedRevision:p.revision,parallel:1,reserved:0,used:remaining?0:12,kind:'reported',
    remaining,origin:'ZTransfer 示例人工注入读数',until:Date.now()+2700000,confirmed:true,probeId});
}
async function submit(a,device,id,member,goal){
  const b=await a.freeze(id,goal);
  const roster=await a.get('/teams/roster');
  const job={...a.s,bindingId:b.bindingId,expectedRevision:b.revision,member,teamRevision:roster.revision,
    mode:'project',targets:[device.id],strategy:'fixed',workspace:'fixed',root:'demo',adapter:'exam',files:[],write:[],
    difficulty:'B',deadline:Date.now()+120000};
  const {proof}=await a.call('/nodes/jobs/preview',job);
  const command={...job,proof,requestId:randomUUID(),confirmed:true};
  const run=await a.call('/nodes/jobs',command);
  assert.equal((await a.call('/nodes/jobs',command)).id,run.id);
  return run;
}
async function faults(m,a,job,result){
  const {hub,d,peer,team}=m;
  const read=r=>hub.store().db.prepare('SELECT * FROM node_jobs WHERE id=?').get(r.id);
  const step=()=>hub.hub().runtime.advance(Date.now());
  const ok=async r=>{
    step();
    const current=await a.run(r.id);
    if(['cancelled','failed'].includes(current.status))throw Error('示例节点未通过 '+current.reason);
    return current.status==='succeeded'&&current;
  };
  const record=result.outage={};
  step();
  const wait=await job.getCycle();
  record.exhausted=wait.steps.map(s=>({task:s.task,status:s.status,reason:s.reason,waiting:s.waiting}));
  assert.equal(wait.issued,0);
  assert.ok(wait.steps.some(x=>x.status==='capacity'),'调度器未报告额度等待');
  const old=await submit(a,d,'b',team?.tester.id||'delta','独立预检回执，先保留原上传编号。');
  const pid=await until(()=>{step();return read(old).pid;});
  const before=read(old);
  record.old={id:old.id,node:d.id,pid,epoch:before.epoch,lease:before.lease,at:Date.now()};
  const independent=await submit(a,peer,'doc',team?.architect.id||'beta','独立复核异常恢复示例中应补传的分片。');
  d.link.reconnectFrom('127.0.0.2');
  await until(async()=>{const r=await a.run(old.id);return r.status==='interrupted'&&r.remote.pid===pid;},3500);
  record.disconnect={at:Date.now(),alive:alive(pid),pid:read(old).pid};
  assert.equal(record.disconnect.alive,true);
  const finished=await until(()=>ok(independent),5000);
  record.independent={at:Date.now(),id:finished.id,node:finished.remote.device,artifact:finished.artifact.digest,
    oldStillActive:alive(pid),oldStatus:(await a.run(old.id)).status};
  assert.equal(finished.remote.device,peer.id);assert.equal(record.independent.oldStillActive,true);
  assert.equal((await job.getCycle()).issued,0);
  const previous=hub.store().boot;
  await hub.stop();
  assert.equal(alive(pid),true);
  await hub.start();await hub.login();assert.notEqual(previous,hub.store().boot);
  record.restart={at:Date.now(),previous,active:hub.store().boot,oldAlive:alive(pid)};
  const recovered=await until(()=>ok(old),16000);
  assert.ok(recovered.remote.epoch>before.epoch);
  const db=hub.store().db;
  for(const r of [recovered,finished]){
    assert.equal(r.simulated,false);
    assert.equal(db.prepare('SELECT count(*) n FROM capacity_holds WHERE id=?').get(r.id).n,1);
    assert.equal(db.prepare("SELECT count(*) n FROM events WHERE type='node-commit' AND run_id=?").get(r.id).n,1);
    const task=read(r);
    assert.ok(task.receipt&&task.confirmed);
    if(r.id===old.id){
      assert.equal(task.lease,before.lease);assert.equal(task.device,d.id);assert.equal(d.driver.inspect(old.id).state,'success');
      record.reconciliation={at:Date.now(),id:r.id,epoch:task.epoch,lease:task.lease,receipt:task.receipt,
        commits:db.prepare("SELECT count(*) n FROM events WHERE type='node-commit' AND run_id=?").get(r.id).n};
    }
    await a.call('/runs/'+r.id+'/reviews',{version:r.version,decision:'progress',reason:'节点只核验独立的回执样本，另由工程验收判断是否已完成。'});
    const applied=await a.apply(await a.get('/hosting'),r.id);assert.equal(applied.run.application.status,'applied');
  }
  // A boot change must not shorten the existing coordinator lease. Keep the plan stopped at zero capacity until then.
  await until(async()=>{
    step();const c=await job.getCycle();assert.equal(c.issued,0);
    return c.steps.find(s=>s.task==='b').hold;
  },30000);
  let c=await job.getCycle();
  record.needsCheck=c.steps.filter(s=>s.hold).map(x=>x.task);
  for(const taskId of record.needsCheck){
    if(result.auto&&c.spec.items.find(x=>x.id===taskId)?.delivery){
      const preview=await a.post('/cycles/impact',{taskId,id:c.id,version:c.version,action:'recheck',reason:'复核进度变更与原范围'});
      assert.ok(preview.impact.renewal?.proof);
      record.renewed=preview.impact.renewal;
      const body={proof:preview.proof,taskId};
      await job.cmd(c,'recheck',{...body,renewalProof:'incorrect'},400);
      c=await job.cmd(c,'recheck',{...body,renewalProof:record.renewed.proof});
      assert.equal(c.spec.changes.at(-1).impact.renewed,true);
    }else c=await job.adjust(c,'recheck',{taskId});
  }
  assert.equal(c.issued,0);
  if(team){
    const probe=await a.post('/execution/probe',{resource:'lab-patch'});
    assert.ok(!probe.fixture&&probe.stage!=='failed');
    result.replenished=await sample(a,team,12,probe.id);
  }else result.replenished=await sample(a,null,12);
  assert.equal(result.replenished.blocked,false);assert.equal(result.replenished.remaining,12);
  record.after={revision:(await a.get('/hosting')).revision,issued:c.issued,phase:c.phase};
  assert.equal(record.after.revision,3);
}
module.exports={prepare,sample,faults};
