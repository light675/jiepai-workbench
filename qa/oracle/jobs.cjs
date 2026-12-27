'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {ORIGIN}=require('../../ops/oracle/client.cjs');
const fixture=require('../coop.cjs'),P=require('../../agent/node-packet.cjs');
const source='function sum(a,b) { return a + b; }';
module.exports=async function job(input){
  const {op,c,s,lab,linux,until,list}=input;
  if(op==='roles')return require('./roles.cjs')(input);
  if(op==='winapp')return require('./windows-smoke.cjs')(input);
  const post=(p,data={})=>c.api(p,{...s,...data});
  const get=(p,data={})=>c.api(p+'?'+new URLSearchParams({...s,...data}));
  const retrieve=async id=>{
    const r=await c.api('/runs/'+id);
    if(!['succeeded','failed','cancelled','interrupted'].includes(r.status))return null;
    if(r.status!=='succeeded')throw Object.assign(Error('Job was not successful'),{code:'job-'+r.status,status:r.remote?.outcome||'ERR'});
    assert.equal(r.simulated,false);assert.equal(r.remote.device,linux.id);
    const detail=await get('/nodes/jobs/receipt',{id});
    assert.equal(P.seal(detail.receipt),detail.digest);
    const delivery=detail.receipt;
    assert.ok(delivery.reads[0].text.trim()===source);
    assert.deepEqual(delivery.reads,delivery.after);
    assert.equal(delivery.output.edits.length,0);
    assert.ok(source.includes(delivery.output.evidence.trim()));
    return {id,real:true,status:r.status,adapter:delivery.adapter,proof:detail.digest,elapsed:delivery.elapsed,
      created:r.createdAt,started:r.startedAt,finished:r.finishedAt,
      evidence:delivery.output.evidence,reportedModel:delivery.reportedModel,unchanged:true};
  };
  const pathToRun=path.join(lab,op.endsWith('detached')?'stable-run.json':'remote-run.json');
  if(op.startsWith('check-'))return until(()=>retrieve(JSON.parse(fs.readFileSync(pathToRun)).id),210000);
  if(op==='cleanup'||op==='cleanup-free'){
    if(!linux.access.active)return {revoked:true};
    await post('/nodes/decision',{node:linux.id,revision:linux.revision,action:'unlink',confirmed:true,expected:linux.access.revision});
    const d=(await list()).find(x=>x.id===linux.id);assert.ok(!d.access.active);
    return {revoked:true};
  }
  const model=['free','suspend'].includes(op);
  const w=fixture.transfer(),p=w.projects[0];
  p.name='部署验收 · 加法样例';w.selected=p.id=s.projectId;
  const work=await fixture.connect({origin:ORIGIN,call:(p,b)=>c.api(p,b)},w,s);
  if(!(await work.list()).graph.revision)await work.sync();
  const adapter=model?'cloud-review':'contract';
  const n=(await list()).find(x=>x.id===linux.id);
  if(!n.access.active||!n.access.policy.adapters.includes(adapter)){
    await post('/nodes/decision',{node:n.id,revision:n.revision,action:'link',confirmed:true,expected:n.access.revision,
      capabilities:n.digest,expires:Date.now()+900000,adapters:[adapter],roots:['sandbox']});
  }
  let member='delta';
  if(model)member=await require('./free-team.cjs')({get,post,linux});
  const roster=await get('/teams/roster');
  const taskId=op==='remote'?'b':op==='suspend'?'doc':'srv';
  const frozen=await work.freeze(taskId,'核对 sum.js 中函数的返回值。保持只读，evidence 请逐字使用 return a + b;，不要附引号。');
  const spec={...s,bindingId:frozen.bindingId,expectedRevision:frozen.revision,teamRevision:roster.revision,member,mode:'stage',targets:[linux.id],
    strategy:'fixed',workspace:'fixed',root:'sandbox',adapter,files:[],write:[],difficulty:adapter==='inspect'?'C':'B',deadline:Date.now()+240000};
  const preview=await c.api('/nodes/jobs/preview',spec);
  if(!preview.selection.entry)throw Object.assign(Error('Not ready'),{code:'BLOCKED',status:preview.selection.reason.slice(0,70)});
  const run=await c.api('/nodes/jobs',{...spec,requestId:randomUUID(),proof:preview.proof,confirmed:true});
  fs.writeFileSync(path.join(lab,op+'-'+run.id+'.json'),JSON.stringify({id:run.id}),{flag:'wx'});
  if(op==='suspend'||op==='detached'){
    fs.writeFileSync(pathToRun,JSON.stringify({id:run.id}),{flag:'wx'});
    return {id:run.id,submitted:true,initial:run.status};
  }
  return until(()=>retrieve(run.id),model?190000:32000);
};
