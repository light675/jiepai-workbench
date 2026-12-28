'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {WebSocket}=require('ws');
const {EventEmitter}=require('node:events');
const {checkedPath}=require('./database.cjs');
const {privateFile}=require('./hub.cjs');
const {ensure,object,string,integer,uuid}=require('./contracts.cts');
const W=require('./node-wire.cjs');
const {stable}=require('../dist/project-access.js');
function provision(dir,origin,cert,name){
  const parsed=new URL(origin),home=checkedPath(dir);
  ensure(parsed.protocol==='https:'&&parsed.origin===origin);
  W.label(name);
  const bytes=privateFile(path.resolve(cert)),keys=W.identity();
  fs.mkdirSync(home,{mode:0o700});
  const create=(filename,data)=>fs.writeFileSync(path.join(home,filename),data,{mode:0o600,flag:'wx'});
  create('trust.pem',bytes);
  create('device.json',JSON.stringify(keys));
  const config={origin,name,ca:path.join(home,'trust.pem'),keys:path.join(home,'device.json'),state:path.join(home,'state'),
    expires:Date.now()+86400000,parallel:1,roots:[],adapters:[],terminal:null,reconnect:true};
  create('node.json',JSON.stringify(config,null,2));
  return {id:keys.id,fingerprint:W.fingerprint(keys.publicKey),config:path.join(home,'node.json')};
}
function readOptions(file){
  const cfg=JSON.parse(privateFile(path.resolve(file),true));
  object(cfg,['origin','ca','name','keys','state','expires','parallel','roots','adapters','terminal','reconnect','limits','telemetry']);
  ensure(cfg.telemetry===undefined||typeof cfg.telemetry==='boolean');
  ensure(new URL(cfg.origin).origin===cfg.origin&&new URL(cfg.origin).protocol==='https:');
  W.label(cfg.name);integer(cfg.expires);integer(cfg.parallel,1,12);
  ensure(typeof cfg.reconnect==='boolean');
  const keys=JSON.parse(privateFile(cfg.keys,true));
  uuid(keys.id);W.publicKey(keys.publicKey);W.readAuth(...verifyKeys(keys));
  return {cfg,keys,ca:privateFile(cfg.ca)};
}
function verifyKeys(keys){
  const challenge=W.challenge('self');
  return [W.authentication(keys,challenge,{name:'self'}),challenge];
}
function saveKeys(cfg,keys){
  const value=cfg.keys;
  privateFile(value,true);
  const tmp=value+'.'+W.random().slice(0,16);
  fs.writeFileSync(tmp,JSON.stringify(keys),{mode:0o600,flag:'wx'});
  fs.renameSync(tmp,value);
}
function inventory(cfg){
  const status=cfg.terminal?'available':'disabled';
  return W.capabilities({name:cfg.name,version:process.versions.node,arch:process.arch,os:process.platform,parallel:cfg.parallel,roots:[],adapters:[],
    expires:cfg.expires,policy:W.digest(stable([cfg.name,cfg.expires,cfg.parallel,status])),terminal:status});
}
function meters(dir,{processors=os.cpus,now=()=>performance.now()}={}){
  const readCpu=()=>processors().reduce((a,cpu)=>[a[0]+cpu.times.idle,a[1]+Object.values(cpu.times).reduce((s,x)=>s+x,0)],[0,0]);
  const since=Date.now();
  let cpu=readCpu(),stamp=now(),load=null;
  return function(){
    // Offers and execution checks can occur within one CPU tick. Keep the last complete
    // interval, while treating missing or inconsistent counters as unknown, never idle.
    const at=now();
    if(at-stamp>=250){
      const sum=readCpu(),total=sum[1]-cpu[1],idle=sum[0]-cpu[0];
      load=total>0&&idle>=0&&idle<=total?Math.round(100*(1-idle/total)):null;
      cpu=sum;stamp=at;
    }
    let diskMB=null;
    try{const fsinfo=fs.statfsSync(dir);diskMB=Math.floor(fsinfo.bavail*fsinfo.bsize/1048576);}catch{}
    return {load,freeMB:Math.floor(os.freemem()/1048576),diskMB,running:[],terminal:'disabled',since};
  };
}
function connect({cfg,ca,keys,code='',driver=null,localAddress,save=saveKeys,log=()=>{}}){
  const events=new EventEmitter();
  let socket,closed=false,reconnect,timeout,ping,wait,session,nextTrial=false,level=0,blocked=false,latest='';
  const state=meters(cfg.state);
  const info=()=>W.capabilities(driver?driver.capabilities():inventory(cfg));
  function notify(type,detail={}){
    log(type,detail);
    events.emit(type,detail);
  }
  function send(type,body={}){
    if(!session||socket?.readyState!==1||socket.bufferedAmount>5*1024*1024)return false;
    socket.send(JSON.stringify({...body,type,...session}));return true;
  }
  function pulse(){
    if(!session)return;
    const caps=info(),text=stable(caps);
    const snap=W.snapshot({...state(),...(driver?.snapshot?.()||{})});
    if(send('heartbeat',{snapshot:snap,...(text===latest?{}:{caps})}))latest=text;
  }
  function due(ms,fn){clearTimeout(timeout);timeout=setTimeout(fn,ms);}
  function shutdown(reason){
    blocked=true;notify('blocked',{reason});driver?.close?.();socket?.terminate();
  }
  function receive(data,ws){
    if(ws!==socket||closed||blocked)return;
    const msg=JSON.parse(data);
    if(msg.type==='denied'){
      if(keys.next&&!nextTrial){nextTrial=true;return ws.terminate();}
      return shutdown('身份拒绝，请核对配对或轮换状态。');
    }
    if(msg.type==='challenge'){
      object(msg,['type','nonce','session','protocol','origin']);
      ensure(!session&&msg.origin===cfg.origin&&msg.protocol===W.protocol);W.checksum(msg.nonce);uuid(msg.session);
      const active=nextTrial?keys.next:keys;
      let caps=info();latest=stable(caps);
      // On reconnect send a large catalog only on the authenticated heartbeat.
      // The initial signed challenge response is limited to 100 kB.
      if(Buffer.byteLength(latest)>90000){
        caps={...caps,adapters:caps.adapters.map(a=>a.catalog?
          {...a,catalog:[],status:'configured'}:a)};
        latest=stable(caps);
      }
      ws.send(JSON.stringify(W.authentication(active,msg,caps,code,nextTrial?null:(keys.next||null))));
      return;
    }
    if(msg.type==='pending'){
      ensure(!session&&msg.id===keys.id);
      code='';notify('pending',{id:keys.id});return;
    }
    if(msg.type==='connected'){
      ensure(!session&&msg.id===keys.id);uuid(msg.session);integer(msg.epoch,1);
      session={session:msg.session,epoch:msg.epoch};
      if(nextTrial){save(cfg,keys.next);keys=keys.next;nextTrial=false;}
      ensure(msg.interval>=500&&msg.interval<=15000&&msg.lifetime>msg.interval&&msg.lifetime<=120000);
      level=0;code='';driver?.online?.({send,pulse,session});
      ping=setInterval(()=>{try{pulse();}catch{shutdown('本机策略或能力无效。');}},msg.interval);
      due(msg.lifetime,()=>ws.terminate());
      pulse();notify('connected',{node:keys.id,epoch:session.epoch});return;
    }
    ensure(session&&msg.session===session.session&&msg.epoch===session.epoch);
    if(msg.type==='heartbeat'){due(18000,()=>ws.terminate());notify('alive',{at:msg.at});return;}
    if(msg.type==='disconnect'){
      if(msg.reason==='rotate'&&keys.next)nextTrial=true;
      if(['revoke','replaced','protocol-error'].includes(msg.reason))return shutdown('连接已终止，需人工确认。');
      ws.close();return;
    }
    if(driver?.message?.(msg))return;
    throw Error('unsupported event');
  }
  function dial(){
    if(closed||blocked)return;
    const endpoint='wss://'+new URL(cfg.origin).host+'/node/v1';
    const ws=socket=new WebSocket(endpoint,{ca,rejectUnauthorized:true,perMessageDeflate:false,followRedirects:false,localAddress,
      minVersion:'TLSv1.2',maxPayload:4*1024*1024,handshakeTimeout:10000,
      headers:{'x-jiepai-crew-stream':'1','x-jiepai-catalog-result':'1','x-jiepai-crew-effort':'1','x-jiepai-role-terminal':'1',
        ...(process.env.JIEPAI_CREW_WORK==='1'?{'x-jiepai-crew-work':'1','x-jiepai-crew-watch':'1'}:{})}});
    let issued=false;
    due(12000,()=>ws.terminate());
    ws.on('message',(data,binary)=>{
      try{
        ensure(!binary);
        if(!issued){ensure(JSON.parse(data).type==='challenge');issued=true;}
        receive(data,ws);
      }catch{shutdown('服务协议或身份无效。');}
    });
    ws.on('error',e=>{
      if(/CERT|SIGNATURE|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|ALTNAME/.test(e.code||''))shutdown('主控证书验证失败。');
    });
    ws.once('close',()=>{
      if(ws!==socket)return;
      clearInterval(ping);clearTimeout(timeout);
      session=null;driver?.offline?.();notify('disconnected');
      if(closed||blocked||!cfg.reconnect){driver?.close?.();notify('ended');return;}
      level=Math.min(level+1,6);
      wait=Math.min(30000,400*2**level)+require('node:crypto').randomInt(301);
      reconnect=setTimeout(dial,wait);
    });
  }
  function close(){
    if(closed)return;
    closed=true;clearTimeout(reconnect);clearTimeout(timeout);clearInterval(ping);
    driver?.close?.();socket?.terminate();
  }
  function reconnectFrom(address){
    localAddress=address;
    socket?.terminate();
  }
  const api=Object.assign(events,{send,pulse,close,reconnectFrom,online:()=>!!session,session:()=>session,blocked:()=>blocked});
  queueMicrotask(dial);
  return api;
}
async function start(file,code='',log=()=>{}){
  const options=readOptions(file);
  const {cfg}=options;
  const state=checkedPath(cfg.state);
  fs.mkdirSync(state,{recursive:true,mode:0o700});
  const tools=require('./worker-tools.cjs').authorized(cfg);
  // Pairing, restart and idle heartbeats never launch account CLIs. Probe only
  // the selected adapter, on an explicit catalog refresh or a role call.
  const check=()=>W.digest(privateFile(path.resolve(file),true))===digest;
  const digest=W.digest(privateFile(path.resolve(file),true));
  ensure(stable(JSON.parse(privateFile(path.resolve(file),true)))===stable(cfg));
  const terminalDriver=require('./ssh-bridge.cjs').bridge(cfg,log);
  const driver=require('./worker-jobs.cjs').createWorker({...options,tools,check,terminalDriver});
  if(cfg.limits?.maxLoad<100)await new Promise(done=>setTimeout(done,280));
  const peer=connect({...options,code,log,driver});
  const changed=setInterval(()=>{
    let valid=false;
    try{valid=check();}catch{}
    if(!valid){log('policy-changed',{});peer.close();}
  },1000).unref();
  driver.closed.then(()=>clearInterval(changed));
  return peer;
}
// The standalone entry point creates worker-jobs synchronously. Expose the
// meter factory before worker-jobs calls back into this module on a cold start.
module.exports={provision,readOptions,saveKeys,inventory,meters,connect,start};
if(require.main===module){
  try{
    const [cmd,file,...args]=process.argv.slice(2);
    if(cmd==='init')console.log(provision(path.resolve(file),...args));
    else if(['terminal-off','terminal-on'].includes(cmd)){
      const {cfg}=readOptions(file);
      ensure(cfg.terminal,'未配置终端通道。');
      const home=checkedPath(cfg.state);
      fs.mkdirSync(home,{recursive:true,mode:0o700});
      require('./ssh-bridge.cjs').switchLocal(cfg,cmd==='terminal-on');
      console.log(cmd==='terminal-off'?'本机已关闭终端通道，停止标记跨重启保留。':'允许再次申请，需在主控重新确认。');
    }
    else if(cmd==='stop-proof'){
      const {keys,cfg}=readOptions(file);
      require('./node-proof.cjs').offboard(cfg,keys,args[0],path.resolve(args[1]));
      console.log('已导出本机签名的终止记录，不含私钥或源文件。');
    }
    else if(cmd==='rotate'){
      const {keys,cfg}=readOptions(file);
      if(!keys.next){keys.next=W.identity(keys.id);saveKeys(cfg,keys);}
      console.log('新公钥指纹',W.fingerprint(keys.next.publicKey),'请重新连接，在主控上核对轮换。');
    }else if(['pair','start'].includes(cmd)){
      const code=cmd==='pair'?privateFile(path.resolve(args[0]),true,160).toString('utf8').trim():'';
      if(cmd==='pair')ensure(/^[0-9a-f-]{36}\.[a-f0-9]{24}$/.test(code),'请提供专用配对文件。');
      const log=(type,details)=>{
        if(type==='alive')return;
        console.log(type,details);
        if(type==='blocked')process.exitCode=2;
      };
      start(file,code,log).then(worker=>{
        process.once('SIGINT',worker.close);process.once('SIGTERM',worker.close);
      }).catch(e=>{console.error(e.expose?e.message:'无法打开授权配置或执行端已运行。');process.exitCode=1;});
    }else throw Error('参数不符');
  }catch(e){console.error(e.expose?e.message:'执行端初始化失败。请核对设备目录、信任文件及节点配置。');process.exitCode=1;}
}
