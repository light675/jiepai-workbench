'use strict';
const {reject,choice,integer,ensure}=require('./contracts.cts');
const {role}=require('./actors.cjs');
const capacity=require('./capacity.cjs');
const {quotaId}=require('./resource-policy.cjs');
const grades=['C','B','A','S'];
function policy(input){
  const difficulty=choice(input.difficulty??'B',grades);
  ensure(input.critical===undefined||typeof input.critical==='boolean');
  const critical=difficulty==='S'||!!input.critical;
  const deadline=input.deadline==null?null:integer(input.deadline,1);
  return {difficulty,critical,deadline};
}
function priority(row,now){
  const wait=Math.floor(Math.max(0,now-(row.created_at??now))/60000);
  const left=row.deadline?(row.deadline-now)/60000:Infinity;
  const urgent=left<0?80:left<60?70:left<360?45:left<1440?20:0;
  const requested=Math.min(999,Math.max(0,row.rank||0));
  // Age is deliberately uncapped. Even the least urgent job eventually outranks newer work.
  return {requested,wait,urgent,score:requested+wait*2+urgent};
}
function sort(rows,now){
  const map=new Map(rows.map(x=>[x,priority({...x,deadline:x.deadline||JSON.parse(x.instructions||'{}').deadline},now)]));
  return rows.sort((a,b)=>map.get(b).score-map.get(a).score||a.created_at-b.created_at);
}
function history(db,actor,model,simulated){
  const data=db.prepare(`SELECT h.outcome,v.decision FROM capacity_holds h LEFT JOIN reviews v ON v.run_id=h.work
    WHERE h.owner=? AND h.model=? AND h.state='settled' AND h.simulated=? ORDER BY h.rowid DESC LIMIT 50`).all(actor.owner,model,Number(simulated));
  const successes=data.filter(x=>x.outcome==='succeeded'&&x.decision!=='rejected').length;
  return {count:data.length,quality:(successes+1)/(data.length+2)};
}
function choose(req,key,task,options,now=Date.now()){
  const {store,actor}=req,db=store.db;
  const {difficulty,critical,deadline}=policy(task),rules=capacity.config(db,actor.owner,key).rules;
  const trace=[];
  for(const [index,entry] of options.entries()){
    const {member,node,model,modelId,quota,simulated,terms,seconds}=entry;
    const profile=rules.profiles.find(p=>p.model===modelId);
    const max=capacity.config(db,actor.owner,'*').rules.profiles.find(x=>x.model===modelId);
    const grade=grades[Math.min(grades.indexOf(profile?.grade||entry.grade||(simulated?'S':'B')),grades.indexOf(max?.grade||'S'))];
    const reasons=[...(entry.reasons||[])];
    if(grades.indexOf(grade)<grades.indexOf(difficulty))reasons.push('最低能力不符');
    if(critical&&index>0)reasons.push('核心任务保留原资源与现场');
    if(!reasons.length){
      const job={...entry,difficulty,critical,deadline,tokens:entry.tokens??null,
        cents:entry.cents??(terms==='paid'?null:0),local:entry.local!==false,seconds,strict:!!task.strict};
      const checks=capacity.inspect(store,actor,key,job,now);
      reasons.push(...checks.reasons);
    }
    const h=history(db,actor,model,simulated);
    const duration=profile?.seconds||seconds;
    const left=deadline?Math.floor((deadline-now)/1000):null;
    if(left!==null&&duration>left)reasons.push('预计无法按期交付');
    const cost=entry.cents??(terms==='paid'?null:0);
    const score=Number((h.quality*20-index*4-(cost??100)*0.7-Math.min(15,duration/60)-(entry.load||0)*5).toFixed(2));
    trace.push({index,member,node,model,grade,quota,eligible:!reasons.length,reasons,score,duration,
      history:h.count,quality:h.count?Number(h.quality.toFixed(3)):null,cost});
  }
  const ranked=trace.filter(t=>t.eligible).sort((a,b)=>b.score-a.score||a.index-b.index);
  if(!ranked.length){
    const reasons=[...new Set(trace.flatMap(t=>t.reasons))];
    reject(409,'BUDGET','等待额度或合适资源 · '+(reasons.join('，')||'未配置候选'),{trace});
  }
  const result=ranked[0];
  const reason=result.index?'已切换至授权候选 '+result.model:'优先资源符合条件';
  return {entry:options[result.index],trace,reason,index:result.index};
}
function fromJob(job,simulated=false){
  const {plan,resource,model}=job;
  return {model:plan.model,modelId:model.id,quota:plan.quota,node:plan.node,member:plan.member,seconds:Math.ceil(plan.timeoutMs/1000),
    terms:resource.terms,simulated:!!simulated,tokens:null,cents:resource.terms==='paid'?resource.cents:0};
}
function mock(actor,member,seconds,changes={}){
  return {model:'模拟器',modelId:'mock',node:'mock',quota:quotaId(actor,capacity.emulation),member,
    terms:'simulation',seconds,simulated:true,tokens:0,cents:0,...changes};
}
function forOrder(req,row,info,chosen,claim){
  const {store:{db},actor}=req,key=row.scope,task={...policy(info),strict:false};
  const list=[];
  if(info.executor==='mock')list.push(mock(actor,chosen,info.scenario==='delay'?31:3));
  else{
    const picks=info.candidates.filter(c=>(!claim||c.member===claim)&&(!row.member||row.member===c.member)&&
      (!row.role||role(db,key,c.member).kind===row.role));
    if(!task.critical)picks.sort((a,b)=>Number(b.member===chosen)-Number(a.member===chosen));
    for(const c of picks){
      const {proof,...spec}=c;
      try{
        const job=req.local.policy.validatePlan({...req,body:{...spec,bindingId:row.binding_id,expectedRevision:info.expectedRevision,teamRevision:row.team_revision}});
        ensure(proof===job.proof&&job.plan.channel===info.executor,'授权或内容已更新，请重新核对。');
        req.local.admission(job);
        list.push({...fromJob(job,req.local.driver.fixture),spec:c});
      }catch(e){
        if(!e.expose)throw e;
        if(!['CAPACITY','PROBE_REQUIRED','PERMISSION','DENIED','DISABLED_RESOURCE'].includes(e.code))throw e;
        list.push({member:c.member,model:c.model,modelId:c.model,node:'',quota:'',simulated:false,seconds:0,reasons:[e.message]});
      }
    }
  }
  const pick=choose(req,key,task,list);
  return {member:pick.entry.member,candidate:pick.entry.spec,capacity:{...task,route:pick.trace,reason:pick.reason,assignment:priority({...row,deadline:task.deadline},Date.now())}};
}
module.exports={policy,priority,sort,choose,history,fromJob,mock,forOrder};
