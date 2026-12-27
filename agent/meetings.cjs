'use strict';
const {randomUUID}=require('node:crypto');
const {object,string,uuid,ensure,choice,integer,reject,noCredentials}=require('./contracts.cts');
const {names}=require('./records.cjs');
const {requireLead,owner,canLead}=require('./actors.cjs');
const {roster}=require('./teams.cjs');
const {addDirective,graph}=require('./dependencies.cjs');
const {stable}=require('../dist/project-access.js');
const {safeText}=require('./workbox.cjs');
const {push}=require('./stream.cjs');
const endings=['approved','terminated','declined'];
function find(db,key,id){
  const row=db.prepare('SELECT * FROM conferences WHERE id=? AND scope=?').get(uuid(id),key);
  if(!row)reject(404,'NO_MEETING','未找到对应会议。');
  return row;
}
function view(db,r,actor){
  const members=JSON.parse(r.members);
  if(actor.member&&!members.includes(actor.member)&&!canLead(db,r.scope,actor))
    reject(403,'NO_SEAT','未获这场会议的旁听权。');
  const statements=db.prepare('SELECT id,turn,speaker,kind,text,cost,origin,at FROM statements WHERE meeting_id=? ORDER BY rowid').all(r.id);
  const submitted=statements.filter(x=>x.kind==='opinion'&&x.turn===1).map(x=>x.speaker);
  const content=statements.filter(x=>r.locked_at||x.kind!=='opinion'||actor.member===x.speaker);
  return {id:r.id,topic:r.topic,taskId:r.task_id,members,chair:r.chair,secretary:r.secretary,turn:r.turn,rounds:r.rounds,
    budget:r.budget,used:r.used,remaining:r.budget-r.used,state:r.state,submitted,statements:content,
    summary:r.summary?JSON.parse(r.summary):null,decision:r.decision,by:r.created_by,closedBy:r.closed_by,
    at:r.at,updatedAt:r.updated_at,version:r.version,lockedAt:r.locked_at,teamRevision:r.team_revision,draftId:r.draft_id};
}
function offer(req,key){
  const {store,actor,body}=req,{db}=store;
  object(body,[...names,'topic','members','chair','secretary','rounds','budget','taskId','propose']);
  const id=randomUUID(),topic=safeText(string(body.topic,1000).trim()),{members}=body;
  const {team,ids}=roster(db,key);
  ensure(Array.isArray(members)&&members.length>=2&&members.length<=40&&new Set(members).size===members.length&&
    members.every(m=>ids.includes(m)),'请至少选择两位不同的有效成员。');
  const chair=choice(body.chair,members),secretary=choice(body.secretary,members);
  ensure(chair!==secretary,'主持人与记录人需分开。');
  const rounds=integer(body.rounds,1,20),budget=integer(body.budget,1,500),now=Date.now();
  const task=string(body.taskId,240,true);
  if(task)ensure(graph(db,key).tasks.some(t=>t.id===task),'请先同步关联任务。');
  const status=canLead(db,key,actor)&&body.propose!==true?'independent':'proposed';
  const basis=db.prepare('SELECT coalesce(max(revision),0) rev FROM task_directives WHERE scope=? AND task_id=?').get(key,task).rev;
  return store.write(()=>{
    db.prepare(`INSERT INTO conferences(id,scope,topic,chair,secretary,members,rounds,budget,turn,state,task_id,created_by,
      at,updated_at,version,team_revision,basis) VALUES(?,?,?,?,?,?,?,?,1,?,?,?,?,?,1,?,?)`)
      .run(id,key,topic,chair,secretary,stable(members),rounds,budget,status,task,actor.member||'user',now,now,team.revision,basis);
    push(db,key,'meeting',id,{status,by:actor.member||'user'});return view(db,find(db,key,id),actor);
  });
}
function check(db,r){
  if(endings.includes(r.state))reject(409,'CLOSED','会议已结束。');
  if(roster(db,r.scope).team.revision!==r.team_revision)reject(409,'TEAM_CHANGED','团队组成已变化，请结束本次会议后按新名单召集。');
}
function step(db,r,patch,by){
  const fields=['state','turn','used','summary','locked_at','decision','closed_by','draft_id'];
  const keys=Object.keys(patch).filter(k=>fields.includes(k));
  const result=db.prepare('UPDATE conferences SET '+(keys.length?keys.map(k=>k+'=?').join(',')+',':'')+
    'version=version+1,updated_at=? WHERE id=? AND version=?').run(...keys.map(k=>patch[k]),Date.now(),r.id,r.version);
  if(!result.changes)reject(409,'STALE_MEETING','会议已变化。');
  const n=find(db,r.scope,r.id);
  push(db,r.scope,'meeting',r.id,{state:n.state,version:n.version,by,turn:n.turn});return n;
}
function inFlight(db,r,speaker=''){
  return db.prepare(`SELECT 1 FROM conversation_calls WHERE scope=? AND channel=? AND state IN ('running','stopping','interrupted')
    AND (?='' OR speaker=?) LIMIT 1`).get(r.scope,r.id,speaker,speaker);
}
function eligible(db,r,speaker,kind,finishing=false){
  check(db,r);
  if(!['independent','discussion'].includes(r.state))reject(409,'FLOOR','当前环节不接受新发言。');
  choice(speaker,JSON.parse(r.members));
  if(r.used>=r.budget&&!finishing)reject(409,'BUDGET','会议预算已耗尽，请转纪要或结束。');
  if(!finishing&&inFlight(db,r,speaker))reject(409,'SPEAKING','该成员正在生成本轮发言。');
  if(r.state==='independent'){
    if(kind!=='opinion')reject(409,'INDEPENDENT','首轮只能独立提交意见。');
    if(db.prepare("SELECT 1 FROM statements WHERE meeting_id=? AND speaker=? AND turn=1 AND kind='opinion'").get(r.id,speaker))
      reject(409,'SUBMITTED','本轮已提交，不可改写。');
  }else choice(kind,['comment','objection','review']);
}
function reserve(db,r,speaker,kind){
  eligible(db,r,speaker,kind);
  return step(db,r,{used:r.used+1},speaker);
}
function submit(db,r,speaker,kind,body,origin,paid=false){
  if(speaker!=='user')eligible(db,r,speaker,kind,paid);
  else{
    check(db,r);
    if(!['independent','discussion','minutes'].includes(r.state))reject(409,'FLOOR','请先召集会议或退回纪要。');
    choice(kind,['comment','review','objection']);
  }
  const id=randomUUID(),cost=Number(speaker!=='user');
  const text=safeText(string(body,4000).trim());
  db.prepare('INSERT INTO statements VALUES(?,?,?,?,?,?,?,?,?)').run(id,r.id,r.turn,speaker,kind,text,cost,origin,Date.now());
  step(db,r,{used:r.used+(paid?0:cost)},speaker);
  return id;
}
function action(req,key,id){
  const {store,actor,body}=req,{db}=store;
  object(body,[...names,'version','action','text','kind','speaker','recorded','minutes']);
  const op=choice(body.action,['convene','terminate','speak','lock','next','minutes','summarize','approve','decline','reopen']);
  const by=actor.member||'user';
  const response=store.write(()=>{
    const r=find(db,key,id);
    view(db,r,actor);
    if(r.version!==integer(body.version,1)&&op!=='terminate')reject(409,'STALE_MEETING','有新发言或会议状态已更新。');
    if(endings.includes(r.state))reject(409,'CLOSED','会议已经结束。');
    const note=()=>safeText(string(body.text,2000).trim());
    if(op==='terminate'){
      requireLead(db,key,actor);step(db,r,{state:'terminated',closed_by:by,decision:note()},by);
    }else{
      check(db,r);
      if(op==='convene'){
        requireLead(db,key,actor);
        ensure(r.state==='proposed');step(db,r,{state:'independent'},by);
      }else if(op==='speak'){
        if(actor.member&&body.speaker&&body.speaker!==by)reject(403,'NO_SEAT','不能作为其他成员发言。');
        const speaker=actor.member||body.speaker||'user';
        if(!actor.member&&speaker!=='user')ensure(body.recorded===true,'用户代录必须保留来源。');
        submit(db,r,speaker,body.kind,body.text,actor.member?'seat':speaker==='user'?'user':'recorded');
      }else{
        if(inFlight(db,r))reject(409,'SPEAKING','仍有尚未确认结束的调用。可以终止本场会议。');
        if(['lock','next','minutes','reopen'].includes(op)){
          if(actor.member&&actor.member!==r.chair)requireLead(db,key,actor);
          if(op==='lock'){
            ensure(r.state==='independent');
            const n=db.prepare("SELECT count(*) n FROM statements WHERE meeting_id=? AND turn=1 AND kind='opinion'").get(id).n;
            const all=n===JSON.parse(r.members).length;
            if(!all&&r.used<r.budget)reject(409,'WAIT_OPINIONS','独立首轮尚未全部提交，内容保持封存。');
            const open=all&&r.rounds>1&&r.used<r.budget;
            step(db,r,{locked_at:Date.now(),state:open?'discussion':'minutes',turn:open?2:1},by);
          }else if(op==='minutes'){
            ensure(r.state==='discussion');step(db,r,{state:'minutes'},by);
          }else if(op==='reopen'){
            ensure(r.state==='decision');note();
            db.prepare('INSERT INTO statements VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),id,r.turn,by,'review',body.text,0,'revision',Date.now());
            step(db,r,{state:'minutes',summary:null},by);
          }else{
            if(r.state!=='discussion'||r.turn>=r.rounds||r.used>=r.budget)
              reject(409,'ROUND_LIMIT','已达轮数或预算上限，请转纪要。');
            step(db,r,{turn:r.turn+1},by);
          }
        }else if(op==='summarize'){
          if(r.state!=='minutes')reject(409,'FLOOR','请先锁定首轮并转纪要。');
          if(actor.member&&actor.member!==r.secretary)reject(403,'SECRETARY','只有本场记录人可以提交纪要。');
          if(!actor.member)ensure(body.recorded===true,'须标注用户代录。');
          const m=body.minutes;
          object(m,['consensus','differences','decision','responsible','deadline','newTitle']);
          for(const k of ['consensus','differences','decision','deadline'])string(m[k],k==='decision'?1800:1000);
          if(m.newTitle)string(m.newTitle,180);
          choice(m.responsible,roster(db,key).ids);noCredentials(m);
          const dissent=db.prepare("SELECT id,speaker,text FROM statements WHERE meeting_id=? AND kind='objection' ORDER BY rowid").all(id);
          const submitted=db.prepare("SELECT count(*) n FROM statements WHERE meeting_id=? AND kind='opinion'").get(id).n;
          const summary=stable({...m,dissent,submitted,by,recorded:!actor.member,secretary:r.secretary,at:Date.now()});
          db.prepare('INSERT INTO statements VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),id,r.turn,by,'minutes',summary,0,actor.member?'seat':'recorded',Date.now());
          step(db,r,{state:'decision',summary},by);
        }else{
          if(!actor.member||actor.member!==roster(db,key).lead)reject(403,'DIRECTOR','必须由在任总设计师的授权席位裁决，用户可随时终止。');
          requireLead(db,key,actor);
          if(r.state!=='decision')reject(409,'NO_MINUTES','尚未提交本轮纪要。');
          const approved=op==='approve',decision=note(),summary=JSON.parse(r.summary);
          if(approved&&(!summary.submitted||summary.submitted<JSON.parse(r.members).length))
            reject(409,'INCOMPLETE','首轮意见不完整，不能形成有效决策。');
          if(approved&&r.task_id){
            const revised=db.prepare("SELECT 1 FROM task_directives WHERE scope=? AND task_id=? AND (revision>? OR (kind='user' AND status IN ('pending','active')))")
              .get(key,r.task_id,r.basis);
            if(revised)reject(409,'USER_FIRST','任务指令已变化或存在有效用户要求，先由用户核对，不能覆盖。');
            addDirective(db,key,actor,body,{taskId:r.task_id,kind:'meeting',from:by,source:id,text:summary.decision,status:'active'});
          }
          step(db,r,{state:approved?'approved':'declined',closed_by:by,decision,draft_id:approved&&summary.newTitle?randomUUID():null},by);
        }
      }
    }
    return view(db,find(db,key,id),actor);
  });
  if(op==='terminate')req.calls.stopChannel(key,id);
  return response;
}
function meetings(req,key,fields){
  if(req.method==='POST')return offer(req,key);
  const {db}=req.store;
  if(fields.id)return view(db,find(db,key,fields.id),req.actor);
  const ids=db.prepare('SELECT * FROM conferences WHERE scope=? ORDER BY updated_at DESC,rowid DESC LIMIT 200').all(key);
  return {items:ids.filter(r=>!req.actor.member||JSON.parse(r.members).includes(req.actor.member)||canLead(db,key,req.actor))
    .map(r=>{const {statements,summary,...entry}=view(db,r,req.actor);return entry;})};
}
module.exports={meetings,action,find,view,reserve,eligible,submit,step};
