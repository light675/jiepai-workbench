'use strict';
const {randomUUID}=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {ensure,reject,choice,object,string}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const {owner,role,project}=require('./actors.cjs');
const {controlMode,names}=require('./records.cjs');
const {push}=require('./stream.cjs');
const T=require('./teams.cjs'),Chat=require('./conversations.cjs'),Brain=require('./crew-brain.cjs');
const Peer=require('./crew-peer.cjs'),CLI=require('./cli.cjs');
const Checks=require('./crew-check.cjs');
const Intake=require('./intake.cjs');
const Work=require('./direct-work.cjs');
const Feedback=require('./crew-feedback.cjs');
const Watch=require('./crew-watch.cjs');
const Effort=require('./crew-effort.cjs');
const {safeText}=require('./workbox.cjs');
const terminal=new Set(['failed','interrupted','stopped','done']);
const chooseScope=fields=>Object.fromEntries(names.map(k=>[k,fields[k]]));
const waitMs=300000;
function readable(e,phase='处理本轮请求'){
  if(e?.expose&&typeof e.message==='string'&&e.message!=='请求参数无效。'){
    try{return safeText(e.message).slice(0,300);}catch{/* Never forward private diagnostics. */}
  }
  if(Object.hasOwn(CLI.messages,e?.reason))return CLI.messages[e.reason];
  const code=e?.cause?.code||e?.code;
  if(['ENOTFOUND','EAI_AGAIN'].includes(code))return phase+'时无法解析域名，请核对 DNS。';
  if(['ECONNRESET','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH'].includes(code))return phase+'时连接失败，请核对服务与网络。';
  if(e?.name==='TimeoutError'||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT'].includes(code))return phase+'超时。';
  if(e?.name==='SyntaxError')return phase+'时无法解析返回数据。';
  if(code==='ERR_SQLITE_ERROR')return phase+'时数据库操作失败。';
  if(e?.expose)return phase+'时参数校验失败，请核对操作与任务编号。';
  return phase+'失败，未确认本轮结果。请核对工作端和任务记录。';
}
const transient=(e,msg)=>Object.assign(Error(msg),{expose:true,reason:e});
function create({store,local,calls,flags,stream,globalTeam,studio,search=Brain.research}){
  const {db}=store;
  const gt=()=>globalTeam||require('./global-team.cjs');
  const panel=()=>studio||require('./studio.cjs');
  const write=fn=>db.isTransaction?fn():store.write(fn);
  const now=()=>Date.now(),active=new Map(),wake=new Map();
  const peer=store.network?Peer.hub(store.network):null;
  const briefings=new Map();
  let closed=false,lastPulse=0,lastReport=0;
  const find=id=>db.prepare('SELECT * FROM crew_jobs WHERE id=?').get(id);
  const projectFor=key=>db.prepare('SELECT * FROM crew_projects WHERE scope=?').get(key);
  const memberMode=(key,id)=>db.prepare('SELECT mode FROM crew_members WHERE scope=? AND member=?').get(key,id)?.mode||'open';
  const makeReq=p=>({actor:{owner:p.owner,source:p.source},body:JSON.parse(p.identity),store,local,calls,flags,method:'POST'});
  const mode=key=>{
    const p=projectFor(key);
    if(p&&db.prepare("SELECT 1 FROM project_guards WHERE owner=? AND source=? AND mode='stopped'").get(p.owner,p.source))return 'stopped';
    return controlMode(db,key);
  };
  const touch=(key,id,state)=>push(db,key,'crew',id,{state});
  const receipt=(key,id)=>!!db.prepare('INSERT OR IGNORE INTO crew_receipts(scope,id,at) VALUES(?,?,?)').run(key,id,now()).changes;
  const allowed=(req,key,member)=>gt().chatAllowed(req,key,member)===true;
  const readiness=(req,key)=>Feedback.readiness(req,key,{gt:gt(),flags,allowed,memberMode,mode,remote:!!peer});
  const permits=(j,action)=>gt().allows?.(db,j.scope,j.member,action,Work.active(j.directive))!==false;
  const coordination=require('./crew-coordination.cjs').create({db,now,projectFor,mode,memberMode,allowed,find,schedule,touch,dirty});
  const interactive=j=>!!j&&!!db.prepare("SELECT 1 FROM crew_receipts WHERE scope=? AND id=?").get(j.scope,'pty/'+j.id);
  const terminals=require('./role-sessions.cjs').create({store,local,enabled:!flags.simulate&&(!!peer||flags.real),
    changed:(key,id,state)=>{if(!closed)write(()=>touch(key,id,state));},
    authorize:r=>{
      ensure(mode(r.key)==='open'&&memberMode(r.key,r.member)==='open'&&allowed(r.req,r.key,r.member));
      if(r.work){
        const fresh=Work.forJob(r.req,r.workJob);
        ensure(fresh&&fresh.identity===r.workspace.identity&&fresh.challenge===r.workspace.challenge&&
          projectFor(r.key)?.revision===r.workJob.revision,'工程或授权已变更，请重开终端。');
      }
    },
    context:terminalContext,onEvent:terminalEvent});
  function record(key,event){
    const out=panel().record(store,key,event);
    if(out?.ok!==true)reject(409,'PROJECT_CHANGED',out?.reason||'项目尚未连接或已变更，未写入。');
    return out;
  }
  function post(req,key,member,channel,text,taskId='',ref='',purpose='chat'){
    const msg={...chooseScope(req.body),channel,id:randomUUID(),taskId,impact:false,text:Brain.clean(text)};
    if(ref)msg.ref=ref;
    return Chat.send({...req,body:msg},key,{member,purpose}).id;
  }
  function transition(job,state,reason='',result=null){
    if(closed||terminal.has(job.state))return;
    const at=now();
    db.prepare("UPDATE crew_jobs SET state=?,reason=?,ended=?,result=COALESCE(?,result),started=CASE WHEN ?='running' THEN ? ELSE started END WHERE id=?")
      .run(state,reason,terminal.has(state)?at:null,result,state,at,job.id);
    if(terminal.has(state))wake.delete(job.id);
    if(job.state!==state||job.reason!==reason)touch(job.scope,job.id,state);
  }
  function schedule(key,{root,parent=null,member,channel,message,taskId='',directive='discuss',identity='',depth=0,grant='',tty=false}){
    const p=projectFor(key),id=randomUUID();
    if(!p||mode(key)==='stopped'||memberMode(key,member)==='stopped')return null;
    // Discussion loops stay bounded. A confirmed work cycle has its own
    // durable identity and is never cut short by unrelated chat activity.
    const work=Work.active(directive)&&(grant||parent&&Work.jobStamp(db,key,parent));
    if(!work&&(depth>6||db.prepare('SELECT COUNT(*) n FROM crew_jobs WHERE scope=? AND root=?').get(key,root).n>=24))return null;
    const fingerprint=hash(stable([member,taskId,identity||message,directive]));
    const state=mode(key)==='paused'||memberMode(key,member)==='paused'?'paused':'queued';
    const put=db.prepare('INSERT OR IGNORE INTO crew_jobs(id,scope,root,parent,message,channel,member,task_id,depth,fingerprint,directive,revision,state,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id,key,root,parent,message,channel,member,taskId,depth,fingerprint,directive,p.revision,state,now());
    if(!put.changes)return null;
    Work.bind(db,key,id,directive,parent,grant);
    const continuation=work&&identity.startsWith('coordinate/')&&terminals.view(key).available;
    if(tty||continuation||parent&&interactive({scope:key,id:parent})&&directive!=='failure-review')receipt(key,'pty/'+id);
    touch(key,id,state);
    return id;
  }
  function stopJob(job,target,reason){
    const handle=active.get(job.id);
    if(handle){
      handle.target=target;handle.reason=reason;
      transition(job,'stopping',reason);
      handle.controller.abort();
    }else transition(job,target,reason);
  }
  function unfinished(key){
    return db.prepare("SELECT * FROM crew_jobs WHERE scope=? AND state IN ('queued','waiting','running','paused','stopping')").all(key);
  }
  function control(key,next,person=''){
    if(closed||!projectFor(key))return;
    if(!person&&next!=='open')briefings.delete(key);
    if(person&&next!=='open'){
      const round=briefings.get(key);
      if(round?.entries.has(person))round.entries.set(person,
        {state:'waiting',reason:'等待成员恢复',attempted:false});
    }
    if(next!=='open')terminals.stop(key,person);
    write(()=>{
      if(!person&&next==='stopped')db.prepare("UPDATE crew_projects SET directive='discuss',revision=revision+1 WHERE scope=?").run(key);
      for(const job of unfinished(key)){
        if(person&&job.member!==person)continue;
        if(next==='open'){
          if(mode(key)!=='open'||memberMode(key,job.member)!=='open')continue;
          if(job.state==='paused')transition(job,'queued','已恢复，等待重新派发。');
          const h=active.get(job.id);if(h?.target==='paused')h.target='queued';
        }else if(next==='stopped'||job.state!=='stopping'){
          stopJob(job,next,next==='paused'?'已暂停。恢复时从最近一轮重新开始。':'用户终止了本轮工作。');
        }
      }
      touch(key,person||'project',next);
    });
  }
  function send(req,key){
    return write(()=>{
      const {body,actor}=req;
      const {workChallenge,...message}=body;
      const {id,seq}=Chat.send({...req,body:message},key);
      const mark='send/'+id;
      if(!receipt(key,mark))return {id,seq,duplicate:true};
      const to=Chat.room(db,key,body.channel,actor,true),targets=Brain.targets(db,key,to,body);
      if(!targets.length)return {id,seq,scheduled:0,notice:'已记录群消息。点名需要答复的成员即可。'};
      if(flags.simulate||(!peer&&!flags.real))return {id,seq,scheduled:0,notice:'已记录，当前工作区未启用真实调用。'};
      const {lead,team}=T.roster(db,key);
      const prompt=targets.length===1&&targets[0]===lead?
        Brain.command(body.text.trim().replace(/^@[^\s，,：:]+[\s，,：:]+/u,'')):null;
      if(prompt&&prompt!=='discuss'&&unfinished(key).some(Intake.analysis))
        reject(409,'INTAKE_BUSY','工程分析尚未结束。秘书登记待办后，请重新发送开工指令。');
      const directive=prompt||'discuss',scope=chooseScope(body),at=now();
      if(workChallenge!==undefined)ensure(Work.active(directive),'请在总设计师对话中发出明确的开工指令。');
      const grant=Work.active(directive)?Work.authorize(req,key,workChallenge):'';
      db.prepare("INSERT OR IGNORE INTO crew_projects(scope,owner,source,identity,directive,revision,next_report,updated) VALUES(?,?,?,?,'discuss',1,?,?)")
        .run(key,actor.owner,actor.source,stable(scope),at+waitMs,at);
      const p=projectFor(key);
      ensure(p.owner===actor.owner&&p.source===actor.source&&p.identity===stable(scope));
      if(mode(key)==='stopped')return {id,seq,scheduled:0,notice:'项目已终止。请先恢复，再下达新指令。'};
      const checks=readiness(req,key).readiness;
      const candidates=targets.filter(member=>team.enabled&&allowed(req,key,member)&&
        (checks[member]?.ready||['PAUSED','OFFLINE'].includes(checks[member]?.code)));
      const blocked=targets.filter(id=>!candidates.includes(id));
      const why=blocked.map(id=>checks[id]?.message).find(Boolean)||'请检查团队与角色设置。';
      if(!candidates.length)return {id,seq,scheduled:0,notice:'已保存，未调用模型。'+why};
      if(prompt&&candidates.includes(lead)){
        db.prepare("UPDATE crew_projects SET directive=?,revision=revision+1,updated=? WHERE scope=?").run(prompt,at,key);
        for(const job of unfinished(key)){
          if(job.directive!=='discuss'||job.member===lead)stopJob(job,'stopped','总设计师收到更新的用户指令。');
        }
      }
      let scheduled=0;
      for(const member of candidates){
        let capable=terminals.view(key).available;
        if(capable&&peer){
          try{capable=!!Peer.remoteChoice(req,key,member,gt()).s.crewTerminal;}
          catch{/* Recheck the selected worker when it reconnects. */}
        }
        const tty=capable&&(!!grant||directive==='discuss'&&
          (to.kind==='direct'||!!terminals.current(key,member)));
        if(schedule(key,{root:id,member,channel:to.id,message:id,taskId:body.taskId||'',directive,grant,tty}))scheduled++;
      }
      const pending=candidates.map(id=>checks[id]).find(x=>!x.ready);
      const notice=!scheduled?'已保存，未能排队。请核对本轮状态后再发送。':
        scheduled<targets.length?'已交给 '+scheduled+' 位成员，部分成员未收到。'+why:
        pending?pending.message:
        grant?'已按角色选择的 CLI 排队，允许读写授权工程并运行命令。':
        Work.active(directive)?'工程未授权，本轮仅生成候选方案。请在总设计师对话点击「开始执行」授权工程。':
        body.attachments?.length||body.files?.length?'已记录附件，本次自动答复仅使用文字。':
        mode(key)==='paused'?'已加入暂停队列。':'';
      return {id,seq,scheduled,notice,directive};
    });
  }
  function list(key,req){
    req={...req,local:req.local||local};
    const p=projectFor(key);
    const members=Object.fromEntries(db.prepare('SELECT member,mode FROM crew_members WHERE scope=?').all(key).map(v=>[v.member,v.mode]));
    const jobs=db.prepare("SELECT j.id,j.message AS messageId,j.channel,j.member,j.state,j.reason,j.revision,j.created AS at,j.started AS startedAt,j.ended AS endedAt,j.task_id AS taskId,j.model,j.node,j.result,j.directive,substr(m.body,1,100) AS text FROM crew_jobs j JOIN messages m ON m.scope=j.scope AND m.id=j.message WHERE j.scope=? ORDER BY j.created DESC,j.rowid DESC LIMIT 120")
      .all(key);
    for(const job of jobs){
      if(job.state==='running')job.preview=active.get(job.id)?.preview||'';
      if(job.revision<p?.revision)job.historical=true;
      if(['failed','interrupted'].includes(job.state)&&job.revision<p?.revision){
        const at=new Date((job.endedAt||job.at)+28800000).toISOString().slice(5,16).replace('T',' ');
        job.reason='历史记录 · '+at+'（北京时间） · '+job.reason;
      }
      delete job.revision;
    }
    const direct=db.prepare("SELECT substr(id,10,36) job FROM crew_receipts WHERE scope=? AND id GLOB 'work/job/*'").all(key);
    const stamps=new Set(direct.map(x=>x.job));
    for(const job of jobs)if(stamps.has(job.id)){
      job.direct=true;
      if(!job.historical&&['queued','waiting','running'].includes(job.state)&&interactive({scope:key,id:job.id}))
        job.interactive=true;
    }
    Effort.history(db,key,jobs);
    coordination.decorate(key,jobs);
    const terminal=terminals.view(key),round=briefings.get(key);
    if(round&&round.job.revision===p?.revision)terminal.briefing=briefingView(key,round);
    return {mode:mode(key),members,directive:p?.directive||'discuss',jobs,terminal,resumeFrom:coordination.resumeFrom(req,key),...readiness(req,key),work:Work.view(req,key),...Intake.snapshot(store,key)};
  }
  function route(req,part){
    req={...req,local:req.local||local};
    owner(req.actor);const {key}=project(req);
    if(req.method==='GET'&&part==='/crew')return list(key,req);
    if(req.method==='POST'&&part==='/crew/terminal')return openTerminal(req,key);
    if(req.method==='POST'&&part==='/crew/resume'){
      object(req.body,[...names,'job','workChallenge']);
      ensure(!flags.simulate&&(!!peer||flags.real),'当前工作区未启用真实执行。');
      write(()=>coordination.resume(req,key));
      return list(key,req);
    }
    if(req.method==='POST'&&part==='/crew/effort'){
      object(req.body,[...names,'member','model','channel','value','expected']);
      write(()=>{
        Effort.change(req,key,gt());
        touch(key,req.body.member,'effort');
      });
      return list(key,req);
    }
    if(req.method==='POST'&&store.version>=12&&part==='/crew/work'){
      if(req.body.enabled)ensure(!flags.simulate&&(!!peer||flags.real),'当前工作区未启用真实执行。');
      return Work.change(req,key).then(()=>{briefings.delete(key);terminals.stop(key);return list(key,req);});
    }
    if(req.method==='POST'&&store.version>=12&&part==='/crew/analyze'){
      write(()=>Intake.start(req,key,{room,allowed,mode,memberMode,schedule,unfinished,enabled:!flags.simulate&&(!!peer||flags.real)}));
      return list(key,req);
    }
    if(req.method==='POST'&&store.version>=12&&part==='/crew/accept'){
      write(()=>Intake.accept(req,key,record));
      return list(key,req);
    }
    if(req.method==='POST'&&part==='/crew/messages')return send(req,key);
    if(req.method==='POST'&&part==='/crew/control'){
      const f=req.body;
      object(f,[...names,'member','mode']);
      const who=choice(f.member,T.roster(db,key).ids),next=choice(f.mode,['open','paused','stopped']);
      write(()=>{
        db.prepare('INSERT INTO crew_members(scope,member,mode) VALUES(?,?,?) ON CONFLICT(scope,member) DO UPDATE SET mode=excluded.mode')
           .run(key,who,next);
        control(key,next,who);
      });
      return list(key,req);
    }
    reject(404,'CREW_ROUTE','会话操作不可用。');
  }
  function changed(key,event){
    if(closed)return;
    write(()=>{
      let p=projectFor(key);
      if(!p&&T.studio(db,key)){
        const at=now();
        db.prepare("INSERT OR IGNORE INTO crew_projects(scope,owner,source,identity,directive,revision,next_report,updated) SELECT scope,owner,source,identity,'discuss',1,?,? FROM studio_projects WHERE scope=?")
          .run(at+waitMs,at,key);
        p=projectFor(key);
      }
      if(!p)return;
      if(!receipt(key,'change/'+string(event.id)))return;
      const req=makeReq(p),roster=T.roster(db,key);
      const editAt=db.prepare('SELECT at FROM studio_events WHERE scope=? AND id=?').get(key,event.id)?.at;
      const secretary=roster.team.config?.members.find(x=>x.kind==='secretary')?.id||(!roster.team.enabled?'echo':null);
      const where=new Set(event.taskIds||[]),people=new Set([roster.lead]);
      for(const job of unfinished(key)){
        if(where.size&&job.task_id&&!where.has(job.task_id))continue;
        people.add(job.member);
        if(editAt&&job.created>editAt)continue;
        stopJob(job,'stopped','个人项目的任务或目标已更新，旧答案不会覆盖修改。');
      }
      if(where.size)for(const row of db.prepare("SELECT DISTINCT task_id,member FROM crew_jobs WHERE scope=? AND task_id<>''").all(key))
        if(where.has(row.task_id)&&roster.ids.includes(row.member))people.add(row.member);
      if(!secretary||!roster.ids.includes(secretary))return;
      let summary='请核对最新项目说明。';
      try{summary=Brain.clean(event.text||summary,4000).slice(0,1200);}catch{/* Omit private paths from the notice. */}
      const text='项目秘书 · 用户已更新项目。'+summary;
      for(const person of people){
        if(person===secretary||!roster.ids.includes(person))continue;
        const channel=room(key,[secretary,person],'秘书协调 · '+role(db,key,person).name);
        post(req,key,secretary,channel,text);
      }
      post(req,key,secretary,'team',text);
    });
  }
  function room(key,who,title){
    const ids=[...new Set(who)].sort(),audience=stable(ids),kind=ids.length>2?'discussion':'pair';
    ensure(ids.length>=2&&ids.every(v=>T.roster(db,key).ids.includes(v)));
    const label=Brain.clean(title||'成员讨论',100);
    const old=db.prepare("SELECT id FROM conversation_topics WHERE scope=? AND kind=? AND audience=? AND label=? AND archived_at IS NULL ORDER BY rowid DESC LIMIT 1")
      .get(key,kind,audience,label);
    if(old)return old.id;
    const id=randomUUID();
    db.prepare("INSERT INTO conversation_topics(id,scope,label,kind,audience,created_at) VALUES(?,?,?,?,?,?)")
      .run(id,key,label,kind,audience,now());
    push(db,key,'topic',id,{kind});return id;
  }
  function invite(req,j,action,taskId,directive){
    const key=j.scope,main=T.roster(db,key),text=Brain.clean(action.text,3000);
    const selected=action.to||[];
    ensure(Array.isArray(selected)&&selected.length>0&&selected.length<=main.ids.length,'请指定当前项目团队的成员。');
    const names=new Map();
    for(const id of main.ids){
      const r=role(db,key,id);
      for(const ref of [r.name,r.role,r.kind].filter(Boolean))if(!names.has(ref))names.set(ref,id);
    }
    const others=[...new Set(selected.map(s=>choice(main.ids.includes(s)?s:names.get(s),main.ids)))];
    ensure(!others.includes(j.member),'成员不能给自己重复派工。');
    const fingerprint=hash(stable([j.member,others.slice().sort(),text.replace(/\s/g,''),directive]));
    if(!receipt(key,'invite/'+hash(stable([j.root,taskId,fingerprint]))))return '相同分工已有消息，不重复发送';
    const roomId=room(key,[j.member,...others],action.label||[j.member,...others].map(x=>role(db,key,x).name).join('、').slice(0,95));
    const message=post(req,key,j.member,roomId,text,taskId);
    const paused=[];
    for(const target of others){
      if(!allowed(req,key,target)||!schedule(key,{root:j.root,parent:j.id,member:target,channel:roomId,message,taskId,directive,identity:fingerprint,depth:j.depth+1}))
        paused.push(role(db,key,target).name);
    }
    return paused.length?'已留言，未启动重复、停用或未获准的成员：'+paused.join('、'):'已交给 '+others.map(x=>role(db,key,x).name).join('、');
  }
  function canReplace(j){
    const source=db.prepare('SELECT speaker,body FROM messages WHERE scope=? AND channel=? AND id=?')
      .get(j.scope,j.channel,j.message);
    return Brain.planTurn(j,source);
  }
  function actions(req,j,output,sources,candidate,eventId,planRevision){
    const key=j.scope,m=role(db,key,j.member),lead=T.roster(db,key).lead;
    const enabled=j.directive==='step'||j.directive==='continuous';
    const entries=output.actions||[];
    ensure(Array.isArray(entries),'模型返回的操作格式不符合要求。');
    const receipts=[];
    if(candidate?.staticCheck&&permits(j,'test')){
      const evidence=[candidate.staticCheck,candidate.fixed].filter(Boolean).join('\n');
      const text='候选版本 '+candidate.title+' · '+candidate.digest+'\n'+evidence;
      record(key,{id:candidate.id+'/checks/'+j.id,member:j.member,type:'report',taskId:j.task_id,text});
      receipts.push(evidence.slice(0,410));
    }
    let release=false,logged=false,smoke;
    for(const [n,a] of entries.entries()){
      if(!a||typeof a.type!=='string')continue;
      if(['hire','task','assign','release','windows-test','test','knowledge','search'].includes(a.type)&&!permits(j,a.type)){
        receipts.push('此角色的工具已关闭，未执行 '+a.type);continue;
      }
      if(!enabled&&['assign','task','hire','release','progress','test','windows-test','next','report'].includes(a.type)){
        receipts.push('本轮未开工，未执行 '+a.type);continue;
      }
      const id=eventId||j.id+'/'+n;
      const base={id,member:j.member,type:a.type,taskId:a.taskId||j.task_id};
      const director=lead===j.member&&m.kind==='director'&&m.grants.includes('coordinate');
      if(a.type==='plan'){
        const editor=m.kind==='secretary'||director&&permits(j,'task');
        if(!editor||eventId||!planRevision||a.baseRevision!==planRevision||!canReplace(j)){
          receipts.push('未替换计划。仅总设计师或秘书可根据用户已确定的方案同步。');continue;
        }
        const sync=panel().replacePlan(store,key,{id,member:j.member,...Brain.planFields(a)});
        receipts.push('秘书已同步方案 r'+sync.revision+'，保留 '+sync.retained+' 项，新增 '+sync.added+' 项，归档 '+sync.archived+' 项');
        logged=true;
      }else if(a.type==='ask'){
        receipts.push(invite(req,j,a,base.taskId,'discuss'));
      }else if(a.type==='report'&&enabled){
        const text=Brain.clean(a.text,1000);
        post(req,key,j.member,'team',text,j.task_id);
        record(key,{...base,type:'report',text});
      }else if(a.type==='windows-test'&&enabled&&store.network&&j.task_id&&!smoke){
        object(a,['type','text']);
        smoke={...base,taskId:j.task_id,text:Brain.clean(a.text,500)};
      }else if(a.type==='knowledge'){
        const refs=sources.map(x=>x.title+' '+x.url).join('\n');
        record(key,{...base,title:Brain.clean(a.title,120),text:Brain.clean(a.text,8000)+(refs?'\n\n检索依据\n'+refs:''),
          source:sources[0]?.url||m.name+' 提交，来源待确认'});
        receipts.push('已创建知识库草稿');
      }else if(a.type==='release'&&enabled){
        ensure(!release,'每次回复只允许一份独立版本。');
        const files=Brain.releaseFiles(a.files),text=Brain.clean(a.text||output.summary,4000);
        record(key,{...base,id:j.id,title:Brain.clean(a.title||'工程交付',120),text,phase:a.phase||'执行',files,source:'crew'});
        receipts.push('已归档独立候选版本（'+files.length+' 份文件），待测试和核对');
        release=true;
      }else if(a.type==='task'&&enabled&&director){
        const title=Brain.clean(a.title,120),text=Brain.clean(a.text||title,3000);
        const added=record(key,{...base,taskId:'',title,text,phase:a.phase||'',status:'todo'});
        receipts.push('秘书已登记「'+title+'」');
        if(a.to?.length)receipts.push(invite(req,j,{...a,text},added.taskId,'step'));
      }else if(a.type==='assign'&&enabled&&director){
        const taskId=string(a.taskId,240);
        record(key,{...base,type:'progress',taskId,text:'总设计师分工 · '+Brain.clean(a.text,1000)});
        receipts.push(invite(req,j,a,taskId,'step'));
      }else if(a.type==='progress'&&enabled){
        if(!director&&j.task_id!==base.taskId)continue;
        // Old member turns and automatic summaries remain log-only. Never infer
        // acceptance from the job, stage, title, or a successful CLI exit.
        if(director&&a.status!==undefined){
          const row=db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key);
          const task=row&&JSON.parse(row.project).tasks.find(t=>t.id===a.taskId);
          if(!task||!['done','todo'].includes(a.status)||typeof a.text!=='string'||!a.text.trim()||a.text.length>1600){
            receipts.push('未改变任务状态，请提供准确的 taskId、done 或 todo 以及核对依据。');continue;
          }
          base.status=a.status;
          receipts.push('秘书已核对「'+task.title+'」'+(a.status==='done'?'为已完成':'为待办'));
        }
        if(!base.taskId)continue;
        record(key,{...base,text:Brain.clean(a.text,1600)});logged=true;
      }else if(a.type==='hire'&&director&&enabled){
        const kind=choice(a.kind,['engineer','architect','tester','researcher']);
        const extra=gt().expand(req,key,j.member,kind);
        receipts.push('本项目已加入 '+extra.name);
        if(a.text)receipts.push(invite(req,j,{...a,to:[extra.id]},j.task_id,'step'));
      }else if(a.type==='next'&&director&&j.directive==='continuous'){
        if(Work.jobStamp(db,key,j.id))continue;
        const text=Brain.clean(a.text,1000);
        if(!j.parent||!db.prepare("SELECT 1 FROM crew_jobs WHERE scope=? AND parent=? AND state='done' AND member!=? AND directive='step' LIMIT 1").get(key,j.parent,j.member)||
            unfinished(key).some(x=>x.root===j.root&&x.id!==j.id)){
          receipts.push('仍在等待当前阶段的成员结果');continue;
        }
        if(!receipt(key,'stage/'+j.revision+'/'+hash(text.replace(/\s/g,'')))){
          receipts.push('此阶段已安排，不重复启动');continue;
        }
        const message=post(req,key,j.member,j.channel,'按已确认方案进入下一阶段 · '+text);
        // A new confirmed stage gets its own discussion cycle. Old replies cannot trigger it twice.
        const queued=schedule(key,{root:message,parent:j.id,member:j.member,channel:j.channel,message,
          directive:'continuous',identity:hash(text),depth:0});
        if(queued)receipts.push('已按指令继续下一阶段');
      }
    }
    if(j.directive==='review'&&j.member===lead&&!j.parent){
      const auditor=T.roster(db,key).team.config.members.find(m=>m.kind==='auditor');
      if(auditor&&!db.prepare('SELECT 1 FROM crew_jobs WHERE scope=? AND parent=? AND member=?').get(key,j.id,auditor.id)){
        receipts.push(invite(req,j,{to:[auditor.id],text:'请独立审查本次提交，列出已核对的证据、未核实项和主要风险。总设计师意见仅供参考。\n'+
          Brain.clean(output.summary).slice(0,2000),label:'独立审查'},j.task_id,'review'));
      }else if(!auditor)receipts.push('当前团队没有独立审核员');
    }
    if(!eventId&&enabled&&j.task_id&&!logged&&m.kind!=='director'){
      record(key,{id:j.id+'/update',member:j.member,type:'progress',taskId:j.task_id,
        text:m.name+' · '+Brain.clean(output.summary,4000).slice(0,700)});
    }
    if(smoke){
      record(key,smoke);
      receipts.push('已申请 WindowsSmoke 隔离验证，等待结果');
    }
    return receipts;
  }
  function summarize(req,j){
    if(!j.parent)return;
    const original=find(j.parent);
    if(!original||original.scope!==j.scope||original.state!=='done')return;
    const children=db.prepare('SELECT * FROM crew_jobs WHERE scope=? AND parent=?').all(j.scope,j.parent);
    if(!children.every(x=>terminal.has(x.state)))return;
    const key=j.scope,lead=T.roster(db,key).lead;
    if(original.member!==lead||j.member===lead||!allowed(req,key,lead)||mode(key)!=='open')return;
    // The director only sees what was sent to an exchange the director participated in.
    // No direct member-to-user history is copied into another conversation.
    if(!children.every(x=>Chat.room(db,key,x.channel,{member:lead}).audience.includes(lead)))return;
    if(coordination.collect(req,original,children))return;
    const failed=children.some(x=>x.state==='failed'||x.state==='interrupted');
    if(failed){
      // A failed delegation gets a single text review, never another writable
      // invocation. Never replay an old failure or propagate a superseded grant.
      if(!Work.active(original.directive)||original.revision!==projectFor(key)?.revision||
          dirty(original)||memberMode(key,lead)!=='open'||children.some(x=>x.state==='stopped'))return;
      if(Work.jobStamp(db,key,original.id))Work.forJob(req,original);
    }else if(j.depth>5||!children.some(x=>x.state==='done'))return;
    schedule(key,{root:j.root,parent:j.parent,member:lead,channel:original.channel,message:original.message,
      taskId:original.task_id,directive:failed?'failure-review':original.directive,
      identity:'return/'+original.id,depth:Math.min(6,j.depth+1)});
  }
  function delegated(j){
    if(!j.parent)return '';
    const p=find(j.parent);
    if(!p||p.scope!==j.scope||p.member!==j.member)return '';
    const rows=db.prepare("SELECT j.id,j.channel,j.state,j.member,j.task_id,j.result,j.reason FROM crew_jobs j WHERE j.scope=? AND j.parent=? AND j.member<>? ORDER BY j.created")
      .all(j.scope,j.parent,j.member);
    return rows.flatMap(r=>{
      let visible=false;
      try{visible=Chat.room(db,j.scope,r.channel,{member:j.member}).audience.includes(j.member);}catch{}
      if(!visible)return [];
      const tty=interactive({scope:j.scope,id:r.id});
      const text=db.prepare('SELECT body FROM messages WHERE scope=? AND id=? AND (channel=? OR channel=?) AND speaker=?')
        .get(j.scope,r.result,r.channel,tty?'team':r.channel,r.member)?.body;
      return [{from:r.member,taskId:r.task_id,state:r.state,reply:(text||r.reason).slice(0,Math.max(100,Math.min(1200,Math.floor(10000/rows.length))))}];
    });
  }
  // A check has no write permissions. Its only possible follow-up is one
  // separate correction under the original owner's still-current grant.
  function correctionAllowed(req,j){
    if(j.directive!=='failure-review'||!j.parent)return false;
    const key=j.scope,original=find(j.parent),p=projectFor(key);
    if(!original||original.scope!==key||p?.revision!==j.revision||original.revision!==p.revision||
      original.member!==j.member||T.roster(db,key).lead!==j.member||dirty(original)||
      !Work.active(original.directive)||!Work.jobStamp(db,key,original.id))return false;
    const failed=db.prepare("SELECT * FROM crew_jobs WHERE scope=? AND parent=? AND member<>? AND state<>'done'").all(key,j.parent,j.member);
    const confirmed=db.prepare("SELECT 1 FROM crew_receipts WHERE scope=? AND id=?");
    if(!failed.length||failed.some(x=>x.state!=='failed'||!confirmed.get(key,'correctable/'+x.id)||
      dirty(x)||memberMode(key,x.member)!=='open'||!allowed(req,key,x.member)))return false;
    try{return !!Work.forJob(req,original)&&failed.every(x=>!!Work.forJob(req,x));}catch{return false;}
  }
  function reviewResult(req,j,out){
    const plan=Watch.note(out.repair);
    if(plan&&out.decision==='repair'&&Array.isArray(out.actions)&&!out.actions.length&&correctionAllowed(req,j)){
      const key=j.scope,parent=find(j.parent);
      const id=schedule(key,{root:j.root,parent:parent.id,channel:parent.channel,message:parent.message,taskId:parent.task_id,
        member:parent.member,directive:parent.directive,identity:'correction/'+parent.id,depth:j.depth});
      if(id){
        // The validated plan is kept with its review, never parsed out of prose.
        db.prepare('INSERT INTO crew_receipts(scope,id,at) VALUES(?,?,?)').run(key,'correction/'+id+'/'+plan,now());
        return ['总设计师将先核对已有改动，再按复核方案修正。'];
      }
    }
    return ['成员执行受阻，已停止自动推进。请先核对工程改动。'];
  }
  function complete(req,job,out,sources,candidate,planRevision){
    const j=find(job.id);
    ensure(j?.state==='running','用户或秘书已停止此工作。');
    const key=j.scope,summary=Brain.clean(out.summary);
    if(!receipt(key,'complete/'+j.id))return;
    // Neither intake answers nor failure reviews can reach the action executor.
    const results=j.directive==='failure-review'?reviewResult(req,j,out):
      Intake.analysis(j)?Intake.finish(req,j,out,{schedule,allowed,record}):actions(req,j,out,sources,candidate,undefined,planRevision);
    if(Work.jobStamp(db,key,j.id))results.unshift('工程 CLI 已返回');
    const extra=results.join(' · ').slice(0,480);
    const text=extra?summary.slice(0,3990-extra.length)+'\n\n'+extra:summary;
    const msg=post(req,key,j.member,j.channel,text,j.task_id,j.message,local?.driver?.fixture?'fixture':'model');
    transition(j,'done',extra||'已回复',msg);
    if(j.directive==='continuous'&&Work.jobStamp(db,key,j.id)){
      const status=coordination.decision(req,find(j.id),out);
      if(status)db.prepare('UPDATE crew_jobs SET reason=? WHERE id=?').run(status.slice(0,480),j.id);
    }
    if(!Intake.analysis(j)&&j.directive!=='failure-review')summarize(req,j);
  }
  function dirty(j){
    for(const {k,m} of store.studio?.notices?.values()||[]){
      if(k!==j.scope||j.task_id&&m.taskIds?.length&&!m.taskIds.includes(j.task_id))continue;
      const event=db.prepare("SELECT at FROM studio_events WHERE scope=? AND id=? AND kind='edit'").get(k,m.id);
      if(event&&event.at>=j.created)return true;
    }
    return false;
  }
  function check(j,h){
    if(closed||h.controller.signal.aborted)throw transient('CANCELLED','本轮已经停止。');
    if(Intake.analysis(j))Intake.current(db,j.scope,j.root);
    const global=mode(j.scope),member=memberMode(j.scope,j.member);
    if(global!=='open'||member!=='open'){
      h.target=[global,member].includes('stopped')?'stopped':'paused';
      throw transient('CANCELLED','项目或成员已暂停或终止。');
    }
    if(dirty(j)){
      h.target='stopped';
      throw transient('EDIT','项目刚刚被修改，已停止旧工作。');
    }
    if(flags.simulate||(!peer&&!flags.real))throw transient('DISABLED','工作端未开放真实调用。');
    if(h.verify)h.verify();
  }
  function failure(j,h,error){
    if(closed)return;
    const current=find(j.id);
    if(!current||terminal.has(current.state))return;
    const uncertain=error?.reason==='UNCONFIRMED';
    const wait=error?.waiting&&(!h.sent||error.reason==='BUSY');
    const state=uncertain?'interrupted':h.target||(wait?'waiting':'failed');
    const reason=(uncertain?CLI.messages.UNCONFIRMED:h.reason||readable(error,h.phase))+
      (h.directory&&h.sent&&!wait?' 工程可能已有改动，重试前请核对。':'');
    if(state==='waiting')wake.set(j.id,now()+5000);
    write(()=>{
      transition(current,state,reason);
      if(state==='failed'&&!h.target&&j.directive==='continuous'){
        try{coordination.recover(makeReq(projectFor(j.scope)),find(j.id),h,error,reason);}
        catch{/* Never discard the failure if permissions changed. */}
      }
      if(state==='failed'&&!h.target&&h.correctable&&j.parent&&h.directory)receipt(j.scope,'correctable/'+j.id);
      if((state==='failed'||state==='interrupted')&&!h.target&&j.parent&&
          (Work.active(j.directive)||j.directive==='discuss'&&find(j.parent)?.directive==='continuous')){
        try{summarize(makeReq(projectFor(j.scope)),j);}
        catch{/* A stale team, private channel or grant must not undo the failure. */}
      }
    });
    if(state==='failed'||state==='interrupted'){
      try{
        panel().record(store,j.scope,{id:j.id+'/error',taskId:j.task_id,type:'failure',member:j.member,text:reason});
      }catch{/* Keep the failure visible even if the linked task was deleted. */}
    }
  }
  // Never use transition() to refresh a running reason. It resets started.
  function pendingHint(j){
    const r=terminals.current(j.scope,j.member);
    return r?.pending?.job.id===j.id&&r.hint;
  }
  function progress(j,h,reason){
    if(closed||active.get(j.id)!==h||h.controller.signal.aborted)return;
    reason=pendingHint(j)||reason;
    write(()=>{
      if(db.prepare("UPDATE crew_jobs SET reason=? WHERE id=? AND state='running' AND reason<>?").run(reason,j.id,reason).changes)
        touch(j.scope,j.id,'running');
    });
  }
  async function inspect(j,h,req,input,signal){
    const key=j.scope,team=gt(),lead=T.roster(db,key).lead;
    const valid=()=>{
      signal.throwIfAborted();
      check(j,h);
      ensure(active.get(j.id)===h&&projectFor(key)?.revision===j.revision&&T.roster(db,key).lead===lead&&
        memberMode(key,lead)==='open'&&allowed(req,key,lead)&&Chat.room(db,key,j.channel,{member:lead}).audience.includes(lead));
    };
    valid();
    let result;
    if(peer){
      const r=Peer.remoteChoice(req,key,lead,team);
      const effort=Effort.snapshot(db,key,lead,null,r);
      result=await peer.run(Effort.bind(r,effort),randomUUID(),Effort.instruction(effort,input),signal);
      valid();
      const current=Peer.remoteChoice(req,key,lead,team);
      ensure(current.s===r.s&&current.model===r.model&&r.packet.adapter===current.packet.adapter&&r.packet.policy===current.packet.policy);
    }else{
      const auth=await team.chatAuth(req,key,lead);
      valid();
      ensure(auth.textOnly&&auth.cfg.expiresAt>now()&&team.recheckChat(req,key,auth));
      const effort=Effort.snapshot(db,key,lead,auth),{resource}=effort;
      input=Effort.instruction(effort,input);
      const deadline=Math.min(now()+resource.timeoutSec*1000,auth.cfg.expiresAt);
      result=await Peer.freeAttempt({resource,signal,deadline,current:()=>{valid();return team.recheckChat(req,key,auth);}},async()=>{
        valid();
        ensure(auth.cfg.expiresAt>now()&&team.recheckChat(req,key,auth));
        const dir=fs.mkdtempSync(path.join(store.folder,'crew-'));
        try{
          return await local.driver.start({resource,version:auth.check,dir,input,signal,
            timeoutMs:Math.max(1,deadline-now()),emit:()=>{},onPid:()=>{}}).done;
        }finally{
          try{if(!fs.lstatSync(dir).isSymbolicLink())fs.rmSync(dir,{recursive:true,force:true,maxRetries:2});}catch{}
        }
      });
      valid();
      ensure(team.recheckChat(req,key,auth));
      if(!result.error)require('./role-models.cjs').confirm({...resource,roleSelected:true},result.observedModel);
    }
    if(result.error)throw Object.assign(Error(),{waiting:result.error==='BUSY'});
    safeText(JSON.stringify(result.output));
    return result.output;
  }
  async function openTerminal(req,key){
    object(req.body,[...names,'member','op','id','cols','rows']);
    const member=choice(req.body.member,T.roster(db,key).ids);
    ensure(terminals.view(key).available,'本工作端尚未启用角色终端。');
    if(req.body.op==='close'){
      const r=terminals.access(key,req.body.id);
      ensure(r.member===member);
      if(r.pending)write(()=>stopJob(r.pending.job,'stopped','已结束角色终端。'));
      terminals.stop(key,member);
      return list(key,req);
    }
    ensure(req.body.op==='open'&&!req.body.id);
    const [cols,rows]=require('./role-wire.cjs').size(req.body);
    ensure(mode(key)==='open'&&memberMode(key,member)==='open'&&allowed(req,key,member),'请先配置本角色并恢复工作区。');
    // The scheduler owns startup during a work cycle, even if an older client
    // posts "open" while its snapshot still shows an empty conversation.
    function workOrExisting(){
      const p=projectFor(key),round=briefings.get(key);
      if(['starting','live'].includes(terminals.current(key,member)?.state))return true;
      const jobs=unfinished(key);
      if(jobs.some(j=>j.member===member))return true;
      if(round&&round.job.revision===p?.revision&&round.entries.has(member)){
        const item=round.entries.get(member);
        if(item.state==='starting')return true;
        return prepareMember(key,round,member,item,{cols,rows});
      }
      return jobs.some(j=>j.revision===p?.revision&&['queued','waiting','running'].includes(j.state)&&
        Work.active(j.directive)&&interactive(j)&&Work.jobStamp(db,key,j.id));
    }
    const first=workOrExisting();
    if(first){await first;return list(key,req);}
    const team=gt(),selection=peer?Peer.remoteChoice(req,key,member,team):null;
    const auth=selection?null:await team.chatAuth(req,key,member);
    const verify=()=>{
      if(!selection){ensure(team.recheckChat(req,key,auth));return;}
      const current=Peer.remoteChoice(req,key,member,team);
      ensure(current.s===selection.s&&current.model===selection.model&&current.packet.adapter===selection.packet.adapter&&
        current.packet.policy===selection.packet.policy);
    };
    verify();
    ensure(mode(key)==='open'&&memberMode(key,member)==='open'&&allowed(req,key,member));
    const pending=workOrExisting();
    if(pending){await pending;return list(key,req);}
    const effort=Effort.snapshot(db,key,member,auth,selection);
    const r=terminals.open({req,key,member,auth,choice:selection,effort,verify,cols,rows,initial:true});
    r.initialized=true;
    return list(key,req);
  }
  function terminalContext(r){
    const {req,key,member}=r,j=r.pending?.job,team=gt();
    const roster=T.roster(db,key);
    const data={roleMd:team.roleMd(db,key,member),memberId:member,
      members:roster.team.config.members.map(({id,name,kind})=>({id,name,kind})),
      director:roster.lead,mode:j?.directive||'discuss',work:!!r.pending?.work,
      guidance:'你在自己的交互终端中，直接回复用户即可，无需把终端内容转为 JSON。用节拍消息命令和同伴通信。'+
        '回复同伴或群聊用 reply 发到原会话，之后发 ready。同伴看不到你自己的终端。确需追问才用 ask。'+
        '当前无任务时只熟悉职责，等待用户。任务期间只处理已授权目标。普通问答后发送 ready，工程中用 report 报进度，做完发 finish。'+
        '总设计师验收时按 projectMd 中的任务编号向秘书报告 accepted 和验收依据，收到回执再推进下一阶段。只验收有证据的具体任务。'+
        '总设计师派工后发 ready 等待成员回报，收到后读 context 接续。连续模式下，所有约定目标达成才发 finish。遇到故障检查产物，修复、接手或改派。'};
    if(member===roster.lead||role(db,key,member).kind==='secretary'){
      const row=db.prepare('SELECT revision,json_array_length(project,\'$.tasks\') AS total FROM studio_projects WHERE scope=?').get(key);
      if(row)data.plan={baseRevision:row.revision,total:row.total,
        guidance:'用户确认更换方案后，先用 {"type":"plan-list"} 分页核全编号，再提交完整 plan 同步并核对回执。无需用户再确认或开工。仅讨论建议时不要提交。'};
    }
    if(r.preference)data.roleMd=r.preference+'\n'+data.roleMd;
    if(r.work&&r.workJob&&r.roleRevision!==r.workJob.revision&&r.briefingDelivered!==r.workJob.revision&&data.roleMd?.trim()){
      const person=roster.team.config.members.find(m=>m.id===member);
      data.roleBriefing={name:person.name,role:person.role||require('../dist/agent-roster.js').roles[person.kind]?.[0]||person.kind,
        message:'开工点名。请读取自己的 roleMd，在终端用一行说明姓名、角色与职责。'+
          (j?'随后处理下方本轮任务。':'尚未给你派工。发送 ready 后留在终端待命，勿自行开始任务或发送群消息。')};
    }
    if(!j)return data;
    check(j,active.get(j.id));
    if(r.pending.work&&Work.forJob(req,j))data.projectTools=require('./role-actions.cjs').available(store,j,permits);
    Chat.room(db,key,j.channel,{member},true);
    const history=write(()=>Brain.history(db,j));
    const current=panel().context(store,key,member,j.task_id,j.node||'');
    return {...data,taskId:j.task_id,channel:j.channel,question:{from:history.last.speaker,text:history.last.body},
      turns:history.turns,memory:history.summary,projectMd:current,coordinationNote:j.coordinationNote,
      delegatedResults:delegated(j)||undefined};
  }
  function terminalEvent(r,e){
    const {key,member,req}=r,j=r.pending?.job;
    if(j)check(j,active.get(j.id));
    const tools=require('./role-actions.cjs');
    if(tools.types.includes(e.type))return tools.execute(req,j,e,permits,actions);
    if(e.type==='plan'){
      // A user can speak to an idle private terminal without creating a job.
      // Scheduled turns must originate with the user, not with peer traffic.
      ensure(!j||canReplace(j),'仅根据用户确定的方案同步，讨论建议、转述和审查不会替换计划。');
      return panel().replacePlan(store,key,{id:'tty/'+e.id,member,
        baseRevision:e.baseRevision,title:e.title,text:e.text,tasks:e.tasks});
    }
    if(e.type==='task'||e.type==='progress'){
      ensure(j&&Work.forJob(req,j),'项目尚未开工。');
      if(e.type==='progress'&&e.taskId!==j.task_id){
        // Members can split off their own tasks in the current work session.
        // The director and secretary also maintain project-wide records.
        const own=member===T.roster(db,key).lead||role(db,key,member).kind==='secretary'||
          db.prepare("SELECT 1 FROM studio_events WHERE scope=? AND kind='task' AND task_id=? AND author=? LIMIT 1")
            .get(key,e.taskId,member);
        ensure(own,'任务编号与当前分工不符，请核对本轮任务或自己新建的任务。');
      }
      const row=record(key,{id:'tty/'+e.id,type:e.type,member,taskId:e.taskId||'',
        text:e.text.slice(0,1800),title:e.title||'',phase:e.phase||'',status:e.type==='task'?'todo':e.status});
      return {taskId:row.taskId};
    }
    if(e.accepted){
      ensure(j&&Work.forJob(req,j)&&member===T.roster(db,key).lead,'仅由总设计师在开工后同步验收结果。');
      panel().accept(store,key,{id:'tty/'+e.id,member,taskIds:e.accepted,text:e.text});
    }
    if(e.type==='report'&&j){
      const extra=Brain.clean(e.text).slice(0,1200);
      // Explicit acceptance already records each named task atomically.
      // Never also attach the same evidence to an implicit job task.
      if(!e.accepted)record(key,{id:'tty/'+e.id,member,type:j.task_id?'progress':'report',taskId:j.task_id,text:extra});
      db.prepare("UPDATE crew_jobs SET reason=? WHERE id=? AND state='running'").run(extra.slice(0,450),j.id);
      touch(key,j.id,'running');
    }
    if(e.accepted)return {accepted:e.accepted.length};
    if(!['dispatch','send'].includes(e.type)||!e.targets.length)return;
    const assign=e.type==='dispatch';
    if(assign)ensure(j&&Work.forJob(req,j)&&j.member===T.roster(db,key).lead,'需要总设计师在开工任务中派工。');
    let taskId=assign&&e.taskId||'';
    if(assign&&!taskId){
      const title=Brain.clean(e.text).split(/\r?\n/)[0].slice(0,110);
      const row=db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key);
      const existing=row&&JSON.parse(row.project).tasks.find(t=>t.title===title&&t.status!=='done'&&(!e.phase||e.phase===t.phase));
      taskId=existing?.id||record(key,{id:'tty/'+e.id,member,type:'task',title,phase:e.phase||'',text:e.text.slice(0,1800),status:'todo'}).taskId;
    }
    const p=projectFor(key);
    if(!p){
      const ts=now();
      db.prepare("INSERT INTO crew_projects(scope,owner,source,identity,directive,revision,next_report,updated) VALUES(?,?,?,?,'discuss',1,?,?)")
        .run(key,req.actor.owner,req.actor.source,stable(chooseScope(req.body)),ts+waitMs,ts);
    }
    for(const id of e.targets){
      ensure(allowed(req,key,id)&&memberMode(key,id)==='open','接收方尚未配置或已暂停。');
      ensure(schedule(key,{root:assign?j.root:e.id,parent:assign?j.id:null,member:id,channel:e.channel,
        message:e.id,taskId,directive:assign?'step':'discuss',identity:e.id,tty:true}),'消息目标已变化。');
    }
    if(assign)return {taskId};
  }
  // A roll call is a set of live sessions, not a batch of engineering jobs.
  // No synthetic task, chat entry or completion is stored for it.
  function briefingView(key,round){
    return Object.fromEntries([...round.entries].map(([id,item])=>{
      const r=terminals.current(key,id);
      if(!r?.work||r.workJob?.revision!==round.job.revision||item.state==='failed'&&item.previous===r.id||
         ['waiting','starting'].includes(item.state)&&['closed','failed'].includes(r.state))
        return [id,{state:item.state,reason:item.reason}];
      if(r.state==='failed'||r.state==='closed')return [id,{state:r.state,reason:r.reason}];
      if(r.state==='starting')return [id,{state:'starting',reason:'正在启动角色终端'}];
      return [id,r.roleRevision===round.job.revision?{state:'read',reason:'角色终端已获取职责文档并回报'}:
        r.briefingDelivered===round.job.revision?{state:'delivered',reason:r.hint||'角色说明已传到终端。无需等候待命回报即可派工。'}:
        r.briefingSent===round.job.revision?{state:'sent',reason:r.hint||'已提供角色说明，等待终端回报'}:
        {state:'connected',reason:r.hint||'终端已连接，等待读取职责'}];
    }));
  }
  function startBriefing(j){
    const key=j.scope;
    if(briefings.get(key)?.job.revision===j.revision||projectFor(key)?.revision!==j.revision)return;
    const {team}=T.roster(db,key);
    if(!team.enabled)return;
    const entries=new Map(team.config.members.map(m=>[m.id,{state:'starting',reason:'正在核对角色配置',attempted:false}]));
    const round={job:j,entries};
    briefings.set(key,round);
    for(const [id,item] of entries)prepareMember(key,round,id,item);
  }
  async function prepareMember(key,round,id,item,size={}){
    const j=round.job;
    const valid=()=>!closed&&round===briefings.get(key)&&round.entries.get(id)===item&&
      projectFor(key)?.revision===j.revision&&mode(key)==='open';
    function wait(){
      if(memberMode(key,id)!=='open'||unfinished(key).some(x=>x.member===id)||terminals.current(key,id)?.pending){
        item.state='waiting';item.reason='等待成员恢复或完成当前任务';item.attempted=false;
        return true;
      }
      return false;
    }
    try{
      if(!valid()||wait())return;
      item.attempted=true;item.state='starting';item.reason='正在核对角色配置';
      const req=makeReq(projectFor(key));
      ensure(allowed(req,key,id),'该角色尚未配置可用模型，请核对团队与资源。');
      const workspace=Work.forJob(req,j);
      ensure(workspace,'请重新核对工程授权。');
      const {auth,remote,verify}=await connection(req,j,id,workspace);
      if(!valid()||wait())return;
      verify();
      if(remote)ensure(remote.s.crewTerminal,'工作端暂不支持交互终端。');
      const effort=Effort.snapshot(db,key,id,auth,remote);
      const r=terminals.open({req,key,member:id,auth,choice:remote,verify,effort,workspace,job:j,initial:true,...size});
      r.initialized=true;item.state='connected';
    }catch(e){
      if(!valid())return;
      if(e.waiting){
        item.state='waiting';item.reason='等待工作端重新连接';item.attempted=false;item.retryAt=now()+3000;
        return;
      }
      item.state='failed';item.reason=readable(e,'启动角色终端');item.previous=terminals.current(key,id)?.id;
      item.attempted=true;
      write(()=>touch(key,id,'failed'));
    }
  }
  async function terminalTurn(j,h,req,workspace,remote,auth,effort){
    const key=j.scope,member=j.member;
    h.phase='连接角色终端';
    if(workspace){
      const signal=h.controller.signal;
      h.watch=Watch.watch({role:role(db,key,member).kind,at:now(),now,signal,canFix:false,
        inspect:input=>inspect(j,h,req,input,signal),update:text=>progress(j,h,text)});
    }
    const running=terminals.run({job:j,req,key,member,workspace,choice:remote,auth,effort,verify:h.verify,
      notice:text=>progress(j,h,text),
      started:pid=>{
        if(closed||active.get(j.id)!==h)return;
        if(pid)write(()=>db.prepare('UPDATE crew_jobs SET pid=? WHERE id=?').run(pid,j.id));
        progress(j,h,'终端已连接 · 等待角色回报，登录或授权请求请在私聊中查看。');
      }},h);
    if(workspace){
      const item=briefings.get(key)?.entries.get(member);
      if(item){item.attempted=true;item.state='connected';}
    }
    const evt=await running;
    check(j,h);
    write(()=>{
      const cur=find(j.id);
      ensure(cur?.state==='running');
      const note=evt.text||'角色已回到终端待命。';
      if(j.task_id&&workspace&&evt.text&&!evt.accepted)
        record(key,{id:'tty/'+evt.id,member,type:'progress',taskId:j.task_id,text:note.slice(0,1200)});
      const failed=evt.type==='blocked'&&j.parent&&T.roster(db,key).lead!==member;
      transition(j,failed?'failed':'done',note.slice(0,450),evt.seq?evt.id:null);
      if(j.directive==='continuous'&&workspace){
        const route=evt.type==='ready'?[]:[{type:evt.type,text:note}];
        const status=coordination.decision(req,find(j.id),{actions:route});
        if(status)db.prepare('UPDATE crew_jobs SET reason=? WHERE id=?').run(status.slice(0,480),j.id);
      }
      if(j.parent)summarize(req,j);
    });
    h.watch=null;
  }
  async function connection(req,j,member,workspace){
    const key=j.scope,team=gt();
    let verify;
    const remote=peer?Peer.remoteChoice(req,key,member,team):null;
    const auth=remote?null:await team.chatAuth(req,key,member);
    if(remote){
      verify=()=>{
        const current=Peer.remoteChoice(req,key,member,team);
        ensure(current.s===remote.s&&current.model===remote.model&&current.packet.policy===remote.packet.policy&&
          current.packet.adapter===remote.packet.adapter&&stable(current.member)===stable(remote.member),
          '角色、工具或远程连接已变更，请重新发送。');
      };
    }else{
      verify=()=>{
        ensure(auth.textOnly&&auth.cfg.expiresAt>now()&&team.recheckChat(req,key,auth),'模型或文本对话权限已变更。');
      };
    }
    if(workspace){
      const prior=verify;
      verify=()=>{
        prior();
        const fresh=Work.forJob(req,j);
        ensure(fresh&&fresh.identity===workspace.identity&&fresh.challenge===workspace.challenge,'工程或授权已变化，已停止执行。');
      };
      ensure(remote?!!workspace.work:!workspace.work,'当前角色与工程不在同一工作端。');
    }
    return {remote,auth,verify};
  }
  // Older terminals delivered a peer reply before sending a separate ready.
  // Recover only a unique, receipted reply from that member's previous run.
  // A new queued note (no prior start), report, user DM or group never qualifies.
  function deliveredReply(j){
    if(!j.started||Chat.room(db,j.scope,j.channel,{member:j.member},true).kind!=='pair')return;
    if(db.prepare("SELECT 1 FROM crew_jobs WHERE scope=? AND member=? AND id<>? AND started>=?")
      .get(j.scope,j.member,j.id,j.started))return;
    const rows=db.prepare("SELECT id,body,seq FROM messages WHERE scope=? AND channel=? AND speaker=? AND created_at>=? AND "+
      "seq>(SELECT seq FROM messages WHERE scope=? AND channel=? AND id=?) ORDER BY seq LIMIT 2")
      .all(j.scope,j.channel,j.member,j.started,j.scope,j.channel,j.message);
    if(rows.length!==1)return;
    const [{id,body:text,seq}]=rows;
    const prefix='role-mail/'+id+'/'+hash(stable({member:j.member,packet:{id,type:'reply',to:j.channel,text}}))+'/';
    const r=db.prepare("SELECT id FROM crew_receipts WHERE scope=? AND id>=? AND id<? AND at>=?")
      .get(j.scope,prefix,prefix+'\uffff',j.started);
    if(!r)return;
    const saved=JSON.parse(r.id.slice(prefix.length));
    if(saved.id===id&&saved.channel===j.channel&&saved.seq===seq)return id;
  }
  async function execute(j,h){
    const privateDirs=[];
    try{
      check(j,h);
      h.phase='核对角色与工作端';
      const key=j.scope,req=makeReq(projectFor(key)),team=gt(),member=role(db,key,j.member);
      const dispatch=coordination.info(key,j.id);
      if(dispatch?.kind==='dispatch')j.coordinationNote=dispatch.note;
      const workspace=Work.forJob(req,j);
      const {remote,auth,verify}=await connection(req,j,j.member,workspace);
      h.verify=verify;
      check(j,h);
      const effort=Effort.snapshot(db,key,j.member,auth,remote);
      write(()=>{
        db.prepare('UPDATE crew_jobs SET model=?,node=? WHERE id=?').run(effort.model,remote?.node.id||auth.node.id,j.id);
        Effort.record(db,key,j.id,effort);
        touch(key,j.id,'running');
      });
      const tty=interactive(j);
      // A peer note arriving after restart has no work PTY to reuse.
      // Answer it in the source room via the role's text CLI, without
      // granting a shell or diverting any user/engineering conversation.
      const peerNote=tty&&!workspace&&member.kind==='secretary'&&effort.resource.channel==='agy'&&
        !j.parent&&j.root===j.message&&j.directive==='discuss'&&
        !terminals.current(key,j.member)?.work;
      const author=peerNote&&db.prepare('SELECT speaker FROM messages WHERE scope=? AND channel=? AND id=?')
        .get(key,j.channel,j.message)?.speaker;
      const replyOnly=!!author&&author!==j.member&&T.roster(db,key).ids.includes(author)&&
        Chat.room(db,key,j.channel,{member:j.member},true).kind!=='direct';
      if(replyOnly&&j.started){
        const prior=deliveredReply(j);
        if(prior){
          write(()=>transition(find(j.id),'done','已核对上次回复的送达回执，未重复发送。',prior));
          return;
        }
      }
      if(tty&&!replyOnly){
        await terminalTurn(j,h,req,workspace,remote,auth,effort);
        return;
      }
      const sources=[],candidate=workspace||replyOnly?null:Checks.version(store,panel(),j,member.kind);
      const canTest=()=>Work.active(j.directive)&&permits(j,'test');
      if(candidate&&canTest()){
        // Preserve the test engineer's automatic check. Other members can
        // request the same check without repeating it on every handoff.
        if(member.kind==='tester')candidate.staticCheck=await Checks.inspect(candidate,h.controller.signal);
        candidate.programs=Checks.approved(store,key,candidate.files)?.programs.map(({key,label})=>({key,label}));
      }
      const planTag='correction/'+j.id+'/';
      const repair=workspace&&db.prepare('SELECT id FROM crew_receipts WHERE scope=? AND id GLOB ?').get(key,planTag+'*')?.id.slice(planTag.length);
      let planRevision;
      async function run(again,correction=''){
        if(!again)planRevision=undefined;
        check(j,h);
        // A research follow-up consumes public results in a text-only turn.
        const work=again?null:workspace;
        h.phase='准备会话上下文';
        const token=h.round=Symbol();
        const onText=raw=>{
          if(closed||active.get(j.id)!==h||h.controller.signal.aborted||h.round!==token)return;
          const text=Feedback.summaryPrefix(raw);
          if(text===h.preview)return;
          h.preview=text;
          if(h.timer)return;
          h.timer=setTimeout(()=>{
            h.timer=null;
            if(closed||active.get(j.id)!==h||h.controller.signal.aborted||h.round!==token)return;
            try{
              if(!allowed(req,key,j.member)||mode(key)!=='open'||memberMode(key,j.member)!=='open')return;
              stream?.preview(key,j,h.preview);
            }catch{/* The next scoped snapshot can recover a skipped update. */}
          },65).unref();
        };
        if(again){clearTimeout(h.timer);h.timer=null;onText('');}
        const input=Effort.instruction(effort,write(()=>Brain.prompt(store,j,team.roleMd(db,key,j.member),panel().context(store,key,j.member,j.task_id,remote?.node.id||auth.node.id),
          sources,Intake.analysis(j)?Intake.feedback(db,j):delegated(j),candidate,Intake.context(store,j),!!work,correction,correctionAllowed(req,j),
          action=>permits(j,action),replyOnly,revision=>{planRevision=revision;})));
        h.phase=again?'汇总公开资料':'调用角色工具';
        let result,fix='';
        const attempt=new AbortController(),inspection=new AbortController();
        const signal=AbortSignal.any([h.controller.signal,attempt.signal]);
        const checking=AbortSignal.any([signal,inspection.signal]);
        const onActivity=kind=>{if(!checking.aborted&&h.round===token)h.watch?.activity(kind);};
        if(work){
          h.watch=Watch.watch({role:member.kind,at:now(),now,signal:checking,canFix:!correction,
            inspect:input=>inspect(j,h,req,input,checking),
            update:text=>{if(!checking.aborted)progress(j,h,text);},
            intervene:plan=>{check(j,h);fix=plan;attempt.abort();}});
          progress(j,h,correction?'总设计师已调整方案，正在核对已有改动并修正。':'工程执行中 · 总设计师每 10 分钟检查进度');
        }
        try{
        if(remote){
          // Each user-requested resume is a new packet. The logical job keeps its
          // own id so the worker can reject replays without rejecting a resume.
          const choice=again||correction?Peer.remoteChoice(req,key,j.member,team):remote;
          const call=peer.run(Effort.bind(choice,effort),randomUUID(),input,signal,{onText,...work?{work:work.work,onActivity}:{}});
          h.sent=true;result=await call;
        }else{
          const resource=work&&!effort.resource.roleSelected?{...effort.resource,fixedRoleSelected:true}:effort.resource;
          const deadline=work?auth.cfg.expiresAt:Math.min(now()+resource.timeoutSec*1000,auth.cfg.expiresAt);
          result=await Peer.freeAttempt({resource,workDir:work?.dir,deadline,signal,current:()=>{check(j,h);return true;},
            reconnect:()=>progress(j,h,'网络连接不稳定，正在重连原模型。')},async()=>{
            check(j,h);
            const dir=fs.mkdtempSync(path.join(store.folder,'crew-'));
            privateDirs.push(dir);
            h.sent=true;
            return local.driver.start({resource,version:auth.check,dir,input,replyOnly,onText:text=>{onActivity('text');onText(text);},signal,
              ...(work?{workDir:work.dir}:{}),timeoutMs:work?Peer.workTimeout(deadline):Math.max(1,deadline-now()),emit:e=>onActivity(e.name),
              onPid:pid=>{if(!closed)write(()=>db.prepare('UPDATE crew_jobs SET pid=? WHERE id=?').run(pid,j.id));}}).done;
          });
        }
        }finally{
          inspection.abort();h.watch=null;
        }
        if(fix&&!correction&&result.error==='CANCELLED'){
          check(j,h);
          ensure(projectFor(key)?.revision===j.revision&&memberMode(key,T.roster(db,key).lead)==='open');
          return run(false,fix);
        }
        if(result.error==='BUSY'&&remote&&!again&&!correction)
          throw Object.assign(transient('BUSY','工作端忙，等待空闲。'),{waiting:true});
        if(result.error){
          h.correctable=!!work&&!correction&&['TOOL_ERROR','NO_ANSWER','BAD_ANSWER','EXIT','OFFLINE'].includes(result.error);
          throw transient(result.error,CLI.messages[result.error]||'没有获得有效模型答复。');
        }
        check(j,h);
        h.phase='核对角色输出';
        if(auth)require('./role-models.cjs').confirm({...effort.resource,roleSelected:true},result.observedModel);
        ensure(result.output&&typeof result.output.summary==='string','上游模型缺少会话摘要。');
        safeText(JSON.stringify(result.output));
        return result.output;
      }
      let out=await run(false,repair||'');
      if(replyOnly){
        check(j,h);
        write(()=>complete(req,j,{summary:out.summary,actions:[]},[],null));
        return;
      }
      const research=Array.isArray(out.actions)&&out.actions.find(a=>a?.type==='search');
      if(research&&permits(j,'search')){
        h.phase='检索公开资料';
        if(!Work.active(j.directive))ensure(member.grants.includes('network'),'未启用公开资料检索。');
        // The optional lookup is independent of the original work receipt.
        // Never let untrusted search results replace dispatches or start work.
        const original=out;
        try{
          sources.push(...await search(research,h.controller.signal));
          ensure(sources.length,'未检索到可确认的公开资料。');
          check(j,h);
          ensure(permits(j,'search'),'检索工具权限已撤销，未继续调用。');
          const found=await run(true);
          const notes=Array.isArray(found.actions)?found.actions.filter(a=>a?.type==='knowledge'):[];
          out={...original,summary:Brain.clean(original.summary).slice(0,1800)+'\n\n公开资料 · '+Brain.clean(found.summary).slice(0,1800),
            actions:[...original.actions.filter(a=>a?.type!=='search'),...notes]};
        }catch(error){
          check(j,h);
          if(!Work.active(j.directive))throw error;
          sources.length=0;
          out={...original,summary:'公开资料检索或汇总未完成，未引用新来源。\n'+Brain.clean(original.summary).slice(0,3800)};
        }
      }
      const requested=canTest()&&candidate&&Array.isArray(out.actions)&&out.actions.find(a=>a?.type==='test');
      if(requested&&!candidate.staticCheck)candidate.staticCheck=await Checks.inspect(candidate,h.controller.signal);
      if(requested?.program&&candidate?.programs?.length){
        h.phase='执行已授权测试';
        check(j,h);
        ensure(canTest(),'已关闭隔离版本检查。');
        candidate.fixed=await Checks.test(store,j,candidate,requested,h.controller.signal);
      }
      check(j,h);
      h.phase='校验操作和登记结果';
      write(()=>complete(req,j,out,sources,candidate,planRevision));
    }catch(e){failure(j,h,e);}
    finally{
      clearTimeout(h.timer);h.preview='';active.delete(j.id);
      for(const dir of privateDirs)try{
        if(path.dirname(dir)===store.folder&&/^crew-[a-z0-9]{6}$/i.test(path.basename(dir))&&!fs.lstatSync(dir).isSymbolicLink())
          fs.rmSync(dir,{recursive:true,force:true,maxRetries:2});
      }catch{/* A locked temporary folder is not a failed conversation. */}
    }
  }
  function report(p,at){
    const key=p.scope;
    write(()=>{
      db.prepare('UPDATE crew_projects SET next_report=? WHERE scope=?').run(at+waitMs,key);
      if(mode(key)!=='open')return;
      const roster=T.roster(db,key),req=makeReq(p);
      const secretary=roster.team.enabled&&roster.team.config.members.find(m=>m.kind==='secretary');
      if(!secretary||memberMode(key,secretary.id)!=='open')return;
      const rows=db.prepare("SELECT member,state,count(*) n FROM crew_jobs WHERE scope=? AND (ended>? OR state IN ('queued','waiting','running','stopping')) GROUP BY member,state")
        .all(key,p.next_report-waitMs);
      if(!rows.length)return;
      const labels={running:'回复中',queued:'排队',waiting:'等待节点',stopping:'停止中',done:'已回复',failed:'失败',interrupted:'中断',stopped:'终止'};
      const summary=roster.team.config.members.map(m=>{
        const items=rows.filter(r=>r.member===m.id).map(r=>labels[r.state]+' '+r.n);
        return items.length?m.name+' · '+items.join('，'):'';
      }).filter(Boolean);
      if(!summary.length)return;
      const row=db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key);
      const tasks=row?JSON.parse(row.project).tasks:[];
      const changes=db.prepare("SELECT DISTINCT task_id FROM studio_events WHERE scope=? AND at>? AND kind IN ('task','progress') AND task_id<>'' ORDER BY seq DESC LIMIT 4")
        .all(key,p.next_report-waitMs);
      const details=changes.map(e=>tasks.find(t=>t.id===e.task_id)).filter(Boolean).map(t=>{
        const note=t.progressLog?.at(-1)?.note;
        return '· '+t.title.slice(0,100)+(note?' · '+note.slice(0,120):' · 已登记');
      });
      const overview=tasks.length?'已完成 '+tasks.filter(t=>t.status==='done').length+' / '+tasks.length+' 项任务':'';
      const text=['项目秘书 · 成员动态（最近一轮）',overview,...details,...summary].filter(Boolean).join('\n').slice(0,3900);
      post(req,key,secretary.id,'team',text);
      panel().record(store,key,{id:'tick/'+p.next_report,type:'report',member:secretary.id,text});
    });
  }
  function advance(at){
    terminals.pulse(at);
    for(const [key,round] of briefings){
      if(projectFor(key)?.revision!==round.job.revision){briefings.delete(key);continue;}
      for(const [id,item] of round.entries)if(!item.attempted&&!(item.retryAt>at)){
        const current=terminals.current(key,id);
        if(current?.workJob?.revision===round.job.revision&&['starting','live'].includes(current.state))
          item.attempted=true;
        else prepareMember(key,round,id,item);
      }
    }
    if(at-lastReport>=10000){
      lastReport=at;
      for(const p of db.prepare('SELECT * FROM crew_projects WHERE next_report<=? ORDER BY next_report LIMIT 16').all(at)){
        try{report(p,at);}catch{/* One stale project must not block the remaining projects. */}
      }
    }
    const occupied=new Set(),writing=new Map();
    for(const [id,h] of active){
      const j=find(id);
      if(!j)continue;
      occupied.add(j.scope+'/'+j.member);
      if(h.directory)writing.set(h.directory,interactive(j)?j.scope:null);
      if(h.controller.signal.aborted)continue;
      try{
        check(j,h);
        if(!pendingHint(j))h.watch?.pulse(at).catch(()=>{});
      }catch(e){write(()=>stopJob(j,h.target||'failed',readable(e)));}
    }
    if(active.size>=8)return;
    const jobs=db.prepare("SELECT * FROM crew_jobs WHERE state IN ('queued','waiting') ORDER BY created,rowid").all();
    for(const j of jobs){
      if(active.size>=8)break;
      const link=j.scope+'/'+j.member;
      if(occupied.has(link)||active.has(j.id))continue;
      occupied.add(link);
      if((wake.get(j.id)||0)>at||dirty(j))continue;
      const dispatch=coordination.info(j.scope,j.id);
      if(dispatch?.kind==='dispatch'&&dispatch.at>at)continue;
      const h={controller:new AbortController(),sent:false};
      try{
        // Local and remote roles can use different CLIs in the same directory.
        // Serialize writers across nodes and bind every child to the original grant.
        const work=Work.forJob(makeReq(projectFor(j.scope)),j);
        if(dispatch?.kind==='dispatch')ensure(work&&coordination.live(makeReq(projectFor(j.scope)),j),'持续调度所依据的工程或用户指令已经变更。');
        if(work){
          if(writing.has(work.identity)&&(!interactive(j)||writing.get(work.identity)!==j.scope))continue;
          h.directory=work.identity;
          writing.set(h.directory,interactive(j)?j.scope:null);
        }
        check(j,h);
        // Every authorized work turn can be the first one after a restart.
        // A child or continuation carries its own verified grant. Never
        // replay the original kickoff or depend on an open chat window.
        if(work&&interactive(j))startBriefing(j);
        write(()=>transition(j,'running'));
        active.set(j.id,h);
        setImmediate(()=>{if(!closed)execute(j,h).catch(()=>{});});
      }catch(e){failure(j,h,e);}
    }
  }
  function pulse(at=now()){
    if(closed||at-lastPulse<250)return;
    lastPulse=at;
    try{advance(at);}catch{/* Transient contention must not stop the main workspace service. */}
  }
  function close(){
    closed=true;
    briefings.clear();
    terminals.close();
    for(const h of active.values()){clearTimeout(h.timer);h.controller.abort();}
    active.clear();wake.clear();
  }
  // A previous process may have sent a billable request. Never replay it on restart.
  if(store.restored)write(()=>db.prepare("DELETE FROM crew_receipts WHERE id GLOB 'work/grant/*'").run());
  if(store.restored||db.prepare("SELECT 1 FROM crew_jobs WHERE state IN ('running','stopping') LIMIT 1").get()){
    const where=store.restored?"('queued','waiting','paused','running','stopping')":"('running','stopping')";
    write(()=>db.prepare("UPDATE crew_jobs SET state='interrupted',ended=?,reason=? WHERE state IN "+where)
      .run(now(),'主控曾重启或恢复数据，不能确认旧请求结果，请核对后再发送。'));
  }
  return {route,pulse,close,control,changed,terminals,message:(s,m)=>terminals.message(s,m)||peer?.message(s,m),
    lost:s=>{terminals.lost(s);peer?.lost(s);}};
}
module.exports={create};
