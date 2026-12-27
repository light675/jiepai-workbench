'use strict';
// Owned by the native application. No HTTP or web-message bridge into Windows.
const crypto=require('node:crypto'),path=require('node:path'),readline=require('node:readline');
const {ORIGIN,client}=require('./client.cjs');
const {open,read}=require('./tunnel.cjs');
const {smoke}=require('./windows-test.cjs');
const engine=path.resolve(__dirname,'../app');
const problem=code=>Object.assign(Error(code),{code});
const codeOf=e=>/^[A-Z_0-9]{2,42}$/.test(e?.code||'')?e.code:'CHECK';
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
  let started=false,ready=false,ending=false,gone=false,c,link,profile,device,test,approval;
  const send=s=>{if(!gone&&!process.stdout.destroyed)process.stdout.write('JP1 '+s+'\n');};
  const lines=readline.createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity});
  const watchdog=setTimeout(()=>fail('CONNECT'),48000);
  async function stop(){
    if(ending)return;
    ending=true;clearTimeout(watchdog);
    lines.close();process.stdin.pause();process.stdin.unref?.();
    approval?.abort();
    device?.peer.close();
    if(ready&&link?.alive())try{await c.logout();}catch{}
    await link?.close();
    send('STOPPED');
  }
  function fail(code){
    if(!ending){send('ERROR '+code);process.exitCode=1;void stop();}
  }
  async function launch(first){
    started=true;
    if(process.platform!=='win32'||process.argv.length!==3||!/^LOGIN [a-f0-9]{64}$/.test(first))throw problem('CONFIG');
    try{require('../host.cjs').verifyEngine(engine);}catch{throw problem('PACKAGE');}
    profile=read(process.argv[2]);
    c=client(profile.ca);
    const live=await open(profile,p=>{link=p;if(ending)void p.close();},c);
    if(ending){await live.close();return;}
    live.done.then(()=>{if(!ending)fail('CONNECT');});
    await c.login(first.slice(6));first='';
    if(ending){await c.logout();return;}
    const health=await c.api('/health');
    if(!health?.ready||!health.hub)throw problem('HUB');
    // Missing or expired Windows test permission never blocks the project UI.
    try{device=await auxiliary(profile);}catch{device=null;}
    if(ending){device?.peer.close();return;}
    const fingerprint=new crypto.X509Certificate(profile.ca).fingerprint256.replaceAll(':','');
    clearTimeout(watchdog);ready=true;
    send('SESSION '+fingerprint+' '+c.sessionCookie());
    send('READY '+ORIGIN+'/#overview');
  }
  async function run(encoded){
    if(!device)throw problem('WINDOWS_POLICY');
    const input=context(encoded);
    const result=await smoke({profile,c,...device,engine,folder:__dirname,...input,signal:approval.signal,
      observe:step=>{if(step==='connected'&&!ending)send('TEST OPEN');}});
    if(!ending)send(result.passed?'TEST PASS 6':'TEST FAIL SAMPLE');
  }
  lines.on('line',line=>{
    if(ending)return;
    if(line.length>16400)return fail('CONFIG');
    if(!started)return void launch(line).catch(e=>fail(codeOf(e)));
    if(line==='CLOSE'||line==='EXIT'||line==='DETACH'){
      if(test&&line!=='EXIT')return send('KEEP ACTIVE');
      send('CLOSING');return void stop();
    }
    if(!ready)return;
    if(line==='STATUS')return send('STATE '+(test?'ACTIVE':'IDLE'));
    if(line==='CANCELTEST'){approval?.abort();return;}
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
