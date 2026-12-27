'use strict';
// Opt-in, isolated ZTransfer 示例 only. Seats respond through the public API. No personal project or real QQ target.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {tmp,start,clean}=require('./lab.cjs');
const {connect}=require('./coop.cjs');
const {client}=require('./hosting.cjs');
const {cycles}=require('./cycles.cjs');
const {notices}=require('./notifications.cjs');
const {exercise}=require('../docs/ZTransfer/断线测试.cjs');
const {git}=require('./engineering.cjs');
const Z=require('./ztransfer.cjs');
const O=require('./ztransfer-outage.cjs');
function brief(c){
  return {id:c.id,status:c.status,note:c.note,phase:c.phase,version:c.version,issued:c.issued,
    steps:c.steps.map(({task,status,run,previous,round,reason,epoch,hold})=>({task,status,run,previous,round,reason,epoch,hold}))};
}
async function run(exe,model,out,mode,auto=false){
  const base=tmp(),dir=path.join(base,'data');
  const result={at:new Date().toISOString(),example:'ZTransfer 示例',version:10,passed:false,point:'setup',mode,
    scope:'只使用合成项目与临时 Git 仓库。测试程序按角色签署、合并并确认中间阶段，最终留给用户。模型调用实机，消息端为模拟。',model,
    transitions:[],reviews:[],runs:[],auto};
  if(auto)result.scope='只使用合成项目与临时 Git 仓库。预授权测试、核对、合并和修复均由节拍运行。QA 使用席位登记起始协议及确认阶段，未代签最终验收。真实本机模型，模拟消息端。';
  let app,job,network;
  const cleanups=[],t={after(fn){cleanups.unshift(fn);}};
  try{
    const f=Z.authorize(base,exe,model);
    result.base={revision:f.commit,hash:f.digest,files:Z.files};
    const options={dir,env:f.env,manualClock:true};
    if(mode==='project'){
      network=await O.prepare(t,{env:f.env,manualClock:true},f.team);
      const g=network.hub;
      app={...g,get server(){return g.hub();}};
    }else app=await start(options);
    const a=client(await connect(app,Z.workspace(),app.s));
    result.point='bootstrap';
    const h=await Z.bootstrap(a,f,result);
    assert.ok(result.opening.every(x=>x.id));
    job=cycles(a,h);
    const ns=notices(a);await ns.conn('transient');
    await ns.route(ns.target('example-lab',{events:['delivery']}));
    if(network){
      result.exhausted=await O.sample(a,f.team,0);
      assert.equal(result.exhausted.blocked,true);
    }
    const plan=Z.makePlan(f,result.probes,mode);
    if(auto)require('./verified-transfer.cjs').plan(plan);
    result.point='preview';
    const pre=await job.preview(plan);
    assert.equal(pre.spec.simulated,false);assert.equal(pre.spec.phases,2);assert.deepEqual(pre.blockers,[]);
    if(auto){
      assert.ok(pre.deliveryProof);result.approved=pre.deliveryProof;
      const refused=await job.start(plan,{proof:pre.proof},409);
      assert.equal(refused.error,'DELIVERY_PERMISSION');
    }
    let c=await job.start(plan,{proof:pre.proof,...auto?{deliveryProof:pre.deliveryProof}:{}}),prior='';
    if(network){
      result.point='outage';
      await O.faults(network,a,job,result);
    }
    result.point='run';
    const checked=new Set(),end=Date.now()+1080000;
    while(Date.now()<end){
      app.server.runtime.advance(Date.now());c=await job.getCycle();
      const label=[c.phase,c.status,...c.steps.map(s=>s.round+'/'+s.status)].join(' ');
      if(prior!==label){
        prior=label;result.transitions.push({...brief(c),at:Date.now()});
        console.log(new Date().toISOString(),label);
      }
      if(c.status==='gate'){
        assert.equal(mode,'stage');
        const issued=c.issued;
        for(let i=0;i<3;i++)app.server.runtime.advance(Date.now()+i);
        const gate=await job.getCycle();
        assert.equal(gate.status,'gate');assert.equal(gate.issued,issued);
        const after=await job.cmd(gate,'confirm');
        if(c.phase===1){
          assert.ok(gate.steps.filter(x=>x.phase===2).every(x=>!x.run&&!x.round));
          assert.equal(after.status,'ready');assert.equal(after.issued,issued);
          const next=await job.cmd(after,'startNext');assert.equal(next.phase,2);
        }else assert.equal(after.status,'final');
        continue;
      }
      if(c.status!=='running'||c.steps.some(s=>s.hold||s.status==='capacity'))break;
      const s=c.steps.find(x=>x.status==='acceptance');
      if(auto&&s){
        assert.ok(s.inspection&&!s.manualReview,'预授权流程未自动执行，不能使用人工方式补齐。');
      }else if(s&&!checked.has(s.run)){
        result.point='review '+s.task+'/'+s.round;
        await Z.examine(a,f,s,result);checked.add(s.run);
        result.point='run';
      }
      await wait(300);
    }
    result.final=brief(c);result.gates=c.gates;result.attempts=c.attempts;
    result.point='verify';
    for(const attempt of c.attempts){
      const r=await a.run(attempt.run_id);
      result.runs.push({id:r.id,status:r.status,version:r.version,simulated:r.simulated,task:attempt.task_id,model:r.local?.model,
        cli:r.local?.version,usage:r.local?.stats,reason:r.reason,approval:r.decision,application:r.application?.status,
        artifact:r.artifact?.digest,proof:r.artifact?.diff?.evidence,prerequisites:r.dispatchContext?.prerequisites});
    }
    assert.equal(c.status,'final',JSON.stringify(result.final));
    assert.equal(c.gates.filter(x=>x.kind==='phase-verified').length,2);
    assert.equal(c.gates.filter(x=>x.kind==='user-confirmed').length,mode==='stage'?2:0);
    assert.equal(c.gates.filter(x=>x.kind==='user-signed').length,0);
    assert.equal(c.gates.filter(x=>x.kind==='final-review'&&x.report.verified&&x.report.items.length===4).length,1);
    if(auto)await require('./verified-transfer.cjs').audit(a,c,result);
    assert.equal(result.reviews.length,3);assert.equal(result.reviews.filter(x=>x.stable).length,2);
    assert.equal(git(f.root,'rev-parse','HEAD^^'),f.commit);assert.equal(git(f.root,'status','--porcelain'),'');
    assert.equal(result.runs.filter(x=>x.approval==='rejected').length,1);
    assert.equal(result.runs.filter(x=>x.approval==='accepted'&&x.application==='applied').length,4);
    assert.ok(result.runs.every(x=>x.simulated===false&&x.cli));
    const deps=result.runs.find(x=>x.task==='join'&&x.approval==='accepted').prerequisites;
    assert.deepEqual(deps.filter(x=>x.source==='personal').map(x=>x.taskId).sort(),['a','a1','a2']);
    assert.deepEqual(deps.filter(x=>x.source==='executor').map(x=>x.taskId).sort(),['b','srv']);
    for(const dep of deps.filter(x=>x.source==='executor')){
      const accepted=result.runs.find(x=>x.approval==='accepted'&&x.task===dep.taskId);
      assert.equal(dep.artifact,accepted.artifact);
      assert.equal(dep.runId,accepted.id);
    }
    const latest=await a.get('/hosting');
    result.host=latest.summary;result.usage=await a.get('/capacity/stats');
    assert.equal(latest.revision,network?7:5);assert.ok(latest.project.tasks.every(t=>t.status==='done'));
    result.finalTCP=await exercise(f.root,'client','tcp');assert.equal(result.finalTCP.pass,true);
    result.point='notification';
    const queue=(await ns.read()).outbox;
    assert.equal(queue.length,1);assert.equal(queue[0].kind,'delivery');
    if(queue[0].status==='queued')app.server.runtime.advance(Math.max(Date.now(),queue[0].nextAt));
    const retry=await ns.wait(queue[0].id,'retry');
    assert.equal(retry.attempts,1);
    app.server.runtime.advance(retry.nextAt);
    const received=await ns.wait(queue[0].id);
    assert.equal(received.attempts,2);
    const audit=(await ns.read()).audit.filter(x=>x.outbox===received.id).reverse();
    result.delivery={snapshot:queue[0],retry,received,audit};
    assert.deepEqual(audit.map(x=>x.operation),['queued','sending','retry','sending','simulated']);
    await a.post('/sources/revoke',{});await a.post('/execution/revoke',{});
    result.point='done';result.passed=true;
  }catch(e){
    if(job)try{
      const c=await job.getCycle();result.failedState=brief(c);result.attempts=c.attempts;
      result.last=await Promise.all(c.steps.filter(x=>x.run).map(async x=>{
        const r=await job.run(x.run);
        if(['queued','running'].includes(r.status)){
          await job.call('/runs/'+r.id+'/actions',{action:'cancel'},[200,409]);
          await require('./cli-workflow.cjs').wait(job.call,r.id);
        }
        return {run:r.id,status:r.status,reason:r.reason,artifact:r.artifact};
      }));
    }catch{}
    throw e;
  }finally{
    try{
      if(app&&!network)await app.stop();
      for(const fn of cleanups)await fn();
      clean(base);
    }catch(e){result.cleanupError=e.code||e.name;result.passed=false;}
    result.cleaned=!fs.existsSync(base)&&(!network||!fs.existsSync(network.hub.home));
    const safe=JSON.stringify(result,(k,v)=>typeof v==='string'?v.replaceAll(base,'[示例目录]'):v,2);
    fs.writeFileSync(out,safe,{flag:'wx',mode:0o600});
    console.log('ZTransfer',mode,result.point,result.passed,result.cleaned);
    if(!result.cleaned)process.exitCode=1;
  }
}
if(require.main===module){
  const [flag,exe,model,out,mode,flow]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');assert.ok(model.startsWith('ollama/')&&!fs.existsSync(out));
  assert.ok(['stage','project'].includes(mode));
  assert.ok(flow===undefined||flow==='--preapproved');
  run(exe,model,out,mode,!!flow).catch(e=>{console.error(e.message.slice(0,800),e.stack.split('\n').find(x=>/\.cjs:\d+/.test(x)));process.exitCode=1;});
}
