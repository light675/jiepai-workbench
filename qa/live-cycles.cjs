'use strict';
// Explicitly scoped opt-in acceptance run. Only a throwaway synthetic source and an authorized local model.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:sleep}=require('node:timers/promises');
const {issue}=require('../agent/permit.cjs');
const {hash}=require('../agent/database.cjs');
const {tmp,start,clean,env}=require('./lab.cjs');
const {ready}=require('./ui-agent.cjs');
const {connect}=require('./coop.cjs');
const {client}=require('./hosting.cjs');
const {spec,cycles}=require('./cycles.cjs');
const {teamFor,seed,codeText,file}=require('./real-lab.cjs');
const {register}=require('./cli-workflow.cjs');
async function exercise(exe,model,out){
  const result={at:new Date().toISOString(),model,version:8,passed:false,step:'init',runs:[]};
  const base=tmp(),root=path.join(base,'synthetic'),grant=path.join(base,'grant.json'),dir=path.join(base,'data');
  const expected=codeText.replace('return 1;','return 3;');
  let app;
  try{
    seed(root);
    const resource={channel:'opencode',exe,model,provider:'本机',alias:'隔离迭代验证',terms:'local',timeoutSec:180,endpoint:'http://127.0.0.1:11434/v1'};
    const resources=['read','patch'].map(mode=>({...resource,id:'lab-'+mode,mode}));
    const {permit,code}=issue({label:'合成两阶段验收',root,files:[file],write:[file],resources},30);
    fs.writeFileSync(grant,JSON.stringify(permit),{flag:'wx',mode:0o600});
    const f={...teamFor([permit.resources[0]]),code};
    const w=ready(),p=w.projects[0];
    p.tasks[3].title='核对函数';
    p.tasks.push({...p.tasks[3],id:'patch',title:'调整重试次数',dependency:'b',number:5,progressLog:[]});
    result.step='install';
    app=await start({dir,env:{...env,JIEPAI_REAL:'1',JIEPAI_SIMULATE:'0',JIEPAI_EXEC_CONFIG:grant}});
    const a=client(await connect(app,w));
    await register(app,f,'opencode',a.s);
    const job=cycles(a,await a.activate(await a.prepare()));
    result.step='probe';
    const tasks=[];
    for(const r of resources){
      const probe=await a.post('/execution/probe',{resource:r.id});
      assert.ok(probe.version&&!probe.fixture);
      const patch=r.mode==='patch';
      tasks.push({taskId:patch?'patch':'b',goal:patch?'把 maxAttempts 函数的 return 1; 精确改成 return 3;，只改这一处。evidence 必须是原文 return 1;。':
        '指出 maxAttempts 的原始返回值。evidence 必须为逐字原文 return 1;，edits 为空。',files:[file],write:patch?[file]:[],
        candidates:[{member:f.writer.id,resource:r.id,checkId:probe.id,model:f.config.models[0].id}],
        criteria:[patch?{kind:'sha256',label:'只将返回值从一改到三，完整文件 SHA-256 与目标一致',file,expected:hash(expected)}:
          {kind:'quote',label:'在原文件中定位 return 1; 及行号',file,expected:'return 1;'}]});
    }
    const plan=spec('project',{executor:'cli',tasks,auto:true,parallel:1,maxRuns:4,maxRounds:2,
      limits:'仅分析获准的隔离样例，禁止调用工具和发布。',goal:'先了解函数，再在独立副本中只把返回值从 1 改为 3。',
      acceptance:'引文逐字匹配且修改后完整文件与指定版本一致。'});
    result.step='start';
    const preview=await job.preview(plan);
    assert.equal(preview.spec.simulated,false);assert.equal(preview.spec.phases,2);
    let c=await job.start(plan,{proof:preview.proof});
    result.step='autonomous';
    const until=Date.now()+520000;
    while(Date.now()<until){
      await sleep(500);
      c=await job.getCycle();
      if(c.status!=='running'||c.steps.some(x=>x.hold||x.status==='capacity'))break;
    }
    result.context={status:c.status,note:c.note,steps:c.steps.map(({task,round,status,reason})=>({task,round,status,reason}))};
    result.gates=c.gates;result.attempts=c.attempts;
    for(const step of c.steps)if(step.previous){
      const r=await a.run(step.previous);
      result.runs.push({task:step.task,id:r.id,model:r.local?.model,cli:r.local?.version,metrics:r.local?.stats,version:r.version,simulated:r.simulated,
        status:r.status,approval:r.decision,application:r.application?.status,baseline:r.local?.baseline,proof:r.artifact?.diff?.evidence,
        result:r.artifact?.diff?.digest,artifact:r.artifact?.digest,prerequisites:r.dispatchContext?.prerequisites});
    }
    assert.equal(c.status,'final',JSON.stringify(result.context));
    assert.equal(c.gates.filter(x=>x.kind==='phase-verified').length,2);
    assert.equal(c.gates.filter(x=>x.kind==='user-signed').length,0);
    assert.equal(result.runs.length,2);
    assert.equal(result.runs[1].prerequisites[0].artifact,result.runs[0].artifact);
    assert.ok(result.runs.every(x=>x.status==='succeeded'&&!x.simulated&&x.approval==='accepted'&&x.application==='applied'));
    const run=result.runs[1].id;
    assert.equal(fs.readFileSync(path.join(dir,'jobs',run,'work',file),'utf8'),expected);
    assert.equal(fs.readFileSync(path.join(root,file),'utf8'),codeText);
    const latest=await a.get('/hosting');
    assert.equal(latest.revision,3);
    result.host=latest.summary;result.usage=await a.get('/capacity/stats');
    result.step='done';result.passed=true;
    await a.call('/execution/revoke',a.s);
  }finally{
    if(app)await app.stop();
    fs.writeFileSync(out,JSON.stringify(result,null,2),{flag:'wx'});
    clean(base);console.log(result.step,result.context);
  }
}
if(require.main===module){
  const [flag,exe,model,out]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');assert.ok(model.startsWith('ollama/')&&!fs.existsSync(out));
  exercise(exe,model,out).catch(e=>{console.error(e.message.slice(0,600));process.exitCode=1;});
}
