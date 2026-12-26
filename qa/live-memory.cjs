'use strict';
// Opt-in test using a local Ollama model and two new OpenCode sessions. No external services.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID,randomInt}=require('node:crypto');
const {issue}=require('../agent/permit.cjs');
const {hash}=require('../agent/database.cjs');
const {env,tmp,clean,start}=require('./lab.cjs');
const {seed,teamFor,file,codeText}=require('./real-lab.cjs');
const {connect,transfer}=require('./coop.cjs');
const {register,wait}=require('./cli-workflow.cjs');
const {notebook,exampleSkill}=require('./knowledge.cjs');

async function verify(exe,model,out,endpoint){
  const base=tmp(),root=path.join(base,'example'),grant=path.join(base,'grant.json');
  const result={time:new Date().toISOString(),version:6,model,stage:'setup',passed:false,runs:[]};
  let app;
  try{
    assert.equal(new URL(endpoint).hostname,'127.0.0.1');assert.ok(model.startsWith('ollama/'));
    seed(root);
    const resource={id:'opencode',channel:'opencode',mode:'read',exe,model,endpoint,provider:'本机',alias:'示例账号',terms:'local',timeoutSec:180};
    const {permit,code}=issue({label:'ZTransfer 交接示例',root,files:[file],write:[],resources:[resource]},20);
    fs.writeFileSync(grant,JSON.stringify(permit),{flag:'wx',mode:0o600});
    const f={...teamFor(permit.resources),code};
    app=await start({dir:path.join(base,'runtime'),env:{...env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:grant}});
    const a=await connect(app,transfer()),reg=await register(app,f,'opencode',a.s),l=notebook(a);
    await a.sync();
    const tag='JT'+randomInt(1000,9999),next='HD'+randomInt(1000,9999);
    result.expected={tag,next};
    const writer=await a.seat(f.writer.id),lead=await a.seat(f.lead.id);
    let skill=await l.draft({...exampleSkill,content:'检查 {{task}}。工单规范码 '+tag+'。摘要要写出规范码。如有交接摘要，请同时提供交接待办码。'},
      {},writer);
    result.trial=await l.change(skill,'test',{sample:{task:'文档',input:'样例',expected:tag}},200,writer);
    assert.ok(result.trial.passed);
    skill=await l.change(skill,'endorse',{},200,lead);skill=await l.approve(skill,lead);
    const other=await l.draft({category:'issue',content:'DO_NOT_LOAD_PRIVATE_MARKER'},{layer:'personal',member:f.tester.id});
    await l.approve(other);
    await l.draft({content:'DO_NOT_LOAD_DRAFT_MARKER'});
    const b=await a.freeze('b','指出 maxAttempts 原返回值。summary 必须包含 references 中以 JT 开头的全部规范码。如提供 handover.notes.todo，以 HD 开头的交接待办码也必须写入 summary。仅返回要求的 JSON。evidence 必须为原文 return 1;');
    for(let i=0;i<2;i++){
      result.stage=i?'second-session':'first-session';
      const probe=await reg.probe();
      assert.equal(probe.fixture,false);
      const data={member:f.writer.id,model:f.config.models[0].id,resource:resource.id,checkId:probe.id,teamRevision:1,
        bindingId:b.bindingId,expectedRevision:b.revision};
      const v=await a.call('/execution/preview',data);
      assert.equal(v.fixture,false);assert.ok(!v.input.includes('DO_NOT_LOAD_'));
      assert.ok(v.input.includes(tag));assert.equal(v.input.includes(next),i===1);
      assert.equal(v.plan.memory.manifest.length,1);assert.equal(v.plan.memory.manifest[0].id,skill.id);
      const row=await a.call('/runs',{...data,proof:v.proof,mode:'stage',requestId:randomUUID(),executor:'opencode',confirmed:true});
      const r=await wait(a.call,row.id,undefined,210000);
      const receipt={id:r.id,program:r.local.version,simulated:r.simulated,status:r.status,summary:r.artifact?.summary,
        reason:r.reason,input:v.input,digest:r.local.plan.inputDigest,source:r.local.baseline,artifact:r.artifact?.digest,
        evidence:r.artifact?.diff?.evidence,stats:r.local.stats,manifest:r.dispatchContext.memory.manifest};
      result.runs.push(receipt);
      assert.equal(r.status,'succeeded',r.reason);assert.equal(r.simulated,false);assert.equal(hash(v.input),receipt.digest);
      assert.ok(receipt.summary.includes(tag),'缺少规范码');assert.ok(codeText.includes(receipt.evidence.quote));
      assert.equal(fs.readFileSync(path.join(root,file),'utf8'),codeText);
      if(!i){
        await a.call('/runs/'+r.id+'/reviews',{version:r.version,decision:'reject',reason:'首次示例只读答复，增加交接材料后复测。'});
        const point=await l.post('/handover',{runId:r.id,kind:'session',done:'已核对当前值',todo:'交接待办码 '+next,next:'请核对并报告交接待办码'});
        const verified=await l.checkpoint(point.id);
        assert.ok(verified.verified);assert.equal(verified.simulated,false);assert.equal(verified.artifact,r.artifact.digest);
        result.checkpoint=verified;
        await l.configure({checkpoint:{id:point.id,digest:point.digest}});
      }else{
        assert.ok(receipt.summary.includes(next),'缺少交接待办码');
        assert.notEqual(receipt.id,result.runs[0].id);
        assert.equal(r.dispatchContext.memory.material.handover.artifact,result.runs[0].artifact);
      }
    }
    await a.call('/execution/revoke',a.s);result.stage='done';result.passed=true;
  }finally{
    if(app)await app.stop();clean(base);
    fs.writeFileSync(out,JSON.stringify(result,null,2),{flag:'wx'});
    console.log('real memory verification',result.passed,result.stage);
  }
}
if(require.main===module){
  const [flag,exe,model,out,endpoint]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');assert.ok(out&&!fs.existsSync(out));
  verify(exe,model,out,endpoint).catch(e=>{console.error(e.message.slice(0,320),e.stack.split('\n').find(x=>x.includes('live-memory')));process.exitCode=1;});
}
