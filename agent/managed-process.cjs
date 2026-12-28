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
// A project CLI can produce hours of JSONL. Keep only the current frame.
// For a giant tool event discard the contents of opaque log strings while
// retaining the JSON structure, including the tool, identity and error fields
// on either side. The matched keys cannot occur inside a valid JSON string
// (its closing key quote would be escaped). Never abbreviate a response here.
function compactFrame(){
  const payload=/"(?:aggregated_output|stdout|stderr|output|tool_output|tool_result|command|patch|diff|content|thinking_delta|arguments|input|data)"[ \t]{0,24}:[ \t]{0,24}"/g;
  const special=/["\\\u0000-\u001f]/g;
  let carry='',skipping=false,out='',invalid=false;
  function write(chunk,final=false){
    if(invalid)return;
    const text=carry+chunk;
    carry='';
    let i=0;
    while(i<text.length){
      if(!skipping){
        payload.lastIndex=i;
        const next=payload.exec(text);
        // Hold a possible split key and its opening quote for the next chunk.
        const end=next?payload.lastIndex:final?text.length:Math.max(i,text.length-96);
        if(out.length+end-i>4*1024*1024){invalid=true;return;}
        out+=text.slice(i,end);
        if(!next){carry=text.slice(end);return;}
        skipping=true;i=end;
      }else{
        special.lastIndex=i;
        const next=special.exec(text);
        if(!next)return;
        i=next.index;
        if(text[i]==='"'){out+='"';skipping=false;i++;continue;}
        if(text[i]!=='\\'){invalid=true;return;}
        if(i+1===text.length||text[i+1]==='u'&&i+6>text.length){carry=text.slice(i);return;}
        if(text[i+1]==='u'&&/^[0-9a-f]{4}$/i.test(text.slice(i+2,i+6)))i+=6;
        else if(/["\\/bfnrt]/.test(text[i+1]))i+=2;
        else{invalid=true;return;}
      }
    }
  }
  return {write,finish(){write('',true);return invalid||skipping?null:out;}};
}
function launch({exe,args,cwd,env,stdin='',timeoutMs,timeoutReason='TIMEOUT',onLine=()=>{},onPid=()=>{},signal,limit=2*1024*1024,projectStream=false}){
  if(signal?.aborted)reject(409,'CANCELLED','已取消启动。');
  const cp=spawn(exe,args,{env,cwd,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],detached:process.platform!=='win32'});
  const decode=new StringDecoder('utf8');
  let pending='',stderr='',bytes=0,stopReason='',ended=false,uncertain,spawnError='',seenExit=false;
  let finish,large;
  const done=new Promise(resolve=>{finish=resolve;});
  const abort=()=>cancel(signal.reason==='timeout'?'TIMEOUT':signal.reason==='PERMIT_EXPIRED'?'PERMIT_EXPIRED':'CANCELLED');
  const stopTimer=deadlineTimer(Date.now()+timeoutMs,()=>cancel(timeoutReason));
  function settle(code,exitSignal,confirmed){
    if(ended)return;
    ended=true;
    stopTimer();clearTimeout(uncertain);signal?.removeEventListener('abort',abort);
    finish({code,signal:exitSignal||null,confirmed,stopReason,error:spawnError,stderr});
    stderr='';pending='';large=null;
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
  function consume(text,final=false){
    let i=0;
    while(i<text.length||final){
      const end=text.indexOf('\n',i);
      const part=end<0?text.slice(i):text.slice(i,end);
      if(projectStream&&!large&&pending.length+part.length>2*1024*1024){
        large=compactFrame();large.write(pending);pending='';
      }
      if(large)large.write(part);else pending+=part;
      if(end<0&&!final)return;
      const frame=large?large.finish():pending;
      pending='';large=null;
      // Keep draining even if an unrecognizable frame cannot fit. Never
      // accept a terminal success after discarding an unverified event.
      if(frame===null)spawnError='BAD_STREAM';
      else line(frame.trimEnd());
      if(end<0||stopReason)return;
      i=end+1;
    }
  }
  cp.on('spawn',()=>{
    try{onPid(cp.pid);}catch{cancel('PERSIST_FAILED');}
  });
  cp.stdout.on('data',buffer=>{
    if(ended||stopReason)return;
    if(!projectStream&&(bytes+=buffer.length)>limit){cancel('OUTPUT_LIMIT');return;}
    consume(decode.write(buffer));
  });
  cp.stderr.setEncoding('utf8');
  cp.stderr.on('data',part=>{if(!ended)stderr=(stderr+part).slice(-8192);});
  cp.stdin.on('error',e=>{if(!['EPIPE','EOF','ECONNRESET'].includes(e.code))spawnError='PIPE';});
  cp.on('error',e=>{spawnError=e.code==='ENOENT'?'NO_CLI':'SPAWN';});
  cp.on('exit',()=>{seenExit=true;});
  cp.on('close',(code,exitSignal)=>{
    if(ended)return;
    consume(decode.end(),true);
    settle(code,exitSignal,seenExit||!cp.pid);
  });
  signal?.addEventListener('abort',abort,{once:true});
  cp.stdin.end(stdin,'utf8');
  return {pid:cp.pid,cancel,done};
}
module.exports={launch,alive,terminate,deadlineTimer,MAX_TIMER};
