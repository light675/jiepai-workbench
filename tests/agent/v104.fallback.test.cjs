'use strict';
// Real HTTP and TLS controllers with disposable accounts. Only the model CLI is
// replaced: no credentials, external model providers or user workspaces are used.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto'),path=require('node:path');
const CLI=require('../../agent/cli.cjs'),R=require('../../dist/agent-roster.js');
const {service,delegation}=require('../../qa/lab.cjs');
const {ready}=require('../../qa/ui-agent.cjs'),{scope}=require('../../qa/team.cjs');
const {fixture,teamFor,configFixture}=require('../../qa/real-lab.cjs');
const {wait,sleep}=require('../../qa/cli-workflow.cjs'),{project}=require('../../qa/node-tasks.cjs');

const primary='alpha/primary',free='opencode/standby-free',included='beta/bundled';
const same='ALPHA/second',paid='gamma/metered',absent='delta/missing',disabled='epsilon/disabled';
const expired='zeta/old',estimated='eta/estimate',undeclared='theta/unknown';
const catalog=[primary,free,included,same,paid,disabled,expired,estimated,undeclared].sort();
const resource=()=>({...fixture('opencode'),provider:'opencode',alias:'隔离测试组',terms:'role',model:'@role',mode:'read'});

function roster(config,member,node,account){
  const models=new Map();
  for(const name of [...catalog,absent]){
    const row={id:randomUUID(),name,node,account,channel:'opencode',endpoint:'',parallel:1,enabled:name!==disabled};
    if(name===paid)row.billing={kind:'metered',upperCents:1};
    else if(name!==free&&name!==undeclared)row.billing={kind:'included'};
    models.set(name,row);
  }
  config.models=[...models.values()];
  for(const m of config.members)m.models=m===member?[models.get(primary).id,models.get(free).id]:[];
  member.fallback=true;
  return models;
}

async function setup(t,remote,quotaError=true){
  const r=resource(),started=[];
  let s,call,config,member,models,prepare,preview,submit,waitForFailure,revision=0;
  if(remote){
    const a=await project(t);
    s=a.s;call=a.call;
    // Even if an obsolete proof is accepted by mistake, the worker cannot launch
    // an external CLI. The quota signal travels through the worker's TLS receipt.
    t.mock.method(CLI,'cli',()=>({
      probe:async()=>({version:'2.6.7',catalog}),
      start:({resource})=>{
        started.push(resource.model);
        return {done:Promise.resolve({code:1,error:quotaError?'QUOTA':'EXECUTION'})};
      }
    }));
    const d=await a.device('额度隔离终端',{adapters:[{id:r.id,name:'角色目录',type:'opencode',grade:'B',
      timeout:r.timeoutSec,resource:{...r,binaryHash:'a'.repeat(64)}}]});
    config=R.preset('lite');member=config.members[1];
    const account={id:randomUUID(),provider:r.provider,alias:r.alias},grants=['read','network'];
    config.accounts.push(account);
    config.nodes.push({...R.node('已核对终端'),id:d.id,type:'remote',grants});
    Object.assign(member,{nodes:[d.id],grants});
    models=roster(config,member,d.id,account.id);
    let work;
    prepare=async()=>{work=await a.draft(d,{member:member.id,adapter:r.id,teamRevision:revision});};
    preview=async name=>{
      const input={...work,teamRevision:revision};
      const result=await a.preview(input),plan=result.plan.options[0];
      assert.equal(plan.model,name);
      if(result.selection.entry)assert.equal(result.selection.entry.model,name);
      return {input,plan,proof:result.proof,eligible:!!result.selection.entry};
    };
    submit=({input,proof},status=200)=>a.submit(input,proof,{},status);
    waitForFailure=id=>a.wait(id,'failed');
  }else{
    s=scope();
    const f=configFixture(t,'success',{resources:[r]});
    const driver=CLI.cli({fixture:(resource,args)=>{
      if(args[0]==='models')return ['-e','console.log('+JSON.stringify(catalog.join('\n'))+')'];
      if(args[0]==='run'&&args.includes('--model'))started.push(args[args.indexOf('--model')+1]);
      return [path.resolve(__dirname,'../../qa/cli-fixture.cjs'),resource.channel,quotaError?'quota':'exit',resource.model,...args];
    }});
    const app=await service(t,{env:f.env,driver});
    call=app.call;
    const team=teamFor([r]);config=team.config;member=team.writer;
    models=roster(config,member,team.node.id,config.accounts[0].id);
    let work;
    prepare=async()=>{
      await call('/execution/activate',{...s,code:f.code});
      const probe=await call('/execution/probe',{...s,resource:r.id});
      assert.deepEqual(probe.catalog,catalog);
      const b=await call('/bindings',{...delegation(app.origin,ready()),...s,goal:'合成模型选择',acceptance:['核对额度']});
      work={member:member.id,resource:r.id,bindingId:b.bindingId,expectedRevision:b.revision,checkId:probe.id};
    };
    preview=async name=>{
      const result=await call('/execution?'+new URLSearchParams(s));
      const match=result.resources[0].matches.find(x=>x.member===member.id);
      assert.equal(match.name,name);
      const input={...work,teamRevision:revision,model:match.model};
      const {plan,proof}=await call('/execution/preview',input);
      assert.equal(plan.model,name);
      assert.deepEqual(plan.fallback,match.fallback);
      return {input,plan,proof,eligible:!match.reason};
    };
    submit=({input,proof},status=200)=>call('/runs',{...input,proof,confirmed:true,mode:'stage',executor:'opencode',requestId:randomUUID()},status);
    waitForFailure=id=>wait(call,id);
  }
  const save=async(names=[primary,free,included],fallback=true)=>{
    member.models=names.map(name=>models.get(name).id);
    if(fallback===null)delete member.fallback;
    else member.fallback=fallback;
    const result=await call('/teams',{...s,action:'save',config,expectedRevision:revision});
    revision=result.revision;
  };
  const pool=async name=>{
    const {pools}=await call('/capacity?'+new URLSearchParams(s));
    const found=pools.find(x=>x.provider.toLowerCase()===name.split('/')[0].toLowerCase()&&x.alias===r.alias);
    assert.ok(found,'缺少额度组 '+name);
    return found;
  };
  const sample=async(name,values={})=>{
    const {quota,revision:expectedRevision}=await pool(name);
    return call('/capacity/sample',{...s,quota,expectedRevision,parallel:2,reserved:0,used:0,
      kind:'reported',remaining:0,origin:'合成额度读数',until:Date.now()+60000,confirmed:true,...values});
  };
  await save();await prepare();
  return {save,pool,sample,preview,submit,waitForFailure,started};
}

