'use strict';
const {object,choice,ensure,integer,reject}=require('./contracts.cts');
const {names}=require('./records.cjs'),{hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js'),{journal}=require('./journal.cjs');
const errors={
  quota:['QUOTA','RATE_LIMIT'],access:['LOGIN','NO_MODEL','EXPIRED','REVOKED','DENIED','PERMISSION','NODE_DENIED','CAPABILITY','TERMS'],
  network:['OFFLINE','UNAVAILABLE','DISCONNECTED','LEASE_EXPIRED','NETWORK'],timeout:['TIMEOUT','DEADLINE'],
  resource:['OUTPUT_LIMIT','RESOURCE','BUSY','NO_CLI','ENOSPC'],changed:['CHANGE','CHANGED','RETIRED','MISMATCH','STALE'],
  validation:['CHECK_FAILED','INVALID_OUTPUT','BOUNDARY','BAD_RECEIPT','VERIFY','INVALID_PATCH'],
  process:['EXIT','SPAWN','RESTART_EXITED','CRASH','PROCESS','UNCONFIRMED','PIPE','PERSIST_FAILED']
};
const columns=[...Object.keys(errors),'other'];
const fields=['group','all','from','to','kind','difficulty','model','role','node','origin','format'];
const numeric=['samples','succeeded','failed','cancelled','held','released','rate','averageMs','firstPass','firstReview','firstRate',
  'rework','accepted','rejected','progressOnly','pendingReview','recheck','completed','writeConflict',
  'tokens','unknownTokens','cents','unknownCents'];
const failure=code=>Object.keys(errors).find(k=>errors[k].includes(code))||'other';
function build(db,actor,key,query){
  object(query,fields);
  const format=choice(query.format||'csv',['csv','json']);
  choice(query.all||'0',['0','1']);
  const stats=require('./capacity.cjs').stats(db,actor,key,query);
  const local=[],groups=new Map();
  // Opaque ordinal aliases are local to this export. Only fixed labels and numeric aggregates cross the boundary.
  const rows=stats.items.map(b=>{
    if(!groups.has(b.name))groups.set(b.name,'group_'+String(groups.size+1).padStart(3,'0'));
    const code=groups.get(b.name);
    local.push({alias:code,name:b.name,simulated:b.simulated});
    const r={schema:'jiepai_v1',dimension:stats.group,group:code,source:b.simulated?'simulation':'execution'};
    for(const k of numeric){
      const n=b[k];
      ensure(n===null||typeof n==='number'&&Number.isFinite(n)&&n>=0,'无法核验统计值。');
      r[k]=n;
    }
    for(const k of columns)r['fault_'+k]=integer(b.faults[k]||0);
    return r;
  });
  const keys=['schema','dimension','group','source',...numeric,...columns.map(k=>'fault_'+k)];
  const text=format==='json'?JSON.stringify(rows,null,2)+'\n':
    [keys.join(','),...rows.map(r=>keys.map(k=>r[k]??'').join(','))].join('\r\n')+'\r\n';
  const fixed={...query,from:String(stats.from),to:String(stats.to),format,group:stats.group};
  return {text,local,query:fixed,format,rows:rows.length,digest:hash(text),proof:hash(stable([actor.owner,key,fixed,hash(text),local]))};
}
function preview(req,key,f){
  object(f,[...names,...fields]);
  const q=Object.fromEntries(Object.entries(f).filter(([k])=>fields.includes(k)));
  return build(req.store.db,req.actor,key,q);
}
function exportFile(req,key){
  const {body,actor,store}=req;
  object(body,[...names,'query','proof','confirmed']);ensure(body.confirmed===true);
  return store.write(()=>{
    const {text,format,digest,proof,rows}=build(store.db,actor,key,body.query);
    if(body.proof!==proof)reject(409,'EVALUATION_CHANGED','统计数据已发生变化，请重新预览。');
    journal(store.db,key,'evaluation.export',digest,actor,{rows,format});
    return {text,format,digest,rows};
  });
}
module.exports={failure,build,preview,exportFile};
