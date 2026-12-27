'use strict';
const {randomUUID}=require('node:crypto');
const {object,ensure,choice,integer,string,uuid,noCredentials,reject}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const H=require('./hosted.cjs');
const D=require('./dependencies.cjs');
const M=require('./matching.cjs');
const {roster}=require('./teams.cjs');
const {role}=require('./actors.cjs');
const {hash}=require('./database.cjs');
const {scopeOf,names}=require('./records.cjs');
const {journal}=require('./journal.cjs');
const {inspect,pathName}=require('./workbox.cjs');
const openStates=" NOT IN ('signed','stopped','takeover')";
const get=(db,key,id)=>db.prepare('SELECT * FROM project_cycles WHERE scope=? AND id=?').get(key,uuid(id));
const current=(db,key)=>db.prepare('SELECT * FROM project_cycles WHERE scope=? AND state'+openStates).get(key);
const digest=H.checksum;
function unpack(text,expected){
  if(!text||hash(text)!==expected)reject(409,'CYCLE_DATA','计划或验收记录校验失败，已停止推进。');
  return JSON.parse(text);
}
function load(store,key,id){
  const db=store.db,r=id?get(db,key,id):current(db,key);
  if(!r)reject(404,'NO_CYCLE','当前项目没有这次迭代。');
  const h=db.prepare('SELECT * FROM hosted_projects WHERE id=? AND scope=?').get(r.host_id,key);
  const p=db.prepare('SELECT * FROM cycle_plans WHERE cycle_id=? AND revision=?').get(r.id,r.plan_revision);
  const data=unpack(r.data,r.digest);
  if(!h||!p||data.phase!==r.phase||data.status!==r.state)reject(409,'CYCLE_DATA','计划索引与主本不一致。');
  return {id:r.id,key,h,actor:{owner:h.owner,source:h.source},s:scopeOf(h),version:r.version,revision:r.plan_revision,
    data,spec:unpack(p.payload,p.digest),digest:r.digest,created:r.created_at,updated:r.updated_at};
}
function present(c){
  return {id:c.id,hostId:c.h.id,version:c.version,revision:c.revision,spec:c.spec,created:c.created,updated:c.updated,...c.data};
}
function details(store,c){
  const db=store.db,cycle=c.id;
  const gates=db.prepare('SELECT * FROM cycle_gates WHERE cycle_id=? ORDER BY rowid DESC LIMIT 200').all(cycle);
  const attempts=db.prepare('SELECT * FROM cycle_attempts WHERE cycle_id=? ORDER BY rowid DESC LIMIT 300').all(cycle);
  const versions=db.prepare('SELECT * FROM cycle_plans WHERE cycle_id=? ORDER BY revision DESC LIMIT 100').all(cycle);
  return {...present(c),gates:gates.map(({report,...x})=>({...x,report:unpack(report,x.digest)})),
    attempts:attempts.map(({payload,...x})=>({...x,evidence:unpack(payload,x.digest)})),
    versions:versions.map(({payload,...x})=>{const p=unpack(payload,x.digest);return {...x,mode:p.mode,changes:p.changes};})};
}
function save(store,c,kind,actor,at=Date.now(),extra={}){
  const {db}=store,data=stable(c.data),check=hash(data);
  if(c.digest===check&&!kind)return;
  const result=db.prepare(`UPDATE project_cycles SET data=?,digest=?,state=?,phase=?,plan_revision=?,version=version+1,updated_at=?
    WHERE scope=? AND id=? AND version=?`).run(data,check,c.data.status,c.data.phase,c.revision,at,c.key,c.id,c.version);
  if(!result.changes)reject(409,'CYCLE_VERSION','迭代已更新，请重新核对。');
  c.version++;c.digest=check;c.updated=at;
  journal(db,c.key,'cycle.'+(kind||'progress'),c.id,actor,{version:c.version,revision:c.revision,phase:c.data.phase,status:c.data.status,...extra},at);
}
function revise(db,c,reason,at=Date.now()){
  const payload=stable(c.spec);
  c.revision++;
  db.prepare('INSERT INTO cycle_plans VALUES(?,?,?,?,?,?)').run(c.id,c.revision,payload,hash(payload),reason,at);
}
function basis(db,key,p,t,graph=D.graph(db,key)){
  const {status,completedOn,progressLog,...task}=t;
  const related=group=>p[group].filter(r=>r.task===t.id);
  const graphEntry=graph.tasks.find(x=>x.id===t.id);
  return digest({project:[p.id,p.name,p.start,p.due,p.role,p.description],task,requirements:related('requirements'),defects:related('defects'),
    extra:graphEntry?.extra||[],directives:D.directives(db,key,t.id)});
}
function phases(p,graph,ids,ordered){
  const idx=D.index(graph.tasks);
  const selected=new Set(ids),weights=new Map();
  ensure(ids.length>0&&ids.length<=120&&selected.size===ids.length,'请选择 1 至 120 个不重复的任务。');
  for(const id of ids){
    const t=p.tasks.find(t=>t.id===id);
    ensure(t&&!idx.parents.has(t.id)&&t.status==='todo','只可纳入未完成的末级任务。');
  }
  // Walk the validated DAG bottom-up. A parent still requires separate business confirmation.
  const degree=new Map([...idx.needs].map(([id,deps])=>[id,deps.size]));
  const ready=[...degree].filter(([,n])=>!n).map(([id])=>id);
  for(const id of ready){
    const deps=[...idx.needs.get(id)],base=Math.max(0,...deps.map(v=>weights.get(v)||0));
    const missing=deps.filter(d=>idx.by.get(d).status!=='done'&&!selected.has(d)&&!idx.parents.has(d));
    if(selected.has(id)&&missing.length)reject(409,'MISSING_PREDECESSOR','阶段缺少未完成的前置任务，请先纳入或完成。',{task:id,missing});
    let phase=base;
    if(selected.has(id)){
      phase=ordered?ordered.get(id):base+1;
      ensure(phase>=Math.max(1,base),'后续任务所在阶段不能早于前置。');
    }
    weights.set(id,phase);
    for(const child of idx.next.get(id)){
      const count=degree.get(child)-1;degree.set(child,count);
      if(!count)ready.push(child);
    }
  }
  const ns=[...new Set(ids.map(k=>weights.get(k)))].sort((a,b)=>a-b);
  ensure(ns.every((n,i)=>n===i+1),'阶段编号需要从 1 连续排列。');
  return weights;
}
function makeRecipe(req,key,h,team,item,task,mode){
  const db=req.store.db;
  object(item,['taskId','goal','phase','member','priority','difficulty','critical','deadline','criteria','scenarios','candidates','files','write','maxRounds','delivery']);
  const fields=M.policy(item),priority=integer(item.priority??0,0,999);
  const goal=string(item.goal||task.title,900).trim();
  const id=task.id;
  const row={id,title:task.title,goal,priority,...fields};
  const simulated=mode==='mock';
  const choices=simulated?[]:item.candidates;
  if(simulated){
    ensure(req.flags.simulate,'请先开启模拟执行。');
    row.member=choice(item.member,team.ids);
    const scenarios=item.scenarios||['success'];
    ensure(Array.isArray(scenarios)&&scenarios.length&&scenarios.length<=50);
    row.scenarios=scenarios.map(x=>choice(x,['success','delay','expired','failure','incomplete']));
    ensure(!item.candidates&&!item.files&&!item.write,'模拟演练不能指定真实文件或资源。');
  }else{
    ensure(req.flags.real&&Array.isArray(choices)&&choices.length&&choices.length<=12,'需要已启用且明确选择的候选资源。');
    ensure(Array.isArray(item.files)&&item.files.length&&Array.isArray(item.write));
    row.files=item.files.map(pathName);row.write=item.write.map(pathName);
    ensure(row.write.every(x=>row.files.includes(x))&&new Set(row.write).size===row.write.length);
    ensure(!item.scenarios);
    row.candidates=choices.map(v=>{
      object(v,['member','resource','model','checkId']);
      const a=req.local.policy.authorize(req.actor,key,string(v.resource,60),uuid(v.member),uuid(v.model),team.team.revision,uuid(v.checkId));
      ensure(row.files.every(x=>a.cfg.files.includes(x))&&row.write.every(x=>a.cfg.write.includes(x)),'候选范围超过授权。');
      ensure((a.resource.mode==='patch')===!!row.write.length);
      const baseline=inspect(a.cfg.root,row.files);
      const approved={...v,channel:a.resource.channel,name:a.resource.model,terms:a.resource.terms,policy:a.cfg.policyHash,
        node:a.model.node,baseline:baseline.digest,manifest:baseline.manifest,grant:a.g.id,expiresAt:a.g.expires_at,
        fixture:!!req.local.driver.fixture,version:a.check.version,installation:a.check.install};
      if(a.resource.terms==='subscription')ensure(a.check.auth==='ChatGPT','无法核对订阅身份。');
      return approved;
    });
    row.member=row.candidates[0].member;
  }
  const tests=item.criteria;
  ensure(Array.isArray(tests)&&tests.length>=1&&tests.length<=24,'每个任务均需预先指定验收依据。');
  row.criteria=tests.map((x,i)=>{
    object(x,['label','kind','file','expected']);
    const out={id:'AC-'+(i+1),label:string(x.label,500),kind:choice(x.kind,simulated?['simulation']:['quote','contains','equals','sha256','engineering'])};
    if(!simulated&&out.kind!=='engineering'){
      out.file=choice(pathName(x.file),out.kind==='quote'?row.files:row.write);
      out.expected=string(x.expected,1200);
      if(out.kind==='sha256')ensure(/^[a-f0-9]{64}$/.test(out.expected));
      if(out.kind==='quote')ensure(out.expected.trim().length>=3);
    }
    return out;
  });
  if(!simulated&&row.write.length){
    for(const f of row.write)ensure(row.criteria.some(x=>x.kind==='engineering'||x.file===f&&['equals','sha256'].includes(x.kind)),
      '自动采纳的写入必须具备逐文件完整目标内容、摘要或正式工程验收标准。');
  }
  if(!simulated&&!row.write.length)ensure(row.criteria.every(x=>x.kind==='quote'),'只读交付需要逐字证据标准。');
  if(item.delivery!==undefined)row.delivery=require('./bounded-delivery.cjs').preview(req,key,row,item.delivery);
  return row;
}

