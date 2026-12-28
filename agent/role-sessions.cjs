'use strict';
// The lifetime of a PTY belongs to a workspace, never to its renderer.
// Only an active owner's scoped, single-use stream ticket can attach to it.
const {randomUUID}=require('node:crypto');
const {ensure,object}=require('./contracts.cts');
const Wire=require('./role-wire.cjs'),Mail=require('./role-mail.cjs'),Process=require('./role-process.cjs');
const Effort=require('./crew-effort.cjs'),Work=require('./direct-work.cjs');
const {stable}=require('../dist/project-access.js');
const {hash}=require('./database.cjs');
const {stripVTControlCharacters}=require('node:util');
// These hints only change the status line. Never answer a CLI dialog.
function promptHint(text){
  text=text.replace(/\s+/g,' ');
  if(/Do you trust the contents of this project|Yes, I trust this folder|do you trust (?:the files in )?this (?:directory|folder)|是否信任此(?:目录|文件夹)|Your trust decision will be saved|1\.\s*Trust and continue/i.test(text))return 'CLI 正在询问是否信任目录，请在角色私聊里核对。';
  if(/Permission required|Yes, run command|needs you · Antigravity|Allow once\s+Always allow|Would you like to run the following command/i.test(text))return 'CLI 正在请求授权，请在角色私聊里核对具体操作。';
  if(/sign in to (?:chatgpt|antigravity)|please (?:log|sign) in to continue|登录后继续/i.test(text))return 'CLI 提示登录，请在角色私聊里查看。';
  return '';
}
const running=r=>r&&(r.state==='starting'||r.state==='live');
function create({store,local,enabled,authorize,changed,context,onEvent}){
  const sessions=new Map(),byId=new Map(),remote=store.network&&Wire.hub(store.network);
  const link=(k,m)=>k+'/'+m;
  let closed=false,checked=0;
  function view(key){
    const list={};
    for(const r of sessions.values())if(r.key===key){
      const {id,member,state,work,reason,model,cols,rows}=r;
      list[member]={id,member,state,work,reason,model,cols,rows,hint:running(r)&&r.hint||''};
    }
    const capable=remote?[...store.network.clients.values()].some(s=>s.crewTerminal):local?.driver?.terminal;
    return {available:!!(enabled&&capable),busy:Object.values(list).some(x=>x.state==='starting'),sessions:list};
  }
  function access(key,id){
    const r=byId.get(id);
    ensure(!closed&&r&&r.key===key);
    return r;
  }
  function end(r,reason,failed=false,code='UNCONFIRMED'){
    if(!running(r))return;
    r.state=failed?'failed':'closed';r.reason=reason;r.abort.abort();r.child?.close();
    r.pending?.reject(Object.assign(Error(reason),{expose:true,reason:failed?code:'CANCELLED'}));r.pending=null;
    if(!closed)changed(r.key,r.member,r.state);
    for(const ws of r.viewers)try{
      ws.send(JSON.stringify({type:'status',state:r.state,reason}));ws.close();
    }catch{}
    r.buffer.length=0;r.viewers.clear();byId.delete(r.id);
  }
  function stop(key,member,reason='角色终端已关闭。'){
    for(const r of sessions.values())if((!key||r.key===key)&&(!member||r.member===member))end(r,reason);
  }
  function validate(r){
    ensure(running(r)&&!closed&&r.expires>Date.now());
    authorize(r);r.verify();
  }
  function pulse(now){
    if(now-checked<2000)return;
    checked=now;
    for(const r of sessions.values())if(running(r)){
      try{validate(r);}catch{end(r,'工作区、角色或授权发生变化，终端已关闭。',true);}
    }
  }
  function setHint(r,hint){
    if((r.hint||'')===hint)return;
    r.hint=hint;
    if(hint)r.pending?.notice?.(hint);
    changed(r.key,r.member,r.state);
  }
  function output(r,data){
    if(!running(r))return;
    // ConPTY may split an escape sequence or a multibyte character across
    // frames. Keep a small overlap, never pass screen text to the public view.
    const bytes=r.tail?Buffer.concat([r.tail,data]):data;
    const hint=promptHint(stripVTControlCharacters(bytes.toString('utf8')));
    r.tail=Buffer.from(bytes.subarray(-384));
    if(hint)setHint(r,hint);
    if(!r.hint)r.pending?.activity?.();
    // A bounded reattach window is not a limit on the lifetime of a role.
    // Drain every byte even when no UI is connected or the network is slow.
    for(let i=0;i<data.length;i+=16384){
      const chunk=data.subarray(i,i+16384);
      const item={type:'output',seq:++r.seq,data:chunk.toString('base64')};
      r.buffer.push(item);r.bytes+=item.data.length;
      while(r.bytes>1600000||r.buffer.length>5000)r.bytes-=r.buffer.shift().data.length;
      for(const ws of r.viewers)try{flush(r,ws);}catch{ws.terminate();}
    }
  }
  function flush(r,ws){
    if(ws.readyState!==1||!r.buffer.length||ws.bufferedAmount>256*1024)return;
    const first=r.buffer[0].seq;
    if(ws.roleSeq<first-1){ws.roleSeq=first-1;attached(ws,r,true);}
    for(let i=ws.roleSeq-first+1;i<r.buffer.length&&ws.bufferedAmount<256*1024;i++){
      const item=r.buffer[i];ws.send(JSON.stringify(item));ws.roleSeq=item.seq;
    }
  }
  function attached(ws,r,reset){
    ws.send(JSON.stringify({type:'attached',id:r.id,cols:r.cols,rows:r.rows,reset,through:r.seq}));
  }
  function attach(ws,key,id,after){
    const r=access(key,id);validate(r);
    ws.roleSeq=after;const reset=after>r.seq||after<(r.buffer[0]?.seq||1)-1;
    if(reset)ws.roleSeq=(r.buffer[0]?.seq||1)-1;
    r.viewers.add(ws);ws.once('close',()=>r.viewers.delete(ws));
    attached(ws,r,reset);flush(r,ws);
    return {flush:()=>flush(r,ws),command:m=>{
      validate(r);ensure(r.child&&r.state==='live');
      if(m.type==='resize'){
        object(m,['type','cols','rows']);const [cols,rows]=Wire.size(m);
        if(cols!==r.cols||rows!==r.rows){r.child.resize(cols,rows);r.cols=cols;r.rows=rows;}
      }else{
        object(m,['type','data']);ensure(m.type==='input');
        const input=Wire.bytes(m.data);ensure(r.child.write(input));
        // Cursor keys and terminal device responses never answer a dialog.
        if(r.hint&&(input.includes(13)||input.includes(10))){
          r.tail=null;setHint(r,'');r.pending?.notice?.('已收到终端输入，等待角色继续。');
        }
      }
    }};
  }
  function mail(r,packet){
    validate(r);
    if(packet.type==='briefing-received'){
      object(packet,['type','id']);
      ensure(!!r.briefingReceipt&&packet.id===r.briefingReceipt&&r.workJob?.revision===r.briefingSent);
      if(r.briefingDelivered!==r.briefingSent){
        r.briefingDelivered=r.briefingSent;
        changed(r.key,r.member,r.state);
      }
      return {delivered:true};
    }
    if(packet.type==='context'){
      object(packet,['type']);
      const result=context(r);r.lastRead=Date.now();
      // A new role context stays available until the terminal confirms delivery.
      // A failed context build or a lost reply is not an acknowledgement.
      if(result.roleBriefing&&r.workJob&&r.briefingSent!==r.workJob.revision){
        r.briefingSent=r.workJob.revision;
        r.briefingReceipt=randomUUID();
        changed(r.key,r.member,r.state);
      }
      r.tail=null;setHint(r,'');
      if(r.pending&&!r.pending.seen){
        r.pending.seen=true;
        r.pending.notice?.('角色已读取本轮任务，等待回报。');
      }
      return {...result,roundId:r.pending?.job.id,...(result.roleBriefing?{briefingReceipt:r.briefingReceipt}:{})};
    }
    // A late ready from initialization must never finish a newly queued job.
    if(r.pending&&['ready','finish','blocked','dispatch','task','plan','progress','report','knowledge','release','hire','windows-test'].includes(packet.type)){
      ensure(r.pending.seen,'请先读取本轮 context，按最新任务回报。');
    }
    const response=Mail.exchange({req:r.req,key:r.key,member:r.member,packet,active:!!r.pending?.work,roundId:r.pending?.job.id,
      onEvent:e=>{
        const result=onEvent(r,e);
        const current=r.pending;
        if(current&&['ready','finish','blocked'].includes(e.type)){
          queueMicrotask(()=>{
            if(r.pending!==current)return;
            r.pending=null;current.resolve(e);
          });
        }
        return result;
      }});
    if(r.briefingSent!==undefined&&r.briefingSent===r.workJob?.revision&&r.roleRevision!==r.briefingSent&&
       response?.duplicate===false&&packet.type!=='list'&&packet.type!=='read'){
      r.roleRevision=r.briefingSent;
      changed(r.key,r.member,r.state);
    }
    return response;
  }
  function open({req,key,member,workspace,choice,auth,effort,verify,cols=100,rows=28,initial=false,job}){
    ensure(enabled&&!closed);
    const slot=link(key,member),prev=sessions.get(slot);
    if(running(prev)&&prev.work&&job&&prev.workJob.revision!==job.revision&&!prev.pending)
      end(prev,'已收到新的开工指令。');
    // A discussion may reuse a still-authorized work terminal. It does not
    // inherit the previous job's ability to dispatch or mark progress.
    if(running(prev)&&prev.work&&!workspace&&job?.directive==='discuss'&&prev.workJob?.revision===job.revision){
      validate(prev);
      workspace=prev.workspace;
    }
    const signature=hash(stable([key,member,workspace?.challenge||'',effort.resource.channel,effort.model,effort.value,
      choice?.packet.adapter||auth?.tool||'',choice?.packet.policy||auth?.cfg.policyHash||'']));
    if(running(prev)&&prev.signature===signature){
      validate(prev);prev.req=req;prev.verify=verify;
      if(workspace&&Work.active(job?.directive)){prev.workJob=job;prev.workspace=workspace;}
      if(job)prev.job=job;
      return prev;
    }
    if(running(prev)){ensure(!prev.pending,'原角色仍在工作。');end(prev,'切换工程或模型。');}
    const r={key,member,signature,preference:effort.preference,id:randomUUID(),work:!!workspace,req,verify,job,workspace,
      workJob:workspace?(Work.active(job?.directive)?job:prev.workJob):undefined,
      expires:choice?.s.info.expires||auth.cfg.expiresAt,cols,rows,model:effort.model,
      state:'starting',reason:'正在启动角色终端',viewers:new Set(),buffer:[],seq:0,bytes:0,abort:new AbortController()};
    sessions.set(slot,r);byId.set(r.id,r);
    const opts={cols,rows,initial,onData:b=>output(r,b),request:p=>mail(r,p),signal:r.abort.signal,
      onGap:()=>output(r,Buffer.from('\r\n[工作端连接繁忙，部分显示内容缺失]\r\n'))};
    r.ready=(async()=>{
      try{
        validate(r);
        if(prev?.child)await prev.child.done;
        validate(r);
        if(choice){
          const conn=remote.open(Effort.bind(choice,effort),{...opts,work:workspace?.work});
          r.child=conn.child;await conn.ready;
        }else{
          const resource=workspace&&!effort.resource.roleSelected?{...effort.resource,fixedRoleSelected:true}:effort.resource;
          r.child=await Process.open(local.driver,store.folder,{...opts,workDir:workspace?.dir,resource,version:auth.check});
        }
        if(!running(r)){r.child.close();return;}
        r.child.done.then(code=>end(r,code===0?'角色已退出终端。':code===-1?'角色执行端连接中断，请核对现场。':'角色终端已退出，退出码 '+code+'。',!!r.pending||code!==0,code===-1?'UNCONFIRMED':'EXIT'));
        validate(r);r.state='live';r.reason='已连接';changed(key,member,'live');
        for(const ws of r.viewers)try{ws.send(JSON.stringify({type:'status',state:'live',reason:r.reason}));}catch{}
      }catch(e){
        end(r,e.expose?e.message:'未能启动角色终端，请核对 CLI 和工作端。',true,
          r.child?'UNCONFIRMED':'EXIT');
      }
    })();
    return r;
  }
  async function run(options,h){
    const {key,member,job}=options;
    const before=sessions.get(link(key,member));
    const r=open({...options,initial:true});
    ensure(!r.pending);
    if(!running(r))throw Object.assign(Error(r.reason),{expose:true});
    const pending={work:!!options.workspace,job,notice:options.notice,activity:()=>h.watch?.activity('text')};
    const reply=new Promise((resolve,reject)=>Object.assign(pending,{resolve,reject}));
    r.pending=pending;
    const abort=()=>{if(r.pending===pending)end(r,'本轮已停止。');};
    h.controller.signal.addEventListener('abort',abort,{once:true});
    if(h.controller.signal.aborted)abort();
    r.ready.then(()=>{
      if(r.pending!==pending||r.state!=='live')return;
      h.sent=true;options.started(r.child.pid);
      if(r.hint)pending.notice?.(r.hint);
      if(r===before&&r.lastRead&&!r.hint){
        const first=!r.initialized;
        // Give the CLI time to consume the response to the last mailbox call.
        setTimeout(()=>{
          if(r.pending===pending&&!r.hint&&running(r)&&!r.child.wake(first))end(r,'终端未能接收新一轮提示。',true);
        },350).unref();
      }
      r.initialized=true;
    }).catch(()=>end(r,'终端状态已改变，请检查工作端。',true));
    try{return await reply;}finally{h.controller.signal.removeEventListener('abort',abort);}
  }
  return {open,run,view,stop,access,attach,pulse,
    current:(key,member)=>sessions.get(link(key,member)),
    close(){closed=true;stop();sessions.clear();byId.clear();},
    message:(s,m)=>remote?.message(s,m),lost:s=>remote?.lost(s)};
}
module.exports={create,promptHint};
