'use strict';
// Owned by the native application. No HTTP or web-message bridge into Windows.
const crypto=require('node:crypto'),path=require('node:path'),readline=require('node:readline');
const {ORIGIN,client}=require('./client.cjs');
const {open,read}=require('./tunnel.cjs');
const {smoke}=require('./windows-test.cjs');
const engine=path.resolve(__dirname,'../app');
const problem=code=>Object.assign(Error(code),{code});
const codeOf=e=>/^[A-Z_0-9]{2,42}$/.test(e?.code||'')?e.code:'CHECK';
const backoff=[1000,3000,7000,15000,30000];
function connectionCode(e){
  // An HTTP rejection (including an expired/revoked session) is authoritative.
  if(e?.status)return 'SESSION';
  const code=codeOf(e);
  return ['ECONNRESET','ETIMEDOUT','ECONNABORTED','ECONNREFUSED','ENETDOWN','EHOSTUNREACH',
    'ENETUNREACH','EAI_AGAIN','EPIPE','DEADLINE','NETWORK'].includes(code)?'NETWORK':code;
}
function context(encoded){
  if(encoded.length>16384||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw problem('BAD_TASK');
  const d=JSON.parse(Buffer.from(encoded,'base64').toString('utf8'));
  if(!d||Object.keys(d).sort().join()!=='digest,expectedRevision,generation,hostId,instance,projectId,taskId'||
    ![d.instance,d.generation,d.hostId].every(id=>typeof id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))||
    ![d.taskId,d.projectId].every(s=>typeof s==='string'&&s.trim()&&s.length<=240&&!/[\x00-\x1f]/.test(s))||
    !Number.isSafeInteger(d.expectedRevision)||d.expectedRevision<1||typeof d.digest!=='string'||!/^[a-f0-9]{64}$/.test(d.digest))
    throw problem('BAD_TASK');
  return {scope:{instance:d.instance,generation:d.generation,projectId:d.projectId},taskId:d.taskId,
    host:{id:d.hostId,revision:d.expectedRevision,digest:d.digest,status:'active'}};
}
async function auxiliary(profile){
  const node=require(path.join(engine,'agent/node-worker.cjs'));
  const base=path.join(profile.dir,'device'),file=path.join(base,'active.json');
  const {keys,cfg,ca}=node.readOptions(file);
  if(cfg.origin!==ORIGIN||!profile.ca.equals(ca)||cfg.keys!==path.join(base,'device.json')||
    cfg.state!==path.join(base,'state')||cfg.ca!==path.join(base,'trust.pem')||cfg.expires<=Date.now()||
    cfg.terminal!==null||cfg.telemetry||cfg.roots.length||cfg.adapters.length||keys.next)
    throw problem('WINDOWS_POLICY');
  return {keys,peer:await node.start(file)};
}
function main(){
  for(const k of Object.keys(process.env))if(/^(?:NODE_|JIEPAI_|ELECTRON_|WEBVIEW2_)/i.test(k))delete process.env[k];
  process.env.NODE_DISABLE_COMPILE_CACHE='1';
  let endRelay,watch,timer,claiming=false,serverVersion,activation;
  let started=false,ready=false,ending=false,gone=false,c,link,profile,device,test,approval;
  let repairing=false,retries=0,connectedAt=0,wake;
  const send=s=>{if(!gone&&!process.stdout.destroyed)process.stdout.write('JP1 '+s+'\n');};
  const lines=readline.createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity});
  const watchdog=setTimeout(()=>fail('CONNECT'),48000);
  async function stop(){
    if(ending)return;
    ending=true;clearTimeout(watchdog);
    wake?.();
    lines.close();process.stdin.pause();process.stdin.unref?.();
    approval?.abort();
    watch=null;clearInterval(timer);
    endRelay?.();
    device?.peer.close();
    if(link?.alive()&&c?.sessionCookie())try{await c.logout();}catch{}
    await link?.close();
    send('STOPPED');
  }
  function fail(code){
    if(!ending){send('ERROR '+code);process.exitCode=1;void stop();}
  }
  function observeLink(active){
    connectedAt=Date.now();
    active.done.then(()=>{
      if(ending||active!==link)return;
      if(!ready){fail('NETWORK');return;}
      repair().catch(e=>fail(connectionCode(e)));
    });
  }
  // Rebuild only transport, retaining the original nonce and pinned session.
  // A new tunnel never authorizes a test or replays an in-flight user request.
  async function repair(){
    if(ending||repairing)return;
    repairing=true;
    if(Date.now()-connectedAt>=60000)retries=0;
    if(watch||approval)disarm();
    send('LINK WAIT');
    while(!ending&&retries<backoff.length){
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,backoff[retries++]);
        wake=()=>{clearTimeout(timeout);resolve();};
      });
      wake=null;
      if(ending)return;
      let candidate;
      try{
        candidate=await open(profile,p=>{link=p;if(ending)void p.close();});
        if(ending){await candidate.close();return;}
        const health=await c.api('/health',undefined,8000);
        if(ending)return;
        if(!health?.ready||!health.hub||health.version!==serverVersion)throw problem('HUB');
        if(!candidate.alive())throw problem('NETWORK');
        repairing=false;
        observeLink(candidate);
        send('LINK OK');
        return;
      }catch(e){
        if(ending)return;
        if(candidate)await candidate.close();
        const code=connectionCode(e);
        if(code!=='NETWORK'){fail(code);return;}
      }
    }
    if(!ending)fail('RETRY_LIMIT');
  }
  async function launch(first){
    started=true;
    if(process.platform!=='win32'||process.argv.length!==3||!/^LOGIN [a-f0-9]{64}$/.test(first))throw problem('CONFIG');
    try{require('../host.cjs').verifyEngine(engine);}catch{throw problem('PACKAGE');}
    profile=read(process.argv[2]);
    c=client(profile.ca);
    const live=await open(profile,p=>{link=p;if(ending)void p.close();});
    if(ending){await live.close();return;}
    observeLink(live);
    // Authenticate in parallel with the independent native certificate check.
    send('VERIFY');
    const login=await c.loginLocal(first.slice(6));first='';
    if(ending){await c.logout();return;}
    const health=login.health;
    if(!health?.ready||!health.hub)throw problem('HUB');
    if(ending)return;
    const fingerprint=new crypto.X509Certificate(profile.ca).fingerprint256.replaceAll(':','');
    clearTimeout(watchdog);serverVersion=health.version;ready=true;
    send('BOOT 2 '+login.nonce);
    send('SESSION '+fingerprint+' '+c.sessionCookie());
    send('READY '+ORIGIN+'/#overview');
  }
  // A warm login only owns the session. Enable background work once, after
  // the native window first selects this fully loaded workspace.
  async function activate(){
    if(serverVersion>=11)endRelay=require(path.join(engine,'agent/studio-git.cjs')).relay(c);
    try{device=await auxiliary(profile);}catch{device=null;}
    if(ending)device?.peer.close();
  }
  async function run(encoded){
    if(!activation)throw problem('WINDOWS_POLICY');
    await activation;
    if(ending)return;
    if(approval.signal.aborted)throw problem('CANCELLED');
    if(!device)throw problem('WINDOWS_POLICY');
    const input=context(encoded);
    const result=await smoke({profile,c,...device,engine,folder:__dirname,...input,signal:approval.signal,
      observe:step=>{if(step==='connected'&&!ending)send('TEST OPEN');}});
    if(!ending)send(result.passed?'TEST PASS 6':'TEST FAIL SAMPLE');
  }
  function disarm(){
    watch=null;clearInterval(timer);approval?.abort();
    if(!ending)send('TEST OFF');
  }
  async function arm(encoded){
    try{
      if(!activation)throw problem('WINDOWS_POLICY');
      const active=watch=context(encoded);
      await activation;
      if(ending||watch!==active)return;
      if(!device)throw problem('WINDOWS_POLICY');
      timer=setInterval(poll,4000);timer.unref();
      send('TEST ON');void poll();
    }catch(e){watch=null;if(!ending)send('TEST FAIL '+codeOf(e));}
  }
  async function poll(){
    const active=watch;
    if(!active||claiming||ending||test||!device?.peer.online())return;
    claiming=true;
    try{
      const spec={...active.scope,hostId:active.host.id};
      const job=await c.api('/studio/windows',spec,6000);
      if(job.idle)return;
      if(job.host?.id!==spec.hostId||!job.claim||!job.id||!job.taskId)throw problem('BAD_TASK');
      const close=(passed,receipt)=>c.api('/studio/windows',{...spec,claim:job.claim,id:job.id,passed,receipt},6000);
      if(ending||active!==watch){if(!ending)await close(false);return;}
      const control=approval=new AbortController();
      send('TEST START');
      test=(async()=>{
        let result,reason='SAMPLE';
        try{
          result=await smoke({profile,c,...device,engine,folder:__dirname,scope:active.scope,host:job.host,taskId:job.taskId,
            signal:control.signal,observe:step=>{if(step==='connected'&&!ending)send('TEST OPEN');}});
        }catch(e){reason=codeOf(e);}
        if(!ending){
          try{await close(!!result?.passed,result?.requestId);}catch{result=null;reason='RECEIPT';}
          send(result?.passed?'TEST PASS 6':'TEST FAIL '+(control.signal.aborted?'CANCELLED':reason));
        }
      })().finally(()=>{test=approval=null;});
      await test;
    }catch{if(active===watch){disarm();send('TEST FAIL CHECK');}}
    finally{claiming=false;}
  }
  lines.on('line',line=>{
    if(ending)return;
    if(line.length>16400)return fail('CONFIG');
    if(!started)return void launch(line).catch(e=>fail(connectionCode(e)));
    if(line==='CLOSE'||line==='EXIT'||line==='DETACH'){
      if(test&&line!=='EXIT')return send('KEEP ACTIVE');
      send('CLOSING');return void stop();
    }
    if(!ready)return;
    if(repairing&&line!=='CANCELTEST'&&line!=='STATUS')return;
    if(line==='ACTIVATE'){
      activation??=activate().catch(e=>fail(codeOf(e)));
      return;
    }
    if(line==='STATUS')return send('STATE '+(test?'ACTIVE':'IDLE'));
    if(line==='CANCELTEST'){disarm();return;}
    if(line.startsWith('WINLINK ')&&!test&&!watch)return void arm(line.slice(8));
    if(line.startsWith('WINAPP ')&&!test){
      approval=new AbortController();
      test=run(line.slice(7)).catch(e=>{
        if(!ending)send('TEST FAIL '+(approval.signal.aborted?'CANCELLED':codeOf(e)));
      }).finally(()=>{test=approval=null;});
    }
  });
  const disconnected=()=>{gone=true;void stop();};
  lines.on('close',disconnected);
  process.stdin.on('error',disconnected);process.stdout.on('error',disconnected);
}
module.exports={context,auxiliary};
if(require.main===module)main();