const fields=[...names,'hostId','expectedRevision','digest','plan'];
function preview(req,key){
  const {store:{db},actor,body:f}=req;
  const h=H.match(db,key,f),p=H.revision(db,h).project;
  if(current(db,key))reject(409,'ACTIVE_CYCLE','当前项目有未结束的迭代。');
  if(db.prepare("SELECT 1 FROM goal_drafts WHERE scope=? AND state='pending'").get(key))
    reject(409,'PENDING_GOALS','请先在「目标拆解」核实已经确认的任务组。');
  const config=f.plan,team=roster(db,key),g=D.graph(db,key);
  object(config,['mode','goal','limits','acceptance','executor','maxRounds','maxRuns','stall','parallel','deadline','meetingBudget','tasks','allowNetwork','auto']);
  noCredentials(config);
  const executor=choice(config.executor,['mock','cli']),mode=choice(config.mode,['stage','project']);
  const goal=string(config.goal,1000).trim(),limits=string(config.limits,1000).trim();
  const acceptance=string(config.acceptance,1000).trim();
  const maxRounds=integer(config.maxRounds,1,50),maxRuns=integer(config.maxRuns,1,3000);
  const deadline=integer(config.deadline,Date.now()+1000,Date.now()+31*86400000);
  const stall=integer(config.stall,2,20),parallel=integer(config.parallel,1,12);
  const meetingBudget=integer(config.meetingBudget,2,100);
  ensure(Array.isArray(config.tasks)&&config.tasks.length<=120);
  const ids=config.tasks.map(t=>string(t?.taskId)),idx=D.index(g.tasks);
  const open=p.tasks.filter(t=>t.status!=='done'&&!idx.parents.has(t.id));
  if(mode==='project')ensure(open.every(t=>ids.includes(t.id)),'全项目模式需纳入所有待完成的末级任务。');
  const auto=config.auto===true;
  const levels=phases(p,g,ids,auto?null:new Map(config.tasks.map(t=>[t.taskId,integer(t.phase,1,120)])));
  const items=config.tasks.map(item=>{
    const task=p.tasks.find(t=>t.id===item.taskId);
    const row=makeRecipe(req,key,h,team,item,task,executor);
    if(row.candidates?.some(x=>x.terms!=='local'))ensure(config.allowNetwork===true,'请先明确确认本次计划的外部模型与输入范围。');
    if(row.deadline)ensure(row.deadline<=deadline&&row.deadline>Date.now(),'任务截止时间超出本轮范围。');
    return {...row,phase:levels.get(task.id),basis:basis(db,key,p,task,g),original:digest(task),
      maxRounds:integer(item.maxRounds??maxRounds,1,maxRounds)};
  });
  const roleId=kind=>team.ids.find(id=>role(db,key,id).kind===kind);
  const tester=roleId('tester'),auditor=roleId('auditor');
  const secretary=roleId('secretary')||team.ids.find(x=>x!==team.lead);
  ensure(secretary&&team.lead&&tester,'自主运行至少需要总设计师、独立测试人员与另一位记录成员。');
  ensure(items.every(r=>!(r.candidates||[{member:r.member}]).some(t=>[tester,auditor,team.lead].includes(t.member))),
    '总设计师、测试和审计不能同时担当本轮作者。');
  const spec={executor,simulated:executor==='mock'||items.some(t=>t.candidates?.some(v=>v.fixture)),mode,goal,limits,acceptance,
    maxRounds,maxRuns,stall,deadline,parallel,meetingBudget,teamRevision:team.team.revision,lead:team.lead,tester,
    auditor:auditor||null,secretary,items,auto,phases:Math.max(...items.map(x=>x.phase)),
    network:config.allowNetwork===true,changes:[],graphRevision:g.revision,hostVersion:h.revision};
  const busy=H.locks(db,key,actor,f);
  const plan=digest([key,h.id,h.revision,spec]);
  const deliveryProof=require('./bounded-delivery.cjs').confirm(req,key,spec,plan);
  return {spec,proof:plan,blockers:busy,hostId:h.id,revision:h.revision,...deliveryProof?{deliveryProof}:{}};
}
function start(req,key){
  const {store,actor,body:f}=req,{db}=store,at=Date.now();
  object(f,[...fields,'requestId','confirmed','proof','deliveryProof']);
  const request=uuid(f.requestId),fingerprint=digest(f);ensure(f.confirmed===true);
  return store.write(()=>{
    const prior=db.prepare('SELECT * FROM project_cycles WHERE scope=? AND request_id=?').get(key,request);
    if(prior){
      if(fingerprint!==prior.request_hash)reject(409,'REQUEST_REUSED','请求标识已被其他计划占用。');
      return present(load(store,key,prior.id));
    }
    const {spec,proof,blockers,deliveryProof}=preview(req,key);
    if(proof!==f.proof||blockers.length)reject(409,'PLAN_CHANGED','主本、授权、候选或在途工作需要重新核对。',blockers);
    if(deliveryProof!==f.deliveryProof)reject(409,'DELIVERY_PERMISSION','需要用户单独确认本次工程基线、测试与目标文件摘要。');
    if(require('./records.cjs').controlMode(db,key)!=='open'||db.prepare("SELECT 1 FROM project_guards WHERE owner=? AND source=? AND mode='stopped'").get(actor.owner,actor.source))
      reject(409,'PAUSED','项目派发已暂停。');
    const id=randomUUID();
    const steps=spec.items.map(x=>({task:x.id,phase:x.phase,status:'queued',round:0,stalled:0,best:null,run:null,previous:null,
      epoch:0,retryAt:0,meeting:null,reason:'等待调度',accounted:null,hold:false,switched:[],started:at}));
    const data={status:'running',phase:1,goal:spec.goal,steps,issued:0,note:'已确认授权范围，等待派工。',activeGate:null,
      deadline:spec.deadline,rank:Math.max(...spec.items.map(t=>t.priority)),waitSince:at};
    const raw=stable(data);
    db.prepare("INSERT INTO project_cycles VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id,key,f.hostId,1,1,data.status,1,raw,hash(raw),at,at,request,fingerprint);
    revise(db,{id,spec,revision:0},'用户确认范围与验收依据',at);
    journal(db,key,'cycle.created',id,actor,{mode:spec.mode,executor:spec.executor,proof,version:1,at,...deliveryProof?{deliveryProof}:{}});
    return present(load(store,key,id));
  });
}
function gate(db,c,kind,who,details,now){
  const id=randomUUID(),raw=stable(details);
  db.prepare('INSERT INTO cycle_gates VALUES(?,?,?,?,?,?,?,?,?)').run(id,c.id,c.data.phase,c.revision,kind,who,raw,hash(raw),now);
  journal(db,c.key,'cycle.'+kind,c.id,who,{gate:id,phase:c.data.phase,digest:hash(raw)},now);
  return id;
}
function live(c,version){
  if(c.version!==integer(version,1)||['signed','stopped','takeover'].includes(c.data.status))
    reject(409,'CYCLE_VERSION','迭代已结束或修订发生变化，请刷新。');
}
module.exports={openStates,get,current,unpack,load,present,details,save,revise,basis,phases,fields,preview,start,gate,live,digest};
