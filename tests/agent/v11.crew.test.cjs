'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const {tmp,clean,sample}=require('../../qa/lab.cjs');
const {openDatabase,hash}=require('../../agent/database.cjs');
const {scope}=require('../../agent/records.cjs');
const GT=require('../../agent/global-team.cjs');
const Studio=require('../../agent/studio.cjs');
const Crew=require('../../agent/crew.cjs');
const Brain=require('../../agent/crew-brain.cjs');
const Peer=require('../../agent/crew-peer.cjs');
const Teams=require('../../agent/teams.cjs');
function setup(t,handler,extras={}){
  const dir=tmp(),store=openDatabase({dir}),db=store.db;
  const actor={owner:hash(randomUUID()),source:'http://127.0.0.1:11322'};
  const flags={real:true,enabled:true,simulate:false};
  const project=sample().projects[0];
  Object.assign(project,{name:'会话测试',tasks:[],requirements:[],defects:[]});
  const body={instance:randomUUID(),generation:randomUUID(),projectId:project.id},key=scope(actor,body);
  const req={actor,store,method:'POST',body,flags};
  const settings={auth:true,model:'test/model-a'};
  const history=[];
  let at=Date.now();
  t.after(()=>{store.crew?.close();store.close();clean(dir);});
  store.write(()=>GT.apply(req,key));
  const ids=Object.fromEntries(Teams.roster(db,key).team.config.members.map(m=>[m.kind,m.id]));
  Studio.route({...req,body:{...body,project}},'/studio/open');
  const local={driver:{fixture:true,start:o=>{
    const packet=JSON.parse(o.input.split('\n').at(-1));
    history.push(packet);
    const value=handler(packet,history.length,o);
    return {done:Promise.resolve(value).then(output=>output.error?output:{output})};
  }}};
  const globalTeam={...GT,chatAllowed:()=>settings.auth,allows:(...args)=>!settings.deny&&GT.allows?.(...args)!==false,
    chatAuth:async()=>({textOnly:true,cfg:{expiresAt:Date.now()+60000},check:{version:'test'},node:{id:'test-node'},
      resource:{timeoutSec:30,model:settings.model}}),
    recheckChat:(_r,_k,auth)=>settings.auth&&auth.resource.model===settings.model};
  const start=()=>{store.crew=Crew.create({store,local,flags,globalTeam,...extras});};
  start();
  const route=(url,body)=>store.crew.route({...req,body},url);
  const send=(text,fields={})=>route('/crew/messages',{...body,channel:ids.director,id:randomUUID(),impact:false,taskId:'',text,...fields});
  const member=(id,mode)=>route('/crew/control',{...body,member:id,mode});
  const list=()=>store.crew.route({...req,method:'GET',url:new URL('http://localhost/crew?'+new URLSearchParams(body))},'/crew');
  const pump=async(delay=350)=>{store.crew.pulse(at+=delay);await tick();await tick();};
  const drain=async()=>{
    for(let i=0;i<180;i++){
      await pump();
      const jobs=list().jobs;
      if(!jobs.some(x=>['queued','waiting','running','stopping'].includes(x.state)))return jobs;
      if(jobs.some(x=>x.state==='running'))await new Promise(resolve=>setTimeout(resolve,15));
    }
    assert.fail('队列未收敛。');
  };
  return {req,local,settings,list,member,send,drain,pump,store,db,history,ids,body,key,project,dir,start};
}
test('角色流式帧只发给同一会话中有权限的工作区主人',async t=>{
  const {once}=require('node:events'),WS=require('ws');
  const server=require('node:http').createServer();
  const c=setup(t,()=>({summary:'ok'}));
  const stream=require('../../agent/stream.cjs').createStream(c.store);
  t.after(()=>{stream.close();server.close();});
  server.on('upgrade',(req,socket,head)=>stream.upgrade(req,socket,head,undefined,'live-owner'));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const host='127.0.0.1:'+server.address().port,source='http://'+host;
  const actor={...c.req.actor,source},key=scope(actor,c.body);
  async function connect(member,body,session='live-owner'){
    const {ticket}=stream.issue({actor:{...actor,member},body,session});
    const ws=new WS('ws://'+host+'/api/agent/stream',{origin:source});
    await once(ws,'open');
    const first=once(ws,session==='live-owner'?'message':'close',{signal:AbortSignal.timeout(5000)});
    ws.send(JSON.stringify({ticket,after:0}));
    const [packet]=await first;
    if(session!=='live-owner')assert.equal(packet,1008);
    return ws;
  }
  await connect('',c.body,'wrong-session');
  const owner=await connect('',c.body);
  const member=await connect('other',c.body);
  const second=await connect('',{...c.body,projectId:'other'});
  const received=[];
  for(const ws of [member,second])ws.on('message',s=>received.push(s.toString()));
  const next=once(owner,'message',{signal:AbortSignal.timeout(3000)});
  stream.preview(key,{id:'job',channel:'room',scope:key,member:'alpha'},'本轮回答');
  assert.equal(JSON.parse((await next)[0].toString()).preview,'本轮回答');
  for(const ws of [member,second]){
    const pong=once(ws,'pong',{signal:AbortSignal.timeout(3000)});
    ws.ping();await pong;
  }
  assert.deepEqual(received,[]);
});
test('角色未配置时给出具体原因，收件记录不会触发派工',t=>{
  const c=setup(t,()=>assert.fail('不能调用模型'));
  c.settings.auth=false;
  assert.equal(c.list().readiness[c.ids.director].code,'NO_MODEL');
  const receipt=c.send('开始执行');
  assert.equal(receipt.scheduled,0);
  assert.match(receipt.notice,/选择模型/);
  assert.equal(c.list().directive,'discuss');
  assert.equal(c.list().jobs.length,0);
});
test('流式摘要只显示可见文本，忽略截断的转义、敏感字段和操作指令',()=>{
  const {summaryPrefix:f}=require('../../agent/crew-feedback.cjs');
  assert.equal(f('{"summary":"工作\\u5b8c\\u6'),'工作完');
  assert.equal(f('{"summary":"工作\\'),'工作');
  assert.equal(f('{"summary":"完成\\n核对","actions":[{"text":"其他"}]}'),'完成\n核对');
  assert.equal(f('{"summary":"凭据 sk-12345'),'');
  assert.equal(f('{"actions":[{"summary":"越权"}]}'),'');
  assert.equal(f('{"summary":"\\uD83D'),'');
  assert.equal(f('{"summary":"\\uD83D\\uDE04'),'😄');
});
test('运行中可补取摘要，结束后清空，活动记录不保存片段',async t=>{
  let finish,emit;
  const packets=[];
  const c=setup(t,(_packet,_i,o)=>new Promise(resolve=>{finish=resolve;emit=o.onText;}),
    {stream:{preview:(key,job,value)=>packets.push({key,job,value})}});
  const receipt=c.send('讨论测试范围');
  await c.pump();
  emit('{"summary":"尚未校验的片段');
  assert.equal(c.list().jobs[0].messageId,receipt.id);
  assert.equal(c.list().jobs[0].preview,'尚未校验的片段');
  await new Promise(r=>setTimeout(r,110));
  assert.equal(packets.length,1);
  assert.equal(packets[0].job.scope,c.key);
  assert.equal(packets[0].value,'尚未校验的片段');
  finish({summary:'完成核对'});
  await c.drain();
  emit('{"summary":"过期');
  assert.equal(c.list().jobs[0].preview,undefined);
  for(const table of ['activity','messages','crew_jobs'])
    assert.doesNotMatch(JSON.stringify(c.db.prepare('SELECT * FROM '+table).all()),/尚未校验的片段|过期/);
});
test('只有明确指令可开工、审查及自动下一阶段',()=>{
  for(const text of ['开始执行吗？','请告诉我如何开工','不要执行','“自动下一阶段”','开始执行之前需要准备什么','阶段怎么拆分？'])
    assert.equal(Brain.command(text),text==='不要执行'?'discuss':null,text);
  for(const text of ['ok，就这样，开始修改吧','开始执行','下一步，开始执行','修改执行','开始吧','请开始执行：分阶段作业'])
    assert.equal(Brain.command(text),text.startsWith('下一步')?null:'step',text);
  for(const text of ['自动下一阶段','开始执行，自动下一个阶段','阶段完成后自动进入下一阶段'])
    assert.equal(Brain.command(text),'continuous',text);
  assert.equal(Brain.command('请审查'),'review');
  assert.equal(Brain.command('只讨论'),'discuss');
  assert.equal(Brain.command('先不要修改'),'discuss');
  assert.equal(Brain.command('请审查第一阶段'),'review');
  assert.equal(Brain.command('直接'),null);
  assert.equal(Brain.command('开始执行后自动下一阶段'),'continuous');
});
async function linked(c){
  const folder=require('node:path').join(c.dir,'..','fixture-'+randomUUID());
  fs.mkdirSync(folder);
  const file=require('node:path').join(folder,'main.js');
  fs.writeFileSync(file,'function processOrder(){} // TODO add order tests\n');
  const api=require('../../agent/project-import.cjs').create({picker:async()=>folder});
  try{
    const preview=await api({...c.req,body:{kind:'local',gitOnly:false}},'/project-import/preview');
    await api({...c.req,body:{...c.body,ticket:preview.ticket}},'/project-import/bind');
  }finally{fs.unlinkSync(file);fs.rmdirSync(folder);}
  return (path,extra)=>c.store.crew.route({...c.req,body:{...c.body,...extra}},'/crew/'+path);
}
const intakePanel=c=>JSON.parse(c.db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(c.key).project);
test('接续工程 · 分析仍需主动发起，秘书自动登记有效待办，去重且不派工',async t=>{
  const otherId=randomUUID();
  const c=setup(t,p=>{
    assert.ok(p.roleMd.length&&p.imported.includes('工程盘点'));
    const actions=[{type:'task',title:'未经授权的实施'},{type:'ask',to:['engineer'],text:'实施'}];
    if(p.role==='architect')return {summary:'这里有未测接口，需要核对。',actions,proposals:[{title:'架构师越权登记'}]};
    assert.equal(p.role,'director');
    assert.match(p.delegatedResults[0].reply,/未测接口/);
    return {summary:'建议先补测试。',actions,proposals:[
      {title:'补充测试',text:'核实未测路径',status:'done',member:'engineer',taskId:'forged',projectId:otherId,scope:otherKey},
      {title:' 补充测试 ',text:'重复内容'},null,{title:'  '},{title:'补交付说明',phase:'归档'}]};
  });
  const op=await linked(c),panel=()=>intakePanel(c);
  const other={...c.body,projectId:otherId},otherKey=scope(c.req.actor,other);
  c.store.write(()=>GT.apply({...c.req,body:other},otherKey));
  Studio.route({...c.req,body:{...other,project:{...c.project,id:otherId,name:'独立工程'}}},'/studio/open');
  await c.pump(400000);
  assert.equal(c.history.length,0);assert.equal(c.list().loaded,7);assert.equal(c.list().jobs.length,0);
  assert.equal(c.list().directive,'discuss');assert.equal(panel().tasks.length,0);
  assert.throws(()=>op('analyze',{revision:1,confirmed:false}));
  op('analyze',{revision:1,confirmed:true});
  assert.throws(()=>op('analyze',{revision:1,confirmed:true}));
  const jobs=await c.drain();
  assert.deepEqual(jobs.map(j=>j.state),['done','done'],JSON.stringify(jobs));
  assert.deepEqual(c.history.map(x=>x.role),['architect','director']);
  assert.match(jobs.find(j=>j.directive==='intake-plan').reason,/已自动登记 2 项待办/);
  const {root,proposals,accepted}=c.list().intake;
  assert.equal(accepted,true);assert.deepEqual(proposals,[]);
  const tasks=panel().tasks;
  assert.deepEqual(tasks.map(t=>[t.title,t.status]),[['补充测试','todo'],['补交付说明','todo']]);
  assert.equal(tasks[0].description,'核实未测路径');assert.equal(tasks[1].phase,'归档');
  const records=c.db.prepare("SELECT author,scope,task_id FROM studio_events WHERE kind='task' ORDER BY seq").all();
  assert.deepEqual(records.map(r=>[r.author,r.scope,r.task_id]),tasks.map(t=>['secretary',c.key,t.id]));
  assert.equal(c.list().directive,'discuss');
  assert.throws(()=>op('accept',{confirmed:true,root,indices:[0,42]}));
  assert.throws(()=>op('accept',{confirmed:true,root,indices:[1]}));
  assert.throws(()=>op('accept',{projectId:otherId,confirmed:true,root,indices:[0]}));
  assert.deepEqual(intakePanel({db:c.db,key:otherKey}).tasks,[]);
  await c.pump(3000);assert.equal(c.history.length,2);
  op('analyze',{revision:1,confirmed:true});await c.drain();
  assert.notEqual(c.list().intake.root,root);
  assert.deepEqual(c.history.map(x=>x.role),['architect','director','architect','director']);
  assert.ok(c.list().jobs.every(j=>j.state==='done'));
  assert.deepEqual(panel().tasks,tasks);
  assert.equal(c.db.prepare("SELECT count(*) n FROM studio_events WHERE kind='task'").get().n,2);
});
test('接续工程 · 只讨论不泄露工程摘要，未完成授权或项目更新会阻止过期写入',async t=>{
  const c=setup(t,p=>{
    if(p.mode==='intake-plan')Studio.manual(c.store,c.key,{...c.project,name:'用户修改了名称'},randomUUID());
    return {summary:'需要讨论。',proposals:[{title:'旧建议'}]};
  });
  const op=await linked(c);
  c.send('接下来有什么选择？');await c.drain();
  assert.equal(c.history[0].imported,undefined);
  assert.equal(intakePanel(c).tasks.length,0);
  c.settings.auth=false;assert.throws(()=>op('analyze',{revision:1,confirmed:true}));c.settings.auth=true;
  op('analyze',{revision:1,confirmed:true});await c.drain();
  const {root}=c.list().intake;
  assert.equal(intakePanel(c).name,'用户修改了名称');
  assert.equal(intakePanel(c).tasks.length,0);
  assert.equal(c.list().intake.accepted,false);
  assert.deepEqual(c.list().intake.proposals,[]);
  assert.throws(()=>op('accept',{confirmed:true,root,indices:[0]}));
});
test('接续工程 · 后一条待办写入失败时整批回滚，重新分析可以安全登记',async t=>{
  const c=setup(t,()=>({summary:'盘点结果。',proposals:[{title:'第一条'},{title:'第二条'}]}));
  const op=await linked(c);
  c.db.exec(`CREATE TEMP TRIGGER fail_second BEFORE INSERT ON studio_events
    WHEN NEW.kind='task' AND EXISTS(SELECT 1 FROM studio_events WHERE scope=NEW.scope AND kind='task')
    BEGIN SELECT RAISE(ABORT,'test second task failure'); END`);
  op('analyze',{revision:1,confirmed:true});await c.drain();
  assert.equal(c.list().jobs.find(j=>j.directive==='intake-plan').state,'failed');
  assert.equal(intakePanel(c).tasks.length,0);
  assert.equal(c.db.prepare("SELECT count(*) n FROM studio_events WHERE kind='task'").get().n,0);
  assert.equal(c.list().intake.accepted,false);
  c.db.exec('DROP TRIGGER fail_second');
  op('analyze',{revision:1,confirmed:true});await c.drain();
  assert.equal(c.list().intake.accepted,true);
  assert.deepEqual(intakePanel(c).tasks.map(t=>t.title),['第一条','第二条']);
  assert.equal(c.list().directive,'discuss');
});
test('接续工程 · 旧版未选建议只读打开不写入，原接口仍可按序号登记且不可重复',async t=>{
  const c=setup(t,()=>({summary:'只盘点，不新增。'})),op=await linked(c);
  op('analyze',{revision:1,confirmed:true});await c.drain();
  const {root}=c.list().intake;
  // Recreate the completed, unaccepted review stored by the previous desktop.
  const old=[{title:'未选条目',phase:'第一阶段',text:'旧记录'},{title:'保留条目',phase:'第二阶段',text:'原计划'}];
  c.store.write(()=>c.db.prepare('UPDATE project_intake SET accepted=0,proposals=? WHERE scope=? AND root=?')
    .run(JSON.stringify(old),c.key,root));
  c.store.crew.close();c.start();await c.pump(3000);
  assert.deepEqual(c.list().intake.proposals,old);
  assert.equal(c.list().intake.accepted,false);
  assert.throws(()=>op('accept',{confirmed:false,root,indices:[1]}));
  assert.throws(()=>op('accept',{confirmed:true,root,indices:[1,1]}));
  assert.throws(()=>op('accept',{confirmed:true,root,indices:[0,42]}));
  assert.throws(()=>op('accept',{confirmed:true,root:randomUUID(),indices:[1]}));
  assert.deepEqual(intakePanel(c).tasks,[]);
  op('accept',{confirmed:true,root,indices:[1]});
  assert.equal(c.list().intake.accepted,true);
  assert.deepEqual(c.list().intake.proposals,[]);
  assert.throws(()=>op('accept',{confirmed:true,root,indices:[1]}));
  assert.deepEqual(intakePanel(c).tasks.map(t=>[t.title,t.status]),[['保留条目','todo']]);
  assert.equal(c.list().directive,'discuss');
  assert.equal(c.history.length,2);
});
test('首次对话前就能收到通用面板的秘书通知，不擅自启动模型',async t=>{
  const c=setup(t,()=>{throw Error('未授权');});
  c.store.crew.changed(c.key,{id:randomUUID(),text:'目标调整',taskIds:[]});
  assert.equal(c.db.prepare("SELECT count(*) n FROM messages WHERE channel='team' AND speaker=?").get(c.ids.secretary).n,1);
  assert.equal((await c.drain()).length,0);
  assert.equal(c.history.length,0);
  assert.equal(c.send('讨论设计').scheduled,1);
});
test('只讨论不派工，群聊需点名，相同消息不重复调用，撤回授权立即生效',async t=>{
  const c=setup(t,()=>({summary:'仅讨论',actions:[{type:'task',title:'越权任务'}]}));
  const {send,drain,history,ids,db,settings,key}=c;
  const id=randomUUID();
  assert.equal(send('讨论设计',{id}).scheduled,1);
  assert.equal(send('讨论设计',{id}).duplicate,true);
  assert.equal(send('所有人好',{channel:'team'}).scheduled,0);
  assert.equal(send('@全体成员',{channel:'team',mentions:['all']}).scheduled,0);
  assert.equal(send('仅供本轮参考',{channel:'team',mentions:[ids.engineer]}).scheduled,1);
  const jobs=await drain();
  assert.equal(jobs.length,2);
  assert.ok(jobs.every(x=>x.state==='done'),JSON.stringify(jobs));
  assert.ok(history.every(p=>p.roleMd&&p.projectMd.includes('会话测试')&&p.mode==='discuss'));
  assert.ok(!JSON.stringify(history.find(x=>x.role==='engineer')).includes('讨论设计'));
  assert.equal(JSON.parse(db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key).project).tasks.length,0);
  settings.auth=false;
  assert.equal(send('开始执行').scheduled,0);
  assert.equal(history.length,2);
});
test('角色终端 · 先讨论再开工，保留同一个工作终端，真实消息入账并在派工后继续',async t=>{
  const c=setup(t,()=>assert.fail('不应回落到单次文本驱动'));
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const handles=[];
  c.local.driver.terminal=async opt=>{
    let finish;
    const done=new Promise(r=>{finish=r;});
    const ref={opt,wakes:0,ended:false,done,close:()=>{ref.ended=true;finish(0);},
      wake:()=>{ref.wakes++;return true;},write:()=>true,resize:()=>true};
    handles.push(ref);return ref;
  };
  const allHandles=1+Object.keys(c.ids).length; // original discussion plus all work terminals
  const wake=async (n,id=c.ids.director)=>{
    for(let i=0;i<20;i++){await c.pump();if(handles.length>=n&&c.store.crew.terminals.current(c.key,id)?.pending)break;}
    assert.equal(handles.length,n,JSON.stringify(c.list().jobs));
    return c.store.crew.terminals.current(c.key,id).child.opt.request;
  };
  c.send('可以先讨论吗？');
  const talk=await wake(1);
  assert.equal(handles[0].opt.workDir,undefined);
  assert.equal(talk({type:'context'}).question.text,'可以先讨论吗？');
  assert.throws(()=>talk({type:'dispatch',to:c.ids.engineer,text:'不能启动'}));
  talk({type:'ready'});await c.drain();
  c.send('接着聊');
  await c.pump();await tick();
  assert.equal(handles.length,1);
  assert.throws(()=>talk({type:'ready'}),/context/);
  assert.equal(talk({type:'context'}).question.text,'接着聊');
  talk({type:'ready'});await c.drain();
  const approved=await set(true);
  c.send('自动下一阶段',{workChallenge:approved.work.challenge});
  const lead=await wake(allHandles);
  const leadHandle=c.store.crew.terminals.current(c.key,c.ids.director).child;
  assert.equal(handles[0].ended,true);
  assert.ok(leadHandle.opt.workDir);
  assert.equal(lead({type:'context'}).work,true);
  const action={type:'dispatch',id:randomUUID(),to:c.ids.engineer,text:'检查加法'};
  lead(action);assert.ok(lead(action).duplicate);
  const worker=await wake(allHandles,c.ids.engineer);
  assert.equal(leadHandle.opt.workDir,c.store.crew.terminals.current(c.key,c.ids.engineer).child.opt.workDir);
  assert.equal(worker({type:'context'}).question.text,'检查加法');
  assert.throws(()=>worker({type:'dispatch',to:c.ids.auditor,text:'重复派工'}));
  lead({type:'ready'});await c.pump();
  worker({type:'finish',text:'验证通过'});await c.pump();await c.pump();
  assert.equal(handles.length,allHandles);
  const next=lead({type:'context'});
  assert.equal(next.delegatedResults[0].state,'done',JSON.stringify(c.list().jobs));
  assert.match(next.delegatedResults[0].reply,/验证通过/);
  const doneId=next.delegatedResults[0].taskId;
  const added=lead({type:'task',title:'独立复验',phase:'第一阶段',text:'复验加法'});
  const pending=lead({type:'task',title:'以后再做',phase:'第一阶段',text:'不要一同勾选'});
  const state=()=>JSON.parse(c.db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(c.key).project).tasks;
  assert.equal(state().find(t=>t.id===added.taskId).phase,'第一阶段');
  assert.throws(()=>lead({type:'report',text:'阶段验收',accepted:[doneId,'missing']}));
  assert.equal(state().filter(t=>t.status==='done').length,0);
  const summary={type:'report',text:'独立复验完成，核对输出一致',accepted:[doneId,added.taskId]};
  assert.equal(lead(summary).accepted,2);
  const count=state().find(t=>t.id===doneId).progressLog.length;
  lead(summary);
  assert.equal(state().find(t=>t.id===doneId).progressLog.length,count);
  assert.equal(state().filter(t=>t.status==='done'&&t.completedOn).length,2);
  assert.equal(state().find(t=>t.id===pending.taskId).status,'todo');
  lead({type:'finish',text:'已完成目标'});await c.drain();
  assert.equal(c.list().jobs[0].coordination,'complete');
  assert.equal(c.list().terminal.sessions[c.ids.director].state,'live');
  c.send('进度如何？');await c.pump();await tick();
  assert.equal(handles.length,allHandles);
  assert.equal(lead({type:'context'}).question.text,'进度如何？');
  assert.throws(()=>lead({type:'dispatch',to:c.ids.engineer,text:'讨论不可派工'}));
  lead({type:'ready'});await c.drain();
  c.member(c.ids.director,'stopped');await tick();
  assert.equal(leadHandle.ended,true);
  assert.throws(()=>lead({type:'context'}));
});
test('角色终端 · Git 目录信任提示跨帧到达，巡查和方向键不冲掉待核对状态，读取任务后才报进展',async t=>{
  const c=setup(t,()=>assert.fail('等待本人核对时不调用巡查模型'));
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const typed=[];
  c.local.driver.terminal=async opt=>{
    let exit;const done=new Promise(resolve=>{exit=resolve;});
    return {opt,done,close:()=>exit(0),wake:()=>true,write:b=>{typed.push(b.toString());return true;},resize:()=>true};
  };
  c.send('持续调度',{workChallenge:(await set(true)).work.challenge});await c.pump();
  const opts=c.store.crew.terminals.current(c.key,c.ids.director).child.opt;
  const session=()=>c.list().terminal.sessions[c.ids.director];
  const state=()=>c.list().jobs[0];
  const started=state().started;
  opts.onData(Buffer.from('private-path › 1. Tru\x1b['));
  opts.onData(Buffer.from('0mst and    con'));
  opts.onData(Buffer.from('tinue\r\n2. Back'));
  assert.match(session().hint,/信任/);
  assert.doesNotMatch(JSON.stringify(session()),/private-path/);
  const ws={readyState:1,bufferedAmount:0,send(){},once(){}};
  const view=c.store.crew.terminals.attach(ws,c.key,session().id,0);
  const input=s=>view.command({type:'input',data:Buffer.from(s).toString('base64')});
  input('\x1b[A');input('\x1b[1;1R');
  await c.pump(601000);
  assert.equal(state().started,started);assert.equal(state().reason,session().hint);
  assert.match(session().hint,/信任/);assert.deepEqual(typed,['\x1b[A','\x1b[1;1R']);
  assert.equal(c.history.length,0);
  input('\r');assert.equal(session().hint,'');assert.match(state().reason,/收到终端输入/);
  opts.onData(Buffer.from('Your trust decision will be saved.'));
  assert.match(session().hint,/信任/);
  opts.request({type:'context'});assert.equal(session().hint,'');
  assert.match(state().reason,/已读取本轮任务/);
  assert.equal(state().started,started);
});
test('角色终端 · 仅确认已退出才接续，成员阻塞回到同一总设计师，提示授权不会按键',async t=>{
  const c=setup(t,()=>assert.fail('不回落到旧协议'));
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const list=[];
  c.local.driver.terminal=async opt=>{
    let exit;
    const done=new Promise(resolve=>{exit=resolve;});
    const ref={opt,done,exit,close:()=>exit(0),wake:()=>true,write:()=>assert.fail('不能自动授权'),resize:()=>true};
    list.push(ref);return ref;
  };
  c.send('持续调度',{workChallenge:(await set(true)).work.challenge});await c.pump();
  const handle=id=>c.store.crew.terminals.current(c.key,id).child;
  const first=handle(c.ids.director);
  first.opt.onData(Buffer.from('Do you trust the contents of this project?'));
  assert.match(c.list().jobs[0].reason,/信任/);
  first.exit(1);await tick();await c.pump(60000);
  assert.equal(list.length,Object.keys(c.ids).length+1);
  const second=handle(c.ids.director);
  assert.notEqual(first,second);
  const lead=second.opt.request;
  assert.equal(lead({type:'context'}).mode,'continuous');
  lead({type:'dispatch',to:c.ids.engineer,text:'核查测试条件'});
  lead({type:'ready'});await c.pump();
  const worker=handle(c.ids.engineer).opt.request;
  worker({type:'context'});
  worker({type:'blocked',text:'需要更换验证方案。'+'证据'.repeat(248)+'关键尾部'});
  await c.pump();await c.pump();
  const result=lead({type:'context'}).delegatedResults[0];
  assert.equal(result.state,'failed');assert.match(result.reply,/关键尾部/);
  second.exit(-1);await tick();await c.pump(60000);
  assert.equal(c.list().jobs[0].state,'interrupted');assert.equal(list.length,Object.keys(c.ids).length+1);
});
// Use the normal project, grants, scheduler, role files and mailbox. Only the
// model provider and PTYs are fixtures, with a different resource for each role.
function teamStartup(t,studio=Studio,secretaryAgy=false){
  const unavailable=new Set(),failed=new Set(),started=[];
  const model=m=>secretaryAgy&&m.kind==='secretary'?'gemini-test':'test/'+m.kind;
  const globalTeam={...GT,
    chatAllowed:(_req,_key,id)=>!unavailable.has(id),
    async chatAuth(req,key,id){
      const m=Teams.roster(req.store.db,key).team.config.members.find(x=>x.id===id);
      assert.ok(m&&!unavailable.has(id));
      return {m,textOnly:true,cfg:{expiresAt:Date.now()+60000,policyHash:hash('test-policy')},
        tool:'tool-'+m.kind,check:{version:'test'},node:{id:'local'},
        resource:{channel:secretaryAgy&&m.kind==='secretary'?'agy':'opencode',model:model(m),roleSelected:true,timeoutSec:30}};
    },
    recheckChat:(_req,_key,auth)=>!unavailable.has(auth.m.id)&&auth.resource.model===model(auth.m)};
  const c=setup(t,()=>({summary:'未授权的候选方案'}),{globalTeam,studio});
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const members=Teams.roster(c.db,c.key).team.config.members;
  c.local.driver.terminal=async opt=>{
    const member=members.find(m=>model(m)===opt.resource.model)?.id;
    assert.ok(member);
    if(failed.has(member))throw Error('隔离终端启动失败');
    let finish;
    const done=new Promise(resolve=>{finish=resolve;});
    const child={member,opt,done,ended:false,wakes:0,close(){this.ended=true;finish(0);},
      wake(){this.wakes++;return true;},write:()=>assert.fail('不得代替用户确认'),resize:()=>true};
    started.push(child);
    return child;
  };
  const current=id=>started.find(x=>x.member===id&&!x.ended);
  const until=async predicate=>{
    for(let i=0;i<25;i++){
      await c.pump();
      if(predicate(c.list()))return;
    }
    assert.fail(JSON.stringify({terminal:c.list().terminal,jobs:c.list().jobs}));
  };
  const control=mode=>require('../../agent/routes.cjs').route({...c.req,
    url:new URL('http://localhost/api/agent/controls'),body:{...c.body,mode},
    local:{...c.local,control(){}},calls:{stopChannel(){}}});
  return {...c,set,members,unavailable,failed,started,current,until,control};
}
test('开工集合 · 创建、候选方案、仅授权和普通私聊都不预启动其他成员',async t=>{
  const c=teamStartup(t);
  await c.pump();
  assert.equal(c.started.length,0);
  assert.equal(c.send('开始执行').scheduled,1);
  await c.drain();
  assert.equal(c.started.length,0);
  assert.equal(c.history.length,1);
  const {work}=await c.set(true);
  assert.ok(work.enabled);
  await c.pump();
  assert.equal(c.started.length,0);
  assert.throws(()=>c.send('开始执行',{workChallenge:'过期授权'}));
  assert.equal(c.started.length,0);
  for(const [channel,text] of [[c.ids.director,'开始执行吗？'],[c.ids.engineer,'开始执行']]){
    const before=c.started.length;
    assert.equal(c.send(text,{channel}).directive,'discuss');
    await c.until(()=>!!c.current(channel));
    const {opt}=c.current(channel);
    assert.equal(opt.workDir,undefined);
    assert.equal(opt.request({type:'context'}).question.text,text);
    opt.request({type:'ready'});
    await c.drain();
    assert.equal(c.started.length,before+1);
  }
});
test('开工集合 · 上下文异常、回包丢失、无效回报不会误报职责已读，重取仍有点名',async t=>{
  let fail=false;
  const c=teamStartup(t,{...Studio,context(...args){
    if(fail)throw Error('上下文不可用');
    return Studio.context(...args);
  }});
  const id=c.ids.director;
  c.send('开始执行',{workChallenge:(await c.set(true)).work.challenge});
  await c.until(({terminal})=>terminal.sessions[id]?.state==='live');
  const call=c.current(id).opt.request;
  const status=()=>c.list().terminal.briefing[id].state;
  fail=true;
  assert.throws(()=>call({type:'context'}),/上下文不可用/);
  fail=false;
  assert.equal(status(),'connected');
  const first=call({type:'context'});
  assert.ok(first.roleBriefing);
  assert.equal(status(),'sent');
  assert.throws(()=>call({type:'dispatch',to:'',text:''}));
  assert.equal(status(),'sent');
  assert.deepEqual(call({type:'context'}).roleBriefing,first.roleBriefing);
  assert.throws(()=>call({type:'briefing-received',id:randomUUID()}));
  assert.equal(status(),'sent');
  const ack={type:'briefing-received',id:first.briefingReceipt};
  assert.throws(()=>c.current(c.ids.engineer).opt.request(ack));
  assert.deepEqual(call(ack),{delivered:true});
  assert.equal(status(),'delivered');
  assert.equal(c.list().jobs[0].state,'running');
  assert.equal(call({type:'context'}).roleBriefing,undefined);
  call({type:'report',text:'已读取开工职责'});
  assert.equal(status(),'read');
  assert.equal(call({type:'context'}).roleBriefing,undefined);
});
for(const command of ['开始执行','自动下一阶段'])test('开工集合 · '+command+' 后全员分别读取职责，真实派工复用原终端',async t=>{
  const c=teamStartup(t);
  const args={id:randomUUID(),workChallenge:(await c.set(true)).work.challenge};
  const {director,engineer}=c.ids,others=c.members.filter(m=>m.id!==director);
  assert.ok(others.length>=2);
  assert.equal(c.send(command,args).scheduled,1);
  assert.equal(c.send(command,args).duplicate,true);
  await c.until(({terminal})=>c.members.every(m=>terminal.sessions[m.id]?.state==='live'));
  assert.equal(c.started.length,c.members.length);
  assert.equal(c.history.length,0);
  const lead=c.current(director).opt;
  const leadContext=lead.request({type:'context'});
  assert.ok(leadContext.roleBriefing.name);
  assert.equal(leadContext.roleBriefing.role,'总设计师');
  assert.equal(leadContext.question.text,command);
  assert.equal(leadContext.work,true);
  assert.equal(leadContext.roleMd,GT.roleMd(c.db,c.key,director));
  const before=c.list().terminal;
  for(const {id} of others){
    const {opt}=c.current(id);
    assert.equal(before.briefing[id].state,'connected');
    assert.equal(typeof before.briefing[id].reason,'string');
    assert.ok(opt.initial);
    const ctx=opt.request({type:'context'});
    assert.equal(ctx.roleBriefing.name,c.members.find(m=>m.id===id).name);
    assert.ok(ctx.roleBriefing.role);
    assert.equal(ctx.memberId,id);
    assert.equal(ctx.roleMd,GT.roleMd(c.db,c.key,id));
    assert.ok(ctx.roleMd.length);
    assert.equal(ctx.question,undefined);
    assert.equal(ctx.roundId,undefined);
    assert.equal(c.list().terminal.briefing[id].state,'sent');
    if(id===engineer){
      opt.request({type:'briefing-received',id:ctx.briefingReceipt});
      assert.equal(c.list().terminal.briefing[id].state,'delivered');
      continue; // The model did not send ready. Dispatch should still wake this PTY.
    }
    opt.request({type:'ready'});
    assert.equal(c.list().terminal.briefing[id].state,'read');
  }
  await c.pump();
  const jobs=c.list().jobs;
  assert.deepEqual(jobs.map(x=>[x.member,x.state]),[[director,'running']]);
  const tasks=()=>JSON.parse(c.db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(c.key).project).tasks;
  assert.equal(tasks().length,0);
  const received={type:'dispatch',id:randomUUID(),to:engineer,text:'复核工程构建脚本'};
  const terminal=c.current(engineer),priorWakes=terminal.wakes;
  lead.request(received);
  assert.equal(lead.request(received).duplicate,true);
  await c.until(({jobs})=>jobs.some(j=>j.member===engineer&&j.state==='running'));
  const worker=c.current(engineer).opt;
  assert.equal(c.started.length,c.members.length);
  assert.equal(c.list().terminal.sessions[engineer].id,before.sessions[engineer].id);
  assert.equal(worker.workDir,lead.workDir);
  assert.throws(()=>worker.request({type:'ready'}),/context/);
  // Give the buffered mailbox reply time to settle before the PTY wake-up.
  for(let i=0;i<100&&terminal.wakes===priorWakes;i++)await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(terminal.wakes,priorWakes+1);
  const job=worker.request({type:'context'});
  assert.equal(job.question.text,received.text);
  assert.equal(job.work,true);
  assert.equal(c.list().jobs.filter(j=>j.member===engineer).length,1);
  assert.equal(tasks().length,1);
  assert.equal(tasks()[0].status,'todo');
});
for(const returned of [false,true])test('开工集合 · 恢复'+(returned?'连续调度':'执行者子任务')+'时无须打开私聊，全员后台到位且原编号不变',async t=>{
  const c=teamStartup(t);
  const {director,engineer}=c.ids;
  c.send('自动下一阶段',{workChallenge:(await c.set(true)).work.challenge});
  await c.until(()=>c.started.length===c.members.length);
  const dir=c.current(director).opt.workDir,lead=c.current(director).opt.request;
  assert.ok(dir);
  const root=lead({type:'context'}).roundId;
  lead({type:'dispatch',to:engineer,text:'核对构建结果'});
  lead({type:'ready'});
  await c.until(({jobs})=>jobs.some(j=>j.member===engineer&&j.state==='running'));
  if(returned){
    const worker=c.current(engineer).opt.request;
    worker({type:'context'});
    worker({type:'finish',text:'已完成构建核对'});
    await c.until(({jobs})=>jobs.some(j=>j.coordination==='continued'&&j.state==='running'));
  }
  const before=c.list().jobs,active=before.filter(j=>j.state==='running');
  assert.equal(active.length,1);
  const [job]=active;
  assert.equal(job.member,returned?director:engineer);
  assert.notEqual(job.id,root);
  assert.equal(c.started.length,c.members.length);
  c.control('paused');
  await c.until(({jobs})=>jobs.some(j=>j.id===job.id&&j.state==='paused'));
  assert.ok(c.started.every(child=>child.ended));
  c.store.crew.close();c.start();
  await c.pump();
  assert.equal(c.started.length,c.members.length);
  c.control('open');
  // No renderer, session-open request or crew status poll drives recovery.
  for(let i=0;i<5;i++)await c.pump();
  assert.equal(c.started.length,2*c.members.length);
  const {terminal,jobs}=c.list();
  assert.deepEqual(jobs.map(j=>[j.id,j.state]),before.map(j=>[j.id,j.state]));
  for(const {id,name} of c.members){
    const {opt}=c.current(id);
    assert.equal(terminal.sessions[id].state,'live');
    assert.equal(terminal.sessions[id].work,true);
    assert.equal(opt.workDir,dir);
    assert.equal(opt.initial,true);
    const ctx=opt.request({type:'context'});
    assert.equal(ctx.roleBriefing.name,name);
    assert.equal(ctx.roleMd,GT.roleMd(c.db,c.key,id));
    assert.equal(ctx.roundId,id===job.member?job.id:undefined);
    if(id!==job.member)opt.request({type:'ready'});
  }
  c.control('open');await c.pump();
  assert.deepEqual(c.list().terminal.sessions,terminal.sessions);
  assert.equal(c.started.length,2*c.members.length);
  assert.equal(c.history.length,0);
});
test('开工集合 · 重启接手已排队的开工指令，单独暂停的角色等到恢复才补开',async t=>{
  const c=teamStartup(t);
  const {architect}=c.ids;
  c.member(architect,'paused');
  c.send('开始执行',{workChallenge:(await c.set(true)).work.challenge});
  c.store.crew.close();c.start();
  for(let i=0;i<5;i++)await c.pump();
  assert.equal(c.current(architect),undefined);
  assert.equal(c.started.length,c.members.length-1);
  c.member(architect,'open');
  await c.until(()=>!!c.current(architect));
  const first=c.current(architect);
  assert.equal(first.opt.request({type:'context'}).memberId,architect);
  first.opt.request({type:'ready'});
  c.member(architect,'paused');await c.pump();
  assert.equal(first.ended,true);
  assert.equal(c.current(architect),undefined);
  c.member(architect,'open');
  await c.until(()=>!!c.current(architect));
  const ctx=c.current(architect).opt.request({type:'context'});
  assert.equal(ctx.roleBriefing.name,c.members.find(m=>m.id===architect).name);
  assert.equal(ctx.roundId,undefined);
  assert.equal(c.started.length,c.members.length+1);
  assert.equal(c.list().jobs.length,1);
});
test('开工集合 · 旧页面打开请求不抢启讨论终端，手动结束再打开只补该角色的工程终端',async t=>{
  const c=teamStartup(t),member=c.ids.researcher;
  const terminal=fields=>c.store.crew.route({...c.req,body:{...c.body,member,...fields}},'/crew/terminal');
  const open=()=>terminal({op:'open',cols:120,rows:40});
  c.send('开始执行',{workChallenge:(await c.set(true)).work.challenge});
  await open(); // A stale renderer sees an empty room before the first scheduler pulse.
  assert.equal(c.started.length,0);
  await c.until(()=>c.started.length===c.members.length);
  const first=c.current(member),before=c.list().terminal.sessions;
  const dir=c.current(c.ids.director).opt.workDir;
  assert.equal(first.opt.workDir,dir);
  assert.equal(first.opt.request({type:'context'}).roundId,undefined);
  first.opt.request({type:'ready'});
  await open();
  assert.equal(c.current(member),first);
  await terminal({op:'close',id:before[member].id});
  await c.pump();
  assert.equal(c.current(member),undefined);
  await Promise.all([open(),open()]);
  await c.until(({terminal})=>terminal.sessions[member].state==='live');
  const after=c.list().terminal.sessions;
  for(const {id} of c.members)if(id!==member)assert.equal(after[id].id,before[id].id);
  assert.notEqual(after[member].id,before[member].id);
  assert.equal(after[member].work,true);
  assert.equal(c.current(member).opt.workDir,dir);
  const ctx=c.current(member).opt.request({type:'context'});
  assert.equal(ctx.roleMd,GT.roleMd(c.db,c.key,member));
  assert.ok(ctx.roleBriefing);
  assert.equal(ctx.roundId,undefined);
  assert.equal(c.started.length,c.members.length+1);
  assert.equal(c.list().jobs.length,1);
});
test('开工集合 · 已完成或已停止的指令在调度器重启后不会重新点名或回放',async t=>{
  const c=teamStartup(t);
  const {director}=c.ids;
  const {work}=await c.set(true);
  for(const done of [true,false]){
    c.send('自动下一阶段',{workChallenge:work.challenge});
    await c.until(()=>!!c.current(director));
    const lead=c.current(director).opt.request;
    lead({type:'context'});
    if(done)lead({type:'finish',text:'已核对完成'});
    else c.control('stopped');
    await c.drain();
    const jobs=c.list().jobs,prior=c.started.length;
    assert.equal(jobs[0].state,done?'done':'stopped');
    c.store.crew.close();c.start();
    c.control('open');await c.pump();await c.pump();
    assert.equal(c.started.length,prior);
    assert.deepEqual(c.list().jobs.map(j=>j.id),jobs.map(j=>j.id));
  }
});
test('开工集合 · 一个成员启动失败不影响其他角色，未配置或停用的成员不会启动',async t=>{
  const c=teamStartup(t);
  const {director,engineer,tester,auditor,researcher}=c.ids;
  const workChallenge=(await c.set(true)).work.challenge;
  c.failed.add(tester);
  c.unavailable.add(auditor);
  c.member(researcher,'stopped');
  c.send('开始执行',{workChallenge});
  await c.until(({terminal})=>terminal.briefing?.[tester]?.state==='failed'&&terminal.sessions[engineer]?.state==='live');
  const {briefing}=c.list().terminal;
  assert.ok(briefing[tester].reason);
  assert.equal(c.current(auditor),undefined);
  assert.equal(c.current(researcher),undefined);
  assert.equal(c.current(engineer).opt.request({type:'context'}).memberId,engineer);
  assert.equal(c.list().terminal.briefing[engineer].state,'sent');
  c.current(engineer).opt.request({type:'ready'});
  assert.equal(c.list().terminal.briefing[engineer].state,'read');
  assert.deepEqual(c.list().jobs.map(j=>[j.member,j.state]),[[director,'running']]);
});
function workControl(c){
  const root=tmp();
  c.local.policy={inventory:()=>({spaces:true,root})};
  return {root,set:(enabled,challenge=c.list().work.challenge)=>c.store.crew.route(
    {...c.req,body:{...c.body,enabled,confirmed:true,challenge}},'/crew/work')};
}
test('工程运行十分钟使用总设计师独立只读检查，不中止正常工程或重置开工时间',async t=>{
  let finish;
  const c=setup(t,(p,n,o)=>{
    if(p.mode==='progress-check'){
      assert.equal(o.workDir,undefined);assert.equal(p.role,'director');
      assert.ok(p.status.minutes>=10);
      return {summary:'暂无故障证据',decision:'repair',repair:'无凭据不应重启',actions:[{type:'next'}]};
    }
    assert.ok(o.workDir);
    return new Promise(resolve=>{finish=resolve;});
  });
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const w=await set(true);c.send('开始执行',{workChallenge:w.work.challenge});
  await c.pump();const start=c.list().jobs[0].startedAt;
  await c.pump(500000);assert.equal(c.history.length,1);
  await c.pump(110000);await c.pump(610000);
  assert.deepEqual(c.history.map(x=>x.mode),['step','progress-check','progress-check']);
  assert.equal(c.list().jobs[0].startedAt,start);
  assert.equal(c.list().jobs[0].state,'running');
  assert.match(c.list().jobs[0].reason,/继续执行/);
  finish({summary:'完工'});const jobs=await c.drain();assert.equal(jobs.length,1);assert.equal(jobs[0].state,'done');
});
test('连续工程工具故障由总设计师判断，确认旧进程退出后才按新方案纠正一次',async t=>{
  let stopped=false;
  const c=setup(t,(p,n,o)=>{
    if(n===1){
      o.emit({name:'tool-error'});o.emit({name:'tool-error'});
      return new Promise(resolve=>o.signal.addEventListener('abort',()=>{stopped=true;resolve({error:'CANCELLED'});}));
    }
    if(p.mode==='progress-check'){
      assert.ok(p.status.canRepair);
      return {summary:'工具连续报错',decision:'repair',repair:'检查修改后改用工程自带编译器'};
    }
    assert.ok(stopped&&o.workDir);assert.match(p.correction,/工程自带编译器/);
    return {summary:'已复测'};
  });
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const w=await set(true);c.send('开始执行',{workChallenge:w.work.challenge});
  await c.pump();await c.pump(601000);const jobs=await c.drain();
  assert.ok(stopped);assert.equal(jobs[0].state,'done');assert.equal(c.history.length,3);
});
test('巡查时已恢复输出或用户停止时，迟到的修正意见不能再启动工程',async t=>{
  let changes=0,release,clock=0;
  const controller=new AbortController();
  const watcher=require('../../agent/crew-watch.cjs').watch({role:'director',at:0,now:()=>clock,
    inspect:()=>new Promise(r=>{release=r;}),update:()=>{},intervene:()=>changes++,signal:controller.signal,canFix:true});
  watcher.activity('tool-error');watcher.activity('tool-error');
  const first=watcher.pulse(clock=600000);
  await watcher.pulse(clock+2000);
  watcher.activity('text');
  release({summary:'检查',decision:'repair',repair:'核实'});await first;
  assert.equal(changes,0);
  const later=watcher.pulse(clock=1200000);controller.abort();
  release({summary:'检查',decision:'repair',repair:'核实'});await later;
  assert.equal(changes,0);
});
test('已确认退出且有原工程授权，失败复核可派一个不同的总设计师纠正任务',async t=>{
  const c=setup(t,(p,n,o)=>{
    if(n===1)return {summary:'派工',actions:[{type:'task',title:'编译本阶段',to:[c.ids.tester]}]};
    if(n===2)return {error:'TOOL_ERROR'};
    if(n===3)return {summary:'已辨认配置问题',decision:'repair',repair:'核对构建目录后修复',actions:[]};
    return {summary:'总设计师已核对并修复'};
  });
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const w=await set(true);c.send('开始执行',{workChallenge:w.work.challenge});
  const jobs=await c.drain();
  assert.equal(jobs.length,4,JSON.stringify(jobs));assert.equal(jobs[0].state,'done');
  assert.equal(c.history.at(-1).role,'director');assert.equal(c.history.at(-1).correction,'核对构建目录后修复');
  assert.ok(jobs[0].direct);assert.match(jobs[1].reason,/修正/);
});
test('复核不能重放未确认退出的工程，旧会话和撤销时不执行修正',async t=>{
  const c=setup(t,(p,n)=>n===1?{summary:'派工',actions:[{type:'task',title:'编译',to:[c.ids.tester]}]}:
    n===2?{error:'UNCONFIRMED'}:{summary:'检查',decision:'repair',repair:'不能重放',actions:[]});
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const w=await set(true);c.send('开始执行',{workChallenge:w.work.challenge});
  const jobs=await c.drain();assert.equal(jobs.length,3);assert.equal(jobs[0].directive,'failure-review');
  assert.match(jobs[0].reason,/停止自动推进/);
});
for(const pattern of ['only','last','first','all']){
  test('派工遇阻仅向总设计师回报一次，不重放工程工具或越过失败阶段 · '+pattern,async t=>{
    const calls=[];
    const c=setup(t,(p,n,o)=>{
      calls.push({role:p.role,direct:!!o.workDir,mode:p.mode});
      if(n===1)return {summary:'派工',actions:[{type:'task',title:'当前阶段',
        to:pattern==='only'?[c.ids.tester]:[c.ids.engineer,c.ids.tester],text:'分工检查'}]};
      if(pattern!=='only'&&p.role==='director')return {summary:'实地核实后需要新的设备',actions:[{type:'blocked',text:'请提供设备'}]};
      if(p.role==='director')return {summary:'已核对失败原因',actions:[
        {type:'task',title:'不要重复',to:[c.ids.tester]},{type:'next',text:'跳过失败'},{type:'ask',to:[c.ids.engineer],text:'循环'}]};
      if(pattern==='first'&&p.role==='tester'||pattern==='last'&&p.role==='engineer')return {summary:'完成核对'};
      return {error:p.role==='tester'?'INVALID_OUTPUT':'QUOTA'};
    });
    const {set,root}=workControl(c);
    t.after(()=>clean(root));
    const w=await set(true);
    c.send(pattern==='only'?'开始执行':'自动下一阶段',{workChallenge:w.work.challenge});
    const jobs=await c.drain();
    assert.equal(jobs.length,pattern==='only'?3:4,JSON.stringify(jobs));
    assert.equal(jobs[0].directive,pattern==='only'?'failure-review':'continuous');
    assert.equal(jobs[0].state,'done');
    assert.match(jobs[0].reason,pattern==='only'?/停止自动推进/:/请提供设备/);
    assert.deepEqual(calls.at(-1),{role:'director',mode:pattern==='only'?'failure-review':'continuous',direct:pattern!=='only'});
    assert.ok(calls.slice(0,-1).every(x=>x.direct));
    const results=c.history.at(-1).delegatedResults;
    assert.equal(results.length,jobs.length-2);
    assert.equal(results.filter(x=>x.state==='failed').length,pattern==='all'?2:1);
    assert.ok(results.every(x=>x.taskId&&x.reply));
    assert.equal(c.db.prepare("SELECT count(*) n FROM studio_events WHERE kind='task'").get().n,1);
    c.store.crew.close();c.start();await c.drain();
    assert.equal(c.history.length,jobs.length);
    const old=jobs.find(j=>j.state==='failed');
    c.send('只讨论');
    const historical=c.list().jobs.find(j=>j.id===old.id);
    assert.match(historical.reason,/^历史记录 · \d\d-\d\d \d\d:\d\d/);
    assert.ok(historical.reason.endsWith(old.reason));
    assert.equal(c.db.prepare('SELECT reason FROM crew_jobs WHERE id=?').get(old.id).reason,old.reason);
  });
}
test('持续工程 · 两名成员回报失败后总设计师核对现场、改派、继续至完成，不受六层或 24 项限制',async t=>{
  let checks=0;
  const c=setup(t,(p,n,o)=>{
    assert.ok(o.workDir);
    if(n===1)return {summary:'执行测试和审计',actions:[{type:'task',title:'核实产物',to:[c.ids.tester,c.ids.auditor]}]};
    if(n===2)return {error:'BAD_ANSWER'};
    if(n===3)return {error:'OUTPUT_LIMIT'};
    if(n===4){
      assert.match(p.coordinationNote,/查明原因/);
      assert.deepEqual(p.delegatedResults.map(x=>x.state),['failed','failed']);
      return {summary:'核实本地变更后给执行者处理',actions:[{type:'assign',taskId:p.delegatedResults[0].taskId,to:[c.ids.engineer],text:'只补缺失的测试'}]};
    }
    if(n===5){assert.equal(p.role,'engineer');return {summary:'补测通过'};}
    assert.equal(p.role,'director');
    if(n===6)assert.match(p.delegatedResults[0].reply,/补测通过/);
    checks++;
    if(checks===27)return {summary:'确认通过',actions:[{type:'finish',text:'测试及审计已复验'}]};
    return {summary:'核实第 '+checks+' 项',actions:[{type:checks===4?'next':'continue',text:'核实第 '+(checks+1)+' 项'}]};
  });
  const {set,root}=workControl(c);t.after(()=>clean(root));
  c.send('持续调度',{workChallenge:(await set(true)).work.challenge});
  const jobs=await c.drain();
  assert.equal(c.history.length,32);assert.equal(jobs[0].coordination,'complete');
  assert.equal(jobs.filter(x=>x.state==='failed'&&x.handled).length,2);
  assert.equal(c.list().resumeFrom,'');
  await c.pump(999000);assert.equal(c.history.length,32);
});
test('持续工程 · 旧调用工具事件未被识别时回到总设计师核实现有工程，不重放原调用',async t=>{
  const c=setup(t,(p,n)=>{
    if(n===1)return {error:'TOOL_DENIED'};
    assert.match(p.coordinationNote,/保持现有授权/);
    return {summary:'用已有工具复验完成',actions:[{type:'finish',text:'已复验'}]};
  });
  const {set,root}=workControl(c);t.after(()=>clean(root));
  c.send('自动下一阶段',{workChallenge:(await set(true)).work.challenge});
  await c.pump();assert.equal(c.list().jobs[0].coordination,'waiting');
  await c.pump(61000);await c.drain();
  assert.equal(c.list().jobs[0].coordination,'complete');
  assert.equal(c.history.length,2);
});
test('持续工程 · 复核格式不符、普通文字、暂停恢复和人工接续均不重放成员任务',async t=>{
  const c=setup(t,(p,n)=>n===1?{error:'BAD_ANSWER'}:n===2?{summary:'已核实问题'}:n===3?
    {summary:'等待确认',actions:[{type:'blocked',text:'需要确认'}]}:{summary:'已完成',actions:[{type:'finish',text:'复测通过'}]});
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const workChallenge=(await set(true)).work.challenge;
  c.send('自动下一阶段',{workChallenge});
  await c.pump();assert.equal(c.list().jobs[0].coordination,'waiting');
  c.store.crew.close();c.start();
  c.member(c.ids.director,'paused');await c.pump(60000);assert.equal(c.history.length,1);
  c.member(c.ids.director,'open');await c.pump(61000);await c.pump(61000);
  assert.equal(c.history.length,3);assert.equal(c.list().jobs[0].coordination,'blocked');
  const job=c.list().resumeFrom;
  const resume=(patch={})=>c.store.crew.route({...c.req,body:{...c.body,job,workChallenge,...patch}},'/crew/resume');
  assert.ok(job);assert.throws(()=>resume({workChallenge:'outdated'}));
  resume();assert.throws(()=>resume());await c.drain();assert.equal(c.history.length,4);
  assert.equal(c.list().jobs[0].coordination,'complete');
});
test('旧连续项目 · 历史只读复核经项目主人明确接续，授权与成员结果按原工程继承',async t=>{
  const c=setup(t,(p,n,o)=>{
    if(n===1)return {summary:'检查改动',actions:[{type:'task',title:'测试',text:'独立验证',to:[c.ids.tester]}]};
    if(n===2)return {error:'INVALID_OUTPUT'};
    if(n===3)return {summary:'仅复核'};
    assert.ok(o.workDir);assert.equal(p.mode,'continuous');
    assert.equal(p.delegatedResults[0].state,'failed');
    assert.match(p.coordinationNote,/已有成果/);
    return {summary:'核实完成',actions:[{type:'finish',text:'成果经验证'}]};
  });
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const workChallenge=(await set(true)).work.challenge;
  c.send('开始执行',{workChallenge});
  await c.drain();
  // Recreate the 11.5.3 row layout of a continuous cycle that ended at review.
  c.db.exec("UPDATE crew_jobs SET directive='continuous' WHERE parent IS NULL; UPDATE crew_projects SET directive='continuous'");
  c.store.crew.close();c.start();await c.pump(300000);
  assert.equal(c.history.length,3);
  const job=c.list().resumeFrom;
  assert.equal(job,c.list().jobs[0].id);
  c.store.crew.route({...c.req,body:{...c.body,job,workChallenge}},'/crew/resume');
  const jobs=await c.drain();
  assert.equal(jobs[0].coordination,'complete');assert.ok(jobs[1].handled&&jobs[2].handled);
  assert.equal(c.history.length,4);
});
test('持续工程 · 无法确认进程退出或用户停止时不重派',async t=>{
  const c=setup(t,(p,n)=>n===1?{summary:'分工',actions:[{type:'task',title:'工作项',to:[c.ids.tester]}]}:{error:'UNCONFIRMED'});
  const {set,root}=workControl(c);t.after(()=>clean(root));
  const workChallenge=(await set(true)).work.challenge;
  c.send('持续执行',{workChallenge});
  await c.drain();await c.pump(660000);
  assert.equal(c.history.length,2);assert.equal(c.list().resumeFrom,'');
  assert.equal(c.list().jobs[1].coordination,'blocked');
});
test('总设计师复核失败时结束本轮，禁止递归和定时重放',async t=>{
  const c=setup(t,(_p,n)=>n===1?{summary:'派工',actions:[{type:'task',title:'工作项',to:[c.ids.tester]}]}:{error:'QUOTA'});
  c.send('自动下一阶段');
  const jobs=await c.drain();
  await c.pump(320000);
  assert.equal(c.history.length,3);
  assert.equal(jobs[0].directive,'failure-review');
  assert.equal(jobs[0].state,'failed');
});
test('用户停止团队或替换开工指令后不安排失败复核',async t=>{
  const c=setup(t,(_p,n,o)=>n===1?{summary:'派工',actions:[{type:'task',title:'检查',to:[c.ids.engineer]}]}:
    n===2?new Promise(resolve=>o.signal.addEventListener('abort',()=>resolve({error:'UNCONFIRMED'}),{once:true})):{summary:'继续讨论'});
  c.send('开始执行');
  await c.pump();await c.pump();
  c.send('只讨论');
  const jobs=await c.drain();
  assert.ok(!jobs.some(j=>j.directive==='failure-review'));
  assert.equal(c.history.length,3);
});
test('工程研究员第二轮仅接收公开资料，不携带工程目录',async t=>{
  const calls=[];
  const c=setup(t,(p,n,o)=>{
    calls.push({role:p.role,direct:!!o.workDir});
    if(n===1)return {summary:'委托资料调研',actions:[{type:'task',title:'技术调研',to:[c.ids.researcher]}]};
    if(n===2)return {summary:'准备检索',actions:[{type:'search',engine:'github',query:'SQLite Node'}]};
    if(n===3)return {summary:'核对公开资料',actions:[{type:'knowledge',title:'检索结果',text:'资料待核实'}]};
    return {summary:'收到研究员回报'};
  },{search:async()=>[{title:'公开资料',url:'https://github.com/sqlite/sqlite',description:'说明'}]});
  const {set,root}=workControl(c);
  t.after(()=>clean(root));
  const w=await set(true);
  c.send('开始执行',{workChallenge:w.work.challenge});
  const jobs=await c.drain();
  assert.ok(jobs.every(j=>j.state==='done'),JSON.stringify(jobs));
  assert.deepEqual(calls.filter(x=>x.role==='researcher').map(x=>x.direct),[true,false]);
  assert.equal(c.history[2].publicSearch[0].title,'公开资料');
  assert.equal(c.db.prepare("SELECT count(*) n FROM studio_events WHERE kind='knowledge'").get().n,1);
});
test('失败提示区分检索网络、限流、格式与操作校验，不泄露原始异常',async t=>{
  const c=setup(t,()=>({summary:'检索',actions:[{type:'search',engine:'github',query:'SQLite Node'}]}),
    {search:async()=>{throw Object.assign(Error('private-message'),{cause:{code:'ENOTFOUND'}});}});
  c.send('核实公开索引',{channel:c.ids.researcher});
  const j=(await c.drain())[0];
  assert.equal(j.state,'failed');
  assert.match(j.reason,/检索公开资料.*DNS/);
  assert.doesNotMatch(j.reason,/private-message/);
  const input={engine:'docs',query:'Node SQLite'};
  await assert.rejects(Brain.research(input,null,async()=>new Response('private-message',{status:429})),{code:'SEARCH_ACCESS'});
  await assert.rejects(Brain.research(input,null,async()=>new Response('private-message')),{code:'SEARCH_RESPONSE'});
  const d=setup(t,()=>({summary:'无效操作',actions:[{type:'assign',taskId:null}]}));
  d.send('开始执行');
  assert.match((await d.drain())[0].reason,/操作|任务|字符串/);
});
test('公开资料独立套接字只接受固定索引，校验来源和错误，不降级连接',async t=>{
  const net=require('node:net'),path=require('node:path'),{once}=require('node:events');
  const {serve}=require('../../agent/direct-search.cjs');
  const address=process.platform==='win32'?'\\\\.\\pipe\\jp-search-'+randomUUID():path.join(tmp(t),'lookup.sock');
  let hits=0;
  const server=net.createServer({allowHalfOpen:true},socket=>serve(socket,async url=>{
    assert.equal(url.hostname,'api.github.com');
    hits++;
    return new Response(JSON.stringify({items:[
      {full_name:'SQLite',html_url:'https://github.com/sqlite/sqlite'},
      {full_name:'unsafe',html_url:'https://github.com@example.org/unsafe'}]}));
  }));
  const prev=process.env.JIEPAI_CREW_SEARCH;
  t.after(()=>{
    if(server.listening)server.close();
    if(prev===undefined)delete process.env.JIEPAI_CREW_SEARCH;else process.env.JIEPAI_CREW_SEARCH=prev;
  });
  server.listen(address);await once(server,'listening');
  process.env.JIEPAI_CREW_SEARCH=address;
  const input={type:'search',engine:'github',query:'SQLite'};
  const result=await Brain.research(input,AbortSignal.timeout(5000));
  assert.deepEqual(result,[{title:'SQLite',url:'https://github.com/sqlite/sqlite',description:''}]);
  await assert.rejects(Brain.research({...input,engine:'other'},AbortSignal.timeout(5000)));
  await assert.rejects(Brain.research({...input,query:'https://localhost'},AbortSignal.timeout(5000)));
  assert.equal(hits,1);
  await new Promise(resolve=>server.close(resolve));
  await assert.rejects(Brain.research(input,AbortSignal.timeout(5000)),{code:'SEARCH_IPC'});
});
test('工程授权与开工分离，私聊讨论不执行，派工、汇总继承同一目录，撤销使旧请求失效',async t=>{
  const runs=[];
  const c=setup(t,(p,n,o)=>{
    runs.push({role:p.role,dir:o.workDir,text:o.input});
    if(p.mode==='step'&&n===2)return {summary:'安排实现',actions:[{type:'task',title:'实现加法',to:[c.ids.engineer],text:'修改缺陷并测试'}]};
    return {summary:'处理完毕'};
  });
  const {set,root}=workControl(c);
  t.after(()=>clean(root));
  const before=c.list().work;
  assert.equal(before.available,true);
  const auth=await set(true);
  assert.ok(auth.work.enabled);
  assert.equal(auth.jobs.length,0);
  assert.throws(()=>c.send('开始执行',{workChallenge:before.challenge}));
  c.send('可以解释一下吗？');
  await c.drain();
  assert.equal(runs[0].dir,undefined);
  assert.match(runs[0].text,/禁调用系统命令/);
  c.send('开始执行',{workChallenge:auth.work.challenge});
  await assert.rejects(set(false));
  const jobs=await c.drain();
  assert.ok(jobs.every(j=>j.state==='done'),JSON.stringify(jobs));
  assert.deepEqual(runs.slice(1).map(r=>r.role),['director','engineer','director']);
  assert.equal(jobs.filter(j=>j.direct).length,3);
  for(const r of runs.slice(1)){
    assert.equal(r.dir,runs[1].dir);
    assert.equal(require('node:path').dirname(r.dir),root);
    assert.match(r.text,/本次工程执行已授权/);
    assert.doesNotMatch(r.text,/禁调用系统命令/);
  }
  const f=require('node:path').join(runs[1].dir,'keep.txt');
  fs.writeFileSync(f,'kept');
  await set(false);
  assert.throws(()=>c.send('开始执行',{workChallenge:auth.work.challenge}));
  await set(true);
  assert.equal(fs.readFileSync(f,'utf8'),'kept');
  assert.throws(()=>c.send('开始执行',{workChallenge:auth.work.challenge}));
});
test('接续本机工程使用原目录并在排队后拒绝被替换的目录',async t=>{
  const runs=[];
  const c=setup(t,(p,n,o)=>{runs.push(o.workDir);return {summary:'收到'};});
  const {set,root}=workControl(c),path=require('node:path');
  t.after(()=>clean(root));
  const dir=path.join(root,'linked');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'main.js'),'console.log(42)');
  const api=require('../../agent/project-import.cjs').create({picker:async()=>dir});
  const {ticket}=await api({...c.req,body:{kind:'local',gitOnly:false}},'/project-import/preview');
  await api({...c.req,body:{...c.body,ticket}},'/project-import/bind');
  const auth=await set(true);
  c.send('开始执行',{workChallenge:auth.work.challenge});
  await c.drain();
  assert.deepEqual(runs,[dir]);
  c.send('开始执行',{workChallenge:auth.work.challenge});
  fs.renameSync(dir,dir+'-backup');fs.mkdirSync(dir);
  assert.equal(c.list().work.enabled,false);
  assert.ok((await c.drain()).some(j=>j.state==='failed'));
  assert.equal(runs.length,1);
  await set(false);
  assert.equal(c.list().work.granted,false);
});
test('授权开工后总设计师拆出真实任务，成员在私聊提交源码并由秘书写入普通项目',async t=>{
  const c=setup(t,({role},n)=>{
    if(n===1)return {summary:'安排实现',actions:[{type:'task',title:'输入校验',phase:'一期',to:[c.ids.engineer],text:'导出校验函数'}]};
    if(role==='engineer')return {summary:'提供候选',actions:[{type:'release',title:'一期',files:[{name:'src/check.js',text:'module.exports=x=>x>0;'}]}]};
    return {summary:'汇总交付',actions:[{type:'next',text:'二期'}]};
  });
  c.send('开始执行');
  const jobs=await c.drain();
  assert.equal(jobs.length,3,JSON.stringify(jobs));
  assert.ok(jobs.every(x=>x.state==='done'),JSON.stringify(jobs));
  const member=jobs.find(x=>x.member===c.ids.engineer);
  assert.ok(member.taskId);
  const state=JSON.parse(c.db.prepare('SELECT project FROM studio_projects').get().project);
  assert.equal(state.tasks[0].id,member.taskId);
  assert.equal(state.tasks[0].status,'todo');
  assert.match(state.tasks[0].progressLog[0].note,/候选/);
  assert.equal(Studio.files(c.store,c.key,member.id)[0].name,'src/check.js');
  assert.equal(c.history.at(-1).delegatedResults[0].from,c.ids.engineer);
  assert.equal(c.db.prepare("SELECT count(*) n FROM conversation_topics WHERE kind='pair'").get().n,1);
  await c.pump(310000);
  assert.match(c.db.prepare("SELECT body FROM messages WHERE channel='team'").get().body,/成员动态/);
  assert.equal(c.history.length,3);
});
test('独立审查不实施，明确连续推进才安排下一阶段，支持增派四类中的角色',async t=>{
  const c=setup(t,(p,n)=>{
    if(p.mode==='review')return {summary:'证据待核实',actions:[{type:'task',title:'不应新增'}]};
    if(n===4)return {summary:'增派',actions:[{type:'hire',kind:'architect',text:'核对范围'}]};
    if(n===6)return {summary:'下一步',actions:[{type:'next',text:'双方议定的第二阶段'}]};
    return {summary:'核对反馈'};
  });
  c.send('请审查');
  let jobs=await c.drain();
  assert.equal(jobs.length,3,JSON.stringify(jobs));
  assert.ok(jobs.some(x=>x.member===c.ids.auditor&&x.directive==='review'));
  assert.equal(c.db.prepare("SELECT count(*) n FROM studio_events WHERE kind='task'").get().n,0);
  c.send('自动下一阶段');
  jobs=await c.drain();
  assert.equal(jobs.length,7,JSON.stringify(jobs));
  assert.equal(c.history.at(-1).question.text,'按已确认方案进入下一阶段 · 双方议定的第二阶段');
  const extra=Teams.roster(c.db,c.key).team.config.members.find(m=>m.temporary);
  assert.equal(extra.kind,'architect');
  assert.throws(()=>c.store.write(()=>GT.expand(c.req,c.key,c.ids.director,'director')));
});
test('旧项目升级后，只有项目主人可以按页查阅旧成员的私聊原文，排除群聊、转抄和其他项目',t=>{
  const Chat=require('../../agent/conversations.cjs');
  const c=setup(t,()=>{throw Error('只读查询不能启动角色');});
  const {db,store,req,body}=c,actor=req.actor;
  const old={...body,projectId:randomUUID()},key=scope(actor,old);
  const base={...req,body:old};
  const get=(more={},who=actor,space=old)=>Chat.messages({...base,actor:who,method:'GET',
    url:new URL('http://localhost/messages?'+new URLSearchParams({...space,archive:'direct',...more}))});
  const send=(channel,text,space=old)=>Chat.messages({...base,body:{...space,id:randomUUID(),text,channel,taskId:'',impact:false}});
  const a=send('alpha','旧版本用户原文');
  // V2 had no message metadata. An upgraded database must preserve this message too.
  db.prepare('DELETE FROM message_links WHERE message_id=?').run(a.id);
  store.write(()=>Chat.send({...base,body:{...old,id:randomUUID(),channel:'alpha',taskId:'',impact:false,text:'第一轮答复',ref:a.id}},key,{member:'alpha'}));
  send('team','不能混入项目群');
  const pair=Chat.topics({...base,body:{...old,kind:'pair',label:'成员讨论',audience:['alpha','gamma']}},key);
  send(pair.id,'双人讨论不属于私人对话');
  Chat.messages({...base,body:{...old,id:randomUUID(),channel:'gamma',text:'只在 Gamma 原频道保留',taskId:'t',impact:true}});
  assert.equal(get().items.length,0);
  const upgraded=store.write(()=>GT.apply(base,key));
  const lead=Teams.roster(db,key).lead;
  send(lead,'正在使用的新私聊');
  const summary=get().items;
  assert.deepEqual(summary.map(x=>x.id).sort(),['alpha','gamma']);
  assert.equal(summary.find(x=>x.id==='alpha').count,2);
  assert.equal(summary.find(x=>x.id==='alpha').name,'Alpha');
  const first=get({channel:'alpha',limit:1});
  assert.equal(first.more,true);
  assert.equal(first.items[0].text,'旧版本用户原文');
  assert.equal(first.items[0].speaker,'user');
  const second=get({channel:'alpha',limit:1,after:first.after});
  assert.equal(second.more,false);
  assert.equal(second.items[0].text,'第一轮答复');
  assert.equal(second.items[0].speaker,'alpha');
  assert.deepEqual(Object.keys(second.items[0]).sort(),['at','id','seq','speaker','taskId','text']);
  for(const channel of ['team',pair.id,lead,randomUUID()])assert.throws(()=>get({channel}),{code:'ARCHIVE'});
  assert.throws(()=>get({channel:'alpha'},{...actor,member:lead,scope:key}),{code:'OWNER'});
  assert.throws(()=>get({channel:'alpha'},{...actor,owner:hash('other')}),{code:'ARCHIVE'});
  assert.deepEqual(get({},actor,body).items,[]);
  assert.throws(()=>send('alpha','不可继续写入'));
  assert.throws(()=>Chat.messages({...base,url:new URL('http://localhost/messages?archive=direct')}),{code:'READ_ONLY'});
  assert.equal(Teams.roster(db,key).team.revision,upgraded.revision);
  assert.equal(c.history.length,0);
});
test('团队撤下的 UUID 成员按原名保留，恢复成员后历史自动回到活动私聊',t=>{
  const Chat=require('../../agent/conversations.cjs');
  const c=setup(t,()=>({summary:'未调用'})),id=c.ids.tester;
  const {store,db,req,key,body}=c;
  const url=new URL('http://localhost/messages?'+new URLSearchParams({...body,archive:'direct'}));
  const get=()=>Chat.messages({...req,method:'GET',url});
  const team=Teams.state(db,key),config=team.config;
  const member=config.members.find(m=>m.id===id);
  Chat.messages({...req,body:{...body,id:randomUUID(),channel:id,text:'撤下前的记录',taskId:'',impact:false}});
  assert.deepEqual(get().items,[]);
  const next={...config,members:config.members.filter(m=>m.id!==id)};
  store.write(()=>Teams.publish(db,req.actor,key,next,true,team.revision+1,'studio.apply'));
  assert.equal(get().items[0].id,id);
  assert.equal(get().items[0].role,member.role);
  assert.equal(get().items[0].name,member.name);
  url.searchParams.set('channel',id);
  assert.equal(get().items[0].text,'撤下前的记录');
  store.write(()=>Teams.publish(db,req.actor,key,config,true,team.revision+2,'restore'));
  assert.throws(get,{code:'ARCHIVE'});
  url.searchParams.delete('archive');
  assert.equal(get().items[0].text,'撤下前的记录');
});
test('主控按授权角色选取精确的配对端、账号及上游 ID，断线前已发的调用不重试',async t=>{
  const c=setup(t,()=>{throw Error('不能回退到本机。');});
  const {stable}=require('../../dist/project-access.js');
  const {db,store,req,key}=c;
  const {owner,source}=req.actor,node=randomUUID(),invitation=randomUUID(),session=randomUUID(),at=Date.now();
  const model='demo/provider-model',quota={alias:'sample',provider:'OpenCode'};
  const adapter={id:'fixture',type:'opencode',quota,status:'connected',terms:'role',model:'@role',catalog:[model],timeout:60};
  const info={name:'测试端',policy:hash('policy'),expires:at+120000,adapters:[adapter],parallel:1},caps=stable(info);
  const s={session,id:node,at,info,epoch:1,metrics:{running:[]}};
  c.store.crew.close();
  const sent=[];
  store.network={lifetime:30000,clients:new Map([[node,s]]),assertCurrent:x=>assert.equal(x,s),
    send:(_s,type,fields)=>{sent.push({...fields,type});return true;}};
  store.remoteJobs={enabled:()=>true};
  const scan={id:hash(stable(['remote',node,1,info.policy,adapter.id,quota])),nodeId:node,nodeName:info.name,
    remote:true,adapter:adapter.id,channel:'opencode',provider:quota.provider,account:quota.alias,catalog:[model]};
  const {revision,...profile}=GT.initial();
  profile.chat=true;
  profile.scans=[scan];
  profile.roles.find(r=>r.kind==='director').models=[{tool:scan.id,name:model,billing:'accepted'}];
  const payload=stable(profile);
  store.write(()=>{
    const library=db.prepare('SELECT library FROM global_team_links WHERE scope=?').get(key).library;
    db.prepare('INSERT INTO global_team_libraries VALUES(?,?,?,?,?)').run(library,revision+1,payload,hash(payload),at);
    db.prepare('INSERT INTO node_invitations(id,owner,source,scope,code_hash,created_at,expires,state) VALUES(?,?,?,?,?,?,?,?)')
      .run(invitation,owner,source,key,hash('fixture'),at,at+120000,'used');
    db.prepare('INSERT INTO devices(id,owner,source,invited,name,os,public_key,fingerprint,status,revision,epoch,session,created_at,capabilities,digest) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(node,owner,source,invitation,info.name,'linux','fixture',hash('pubkey'),'paired',1,1,session,at,caps,hash(caps));
    GT.apply(req,key);
  });
  assert.ok(GT.chatAllowed(req,key,c.ids.director));
  const choice=Peer.remoteChoice(req,key,c.ids.director,GT);
  assert.equal(choice.packet.model,model);
  assert.equal(choice.packet.cents,null);
  assert.equal(choice.packet.terms,'paid');
  c.start();
  c.send('讨论设计');
  await c.pump();
  assert.equal(sent[0]?.type,'crew-call',JSON.stringify(c.list().jobs));
  assert.equal(sent[0].adapter,scan.adapter);
  store.crew.lost(s);
  const jobs=await c.drain();
  assert.equal(jobs[0].state,'interrupted');
  assert.equal(sent.length,1);
  s.info.policy=hash('changed');
  assert.throws(()=>Peer.remoteChoice(req,key,c.ids.director,GT));
});
test('执行者、测试、审核以真实隔离版本为据，固定检查可运行而候选源码不执行',async t=>{
  const path=require('node:path');
  const c=setup(t,(p,n)=>{
    if(n===1)return {summary:'分配',actions:[{type:'task',title:'输入校验',to:[c.ids.engineer],text:'新增样例'}]};
    if(p.role==='engineer')return {summary:'待验证',actions:[{type:'release',title:'初稿',files:[
      {name:'src/check.js',text:'throw new Error("这段候选代码不应执行");'},
      {name:'src/ok.json',text:'{"value":"OK"}'}]}]};
    if(n===3)return {summary:'开始测试',actions:[{type:'assign',taskId:c.list().jobs.find(x=>x.member===c.ids.engineer).taskId,to:[c.ids.tester],text:'检查格式'}]};
    if(p.role==='tester')return {summary:'核查',actions:[{type:'test',program:'test-json',expected:'OK'}]};
    return {summary:'等待用户核验'};
  });
  const program=pathAt('fixed.cjs'),source='console.log(JSON.parse(require("node:fs").readFileSync("src/ok.json","utf8")).value);';
  function pathAt(name){return path.join(c.dir,name);}
  fs.writeFileSync(program,source,{flag:'wx'});
  const cfg={digest:'fixture',tests:[{key:'test-json',label:'核对格式',path:program,digest:hash(source)}]};
  c.store.engine={sources:()=>[{main:true,id:'approved'}],authorized:(_key,id,right)=>{
    assert.equal(id,'approved');assert.equal(right,'test');return {s:{files:['src/check.js','src/ok.json']},cfg};
  }};
  c.send('开始执行');
  const jobs=await c.drain();
  assert.equal(jobs.length,5,JSON.stringify(jobs));
  const tested=jobs.find(x=>x.member===c.ids.tester);
  assert.equal(tested.state,'done',tested.reason);
  assert.match(tested.reason,/输出与预期相符/);
  assert.match(tested.reason,/语法通过/);
  Studio.record(c.store,c.key,{id:randomUUID(),type:'release',title:'人工挂载',files:[{name:'manual.js',text:'user-source'}]});
  c.send('请审查');
  await c.drain();
  const audit=c.history.find(p=>p.role==='auditor');
  assert.ok(audit?.candidate?.checks[0].includes('程序摘要'));
  assert.equal(audit.candidate.title,'初稿');
  assert.ok(!JSON.stringify(audit).includes('user-source'));
  const malformed=await require('../../agent/crew-check.cjs').inspect({files:[
    {name:'bad.js',text:'var x = ;'},{name:'bad.json',text:'not a value'}]},new AbortController().signal);
  assert.match(malformed,/语法失败/);assert.match(malformed,/格式失败/);
});
test('共用工具 · 开工后由架构工程师交付，秘书检查，审核员检索，检索结果不能代替调度',async t=>{
  let searched=0;
  const c=setup(t,p=>{
    if(p.role==='director'&&!p.delegatedResults)return {summary:'安排',actions:[
      {type:'task',title:'初稿',to:[c.ids.architect],text:'交付初稿'}]};
    if(p.role==='architect')return {summary:'完成初稿',actions:[{type:'release',title:'样例',files:[{name:'demo.json',text:'{}'}]}]};
    if(p.role==='director'&&p.delegatedResults[0].from===c.ids.architect)return {summary:'核查',actions:[
      {type:'assign',to:[c.ids.secretary,c.ids.auditor],taskId:p.delegatedResults[0].taskId,text:'检查和查证'}]};
    if(p.role==='secretary')return {summary:'检查初稿',actions:[{type:'test'}]};
    if(p.role==='auditor'&&!p.publicSearch)return {summary:'查证',actions:[{type:'search',engine:'docs',query:'JSON'}]};
    if(p.publicSearch)return {summary:'已查证',actions:[{type:'knowledge',title:'格式',text:'来源'},
      {type:'ask',text:'不要转派',to:[c.ids.engineer]}]};
    return {summary:'已核对'};
  },{search:async()=>{searched++;return [{title:'JSON',url:'https://learn.microsoft.com/'}];}});
  c.send('开始执行');
  const jobs=await c.drain();
  assert.ok(jobs.every(j=>j.state==='done'),JSON.stringify(jobs));
  assert.equal(searched,1);
  assert.match(jobs.find(j=>j.member===c.ids.secretary).reason,/格式通过/);
  assert.equal(c.db.prepare("SELECT count(*) n FROM studio_events WHERE kind='knowledge'").get().n,1);
  assert.equal(jobs.some(j=>j.member===c.ids.engineer),false);
});
test('检索中断 · 独立检索失败仍交回已确定的派工与工程结果',async t=>{
  const c=setup(t,(_p,n)=>n===1?{summary:'按现场实施',actions:[{type:'search',engine:'docs',query:'Node'},
    {type:'task',title:'最小复现',text:'验证',to:[c.ids.tester]}]}:{summary:'已查验'},
    {search:async()=>{throw Error('offline');}});
  c.send('开始执行');
  const jobs=await c.drain();
  assert.ok(jobs.every(j=>j.state==='done'),JSON.stringify(jobs));
  assert.deepEqual(c.history.map(p=>p.role),['director','tester','director']);
  assert.equal(c.db.prepare("SELECT count(*) n FROM messages WHERE body LIKE '%检索或汇总未完成%'").get().n,1);
});
test('关掉角色工具阻止检索和任务变更，工具失败不可显示成功',async t=>{
  let web=0;
  const c=setup(t,p=>p.role==='researcher'?{summary:'检索前',actions:[{type:'search',engine:'docs',query:'Node'}]}:
    {summary:'工作计划',actions:[{type:'task',title:'不应创建'}]},{search:async()=>{web++;return [];}});
  // Replace only the isolated test project's permission predicate.
  c.settings.deny=true;
  c.send('开始执行');c.send('查一下',{channel:c.ids.researcher});
  const jobs=await c.drain();
  assert.equal(web,0);
  assert.equal(c.db.prepare("SELECT count(*) n FROM studio_events WHERE kind='task'").get().n,0);
  assert.ok(jobs.every(x=>x.state==='done'&&x.reason.includes('工具已关闭')));
});
test('执行中暂停待确认退出后恢复，终止后不自动重放，人工修改优先且通知对口成员',async t=>{
  const c=setup(t,(_p,n,o)=>n===2?{summary:'已恢复'}:new Promise(resolve=>{
    o.signal.addEventListener('abort',()=>resolve({error:'CANCELLED'}),{once:true});
  }));
  c.send('讨论项目');
  await c.pump();
  assert.equal(c.list().jobs[0].state,'running');
  c.member(c.ids.director,'paused');
  assert.equal((await c.drain())[0].state,'paused');
  c.member(c.ids.director,'open');
  assert.equal((await c.drain())[0].state,'done');
  c.send('讨论中止');
  await c.pump();
  c.member(c.ids.director,'stopped');
  assert.equal((await c.drain())[0].state,'stopped');
  c.member(c.ids.director,'open');
  await c.drain();
  assert.equal(c.history.length,3);
  c.send('手动调整',{channel:c.ids.engineer,taskId:'t'});
  await c.pump();
  const event={id:randomUUID(),text:'目标调整',taskIds:['t']};
  c.store.crew.changed(c.key,event);c.store.crew.changed(c.key,event);
  assert.equal((await c.drain())[0].state,'stopped');
  const count=c.db.prepare("SELECT count(*) n FROM messages WHERE speaker=? AND channel='team' AND body LIKE '%目标调整%'").get(c.ids.secretary).n;
  assert.equal(count,1);
  assert.equal(fs.readdirSync(c.dir).filter(x=>x.startsWith('crew-')).length,0);
});
test('换模保留角色记忆，区分会话并压缩长历史',async t=>{
  const c=setup(t,()=>({summary:'已了解。'}));
  for(let i=0;i<11;i++){
    c.send('讨论第'+i+'轮');await c.drain();
  }
  c.settings.model='test/model-b';
  c.send('回顾方案');
  const jobs=await c.drain(),last=c.history.at(-1);
  assert.equal(jobs[0].model,'test/model-b');
  assert.match(last.memory,/第0轮/);
  assert.equal(last.turns.length,15);
  c.send('只向秘书说明',{channel:c.ids.secretary});
  await c.drain();
  assert.equal(c.history.at(-1).memory,'');
  assert.equal(c.history.at(-1).turns.length,0);
});
test('明确问题可拉多人群聊，重复询问不循环，项目以外的成员不参与',async t=>{
  const c=setup(t,(p,n)=>n===1||p.role==='director'?
    {summary:'征求建议',actions:[{type:'ask',text:'方案的风险？',label:'讨论风险',to:[c.ids.architect,c.ids.tester]}]}:
    {summary:'有一条反馈'});
  c.send('征求建议');
  const jobs=await c.drain();
  assert.equal(jobs.length,4,JSON.stringify(jobs));
  assert.ok(jobs.every(x=>x.state==='done'));
  const group=c.db.prepare("SELECT audience,id FROM conversation_topics WHERE kind='discussion'").get();
  assert.deepEqual(JSON.parse(group.audience),[c.ids.director,c.ids.architect,c.ids.tester].sort());
  assert.throws(()=>c.send('越界',{channel:group.id,mentions:[c.ids.secretary]}));
});
test('未能确认退出、工具授权撤销及异常重启都不能重放已发出的请求',async t=>{
  const c=setup(t,(_p,n,o)=>n===1?{error:'UNCONFIRMED'}:
    new Promise(resolve=>o.signal.addEventListener('abort',()=>resolve({error:'CANCELLED'}),{once:true})));
  c.send('首次');
  assert.equal((await c.drain())[0].state,'interrupted');
  c.send('撤销');
  await c.pump();
  c.settings.auth=false;
  assert.equal((await c.drain())[0].state,'failed');
  c.settings.auth=true;
  c.send('重启');
  await c.pump();
  c.store.crew.close();c.start();
  const jobs=await c.drain();
  assert.equal(jobs[0].state,'interrupted');
  assert.equal(c.history.length,3);
});
test('技术研究员按固定资料源检索，写知识库并保留出处；拒绝任意网址、命令和交付路径穿越',async t=>{
  let searched=0;
  const search=(a,s)=>Brain.research(a,s,async url=>{
    assert.equal(url.hostname,'api.github.com');searched++;
    return new Response(JSON.stringify({items:[{full_name:'example/test',html_url:'https://github.com/example/test'}]}));
  });
  const c=setup(t,(_p,n)=>n===1?{summary:'查询',actions:[{type:'search',engine:'github',query:'SQLite Node'}]}:
    {summary:'查到仓库',actions:[{type:'knowledge',title:'数据库技术',text:'保留待核对的来源'}]},{search});
  c.send('技术检索',{channel:c.ids.researcher});
  const jobs=await c.drain();
  assert.equal(jobs[0].state,'done',jobs[0].reason);
  assert.equal(searched,1);
  assert.match(c.history.at(-1).publicSearch[0].url,/example\/test/);
  assert.equal(c.db.prepare("SELECT count(*) n FROM studio_events WHERE kind='knowledge'").get().n,1);
  await assert.rejects(search({engine:'github',query:'https://localhost'},new AbortController().signal));
  await assert.rejects(search({engine:'other',query:'command'},new AbortController().signal));
  assert.equal(searched,1);
  assert.throws(()=>Brain.releaseFiles([{name:'../project.txt',text:'no'}]));
  assert.throws(()=>Brain.releaseFiles([{name:'.github/workflows/publish.yml',text:'no'}]));
  assert.throws(()=>Brain.releaseFiles([{name:'index.js',text:'a'},{name:'Index.js',text:'b'}]));
});
test('真实结果必须匹配授权 model，配对执行端只接收有效文本，拒绝重复发包和越权工具',async t=>{
  const dir=tmp();t.after(()=>clean(dir));
  const adapter='test-agent',model='demo/model-a',policy=hash('rules'),details=new Map([[adapter,{version:'v0',catalog:[model]}]]);
  const tool={id:adapter,type:'opencode',timeout:60,resource:{channel:'opencode',terms:'role',model:'@role'}};
  const packet={adapter,policy,model,terms:'paid',cents:null,expires:Date.now()+10000};
  const observed=[];
  const driver={start:({resource,input,dir})=>{
    assert.ok(fs.existsSync(dir));observed.push({resource,input});
    return {done:Promise.resolve({output:{summary:'远端答复'},observedModel:model})};
  }};
  assert.throws(()=>Peer.boundSelection({...packet,model:'demo/unknown'},tool,details.get(adapter)));
  const info={policy,parallel:1,adapters:[{id:adapter,status:'connected',quota:{provider:'demo'}}]};
  const s={session:'abc',epoch:2,info,metrics:{running:[]}};
  const tools={capabilities:()=>info,rules:{maxLoad:100,minFreeMB:0,minDiskMB:0,from:0,to:0},
    chat:(packet,signal,timeout)=>Peer.runText({tools:[tool],details,state:dir,driver},packet,signal,timeout)};
  const sent=[];
  const connection={send:(type,body)=>{sent.push(body);return hub.message(s,{...body,type,session:s.session,epoch:s.epoch});}};
  const worker=Peer.worker({cfg:{parallel:1,expires:packet.expires+200},tools,busy:()=>0,meters:()=>({}),can:()=>true,connection:()=>connection});
  const net={assertCurrent:peer=>assert.equal(peer,s),
    send:(_s,type,fields)=>worker.message({...fields,type,session:s.session,epoch:s.epoch})};
  const hub=Peer.hub(net),id=randomUUID();
  const first=await hub.run({s,packet},id,'用户提问',new AbortController().signal);
  await tick();
  assert.equal(first.output?.summary,'远端答复',JSON.stringify(first));
  assert.equal(observed[0].resource.terms,'paid');
  assert.equal(observed[0].resource.cents,null);
  assert.equal(observed[0].resource.model,model);
  assert.equal(observed[0].input,'用户提问');
  const again=await hub.run({s,packet},id,'用户提问',new AbortController().signal);
  assert.equal(again.error,'TERMS');
  assert.throws(()=>net.send(s,'crew-call',{...packet,id:randomUUID(),command:'invalid'}));
  assert.equal(observed.length,1);
  assert.ok(sent.length>=2);
  assert.deepEqual(fs.readdirSync(dir),[]);
});

test('同伴单独向 agy 秘书留言时按原会话回帖一次，用户私聊仍然进终端',async t=>{
  const c=teamStartup(t,Studio,true);
  const {director,secretary}=c.ids;
  c.send('请向秘书核对进展',{channel:director});
  await c.until(()=>!!c.current(director));
  const lead=c.current(director).opt.request;
  lead({type:'context'});
  const {channel,id}=lead({type:'ask',to:secretary,text:'请回复进展。'});
  lead({type:'ready'});
  let attempts=0;
  c.local.driver.start=opts=>{
    attempts++;
    assert.equal(opts.replyOnly,true);
    assert.equal(opts.workDir,undefined);
    assert.equal(opts.resource.channel,'agy');
    const input=JSON.parse(opts.input.split('\n').at(-1));
    assert.equal(input.question.from,director);
    assert.equal(input.role,'secretary');
    return {done:Promise.resolve({output:{summary:'已核实。',actions:[{type:'ask',to:[director],text:'不能重新唤醒'}]}})};
  };
  const jobs=await c.drain();
  assert.equal(attempts,1);
  assert.equal(jobs.length,2);
  assert.equal(c.current(secretary),undefined);
  assert.equal(lead({type:'read',to:channel}).items.filter(m=>m.speaker===secretary&&m.text==='已核实。').length,1);
  assert.equal(c.db.prepare('SELECT l.ref FROM messages m JOIN message_links l ON l.message_id=m.id WHERE m.channel=? AND m.speaker=?').get(channel,secretary).ref,id);
  c.send('你好',{channel:secretary});
  await c.until(()=>!!c.current(secretary));
  const ask=c.current(secretary).opt.request;
  assert.equal(ask({type:'context'}).question.from,'user');
  ask({type:'ready'});
  await c.drain();
  assert.equal(attempts,1);
});

test('四档推理偏好 · 终端收到所选强度，远端不附加虚构的变体',async t=>{
  const c=teamStartup(t),lead=c.ids.director;
  const effort=require('../../agent/crew-effort.cjs');
  const prefix='effort/member/'+hash(JSON.stringify([lead,'opencode','test/director']))+'/';
  c.db.prepare('INSERT INTO crew_receipts(scope,id,at) VALUES(?,?,?)').run(c.key,prefix+'pref-ultra',Date.now());
  c.send('请讨论测试策略',{channel:lead});
  await c.until(()=>!!c.current(lead));
  const {opt}=c.current(lead);
  assert.equal(opt.resource.model,'test/director');
  assert.equal(opt.resource.effort,undefined);
  assert.match(opt.request({type:'context'}).roleMd,/推理偏好为极高/);
  const remote={channel:'opencode',model:'test/director',source:{catalog:['test/director']},packet:{model:'test/director'}};
  const shot=effort.snapshot(c.db,c.key,lead,null,remote);
  assert.equal(effort.bind(remote,shot),remote);
  assert.equal(effort.bind(remote,shot).packet.effort,undefined);
  assert.match(effort.instruction(shot,'任务'),/^推理偏好为极高.*\n任务$/);
  opt.request({type:'ready'});
  const jobs=await c.drain();
  assert.equal(jobs[0].effort,'pref-ultra');
});

test('重启后仅核对已送达的秘书双人回帖，排队的新问题仍交模型处理',async t=>{
  const c=teamStartup(t,Studio,true),{director,secretary}=c.ids;
  c.send('请向秘书核对',{channel:director});
  await c.until(()=>!!c.current(director));
  const lead=c.current(director).opt.request;
  lead({type:'context'});
  const {channel}=lead({type:'ask',to:secretary,text:'第一条问题'});
  lead({type:'ask',to:secretary,text:'第二条问题'});
  c.member(secretary,'paused');
  lead({type:'ready'});
  const first=c.db.prepare('SELECT id FROM crew_jobs WHERE member=? ORDER BY rowid LIMIT 1').get(secretary);
  c.db.prepare('UPDATE crew_jobs SET started=? WHERE id=?').run(Date.now()-200,first.id);
  c.member(secretary,'open');
  const old=require('../../agent/role-mail.cjs').exchange({req:c.req,key:c.key,member:secretary,roundId:first.id,
    packet:{type:'reply',to:channel,text:'上一轮答复已交付。'}});
  const calls=[];
  c.local.driver.start=opts=>{
    calls.push(JSON.parse(opts.input.split('\n').at(-1)).question.text);
    return {done:Promise.resolve({output:{summary:'第二条答复。',actions:[]}})};
  };
  await c.drain();
  assert.deepEqual(calls,['第二条问题']);
  const recovered=c.db.prepare('SELECT state,result FROM crew_jobs WHERE id=?').get(first.id);
  assert.equal(recovered.state,'done');assert.equal(recovered.result,old.id);
  assert.equal(lead({type:'read',to:channel}).items.filter(m=>m.speaker===secretary).length,2);
});

test('接续工程 · 确认新方案后再盘点，旧建议不回流，新待办仍可登记',async t=>{
  let round=0;
  const c=setup(t,p=>p.role==='architect'?{summary:'已核对工程'}:{
    summary:'补充待办',proposals:[{title:'旧接口复核'},...(round?[{title:'增加回归用例'}]:[])]});
  const op=await linked(c);
  op('analyze',{revision:1,confirmed:true});await c.drain();
  assert.deepEqual(intakePanel(c).tasks.map(t=>t.title),['旧接口复核']);
  const {revision}=c.db.prepare('SELECT revision FROM studio_projects WHERE scope=?').get(c.key);
  Studio.replacePlan(c.store,c.key,{id:randomUUID(),title:'新方案',member:'echo',text:'用户决定替换',
    baseRevision:revision,tasks:[{title:'新接口设计',phase:'设计'}]});
  round++;
  op('analyze',{revision:1,confirmed:true});await c.drain();
  assert.deepEqual(intakePanel(c).tasks.map(t=>t.title),['新接口设计','增加回归用例']);
  assert.equal(c.list().directive,'discuss');
  assert.ok(c.list().jobs.every(j=>j.state==='done'));
});
