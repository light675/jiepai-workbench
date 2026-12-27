'use strict';
// Real device and CLI verification. This command cannot use an arbitrary external model or real project.
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const {issue}=require('../agent/permit.cjs'),P=require('../agent/node-packet.cjs');
const {project,files}=require('./node-tasks.cjs');
async function exercise(exe,model,out){
  const hooks=[],t={after:fn=>hooks.push(fn)};
  const result={at:new Date().toISOString(),version:9,passed:false,step:'boot',model};
  try{
    const a=await project(t),original=files[0].text;
    const fixture=path.join(a.home,'lab');
    fs.mkdirSync(fixture);fs.writeFileSync(path.join(fixture,'sum.js'),original,{flag:'wx'});
    const resource={id:'lab-patch',exe,channel:'opencode',model,mode:'patch',provider:'本机',alias:'测试节点验证',
      terms:'local',timeoutSec:180,endpoint:'http://127.0.0.1:11434/v1'};
    const {permit}=issue({label:'示例受限设备',root:fixture,files:['sum.js'],write:['sum.js'],resources:[resource]},30);
    const adapter={id:'lab-patch',name:'示例精确修改',type:'opencode',grade:'B',timeout:180,resource:permit.resources[0]};
    result.step='authenticated';
    const w=await a.device('本机示例节点',{adapters:[adapter]});
    const w2=await a.device('第二个独立执行端',{adapters:[adapter]});
    const program=w.current.capabilities.adapters.find(x=>x.id===adapter.id);
    assert.equal(program.status,'connected');result.cli=program.version;
    result.step='budget';
    const pool=async()=>{
      const rows=(await a.get('/capacity')).pools.filter(x=>x.alias===resource.alias);
      assert.equal(rows.length,1);
      return rows[0];
    };
    const {quota}=await pool();
    const reading={quota,expectedRevision:0,parallel:1,reserved:0,remaining:1,used:0,kind:'estimate',
      origin:'示例操作员读数',resetAt:null,until:Date.now()+480000,confirmed:true};
    const first=await a.post('/capacity/sample',reading);
    assert.equal(first.remaining,1);
    const other=await a.draft(w2,{member:'gamma',adapter:adapter.id,deadline:Date.now()+240000,
      workspace:'sync',files,write:['sum.js']},'srv');
    assert.ok((await a.preview(other)).selection.entry);
    result.step='model';
    const r=await a.dispatch(w,{member:'gamma',adapter:adapter.id,deadline:Date.now()+240000,
      workspace:'sync',files,write:['sum.js']},'b','请把 sum.js 中 sum 函数的 return 1; 修改成 return 3;，只改这一个字节。evidence 逐字引用原文 return 1;。');
    result.step='shared-reservation';
    const occupied=await pool();
    assert.equal(occupied.active,1);assert.equal(occupied.remaining,0);
    const barred=(await a.preview(other)).selection;
    assert.equal(barred.entry,null);assert.match(barred.reason,/额度|并发/);
    result.shared={twoDevices:w.id!==w2.id,onePool:true,reserved:occupied.active,remaining:occupied.remaining,
      otherDenied:barred.entry===null};
    result.step='model-result';
    const ok=await a.wait(r,['succeeded','failed','cancelled'],213000);
    result.run=r.id;result.status=ok.status;result.outcome=ok.remote.outcome;
    assert.equal(ok.status,'succeeded');assert.equal(ok.simulated,false);
    result.step='verification';
    const data=await a.get('/nodes/jobs/receipt',{id:r.id}),b=data.receipt;
    assert.equal(P.seal(b),data.digest);
    assert.equal(b.after[0].text,original.replace('return 1;','return 3;'));
    assert.equal(b.reads[0].text,original);
    assert.equal(fs.readFileSync(path.join(w.repo,'sum.js'),'utf8'),original);
    assert.equal(fs.readFileSync(path.join(w.cfg.state,'jobs',r.id,'work','sum.js'),'utf8'),b.after[0].text);
    const hold=a.store().db.prepare('SELECT actual_tokens,state,node FROM capacity_holds WHERE id=?').get(r.id);
    assert.equal(hold.node,w.id);assert.equal(hold.state,'settled');
    assert.equal(ok.decision,'pending');assert.equal(ok.application,null);
    result.step='quota-recheck';
    const finished=await pool();
    assert.equal(finished.active,0);assert.equal(finished.remaining,0);assert.equal(finished.used,1);
    const updated={...reading,expectedRevision:1,used:1};
    const denied=await a.post('/capacity/sample',updated,409);
    assert.equal(denied.error,'PROBE_REQUIRED');
    const proof=await a.post('/nodes/probe',{node:w2.id,revision:w2.current.revision,adapter:adapter.id,confirmed:true});
    assert.equal(proof.fixture,false);
    assert.equal((await pool()).probes[0].id,proof.id);
    const next=await a.post('/capacity/sample',{...updated,probeId:proof.id});
    assert.equal(next.revision,2);assert.equal(next.remaining,1);
    assert.ok((await a.preview(other)).selection.entry);
    Object.assign(result.shared,{used:finished.used,blockedBeforeProbe:denied.error,probeDevice:proof.device,
      restoredByUserEstimate:next.kind==='estimate',remainingAfter:next.remaining});
    Object.assign(result,{step:'verified',device:w.id,epoch:ok.remote.epoch,before:b.reads[0].text,after:b.after[0].text,
      verifiedCopy:true,originalIntact:true,receipt:data.digest,modelReported:b.reportedModel,usage:b.stats,
      events:ok.remote.seq,manualDecision:ok.decision,held:hold.state,passed:true});
  }catch(e){result.error=e.code||e.name||'ERROR';}
  finally{
    for(const hook of hooks)await hook();
    fs.writeFileSync(out,JSON.stringify(result,null,2),{flag:'wx'});
    console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
  }
}
if(require.main===module){
  const [flag,exe,model,out]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');
  assert.match(model,/^ollama\//);
  assert.ok(path.isAbsolute(out)&&!fs.existsSync(out));
  exercise(exe,model,out).catch(()=>{console.error('隔离设备复核未完成');process.exitCode=1;});
}
