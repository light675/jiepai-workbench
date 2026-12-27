'use strict';
// Only synthetic data and the role preflight. Never enqueue a run or change an account's quota.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const R=require('../../dist/agent-roster.js'),{ORIGIN}=require('../../ops/oracle/client.cjs'),fixture=require('../coop.cjs');
module.exports=async function inspectRoles({linux,c,s,list}){
  assert.equal(s.projectId,'isolated-validation');
  const post=(route,b)=>c.api(route,{...s,...b});
  const get=route=>c.api(route+'?'+new URLSearchParams(s));
  const device=async()=>(await list()).find(x=>x.id===linux.id);
  const a=linux.capabilities.adapters.find(x=>x.id==='cloud-review');
  assert.equal(a.type,'opencode');assert.equal(a.terms,'role');assert.equal(a.model,'@role');
  assert.ok(a.catalog.length>1&&!linux.access.active);
  const old=await get('/teams');
  assert.ok(!old.config||old.config.name==='验收 · 角色选模');
  const w=fixture.transfer();w.selected=w.projects[0].id=s.projectId;w.projects[0].name='验收 · 角色选模';
  const work=await fixture.connect({origin:ORIGIN,call:(p,b)=>c.api(p,b)},w,s);
  if(!(await work.list()).graph.revision)await work.sync();
  const models=a.catalog.filter(x=>require('../../agent/role-models.cjs').free(x)).slice(0,2);
  assert.equal(models.length,2);
  const config=R.preset('lite'),grants=['read','network'],account={id:randomUUID(),...a.quota};
  config.name='验收 · 角色选模';
  config.nodes.push({...R.node(linux.name),id:linux.id,type:'remote',grants});config.accounts.push(account);
  config.models=models.map(name=>({id:randomUUID(),channel:'opencode',name,account:account.id,node:linux.id,enabled:true,parallel:1,endpoint:''}));
  const people=config.members.slice(1);
  for(const [i,m] of people.entries()){
    Object.assign(m,{grants,nodes:[linux.id],models:[config.models[i].id,config.models[1-i].id]});
  }
  const team=await post('/teams',{expectedRevision:old.revision,action:'save',config});
  const results=[];
  try{
    await post('/nodes/decision',{node:linux.id,revision:linux.revision,action:'link',confirmed:true,expected:linux.access.revision,
      capabilities:linux.digest,expires:Date.now()+300000,adapters:[a.id],roots:['sandbox']});
    const b=await work.freeze('srv','样例预览，仅核对模型路径，不触发外部推理。');
    for(const [i,m] of people.entries()){
      const p=await post('/nodes/jobs/preview',{bindingId:b.bindingId,expectedRevision:b.revision,teamRevision:team.revision,member:m.id,mode:'stage',
        targets:[linux.id],strategy:'fixed',workspace:'fixed',root:'sandbox',adapter:a.id,files:[],write:[],difficulty:'B',deadline:Date.now()+260000});
      const target=p.plan.options[0];
      assert.equal(target.roleSelected,true);assert.equal(target.model,models[i]);
      assert.equal(target.modelId,m.models[0]);assert.equal(target.type,'opencode');
      results.push({role:m.kind,selected:target.model,eligible:!!p.selection.entry,reason:p.selection.trace[0].reasons});
    }
    assert.notEqual(results[0].selected,results[1].selected);
  }finally{
    const d=await device();
    if(d.access.active)await post('/nodes/decision',{node:d.id,revision:d.revision,action:'unlink',confirmed:true,expected:d.access.revision});
  }
  assert.ok(!(await device()).access.active);
  return {catalogCount:a.catalog.length,version:a.version,results,grantsRevoked:true,submitted:0};
};
