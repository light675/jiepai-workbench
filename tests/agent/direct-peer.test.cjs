'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {labHub,until}=require('../../qa/hub.cjs'),{fixture}=require('../../qa/real-lab.cjs');
const CLI=require('../../agent/cli.cjs'),N=require('../../agent/node-worker.cjs');
const GT=require('../../agent/global-team.cjs'),Peer=require('../../agent/crew-peer.cjs');
const {scope}=require('../../agent/records.cjs');

test('工程调用 · 不降级到旧端的文本协议，不能省去项目标识、夹带命令或延长设备许可',async()=>{
  const scope='a'.repeat(64),work={base:'Demo',parts:[],identity:'3/42',scope:'b'.repeat(64)};
  const s={id:randomUUID(),session:randomUUID(),epoch:2,metrics:{running:[]},
    info:{policy:'p',parallel:1,expires:Date.now()+85000}};
  const sent=[],hub=Peer.hub({assertCurrent:x=>assert.equal(x,s),send:(s,type,m)=>!!sent.push({type,...m})});
  const packet={policy:'p',expires:Date.now()+15000},args={s,packet,scope},id=randomUUID();
  const run=(work,choice=args)=>hub.run(choice,id,'请求',new AbortController().signal,{work});
  assert.deepEqual(await run(undefined,{...args,packet:{...packet,effort:'high'}}),{error:'EFFORT'});
  assert.equal(sent.length,0);
  assert.deepEqual(await run(work),{error:'WORKSPACE'});
  s.crewWork=true;
  for(const invalid of [null,{...work,scope:''},{...work,parts:['..']},
    {...work,base:'/tmp'},{...work,command:'node'}])
    assert.deepEqual(await run(invalid),{error:'WORKSPACE'});
  assert.deepEqual(await run(undefined,{...args,packet:{...packet,work}}),{error:'WORKSPACE'});
  assert.deepEqual(await run(work,{...args,scope:''}),{error:'WORKSPACE'});
  assert.equal(sent.length,0);
  const active=run(work);
  assert.deepEqual(sent[0],{type:'crew-call',...packet,id,work,input:'请求',expires:s.info.expires});
  assert.equal(Object.hasOwn(packet,'work'),false);
  hub.lost(s);
  assert.deepEqual(await active,{error:'UNCONFIRMED'});
  s.crewWork=false;
  const discussion=run(undefined);
  assert.deepEqual(sent[1],{type:'crew-call',...packet,id,input:'请求'});
  hub.message(s,{type:'crew-result',id,session:s.session,epoch:s.epoch,output:{summary:'已讨论'}});
  assert.deepEqual(await discussion,{output:{summary:'已讨论'}});
});

