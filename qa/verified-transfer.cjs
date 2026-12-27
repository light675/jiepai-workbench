'use strict';
// Additional full-chain acceptance. The test observer never calls role, review, or merge APIs.
const assert=require('node:assert/strict');
const {hash}=require('../agent/database.cjs');
const {exercise}=require('../docs/ZTransfer/断线测试.cjs');
function plan(p){
  for(const t of p.tasks.filter(x=>x.write.length)){
    const srv=t.taskId==='srv',test=srv?'server':'client';
    const original=t.criteria[0].label;
    t.delivery={test,expected:'ZTransfer '+test+' verified',repair:srv?'保留已确认的上传编号与分片。':
      '回执丢失后重发了第 1 号分片。改为先查询服务端再补缺，使用 query-remote。'};
    const text=srv?'receiptMode=durable\n':'resumeMode=query-remote\n';
    t.criteria=[{kind:srv?'sha256':'equals',label:original,file:t.write[0],expected:srv?hash(text):text}];
  }
  return p;
}
async function audit(a,c,result){
  const steps=c.steps.filter(x=>x.integration);
  assert.equal(steps.length,2);
  const versions=(await a.get('/versions')).items;
  assert.equal(versions.length,2);
  for(const attempt of [...c.attempts].reverse().filter(x=>['srv','b'].includes(x.task_id))){
    const row=await a.get('/changes',{id:attempt.run_id});
    const ledger=[...row.ledger].reverse(),bad=attempt.status==='rejected',role=attempt.task_id==='srv'?'server':'client';
    assert.ok(!row.simulated&&row.origin==='cli');
    const [test,audit,director]=ledger;
    assert.deepEqual(ledger.slice(0,3).map(x=>x.actor),['rule:test','rule:audit','rule:director']);
    assert.deepEqual(ledger.slice(0,3).map(x=>x.decision),bad?['fail','object','reject']:['pass','clear','approve']);
    assert.equal(new Set([row.member,...ledger.slice(0,3).map(x=>x.payload.responsible)]).size,4);
    assert.equal(test.payload.before.exit,1);
    assert.equal(test.payload.after.exit,bad?1:0);
    assert.equal(test.payload.before.programDigest,test.payload.after.programDigest);
    assert.equal(director.payload.audit,audit.id);
    assert.equal(audit.payload.tests[0].evidence,test.id);
    assert.equal(attempt.evidence.inspection.approval,director.id);
    const tcp=await exercise(row.workspace,role,'tcp');
    assert.equal(tcp.pass,!bad);assert.equal(tcp.cuts,1);
    const entry={id:row.id,role,round:attempt.round,branch:row.branch,origin:row.origin,parent:row.parent,digest:row.proposal.digest,
      diff:row.proposal.patch,baseline:row.base.git.commit,test:test.payload.after,baselineTest:test.payload.before,tcp,ledger:row.ledger};
    if(bad){
      assert.equal(row.state,'rejected');assert.equal(role,'client');assert.ok(!result.rejected);
      assert.deepEqual(tcp.sent,[0,1,1,2]);assert.equal(tcp.duplicates,1);
      assert.ok(row.repair.successor);result.rejected=row.id;
    }else{
      assert.equal(row.state,'merged');
      const stable=versions.find(x=>x.changeId===row.id);
      assert.ok(stable?.id&&stable.revision===row.proposal.git.revision);
      entry.stable={id:stable.id,revision:stable.revision};
      assert.ok(steps.some(x=>x.previous===row.id&&x.integration.id===stable.id));
      if(role==='client'){
        assert.equal(row.parent,result.rejected);assert.equal((await a.get('/changes',{id:row.parent})).repair.successor,row.id);
        assert.deepEqual(tcp.sent,[0,1,2]);assert.equal(tcp.duplicates,0);
      }else assert.deepEqual(tcp.visible,[0,1]);
    }
    result.reviews.push(entry);
  }
}
module.exports={plan,audit};
