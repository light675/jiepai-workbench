'use strict';
const {randomUUID}=require('node:crypto');
const {names}=require('./records.cjs');
const {owner,project,role}=require('./actors.cjs'),{ensure,object,choice,integer,uuid,string,reject}=require('./contracts.cts');
const N=require('./nodes.cjs'),W=require('./node-wire.cjs'),F=require('./workbox.cjs'),S=require('./ssh-access.cjs');
const {createState,deny}=require('./terminal-state.cjs');
const {operation}=require('./ssh-gate.cjs'),client=require('./ssh-client.cjs');
const {seal}=require('./node-packet.cjs');
function create(store,hub){
  const {db}=store,state=createState(store,hub),ws=require('./terminal-stream.cjs').websocket(state);
  const select=id=>db.prepare('SELECT * FROM terminal_grants WHERE id=?').get(uuid(id));
  const limit=()=>ensure(db.prepare("SELECT count(*) n FROM terminal_operations WHERE state='started'").get().n<12,'终端操作过多，请先结束旧会话。');
  function listed(req,key){
    const member=req.actor.member;
    const items=[];
    for(const p of state.config?.entries||[]){
      const node=N.scoped(db,state.actor,p.id);
      if(!node||node.fingerprint!==p.fingerprint||node.status!=='paired')continue;
      const row=state.active(p.id),current=row?.scope===key?row:null;
      if(member&&(!current||current.state!=='online'||!p.agent||!N.access(db,key,node).active))continue;
      items.push({id:p.id,expires:p.expires,account:p.user.user,fileAccount:p.files.user,
        agent:p.agent?.user||null,available:p.expires>Date.now(),busy:!!row&&!current,
        active:current?{id:current.id,expires:current.expires,issued:current.issued,state:current.state,reconnect:!!current.reconnect,
          epoch:current.epoch,pid:current.pid,port:p.listen}:null});
    }
    const grants=db.prepare('SELECT * FROM terminal_grants WHERE scope=?'+(member?' AND seat=?':'')+' ORDER BY requested DESC LIMIT 100')
      .all(key,...member?[req.actor.seat]:[]).map(({scope,seat,...v})=>v);
    const history=member?[]:db.prepare(`SELECT id,device,tunnel,actor,task,purpose,file,started,finished,state,detail
      FROM terminal_operations WHERE scope=? ORDER BY started DESC LIMIT 100`).all(key);
    return {configured:!!state.config,items,grants,history,now:Date.now()};
  }
  function validateSeat(actor,key,node){
    if(!actor.member||!actor.seat||!N.access(db,key,node).active)deny();
    if(require('./records.cjs').controlMode(db,key)!=='open'||db.prepare("SELECT 1 FROM project_guards WHERE owner=? AND source=? AND mode='stopped'").get(actor.owner,actor.source))deny();
    const member=role(db,key,actor.member),t=require('./teams.cjs').state(db,key);
    if(t.enabled){
      if(!member.nodes.includes(node.id)||!member.grants.includes('read')||
        !t.config.nodes.some(x=>x.id===node.id&&x.type==='remote'&&x.enabled&&x.grants.includes('read')))deny();
    }else if(!require('../dist/agent-roster.js').maximum(member.kind).includes('read'))deny();
    const s=db.prepare('SELECT * FROM seat_grants WHERE id=? AND scope=? AND owner=? AND source=? AND member=?')
      .get(actor.seat,key,actor.owner,actor.source,actor.member);
    if(!s||s.revoked_at||s.deadline<=Date.now()||s.revision!==t.revision)deny();
    return s.deadline;
  }
  function request(req,key){
    const {actor,body:b}=req;
    object(b,[...names,'tunnel','file','action','reason','seconds','account']);
    if(!actor.member)deny();
    const {row,node,profile}=state.current(b.tunnel,true,key);
    const deadline=validateSeat(actor,key,node);
    if(!profile.agent||b.account!==profile.agent.user)deny();
    const file=F.pathName(b.file),action=choice(b.action,['inspect','read']),note=F.safeText(string(b.reason,600));
    const now=Date.now(),expires=now+integer(b.seconds,5,600)*1000,id=randomUUID();
    ensure(expires<=Math.min(deadline,row.expires),'不能超出席位或隧道期限。');
    return store.write(()=>{
      if(db.prepare("SELECT count(*) n FROM terminal_grants WHERE seat=? AND state IN ('waiting','active','approved')").get(actor.seat).n>=5)
        reject(429,'LIMIT','该席位待办过多。');
      db.prepare(`INSERT INTO terminal_grants(id,scope,tunnel,device,seat,member,account,file,action,request,requested,expires,state)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'waiting')`).run(id,key,row.id,node.id,actor.seat,actor.member,profile.agent.user,file,action,note,now,expires);
      state.audit(row,'requested',{file,action,ref:id,expires},actor.member);
      return {id,expires};
    });
  }
  async function decide(req,key){
    const {body:b,session}=req;
    owner(req.actor);object(b,[...names,'id','decision','confirmed','secret']);
    const item=select(b.id),action=choice(b.decision,['approve','revoke']);
    if(!item||item.scope!==key||b.confirmed!==true)deny();
    const row=state.tunnel(item.tunnel);
    if(action==='approve'){
      const {profile,node}=state.authorize(item.tunnel,key,session,b.secret);
      if(!profile.agent||item.state!=='waiting'||item.expires<=Date.now()||item.account!==profile.agent.user)deny();
      const guard=()=>{
        if(!hub.active(session)||select(item.id).state!=='waiting'||Date.now()>=item.expires)deny();
        state.current(item.tunnel);validateSeat({...state.actor,member:item.member,seat:item.seat},key,node);
      };
      const out=await client.request(profile,'agent',{action:'hello'},item.expires,guard);
      guard();
      ensure(out.read.includes(item.file)&&!out.create.length,'远端强制命令未开放这一范围。');
    }
    return store.write(()=>{
      const next=action==='approve'?'approved':'revoked';
      const allowed=action==='approve'?"('waiting')":"('waiting','approved','active')";
      ensure(db.prepare('UPDATE terminal_grants SET state=?,decided=? WHERE id=? AND state IN '+allowed)
        .run(next,Date.now(),item.id).changes===1,'授权已变化。');
      if(action==='revoke')state.kill(c=>c.task===item.id);
      state.audit(row,'grant-'+next,{ref:item.id});
      return {id:item.id,state:next};
    });
  }
  async function transfer(req,key,agent){
    const {actor,body:b,session}=req;
    let item,op,c,guard,until;
    limit();
    if(agent){
      object(b,[...names,'id']);
      item=select(b.id);
      if(!actor.member||!item||item.seat!==actor.seat||item.member!==actor.member||item.scope!==key||item.state!=='approved')deny();
      c=state.current(item.tunnel,true,key);
      ensure(c.profile.agent?.user===item.account);
      validateSeat(actor,key,c.node);
      until=item.expires;
      if(until<=Date.now())deny();
      op=operation({action:item.action,file:item.file},'agent');
      guard=()=>{
        req.verifySeat();
        if(Date.now()>=until||select(item.id).state!=='active'||!hub.active(session))deny();
        validateSeat(actor,key,state.current(item.tunnel,true,key).node);
      };
      store.write(()=>ensure(db.prepare("UPDATE terminal_grants SET state='active' WHERE id=? AND state='approved'").run(item.id).changes===1));
    }else{
      owner(actor);object(b,[...names,'tunnel','operation','secret','confirmed']);
      c=state.authorize(b.tunnel,key,session,b.secret);
      op=operation(b.operation,'files');
      ensure(op.action!=='hello'&&(op.action!=='create'||b.confirmed===true));
      guard=()=>state.authorize(b.tunnel,key,session);
      until=c.row.expires;
    }
    const {row,profile}=c,job=state.operation(row,actor.member||'user',op.action,op.file||null,item?.id||null);
    let ok=false,error='',digest=null;
    try{
      const out=await client.request(profile,agent?'agent':'files',op,until,guard,cp=>state.attach(job,cp,{guard,tunnel:row.id,task:item?.id,session}));
      guard();
      digest=seal(out);ok=true;return {operation:job,digest,result:out};
    }catch(e){error=e.code==='RECEIPT_UNKNOWN'?'unknown':'failed';throw e;}
    finally{
      if(db.isOpen&&!state.isClosed()){
        state.finish(job,ok?'done':error,{digest});
        if(item)store.write(()=>db.prepare("UPDATE terminal_grants SET state=?,result_digest=? WHERE id=? AND state='active'")
          .run(ok?'used':error,digest,item.id));
      }
    }
  }
  function route(req,path){
    const {key}=project(req),{actor,body:b,method}=req;
    if(method==='GET'&&path==='/terminals')return listed(req,key);
    if(!state.config||method!=='POST')deny();
    if(path==='/terminals/request')return request(req,key);
    if(path==='/terminals/use')return transfer(req,key,true);
    owner(actor);
    if(path==='/terminals/open')return state.open(req,key);
    if(path==='/terminals/decide')return decide(req,key);
    if(path==='/terminals/files')return transfer(req,key,false);
    if(path==='/terminals/close'){
      object(b,[...names,'id','confirmed']);
      const row=state.tunnel(b.id);
      if(!row||row.scope!==key||b.confirmed!==true)deny();
      state.end(row,'USER');return {closed:true};
    }
    if(path==='/terminals/disconnect'){
      object(b,[...names,'id','confirmed']);
      const op=db.prepare("SELECT * FROM terminal_operations WHERE id=? AND scope=? AND purpose='shell' AND state='started'").get(uuid(b.id),key);
      if(!op||b.confirmed!==true)deny();
      state.kill(c=>c.session&&c.ws&&c.tunnel===op.tunnel&&c.id===op.id);
      return {requested:true};
    }
    reject(404,'TERMINAL','终端操作不存在。');
  }
  const timer=setInterval(()=>{
    if(state.isClosed()||!db.isOpen)return;
    for(const item of db.prepare("SELECT * FROM terminal_grants WHERE state IN ('waiting','approved','active')").all()){
      let code;
      try{
        const {node}=state.current(item.tunnel,true,item.scope);
        validateSeat({...state.actor,member:item.member,seat:item.seat},item.scope,node);
        if(Date.now()>=item.expires)code='expired';
      }catch{code='revoked';}
      if(code){
        store.write(()=>{
          db.prepare('UPDATE terminal_grants SET state=? WHERE id=?').run(code,item.id);
          state.audit(state.tunnel(item.tunnel),'grant-'+code,{ref:item.id},'hub');
        });
        state.kill(c=>c.task===item.id);
      }
    }
  },400).unref();
  function close(){clearInterval(timer);ws.close();state.close();}
  function stopAgents(scope){
    for(const r of db.prepare("SELECT * FROM terminal_grants WHERE state IN ('waiting','active','approved')").all()){
      if(scope&&r.scope!==scope)continue;
      store.write(()=>{
        db.prepare("UPDATE terminal_grants SET state='revoked',reason='STOPPED' WHERE id=?").run(r.id);
        state.audit(state.tunnel(r.tunnel),'grant-stopped',{ref:r.id},'hub');
      });
      state.kill(c=>c.task===r.id);
    }
  }
  return {route,close,stopAgents,upgrade:ws.upgrade,message:state.message,reconcile:state.reconcile,lost:state.lost,changed:state.changed,drop:state.drop};
}
module.exports={create};
