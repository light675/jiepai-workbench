'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {tmp}=require('../../qa/lab.cjs');
const {workspace,decisions,seed,files,txt}=require('../../qa/ztransfer.cjs');
const {setup}=require('../../qa/hosting.cjs');
const {exercise,replay}=require('../../docs/ZTransfer/断线测试.cjs');
test('ZTransfer 示例 · 用户拿到的工程起点和 JSON 一致，独立回环复验只读且结果可重复',async()=>{
  const sample=path.resolve(__dirname,'../../docs/ZTransfer-示例.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(sample,'utf8')),workspace());
  const initial=files.map(f=>path.resolve(__dirname,'../../docs/ZTransfer/起点',f));
  for(const [i,p] of initial.entries())assert.equal(fs.readFileSync(p,'utf8'),txt[files[i]]);
  const a=await replay(),b=await replay();
  assert.equal(a.fixed.duplicates,0);assert.equal(a.failure.duplicates,1);
  assert.deepEqual(a,b);
  for(const [i,p] of initial.entries())assert.equal(fs.readFileSync(p,'utf8'),txt[files[i]]);
});
const {git}=require('../../qa/engineering.cjs');
test('ZTransfer 示例 · 临时流和真实 TCP 回环都能复现丢失第二片回执，恢复后三片仅发送一次',async t=>{
  const f=seed(tmp(t)),root=f.root;
  for(const method of ['stream','tcp']){
    const reset=()=>{for(const file of files)fs.writeFileSync(path.join(root,file),txt[file]);};
    reset();
    const first=await exercise(root,'server',method);
    assert.equal(first.pass,false);assert.deepEqual(first.visible,[]);
    fs.writeFileSync(path.join(root,files[0]),txt[files[0]].replace('volatile','durable'));
    assert.deepEqual((await exercise(root,'server',method)).visible,[0,1]);
    fs.writeFileSync(path.join(root,files[1]),txt[files[1]].replace('restart','last-confirmed'));
    const failure=await exercise(root,'client',method);
    assert.deepEqual(failure.sent,[0,1,1,2]);assert.equal(failure.pass,false);assert.equal(failure.duplicates,1);
    fs.writeFileSync(path.join(root,files[1]),txt[files[1]].replace('restart','query-remote'));
    const fixed=await exercise(root,'client',method);
    assert.deepEqual(fixed.sent,[0,1,2]);assert.equal(fixed.pass,true);assert.equal(fixed.digest,failure.digest);
    assert.equal(fixed.duplicates,0);assert.equal(fixed.queries,1);
    fs.writeFileSync(path.join(root,files[1]),'resumeMode=query-remote\nother=true\n');
    await assert.rejects(exercise(root,'client',method),/越界/);
    reset();
  }
  assert.equal(git(root,'status','--porcelain'),'');
});
for(const decision of ['progress','reject','complete'])test('ZTransfer 示例 · 隔离托管用户分支 '+decision,async t=>{
  const a=await setup(t,workspace());await a.sync();const host=await a.activate(await a.prepare());
  const state=await decisions(a,host,decision);
  assert.equal(state.simulated,true);
  assert.equal(state.revision,decision==='reject'?1:2);
  assert.equal(state.points,decision==='reject'?0:1);
  assert.equal(state.status,decision==='complete'?'done':'todo');
  assert.equal(state.review,decision==='reject'?'rejected':'accepted');
  t.diagnostic(JSON.stringify(state));
});


test('ZTransfer 示例 · 模拟模型额度为零时两条实际 WSS 预检分支独立推进，重启后只核对原作业且最终待签收',async t=>{
  const {prepare,sample,faults}=require('../../qa/ztransfer-outage.cjs');
  const {client}=require('../../qa/hosting.cjs'),{connect}=require('../../qa/coop.cjs');
  const {cycles,spec}=require('../../qa/cycles.cjs');
  const m=await prepare(t,{manualClock:true});
  const {hub}=m,a=client(await connect(hub,workspace(),hub.s));
  await a.sync();
  const h=await a.activate(await a.prepare()),job=cycles(a,h),record={};
  assert.equal((await sample(a,null,0)).blocked,true);
  await job.start(spec('project'));
  await faults(m,a,job,record);
  const at=Date.now();let c;
  for(let i=0;i<20;i++){
    hub.hub().runtime.advance(at+i*2500);
    c=await job.getCycle();if(c.status==='final')break;
  }
  assert.equal(c.status,'final',JSON.stringify(c.steps));
  assert.equal(c.attempts.length,4);assert.ok(c.spec.simulated);
  assert.equal(c.gates.filter(x=>x.kind==='phase-verified').length,2);
  assert.equal(c.gates.filter(x=>x.kind==='user-signed'||x.kind==='user-confirmed').length,0);
  t.diagnostic(JSON.stringify(record.outage));
});
