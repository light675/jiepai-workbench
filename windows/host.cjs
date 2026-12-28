'use strict';
// Only the GUI owns these pipes. There is deliberately no HTTP shutdown or privilege endpoint.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs');
const readline=require('node:readline');
const home='127.0.0.1';
const modes={
  app:{port:17644,demo:false,edge:false},
  demo:{port:17645,demo:true,edge:false},
  edge:{port:17642,demo:false,edge:true},
  'edge-demo':{port:17643,demo:true,edge:true}
};

function config(mode,grants,appData,engine,dataRoot){
  if(typeof mode!=='string'||!Object.hasOwn(modes,mode)||!Array.isArray(grants)||grants.length%2||grants.length>6)throw Error('BAD_OPTIONS');
  const spec=modes[mode];
  const args=['--web','--port',String(spec.port)];
  if(spec.demo)args.push('--demo');
  // A desktop override is already the Jiepai directory. It must not alter
  // LOCALAPPDATA inherited by the CLI discovery and account providers.
  if(dataRoot!=null){
    const win=process.platform==='win32';
    if(typeof dataRoot!=='string'||!path.isAbsolute(dataRoot)||/^[\\/]{2}|[\x00-\x1f]/.test(dataRoot)||
       win&&(!/^[a-z]:[\\/]/i.test(dataRoot)||/[<>:"|?*]/.test(dataRoot.slice(2)))||
       dataRoot.split(/[\\/]/).some(part=>part==='.'||part==='..'||win&&/[. ]$/.test(part))||
       path.resolve(dataRoot)===path.dirname(path.resolve(dataRoot)))throw Error('BAD_OPTIONS');
  }
  if(!spec.edge||dataRoot!=null){
    const root=dataRoot??path.join(appData,'Jiepai');
    args.push('--data-dir',spec.edge?path.join(root,(spec.demo?'Demo-':'Agent-')+spec.port):
      path.join(root,'Desktop',spec.demo?'Demo':'Main','Service'));
  }
  for(let i=0;i<grants.length;i+=2){
    if(!['--execution','--engineering','--oracle'].includes(grants[i])||typeof grants[i+1]!=='string')throw Error('BAD_OPTIONS');
    args.push(grants[i],grants[i+1]);
  }
  const options=engine.parse(args,{LOCALAPPDATA:appData});
  return {...spec,options};
}

// Parallel to V10's console check, also account for simulated work, writes, scheduling and delivery.
function activity(server,store,writes){
  if(writes.size)return 'SAVING';
  if(!store||!server.runtime.health().ready)return 'IDLE';
  const monitor=server.runtime.monitor();
  if(monitor?.pending||monitor?.processes?.some(x=>x.alive||['running','stopping','pausing'].includes(x.state)))return 'ACTIVE';
  const db=store.db;
  const any=sql=>!!db.prepare(sql+' LIMIT 1').get();
  if(any("SELECT 1 FROM runs WHERE status IN ('running','pausing','stopping')")||
    any("SELECT 1 FROM notice_outbox WHERE status='sending'")||
    any("SELECT 1 FROM conversation_calls WHERE state IN ('running','stopping')"))return 'ACTIVE';
  if(store.version>=11&&any("SELECT 1 FROM crew_jobs WHERE state IN ('queued','waiting')"))return 'SCHEDULED';
  if(any("SELECT 1 FROM runs WHERE status='queued'")||
    any("SELECT 1 FROM rules WHERE state='enabled'")||
    any("SELECT 1 FROM rule_fires WHERE state IN ('queued','waiting','running')")||
    any("SELECT 1 FROM project_cycles WHERE state='running'")||
    any("SELECT 1 FROM work_orders WHERE held=0 AND state IN ('queued','waiting','blocked','claimable','assigned','running')")||
    any("SELECT 1 FROM notice_outbox WHERE status IN ('queued','retry')"))return 'SCHEDULED';
  return 'IDLE';
}

// An old Edge profile cannot be used as a WebView2 data folder. In compatibility mode
// serve a same-origin presence stream to know when the last dedicated legacy page closed.
// Nothing about browser storage, projects or identity is sent through this stream.
function presence(server,port,notify){
  const id=crypto.randomBytes(24).toString('hex'),prefix='/desktop-presence/'+id;
  const script=prefix+'.js',pages=new Set();
  const asset=Buffer.from("(()=>{let c;function connect(){if(!c)c=new EventSource('"+prefix+"');}"+
    "connect();window.addEventListener('pagehide',()=>{c?.close();c=null;});window.addEventListener('pageshow',connect);})();");
  const decorate=server.runtime.html;
  server.runtime.html=body=>Buffer.from(decorate(body).toString('utf8').replace('</head>','<script defer src="'+script+'"></script></head>'));
  const handler=server.listeners('request');
  assert.equal(handler.length,1);
  let timer,stopped=false;
  function inactive(ms){
    clearTimeout(timer);
    timer=setTimeout(()=>{if(!stopped&&!pages.size)notify('EDGE_CLOSED');},ms);
    timer.unref();
  }
  server.removeListener('request',handler[0]);
  server.on('request',function(req,res){
    if(req.url!==script&&req.url!==prefix)return handler[0].call(this,req,res);
    if(stopped||req.method!=='GET'||req.headers.host!==home+':'+port||
      req.headers['sec-fetch-site']!=='same-origin')return res.writeHead(404).end();
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if(req.url===script)return res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(asset);
    clearTimeout(timer);
    res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'});
    res.write(': ready\n\n');
    pages.add(res);
    if(pages.size===1)notify('EDGE_OPEN');
    res.once('close',()=>{
      pages.delete(res);
      if(!stopped&&!pages.size)inactive(5000);
    });
  });
  return {
    wait(){if(!pages.size)inactive(90000);},
    opened(){return pages.size>0;},
    stop(){stopped=true;clearTimeout(timer);for(const page of pages)page.end();pages.clear();}
  };
}

// Program.CheckComponents pins the exact manifest, integrity checker and runtime in the EXE.
// The checker reads the entire engine tree before the service or its database is opened.
function verifyEngine(app){
  const proof=require(path.join(app,'agent/integrity.cjs')).check(app);
  if(proof.version!=='11.6.6'||proof.system!=='win32-x64'||!Number.isSafeInteger(proof.files)||proof.files<1||
     typeof proof.commit!=='string'||!(/^[a-f0-9]{40}$/.test(proof.commit))||/^0+$/.test(proof.commit))throw Error('PACKAGE');
  return proof;
}

// Called only once the scheduler and write guards allow shutdown. Chromium can
// leave a speculative socket open without ever finishing an HTTP request. It
// must not keep the process (and its single-instance lock) alive after exit.
function closeDesktopServer(server,done){
  server.close(done); // stops accepting and disconnects upgraded sockets first
  server.closeAllConnections();
}

function main(){
  const app=path.resolve(__dirname,'app'),lib=s=>require(path.join(app,s));
  let pipeClosed=false,closing=false,server,store,edge,orphanTimer,booted=false,ready=false;
  const writes=new Set();
  for(const key of Object.keys(process.env))if(/^(?:NODE_|JIEPAI_|ELECTRON_|WEBVIEW2_)/i.test(key))delete process.env[key];
  process.env.NODE_DISABLE_COMPILE_CACHE='1';
  const send=event=>{if(!pipeClosed&&!process.stdout.destroyed)process.stdout.write('JP1 '+event+'\n');};
  const lines=readline.createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity});
  function stop(){
    if(closing)return;
    closing=true;clearInterval(orphanTimer);edge?.stop();
    lines.close();process.stdin.pause();process.stdin.unref?.();
    if(server?.listening){
      closeDesktopServer(server,()=>send('STOPPED'));
    }
  }
  function fail(code){
    if(!closing)send('ERROR '+code);
    process.exitCode=1;stop();
  }
  function status(){
    try{return activity(server,store,writes);}
    catch{return 'CHECK';}
  }
  function parentGone(){
    pipeClosed=true;
    if(closing||orphanTimer)return;
    const check=()=>{
      // If the GUI crashed, finish in-flight callbacks before releasing the runtime.
      if(!['ACTIVE','SAVING'].includes(status()))stop();
    };
    orphanTimer=setInterval(check,1500);
    if(ready||!booted)check();
  }
  function launch(line){
    booted=true;
    let cfg,options,env;
    try{
      verifyEngine(app);
    }catch{return fail('PACKAGE');}
    try{
      const args=JSON.parse(line);
      const engine=lib('agent/desktop.cjs');
      cfg=config(args.mode,args.grants,process.env.LOCALAPPDATA||os.homedir(),engine,args.dataRoot);
      // The shell verified the user-bound marker. If the disk disappeared or
      // the root was redirected in the meantime, do not create a new store.
      if(args.dataRoot!=null){
        const marker=path.join(args.dataRoot,'.jiepai-root');
        const st=fs.lstatSync(marker);
        const id=crypto.createHash('sha256').update((process.env.LOCALAPPDATA||os.homedir()).toUpperCase()).digest('hex').slice(0,24).toUpperCase();
        if(!st.isFile()||st.size<24||st.size>29||path.relative(fs.realpathSync.native(args.dataRoot),args.dataRoot)||
           fs.readFileSync(marker,'utf8').trim()!==id)
          throw Error('BAD_OPTIONS');
      }
      options=cfg.options;
      env=engine.environment(options);
      if(args.mode==='app'&&!options.execution&&typeof args.personal==='string'&&path.isAbsolute(args.personal)&&
         path.basename(args.personal)==='execution.json'&&path.basename(path.dirname(args.personal))==='local'&&fs.existsSync(args.personal)){
        try{
          const permit=lib('agent/permit.cjs').config(args.personal,options.dir);
          if(!permit.spaces)throw Error('PROFILE');
          env=engine.environment({...options,execution:args.personal});
        }catch{
          // Expired or moved local CLI profiles must never prevent users opening their personal projects.
          env.JIEPAI_PROFILE_ISSUE='1';
        }
      }
    }catch{return fail('CONFIG');}
    // The legacy local web service only initializes its database once bind succeeds.
    try{
      process.env.JIEPAI_PORT=String(cfg.port);
      const open=input=>{store=lib('agent/database.cjs').openDatabase(input);return store;};
      server=lib('edge-server.cjs').createServer({dir:options.dir,env,open});
      if(cfg.edge)edge=presence(server,cfg.port,send);
      server.prependListener('request',(req,res)=>{
        if(req.method!=='POST')return;
        writes.add(res);
        const done=()=>writes.delete(res);
        res.once('finish',done);res.once('close',done);
      });
      server.once('error',error=>fail(error.code==='EADDRINUSE'?'PORT':'SERVER'));
      server.listen({host:home,port:cfg.port,exclusive:true},()=>{
        if(pipeClosed)return stop();
        const health=server.runtime.health();
        if(health.code==='IN_USE')return fail('LOCKED');
        ready=true;
        send('READY '+cfg.port+' '+(health.ready?'ONLINE':'PERSONAL'));
        edge?.wait();
      });
    }catch{fail('SERVER');}
  }
  lines.on('line',line=>{
    if(closing)return;
    if(!booted)return line.length>32768?fail('CONFIG'):launch(line);
    if(!ready)return;
    if(line==='OPEN'){edge?.wait();return;}
    if(line==='STATUS'){send('STATE '+status());return;}
    if(!['CLOSE','EXIT','DETACH'].includes(line))return;
    // Recheck on the event loop at the exact point of closing. No second owner can request it over HTTP.
    if(line==='DETACH'&&edge?.opened()){send('KEEP VISIBLE');return;}
    const state=status();
    if(state==='IDLE'||state==='SCHEDULED'&&line==='EXIT'){
      send('CLOSING');return stop();
    }
    send('KEEP '+state);
  });
  lines.on('close',parentGone);
  process.stdin.on('error',parentGone);
  process.stdout.on('error',parentGone);
}
module.exports={modes,config,activity,presence,verifyEngine,closeDesktopServer};
if(require.main===module)main();