for(const remote of [false,true]){
  const env=remote?'隔离 TLS 节点':'本机服务';
  test('10.4 额度切换 · '+env+' · 真实预览仅在上报零余额后切换，旧确认不能改变模型',async t=>{
    const a=await setup(t,remote);
    assert.equal((await a.preview(primary)).plan.fallback,undefined);
    await a.sample(primary,{remaining:2});
    const first=await a.preview(primary);
    assert.equal(first.plan.fallback,undefined);
    await a.sample(primary);
    const next=await a.preview(free);
    assert.equal(next.plan.terms,'free');assert.equal(next.plan.fallback.from,primary);
    assert.match(next.plan.fallback.reason,/额度/);
    assert.notEqual(next.plan.quota,first.plan.quota);
    assert.equal(next.plan.quota,(await a.pool(free)).quota);
    assert.equal(next.eligible,true);assert.notEqual(next.proof,first.proof);
    assert.equal((await a.submit(first,remote?409:403)).error,remote?'PLAN_CHANGED':'MODEL_DENIED');
    if(!remote)assert.equal((await a.submit({...next,proof:first.proof},409)).error,'BASE_CHANGED');
    await a.sample(free);
    const last=await a.preview(included);
    assert.equal(last.plan.terms,'included');assert.equal(last.plan.fallback.from,primary);
    assert.equal(last.plan.quota,(await a.pool(included)).quota);
    assert.notEqual(last.proof,next.proof);
    await a.sample(included);
    const blocked=await a.preview(primary);
    assert.equal(blocked.eligible,false);assert.equal(blocked.plan.fallback,undefined);
    assert.deepEqual(a.started,[]);
  });

  test('10.4 额度切换 · '+env+' · 未启用、同组、付费、未核计费、不在目录、停用或过期均不替换',async t=>{
    const a=await setup(t,remote);
    await a.sample(primary);
    for(const setting of [null,false]){
      await a.save([primary,free],setting);
      assert.equal((await a.preview(primary)).plan.fallback,undefined);
    }
    for(const candidate of [same,paid,undeclared,absent,disabled]){
      await a.save([primary,candidate]);
      const result=await a.preview(primary);
      assert.equal(result.plan.fallback,undefined,candidate);
      assert.equal(result.eligible,false,candidate);
    }
    await a.save([estimated,free]);
    await a.sample(estimated,{kind:'estimate'});
    assert.equal((await a.preview(estimated)).plan.fallback,undefined);
    await a.save([expired,free]);
    await a.sample(expired,{until:Date.now()+800});
    await sleep(850);
    const stale=await a.pool(expired);
    assert.equal(stale.kind,'unknown');assert.equal(stale.remaining,null);assert.equal(stale.blocked,true);
    assert.equal((await a.preview(expired)).plan.fallback,undefined);
    await a.save([primary,expired,same,paid,disabled,absent,included]);
    assert.equal((await a.preview(included)).plan.fallback.from,primary);
    assert.deepEqual(a.started,[]);
  });

  test('10.4 额度切换 · '+env+' · 执行端明确拒绝后不自动重试，只在下一次预览给出备用',async t=>{
    const a=await setup(t,remote),view=await a.preview(primary);
    const run=await a.submit(view);
    const result=await a.waitForFailure(run.id);
    assert.equal(result.status,'failed');
    const locked=await a.pool(primary);
    assert.equal(locked.blocked,true);assert.equal(locked.remaining,null);
    assert.match(locked.reason,/执行端报告额度受限/);
    const next=await a.preview(free);
    assert.equal(next.plan.fallback.from,primary);assert.equal(next.plan.fallback.reason,locked.reason);
    assert.deepEqual(a.started,[primary]);
  });

  test('10.4 额度切换 · '+env+' · 普通进程失败不会变成额度封锁或改用其他模型',async t=>{
    const a=await setup(t,remote,false);
    const run=await a.submit(await a.preview(primary));
    assert.equal((await a.waitForFailure(run.id)).status,'failed');
    assert.equal((await a.pool(primary)).blocked,false);
    assert.equal((await a.preview(primary)).plan.fallback,undefined);
    assert.deepEqual(a.started,[primary]);
  });
}
