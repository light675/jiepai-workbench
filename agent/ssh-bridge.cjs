'use strict';
const fs=require('node:fs'),path=require('node:path');
const {object,uuid,integer,ensure}=require('./contracts.cts');
const S=require('./ssh-access.cjs');
const {checkedPath}=require('./database.cjs');
function marker(cfg){return path.join(checkedPath(cfg.state),'terminal-disabled');}
function switchLocal(cfg,enable=false){
  const target=marker(cfg);
  if(enable){
    const st=fs.lstatSync(target,{throwIfNoEntry:false});
    if(st){ensure(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&fs.readFileSync(target,'utf8')==='manual-stop\n');fs.unlinkSync(target);}
  }else if(!fs.existsSync(target))fs.writeFileSync(target,'manual-stop\n',{flag:'wx',mode:0o600,flush:true});
}
function bridge(cfg,log=()=>{}){
  if(!cfg.terminal)return null;
  const off=marker(cfg);
  let params;
  try{params=S.tunnelConfig(cfg.terminal);}catch{log('terminal-config-refused',{});return null;}
  let client,request=null,child,ending=false,phase='offline',last='',renewed=0,seen=new Set(),retryAt=0,failures=0;
  const report=(state,reason='')=>{
    phase=state;
    if(request)client?.send('tunnel',{id:request.id,state,reason,pid:child?.pid||null});
    if(last!==phase+'-'+reason){last=phase+'-'+reason;log('terminal-'+phase,{reason});}
  };
  const disabled=()=>fs.existsSync(off)||params.expires<=Date.now();
  function stop(reason,block=true){
    if(request&&block)seen.add(request.id);
    if(child)S.stop(child);
    report(disabled()?'disabled':child?'stopping':'offline',reason);
    if(block)request=null;
  }
  function launch(){
    if(child||ending||!request||!client||disabled()||request.expires<=Date.now()||seen.has(request.id))return;
    ensure(S.tunnelConfig(cfg.terminal).revision===params.revision);
    const cp=child=S.open(params.auth,'forward',params);
    report('opening');
    cp.stdout.resume();
    cp.once('close',()=>{
      if(cp!==child)return;
      child=null;
      if(!request){phase=disabled()?'disabled':'offline';client?.pulse();return;}
      failures++;
      if(params.reconnect&&request.reconnect&&failures<=3&&request.expires>Date.now()&&!disabled()){
        retryAt=Date.now()+Math.min(8000,1000*2**failures);
        report('opening','RECONNECT');
      }else{
        report('failed','SSH_EXIT');seen.add(request.id);request=null;
      }
    });
  }
  function message(m){
    if(!['tunnel-enable','tunnel-close','tunnel-alive','tunnel-verified'].includes(m.type))return false;
    object(m,['type','id','expires','listen','session','epoch','restore','reconnect']);
    uuid(m.id);
    if(m.type==='tunnel-close'){
      seen.add(m.id);
      if(request?.id===m.id)stop('REVOKED');
      return true;
    }
    if(m.type==='tunnel-verified'){
      if(request?.id===m.id&&child){failures=0;report('online');}
      return true;
    }
    if(m.type==='tunnel-alive'){
      if(request?.id===m.id)renewed=Date.now();
      return true;
    }
    if(request?.id===m.id){renewed=Date.now();report(phase);return true;}
    try{
      ensure(!request&&!child&&!ending&&!disabled()&&!seen.has(m.id)&&m.listen===params.listen);
      integer(m.expires,Date.now()+1000,params.expires);
      ensure(typeof m.restore==='boolean'&&typeof m.reconnect==='boolean');
      if(m.restore)ensure(m.reconnect&&(params.startup||params.reconnect&&last.startsWith('offline-DISCONNECT')));
      request=m;renewed=Date.now();failures=0;retryAt=0;launch();
    }catch{
      if(request?.id===m.id)request=null;
      client?.send('tunnel',{id:m.id,state:'failed',reason:'LOCAL_POLICY',pid:null});
    }
    return true;
  }
  function offline(){
    if(request){
      if(!params.reconnect)seen.add(request.id);
      if(child)S.stop(child);
      report('offline','DISCONNECT');
      request=null;
    }
    client=null;
  }
  const timer=setInterval(()=>{
    if(!request)return;
    try{
      if(disabled()||request.expires<=Date.now()||Date.now()-renewed>13000||
        S.tunnelConfig(cfg.terminal).revision!==params.revision){stop('LOCAL_STOP');return;}
      if(!child&&retryAt&&Date.now()>=retryAt)launch();
    }catch{stop('LOCAL_STOP');}
  },300).unref();
  const close=()=>{ending=true;clearInterval(timer);if(request||child)stop('SHUTDOWN');client=null;};
  return {state:()=>disabled()?'disabled':phase==='disabled'?'offline':phase,message,online:s=>{client=s;},offline,close};
}
module.exports={bridge,switchLocal,marker};