test('回环工作端 · 角色模型、工程目录、流式输出、拒绝重复并发与取消',async t=>{
  const a=await labHub(t,{dispatch:true});
  await a.login();
  const root=path.join(a.home,'projects'),cwd=path.join(root,'Demo','src');
  for(const [key,value] of Object.entries({JIEPAI_CREW_WORK:'1',JIEPAI_CREW_ROOT:root})){
    const old=process.env[key];
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
    process.env[key]=value;
  }
  fs.mkdirSync(cwd,{mode:0o700,recursive:true});
  fs.writeFileSync(path.join(cwd,'seed.txt'),'41');
  const d=a.prepare('隔离工程节点',{parallel:2,expires:Date.now()+Peer.MAX_TIMER+86400000}),calls=[];
  const resource={...fixture('codex'),model:'@role',binaryHash:'a'.repeat(64),alias:'isolated',provider:'codex'};
  const fixed={...resource,id:'legacy',model:'c-legacy',alias:'fixed'};
  d.cfg.adapters=[resource,fixed].map(r=>({name:r.id,id:r.id,grade:'B',type:'codex',timeout:r.timeoutSec,resource:r}));
  fs.writeFileSync(d.config,JSON.stringify(d.cfg),{mode:0o600});
  // Only the CLI boundary is substituted. Exercise real TLS, pairing, role
  // selection, project validation and child processes without a model account.
  t.mock.method(CLI,'cli',()=>({
    async probe(r){return {version:'1.2.3',...(r.id==='legacy'?{fixedModel:r.model}:{catalog:['c-first','c-second'],
      reasoning:{'c-second':{levels:['low','high'],defaultLevel:'low'}}})};},
    start({resource,version,signal,dir,workDir,input,onText,timeoutMs,emit}){
      calls.push({resource,version,dir,workDir,timeoutMs});
      if(input==='wait')return {done:new Promise(resolve=>{
        signal.addEventListener('abort',()=>resolve({error:'CANCELLED'}),{once:true});
      })};
      if(input==='busy')return {done:Promise.resolve({error:'BUSY'})};
      if(workDir){
        emit({name:'start'});
        emit({name:'tool',note:'不应转发的命令输出'});
        emit({name:'tool',note:'连续工具事件需要限频'});
        emit({name:'tool-error',note:'不应转发的错误内容'});
        emit({name:'other'});
        const opts={cwd:workDir,windowsHide:true,stdio:'pipe',timeout:10000};
        execFileSync(process.execPath,['-e', "const fs=require('node:fs');fs.writeFileSync('value.cjs','module.exports='+(+fs.readFileSync('seed.txt')+1));"],opts);
        execFileSync(process.execPath,['-e', "require('node:assert/strict').equal(require('./value.cjs'),42)"],opts);
      }
      onText?.('处理中');onText?.('已完成');
      return {done:Promise.resolve({output:{summary:'完成'},observedModel:resource.model})};
    }
  }));
  const link=a.hold(await N.start(d.config,(await a.invite()).code));
  await a.act(await until(async()=>{const p=await a.node(d.id);return p?.canApprove&&p;}),'approve');
  await until(()=>link.online()&&a.node(d.id).then(x=>x.live));
  const initial=await a.call('/global-team'),selected=initial.scans.map(x=>x.id);
  const {roles,teams,defaultTeam,scans}=await a.call('/global-team/scan',{expectedRevision:0,confirmed:true,selected});
  roles[0].models=[{tool:scans.find(x=>x.adapter==='codex').id,name:'c-second'}];
  roles[1].models=[{tool:scans.find(x=>x.adapter==='legacy').id,name:fixed.model}];
  await a.call('/global-team',{expectedRevision:1,config:{roles,teams,defaultTeam,chat:true}});
  await a.post('/global-team/apply',{expectedRevision:2,expectedTeam:0,team:defaultTeam});
  assert.equal(calls.length,0);
  const store=a.store(),actor=store.network.admin,key=scope(actor,a.s),hub=Peer.hub(store.network);
  t.mock.method(store.crew,'message',hub.message);
  const members=require('../../agent/teams.cjs').state(store.db,key).config.members;
  const choose=i=>Peer.remoteChoice({store,actor},key,members.find(x=>x.kind===roles[i].kind).id,GT);
  const choice=choose(0);
  assert.equal(choice.s.crewEffort,true);
  assert.deepEqual(choice.source.reasoning['c-second'].levels,['low','high']);
  assert.equal(choice.s.crewWork,true);
  assert.equal(choice.s.crewWatch,true);
  const st=fs.statSync(cwd,{bigint:true}),work={base:'Demo',parts:['src'],identity:st.dev+'/'+st.ino,scope:'c'.repeat(64)};
  const chunks=[],activity=[];
  const run=(work,input='go',controller=new AbortController())=>
    hub.run(choice,randomUUID(),input,controller.signal,{work,onText:text=>chunks.push(text),onActivity:kind=>activity.push(kind)});
  assert.deepEqual(await run({...work,identity:'0/0'}),{error:'WORKSPACE'});
  process.env.JIEPAI_CREW_WORK='0';
  assert.deepEqual(await run(work),{error:'WORKSPACE'});
  assert.equal(calls.length,0);
  process.env.JIEPAI_CREW_WORK='1';
  assert.deepEqual(await run(work),{output:{summary:'完成'}});
  assert.deepEqual(chunks,['处理中','已完成']);
  assert.deepEqual(activity,['start','tool','tool-error','text']);
  assert.equal(calls[0].resource.model,'c-second');
  assert.equal(calls[0].workDir,fs.realpathSync.native(cwd));
  assert.ok(calls[0].timeoutMs>Peer.MAX_TIMER&&calls[0].timeoutMs<=d.cfg.expires);
  assert.ok(Math.abs(d.cfg.expires-Date.now()-calls[0].timeoutMs)<10000);
  assert.notEqual(calls[0].dir,cwd);
  assert.equal(fs.existsSync(calls[0].dir),false);
  assert.equal(fs.readFileSync(path.join(cwd,'value.cjs'),'utf8'),'module.exports=42');
  const controller=new AbortController(),first=run(work,'wait',controller);
  await until(()=>calls.length===2);
  assert.deepEqual(await run({...work,scope:'d'.repeat(64)}),{error:'BUSY'});
  assert.equal(calls.length,2);
  controller.abort();
  assert.deepEqual(await first,{error:'CANCELLED'});
  assert.deepEqual(await run(work,'busy'),{error:'UNCONFIRMED'});
  assert.deepEqual(await run(undefined),{output:{summary:'完成'}});
  assert.equal(calls.at(-1).workDir,undefined);
  assert.ok(calls.at(-1).timeoutMs<=resource.timeoutSec*1000);
  const legacy=await hub.run(choose(1),randomUUID(),'go',new AbortController().signal,{work});
  assert.deepEqual(legacy,{output:{summary:'完成'}});
  const last=calls.at(-1);
  assert.equal(last.resource.fixedRoleSelected,true);
  assert.equal(last.resource.roleSelected,undefined);
  const effort=require('../../agent/crew-effort.cjs');
  const r={store,actor,body:{member:choice.member.id,model:'c-second',channel:'codex',expected:'default',value:'high'}};
  store.write(()=>effort.change(r,key,GT));
  const snap=effort.snapshot(store.db,key,choice.member.id,null,choice);
  assert.equal(snap.value,'high');
  assert.deepEqual(await hub.run(effort.bind(choice,snap),randomUUID(),'go',new AbortController().signal,{work}),{output:{summary:'完成'}});
  assert.equal(calls.at(-1).resource.effort,'high');
  assert.equal(choice.packet.effort,undefined);
  const n=calls.length;
  assert.deepEqual(await hub.run(effort.bind(choice,{value:'max'}),randomUUID(),'go',new AbortController().signal),{error:'EFFORT'});
  assert.equal(calls.length,n);
  assert.equal(last.version.fixedModel,last.resource.model);
  assert.equal(last.workDir,fs.realpathSync.native(cwd));
});

