'use strict';
const {spawn}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {program}=require('./ssh-access.cjs');
const {hash}=require('./database.cjs');
const {ensure}=require('./contracts.cts');
const {command}=require('./oracle-remote.cjs');
const digest=hash(JSON.stringify(['cf69d615dd3d48f8cc31c38d65ad595be0a21406e186a57a3c420ade2ba96b31','1.1.0','single-c2c',3500]));
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
function args(alias){
  ensure(typeof alias==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{1,48}$/.test(alias),'请提供已有的 OpenSSH 配置别名。');
  return ['-T','-a','-x',...['BatchMode=yes','StrictHostKeyChecking=yes','UpdateHostKeys=no','PasswordAuthentication=no',
    'KbdInteractiveAuthentication=no','NumberOfPasswordPrompts=0','ConnectionAttempts=1','ConnectTimeout=6',
    'ControlMaster=no','ControlPath=none','ForwardAgent=no','ClearAllForwardings=yes','PermitLocalCommand=no',
    'RequestTTY=no','LogLevel=ERROR'].flatMap(x=>['-o',x]),alias,command];
}
function exchange(alias,body,signal){
  const options=args(alias);
  return new Promise(resolve=>{
    if(signal?.aborted)return resolve(null);
    const child=spawn(program(),options,{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
    let result='',ended=false;
    const abort=()=>{if(!ended){child.kill();done(null);}};
    const timeout=setTimeout(abort,body.op==='inspect'?12500:24500);
    function done(x){
      if(ended)return;
      ended=true;clearTimeout(timeout);
      signal?.removeEventListener('abort',abort);resolve(x);
    }
    child.on('error',()=>done(null));
    child.stdin.on('error',()=>{});
    child.stdout.on('error',abort);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',s=>{if(result.length+s.length>2048)abort();else result+=s;});
    child.once('close',code=>{
      if(code!==0||ended)return done(null);
      try{done(JSON.parse(result));}catch{done(null);}
    });
    signal?.addEventListener('abort',abort,{once:true});
    child.stdin.end(JSON.stringify(body));
  });
}
async function inspect(alias,challenge=randomBytes(32).toString('hex')){
  ensure(hex(challenge));
  const reply=await exchange(alias,{op:'inspect',challenge});
  if(reply?.state!=='checked'||reply.contract!==digest||!hex(reply.binding))return null;
  return {challenge,contract:digest,binding:reply.binding};
}
function receipt(reply,input){
  if(reply?.state==='blocked')return {state:'not-accepted',reason:'refused',retryable:false};
  if(reply?.state!=='accepted'||reply.contract!==digest||reply.ok!==true||reply.chunks!==1||
    reply.requestId!==input.requestId||reply.digest!==input.digest||reply.textHash!==input.textHash||
    !Number.isSafeInteger(reply.at)||Math.abs(Date.now()-reply.at)>300000)return {state:'unknown'};
  // The existing script confirms ok and chunks. This is a local proof digest, not a QQ message ID.
  return {state:'accepted',at:reply.at,digest:reply.digest,proof:{provider:'dsh-qqbot',chunks:1,ok:true,textHash:input.textHash,
    contract:digest},receiptId:hash(JSON.stringify([reply.contract,reply.requestId,reply.digest,reply.textHash,1,reply.at]))};
}
module.exports={digest,hex,args,exchange,inspect,receipt};
