'use strict';
const {randomUUID}=require('node:crypto');
const {stable}=require('../dist/project-access.js');
const {hash}=require('./database.cjs'),{run}=require('./records.cjs');
const {sub,journal}=require('./journal.cjs');
const A=require('./assurance.cjs'),B=require('./bounded-delivery.cjs'),{check}=B;
const C=require('./cycle-model.cjs'),E=require('./cycle-evidence.cjs'),P=require('./cycle-scheduler.cjs');
const changes=require('./changesets.cjs'),D=require('./delivery.cjs'),L=require('./coordinator.cjs');
const seal=x=>hash(stable(x));
const reader=(db,id)=>db.prepare('SELECT id FROM external_reviews WHERE change_id=? AND state<>?').get(id,'preview');
const wait=(step,reason)=>Object.assign(step,{status:'acceptance',reason});
const log=(db,c,step,name,data)=>journal(db,c.key,'cycle.inspection.'+name,c.id,'rule:delivery',
  {run:step.run,task:step.task,revision:step.revision,round:step.round,...data});
const hashList=rows=>rows.map(x=>({file:x.name,sha256:x.sha256}));
const tick=store=>store.testClock??Date.now();
function active(req,c,step,item,r,now){
  const {store,leadTicket}=req,{db}=store;
  L.verify(store,c.key,leadTicket,now);
  check(P.allowed(db,c)&&c.data.status==='running'&&step.epoch===leadTicket.epoch&&!step.hold&&step.phase===c.data.phase);
  check(step.run===r.id&&r.task_id===item.id&&r.change_id===r.id&&r.change_source===item.delivery.source&&
    r.decision==='pending'&&r.plan&&r.outcome==='OK'&&!r.simulated&&!r.fixture&&!c.spec.simulated&&r.exit_code===0);
  const plan=JSON.parse(r.plan),context=JSON.parse(r.dispatch_context);
  check(plan.member===r.member&&plan.terms==='local'&&plan.engineering?.source===item.delivery.source&&
    context.iteration?.cycle===c.id&&context.iteration.revision===step.revision&&context.iteration.round===step.round);
  const campaign=E.recheck(db,c);
  check(!campaign.extra&&!campaign.affected.has(step.task)&&
    C.digest(campaign.p.tasks.find(t=>t.id===item.id))===item.original,'任务、上游或指令已改变，不再自动合并。');
  B.roles(db,c.key,c.spec,r.member);
  return B.current(req,c,item,step,now);
}
function reload(req,id,key,runId,nonce){
  const {store}=req,c=C.load(store,key,id),step=c.data.steps.find(x=>x.run===runId);
  check(step&&step.inspection?.id===nonce,'当前核验已取消或移交。');
  const item=c.spec.items.find(x=>x.id===step.task);
  const r=run(store.db,c.actor,runId),{script}=active(req,c,step,item,r,tick(store));
  return {c,step,item,r,script};
}
function material(req,c,step,item,r,approval=false){
  const {store}=req,{db}=store,d=item.delivery;
  const row=changes.change(db,c.key,r.id);
  const plan=JSON.parse(r.plan);
  check(row.state===(approval?'approved':'submitted')&&row.origin==='cli'&&row.member===r.member&&row.branch&&
    row.source_id===d.source&&row.base.digest===plan.engineering.baseline&&row.sealed?.git?.revision&&
    row.sealed.sensitive.length===0&&stable(row.paths)===stable(item.write),
    '工程状态、写入范围或交付方式已改变，须人工复核。');
  check(!reader(db,r.id)&&!db.prepare("SELECT 1 FROM delivery_intents WHERE source_id=? AND status IN ('pending','uncertain')").get(d.source),
    '已有独立复核或未决交付，自动流程已让出。');
  if(!approval)check(!db.prepare('SELECT 1 FROM assurance WHERE change_id=?').get(r.id),'已登记其他验收意见，保留当前证据并移交用户。');
  else check(A.matrix(db,row,r).approval===step.inspection.approval);
  changes.activeRow(store,c.key,c.actor,row);A.gate(store,row,r);
  const {v}=changes.verify(store,c.key,row,{target:true});
  B.chain(store,c,item,row.base);
  const proof=E.result(req,c,step,item,r,{candidate:true});
  check(!proof.hold&&proof.diff&&proof.checks.length===item.criteria.length,'交付副本、验收依据或读取范围变化。');
  const selected=hashList(row.sealed.manifest.items.filter(x=>item.write.includes(x.name)));
  check(row.sealed.changed.every(x=>x.before&&x.before.mode===x.after.mode&&item.write.includes(x.name)&&!x.after.missing)&&
    selected.length===item.write.length&&selected.every(x=>proof.diff.after.find(y=>y.name===x.file)?.sha256===x.sha256),
    '模型副本与封存候选的文件或权限不一致。');
  if(step.inspection)check(step.inspection.candidate===row.sealed.digest&&step.inspection.artifact===r.artifact_digest);
  return {row,v,proof,selected};
}
function vote(req,c,step,item,r,result){
  const db=req.store.db,d=item.delivery,state=step.inspection;
  const {row,proof,selected}=material(req,c,step,item,r);
  const {before,after}=result;
  check(before.programDigest===d.script&&(!after||after.programDigest===d.script));
  const verified=before.stage==='fail'&&['fail','pass'].includes(after?.stage);
  const common={method:'fixed-script',mode:'rule',cycle:c.id,revision:step.revision,inspection:state.id,
    before,after,expected:d.expected,source:d.source,baseline:row.base.digest,candidate:row.sealed.digest};
  const actor=kind=>({...c.actor,member:'rule:'+kind});
  for(const x of proof.checks){
    const decision=!verified?'unverified':after.stage==='pass'&&x.pass?'pass':'fail';
    A.add(db,row,actor('test'),'test',decision,{...common,check:x,responsible:c.spec.tester},x.id);
  }
  const matrix=A.matrix(db,row,r);
  const matches=d.targets.every(x=>selected.some(y=>y.file===x.file&&y.sha256===x.sha256));
  const pass=verified&&matches&&matrix.pass&&proof.pass;
  check(matches===proof.pass,'正文与摘要交叉核对结果不一致。');
  const reason=pass?'独立脚本能识别基线缺陷，候选通过，所有目标摘要和改动范围一致。':
    !verified?'无法证明测试能识别旧版问题或候选的测试结果不完整，交由人工核对。':
    (!matches?'交付文件未达到批准的完整内容。':'候选未通过固定测试。')+d.repair;
  const audit=A.add(db,row,actor('audit'),'audit',pass?'clear':verified?'object':'unverified',
    {mode:'rule',responsible:c.spec.auditor,reason,tests:matrix.tests,targets:d.targets,selected,range:row.paths,
      snapshot:r.snapshot_id,dispatch:r.dispatch_digest,external:null,script:d.script,manifest:row.sealed.manifest.digest});
  Object.assign(state,{audit:audit.id,summary:reason,before:before.stage,after:after?.stage||'unverified',tests:matrix.tests});
  if(!verified){
    state.state='unverified';step.manualReview=true;
    changes.log(db,row.id,'submitted',reason);log(db,c,step,'unverified',{audit:audit.id});
    P.held(step,reason);return;
  }
  const sign=A.add(db,row,actor('director'),'director',pass?'approve':'reject',
    {mode:'rule',responsible:c.spec.lead,reason,audit:audit.id,tests:matrix.tests,targets:d.targets,
      plan:step.revision,policy:seal(d),cycle:c.id,publicChange:false});
  state.approval=sign.id;
  if(!pass){
    state.state='rejected';
    const review=sub({...req,ruleReview:c.id,actor:actor('director')},{version:r.version,decision:'reject',reason});
    require('./reviews.cjs').review(review,row.id);
    log(db,c,step,'rejected',{audit:audit.id,approval:sign.id});wait(step,'检查未通过，保留原结果并登记修复单。');
    return;
  }
  check(A.matrix(db,row,r).approved);
  changes.log(db,row.id,'approved','已通过预授权测试和范围审计，待核对工程基线。');
  state.state='approved';state.request=randomUUID();
  wait(step,'收到预授权检查记录，正在复验工程与分支。');
  log(db,c,step,'approved',{approval:sign.id,request:state.request});
}
function integrate(req,c,step,item,r){
  const {store}=req,d=item.delivery;
  const {row}=material(req,c,step,item,r,true);
  const f={...c.s,id:row.id,version:row.version,action:'merge'};
  const view=D.freezePlan(req,c.key,f);
  const guardDelivery=plan=>{
    const live=reload(req,c.id,c.key,r.id,step.inspection.id);
    check(live.step.inspection.state==='approved'&&live.step.inspection.request===step.inspection.request&&
      plan.criteria.approval===step.inspection.approval&&plan.criteria.approved&&plan.source===d.source&&
      plan.base.digest===row.base.digest&&plan.candidate===step.inspection.candidate&&plan.changes.length===d.targets.length&&
      plan.changes.every(x=>d.targets.some(t=>t.file===x.name&&t.sha256===x.after.sha256)));
    check(!reader(store.db,row.id)&&A.matrix(store.db,row,r).approval===plan.criteria.approval);
    L.verify(store,c.key,req.leadTicket,tick(store));
  };
  const body={...f,reason:'用户按完整文件摘要和固定测试预先核准。规则单号 '+step.inspection.id,
    requestId:step.inspection.request,confirmed:true,proof:view.proof};
  return D.route({...req,body,guardDelivery},c.key,'/delivery',body);
}
function integrateOnce(req,c,step,r){
  try{
    const live=reload(req,c.id,c.key,r.id,step.inspection.id);
    integrate(req,live.c,live.step,live.item,live.r);
  }catch(e){
    // The approved state is durable. Never replay a write when its receipt is missing.
    try{
      req.store.write(()=>{
        const live=C.load(req.store,c.key,c.id),s=live.data.steps.find(x=>x.run===r.id);
        if(!s||s.inspection?.id!==step.inspection.id)return;
        s.inspection.state='recheck';s.manualReview=true;
        P.held(s,e.expose?e.message:'工程交付未能确认，请核对实际文件、分支和版本记录。');
        C.save(req.store,live,'delivery-held','rule:delivery',tick(req.store),{run:r.id});
      });
    }catch{/* Retain the committed intention, even if the coordinator has changed. */}
  }
}
function inspect(req,c,step,item,r,now){
  const {store}=req,tests=store.candidateTests,d=item.delivery;
  check(tests&&!step.manualReview);
  if(!step.inspection){
    active(req,c,step,item,r,now);
    const {row}=material(req,c,step,item,r);
    const id=randomUUID();
    step.inspection={id,state:'testing',candidate:row.sealed.digest,artifact:r.artifact_digest,script:d.script,at:now};
    wait(step,'正在独立测试原版和封存候选，核对目标摘要。');
    log(store.db,c,step,'started',{id,candidate:row.sealed.digest,script:d.script});
    req.onCommit(()=>tests.launch(id,()=>{
      const live=reload(req,c.id,c.key,r.id,id);
      check(live.step.inspection.state==='testing');
      const row=changes.change(store.db,c.key,r.id);
      check(row.state==='submitted'&&row.sealed.digest===live.step.inspection.candidate);
      const v=require('./engineering-files.cjs').paths(store,r.id);
      return {v,script:live.script,expected:d.expected};
    }));
    return;
  }
  const cur=step.inspection,job=tests.track(cur.id);
  check(cur.state==='testing'&&job&&job.state!=='unconfirmed','上次核验或合并没有完整回执，禁止重放。请人工复核。');
  if(job.state==='running')return;
  active(req,c,step,item,r,now);
  vote(req,c,step,item,r,job.result);
  if(cur.state==='approved')req.onCommit(()=>integrateOnce(req,c,step,r));
}
module.exports={inspect};
