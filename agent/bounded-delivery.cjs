'use strict';
// Exact, opt-in integration for routine local Git edits. No general shell commands or actor credentials.
const {hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const {object,ensure,reject,string}=require('./contracts.cts');
const {owner}=require('./actors.cjs');
const {safeText}=require('./workbox.cjs');
const {baseline}=require('./engineering.cjs');
const {required}=require('./engineering-permit.cjs');
const changes=require('./changesets.cjs'),D=require('./delivery.cjs');
const {independent}=require('./assurance.cjs');
const seal=x=>hash(stable(x));
function check(ok,why){
  if(!ok)reject(409,'DELIVERY_POLICY',why||'授权、目标或工程版本发生变化。保留候选，请在工程交付中核对。');
}
function roles(db,key,spec,member){
  const {tester,auditor,lead}=spec;
  check(tester&&auditor&&lead&&new Set([member,tester,auditor,lead]).size===4,'需要与作者分离的测试、审计和总设计师职责。');
  for(const [id,kind] of [[tester,'tester'],[auditor,'auditor'],[lead,'director']]){
    check(independent(db,key,{member},{member:id},kind)===spec.teamRevision);
  }
}
function program(store,key,source,test){
  const {cfg,s}=store.engine.authorized(key,source,'merge');
  for(const right of ['propose','test','review'])required(s,right);
  const script=cfg.tests.find(x=>x.key===test);
  check(s.kind==='git'&&script,'只支持已绑定的 Git 工程和节点固定测试。');
  return {s,cfg,script};
}
function clean(base,names){
  check(base.git?.commit&&base.git.branch&&base.git.dirtyCount===0&&names.every(name=>
    base.git.tracked.some(r=>r.name===name&&r.mode==='100644')),
    '需要干净 Git 工作区，自动合并只允许已跟踪的普通非可执行文件。');
}
function preview(req,key,item,raw){
  const {store,actor,local}=req;
  owner(actor);object(raw,['test','expected','repair']);
  ensure(item.write?.length&&item.candidates?.length&&item.candidates.every(v=>!v.fixture&&v.terms==='local')&&!item.critical&&
    ['B','C'].includes(item.difficulty),'仅为普通 B 或 C 级的本机真实模型修改提供预授权。');
  ensure(item.write.every(n=>!changes.requiresReview(n)),'接口、规范、依赖或数据库变化需要人工复核。');
  ensure(item.criteria.length===item.write.length&&item.write.every(n=>
    item.criteria.some(x=>x.file===n&&['equals','sha256'].includes(x.kind))),
    '请为每个写入文件分别核准唯一一份完整的目标正文或 SHA-256 摘要。');
  const input=local.policy.policy(key),ref=store.engine?.selectLocal(key,input.root,item.files,item.write);
  check(ref,'请先关联执行目录与工程来源。');
  const test=string(raw.test,48),expected=safeText(string(raw.expected,300).trim());
  const repair=safeText(string(raw.repair,560).trim());
  ensure(!/[\r\n\x00-\x1f]/.test(expected)&&expected.length>=4,'需要独立测试成功时最后一行的完整内容。');
  const {cfg,s,script}=program(store,key,ref.source,test);
  const base=baseline(cfg,s);
  clean(base,item.write);
  check(ref.baseline===base.digest);
  const targets=item.criteria.map(x=>({file:x.file,sha256:x.kind==='equals'?hash(safeText(x.expected)):x.expected}));
  check(targets.every(x=>base.manifest.items.some(t=>t.name===x.file&&!t.missing&&x.sha256!==t.sha256)),
    '目标与现状相同或文件缺失，不能预授权合并。');
  const tip=D.latest(store.db,key,ref.source);
  const pending=store.db.prepare("SELECT 1 FROM delivery_intents WHERE source_id=? AND status IN ('pending','uncertain')").get(ref.source);
  check(!pending,'工程存在待核对交付，不能批准新写入。');
  return {source:ref.source,label:s.label,grant:cfg.digest,expires:Math.min(cfg.expiresAt,input.expiresAt),
    initial:base.digest,manifest:base.manifest.digest,commit:base.git.commit,branch:base.git.branch,
    tip:tip?.id||null,seq:tip?.seq||0,test,script:script.digest,testLabel:script.label,expected,repair,targets};
}
function confirm(req,key,spec,proof){
  const selected=spec.items.filter(x=>x.delivery);
  if(!selected.length)return;
  owner(req.actor);
  ensure(spec.executor==='cli'&&!spec.simulated&&!spec.network,'预授权写入仅限不联网的真实本机计划。');
  ensure(spec.items.every(x=>!x.write?.length||x.delivery),'单次预授权计划不得混入需要人工合并的写入任务。');
  const writing=new Set();
  for(const item of selected){
    const d=item.delivery;
    for(const candidate of item.candidates)roles(req.store.db,key,spec,candidate.member);
    ensure((item.deadline||spec.deadline)<=d.expires,'任务截止时间不能超过本机执行及工程授权期限。');
    for(const name of item.write){
      const id=d.source+'/'+name.toLowerCase();
      check(!writing.has(id),'两个自动合并任务不能修改同一个文件。');
      writing.add(id);
    }
    check(!spec.items.some(t=>t!==item&&t.files?.some(n=>item.write.includes(n))),
      '计划中其他任务会读取改动后的内容，需拆开核对基线。');
  }
  return seal(['git-merge-v1',key,proof,selected.map(t=>t.delivery)]);
}
// A later task can start on top of earlier committed steps in the same plan, never on unrelated changes.
function chain(store,c,item,base){
  const {db}=store,d=item.delivery;
  const records=db.prepare('SELECT id FROM stable_versions WHERE scope=? AND source_id=? AND seq>? ORDER BY seq').all(c.key,d.source,d.seq);
  let tip=d.tip,commit=d.commit,manifest=d.manifest;
  const accepted=c.data.steps.filter(x=>x.status==='passed'&&x.integration?.source===d.source);
  check(records.length===accepted.length,'工程稳定版数量与本轮已通过的合并不一致。');
  if(!records.length)check(base.digest===d.initial,'原始工程基线已改变，请重新预览。');
  for(const record of records){
    const v=D.version(db,c.key,record.id);
    const step=accepted.find(x=>x.integration.id===record.id&&x.previous===v.change_id);
    check(step&&v.operation==='merge'&&v.parent===tip&&step.integration.digest===v.digest&&v.evidence.branch===d.branch);
    const prior=changes.change(db,c.key,v.change_id);
    check(prior.state==='merged'&&prior.base.git.commit===commit&&prior.base.manifest.digest===manifest&&
      prior.sealed.manifest.digest===v.manifest.digest&&prior.sealed.git.revision===v.revision);
    tip=v.id;commit=v.revision;manifest=v.manifest.digest;
  }
  clean(base,item.write);
  check(base.git.branch===d.branch&&base.git.commit===commit&&base.manifest.digest===manifest);
}
function current(req,c,item,step,now){
  const {store,local}=req,d=item.delivery;
  const at=Math.max(now,Date.now());
  check(!step.manualReview&&at<Math.min(c.spec.deadline,item.deadline||Infinity,d.expires),
    '授权到期或用户已修改任务，请接管后重新核对。');
  const config=local.policy.policy(c.key),grant=local.policy.grant(c.key,config);
  check(!local.driver.fixture&&item.candidates.every(v=>v.policy===config.policyHash&&v.grant===grant.id&&!v.fixture&&v.terms==='local'));
  const result=program(store,c.key,d.source,d.test);
  check(result.cfg.digest===d.grant&&result.script.digest===d.script);
  return result;
}
function before(req,c,item,step,now){
  const {cfg,s}=current(req,c,item,step,now);
  if(c.data.steps.some(x=>x!==step&&x.run&&c.spec.items.some(t=>t.id===x.task&&t.delivery?.source===item.delivery.source)))
    reject(409,'SERIAL','上一个自动合并任务正在核对同一 Git 分支。');
  const base=baseline(cfg,s);
  chain(req.store,c,item,base);
  return base.digest;
}
// A progress-only change to a task that has never run may be re-approved by the owner.
// Never silently carry the old authorization across a recheck, a change in requirements, or an interrupted attempt.
function renewal(req,c,step,item,impact,task){
  if(!item?.delivery||step.manualReview||step.run||step.round||step.previous||step.inspection||!step.hold||
    task.status!=='todo'||item.basis!==impact.basis||item.original===impact.content)return;
  owner(req.actor);
  try{
    const base=before(req,c,item,step,Date.now());
    for(const v of item.candidates)roles(req.store.db,c.key,c.spec,v.member);
    const d=item.delivery;
    const proof=seal([c.key,c.id,c.version,c.revision,item.id,impact.content,d,base]);
    const currentTip=D.latest(req.store.db,c.key,d.source);
    return {proof,label:d.label,branch:d.branch,commit:currentTip&&currentTip.seq>d.seq?currentTip.revision:d.commit,test:d.testLabel,script:d.script,
      targets:d.targets,expected:d.expected,expires:Math.min(item.deadline||Infinity,d.expires,c.spec.deadline)};
  }catch(e){if(!e.expose)throw e;}
}
module.exports={preview,confirm,check,roles,chain,current,before,renewal};
