'use strict';
// Only facts measured by the adapter belong in actual_* columns. Limits are upper bounds,
// never guesses derived from a model name. One reservation is one provider request.
const fs=require('node:fs'),os=require('node:os');
const {hash}=require('./database.cjs');
const {reject,ensure,object,string,choice,integer,noCredentials,uuid}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {quotaId,providerAccount}=require('./resource-policy.cjs');
const {roster}=require('./teams.cjs');
const {owner,project,role}=require('./actors.cjs');
const {names}=require('./records.cjs');
const {journal}=require('./journal.cjs');
const budgetKeys=['calls','parallel','seconds','tokens','cents'];
const labels={calls:'调用次数',parallel:'并发',seconds:'时长',tokens:'Token',cents:'费用'};
const shanghai=at=>new Date(at+8*3600000).toISOString();
const day=at=>shanghai(at).slice(0,10);
const unit=v=>v==null?null:integer(v,0,1000000000000);
const defaults={single:{},total:{},daily:{},conference:{},nodes:[],profiles:[]};
const latest=(db,q)=>db.prepare('SELECT * FROM quota_samples WHERE quota=? ORDER BY revision DESC LIMIT 1').get(q);
function config(db,owner,key){
  const row=db.prepare('SELECT * FROM capacity_policies WHERE owner=? AND scope=? ORDER BY revision DESC LIMIT 1').get(owner,key);
  return row?{rules:JSON.parse(row.rules),revision:row.revision}:{rules:defaults,revision:0};
}
function capacityEvent(db,quota,ref,kind,detail,at){
  return db.prepare('INSERT INTO quota_events(quota,ref,kind,detail,at) VALUES(?,?,?,?,?)')
    .run(quota,ref,kind,stable(detail),at).lastInsertRowid;
}
function validateRules(rules,team,all){
  object(rules,Object.keys(defaults));noCredentials(rules);
  const out={};
  for(const id of ['single','total','daily','conference']){
    const limits=rules[id]||{};
    object(limits,budgetKeys);
    out[id]=Object.fromEntries(Object.entries(limits).map(([k,v])=>[k,unit(v)]));
  }
  out.nodes=rules.nodes||[];out.profiles=rules.profiles||[];
  for(const [arr,key,allowed] of [[out.nodes,'node',team.config?.nodes||[]],[out.profiles,'model',team.config?.models||[]]]){
    ensure(Array.isArray(arr)&&arr.length<=200&&new Set(arr.map(x=>x?.[key])).size===arr.length);
    for(const value of arr){
      ensure(value&&(!all&&allowed.some(x=>x.id===value[key])||value[key]==='local'||value[key]==='mock'),'节点或模型不在当前团队范围。');
      if(key==='node'){
        object(value,['node','maxCpu','minFreeMB','minDiskMB','from','to','parallel']);
        integer(value.maxCpu,1,100);unit(value.minFreeMB);unit(value.minDiskMB);integer(value.parallel,1,10000);
        integer(value.from,0,1439);integer(value.to,0,1439);
      }else{
        object(value,['model','grade','seconds','enabled']);
        choice(value.grade,['C','B','A','S']);integer(value.seconds,1,86400);ensure(typeof value.enabled==='boolean');
      }
    }
  }
  return out;
}
function policies(req,key){
  const {actor,body:f,store}=req,{db}=store;
  object(f,[...names,'target','rules','expectedRevision','confirmed','quota']);
  const type=choice(f.target,['global','project','account']);
  ensure(type==='account'||f.quota===undefined);
  ensure(f.confirmed===true);
  return store.write(()=>{
    if(type==='account')ensure(accounts(db,key,actor).some(x=>x.quota===f.quota),'账号不在当前项目。');
    const target=type==='account'?'account/'+f.quota:type==='global'?'*':key;
    const prev=config(db,actor.owner,target);
    if(integer(f.expectedRevision)!==prev.revision)reject(409,'CAP_POLICY','预算规则已有新版本，请刷新核对。');
    const rules=validateRules(f.rules,roster(db,key).team,type!=='project');
    if(type==='account')ensure(!rules.nodes.length&&!rules.profiles.length,'账号规则只限定预算。');
    const revision=prev.revision+1;
    db.prepare('INSERT INTO capacity_policies VALUES(?,?,?,?,?)').run(actor.owner,target,revision,stable(rules),Date.now());
    journal(db,key,'capacity.policy',target,actor,{revision,target:f.target,digest:hash(stable(rules))});
    return {rules,revision};
  });
}
const emulation={provider:'节拍模拟',alias:'离线演练'};
const remoteSources=(db,key,actor)=>require('./remote-probes.cjs').sources(db,key,actor);
function accounts(db,key,actor,remote=remoteSources(db,key,actor)){
  const {team}=roster(db,key);
  const list=[{...emulation,id:'mock'},...(team.enabled?team.config.accounts:[])].map(a=>({...a,quota:quotaId(actor,a)}));
  if(team.enabled)for(const model of team.config.models.filter(x=>x.channel==='opencode')){
    const acct=providerAccount(team.config.accounts.find(a=>a.id===model.account),model.name);
    const quota=quotaId(actor,acct);
    if(!list.some(x=>x.quota===quota))list.push({...acct,quota,id:'provider-'+quota.slice(0,12)});
  }
  for(const {account} of remote)if(!list.some(x=>x.quota===account.quota))list.push(account);
  return list;
}
function matchesAccount(actor,resource,quota){
  const base={provider:resource.provider,alias:resource.account};
  if(quotaId(actor,base)===quota)return true;
  if(resource.terms!=='role')return false;
  const vendors=new Set((resource.check?.catalog||[]).map(x=>x.split('/')[0]));
  for(const vendor of vendors)if(quotaId(actor,providerAccount(base,vendor+'/model'))===quota)return true;
  return false;
}
function balance(db,q,now){
  const r=latest(db,q);
  const active=db.prepare("SELECT count(*) n FROM capacity_holds WHERE quota=? AND state='held'").get(q).n;
  if(!r)return {quota:q,kind:'unknown',remaining:null,used:null,parallel:null,active,revision:0,blocked:false,reason:'尚无额度读数'};
  const settled=db.prepare("SELECT count(*) n FROM capacity_holds WHERE quota=? AND settle_seq>? AND state='settled'").get(q,r.watermark).n;
  const expired=(r.resets!==null&&now>=r.resets)||(r.known_until!==null&&now>=r.known_until);
  const stale=expired||r.locked;
  const used=r.used===null||stale?null:r.used+settled;
  const remaining=r.remaining===null||stale?null:Math.max(0,r.remaining-active-settled);
  return {quota:q,revision:r.revision,used,remaining,active,parallel:r.parallel,reserved:r.reserved,
    origin:r.origin,at:r.observed_at,resetAt:r.resets,until:r.known_until,kind:stale?'unknown':r.kind,
    blocked:!!stale||remaining===0,reason:r.locked?'执行端报告额度受限，等待重新核验':expired?'读数已过期，等待核验':
      remaining===0?'额度已用尽或已预留':remaining===null?'剩余额度未知':''};
}
function recordSample(db,actor,a,prev,values,now){
  const rev=(prev?.revision||0)+1;
  const watermark=db.prepare('SELECT coalesce(max(seq),0) n FROM quota_events WHERE quota=?').get(a.quota).n;
  const {parallel,reserved,remaining,used,kind,origin,resetAt,until,locked}=values;
  db.prepare('INSERT INTO quota_samples VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(a.quota,actor.owner,rev,a.provider,a.alias,
    parallel,reserved,remaining,used,kind,origin,now,resetAt,until,watermark,Number(!!locked));
  capacityEvent(db,a.quota,String(rev),'sample',{kind,remaining,used,origin,locked:!!locked},now);
  return balance(db,a.quota,now);
}
function sample(req,key){
  const {actor,store,body:f}=req,{db}=store;
  object(f,[...names,'quota','expectedRevision','parallel','reserved','remaining','used','origin','kind','resetAt','until','confirmed','probeId']);
  noCredentials(f);ensure(f.confirmed===true);
  return store.write(()=>{
    const now=Date.now(),a=accounts(db,key,actor).find(a=>a.quota===f.quota);
    ensure(a,'此项目没有该账号。');
    const prev=latest(db,a.quota);
    if(integer(f.expectedRevision)!==(prev?.revision||0))reject(409,'SAMPLE_CHANGED','读数已变化。');
    const parallel=integer(f.parallel,1,10000),reserved=integer(f.reserved,0,parallel);
    const origin=string(f.origin,180),kind=choice(f.kind,['reported','estimate','unknown']);
    const remaining=unit(f.remaining),used=unit(f.used);
    ensure(kind==='unknown'?remaining===null&&used===null:remaining!==null);
    const moment=x=>x==null?null:integer(x,now+1,now+366*86400000);
    const resetAt=moment(f.resetAt),until=moment(f.until);
    if(kind!=='unknown')ensure(resetAt||until,'额度样本需要有效期。');
    const before=balance(db,a.quota,now);
    if(before.blocked&&a.id!=='mock'){
      if(remaining===null)reject(409,'PROBE_REQUIRED','额度受限后不能改为未知来解除限制。请先重新探测并核实读数。');
      // A fresh CLI probe checks identity and availability. Only the separate
      // operator reading can assert remaining calls for opaque subscriptions.
      const available=req.local?.policy?.describe({actor,url:{searchParams:new URLSearchParams(Object.fromEntries(names.map(k=>[k,f[k]])))}});
      const item=available?.resources?.find(x=>matchesAccount(actor,x,a.quota)&&
        x.check?.id===f.probeId&&x.check?.at>prev.observed_at&&x.check?.at>now-600000&&x.check?.stage!=='failed');
      const remote=store.remoteProbes?.results(key,a.quota).find(x=>x.id===f.probeId&&x.at>prev.observed_at);
      if(!item&&!remote)reject(409,'PROBE_REQUIRED','请先在本机 CLI 或授权设备重新探测这个账号，再核对供应方的额度读数。');
    }
    const data=recordSample(db,actor,a,prev,{kind,origin,remaining,used,parallel,reserved,resetAt,until},now);
    journal(db,key,'capacity.sample',a.quota,actor,{kind,revision:data.revision,probeId:f.probeId||null});
    return data;
  });
}
function measurements(store,now=Date.now()){
  let disk=null;
  try{const v=fs.statfsSync(store.folder);disk=Math.floor(v.bavail*v.bsize/1048576);}catch{}
  const time=os.cpus().reduce((v,c)=>{
    v.idle+=c.times.idle;
    v.total+=Object.values(c.times).reduce((a,b)=>a+b,0);
    return v;
  },{total:0,idle:0});
  const old=store.capacityTick;
  if(!old||now-old.at>=500){
    const cpu=old&&time.total>old.total?Math.ceil(100*(1-(time.idle-old.idle)/(time.total-old.total))):null;
    store.capacityTick={at:now,...time,cpu:cpu===null?null:Math.max(0,Math.min(100,cpu))};
  }
  return {at:store.capacityTick.at,cpu:store.capacityTick.cpu,memory:Math.floor(os.freemem()/1048576),disk};
}
function nodeCheck(db,actor,job,rules,metrics,now){
  const min=Number(shanghai(now).slice(11,13))*60+Number(shanghai(now).slice(14,16));
  for(const r of rules.nodes.filter(x=>x.node===job.node||x.node==='local'&&job.local)){
    if(r.from!==r.to&&!(r.from<r.to?min>=r.from&&min<r.to:min>=r.from||min<r.to))return '不在节点工作时段';
    if((r.minFreeMB>0&&(metrics?.memory==null||metrics.memory<r.minFreeMB))||
       (r.minDiskMB>0&&(metrics?.disk==null||metrics.disk<r.minDiskMB))||
       r.maxCpu<100&&(metrics?.cpu==null||metrics.cpu>r.maxCpu))return '节点资源不足或尚无采样';
    const active=db.prepare("SELECT count(*) n FROM capacity_holds WHERE owner=? AND state='held' AND "+
      (r.node==='local'?"json_extract(proof,'$.local')=1":"node=?")).get(actor.owner,...r.node==='local'?[]:[job.node]).n;
    if(active>=r.parallel)return '节点并发已预留';
  }
  return '';
}

