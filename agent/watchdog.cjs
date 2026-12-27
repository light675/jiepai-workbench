'use strict';
// Separate, opt-in process. No install, scheduled task or network control port.
// Commands operate on the selected data directory only.
const fs=require('node:fs'),path=require('node:path');
const {fork}=require('node:child_process');
const {randomUUID,randomInt}=require('node:crypto');
const {checkedPath,defaultDir}=require('./database.cjs');
const {alive}=require('./managed-process.cjs');
const maxRestarts=3,windowMs=10*60000;
function safeFile(folder,name){
  const target=path.join(folder,name);
  for(const ext of ['','-wal','-shm','-journal']){
    const stat=fs.lstatSync(target+ext,{throwIfNoEntry:false});
    if(stat&&(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1))throw Error('监控记录目录异常。');
  }
  return target;
}
function open(dir=defaultDir(),readOnly=false){
  const folder=checkedPath(dir);
  if(!readOnly)fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const file=safeFile(folder,'watch-state.sqlite');
  if(readOnly&&!fs.existsSync(file))return null;
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(file,{readOnly});
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000');
  if(!readOnly)db.exec(`PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS control (singleton INTEGER PRIMARY KEY, desired TEXT NOT NULL, phase TEXT NOT NULL,
      serial INTEGER NOT NULL, last_at INTEGER NOT NULL, pid INTEGER, session TEXT, pulse INTEGER, failures TEXT NOT NULL,
      cooldown INTEGER NOT NULL, note TEXT NOT NULL, evidence TEXT NOT NULL) STRICT;
    INSERT OR IGNORE INTO control VALUES(1,'run','new',0,0,NULL,NULL,NULL,'[]',0,'','{}');
    CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY, at INTEGER, phase TEXT, message TEXT) STRICT;`);
  function read(){
    const row=db.prepare('SELECT * FROM control WHERE singleton=1').get();
    return {...row,failures:JSON.parse(row.failures),evidence:JSON.parse(row.evidence)};
  }
  function write(update,now=Date.now()){
    db.exec('BEGIN IMMEDIATE');
    try{
      const old=read();
      const r={...old,...update(old)};
      db.prepare(`UPDATE control SET desired=?,phase=?,serial=serial+1,last_at=?,pid=?,session=?,pulse=?,failures=?,
        cooldown=?,note=?,evidence=? WHERE singleton=1`)
        .run(r.desired,r.phase,now,r.pid,r.session,r.pulse,JSON.stringify(r.failures),r.cooldown,r.note,JSON.stringify(r.evidence));
      if(r.phase!==old.phase||r.note!==old.note)db.prepare('INSERT INTO log(at,phase,message) VALUES(?,?,?)').run(now,r.phase,r.note);
      db.exec('COMMIT');return read();
    }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}
  }
  const close=()=>db.close();
  const history=()=>db.prepare('SELECT at,phase,message FROM log ORDER BY seq DESC LIMIT 25').all();
  return {db,folder,read,write,history,close};
}
function view(folder){
  const c=open(folder,true);
  if(!c)return {configured:false};
  try{
    const status=c.read();
    return {...status,configured:true,history:c.history(),alive:alive(status.pid)};
  }finally{c.close();}
}
function plan(old,exit,now=Date.now(),jitter=randomInt(501)){
  const base={pid:null,session:null,pulse:null};
  if(old.desired==='stop'||exit.clean)return {...base,desired:'stop',phase:'stopped',note:'已按用户或正常退出请求停机。',cooldown:0};
  if(!exit.confirmed)return {desired:'hold',phase:'uncertain',note:'入口进程退出状态未知，请核对后恢复。',cooldown:0};
  if(exit.fatal)return {...base,desired:'hold',phase:'held',note:'服务配置、数据库或监听异常，请先核对。',cooldown:0};
  const failures=old.failures.filter(at=>at>now-windowMs);
  if(failures.length>=maxRestarts)return {...base,failures,desired:'hold',phase:'held',cooldown:0,note:'达到十分钟内三次重启上限，请人工核对。'};
  const cooldown=now+2000*2**failures.length+jitter;
  return {...base,failures:[...failures,now],phase:'cooling',cooldown,note:'服务异常退出，冷却后重开，未确认的作业仍待核对。'};
}
function control(dir,action){
  if(action==='status')return view(dir);
  if(action!=='stop')throw Error('未知监控命令。');
  const c=open(dir);
  try{return c.write(()=>({desired:'stop',phase:'stopping',note:'收到本机手动停止指令。'}));}finally{c.close();}
}
function launch({dir=defaultDir(),env=process.env,resume=false,onChange=()=>{},onChild=()=>{}}={}){
  if(env.JIEPAI_AGENT!=='1'||!Number.isInteger(Number(env.JIEPAI_PORT))||Number(env.JIEPAI_PORT)<1||Number(env.JIEPAI_PORT)>65535)
    throw Error('请显式启用本机服务并设置固定回环端口。');
  const c=open(dir),lock=new (require('node:sqlite').DatabaseSync)(safeFile(c.folder,'watch-owner.sqlite'));
  try{
    lock.exec('BEGIN IMMEDIATE');
    const snapshot=c.read();
    if(snapshot.pid&&alive(snapshot.pid))throw Error('发现相同进程号，需要核对旧实例，未创建第二个主控。');
    if(!resume&&snapshot.desired!=='run')throw Error('上次已停止或等待核对。检查现场后使用 resume。');
    if(resume)c.write(()=>({desired:'run',phase:'new',failures:[],cooldown:0,pid:null,note:'经本机明确请求恢复监控。'}));
  }catch(e){lock.close();c.close();throw e;}
  let child=null,closed=false,shutting=false,timer,done;
  const finished=new Promise(resolve=>{done=resolve;});
  function end(){
    if(closed)return;
    closed=true;clearInterval(timer);
    const data=c.read();lock.close();c.close();done(data);
  }
  function halt(){
    if(!child||shutting)return;
    shutting=true;
    if(child.connected)child.send({op:'stop'},()=>{});
  }
  function stop(){
    if(closed)return;
    c.write(()=>({desired:'stop',phase:'stopping',note:'收到手动停止请求，等待子服务退出。'}));halt();if(!child)end();
  }
  function boot(){
    const id=randomUUID(),now=Date.now();
    // Recheck the durable stop under the same lock that records intent.
    const r=c.write(old=>old.desired==='run'?{session:id,phase:'starting',pulse:now,note:'正在启动本机服务。'}:{});
    if(r.session!==id)return;
    shutting=false;
    child=fork(path.join(__dirname,'service-host.cjs'),[],{execArgv:[],windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],
      env:{...env,JIEPAI_DATA_DIR:c.folder,JIEPAI_SERVICE_SESSION:id}});
    const cp=child;
    onChild(cp);
    c.write(()=>({pid:cp.pid||null}));
    let ended=false,fatal=false;
    function finish(info){
      if(ended||closed)return;
      ended=true;child=null;
      const state=c.write(old=>plan(old,{...info,fatal}));
      onChange(state);
      if(state.desired!=='run')end();
    }
    cp.once('error',()=>{if(!cp.pid){fatal=true;finish({confirmed:true});}});
    cp.once('exit',(code,signal)=>finish({confirmed:true,clean:!fatal&&code===0&&!signal}));
    cp.on('message',msg=>{
      if(ended||closed||msg?.session!==id||child!==cp)return;
      if(msg.op==='fatal'){
        fatal=true;
        c.write(()=>({phase:'held',note:'主控启动检查失败。'}));
        halt();return;
      }
      if(msg.op!=='health'||!msg.evidence)return;
      const status=c.write(old=>old.desired!=='run'?{}:{phase:msg.ready?'online':'degraded',pulse:Date.now(),evidence:msg.evidence,
        note:msg.ready?'调度心跳正常。':'运行服务需要核对，未补发任务。'});
      onChange(status);
      if(!msg.ready){fatal=true;halt();}
    });
  }
  function poll(){
    if(closed)return;
    const r=c.read(),now=Date.now();
    if(r.desired!=='run'){
      if(!child){
        if(r.desired==='stop')c.write(()=>({phase:'stopped',note:'手动关闭，保持停机。'}));
        end();
      }else halt();
    }else if(!child&&now>=r.cooldown)boot();
    else if(child&&r.pulse&&now-r.pulse>30000&&r.phase!=='uncertain'){
      // Never infer completion from silence or signal an unverified PID.
      c.write(()=>({phase:'uncertain',note:'心跳延迟，保留现场。先核查进程与存储，未并发重启。'}));
    }
  }
  timer=setInterval(poll,350);poll();
  return {stop,finished,read:()=>c.read()};
}
if(require.main===module){
  const command=process.argv[2]||'status';
  try{
    if(['status','stop'].includes(command))console.log(JSON.stringify(control(defaultDir(),command),null,2));
    else if(['start','resume'].includes(command)){
      const monitor=launch({resume:command==='resume'});
      process.once('SIGINT',monitor.stop);process.once('SIGTERM',monitor.stop);
      monitor.finished.then(r=>{console.log(r.phase,r.note);if(r.desired==='hold')process.exitCode=2;});
    }else throw Error('可用命令为 start、status、stop、resume。');
  }catch(e){console.error(e.runtimeCode||e.code||e.message);process.exitCode=1;}
}
module.exports={open,view,control,plan,launch,maxRestarts};