test('工程巡查 · 仅接收匹配节点、会话、工作区和递增序号的事件，不接收日志正文',async()=>{
  const s={id:randomUUID(),session:randomUUID(),epoch:1,crewWork:true,crewWatch:true,
    info:{policy:'p',expires:Date.now()+86400000,parallel:1},metrics:{running:[]}};
  const frames=[],activity=[],id=randomUUID(),controller=new AbortController();
  const hub=Peer.hub({assertCurrent:peer=>assert.equal(peer,s),send:(s,type,body)=>!!frames.push({type,...body})});
  const work={base:'Demo',parts:[],identity:'3/42',scope:'b'.repeat(64)};
  const packet={policy:'p',expires:Date.now()+5000},args={s,scope:'a'.repeat(64),packet};
  const opts={work,onActivity:kind=>{activity.push(kind);throw Error('巡查失败不改变工程任务');}};
  const result=hub.run(args,id,'task',controller.signal,opts);
  const frame={type:'crew-result',id,session:s.session,epoch:s.epoch,watch:frames[0].watch,seq:1,kind:'tool'};
  assert.match(frame.watch,/^[a-f0-9]{64}$/);
  assert.equal(frames[0].stream,undefined);
  for(const bad of [{epoch:2},{watch:'b'.repeat(64)},{id:randomUUID()},{session:randomUUID()},{kind:'raw'}])
    hub.message(s,{...frame,...bad});
  hub.message({...s},frame);
  hub.message(s,frame);
  hub.message(s,frame);
  hub.message(s,{...frame,seq:2,kind:'tool-error'});
  hub.message(s,{...frame,seq:3,kind:'text'});
  controller.abort();
  hub.message(s,{...frame,seq:4});
  assert.deepEqual(activity,['tool','tool-error','text']);
  hub.message(s,{type:'crew-result',id,session:s.session,epoch:1,error:'CANCELLED'});
  assert.deepEqual(await result,{error:'CANCELLED'});
  assert.equal(frames[1].type,'crew-stop');
  const controller2=new AbortController(),id2=randomUUID();
  const late=hub.run(args,id2,'task',controller2.signal,opts);
  controller2.abort();
  hub.message(s,{type:'crew-result',id:id2,session:s.session,epoch:1,output:{summary:'已在停止到达前完成'}});
  assert.deepEqual(await late,{error:'UNCONFIRMED'});
  s.crewWatch=false;
  const old=hub.run(args,id,'task',new AbortController().signal,opts);
  assert.equal(frames.at(-1).watch,undefined);
  assert.ok(frames.at(-1).expires<=Date.now()+600000);
  hub.lost(s);
  assert.deepEqual(await old,{error:'UNCONFIRMED'});
});

