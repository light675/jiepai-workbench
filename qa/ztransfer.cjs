'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {git,gitExe,jury,deliveries}=require('./engineering.cjs');
const {issue}=require('../agent/engineering-permit.cjs');
const check=require.resolve('../docs/ZTransfer/断线测试.cjs');
const {exercise}=require(check);
const {transfer}=require('./coop.cjs');
const {spec}=require('./cycles.cjs');
const {R}=require('./team.cjs');
const {teamFor}=require('./real-lab.cjs');
const {hash}=require('../agent/database.cjs');
const {env}=require('./lab.cjs');
const txt={
  'src/server.cfg':'receiptMode=volatile\n',
  'src/client.cfg':'resumeMode=restart\n',
  'protocol.md':'Upload ID and fragment index identify a committed fragment.\n',
  'recovery.md':'On reconnect query receipts before replaying missing fragments.\n'
};
const files=Object.keys(txt),write=files.slice(0,2);
function workspace(){
  const w=transfer(),p=w.projects[0];
  p.name='ZTransfer · 断线续传示例';
  p.description='仅用于隔离验证。连接中断后按上传编号恢复，不丢片、不重复上传。';
  const names={b:'客户端丢失回执后续传',srv:'服务端按上传编号保留回执',join:'复核上传编号与分片协议',doc:'核对异常恢复交付说明'};
  for(const t of p.tasks){
    if(names[t.id])t.title=names[t.id];
    t.phase=['doc','join'].includes(t.id)?'异常恢复与交付':'双端续传';
  }
  p.requirements[0].title='回执丢失后仅补传缺失分片';
  p.defects[0].title='收到分片后断线可能导致重复上传';
  return w;
}
function seed(base){
  const root=path.join(base,'ZTransfer-示例');
  fs.mkdirSync(path.join(root,'src'),{recursive:true});
  for(const name of files){
    const origin=path.join(path.dirname(check),'起点',name);
    assert.equal(fs.readFileSync(origin,'utf8'),txt[name]);
    fs.copyFileSync(origin,path.join(root,name),fs.constants.COPYFILE_EXCL);
  }
  git(root,'init','--template=','--initial-branch=main','.');
  git(root,'add','--',...files);git(root,'commit','-m','ZTransfer 示例起点');
  const tests=['server','client'].map(key=>{
    const program=path.join(base,key+'.cjs');
    fs.copyFileSync(check,program,fs.constants.COPYFILE_EXCL);
    return {key,label:'示例断线后复核 '+key,path:program};
  });
  const source={key:'main',label:'ZTransfer 示例',root,kind:'git',code:files,assets:[],allow:['merge','restore','test','propose','review','reclaim']};
  const eng=issue({sources:[source],git:{path:gitExe()},tests},60);
  const config=path.join(base,'engineering.json');
  fs.writeFileSync(config,JSON.stringify(eng.permit),{flag:'wx',mode:0o600});
  return {root,tests,pin:eng.code,env:{...env,JIEPAI_ENGINE_CONFIG:config},commit:git(root,'rev-parse','HEAD'),digest:hash(JSON.stringify(txt))};
}
function authorize(base,exe,model){
  const f=seed(base),grant=path.join(base,'execution.json');
  const port=Number(process.env.JIEPAI_QA_OLLAMA_PORT||11434);
  assert.ok(Number.isInteger(port)&&port>=1024&&port<65536);
  const resource={channel:'opencode',exe,model,provider:'本机',alias:'示例迭代',terms:'local',timeoutSec:180,endpoint:'http://127.0.0.1:'+port+'/v1'};
  const resources=['read','patch'].map(mode=>({...resource,id:'lab-'+mode,mode}));
  const {permit,code}=require('../agent/permit.cjs').issue({label:'ZTransfer 合成工程',root:f.root,files,write,resources},60);
  fs.writeFileSync(grant,JSON.stringify(permit),{flag:'wx',mode:0o600});
  const team=teamFor([permit.resources[0]]);
  for(const kind of ['architect','auditor']){
    const m=team[kind]=R.member(kind,team.lead.id);
    m.nodes=[team.node.id];team.config.members.push(m);
  }
  return {...f,code,resources,team,env:{...f.env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:grant,JIEPAI_SIMULATE:'0'}};
}
async function bootstrap(a,f,result){
  await a.sync();
  const {team}=f;
  await a.post('/teams',{action:'save',expectedRevision:0,config:team.config});
  await a.post('/execution/activate',{code:f.code});
  await a.post('/sources/activate',{code:f.pin});
  const p=await a.post('/sources/preview',{key:'main'});
  await a.post('/sources/bind',{key:p.key,confirmed:true,proof:p.proof,create:false,init:false});
  const user=await a.msg({text:'示例需求。传输中断后能续传，不重传服务端已收到的分片。',taskId:'a'});
  const lead=await a.msg({text:'登记目标。先验证双端断线续传，再核对异常恢复与交付。',taskId:'a'},200,await a.seat(team.lead.id));
  const architect=await a.msg({text:'确认协议。上传编号和分片序号唯一标识一片，重连后先查询服务端回执。',taskId:'a'},200,await a.seat(team.architect.id));
  const messages=(await a.get('/messages',{channel:'team'})).items;
  result.opening=[user,lead,architect].map(x=>messages.find(m=>m.id===x.id)).map(x=>({id:x.id,by:x.speaker,text:x.text}));
  assert.deepEqual(result.opening.map(x=>x.by),['user',team.lead.id,team.architect.id]);
  const h=await a.activate(await a.prepare());
  result.probes={};
  for(const r of f.resources){
    const probe=await a.post('/execution/probe',{resource:r.id});
    assert.ok(probe.version&&!probe.fixture&&probe.stage!=='failed','真实执行器预检未通过');
    result.probes[r.mode]={id:probe.id,version:probe.version};
  }
  return h;
}
function makePlan(f,proof,mode='stage'){
  const task=(id,file,goal,priority,phase)=>{
    const patch=write.includes(file),key=patch?'patch':'read';
    return {taskId:id,files:[file],phase,priority,goal,write:patch?[file]:[],
      candidates:[{member:f.team.writer.id,model:f.team.config.models[0].id,resource:'lab-'+key,checkId:proof[key].id}],
      criteria:[patch?{kind:'engineering',label:id==='srv'?'断线后按上传编号查询到 0 和 1 两个已提交分片':'丢失第二片回执后重连查询，只发送三片，内容完整且无重复'}:
        {kind:'quote',label:'提供逐字依据和行号',file,expected:txt[file].trim()}]};
  };
  return spec(mode,{executor:'cli',auto:false,parallel:1,maxRuns:10,maxRounds:4,stall:3,deadline:Date.now()+40*60000,
    limits:'只允许示例文件中的精确替换或只读核对。不得调用工具、联网、发布或签收。',
    goal:'验证 ZTransfer 示例断线后续传。',acceptance:'独立复现回执丢失并验证恢复，再核对协议和交付说明。',
    tasks:[
      task('srv',files[0],'把 receiptMode=volatile 精确改为 receiptMode=durable。evidence 和 before 逐字取原文 receiptMode=volatile。',90,1),
      task('b',files[1],'evidence 和 before 必须是原文 resumeMode=restart。第 1 轮采用故障示例方案，after 是 resumeMode=last-confirmed。仅当 iteration.feedback 中明确指出重发第 1 号分片时，修复方案 after 是 resumeMode=query-remote。',70,1),
      task('join',files[2],'只读核对服务端上传协议。evidence 必须逐字复制文件中整句英文，含句号。edits 为空。',60,2),
      task('doc',files[3],'只读核对重连的第一步。evidence 必须逐字复制文件中整句英文，含句号。edits 为空。',30,2)
    ]});
}
async function examine(a,f,step,result){
  const info=id=>a.get('/changes',{id});
  const j=await jury({...a,info},{tester:f.team.tester.id,auditor:f.team.auditor.id,director:f.team.lead.id});
  const row=await info(step.run),role=step.task==='srv'?'server':'client',bad=step.task==='b'&&!result.rejected;
  assert.equal(row.simulated,false);assert.equal(row.origin,'cli');
  const r=await a.run(step.run);
  assert.equal(r.simulated,false);
  const entry={id:row.id,role,round:step.round,branch:row.branch,origin:row.origin,parent:row.parent,digest:row.proposal.digest,
    diff:row.proposal.patch,baseline:row.base.git.commit,iteration:r.dispatchContext?.iteration};
  result.reviews.push(entry);
  const test=await j.check(row,'AC-1',{test:role,expected:'ZTransfer '+role+' verified'});
  entry.test={id:test.id,decision:test.decision,...test.payload};
  assert.notEqual(test.decision,'unverified');
  const tcp=entry.tcp=await exercise(row.workspace,role,'tcp');
  assert.equal(test.decision,tcp.pass?'pass':'fail');
  assert.equal(tcp.cuts,1);assert.equal(tcp.pass,!bad);
  const coverage='核对修改范围、固定脚本输出与独立 TCP 回环重放。只影响 ZTransfer 示例。';
  if(bad){
    assert.deepEqual(tcp.sent,[0,1,1,2]);assert.equal(test.payload.exit,1);assert.equal(tcp.duplicates,1);
    await j.audit(await info(row.id),{decision:'object',objection:'第 1 号分片重复发送一次，不能签收。',coverage});
    await j.sign(await info(row.id),{decision:'reject',reason:'回执丢失后重发了第 1 号分片。改为先查询服务端再补缺，使用 query-remote。'});
    const rejected=await info(row.id);entry.ledger=rejected.ledger;
    assert.equal(rejected.state,'rejected');
    assert.equal(fs.readFileSync(path.join(f.root,files[1]),'utf8'),txt[files[1]]);
    result.rejected=row.id;
    return;
  }
  assert.equal(test.payload.exit,0);
  if(role==='client'){
    assert.equal(row.parent,result.rejected);
    assert.equal((await info(row.parent)).repair.successor,row.id);
    assert.deepEqual(tcp.sent,[0,1,2]);assert.equal(tcp.queries,1);assert.equal(tcp.duplicates,0);
  }else assert.deepEqual(tcp.visible,[0,1]);
  await j.audit(await info(row.id),{coverage});
  await j.sign(await info(row.id),{impact:'仅更新隔离回环示例的 '+role+' 恢复策略'});
  const approved=await info(row.id);assert.equal(approved.state,'approved');
  entry.ledger=approved.ledger;
  const stable=await deliveries(a).integrate(approved);
  entry.stable={id:stable.id,revision:stable.revision};
  assert.equal(stable.revision,git(f.root,'rev-parse','HEAD'));
  assert.equal(git(f.root,'rev-parse','HEAD^'),entry.baseline);
  assert.equal(git(f.root,'status','--porcelain'),'');
}
async function decisions(a,h,decision){
  const b=await a.freeze('b'),r=await a.call('/runs',{bindingId:b.bindingId,expectedRevision:b.revision,requestId:randomUUID(),mode:'stage',
    executor:'mock',scenario:'success',member:'gamma'});
  a.advance(900);a.advance(2700);
  const done=await a.run(r.id);assert.equal(done.status,'succeeded');
  const after=await a.call('/runs/'+r.id+'/reviews',{version:done.version,decision,reason:'隔离模拟用户确认分支'});
  if(decision!=='reject')await a.apply(h,r.id);
  const host=await a.get('/hosting'),task=host.project.tasks.find(x=>x.id==='b');
  return {id:r.id,choice:decision,simulated:done.simulated,review:after.decision,revision:host.revision,status:task.status,points:task.progressLog.length};
}
module.exports={files,txt,workspace,seed,authorize,bootstrap,makePlan,examine,decisions};