function aggregate(db,owner,filters,args){
  return db.prepare(`SELECT count(*) calls,sum(CASE WHEN state='held' THEN 1 ELSE 0 END) parallel,
    sum(CASE WHEN state='held' THEN seconds ELSE (spent_ms+999)/1000 END) seconds,
    sum(CASE WHEN state='held' THEN tokens ELSE coalesce(actual_tokens,tokens) END) tokens,
    sum(CASE WHEN state='held' THEN cents ELSE coalesce(actual_cents,cents) END) cents,
    sum(CASE WHEN tokens IS NULL AND actual_tokens IS NULL THEN 1 ELSE 0 END) unknownTokens,
    sum(CASE WHEN cents IS NULL AND actual_cents IS NULL THEN 1 ELSE 0 END) unknownCents
    FROM capacity_holds WHERE owner=? AND state<>'released'`+filters).get(owner,...args);
}
function constraints(db,actor,key,job,metrics,now){
  const project=config(db,actor.owner,key),global=config(db,actor.owner,'*');
  const account=config(db,actor.owner,'account/'+job.quota);
  const reasons=[],data=[];
  const units={...job,calls:1,parallel:1};
  const profiles=[project,global].map(s=>s.rules.profiles.find(x=>x.model===job.modelId)).filter(Boolean);
  if(profiles.some(p=>!p.enabled))reasons.push('模型已被停用');
  if(job.terms==='paid'&&job.cents===null)reasons.push('付费调用无法保证硬上限');
  if(job.terms==='paid'&&job.cents!=null&&require('./teams.cjs').state(db,key).enabled){
    const team=require('./teams.cjs').state(db,key).config;
    const member=team.members.find(m=>m.id===job.member);
    if(!member||job.cents<=0)reasons.push('付费模型缺少明确的成员与正数费用上限');
    else for(const [name,limit,extra,args] of [
      ['团队',team.cents,'',[]],['成员',member.cents,' AND member=?',[member.id]]
    ]){
      const spent=db.prepare("SELECT COALESCE(sum(COALESCE(actual_cents,cents)),0) used FROM capacity_holds WHERE scope=? AND state!='released'"+extra)
        .get(key,...args).used;
      if(spent+job.cents>limit)reasons.push(name+'费用预算不足');
    }
  }
  if(job.deadline&&now+job.seconds*1000>job.deadline)reasons.push('剩余时间不足以覆盖单次时限');
  if(job.strict&&job.terms==='subscription'&&!job.verified)reasons.push('订阅余量未核实');
  for(const [title,settings,where,args] of [['全局',global,'',[]],['项目',project,' AND scope=?',[key]],['账号',account,' AND quota=?',[job.quota]]]){
    const node=nodeCheck(db,actor,job,settings.rules,metrics,now);
    if(node)reasons.push(title+node);
    for(const [id,label,part,values] of [
      ['single','单次','',[]],['total','累计','',[]],
      ['daily','当日',' AND (day=? OR state=?)',[day(now),'held']],['conference','会议',' AND meeting=?',[job.meeting]]
    ]){
      const rule=settings.rules[id];
      if(!Object.keys(rule).length||id==='conference'&&!job.meeting)continue;
      const used=id==='single'?{}:aggregate(db,actor.owner,where+part,[...args,...values]);
      data.push({range:title+label,limits:rule,used});
      for(const k of budgetKeys){
        if(rule[k]==null)continue;
        const code=title+label+labels[k];
        if(units[k]==null||k==='tokens'&&used.unknownTokens||k==='cents'&&used.unknownCents)reasons.push(code+'缺可靠上界');
        else if((used[k]||0)+units[k]>rule[k])reasons.push(code+'超过预算');
      }
    }
  }
  return {reasons,data,global:global.revision,project:project.revision,accountRevision:account.revision};
}
function inspect(store,actor,key,job,now=Date.now()){
  const db=store.db,b=balance(db,job.quota,now);
  if(require('./teams.cjs').studio(db,key)){
    // Record real usage and provider failures, but old quota samples and user-defined
    // budget policies are not admission criteria for the new role-based workflow.
    const reasons=[];
    if(job.deadline&&now+job.seconds*1000>job.deadline)reasons.push('剩余时间不足以覆盖单次时限');
    return {account:{...b,blocked:false},reasons,data:[],global:0,project:0,accountRevision:0,ok:!reasons.length};
  }
  const verified=b.kind==='reported'&&b.remaining>0;
  const settings=constraints(db,actor,key,{...job,verified},job.local?measurements(store,now):job.metrics,now);
  const reasons=settings.reasons;
  const limit=require('./automation-policy.cjs').capacity(store,key,job,now);
  if(limit)reasons.push(limit);
  if(b.blocked)reasons.push(b.reason);
  if(b.revision){
    if(b.active>=b.parallel)reasons.push('账号并发已满');
    if(!job.critical&&b.active>=b.parallel-b.reserved)reasons.push('账号预留并发留给关键任务');
    if(b.kind==='unknown'&&job.strict&&job.terms!=='local'&&!job.simulated)reasons.push('账号读数不明');
  }
  return {account:b,...settings,ok:reasons.length===0};
}
function values(actor,key,job){
  const {id,kind,member,model,quota,node,role,task,simulated,terms}=job;
  if(!/^[a-f0-9]{64}$/.test(quota))reject(409,'NO_QUOTA','账号组未确认。');
  const knownFree=['free','local','subscription','included','simulation'].includes(terms);
  return {owner:actor.owner,scope:key,id:uuid(id),kind,quota,node,model,modelId:job.modelId||model,role,member,task:task||'',
    local:job.local!==false,metrics:job.metrics||null,work:job.work||id,terms,meeting:job.meeting||'',seconds:integer(job.seconds,1,86400),
    tokens:unit(job.tokens),cents:knownFree?0:unit(job.cents),simulated:!!simulated,strict:!!job.strict,
    deadline:job.deadline||null,difficulty:choice(job.difficulty||'B',['C','B','A','S']),critical:!!job.critical,
    route:job.route||[],reason:job.reason||'',assignment:job.assignment||null};
}
function reserve(req,key,data,now=Date.now()){
  const {actor,store}=req,{db}=store;
  ensure(db.isTransaction);
  require('./coordinator.cjs').guard(req,key);
  const job=values(actor,key,data),fingerprint=hash(stable(job));
  const prior=db.prepare('SELECT * FROM capacity_holds WHERE id=?').get(job.id);
  if(prior){
    if(prior.fingerprint!==fingerprint)reject(409,'HOLD_REUSED','同一请求不能预留不同资源。');
    return prior;
  }
  const details=inspect(store,actor,key,job,now);
  if(!details.ok)reject(409,'BUDGET','等待额度或核验 · '+details.reasons.join('，'),details);
  const proof=stable({...job,details});
  db.prepare(`INSERT INTO capacity_holds(id,owner,scope,quota,node,model,member,role,task,kind,meeting,work,simulated,state,
    difficulty,requested_at,day,seconds,tokens,cents,proof,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'held',?,?,?,?,?,?,?,?)`)
    .run(job.id,actor.owner,key,job.quota,job.node,job.model,job.member,job.role,job.task,job.kind,job.meeting,job.work,
      Number(job.simulated),job.difficulty,now,day(now),job.seconds,job.tokens,job.cents,proof,fingerprint);
  capacityEvent(db,job.quota,job.id,'hold',{seconds:job.seconds,tokens:job.tokens,cents:job.cents},now);
  journal(db,key,'capacity.held',job.id,actor,{work:job.work,kind:job.kind},now);
  return db.prepare('SELECT * FROM capacity_holds WHERE id=?').get(job.id);
}
function finish(db,id,status,{usage=null,cents=null,outcome='',release=false}={},at=Date.now()){
  if(!['succeeded','failed','cancelled'].includes(status))return;
  ensure(db.isTransaction);
  const r=db.prepare("SELECT * FROM capacity_holds WHERE id=? AND state='held'").get(id);
  if(!r)return;
  const proof=JSON.parse(r.proof);
  const spent=Math.max(0,at-r.requested_at);
  const actual=Number.isSafeInteger(usage?.input)&&Number.isSafeInteger(usage?.output)?usage.input+usage.output:null;
  const cost=release||['local','free','included','simulation'].includes(proof.terms)?0:unit(cents);
  const state=release?'released':'settled';
  const seq=capacityEvent(db,r.quota,id,state,{status,outcome,ms:spent,tokens:actual,cents:cost},at);
  db.prepare('UPDATE capacity_holds SET state=?,ended_at=?,spent_ms=?,actual_tokens=?,actual_cents=?,outcome=?,settle_seq=? WHERE id=? AND state=?')
    .run(state,at,spent,release?0:actual,cost,status,seq,id,'held');
  if(outcome==='QUOTA'){
    const current=latest(db,r.quota);
    const a={quota:r.quota,provider:current?.provider||'待核对',alias:current?.alias||'待核对'};
    recordSample(db,{owner:r.owner},a,current,{kind:'unknown',remaining:null,used:null,parallel:current?.parallel||1,
      reserved:current?.reserved||0,origin:'执行端额度回执',resetAt:current?.resets||null,until:null,locked:true},at);
  }
  journal(db,r.scope,'capacity.'+state,id,'scheduler',{status,spent,tokens:actual,cents:cost},at);
}
function reserveExecution(req,key,id,j,kind='execution'){
  const {plan,resource,meeting}=j,db=req.store.db,actor=req.actor;
  const capacity=req.capacity||{};
  reserve(req,key,{...capacity,id,kind,member:plan.member,model:plan.model,modelId:j.model.id,quota:plan.quota,node:plan.node,
    role:role(db,key,plan.member).kind,task:j.b?.task_id||j.body?.taskId||meeting?.task_id||'',
    simulated:!!(plan.fixture||req.local?.driver.fixture),meeting:meeting?.id||'',terms:resource.terms,
    seconds:Math.ceil(plan.timeoutMs/1000),tokens:null,cents:resource.terms==='paid'?resource.cents:0});
}
function reserveMock(req,key,id,member,task,seconds){
  const extra=req.capacity||{};
  const model=extra.model||'模拟器';
  return reserve(req,key,{...extra,id,kind:'execution',member,model,modelId:'mock',node:extra.node||'mock',
    role:role(req.store.db,key,member).kind,task,quota:quotaId(req.actor,emulation),simulated:true,terms:'simulation',seconds,tokens:0});
}

