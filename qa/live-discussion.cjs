'use strict';
// Explicit opt-in. One authorized local model. No external account, engineering files or private project data.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {issue}=require('../agent/permit.cjs');
const {hash}=require('../agent/database.cjs');
const {env,tmp,clean,start}=require('./lab.cjs');
const {seed,teamFor,file}=require('./real-lab.cjs');
const {connect,transfer}=require('./coop.cjs');
const {register,wait,sleep}=require('./cli-workflow.cjs');
async function verify({exe,model,endpoint,output}){
  const base=tmp(),root=path.join(base,'fixture'),grant=path.join(base,'grant.json');
  const result={version:5,time:new Date().toISOString(),stage:'preflight',verified:false,model};
  let app;
  try{
    assert.equal(new URL(endpoint).hostname,'127.0.0.1');assert.ok(model.startsWith('ollama/'));
    seed(root);
    const resource={id:'opencode',channel:'opencode',mode:'patch',exe,model,endpoint,provider:'本机',alias:'合成测试',terms:'local',timeoutSec:180};
    const {permit,code}=issue({label:'ZTransfer 双端合成工作区',root,files:[file],write:[file],resources:[resource]},20);
    fs.writeFileSync(grant,JSON.stringify(permit),{flag:'wx',mode:0o600});
    const f={...teamFor(permit.resources),code};
    app=await start({dir:path.join(base,'runtime'),env:{...env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:grant}});
    const a=await connect(app,transfer()),registration=await register(app,f,'opencode',a.s);
    await a.sync();
    const probe=await registration.probe();
    assert.equal(probe.stage,'connected');assert.equal(probe.fixture,false);
    result.cli=probe.version;
    const team={...a.s,member:f.writer.id,model:f.config.models[0].id,resource:resource.id,checkId:probe.id,teamRevision:1};
    result.stage='group';
    const m=await a.msg({mentions:[f.writer.id],taskId:'',text:'节拍示例。用一句话回答，3 次尝试每次发送 2 个分片，总数是多少？使用阿拉伯数字。'});
    async function ask(body){
      const preview=await a.call('/calls/preview',body);
      assert.equal(preview.terms,'local');assert.equal(preview.plan.fixture,false);
      assert.ok(!preview.input.includes('maxAttempts'));
      const request={...body,proof:preview.proof,requestId:randomUUID(),confirmed:true};
      const created=await a.call('/calls',request);
      assert.equal((await a.call('/calls',request)).id,created.id);
      const until=Date.now()+200000;
      do{
        const call=(await a.call('/calls'+a.query)).items.find(row=>row.id===created.id);
        if(['succeeded','failed','cancelled','interrupted'].includes(call.state)){
          assert.equal(call.fixture,false);assert.equal(call.state,'succeeded',call.reason);
          assert.equal(call.inputDigest,hash(preview.input));
          return {input:preview.input,receipt:call};
        }
        await sleep(160);
      }while(Date.now()<until);
      throw Error('TIMEOUT');
    }
    result.group=await ask({...team,messageId:m.id,channel:'team'});
    const messages=(await a.call('/messages'+a.query+'&channel=team')).items;
    assert.equal(messages.length,2);assert.equal(messages[1].purpose,'model');assert.equal(messages[1].speaker,f.writer.id);
    assert.equal(messages[1].ref,m.id);
    result.group.answer=messages[1].text;assert.match(result.group.answer,/6|六/);
    result.stage='meeting';
    let r=await a.meeting({topic:'示例独立发言。仅回答 7 个分片减去已确认的 2 个，还剩几个？使用阿拉伯数字。',
      members:[f.lead.id,f.writer.id],chair:f.lead.id,secretary:f.writer.id,budget:2,rounds:1});
    r=await a.stage(r,'speak',{kind:'opinion',speaker:f.lead.id,recorded:true,text:'不可泄漏的合成首轮样例'});
    result.meeting=await ask({...team,meetingId:r.id,channel:r.id,kind:'opinion'});
    assert.ok(!result.meeting.input.includes('不可泄漏'));
    r=await a.read(r);assert.equal(r.statements.length,0);assert.equal(r.used,2);
    r=await a.stage(r,'lock');
    const opinion=r.statements.find(s=>s.origin==='model');
    assert.equal(opinion.speaker,f.writer.id);assert.match(opinion.text,/5|五/);
    result.meeting.answer=opinion.text;result.meeting.submitted=r.submitted.length;
    await a.stage(r,'terminate',{text:'结束独立测试'});
    result.stage='ordered-run';
    const b=await a.freeze('b','把 maxAttempts 函数里的 return 1; 改成 return 3;。仅替换这段唯一的原文。');
    const {member,resource:res,model:chosen,checkId,teamRevision}=team;
    const parts={member,resource:res,model:chosen,checkId};
    const preview=await a.call('/execution/preview',{...parts,teamRevision,bindingId:b.bindingId,expectedRevision:b.revision});
    assert.ok(preview.input.includes('maxAttempts')&&preview.plan.write.length===1);
    await a.call('/orders',{...a.s,bindingId:b.bindingId,expectedRevision:b.revision,planRevision:1,teamRevision,
      requestId:randomUUID(),executor:'opencode',mode:'stage',method:'claim',paths:[],confirmation:true,candidates:[{...parts,proof:preview.proof}]});
    await a.pulse();
    const row=await a.get('b');assert.equal(row.state,'claimable');
    const seat=await a.seat(member),claimed=await a.action(row,'claim',{},200,seat);
    const run=await wait(a.call,claimed.runId,undefined,200000);
    assert.equal(run.status,'succeeded',run.reason);assert.equal(run.simulated,false);
    const old=fs.readFileSync(path.join(root,file),'utf8'),after=fs.readFileSync(path.join(base,'runtime',run.local.workspace,file),'utf8');
    assert.equal(after,old.replace('return 1;','return 3;'));assert.match(old,/return 1;/);
    result.queue={order:row.id,member,run:run.id,source:hash(old),after:hash(after),evidence:run.artifact.diff.evidence,
      version:run.version,review:run.decision,predecessors:run.dispatchContext.prerequisites};
    await a.call('/execution/revoke',a.s);
    assert.equal((await a.call('/execution'+a.query)).authorized,false);
    result.verified=true;result.stage='done';
  }finally{
    if(app)await app.stop();clean(base);
    fs.writeFileSync(output,JSON.stringify(result,null,2),{flag:'wx'});
    console.log('isolated discussion, meeting & queue',result.verified,result.stage);
  }
}
if(require.main===module){
  const [flag,exe,model,output,endpoint]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');
  assert.ok(output&&!fs.existsSync(output));
  verify({exe,model,endpoint,output}).catch(e=>{console.error(e.message.slice(0,250),e.stack.split('\n').find(x=>x.includes('live-discussion')));process.exitCode=1;});
}
