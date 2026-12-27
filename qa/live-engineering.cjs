'use strict';
// Explicit opt-in only. The generated example contains no external project paths or credentials.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {start,tmp,clean,delegation}=require('./lab.cjs');
const {fixture,attach,makeCode,git,jury,deliveries,codeName}=require('./engineering.cjs');
const {issue}=require('../agent/permit.cjs');
const {teamFor}=require('./real-lab.cjs');
const {register,wait}=require('./cli-workflow.cjs');
const {hash}=require('../agent/database.cjs');
const {R}=require('./team.cjs');
async function run(exe,ocr,model,modelDigest,out){
  assert.match(model,/^ollama\//);
  const reviewer={model:model.slice(7),digest:modelDigest};
  const endpoint='http://127.0.0.1:11434/v1';
  const base=tmp(),cleanups=[],t={after(fn){cleanups.unshift(fn);}};
  const result={time:new Date().toISOString(),version:7,passed:false,stage:'fixture',model,
    scope:'ZTransfer synthetic local Git only. Programmatic QA seats. No personal browser state.'};
  let app;
  try{
    const f=fixture(t,{kind:'git',ocr,reviewer});
    const grant=path.join(base,'grant.json');
    const resource={id:'opencode',channel:'opencode',mode:'patch',exe,model,endpoint,provider:'本机',alias:'示例账号',terms:'local',timeoutSec:180};
    const {permit,code}=issue({label:'ZTransfer 示例',root:f.root,files:[codeName],write:[codeName],resources:[resource]},20);
    fs.writeFileSync(grant,JSON.stringify(permit),{flag:'wx',mode:0o600});
    app=await start({dir:path.join(base,'runtime'),env:{...f.env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:grant}});
    const a=await attach(app,f);
    const team={...teamFor(permit.resources),code};
    const auditor=R.member('auditor',team.lead.id);
    auditor.nodes=[team.node.id];team.config.members.push(auditor);
    const reg=await register(app,team,'opencode',a.s);
    await a.activate();
    const src=await a.bind(await a.preview());
    const b=await a.call('/bindings',{...delegation(a.origin,a.w),...a.s,goal:reg.input.goal,acceptance:reg.input.acceptance});
    const j=await jury(a,{tester:team.tester.id,auditor:auditor.id,director:team.lead.id});
    const baseline=git(f.root,'rev-parse','HEAD'),read=()=>fs.readFileSync(path.join(f.root,codeName),'utf8');
    result.base={revision:baseline,content:read()};result.stage='negative-control';
    const row=await a.post('/changes',{source:src.id,bindingId:b.bindingId,expectedRevision:b.revision,member:team.writer.id,
      requestId:randomUUID(),baseline:src.base.digest,paths:[codeName],confirmed:true});
    const bad=await a.seal(await a.edit(row,makeCode(0)));
    const negative=await j.check(bad);
    assert.equal(negative.decision,'fail');assert.equal(negative.payload.exit,1);
    const r=await a.info(row.id);result.failure={id:r.id,digest:r.proposal.digest,actual:r.proposal.patch,record:negative};
    result.stage='delegate-preview';
    const review={id:r.id,version:r.version,digest:r.proposal.digest};
    const preview=await a.post('/external-review/preview',review,200,j.auditor);
    assert.deepEqual(preview.packet.items.map(i=>i.path),[codeName]);
    const item=preview.packet.items[0];
    assert.ok(item.rules.length>80&&item.diff.includes('return 0;')&&item.diff.includes('return 1;'));
    assert.ok(!JSON.stringify(item).includes('outside.md'));
    result.preview={proof:preview.proof,version:preview.packet.version,diff:item.diff,rules:hash(item.rules),path:item.path};
    result.stage='delegated-review';
    const job=await a.post('/external-review',{...review,proof:preview.proof,review:preview.id,confirmed:true},200,j.auditor);
    const end=Date.now()+165000;
    while(Date.now()<end){
      const report=(await a.get('/external-review',{id:r.id})).items.find(x=>x.id===job.id);
      if(report.state!=='running'){result.report=report;break;}
      await new Promise(ok=>setTimeout(ok,450));
    }
    assert.equal(result.report?.state,'completed');
    const findings=result.report.result.reviewed[0].findings;
    assert.equal(result.report.result.reviewed[0].rules,result.preview.rules);
    assert.equal(result.report.result.reviewed[0].diff,hash(item.diff));
    assert.ok(findings.some(x=>x.line===2&&x.path===codeName&&x.quote.includes('return 0;')&&x.suggestion),'缺少对应到原文的建议');
    result.stage='reject';
    await j.audit(r,{decision:'object',objection:'返回零导致示例失败，要求仅替换返回语句。'});
    await j.sign(await a.info(row.id),{decision:'reject',reason:'固定测试不通过，创建关联修复单。'});
    const rejected=await a.info(row.id);assert.equal(rejected.state,'rejected');
    result.stage='opencode';
    const probe=await reg.probe();assert.equal(probe.fixture,false);
    const fields={...reg.fields(probe),bindingId:b.bindingId,expectedRevision:b.revision};
    const v=await reg.preview(fields);assert.equal(v.fixture,false);
    assert.equal(v.plan.engineering.source,src.id);assert.equal(v.plan.engineering.commit,baseline);
    const startRun=await a.call('/runs',reg.form(fields,v,r.id));
    const run=await wait(a.call,startRun.id,undefined,210000);
    result.run={id:run.id,status:run.status,simulated:run.simulated,program:run.local.version,model:run.local.model,stats:run.local.stats,
      reason:run.reason,artifact:run.artifact,input:v.input,plan:v.plan.engineering};
    assert.equal(run.simulated,false);assert.equal(run.status,'succeeded',run.reason);
    assert.equal(read(),makeCode(1));assert.equal(git(f.root,'rev-parse','HEAD'),baseline);
    const repair=await a.info(run.id);
    assert.equal(repair.parent,r.id);assert.equal(repair.origin,'cli');
    assert.equal((await a.info(r.id)).repair.successor,run.id);
    assert.equal(fs.readFileSync(path.join(repair.workspace,codeName),'utf8'),makeCode(3));
    assert.notEqual(r.branch,repair.branch);
    result.stage='independent-evidence';
    const checked=await j.pass(repair);
    assert.equal(checked.state,'approved');
    result.review={old:rejected.ledger,repair:checked.ledger,original:rejected.branch,branch:repair.branch,proposal:checked.proposal};
    result.stage='merge';
    const d=deliveries(a),stable=await d.integrate(checked);
    assert.equal(read(),makeCode(3));assert.equal(stable.revision,git(f.root,'rev-parse','HEAD'));
    result.stable=stable;
    result.stage='restore';
    const restored=await d.rollback(checked,stable);
    result.restored=restored;
    assert.equal(read(),makeCode(1));assert.equal(git(f.root,'rev-parse','HEAD'),restored.revision);
    assert.equal(git(f.root,'rev-parse','HEAD^'),stable.revision);
    assert.equal(git(f.root,'rev-parse','HEAD^^'),baseline);
    assert.equal(fs.readFileSync(path.join(f.root,'outside.md'),'utf8'),'独立内容');
    result.final={revision:git(f.root,'rev-parse','HEAD'),content:read(),clean:!git(f.root,'status','--porcelain')};
    assert.ok(result.final.clean);
    await a.post('/sources/revoke',{});await a.call('/execution/revoke',a.s);
    result.stage='complete';result.passed=true;
  }finally{
    if(app)await app.stop();
    for(const fn of cleanups)await fn();
    clean(base);
    fs.writeFileSync(out,JSON.stringify(result,null,2).replaceAll(base,'[合成测试目录]'),{flag:'wx',mode:0o600});
    console.log('real engineering verification',result.passed,result.stage);
  }
}
if(require.main===module){
  const [flag,exe,ocr,model,digest,out]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');assert.ok(out&&!fs.existsSync(out));
  run(exe,ocr,model,digest,out).catch(e=>{console.error(e.message.slice(0,360),e.stack.split('\n').find(x=>x.includes('live-engineering')));process.exitCode=1;});
}
