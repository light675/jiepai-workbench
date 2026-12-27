'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const R=require('../../dist/agent-roster.js');
module.exports=async function freeTeam({get,post,linux}){
  const tool=linux.capabilities.adapters.find(a=>a.id==='cloud-review');
  assert.ok(tool&&tool.terms==='free'&&/^opencode\/[a-z0-9.-]+-free$/.test(tool.model));
  let team=await get('/teams');
  if(!team.config){
    const config=R.preset('lite'),member=config.members.find(m=>m.kind==='engineer');
    config.name='隔离验收';
    const grants=['read','network'];
    config.nodes.push({...R.node(linux.name),id:linux.id,type:'remote',grants});
    const account={id:randomUUID(),alias:tool.quota.alias,provider:tool.quota.provider};
    const model={id:randomUUID(),channel:'opencode',account:account.id,node:linux.id,name:tool.model,
      endpoint:'',enabled:true,parallel:1};
    config.accounts.push(account);config.models.push(model);
    Object.assign(member,{nodes:[linux.id],models:[model.id],grants});
    team=await post('/teams',{expectedRevision:0,action:'save',config});
  }
  assert.equal(team.config.name,'隔离验收');
  const pools=(await get('/capacity')).pools.filter(x=>x.alias===tool.quota.alias);
  assert.equal(pools.length,1);
  const pool=pools[0];
  assert.equal(pool.active,0);
  assert.ok(!pool.revision||pool.origin==='仅为隔离样例预留一次免费调用（估计）');
  await post('/capacity/sample',{quota:pool.quota,expectedRevision:pool.revision,parallel:1,reserved:0,remaining:1,
    used:0,kind:'estimate',origin:'仅为隔离样例预留一次免费调用（估计）',resetAt:null,until:Date.now()+480000,confirmed:true});
  return team.config.members.find(x=>x.kind==='engineer').id;
};
