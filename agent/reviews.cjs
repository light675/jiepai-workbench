'use strict';
const {randomUUID}=require('node:crypto');
const {reject,object,choice,string,uuid,noCredentials}=require('./contracts.cts');
const {run,record,event}=require('./records.cjs');
const {compare,binding}=require('./bindings.cjs');
const {hash}=require('./database.cjs');
const path=require('node:path');
const {unchanged}=require('./workbox.cjs');
function valid(row,db,actor,store){
  if(row.stale_reason)reject(409,'RECHECK_REQUIRED',row.stale_reason);
  if(row.change_id)require('./delivery.cjs').validateResult(row,store);
  binding(db,actor,row.binding_id);
  compare(db,row.binding_id,row.revision);
  if(row.status!=='succeeded'||!row.artifact||hash(row.artifact)!==row.artifact_digest)
    reject(409,'BAD_ARTIFACT','缺少可核对的原始产物。');
  const result=JSON.parse(row.artifact);
  if(row.executor==='node'){
    const job=db.prepare('SELECT * FROM node_jobs WHERE id=?').get(row.id);
    require('./node-proof.cjs').proof(store,job);
    if(job.receipt!==result.receipt)reject(409,'BAD_RECEIPT','执行端交付与验收版本不匹配。');
  }
  if(result.snapshot!==row.snapshot_id || result.revision!==row.revision)
    reject(409,'EXPIRED','结果与任务修订不匹配，必须重新委派。');
  if(row.plan){
    try{
      const box=path.join(store.folder,'jobs',uuid(row.id),'work');
      unchanged(box,result.files.map(f=>f.name),result.diff.digest);
    }catch{reject(409,'COPY_CHANGED','运行副本缺失或内容已变更。原记录保留，请核对后重新委派。');}
  }
}
function review(req,id) {
  const {actor,store,body}=req,db=store.db;
  object(body,['version','decision','reason','note']);
  const action=choice(body.decision,['reject','progress','complete']);
  const reason=string(body.reason??'',2000,action!=='reject').trim();
  const note=string(body.note??'',2000,true).trim();
  noCredentials([note,reason]);
  return store.write(()=>{
    const row=run(db,actor,id);
    if (!row.review_id || row.version!==string(body.version))reject(409,'VERSION','没有匹配的待验收产物。');
    if(row.decision==='needs_recheck')reject(409,'EXPIRED','产物已过期，请核对后重试。');
    if(row.decision!=='pending'){
      if ((row.decision==='rejected' && action==='reject' && row.review_reason===reason) ||
          (row.decision==='accepted' && row.action===action && row.review_reason===reason && JSON.parse(row.result).userNote===note))return record(row);
      reject(409,'REVIEWED','此产物已完成审核，不重复处理。');
    }
    if(action!=='reject')valid(row,db,actor,store);
    if(action==='reject'&&row.change_id)require('./assurance.cjs').rejectChange(req,row,reason);
    const now=Date.now(),decision=action==='reject'?'rejected':'accepted';
    const reviewer=req.ruleReview?'rule:'+req.ruleReview:actor.owner;
    db.prepare('UPDATE reviews SET decision=?,reviewer=?,reason=?,at=? WHERE id=?').run(decision,reviewer,reason,now,row.review_id);
    if(action!=='reject'){
      const applyId=randomUUID(),result=JSON.parse(row.artifact);
      const payload={userNote:note,applyId,recordedAt:new Date(now).toISOString(),
        note:(row.simulated?'【模拟】':'')+(note||result.summary),version:row.version,digest:row.artifact_digest};
      db.prepare("INSERT INTO applications(id,review_id,action,status,payload,created_at) VALUES(?,?,?,'pending',?,?)")
        .run(applyId,row.review_id,action,JSON.stringify(payload),now);
    }
    event(db,id,'review',{decision,action,version:row.version,reason,simulated:!!row.simulated},now);
    return record(run(db,actor,id));
  });
}
function application(req,applyId,op) {
  const {actor,store,body}=req,db=store.db;
  return store.write(()=>{
    const info=db.prepare('SELECT v.run_id FROM applications a JOIN reviews v ON v.id=a.review_id WHERE a.id=?').get(uuid(applyId));
    if(!info)reject(404,'NO_APPLICATION','找不到待写入结果。');
    const row=run(db,actor,info.run_id);
    if(!req.hostCommit&&require('./hosted.cjs').current(db,require('./records.cjs').scope(actor,require('./records.cjs').scopeOf(row))))
      reject(409,'HOSTED','该项目已托管，须由服务端主本完成写入。');
    if(row.decision!=='accepted' || row.apply_id!==applyId)reject(409,'NOT_ACCEPTED','该版本尚未通过验收。');
    if(row.applied==='applied' || row.applied==='conflict')return record(row);
    const now=Date.now();
    if(op==='prepare'){
      object(body,['version','generation','digest']);
      valid(row,db,actor,store);
      if(body.generation!==row.generation || body.version!==row.version || body.digest!==row.digest)
        reject(409,'STALE','绑定、快照或产物版本已变化。');
      if(row.attempted_at!==null)reject(409,'RECHECK','上次写入尚未回执，请先核对原任务。');
      db.prepare("UPDATE applications SET status='pending',attempted_at=?,reason='' WHERE id=?").run(now,applyId);
      event(db,row.id,'applying',{applyId},now);
    } else {
      object(body,['status','reason','version','marker','undone']);
      const status=choice(body.status,['applied','conflict','failed']);
      if(row.version!==body.version)reject(409,'VERSION','回执与验收版本不一致。');
      if(status!=='conflict' && row.attempted_at===null)reject(409,'NO_INTENT','没有对应的写入意向。');
      if(status==='applied' && body.marker!==applyId)reject(409,'MARKER','未核对到进度记录。');
      const reason=string(body.reason??'',2000,status==='applied').trim();
      noCredentials(reason);
      const note=status==='applied' && body.undone===true?'已登记进度，完成状态已被用户撤销':'';
      db.prepare("UPDATE applications SET status=?,reason=?,settled_note=?,ack_at=?,attempted_at=CASE WHEN ?='failed' THEN NULL ELSE attempted_at END WHERE id=?")
        .run(status,reason,note,now,status,applyId);
      if(status==='applied')require('./dependencies.cjs').applied(db,row,body.undone);
      event(db,row.id,'application',{applyId,status,reason,note},now);
    }
    return record(run(db,actor,row.id));
  });
}
module.exports={review,application};
