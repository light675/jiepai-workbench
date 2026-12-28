'use strict';
const {spawn}=require('node:child_process');
const {reject}=require('./contracts.cts');
const {StringDecoder}=require('node:string_decoder');
const path=require('node:path');
// Node treats a timeout larger than signed int32 as ~1 ms. A device permit
// can last much longer. Keep one timer, and re-check the absolute deadline
// after each slice, including after the machine wakes from sleep.
const MAX_TIMER=0x7fffffff;
function deadlineTimer(deadline,expire,unref=false){
  let timer;
  function arm(){
    const left=deadline-Date.now();
    timer=setTimeout(()=>{
      if(Date.now()<deadline)arm();
      else expire();
    },Math.max(1,Math.min(MAX_TIMER,left)));
    if(unref)timer.unref();
  }
  arm();
  return ()=>clearTimeout(timer);
}
function alive(pid) {
  if(!Number.isSafeInteger(pid)||pid<1)return false;
  try{process.kill(pid,0);return true;}catch(error){return error.code!=='ESRCH';}
}
// Only signal the live child that we started. Never kill a PID recovered from a previous process.
function terminate(child) {
  if(!child.pid||child.exitCode!==null||child.signalCode!==null)return;
  if(process.platform==='win32'){
    const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe');
    const stop=spawn(exe,['/PID',String(child.pid),'/T','/F'],{windowsHide:true,shell:false,stdio:'ignore'});
    stop.on('error',()=>{try{child.kill();}catch{/* Await close or require reconciliation. */}});
    stop.on('close',code=>{if(code)try{child.kill();}catch{/* Same rule. */}});
  }else {
    try{process.kill(-child.pid,'SIGKILL');}catch{try{child.kill('SIGKILL');}catch{/* Report uncertainty. */}}
  }
}
function launch({exe,args,cwd,env,stdin='',timeoutMs,timeoutReason='TIMEOUT',onLine=()=>{},onPid=()=>{},signal,limit=2*1024*1024}){
  if(signal?.aborted)reject(409,'CANCELLED','已取消启动。');
  const cp=spawn(exe,args,{env,cwd,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],detached:process.platform!=='win32'});
  const decode=new StringDecoder('utf8');
  let pending='',stderr='',bytes=0,stopReason='',ended=false,uncertain,spawnError='',seenExit=false;
  let finish;
  const done=new Promise(resolve=>{finish=resolve;});
  const abort=()=>cancel(signal.reason==='timeout'?'TIMEOUT':signal.reason==='PERMIT_EXPIRED'?'PERMIT_EXPIRED':'CANCELLED');
  const stopTimer=deadlineTimer(Date.now()+timeoutMs,()=>cancel(timeoutReason));
  function settle(code,exitSignal,confirmed){
    if(ended)return;
    ended=true;
    stopTimer();clearTimeout(uncertain);signal?.removeEventListener('abort',abort);
    finish({code,signal:exitSignal||null,confirmed,stopReason,error:spawnError,stderr});
    stderr='';pending='';
  }
  function cancel(reason='CANCELLED'){
    if(ended||stopReason)return;
    stopReason=reason;
    terminate(cp);
    uncertain=setTimeout(()=>settle(null,null,false),8000);
  }
  function line(text){
    if(!text.trim()||ended||stopReason)return;
    try{onLine(text);}catch{cancel('INVALID_OUTPUT');}
  }
  cp.on('spawn',()=>{
    try{onPid(cp.pid);}catch{cancel('PERSIST_FAILED');}
  });
  cp.stdout.on('data',buffer=>{
    if(ended||stopReason)return;
    bytes+=buffer.length;
    if(bytes>limit){cancel('OUTPUT_LIMIT');return;}
    pending+=decode.write(buffer);
    let at;
    while((at=pending.indexOf('\n'))>=0){
      line(pending.slice(0,at).trimEnd());pending=pending.slice(at+1);
    }
  });
  cp.stderr.setEncoding('utf8');
  cp.stderr.on('data',part=>{if(!ended)stderr=(stderr+part).slice(-8192);});
  cp.stdin.on('error',e=>{if(!['EPIPE','EOF','ECONNRESET'].includes(e.code))spawnError='PIPE';});
  cp.on('error',e=>{spawnError=e.code==='ENOENT'?'NO_CLI':'SPAWN';});
  cp.on('exit',()=>{seenExit=true;});
  cp.on('close',(code,exitSignal)=>{
    if(ended)return;
    pending+=decode.end();line(pending);
    settle(code,exitSignal,seenExit||!cp.pid);
  });
  signal?.addEventListener('abort',abort,{once:true});
  cp.stdin.end(stdin,'utf8');
  return {pid:cp.pid,cancel,done};
}
module.exports={launch,alive,terminate,deadlineTimer,MAX_TIMER};