test('工程巡查 · 跨十分钟、小时及 int32 分段仍可执行，短讨论限时与许可到期分别处理',async t=>{
  const now=Date.now(),expires=now+Peer.MAX_TIMER+60000;
  const prev=process.env.JIEPAI_CREW_WORK;
  t.after(()=>{if(prev===undefined)delete process.env.JIEPAI_CREW_WORK;else process.env.JIEPAI_CREW_WORK=prev;});
  process.env.JIEPAI_CREW_WORK='1';
  t.mock.timers.enable({apis:['Date','setTimeout'],now});
  const info={policy:'p',parallel:2,expires,adapters:[{id:'a',status:'connected',quota:{provider:'test'}}]};
  const s={id:randomUUID(),session:randomUUID(),epoch:1,crewWork:true,crewWatch:true,info,metrics:{running:[]}};
  const tasks=[],events=[],workerErrors=[],outbound=[];
  const connection={send(type,msg){
    if(msg.error)workerErrors.push(msg.error);
    hub.message(s,{...msg,type,session:s.session,epoch:s.epoch});
  }};
  const tools={capabilities:()=>info,rules:{maxLoad:100,minFreeMB:0,minDiskMB:0,from:0,to:0},
    chat:(packet,signal,timeout,options)=>new Promise(resolve=>{
      tasks.push({packet,signal,timeout,options});
      signal.addEventListener('abort',()=>resolve({error:'CANCELLED'}),{once:true});
    })};
  const worker=Peer.worker({cfg:info,tools,busy:()=>0,meters:()=>({}),can:()=>true,connection:()=>connection});
  const hub=Peer.hub({assertCurrent:peer=>assert.equal(peer,s),send:(_s,type,msg)=>{
    outbound.push(type);
    // Delay the hub's stop request to test the worker's own expiry enforcement.
    if(type==='crew-call')return worker.message({...msg,type,session:s.session,epoch:s.epoch});
    return true;
  }});
  const packet={policy:'p',adapter:'a',model:'demo',terms:'free',cents:null,expires:now+30000};
  const args={s,packet,scope:'a'.repeat(64)},work={base:'Demo',parts:[],identity:'3/42',scope:'b'.repeat(64)};
  const execute=work=>hub.run(args,randomUUID(),'task',new AbortController().signal,{work,onActivity:x=>events.push(x)});
  const active=execute(work),discussion=execute();
  await Promise.resolve();
  assert.equal(worker.count(),2);
  assert.equal(tasks[0].timeout,Peer.workTimeout(expires));
  assert.equal(tasks[1].timeout,30000);
  t.mock.timers.tick(30000);
  assert.deepEqual(await discussion,{error:'TIMEOUT'});
  t.mock.timers.tick(570000);
  tasks[0].options.onActivity('tool');
  tasks[0].options.onActivity('tool-error');
  tasks[0].options.onActivity('tool');
  assert.equal(tasks[0].signal.aborted,false);
  t.mock.timers.tick(6000);
  assert.deepEqual(events,['tool','tool-error','tool']);
  t.mock.timers.tick(3594000);
  tasks[0].options.onActivity('tool');
  assert.equal(tasks[0].signal.aborted,false);
  assert.deepEqual(events,['tool','tool-error','tool','tool']);
  t.mock.timers.tick(Peer.MAX_TIMER-4200000);
  assert.equal(Peer.workTimeout(expires),60000);
  t.mock.timers.tick(59999);
  assert.equal(tasks[0].signal.aborted,false);
  t.mock.timers.tick(1);
  assert.equal(tasks[0].signal.reason,'PERMIT_EXPIRED');
  assert.deepEqual(await active,{error:'PERMIT_EXPIRED'});
  assert.deepEqual(workerErrors,['TIMEOUT','PERMIT_EXPIRED']);
  assert.deepEqual(outbound,['crew-call','crew-call','crew-stop','crew-stop']);
  assert.throws(()=>Peer.workTimeout(expires),e=>e.reason==='PERMIT_EXPIRED');
});

test('工程巡查 · 长期许可不会被 Node 计时器截断，真实子进程仍可手动停止',async()=>{
  const {launch}=require('../../agent/managed-process.cjs');
  let child;
  const alive=new Promise(resolve=>{
    child=launch({exe:process.execPath,args:['-e',"setTimeout(()=>console.log('ready'),100);setTimeout(()=>process.exit(2),5000)"],
      timeoutMs:Peer.MAX_TIMER+1,timeoutReason:'PERMIT_EXPIRED',onLine:resolve});
  });
  try{
    assert.equal(await Promise.race([alive,child.done]),'ready');
  }finally{child.cancel();}
  const exit=await child.done;
  assert.equal(exit.confirmed,true);
  assert.equal(exit.stopReason,'CANCELLED');
});