function stats(db,actor,key,f){
  const group=choice(f.group||'model',['model','role','node','scope','kind','difficulty']);
  const from=integer(Number(f.from||0)),to=integer(Number(f.to||Date.now()+1000),from);
  const where=['h.owner=?','h.requested_at>=?','h.requested_at<?'],args=[actor.owner,from,to];
  if(f.all!=='1'){where.push('h.scope=?');args.push(key);}
  for(const filter of ['kind','difficulty','model','role','node']){
    if(f[filter]){where.push('h.'+filter+'=?');args.push(string(f[filter],filter==='model'?512:240));}
  }
  if(f.origin){
    choice(f.origin,['simulated','real']);where.push('h.simulated=?');args.push(f.origin==='simulated'?1:0);
  }
  const rows=db.prepare(`SELECT h.scope,h.role,h.model,h.node,h.kind,h.difficulty,h.simulated,h.state,h.outcome,h.actual_tokens,h.actual_cents,
    h.spent_ms,h.requested_at,r.previous_id,v.decision,st.reason AS stale,ap.action,ap.status applied,ap.settled_note,
    json_extract(e.detail,'$.outcome') code,ca.round,cs.parent
    FROM capacity_holds h LEFT JOIN runs r ON r.id=h.work AND r.owner=h.owner AND h.kind IN ('execution','remote')
    LEFT JOIN artifacts a ON a.run_id=r.id LEFT JOIN reviews v ON v.run_id=r.id AND v.artifact_version=a.version
    LEFT JOIN applications ap ON ap.review_id=v.id LEFT JOIN changesets cs ON cs.id=r.id
    LEFT JOIN cycle_attempts ca ON ca.run_id=r.id LEFT JOIN quota_events e ON e.seq=h.settle_seq AND e.ref=h.id
    LEFT JOIN stale_runs st ON st.run_id=r.id WHERE `+where.join(' AND ')+' ORDER BY h.requested_at,h.id').iterate(...args);
  const bins=new Map();
  for(const r of rows){
    const bucket=stable([r[group],r.simulated]);
    if(!bins.has(bucket))bins.set(bucket,{name:r[group],simulated:!!r.simulated,samples:0,held:0,released:0,succeeded:0,failed:0,cancelled:0,
      accepted:0,rejected:0,firstReview:0,firstPass:0,rework:0,spentMs:0,knownCents:0,unknownCents:0,knownTokens:0,unknownTokens:0,
      faults:{},progressOnly:0,pendingReview:0,recheck:0,writeConflict:0,completed:0});
    const b=bins.get(bucket);
    if(r.state!=='settled'){b[r.state]++;continue;}
    b.samples++;b[r.outcome]++;b.spentMs+=r.spent_ms;
    if(r.outcome==='failed'){
      const code=require('./evaluation.cjs').failure(r.code);
      b.faults[code]=(b.faults[code]||0)+1;
    }
    if(r.actual_tokens===null)b.unknownTokens++;else b.knownTokens+=r.actual_tokens;
    if(r.actual_cents===null)b.unknownCents++;else b.knownCents+=r.actual_cents;
    const repeat=!!(r.previous_id||r.parent||r.round>1);
    if(repeat)b.rework++;
    if(r.stale||r.settled_note||r.decision==='needs_recheck'){b.recheck++;continue;}
    if(r.decision==='pending'){b.pendingReview++;continue;}
    if(!['accepted','rejected'].includes(r.decision))continue;
    b[r.decision]++;
    if(['failed','conflict'].includes(r.applied))b.writeConflict++;
    if(r.action==='progress'){b.progressOnly++;continue;}
    if(r.action==='complete'&&r.applied==='applied')b.completed++;
    if(!repeat){b.firstReview++;if(r.decision==='accepted'&&r.action==='complete')b.firstPass++;}
  }
  const ratio=(n,d)=>d?Number((n/d).toFixed(4)):null;
  return {group,from,to,items:[...bins.values()].map(b=>({...b,rate:ratio(b.succeeded,b.samples),firstRate:ratio(b.firstPass,b.firstReview),
    averageMs:b.samples?Math.round(b.spentMs/b.samples):null,cents:b.samples&&!b.unknownCents?b.knownCents:null,
    tokens:b.samples&&!b.unknownTokens?b.knownTokens:null}))};
}
function view(req,key){
  const {store,actor}=req,{db}=store,now=Date.now();
  const {team}=roster(db,key);
  const api=req.local?.policy?.describe(req);
  const remote=remoteSources(db,key,actor);
  const pools=accounts(db,key,actor,remote).map(a=>{
    const read=balance(db,a.quota,now);
    const probes=(api?.resources||[]).filter(x=>matchesAccount(actor,x,a.quota)&&x.check?.stage!=='failed'&&x.check)
      .map(x=>({id:x.check.id,at:x.check.at,name:x.terms==='role'?'OpenCode 角色目录':x.model,fixture:api.fixture}))
      .concat(store.remoteProbes?.results(key,a.quota,remote)||[]).sort((a,b)=>b.at-a.at);
    return {...a,...read,probes,budget:config(db,actor.owner,'account/'+a.quota)};
  });
  const history=db.prepare(`SELECT id,model,role,node,task,kind,work,simulated,state,difficulty,requested_at,spent_ms,actual_tokens,actual_cents,outcome,
    seconds,tokens,cents,proof FROM capacity_holds WHERE owner=? AND scope=? ORDER BY rowid DESC LIMIT 60`).all(actor.owner,key)
    .map(x=>({...x,info:JSON.parse(x.proof),proof:undefined}));
  return {global:config(db,actor.owner,'*'),project:config(db,actor.owner,key),metrics:measurements(store,now),now,
    models:team.enabled?team.config.models.map(({id,name,node,account})=>({id,name,node,account})):[],
    nodes:team.enabled?team.config.nodes.map(({id,name,type})=>({id,name,type})):[],pools,history};
}
function route(req,path){
  const {actor,method,store}=req,{key,fields}=project(req);owner(actor);
  if(method==='GET'){
    if(path==='/capacity')return view(req,key);
    if(path==='/capacity/stats')return stats(store.db,actor,key,fields);
    if(path==='/capacity/export-preview')return require('./evaluation.cjs').preview(req,key,fields);
  }else{
    if(path==='/capacity/rules')return policies(req,key);
    if(path==='/capacity/sample')return sample(req,key);
    if(path==='/capacity/export')return require('./evaluation.cjs').exportFile(req,key);
  }
  reject(404,'CAPACITY','无此额度操作。');
}
module.exports={route,config,values,inspect,balance,reserve,finish,reserveExecution,reserveMock,measurements,stats,accounts,emulation,day};
