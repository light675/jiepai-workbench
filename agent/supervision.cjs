'use strict';
const path=require('node:path');
const {project,owner}=require('./actors.cjs');
const {names,controlMode,run,scope,scopeOf}=require('./records.cjs');
const {object,choice,integer,string,ensure,reject,noCredentials}=require('./contracts.cts');
const {alive}=require('./managed-process.cjs');
const {hash}=require('./database.cjs');
const C=require('./coordinator.cjs');
const {journal}=require('./journal.cjs');
function summary(store,at=Date.now()){
  const {db}=store;
  const runs=db.prepare(`SELECT r.id,r.status,e.process_id pid FROM local_executions e JOIN runs r ON r.id=e.run_id WHERE
    r.status IN ('queued','running','interrupted','stopping','paused','pausing')`).all();
  const calls=db.prepare("SELECT id,state status,process_id pid FROM conversation_calls WHERE state IN ('running','interrupted','stopping')").all();
  const processes=[...runs,...calls].map(r=>({id:r.id,state:r.status,pid:r.pid,alive:r.pid?alive(r.pid):null}));
  const leases=db.prepare("SELECT count(*) n FROM coordinator_leases WHERE state='active' AND expires>?").get(at).n;
  const node=store.nodes?.health?.()||{configured:false};
  return {schedulerAt:store.lastPulse||null,leases,at,processes,node,metrics:require('./capacity.cjs').measurements(store,at),
    pending:db.prepare("SELECT count(*) n FROM capacity_holds WHERE state='held'").get().n+(store.candidateTests?.count()||0)+
      (store.version>=11?db.prepare("SELECT count(*) n FROM crew_jobs WHERE state IN ('running','stopping')").get().n+(store.studio?.busy()?1:0):0)};
}
function processes(req,key){
  const {store,actor}=req,db=store.db;
  const rows=db.prepare(`SELECT id,kind,work,member,requested_at,state,model,task FROM capacity_holds
    WHERE scope=? AND owner=? AND state='held' ORDER BY requested_at LIMIT 200`).all(key,actor.owner);
  return rows.map(r=>{
    let pid=null,status=r.state,action='核对执行器状态',evidence=null,last=null;
    if(['meeting','discussion'].includes(r.kind)){
      const call=db.prepare('SELECT process_id,state,at FROM conversation_calls WHERE scope=? AND id=?').get(key,r.work);
      if(call){pid=call.process_id;status=call.state;last=call.at;}
      action='在模型调用中核对停止回执';
    }else if(r.kind==='execution'){
      const row=run(db,actor,r.work);
      if(scope(actor,scopeOf(row))!==key)reject(403,'SCOPE','项目不一致。');
      pid=row.process_id;status=row.status;action='查看运行与检查点';
      last=db.prepare('SELECT at FROM events WHERE run_id=? ORDER BY rowid DESC LIMIT 1').get(r.work)?.at||null;
      if(row.plan){
        const plan=JSON.parse(row.plan),target=row.artifact?JSON.parse(row.artifact).diff?.digest:plan.target;
        try{
          const copy=require('./workbox.cjs').inspect(path.join(store.folder,'jobs',row.id,'work'),plan.files.map(x=>x.name));
          evidence={version:row.version,copy:copy.digest,expected:target||null,matches:target===copy.digest&&(!row.artifact||hash(row.artifact)===row.artifact_digest)};
        }catch{evidence={matches:false,reason:'副本尚未就绪、目录异常或与授权范围不一致'};}
      }
    }else if(r.kind==='audit'){
      status=db.prepare('SELECT state FROM external_reviews WHERE id=? AND scope=?').get(r.work,key)?.state||r.state;
      action='核实本机审查服务状态，不自动重发';
    }
    return {...r,status,pid,last,alive:pid?alive(pid):null,managed:req.local?.isLive(r.work)||false,action,evidence};
  });
}
function report(req,key){
  const {db,folder}=req.store;
  let watch={configured:false};
  try{
    const v=require('./watchdog.cjs').view(folder);
    if(v.configured){
      const {phase,pulse,cooldown,desired,note,history,alive,failures}=v;
      watch={configured:true,phase,pulse,cooldown,desired,note,history,alive,restarts:failures.length};
    }
  }catch{watch={configured:null,note:'无法核对本机监控记录。'};}
  const lease=C.current(db,key)||null;
  return {lease,watch,control:controlMode(db,key),processes:processes(req,key),at:Date.now(),pulse:req.store.lastPulse||null,
    events:db.prepare('SELECT * FROM coordinator_events WHERE scope=? ORDER BY seq DESC LIMIT 40').all(key).map(({context,...e})=>({...e,context:JSON.parse(context)}))};
}
function route(req,path){
  const {store,actor,method}=req,db=store.db,{key,fields:f}=project(req);owner(actor);
  if(path==='/supervision'&&method==='GET')return report(req,key);
  if(path==='/supervision/leader'&&method==='POST'){
    object(f,[...names,'expected','action','confirmed','reason']);
    const action=choice(f.action,['hold','primary','backup']),note=string(f.reason,450);
    noCredentials(note);ensure(f.confirmed===true);
    const row=store.write(()=>{
      const prev=C.current(db,key);
      if(!prev||prev.epoch!==integer(f.expected,1))reject(409,'LEADER_EPOCH','调度代次已更新。');
      if(action==='hold')return C.stop(store,key,prev,note);
      if(controlMode(db,key)!=='open')reject(409,'PAUSED','请先核对项目控制状态。');
      if(prev.state==='active'&&prev.expires>Date.now())reject(409,'ACTIVE_LEADER','请先暂停调度权并核对上一实例。');
      return C.claim(store,key,{expected:f.expected,line:action,explicit:true,note});
    });
    if(row.state==='active')store.sessions.set(key,row);
    return report(req,key);
  }
  if(path==='/supervision/audit'&&method==='POST'){
    object(f,[...names,'ref','reason','confirmed']);
    ensure(f.confirmed===true);const reason=string(f.reason,450);noCredentials(reason);
    store.write(()=>{
      const hit=db.prepare(`SELECT h.id FROM capacity_holds h JOIN external_reviews e ON e.id=h.work
        WHERE h.kind='audit' AND e.scope=? AND h.scope=? AND e.state='interrupted' AND h.id=? AND h.state='held'`).get(key,key,string(f.ref));
      if(!hit)reject(409,'AUDIT_STATE','只能确认已中断的审查。');
      require('./capacity.cjs').finish(db,hit.id,'cancelled');
      journal(db,key,'audit.reconciled',hit.id,actor,{reason});
    });
    return report(req,key);
  }
  reject(404,'SUPERVISION','无此监控动作。');
}
module.exports={summary,route,report};
