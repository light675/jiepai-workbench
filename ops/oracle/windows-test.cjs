'use strict';
const http=require('node:http'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {reverse}=require('./tunnel.cjs');
const failure=code=>Object.assign(Error(code),{code});
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
function program(dir){
  const file=path.join(dir,'WindowsSmoke.exe'),s=fs.lstatSync(file);
  if(!s.isFile()||s.nlink!==1||s.size>524288||path.relative(fs.realpathSync(file),file))throw failure('PROGRAM');
  return {file,program:digest(fs.readFileSync(file))};
}
function run(dir,pinned,signal){
  const p=program(dir);
  if(p.program!==pinned||signal.aborted)throw failure('PROGRAM');
  const keys=/^(systemroot|windir|temp|tmp|systemdrive)$/i;
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>keys.test(k)));
  return new Promise(resolve=>{
    // No input, arguments, inherited program paths or stdio. The only filename is compiled in.
    const app=spawn(p.file,[],{windowsHide:true,shell:false,stdio:'ignore',cwd:dir,env});
    const cancel=()=>app.kill();
    signal.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,12000);
    function end(code){
      clearTimeout(timer);signal.removeEventListener('abort',cancel);
      resolve(code===0&&!signal.aborted);
    }
    app.once('error',()=>end(-1));app.once('close',end);
  });
}
async function arm({permit,binding,keys,protocol,signal,execute}){
  const until=Date.now()+40000;
  let consumed=false;
  const server=http.createServer({maxHeaderSize:2048,requestTimeout:3000,headersTimeout:2000},async(req,res)=>{
    const refuse=()=>{res.writeHead(403,{Connection:'close'});res.end();};
    try{
      if(req.method!=='POST'||req.url!=='/v1/smoke'||req.socket.remoteAddress!=='127.0.0.1'||
        req.headers.host!=='127.0.0.1:17648'||req.headers['content-type']!=='application/json')return refuse();
      const parts=[];let size=0;
      for await(const b of req){if((size+=b.length)>1024)return refuse();parts.push(b);}
      const body=JSON.parse(Buffer.concat(parts));
      if(!body||Object.keys(body).sort().join()!=='binding,challenge,mac'||body.binding!==binding||
        ![body.challenge,body.mac].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))return refuse();
      const expected=protocol.mac(permit,binding,body.challenge);
      if(signal.aborted||consumed||Date.now()>until||!crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(body.mac)))return refuse();
      consumed=true;
      const start=performance.now(),passed=await execute();
      if(signal.aborted)return refuse();
      const result={passed,checks:passed?6:0,elapsed:Math.round(performance.now()-start)};
      const signature=crypto.sign(null,protocol.transcript(binding,body.challenge,result),keys.secret).toString('base64');
      res.writeHead(200,{'Content-Type':'application/json',Connection:'close'});
      res.end(JSON.stringify({...result,signature}));
    }catch{if(!res.headersSent)refuse();else res.destroy();}
  });
  server.maxConnections=4;server.setTimeout(16000);
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen({host:'127.0.0.1',port:0,exclusive:true},resolve);
  });
  const port=server.address().port;
  let done;
  const close=()=>done||=new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
  signal.addEventListener('abort',close,{once:true});
  return {port,close,consumed:()=>consumed};
}
async function smoke({profile,c,keys,peer,engine,folder,scope,host,taskId,signal,observe}){
  const protocol=require(path.join(engine,'agent/windows-checks.cjs'));
  if(process.platform!=='win32'||host.status!=='active'||!peer?.online())throw failure('WINDOWS_OFFLINE');
  const {program:pinned}=program(folder);
  const s={instance:scope.instance,generation:scope.generation,projectId:scope.projectId};
  const plan=await c.api('/nodes/windows-test?'+new URLSearchParams(s));
  if(!plan.enabled||plan.device!==keys.id||plan.program!==pinned)throw failure('WINDOWS_POLICY');
  const permit=crypto.randomBytes(32).toString('hex');
  const spec={...s,taskId,hostId:host.id,expectedRevision:host.revision,digest:host.digest,
    device:keys.id,requestId:crypto.randomUUID(),program:pinned,confirmed:true,permit};
  const binding=protocol.context(spec);
  const own=new AbortController();
  const guard=AbortSignal.any([own.signal,AbortSignal.timeout(40000),...(signal?[signal]:[])]);
  const local=await arm({permit,binding,keys,protocol,signal:guard,
    execute:()=>peer.online()&&run(folder,pinned,guard)});
  let relay;
  try{
    guard.throwIfAborted();
    relay=await reverse(profile,local.port,guard);
    if(!peer.online()||!relay.alive())throw failure('WINDOWS_OFFLINE');
    observe?.('connected');
    const result=await c.api('/nodes/windows-test',spec,21000);
    guard.throwIfAborted();
    if(!local.consumed()||result.binding!==binding||result.requestId!==spec.requestId||
      result.device!==keys.id||result.program!==pinned||result.taskId!==taskId)throw failure('WINDOWS_UNVERIFIED');
    const {passed,checks,elapsed,signature}=result;
    const proof=protocol.verify(keys.publicKey,binding,result.challenge,{passed,checks,elapsed,signature});
    if(result.proof!==proof.proof)throw failure('WINDOWS_UNVERIFIED');
    return {passed,checks,elapsed,revision:host.revision,requestId:spec.requestId,proof:result.proof};
  }finally{
    own.abort();
    await Promise.all([local.close(),relay?.close()]);
    observe?.('closed');
  }
}
module.exports={arm,program,run,smoke};
