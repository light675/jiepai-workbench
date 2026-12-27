'use strict';
// One owned, private loopback process per desktop service. No system service, downloads or inherited API tokens.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {randomUUID}=require('node:crypto');
const {terminate}=require('./managed-process.cjs');
const {object,ensure,integer}=require('./contracts.cts');
const {binaryHash}=require('./permit.cjs');
const F=require('./workbox.cjs');
const Roles=require('./role-models.cjs');
function read(file){
  ensure(F.regular(file).size<=512*1024);
  return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
}
function runtime(policyFile,resource){
  const dir=F.folder(path.dirname(policyFile)),file=path.join(dir,'ollama-runtime.json');
  if(!fs.existsSync(file))return null;
  const r=read(file);
  object(r,['exe','binaryHash','models','port']);
  integer(r.port,1024,65535);
  ensure(process.platform==='win32'&&path.basename(r.exe).toLowerCase()==='ollama.exe'&&
    path.isAbsolute(r.exe)&&!F.inside(dir,r.exe)&&/^[a-f0-9]{64}$/.test(r.binaryHash));
  F.regular(r.exe);F.folder(path.dirname(r.exe));F.folder(r.models);
  ensure(!F.inside(r.models,dir)&&!F.inside(dir,r.models));
  const p=read(resource.profileFile);
  ensure(path.dirname(resource.profileFile)===dir&&p.localOnly===true&&
    Object.keys(p.providers).length===1&&p.providers.localbench?.endpoint==='http://127.0.0.1:'+r.port+'/v1');
  return r;
}
async function freePort(port){
  const socket=net.createServer();
  return new Promise(resolve=>{
    socket.on('error',()=>resolve(false));
    socket.listen({host:'127.0.0.1',port,exclusive:true},()=>socket.close(()=>resolve(true)));
  });
}
function localNames(tags){
  ensure(Array.isArray(tags?.models));
  const names=new Set();
  for(const m of tags.models){
    const n=m?.name;
    if(m?.remote_model||m?.remote_host||typeof n!=='string'||n.includes('#')||/(?:-|:)cloud$/i.test(n))continue;
    try{Roles.identifier('localbench/'+n);names.add(n);}catch{/* Never pass a malformed name to the CLI. */}
  }
  return [...names].sort();
}
function host(policyFile,folder){
  let child,boot,stopped=false,launchId,signature;
  function live(id){
    return !!id&&id===launchId&&!!child?.pid&&child.exitCode===null&&child.signalCode===null&&!stopped;
  }
  function stop(){
    stopped=true;
    if(child)terminate(child);
    process.removeListener('exit',exit);
  }
  function exit(){if(child?.pid&&child.exitCode===null&&child.signalCode===null)try{child.kill();}catch{}}
  async function start(r){
    if(stopped||!await freePort(r.port))throw Error('BUSY');
    if(stopped||binaryHash(r.exe)!==r.binaryHash)throw Error('CHANGE');
    const home=path.join(folder,'ollama-host');
    if(!fs.existsSync(home))fs.mkdirSync(home,{mode:0o700});
    F.folder(home);
    const {SystemRoot,WINDIR,PATH,ProgramFiles,ProgramData,SystemDrive}=process.env;
    const env={SystemRoot,WINDIR,PATH,ProgramFiles,ProgramData,SystemDrive,USERPROFILE:home,HOME:home,
      LOCALAPPDATA:home,APPDATA:home,TEMP:home,TMP:home,CUDA_CACHE_DISABLE:'1',OLLAMA_MODELS:r.models,
      OLLAMA_HOST:'127.0.0.1:'+r.port,OLLAMA_NO_CLOUD:'1',OLLAMA_NOPRUNE:'1',OLLAMA_KEEP_ALIVE:'1m',
      OLLAMA_NUM_PARALLEL:'1',NO_PROXY:'localhost,127.0.0.1'};
    const cp=spawn(r.exe,['serve'],{cwd:home,env,stdio:'ignore',windowsHide:true,shell:false});
    child=cp;launchId=randomUUID();signature=JSON.stringify(r);
    process.once('exit',exit);
    const clear=()=>{if(child===cp){child=null;launchId=null;process.removeListener('exit',exit);}};
    cp.once('error',clear);cp.once('close',clear);
  }
  async function probe(resource,signal){
    try{
      const r=runtime(policyFile,resource);
      if(!r)return null;
      if(!live(launchId)){
        if(!boot)boot=start(r).finally(()=>{boot=null;});
        await boot;
      }
      if(signature!==JSON.stringify(r))throw Error('CHANGE');
      const id=launchId;
      for(let i=0;i<42&&live(id)&&!signal.aborted;i++){
        let response;
        try{
          response=await fetch('http://127.0.0.1:'+r.port+'/api/tags',{credentials:'omit',redirect:'error',
            signal:AbortSignal.any([signal,AbortSignal.timeout(1200)])});
        }catch{await delay(200);continue;}
        if(!response.ok||!live(id))throw Error('OFFLINE');
        const models=localNames(await response.json());
        if(!models.length||models.length>8192)throw Error('NO_MODEL');
        if(!live(id))throw Error('OFFLINE');
        return {models,id};
      }
      throw Error('OFFLINE');
    }catch(e){
      throw Object.assign(Error('本机 Ollama 未就绪，请检查程序版本、模型与专用端口。'),
        {reason:['NO_MODEL','CHANGE'].includes(e.message)?e.message:'OFFLINE'});
    }
  }
  return {probe,live,stop};
}
module.exports={host,localNames};
