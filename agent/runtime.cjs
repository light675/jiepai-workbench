'use strict';
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {openDatabase,hash}=require('./database.cjs');
const {reject}=require('./contracts.cts');
const {route}=require('./routes.cjs');
const {tick,recover}=require('./simulation.cjs');
const {createLocal}=require('./local-runs.cjs');
const messages={
  DEPENDENCY_MISSING:'本机协作服务缺少运行依赖，请在程序副本中按文档安装依赖后重启。个人模式仍可使用。',
  NO_SQLITE:'当前 Node.js 缺少 SQLite 支持。请使用已验证的 Node.js 24 并重新启动。',
  INVALID_DIR:'请指定独立的本机数据目录，不能放在程序目录、共享目录或链接内。',
  NEWER_SCHEMA:'运行库来自更新版本，请切回匹配的程序或从备份恢复到新目录。',
  FOREIGN_DB:'指定的文件不是节拍运行库，原件已保留。请选择新目录或核对备份。',
  CORRUPT:'运行库损坏，请保留原件并从校验过的备份恢复到新目录。',
  SCHEMA_MISMATCH:'运行库结构不匹配，请核对版本和备份。',
  IN_USE:'运行库已被另一进程使用。请关闭重复服务或选择新目录。',
  OPEN_FAILED:'运行库未就绪。请核对目录权限、可用空间与迁移前备份。'
};
function policy(env) {
  const enabled=env.JIEPAI_AGENT==='1';
  return Object.freeze({enabled,simulate:enabled && env.JIEPAI_SIMULATE==='1',real:enabled && env.JIEPAI_REAL==='1'});
}
function same(a,b) {
  if (typeof a!=='string' || typeof b!=='string') return false;
  const x=Buffer.from(a),y=Buffer.from(b);
  return x.length===y.length && timingSafeEqual(x,y);
}
function respond(res,status,value) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(value));
}
async function json(req) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')) reject(415,'JSON_ONLY','请使用 JSON 提交。');
  const limit=/^\/api\/agent\/(?:hosting|studio)\//.test(req.url)?8*1024*1024:512*1024;
  // With Connection: close an early response to a still-uploading browser can
  // become ECONNRESET on Windows. Discard bounded overflow without storing it.
  const ceiling=limit+1024*1024;
  if(Number(req.headers['content-length'])>ceiling){req.resume();reject(413,'LIMIT','内容过大，请缩小上下文。');}
  let size=0;
  const buffers=[];
  for await(const chunk of req.iterator({destroyOnReturn:false})) {
    size+=chunk.length;
    if(size>ceiling){req.resume();reject(413,'LIMIT','内容过大，请缩小上下文。');}
    if(size>limit)continue;
    buffers.push(chunk);
  }
  if(size>limit)reject(413,'LIMIT','内容过大，请缩小上下文。');
  try {
    const obj=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(buffers)));
    if (!obj || typeof obj!=='object'||Array.isArray(obj)) throw Error();
    return obj;
  } catch { reject(400,'BAD_JSON','请求内容格式错误。'); }
}
function createRuntime({env=process.env,dir=env.JIEPAI_DATA_DIR,open=openDatabase,manualClock=false,driver,hub}={}) {
  const flags=policy(env), nonce=randomBytes(32).toString('hex');
  let store,errorCode,timer,local,calls,stream,lastCheckpoint=0;
  function advance(now=Date.now()) {
    if(!store)return;
    if(manualClock)store.testClock=now;
    tick(store,flags,now);
    store.automation?.pulse({store,local,calls,flags},now);
    require('./queue.cjs').pulse({store,local,calls,flags},now);
    store.candidateTests?.begin();
    try{require('./cycles.cjs').pulse({store,local,calls,flags},now);}
    finally{store.candidateTests?.end();}
    store.remoteJobs?.pulse(now);
    store.crew?.pulse(now);
    if(store.version>=11)require('./studio.cjs').pulse(store,now);
    store.notices?.pulse(now,manualClock);
    store.lastPulse=now;
    if(now-lastCheckpoint>=30000){
      require('./checkpoints.cjs').periodic(store,now);
      lastCheckpoint=now;
    }
  }
  function start(){
    if(!flags.enabled || store)return;
    try {
      store=open({dir});
      if(store.version>=10){
        store.candidateTests=require('./candidate-check.cjs').create();
        store.automation=require('./rule-scheduler.cjs').create(store,env,manualClock);
        if(!flags.simulate&&env.JIEPAI_NOTICES!=='0')
          store.oracle=require('./oracle-bot.cjs').open(env.JIEPAI_ORACLE_CONFIG,store.folder);
        store.notices=require('./notifications.cjs').create(store,env);
        store.restored=require('./recovery-fence.cjs').apply(store);
      }
      require('./coordinator.cjs').recover(store);
      store.engine=require('./engineering.cjs').createEngineering(store,env.JIEPAI_ENGINE_CONFIG);
      store.apiShapes=require('./api-shapes.cjs').create(store,env);
      recover(store);
      local=createLocal({store,flags,policyFile:env.JIEPAI_EXEC_CONFIG,driver});
      local.recover();
      require('./changesets.cjs').recover(store);
      calls=require('./discussion-calls.cjs').createCalls(store,local);
      calls.recover();
      stream=require('./stream.cjs').createStream(store,{health,active:hub?.active});
      if(hub){
        store.network=require('./nodes.cjs').createNetwork(store,hub);
        store.remoteProbes=require('./remote-probes.cjs').create(store,store.network);
        store.remoteJobs=require('./remote-jobs.cjs').create(store,hub);
        store.terminals=require('./terminals.cjs').create(store,hub);
        hub.attach?.(store);
      }
      if(store.version>=11){
        store.crew=require('./crew.cjs').create({store,local,calls,flags,stream});
        store.studio=require('./studio.cjs').create(store,{hub:!!hub,manualClock,env});
      }
      if(!manualClock)timer=setInterval(()=>{
        try {advance();}
        catch {errorCode='OPEN_FAILED';close();}
      },180).unref();
      errorCode=null;
    } catch(err) {
      close();
      errorCode=Object.hasOwn(messages,err.runtimeCode)?err.runtimeCode:err.code==='MODULE_NOT_FOUND'?'DEPENDENCY_MISSING':'OPEN_FAILED';
    }
  }
  function health(){
    return {ready:!!store,version:store?.version??null,configured:flags,...store?.restored?{accessReset:true}:{},
      ...hub?{hub:true}:{},...env.JIEPAI_ENGINE_CONFIG?{engineering:true}:{},...env.JIEPAI_PROFILE_ISSUE==='1'?{localProfileIssue:true}:{},
      capabilities:{simulate:!!store && flags.simulate,real:!!store&&!!local?.enabled()},code:errorCode??null,reason:messages[errorCode]||''};
  }
  function authorize(req,origin) {
    if (!flags.enabled) reject(404,'DISABLED','未开启 Agent 工作空间。');
    if (!['GET','POST'].includes(req.method)) reject(405,'METHOD','请求方法不受支持。');
    if ((req.method==='POST' || req.headers.origin) && req.headers.origin!==origin) reject(403,'ORIGIN','仅接受同源请求。');
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin') reject(403,'ORIGIN','来源不符合要求。');
    if (!same(req.headers['x-jiepai-client'],nonce)) reject(401,'RELOAD','服务已重新启动，请刷新页面核对运行状态。');
  }
  async function handle(req,res,origin) {
    try {
      authorize(req,origin);
      if (req.method==='GET' && req.url==='/api/agent/health') return respond(res,200,health());
      if(!store) reject(503,errorCode,messages[errorCode]);
      const key=hub?.ownerId||req.headers['x-jiepai-owner'],seat=req.headers['x-jiepai-seat'];
      if (!seat&&(!key || !/^[a-f0-9-]{36}$/.test(key))) reject(401,'IDENTITY','请先确认本地工作区身份。');
      const body=req.method==='POST'?await json(req):{};
      const actor=seat?require('./actors.cjs').principal(store.db,origin,seat):{owner:hash(key),source:origin};
      if(hub){
        hub.verify(req);
        if(actor.owner!==hash(hub.ownerId)||origin!==hub.origin)reject(403,'HUB','当前身份无权访问。');
      }
      const verifySeat=seat?()=>require('./actors.cjs').principal(store.db,origin,seat):null;
      const result=await route({store,flags,actor,body,local,calls,stream,method:req.method,url:new URL(req.url,origin),verifySeat,session:hub?.session(req)});
      respond(res,200,result);
    } catch(error) {
      if (error.expose) return respond(res,error.status,{error:error.code,message:error.message,details:error.details});
      respond(res,500,{error:'INTERNAL',message:'操作未完成。请检查本机服务并核对运行状态。'});
    }
  }
  function disconnect(){stream?.close();stream=null;}
  function upgrade(req,socket,head){
    if(!stream)return socket.destroy();
    if(hub&&req.url==='/node/v1')return store.network.upgrade(req,socket,head);
    if(hub&&req.url==='/hub/console/v1')return store.terminals.upgrade(req,socket,head,hub.session(req));
    stream.upgrade(req,socket,head,hub?.origin,hub?.session(req));
  }
  const close=()=>{ clearInterval(timer);disconnect();store?.crew?.close();store?.studio?.close();store?.candidateTests?.close();store?.notices?.close();store?.terminals?.close();store?.network?.close();store?.apiShapes?.close();store?.reviewer?.close();calls?.close();calls=null;local?.close();local=null;store?.automation?.close();store?.close();store=null; };
  const monitor=()=>store?require('./supervision.cjs').summary(store):null;
  // Native clients can receive the same runtime nonce as the authenticated HTML.
  // Keep it separate from health(), which is also used by local status probes.
  function desktopBootstrap(){
    if(!hub||!flags.enabled||!store)reject(503,'HUB','主控未就绪。');
    return {nonce,health:health()};
  }
  return {flags,start,health,authorize,handle,close,advance,upgrade,disconnect,monitor,desktopBootstrap,html:body=>flags.enabled
    ?Buffer.from(body.toString('utf8').replace('name="jiepai-runtime" content="off"','name="jiepai-runtime" content="'+nonce+'"'))
    :body};
}
module.exports={createRuntime,policy,reject,respond,same};
