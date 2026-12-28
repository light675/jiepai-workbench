'use strict';
const path=require('node:path'),fs=require('node:fs'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process'),{setTimeout:pause}=require('node:timers/promises');
const {ORIGIN}=require('./client.cjs');
const host='127.0.0.1';
const fail=code=>Object.assign(new Error(code),{code});
function read(dir){
  if(process.platform!=='win32'||!/^[A-Za-z]:\\/.test(dir)||path.relative(fs.realpathSync(dir),dir))throw fail('PROFILE');
  const load=file=>{
    const f=path.join(dir,file),st=fs.lstatSync(f);
    if(!st.isFile()||st.nlink!==1||st.size>16384)throw fail('PROFILE');
    return fs.readFileSync(f);
  };
  const opt=JSON.parse(load('connection.json')),ca=load('trust.pem');
  const pin=new crypto.X509Certificate(ca).fingerprint256.replaceAll(':','');
  if(opt.version!==1||opt.origin!==ORIGIN||opt.certificate!==pin||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,60}$/.test(opt.alias))throw fail('PROFILE');
  return {dir,alias:opt.alias,ca};
}
function spawnSsh(args,options={}){
  const exe=path.join(process.env.SystemRoot,'System32/OpenSSH/ssh.exe');
  const shared=['-T','-N','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no','-o','ForwardX11=no',
    '-o','ExitOnForwardFailure=yes','-o','ServerAliveInterval=12','-o','ServerAliveCountMax=2','-o','ConnectTimeout=10',
    '-o','ControlMaster=no','-o','PermitLocalCommand=no','-o','PasswordAuthentication=no','-o','RequestTTY=no'];
  const keys=/^(SystemRoot|Windir|UserProfile|LocalAppData|ProgramData|ProgramFiles|HomeDrive|HomePath|Temp|Tmp|SystemDrive|AllUsersProfile)$/i;
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>keys.test(k)));
  const relay=options.relay,listen=relay||options.hub;
  const proc=spawn(exe,[...shared,...(listen?['-v']:[]),...args],{shell:false,windowsHide:true,
    stdio:listen?['ignore','ignore','pipe']:'ignore',env,cwd:relay||path.dirname(exe)});
  // Retain fixed error classes only. Never forward or save raw SSH diagnostics.
  let confirmed=false,tail='',issue='';
  const success=relay?/remote forward success for: listen 127\.0\.0\.1:17648\b/:
    /Local forwarding listening on 127\.0\.0\.1 port 17646\b/;
  if(listen)proc.stderr.on('data',data=>{
    if(confirmed)return;
    const s=tail+data.toString('ascii');
    if(/host key verification failed|remote host identification has changed|no matching host key/i.test(s))issue='SSH_TRUST';
    else if(/permission denied|authentication failed|bad permissions|no more authentication methods/i.test(s))issue='SSH_AUTH';
    else if(/address already in use|cannot listen to port|could not request local forwarding/i.test(s))issue='PORT';
    else if(!issue&&/timed out|timeout during|network is unreachable|connection (?:refused|reset|aborted)|no route to host|could not resolve hostname/i.test(s))issue='NETWORK';
    if(success.test(s)){confirmed=true;tail='';}
    else tail=s.slice(-160);
  });
  let ended=false;
  const done=new Promise(resolve=>{
    const end=()=>{ended=true;resolve();};
    proc.once('exit',end);proc.once('error',end);
  });
  return {alive:()=>!ended,confirmed:()=>confirmed&&!ended,issue:()=>issue,done,
    close:async()=>{if(!ended){proc.kill();await Promise.race([done,pause(2800,null,{ref:false})]);}}};
}
async function available(port){
  const s=net.createServer();
  await new Promise((resolve,reject)=>{
    s.once('error',()=>reject(fail('PORT')));
    s.listen({host,port,exclusive:true},()=>s.close(resolve));
  });
}
// A localized or quiet OpenSSH build may omit its listener diagnostic. Connect
// only to loopback, send no bytes, then let the independently pinned clients
// authenticate. Never re-bind the port while ssh itself is trying to bind.
async function listening(){
  return new Promise(resolve=>{
    const local=net.connect({host,port:17646});
    const finish=ok=>{local.destroy();resolve(ok);};
    local.once('connect',()=>finish(true));
    local.once('error',()=>finish(false));
    local.setTimeout(110,()=>finish(false));
  });
}
async function open(profile,notify){
  await available(17646);
  const link=spawnSsh(['-L','127.0.0.1:17646:127.0.0.1:17646',profile.alias],{hub:true});
  notify?.(link);
  const start=Date.now(),end=start+20000;
  let next=start+1500,checking=false,found=false;
  try{
    while(link.alive()&&Date.now()<end){
      // This signal only schedules TLS handshakes. Both clients still pin the
      // HTTPS leaf independently. No HTTP probe, login page or TLS downgrade.
      if(link.confirmed()||found)return link;
      if(!checking&&Date.now()>=next){
        checking=true;
        listening().then(ready=>{found=ready;},()=>{}).finally(()=>{checking=false;next=Date.now()+120;});
      }
      await pause(30);
    }
    throw fail(link.issue()||(link.alive()?'NETWORK':'CONNECT'));
  }catch(e){await link.close();throw e;}
}
async function reverse(profile,port,signal){
  if(!Number.isInteger(port)||port<1024||port>65535||[17646,17647,17648].includes(port))throw fail('PORT');
  for(const f of ['relay.known_hosts','test-forward']){
    const st=fs.lstatSync(path.join(profile.dir,f));
    if(!st.isFile()||st.nlink!==1||st.size>4096)throw fail('PROFILE');
  }
  await available(17647);
  signal?.throwIfAborted();
  const bridge=spawnSsh(['-L','127.0.0.1:17647:127.0.0.1:17647',profile.alias]);
  let relay,closing;
  const close=()=>closing||=(async()=>{await relay?.close();await bridge.close();})();
  signal?.addEventListener('abort',close,{once:true});
  const end=Date.now()+22000;
  try{
    while(bridge.alive()&&Date.now()<end){
      signal?.throwIfAborted();
      // Check only the local bind. The inner SSH handshake pins the actual server.
      if(!relay){
        let ready=false;
        try{await available(17647);}catch(e){if(e.code!=='PORT')throw e;ready=true;}
        signal?.throwIfAborted();
        if(ready){
          relay=spawnSsh(['-F','none','-o','IdentitiesOnly=yes','-o','IdentityAgent=none',
            '-o','UserKnownHostsFile=./relay.known_hosts','-o','GlobalKnownHostsFile=none',
            '-i','./test-forward','-p','17647','-R','127.0.0.1:17648:127.0.0.1:'+port,'jiepai-relay@127.0.0.1'],
            {relay:profile.dir});
        }
      }
      if(relay?.confirmed())return {close,alive:()=>bridge.alive()&&relay.confirmed()};
      if(relay&&!relay.alive())throw fail('RELAY_AUTH');
      await pause(150);
    }
    throw fail('RELAY');
  }catch(e){await close();throw e;}
}
module.exports={read,open,spawnSsh,available,reverse};
