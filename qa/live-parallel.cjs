'use strict';
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {issue}=require('../agent/permit.cjs');
const {hash}=require('../agent/database.cjs');
const {tmp,clean,start,env}=require('./lab.cjs');
const {teamFor}=require('./real-lab.cjs');
const {wait}=require('./cli-workflow.cjs');
const {connect,transfer}=require('./coop.cjs');
async function real(exe,model,out,endpoint){
  assert.ok(!fs.existsSync(out)&&model.startsWith('ollama/')&&new URL(endpoint).hostname==='127.0.0.1');
  const base=tmp(),root=path.join(base,'engineering'),file=path.join(base,'permission.json'),dir=path.join(base,'runtime');
  const result={at:new Date().toISOString(),model,verified:false,stages:[],runs:[]};
  const cases=[['b','client.cjs','clientAttempts'],['srv','server.cjs','serverAttempts']];
  let app;
  try{
    fs.mkdirSync(root);
    const names=cases.map(([,name,fn])=>{
      fs.writeFileSync(path.join(root,name),"'use strict';\nmodule.exports = function "+fn+"() { return 1; };\n",{flag:'wx'});
      return name;
    });
    const x={id:'opencode',channel:'opencode',mode:'patch',exe,model,endpoint,provider:'本机',alias:'本机合成双端',terms:'local',timeoutSec:240};
    const {permit,code}=issue({label:'ZTransfer 双端独立并行',root,files:names,write:names,resources:[x]},25);
    fs.writeFileSync(file,JSON.stringify(permit),{mode:0o600,flag:'wx'});
    const {config,writer,node}=teamFor(permit.resources);
    const other={...structuredClone(writer),id:randomUUID(),name:'第二执行者'};
    config.members.push(other);config.parallel=node.parallel=config.models[0].parallel=2;
    app=await start({dir,manualClock:true,env:{...env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:file}});
    const a=await connect(app,transfer()),{call,s}=a;
    await a.sync();
    await call('/teams',{...s,action:'save',config,expectedRevision:0});
    await call('/execution/activate',{...s,code});
    const check=await call('/execution/probe',{...s,resource:'opencode'});
    assert.equal(check.stage,'connected');assert.ok(!check.fixture);result.cli=check.version;
    for(const [i,[id,name,fn]] of cases.entries()){
      const frozen=await a.freeze(id,'只修改 '+name+' 中 '+fn+' 的返回值，用唯一原文 return 1; 替换为 return 3;。');
      const resource={member:(i?other:writer).id,model:config.models[0].id,resource:x.id,checkId:check.id,files:[name],write:[name]};
      const fields={bindingId:frozen.bindingId,expectedRevision:frozen.revision,teamRevision:1};
      const view=await call('/execution/preview',{...fields,...resource});
      assert.deepEqual(view.plan.files.map(f=>f.name),[name]);
      assert.ok(view.input.includes(fn)&&!view.input.includes(cases[1-i][2]));
      await call('/orders',{...s,...fields,planRevision:1,requestId:randomUUID(),method:'smart',executor:x.channel,mode:'stage',paths:[],
        confirmation:true,candidates:[{...resource,proof:view.proof}]});
    }
    await a.order('join');
    const q=await a.pulse();
    result.stages=q.orders.map(o=>[o.taskId,o.state,o.executor]);
    assert.equal(q.orders.filter(o=>o.runId).length,2);
    assert.equal(q.orders.find(o=>o.taskId==='join').state,'waiting');
    const runs=await Promise.all(cases.map(([id])=>wait(call,q.orders.find(o=>o.taskId===id).runId,undefined,270000)));
    result.outcomes=runs.map(r=>({task:r.taskId,member:r.member,id:r.id,reason:r.reason,status:r.status,at:r.startedAt,end:r.finishedAt}));
    result.overlapMs=Math.min(...runs.map(x=>x.finishedAt))-Math.max(...runs.map(x=>x.startedAt));
    for(const [i,r] of runs.entries()){
      assert.equal(r.simulated,false);
      const [,name]=cases[i],before=fs.readFileSync(path.join(root,name),'utf8');
      const work=path.join(dir,r.local.workspace);
      const actual=fs.readFileSync(path.join(work,name),'utf8');
      result.runs.push({id:r.id,task:r.taskId,member:r.member,status:r.status,reason:r.reason,model:r.local.model,version:r.local.version,
        started:r.startedAt,finished:r.finishedAt,mode:r.local.mode,code:r.local.exitCode,source:hash(before),after:hash(actual),
        proof:r.artifact?.diff.evidence,diff:r.artifact?.diff.patches,decision:r.decision});
      assert.equal(r.status,'succeeded',r.reason);
      assert.deepEqual(fs.readdirSync(work),[name]);
      assert.equal(actual,before.replace('return 1;','return 3;'));assert.match(before,/return 1;/);
      assert.equal(r.decision,'pending');
    }
    assert.ok(result.overlapMs>0);assert.notEqual(runs[0].member,runs[1].member);
    await a.pulse();assert.equal((await a.get('join')).runId,null);
    for(const [id] of cases)await a.review(id);
    const join=await a.get('join');assert.ok(join.runId);
    const bound=await a.run(join.runId);
    result.integration={simulated:bound.simulated,started:bound.createdAt,prerequisites:bound.dispatchContext.prerequisites};
    assert.equal(bound.dispatchContext.prerequisites.filter(x=>x.source==='executor').length,2);
    await call('/controls',{...s,mode:'stopped'});await call('/execution/revoke',s);
    result.verified=true;
  }finally{
    if(app)await app.stop();
    clean(base);
    fs.writeFileSync(out,JSON.stringify(result,null,2),{flag:'wx'});
    console.log('real parallel CLI, synthetic acceptance and join',result.verified,result.overlapMs);
  }
}
if(require.main===module){
  const [flag,...args]=process.argv.slice(2);assert.equal(flag,'--authorized-local-only');
  real(...args).catch(e=>{console.error(e.message.slice(0,250),e.stack.split('\n').find(x=>x.includes('live-parallel')));process.exitCode=1;});
}
