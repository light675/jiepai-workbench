'use strict';
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const {stable}=require('../dist/project-access.js');
const {reject,ensure}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {run,scope,scopeOf}=require('./records.cjs');
const {inspect}=require('./workbox.cjs');
const {journal,sub}=require('./journal.cjs');
const {review}=require('./reviews.cjs');
const {verify}=require('./coordinator.cjs');
const D=require('./dependencies.cjs'),H=require('./hosted.cjs'),C=require('./cycle-model.cjs');
function result(req,c,step,item,r,{candidate=false}={}){
  const db=req.store.db;
  const test=(x,pass,actual)=>({id:x.id,kind:x.kind,label:x.label,pass,actual});
  const base={run:r.id,round:step.round,plan:step.plan||'',revision:step.revision,prior:step.previous||null,mode:c.spec.mode,
    simulated:c.spec.simulated,executor:r.executor,author:r.member,version:r.version,artifact:r.artifact_digest,status:r.status,
    proof:r.dispatch_digest,engine:r.change_state||null,model:r.plan?JSON.parse(r.plan).model:null,
    decisions:[],checks:[],score:0,pass:false,...step.inspection?{inspection:step.inspection}:{}};
  if(r.status==='failed'||r.status==='cancelled')return {...base,reason:r.reason||'执行未成功',outcome:r.outcome||r.status};
  if(r.stale_reason||r.retired_at||r.decision==='needs_recheck'||r.snapshot_id!==step.snapshot||
      !r.artifact||hash(r.artifact)!==r.artifact_digest||r.status!=='succeeded'||!r.dispatch_context||hash(r.dispatch_context)!==r.dispatch_digest)
    return {...base,reason:r.stale_reason||'交付过期、任务已变化或缺少证据',hold:true};
  const out=JSON.parse(r.artifact),input=JSON.parse(r.input),context=JSON.parse(r.dispatch_context);
  if(out.snapshot!==step.snapshot||out.revision!==r.revision||r.version!==step.version&&step.version||
    !!r.simulated!==c.spec.simulated||input.acceptance.length!==item.criteria.length||
    !input.acceptance.every((a,i)=>a.id===item.criteria[i].id&&a.check===item.criteria[i].label))
    return {...base,reason:'原始验收依据与交付快照不一致',hold:true};
  if(r.decision==='rejected')return {...base,reason:r.review_reason||'成果已被退回',outcome:'rejected'};
  if(!c.spec.simulated&&context.prerequisites.some(p=>p.source==='simulation'))
    return {...base,reason:'模拟前置不能作为实机证据',hold:true};
  if(candidate)ensure(item.delivery&&r.change_id&&r.decision==='pending'&&item.criteria.every(x=>['equals','sha256'].includes(x.kind)));
  if(r.change_id&&!candidate){
    if(r.change_state!=='merged')return {...base,reason:'等待工程测试、审计、签署和正式合并，不自动改动源工程。',pending:true};
    const change=require('./changesets.cjs').change(db,c.key,r.id);
    const matrix=require('./assurance.cjs').matrix(db,change,r);
    require('./delivery.cjs').validateResult(r,req.store);
    ensure(matrix.approved,'工程尚无独立签署。');
    base.engineering={tests:matrix.tests,audit:matrix.audit,approval:matrix.approval,baseline:change.sealed.digest};
  }
  if(c.spec.executor==='mock'){
    const intended=item.scenarios[Math.min(step.round-1,item.scenarios.length-1)];
    const valid=out.title==='模拟交付 · '+input.context.task.title&&out.checks?.length===item.criteria.length;
    base.checks=item.criteria.map((x,i)=>test(x,valid&&out.checks[i].id===x.id&&!(intended==='incomplete'&&i===item.criteria.length-1),
      {simulated:true,scenario:intended,outcome:out.checks?.[i]?.result||'缺少模拟回执'}));
  }else{
    const plan=JSON.parse(r.plan),names=plan.files.map(x=>x.name);
    const files=inspect(path.join(req.store.folder,'jobs',r.id,'work'),names);
    if(files.digest!==out.diff.digest||stable(files.manifest)!==stable(out.diff.after)||stable(plan.files)!==stable(out.diff.before))
      return {...base,reason:'交付副本或差异清单已发生变化',hold:true};
    const reference=item.candidates.find(x=>x.member===plan.member&&x.resource===plan.resource&&x.model===plan.modelId);
    if(!reference||reference.baseline!==plan.target||reference.installation!==plan.install||
      !out.diff.patches.every(x=>item.write.includes(x.file))||!reference.manifest.every(f=>item.write.includes(f.name)||files.manifest.some(x=>x.name===f.name&&x.sha256===f.sha256)))
      return {...base,reason:'执行身份、基准、写入范围或文件摘要不匹配',hold:true};
    base.diff={digest:files.digest,before:out.diff.before,after:out.diff.after,changed:out.diff.patches.map(x=>[x.file,x.line]),
      citation:{file:out.diff.evidence.name,line:out.diff.evidence.line,digest:hash(out.diff.evidence.quote)}};
    base.checks=item.criteria.map(x=>{
      const file=files.files.find(f=>f.name===x.file);
      const value=file?.text;
      if(x.kind==='engineering')return test(x,!!base.engineering,base.engineering?.approval||'尚未核对工程签署');
      const matches=file&&(x.kind==='sha256'?file.sha256===x.expected:x.kind==='equals'?value===x.expected:
        x.kind==='contains'?value.includes(x.expected):out.diff.evidence.name===x.file&&out.diff.evidence.quote.includes(x.expected)&&
        value.includes(out.diff.evidence.quote)&&out.diff.evidence.line===value.slice(0,value.indexOf(out.diff.evidence.quote)).split('\n').length);
      return test(x,!!matches,{file:x.file,digest:file?.sha256||null,expected:hash(x.expected),line:x.kind==='quote'?out.diff.evidence.line:null});
    });
  }
  const passed=base.checks.filter(x=>x.pass);
  base.score=passed.length;
  const complete=passed.length===item.criteria.length&&passed.length>0;
  const independent=![c.spec.tester,c.spec.lead,c.spec.auditor].includes(r.member);
  base.decisions=[
    {kind:'test',by:'rule:criteria',pass:complete,requirements:base.checks.map(x=>x.id)},
    {kind:'audit',by:'rule:scope',pass:independent,proof:r.artifact_digest,original:r.snapshot_id},
    {kind:'acceptance',by:'rule:all',pass:independent&&complete,plan:step.revision}
  ];
  base.pass=complete&&independent;
  base.reason=base.pass?c.spec.simulated?'模拟证据满足预设演练规则':'原件、调用与预设规则核对通过':
    '未达到预设条件 '+base.checks.filter(x=>!x.pass).map(x=>x.id).join('、');
  return base;
}
function record(req,c,step,item,r,evidence,now){
  const db=req.store.db;
  verify(req.store,c.key,req.leadTicket,req.clock??now);
  const previous=db.prepare('SELECT id FROM cycle_attempts WHERE run_id=?').get(r.id);
  if(previous)reject(409,'ATTEMPT','已存在该运行的轮次结论。');
  if(scope(c.actor,scopeOf(r))!==c.key||r.task_id!==item.id||step.run!==r.id)reject(409,'CYCLE_BINDING','工作与计划不匹配。');
  const id=randomUUID(),first=!step.best;
  const improved=!evidence.hold&&r.status==='succeeded'&&(first||evidence.score>step.best.score);
  const status=evidence.pass?'passed':evidence.hold?'recheck':r.status==='succeeded'?'rejected':r.status;
  const payload=stable({...evidence,improved,source:step.provenance,epoch:step.epoch});
  db.prepare('INSERT INTO cycle_attempts VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,c.id,item.id,r.id,step.round,c.data.phase,step.revision,status,evidence.score,payload,hash(payload),now);
  journal(db,c.key,'cycle.attempt',id,'rule:all',{cycle:c.id,phase:step.phase,round:step.round,status,run:r.id,improved},now);
  if(improved)step.best={id,run:r.id,version:r.version,digest:r.artifact_digest,score:evidence.score,round:step.round};
  step.stalled=improved&&evidence.score>0?0:step.stalled+1;
  step.previous=r.id;step.accounted=id;step.run=null;step.reason=evidence.reason;
  if(evidence.hold){step.hold=true;step.status='recheck';return;}
  const reviewReq={...req,ruleReview:c.id};
  if(!evidence.pass){
    if(r.decision==='pending')review(sub(reviewReq,{version:r.version,decision:'reject',reason:evidence.reason}),r.id);
    step.status='retry';return;
  }
  if(r.decision==='pending')review(sub(reviewReq,{version:r.version,decision:'complete',reason:evidence.reason,
    note:(c.spec.simulated?'规则演练':'预设规则核验')+' · '+item.title+' · '+r.version}),r.id);
  const accepted=run(db,c.actor,r.id);
  if(accepted.decision!=='accepted'||accepted.action!=='complete')reject(409,'USER_REVIEW','人工验收与计划不一致，请先核对。');
  const h=H.current(db,c.key);
  const a=H.apply(sub(req,{}),c.key,{...c.s,hostId:h.id,expectedRevision:h.revision,digest:H.revision(db,h).digest,runId:r.id});
  if(a.run.application.status!=='applied')reject(409,'RECHECK','托管回写条件变化，请重新核对。');
  step.status='passed';step.finished=now;step.verifiedRevision=a.host.revision;
  step.after=C.digest(a.host.project.tasks.find(x=>x.id===item.id));
}

function recheck(db,c){
  const h=H.current(db,c.key);
  if(!h||h.id!==c.h.id||h.status!=='active')reject(409,'HOST_STATE','托管来源已变化。');
  const p=H.revision(db,h).project,g=D.graph(db,c.key),idx=D.index(g.tasks),changed=[];
  const checks=new Map(c.spec.items.map(x=>[x.id,x]));
  for(const step of c.data.steps){
    const t=p.tasks.find(t=>t.id===step.task),spec=checks.get(step.task);
    if(!t||idx.parents.has(step.task)||C.basis(db,c.key,p,t,g)!==spec.basis||
       (step.status==='passed'?(C.digest(t)!==step.after||!D.passed(D.latestRun(db,c.actor,c.s,step.task))):
       !step.run&&C.digest(t)!==spec.original))changed.push(step.task);
  }
  const affected=D.descendants(idx,changed);
  const actual=new Set(c.data.steps.map(x=>x.task));
  const extra=c.spec.mode==='project'&&p.tasks.some(t=>!actual.has(t.id)&&t.status!=='done'&&!idx.parents.has(t.id));
  return {h,p,g,idx,changed,affected,extra};
}
function report(req,c,phase,final=false){
  const db=req.store.db,{h,p,idx,affected,extra}=recheck(db,c);
  const list=c.data.steps.filter(x=>x.phase<=phase);
  const items=[],engineering=[],details=[];
  for(const step of list){
    if(step.status!=='passed'||affected.has(step.task)||!step.accounted)reject(409,'GATE_INCOMPLETE','存在未通过或需要复核的任务。');
    const row=db.prepare('SELECT * FROM cycle_attempts WHERE cycle_id=? AND id=?').get(c.id,step.accounted);
    if(!row||row.status!=='passed'||row.task_id!==step.task||row.phase!==step.phase||row.run_id!==step.previous||row.round!==step.round)
      reject(409,'ATTEMPT','缺少与任务和阶段匹配的达标轮次。');
    const evidence=C.unpack(row.payload,row.digest);
    const latest=run(db,c.actor,row.run_id);
    const required=c.spec.items.find(x=>x.id===step.task)?.criteria;
    const decisions=['test','audit','acceptance'];
    if(!D.passed(latest)||latest.artifact_digest!==evidence.artifact||!latest.artifact||hash(latest.artifact)!==latest.artifact_digest||
      latest.task_id!==step.task||latest.id!==evidence.run||latest.version!==evidence.version||!evidence.pass||
      !required?.length||evidence.checks.length!==required.length||!required.every((x,i)=>{
        const a=evidence.checks[i];return a?.pass===true&&a.id===x.id&&a.kind===x.kind&&a.label===x.label;
      })||!decisions.every(k=>evidence.decisions.filter(x=>x.kind===k).length===1)||
      !evidence.decisions.every(x=>x.pass===true)||evidence.simulated!==c.spec.simulated)
      reject(409,'STALE_EVIDENCE','验收证据已过期。');
    if(latest.plan){
      const plan=JSON.parse(latest.plan),box=path.join(req.store.folder,'jobs',latest.id,'work');
      require('./workbox.cjs').unchanged(box,plan.files.map(f=>f.name),evidence.diff.digest);
    }
    if(latest.change_id||evidence.engineering){
      if(!latest.change_id||!evidence.engineering)reject(409,'STABLE_CHANGED','缺少独立工程验收依据。');
      engineering.push({run:latest,proof:evidence.engineering});
    }
    const audit=evidence.inspection;
    let rule=null;
    if(audit?.approval&&audit.approval===evidence.engineering?.approval&&['approved','recheck'].includes(audit.state)){
      const verdict=db.prepare("SELECT actor,decision FROM assurance WHERE id=? AND change_id=? AND kind='director'").get(audit.approval,latest.id);
      if(verdict?.actor!=='rule:director'||verdict.decision!=='approve'||audit.before!=='fail'||audit.after!=='pass')
        reject(409,'STALE_EVIDENCE','无法确认预授权判定来源，请复核原有测试及签署。');
      rule={id:audit.id,script:audit.script,baseline:audit.before,candidate:audit.after};
      if(audit.state==='recheck')rule.rechecked=true;
    }
    details.push({task:step.task,run:evidence.run,round:evidence.round,executor:evidence.executor,author:evidence.author,
      files:evidence.diff?.changed||[],citation:evidence.diff?.citation||null,test:evidence.engineering?.tests||[],
      audit:evidence.engineering?.audit||null,approval:evidence.engineering?.approval||null,...rule?{rule}:{}});
    const dependencies=[...idx.needs.get(step.task)];
    for(const id of dependencies){
      const pred=D.latestRun(db,c.actor,c.s,id);
      if(idx.by.get(id)?.status!=='done'||pred&&(!D.passed(pred)||pred.simulated&&!c.spec.simulated))
        reject(409,'PREREQUISITE','前置待核对。');
    }
    items.push({task:step.task,phase:step.phase,run:row.run_id,version:latest.version,artifact:evidence.artifact,
      tests:evidence.checks,decisions:evidence.decisions,business:latest.apply_id,attempt:row.id,report:row.digest,
      best:step.best,dependencies,revision:step.verifiedRevision,engine:latest.change_state||null});
  }
  if(final&&(extra||list.length!==c.data.steps.length))reject(409,'NOT_FINAL','项目仍有未核对的任务或计划发生变化。');
  if(final&&c.spec.mode==='project'&&p.tasks.some(t=>idx.parents.has(t.id)&&t.status!=='done'))
    reject(409,'PARENT','母任务需要在项目中单独确认。');
  const criteria=c.spec.acceptance;
  const sources=require('./delivery-proof.cjs').confirm(req.store,c.key,engineering);
  const business=Object.fromEntries(['tasks','requirements','defects'].map(k=>[k,{
    total:p[k].length,done:p[k].filter(x=>x.status==='done').length,
    remaining:p[k].filter(x=>x.status!=='done').map(x=>({id:x.id,number:x.number,task:x.task||null}))
  }]));
  return {scope:final?'final':'phase',mode:c.spec.mode,simulated:c.spec.simulated,phase,revision:c.revision,
    goal:c.spec.goal,criteria,limits:c.spec.limits,host:h.id,hostRevision:h.revision,projectDigest:H.revision(db,h).digest,
    changes:c.spec.changes,items,details,sources,business,verified:items.length>0,source:'预设规则与原始证据。业务签收由用户单独登记。'};
}
module.exports={result,record,recheck,report};
