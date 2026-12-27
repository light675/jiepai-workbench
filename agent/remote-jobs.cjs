'use strict';
const {randomUUID}=require('node:crypto');
const {ensure,object,choice,uuid,integer,string,reject}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const N=require('./nodes.cjs'),P=require('./node-packet.cjs'),W=require('./node-wire.cjs'),F=require('./workbox.cjs');
const plans=require('./node-plans.cjs'),proofs=require('./node-proof.cjs'),R=require('./records.cjs');
const capacity=require('./capacity.cjs'),matching=require('./matching.cjs');
const envelope=['type','session','epoch','id','lease','stamp'];
const outcomes=['success','failed','refused','cancelled'];
const ended=state=>outcomes.includes(state);
const ref=row=>({id:row.id,lease:row.lease,stamp:row.stamp});
const statusText={
  EXPIRED:'节点许可或单次授权过期。',CANCELLED:'已核实进程退出。',UNAVAILABLE:'原设备未就绪。',BUSY:'设备可用并发已用尽。',
  CHECK_FAILED:'本机批准的检查程序未通过。',CHANGED:'基准在节点核对前已改变。',LEASE_EXPIRED:'主控失联超过租期，执行端已停止。',
  RESTART_EXITED:'执行端重启后确认原进程已退出，结果待人工核对。',RESOURCE:'设备本机资源限制。',SHUTDOWN:'执行端已关闭。'
};
function create(store,settings){
  const {db,network}=store,actor=network.admin,request={store,actor},lastAsk=new Map();
  const enabled=()=>settings.dispatch===true;
  let lastPulse=0;
  const job=id=>db.prepare('SELECT * FROM node_jobs WHERE id=?').get(uuid(id));
  const live=(extra='',args=[])=>db.prepare(`SELECT j.*,r.status,r.reason,r.created_at,CAST(json_extract(j.plan,'$.priority') AS INTEGER) rank
    FROM node_jobs j JOIN runs r ON r.id=j.id JOIN bindings b ON b.id=r.binding_id WHERE j.step<>'done' AND b.owner=? AND b.source=?`+extra)
    .all(actor.owner,actor.source,...args);
  function transition(row,state,reason,detail={},now=Date.now()){
    const r=db.prepare('SELECT status,reason FROM runs WHERE id=?').get(row.id);
    if(!R.active.includes(r.status)||r.status===state&&r.reason===reason)return;
    db.prepare(`UPDATE runs SET status=?,reason=?,started_at=CASE WHEN ?='running' THEN COALESCE(started_at,?) ELSE started_at END,
      finished_at=? WHERE id=?`).run(state,reason,state,now,R.active.includes(state)?null:now,row.id);
    R.event(db,row.id,state,{from:r.status,reason,device:row.device,...detail},now);
  }
  function settled(row,state,reason,code,receipt=null,usage=null,release=false,confirmed=true){
    const now=Date.now();
    const result=db.prepare("UPDATE node_jobs SET step='done',changed=?,confirmed=?,pid=NULL,outcome=?,receipt=? WHERE id=? AND step<>'done'")
      .run(now,+confirmed,code,receipt,row.id);
    ensure(result.changes===1);
    transition(row,state,reason,{code,receipt,confirmed},now);
    capacity.finish(db,row.id,state,{usage,outcome:code,release},now);
    N.audit(db,actor,row.scope,row.device,'job-'+state,{id:row.id,code,receipt,confirmed},'hub',now);
    lastAsk.delete(row.id);
  }
  function reasonFor(row,p){
    if(!enabled())return '主控已关闭派工。';
    const withdrawn=store.automation&&require('./rule-scheduler.cjs').revoked(store,row.scope,row.id);
    if(withdrawn)return withdrawn;
    if(row.deadline<=Date.now())return '工作时限到达。';
    const control=R.controlMode(db,row.scope);
    if(control==='stopped'||control==='paused'&&row.step==='offered')return '项目已暂停或停止。';
    if(!row.device)return '';
    const t=p.options.find(x=>x.node===row.device);
    if(!t)return '未授权的执行端。';
    return plans.current(request,row.scope,p,t);
  }
  function cancel(row,reason='用户已请求停止。'){
    if(row.step==='done')return;
    if(row.step==='waiting'){
      settled(row,'cancelled',reason,'UNSENT',null,null,true);return;
    }
    if(!row.terminate){
      db.prepare('UPDATE node_jobs SET terminate=1,changed=? WHERE id=?').run(Date.now(),row.id);
      transition(row,network.clients.has(row.device)?'stopping':'interrupted',reason+' 等待原作业确认退出，暂不释放占用。');
      N.audit(db,actor,row.scope,row.device,'job-stop',{id:row.id,reason});
    }
  }
  function poll(row,s,force=false){
    if(!s||!s.metrics||s.id!==row.device||row.step==='done')return false;
    const now=Date.now();
    if(!force&&(lastAsk.get(row.id)||0)>now-2950)return false;
    network.assertCurrent(s);
    const cmd=row.terminate?'abort':row.step==='committed'?'watch':'query';
    if(!network.send(s,cmd,ref(row)))return false;
    lastAsk.set(row.id,now);return true;
  }
  function begin(row,now){
    const p=plans.planOf(row);
    const reason=reasonFor(row,p);
    if(reason){cancel(row,reason);return;}
    if(R.controlMode(db,row.scope)==='paused'){
      transition(row,'queued','暂停新增派发，等待恢复。');return;
    }
    plans.validate(request,row,p);
    const pending=[];
    const selection=plans.select(request,row.scope,p,now,(node,adapter)=>pending.push({node,adapter}));
    if(!selection.entry){
      transition(row,'queued',selection.reason,{candidates:selection.trace});
      return pending.length?{pending}:undefined;
    }
    const opt=p.options[selection.index],s=network.clients.get(opt.node),lease=randomUUID();
    network.assertCurrent(s);
    const task={id:row.id,lease,target:opt.node,policy:opt.policy,binding:p.binding,root:p.root,adapter:p.adapter,
      mode:p.workspace,baseline:p.baseline,files:p.files,write:p.write,work:p.work,timeout:opt.timeout,access:opt.access,
      identity:opt.identity,expires:Math.min(p.deadline,opt.expires)};
    if(opt.roleSelected){
      task.roleModel=opt.model;task.roleTerms=opt.terms;
      if(opt.terms==='paid')task.upperCents=opt.cents;
    }
    P.inspect(task,s.info,s.id,now);
    const stamp=P.seal(task);
    capacity.reserve(request,row.scope,{...selection.entry,id:row.id,kind:'execution',task:p.task,difficulty:p.difficulty,
      critical:p.critical,strict:p.critical,deadline:p.deadline,route:selection.trace,reason:selection.reason},now);
    ensure(db.prepare(`UPDATE node_jobs SET device=?,epoch=?,lease=?,stamp=?,step='offered',granted=?,changed=?
      WHERE id=? AND step='waiting'`).run(s.id,s.epoch,lease,stamp,now,now,row.id).changes===1);
    R.event(db,row.id,'node-selected',{device:s.id,name:opt.name,epoch:s.epoch,reason:selection.reason,trace:selection.trace,stamp},now);
    transition({...row,device:s.id},'queued','已预留资源，等待设备核对清单。');
    N.audit(db,actor,row.scope,s.id,'job-offered',{id:row.id,stamp,epoch:s.epoch},'hub',now);
    return {s,task,stamp};
  }
  function advance(row,now){
    if(row.step==='waiting'){
      let offer;
      try{
        offer=store.write(()=>begin(row,now));
      }catch(e){
        if(!e.expose)throw e;
        store.write(()=>{
          if(e.code==='BUDGET')transition(row,'queued',e.message);
          else cancel(row,'派发条件已更新，请重新核对。');
        });
      }
      if(offer?.pending){
        // Only waiting, approved jobs can wake their exact adapter. The next
        // dispatch tick rechecks version, baseline, policy and the sealed plan.
        for(const {node,adapter} of offer.pending){
          const s=network.clients.get(node);
          if(!s||s.probe||s.nextJobProbe>Date.now())continue;
          s.nextJobProbe=Date.now()+5000;
          store.remoteProbes.catalog(actor,node,adapter).catch(()=>{});
        }
      }else if(offer){
        const {s,task,stamp}=offer;
        if(network.send(s,'offer',{task,stamp}))lastAsk.set(row.id,now);
        else store.write(()=>settled(job(row.id),'failed','尚未发送，连接已关闭。','UNSENT',null,null,true));
      }
    }else{
      if(!row.terminate){
        let reason;
        try{
          const plan=plans.planOf(row);
          reason=reasonFor(row,plan);
          if(!reason)plans.validate(request,row,plan);
        }catch{reason='任务、依赖或授权已变化。';}
        if(reason){
          store.write(()=>cancel(row,reason));row=job(row.id);
          poll(row,network.clients.get(row.device),true);return;
        }
      }
      poll(row,network.clients.get(row.device));
    }
  }
  function pulse(now=Date.now(),force=false){
    if(!force&&now-lastPulse<900)return;
    lastPulse=now;
    for(const row of matching.sort(live(),now))advance(row,now);
  }
  function reconcile(s){
    for(const row of live(' AND j.device=?',[s.id]))poll(row,s);
  }
  function changed(id,key){
    for(const row of live(' AND j.device=?'+(key?' AND j.scope=?':''),key?[id,key]:[id])){
      store.write(()=>cancel(row,'设备权限已变化。'));
      poll(job(row.id),network.clients.get(id),true);
    }
  }
  function lost(id,epoch,reason){
    store.write(()=>{
      for(const row of live(' AND j.device=? AND j.epoch=?',[id,epoch])){
        lastAsk.delete(row.id);
        transition(row,'interrupted','设备离线，原进程可能仍在运行。核实前禁止重派。',{epoch,cause:reason});
      }
    });
  }
  function logs(row,m){
    ensure(Array.isArray(m.logs)&&m.logs.length<=64);
    let previous=0;
    for(const item of m.logs){
      object(item,['id','seq','text','at']);
      uuid(item.id);integer(item.at);integer(item.seq,previous+1,m.seq);
      previous=item.seq;F.safeText(string(item.text,240));
      const digest=P.seal(item);
      const old=db.prepare('SELECT * FROM node_job_events WHERE run_id=? AND seq=?').get(row.id,item.seq);
      if(old){ensure(old.digest===digest);continue;}
      ensure(item.seq>row.seq);
      db.prepare('INSERT INTO node_job_events VALUES(?,?,?,?,?)').run(item.id,row.id,item.seq,digest,item.at);
      R.event(db,row.id,'node-log',{device:row.device,note:item.text,seq:item.seq,ref:item.id,time:item.at});
    }
  }
  function complete(row,p,m){
    ensure(ended(m.state)&&m.pid===null);
    if(m.state==='success'&&!row.terminate&&row.step==='committed'){
      ensure(m.receipt&&P.seal(m.receipt)===m.digest);
      let result;
      try{result=proofs.capture(store,row,p,m.receipt,Date.now());}
      catch(e){
        if(!e.expose)throw e;
        settled(row,'failed','节点已报告结束，但回执或证据与清单不符。保留审计，不准自动迁移。','BAD_EVIDENCE',null,null,false,false);
        return;
      }
      R.event(db,row.id,'artifact',{...result,device:row.device,simulated:false});
      settled(row,'succeeded','主控已按基准复核文件与结果，等待用户验收。','OK',result.receipt,m.receipt.stats);
      return;
    }
    const late=m.state==='success',cancelled=m.state==='cancelled'||row.terminate;
    const code=late?'STOP_RACE':m.reason||'REJECTED';
    const note=late?'停止请求与交付交错，结果不采纳，请核对副本。':statusText[code]||require('./cli.cjs').messages[code]||'执行未成功，请查阅设备审计。';
    settled(row,cancelled?'cancelled':'failed',note,code,null,null,row.step==='offered'||m.state==='refused',!late&&code!=='RESTART_EXITED');
  }
  function report(s,m){
    const row=job(m.id);
    ensure(row&&row.device===s.id&&row.lease===uuid(m.lease)&&row.stamp===W.checksum(m.stamp),'执行归属不匹配。');
    if(row.step==='done')return;
    if(m.type==='job-missing'){
      object(m,envelope);
      if(row.step==='offered')settled(row,'failed','设备未收到准备包，主控未发送启动指令。','NOT_PREPARED',null,null,true);
      else transition(row,'interrupted','原作业记录缺失，无法证明旧进程退出，禁止重派。');
      return;
    }
    object(m,[...envelope,'state','seq','pid','logs','reason','digest','receipt']);
    choice(m.state,[...outcomes,'preparing','running','stopping','uncertain']);
    integer(m.seq,1);if(m.pid!==null)integer(m.pid,1,2147483647);
    if(m.seq<row.seq)return;
    ensure(/^[A-Z_]{0,36}$/.test(string(m.reason,36,true)));
    if(m.state!=='success')ensure(m.receipt===null&&m.digest===null);
    if(row.step==='offered')ensure(['preparing','refused','cancelled'].includes(m.state));
    // Transport epochs change when reconnecting. A persisted job record at
    // the same sequence number must stay byte-for-byte identical.
    const {session,epoch,...payload}=m,digest=P.seal(payload);
    if(m.seq===row.seq)ensure(row.report_hash===digest,'设备回执序号发生冲突。');
    if(m.state==='preparing')ensure(m.seq===1&&m.pid===null&&!m.logs.length);
    if(row.report_state==='stopping')ensure(m.state!=='running'&&m.state!=='success');
    if(row.report_state==='uncertain')ensure(['failed','uncertain'].includes(m.state));
    if(['stopping','running','uncertain'].includes(row.report_state))ensure(m.state!=='refused');
    const p=plans.planOf(row);
    if(row.epoch!==s.epoch)R.event(db,row.id,'node-reconciled',{from:row.epoch,to:s.epoch,state:m.state,seq:m.seq});
    if(m.seq===row.seq&&row.epoch===s.epoch&&m.state!=='preparing'&&
      db.prepare('SELECT status FROM runs WHERE id=?').get(row.id).status!=='interrupted')return;
    logs(row,m);
    db.prepare('UPDATE node_jobs SET epoch=?,seq=?,pid=?,changed=?,report_hash=?,report_state=? WHERE id=?')
      .run(s.epoch,m.seq,m.pid,Date.now(),digest,m.state,row.id);
    if(!row.terminate){
      let reason=reasonFor(row,p);
      if(!reason)try{plans.validate(request,row,p);}catch{reason='派工条件已变化。';}
      if(reason){cancel(row,reason);row.terminate=1;}
    }
    if(ended(m.state)){complete(row,p,m);return;}
    if(m.state==='uncertain'){
      transition(row,'interrupted','节点尚不能确认原进程，暂停重新委派。');return;
    }
    if(row.terminate||m.state==='stopping'){
      transition(row,'stopping','正在核对执行端退出状态。');
      return row.terminate&&m.state!=='stopping'?'abort':null;
    }
    if(m.state==='preparing'){
      if(row.step==='offered'){
        db.prepare("UPDATE node_jobs SET step='committed' WHERE id=?").run(row.id);
        R.event(db,row.id,'node-commit',{device:s.id,epoch:s.epoch,proof:row.proof});
      }
      return 'start';
    }
    transition(row,'running','设备正在处理授权副本。',{pid:m.pid,epoch:s.epoch});
  }
  function message(s,m){
    if(!['job','job-missing'].includes(m.type))return false;
    network.assertCurrent(s);
    const reply=store.write(()=>report(s,m));
    if(reply)network.send(s,reply,ref(m));
    return true;
  }
  function control(key,mode,project=false){
    if(mode==='open'||mode==='paused'&&!project)return;
    for(const row of live(' AND j.scope=?',[key])){
      if(mode==='paused'&&row.step==='waiting')continue;
      store.write(()=>cancel(row,mode==='stopped'?'项目已紧急停止。':'暂停整个项目，已请求停止远端作业。'));
      poll(job(row.id),network.clients.get(row.device),true);
    }
  }
  function command(req,r){
    const {body:b}=req;
    object(b,['action']);choice(b.action,['cancel','reconcile']);
    const row=job(r.id);
    ensure(row.scope===R.scope(req.actor,R.scopeOf(r)));
    if(row.step==='done')return R.record(r);
    if(b.action==='cancel')store.write(()=>cancel(row));
    poll(job(r.id),network.clients.get(row.device),true);
    return R.record(R.run(db,req.actor,r.id));
  }
  async function preparePlan(req,key,preview){
    const checked=new Set();
    for(;;){
      try{return preview?plans.preview(req,key):plans.enqueue(req,key);}
      catch(e){
        if(e.code!=='NODE_COLD')throw e;
        const {node,adapter}=e.details;
        if(checked.has(node)||checked.size>=12)throw e;
        checked.add(node);
        // The planning transaction has exited. Rebuild it after the probe so
        // concurrent revocation, team changes and stale proofs still fail.
        await store.remoteProbes.catalog(req.actor,node,adapter);
        if(!enabled()||!settings.active?.(req.session))reject(403,'LOGIN','请在主控重新登录。');
      }
    }
  }
  async function route(req,key,path){
    const {method,body:b}=req;
    if(method==='POST'&&['/nodes/jobs/preview','/nodes/jobs'].includes(path)){
      if(!enabled())reject(403,'DISPATCH_OFF','主控未开启节点派工。');
      if(path.endsWith('/preview'))return preparePlan(req,key,true);
      const item=await preparePlan(req,key,false);
      pulse(Date.now(),true);
      return R.record(R.run(db,actor,item.id));
    }
    if(method==='GET'&&path==='/nodes/jobs'){
      const id=req.url.searchParams.get('id');
      const rows=db.prepare('SELECT * FROM node_jobs WHERE scope=?'+(id?' AND id=?':'')+' ORDER BY rowid DESC LIMIT 120')
        .all(key,...id?[uuid(id)]:[]);
      return {enabled:enabled(),items:rows.map(x=>{
        const p=plans.planOf(x),r=R.record(R.run(db,actor,x.id),false);
        return {...r,deadline:x.deadline,needsStop:!!x.terminate,proof:x.proof,plan:id?plans.view(p):undefined,
          retryable:!!x.confirmed&&['failed','cancelled'].includes(r.status),options:p.options.map(n=>({node:n.node,name:n.name}))};
      })};
    }
    if(method==='POST'&&path==='/nodes/jobs/stop-proof'){
      object(b,[...R.names,'id','proof','confirmed']);ensure(b.confirmed===true);
      return store.write(()=>{
        const row=job(b.id);
        ensure(row?.scope===key&&row.terminate&&row.step!=='done');
        const device=N.scoped(db,actor,row.device);
        const detail=proofs.validateStop(b.proof,device,row);
        R.event(db,row.id,'node-stop-proof',{device:row.device,digest:P.seal(detail),at:detail.at,result:detail.state});
        settled(row,'cancelled','已核对本机终止证明，未采纳离线产物。','OFFLINE_EXIT',null,null,row.step==='offered',detail.state!=='success');
        return {confirmed:true,hadResult:detail.state==='success'};
      });
    }
    if(method==='GET'&&path==='/nodes/jobs/receipt'){
      const row=job(req.url.searchParams.get('id'));ensure(row?.scope===key);
      const data=proofs.proof(store,row);
      store.write(()=>N.audit(db,actor,key,row.device,'export',{id:row.id,receipt:row.receipt}));
      return {id:row.id,digest:row.receipt,receipt:data};
    }
    reject(404,'JOB','未找到设备作业。');
  }
  store.write(()=>{
    for(const r of live()){
      if(r.device)transition(r,'interrupted','主控已重启，等待同一身份核对作业。');
      if(!enabled())cancel(r,'已关闭远端派工。');
    }
  });
  return {route,message,control,pulse,changed,reconcile,lost,command,enabled};
}
module.exports={create};
