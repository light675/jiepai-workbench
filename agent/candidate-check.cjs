'use strict';
// The operator supplies a trusted, pinned, read-only test program outside the repository.
// Never execute a script from the candidate tree. Keep the command line and outputs out of model context.
const {execFile}=require('node:child_process');
const {hash}=require('./database.cjs');
const {safeText}=require('./workbox.cjs');
const {check}=require('./bounded-delivery.cjs');
function execute(program,dir,expected,signal){
  const {SystemRoot,WINDIR,TEMP,TMP}=process.env;
  check(!signal.aborted&&!/[*?]/.test(dir+program.path));
  const start=Date.now();
  return new Promise(resolve=>{
    execFile(process.execPath,['--permission','--allow-fs-read='+dir,'--allow-fs-read='+program.path,'--no-addons',program.path],
      {cwd:dir,env:{SystemRoot,WINDIR,TEMP,TMP,LANG:'C',CI:'1'},shell:false,windowsHide:true,timeout:8000,
        encoding:'utf8',maxBuffer:64000,signal,killSignal:'SIGKILL'},(err,stdout,stderr)=>{
        const exit=!err?0:Number.isSafeInteger(err.code)?err.code:null;
        const info={stage:'unverified',exit,signal:err?.signal||null,elapsed:Date.now()-start,
          error:err&&exit===null?'程序未能正常结束':null,outputHash:hash(JSON.stringify([stdout,stderr])),
          node:process.version,os:process.platform,arch:process.arch,program:program.key,programDigest:program.digest};
        try{
          check([0,1].includes(exit)&&!signal.aborted&&!err?.killed&&!err?.signal&&stdout.trim().length>0);
          const scrub=s=>safeText(s.replaceAll(dir,'[受检目录]').replaceAll(program.path,'[固定测试]')
            .replaceAll(dir.replaceAll('\\','\\\\'),'[受检目录]').replaceAll(program.path.replaceAll('\\','\\\\'),'[固定测试]'));
          const out=scrub(stdout),error=scrub(stderr);
          check(out.length<=7000&&error.length<=7000);
          const match=out.trimEnd().split(/\r?\n/).at(-1)===expected;
          if(exit===1&&!match)info.stage='fail';
          if(exit===0&&match&&!error.trim())info.stage='pass';
          info.stdout=out;info.stderr=error;
        }catch{info.error='未获得完整、可留存的测试输出。';}
        resolve(info);
      });
  });
}
function create(){
  const jobs=new Map();
  let closed=false;
  function begin(){
    for(const item of jobs.values())item.visited=false;
  }
  function end(){
    for(const [id,j] of jobs){
      if(!j.visited){j.cancel.abort();jobs.delete(id);}
    }
  }
  function track(id){
    const j=jobs.get(id);
    if(j)j.visited=true;
    return j;
  }
  function launch(id,load){
    if(closed||jobs.has(id))return;
    const cancel=new AbortController();
    const job={cancel,visited:true,state:'running',result:null};
    jobs.set(id,job);
    const test=side=>{
      check(!closed&&!cancel.signal.aborted);
      const {script,v,expected}=load();
      return execute(script,v[side],expected,cancel.signal);
    };
    (async()=>{
      const before=await test('base');
      let after=null;
      if(before.stage==='fail')after=await test('sealed');
      job.result={before,after};job.state='done';
    })().catch(()=>{job.state='unconfirmed';});
  }
  function close(){
    closed=true;
    for(const j of jobs.values())j.cancel.abort();
    jobs.clear();
  }
  return {begin,end,launch,track,close,count:()=>jobs.size};
}
module.exports={create,execute};
