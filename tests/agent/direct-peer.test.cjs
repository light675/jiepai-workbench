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
  const d=a.prepare('隔离工程节点',{parallel:2}),calls=[];
  const resource={...fixture('codex'),model:'@role',binaryHash:'a'.repeat(64),alias:'isolated',provider:'codex'};
  const fixed={...resource,id:'legacy',model:'c-legacy',alias:'fixed'};
  d.cfg.adapters=[resource,fixed].map(r=>({name:r.id,id:r.id,grade:'B',type:'codex',timeout:r.timeoutSec,resource:r}));
  fs.writeFileSync(d.config,JSON.stringify(d.cfg),{mode:0o600});
  // Only the CLI boundary is substituted. Exercise real TLS, pairing, role
  // selection, project validation and child processes without a model account.
  t.mock.method(CLI,'cli',()=>({
    async probe(r){return {version:'1.2.3',...(r.id==='legacy'?{fixedModel:r.model}:{catalog:['c-first','c-second']})};},
    start({resource,version,signal,dir,workDir,input,onText,timeoutMs}){
      calls.push({resource,version,dir,workDir,timeoutMs});
      if(input==='wait')return {done:new Promise(resolve=>{
        signal.addEventListener('abort',()=>resolve({error:'CANCELLED'}),{once:true});
      })};
      if(input==='busy')return {done:Promise.resolve({error:'BUSY'})};
      if(workDir){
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
  assert.equal(choice.s.crewWork,true);
  const st=fs.statSync(cwd,{bigint:true}),work={base:'Demo',parts:['src'],identity:st.dev+'/'+st.ino,scope:'c'.repeat(64)};
  const chunks=[];
  const run=(work,input='go',controller=new AbortController())=>
    hub.run(choice,randomUUID(),input,controller.signal,{work,onText:text=>chunks.push(text)});
  assert.deepEqual(await run({...work,identity:'0/0'}),{error:'WORKSPACE'});
  process.env.JIEPAI_CREW_WORK='0';
  assert.deepEqual(await run(work),{error:'WORKSPACE'});
  assert.equal(calls.length,0);
  process.env.JIEPAI_CREW_WORK='1';
  assert.deepEqual(await run(work),{output:{summary:'完成'}});
  assert.deepEqual(chunks,['处理中','已完成']);
  assert.equal(calls[0].resource.model,'c-second');
  assert.equal(calls[0].workDir,fs.realpathSync.native(cwd));
  assert.ok(calls[0].timeoutMs>590000&&calls[0].timeoutMs<=600000);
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
  assert.equal(last.version.fixedModel,last.resource.model);
  assert.equal(last.workDir,fs.realpathSync.native(cwd));
});
