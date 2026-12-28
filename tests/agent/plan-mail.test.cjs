'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {tmp,clean,sample}=require('../../qa/lab.cjs');
const {openDatabase,hash}=require('../../agent/database.cjs');
const {scope}=require('../../agent/records.cjs');
const GT=require('../../agent/global-team.cjs'),T=require('../../agent/teams.cjs');
const Crew=require('../../agent/crew.cjs'),Studio=require('../../agent/studio.cjs');
const Brain=require('../../agent/crew-brain.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const replacement=()=>({type:'plan',baseRevision:1,title:'最终计划',text:'用户确认采用两阶段方案',
  tasks:[{taskId:'a',phase:'验证'},{taskId:'a1'},{taskId:'a2'},{title:'回归测试',phase:'发布'}]});
function setup(t,interactive=true){
  const dir=tmp(),store=openDatabase({dir}),{db}=store;
  let at=Date.now();
  t.after(async()=>{store.crew?.close();await tick();store.close();clean(dir);});
  const actor={owner:hash(randomUUID()),source:'http://127.0.0.1:11322'};
  const flags={real:true,enabled:true,simulate:false},project=sample().projects[0];
  const body={instance:randomUUID(),generation:randomUUID(),projectId:project.id},key=scope(actor,body);
  const req={actor,store,method:'POST',body,flags},prompts=[];
  store.write(()=>GT.apply(req,key));
  const ids=Object.fromEntries(T.roster(db,key).team.config.members.map(m=>[m.kind,m.id]));
  Studio.route({...req,body:{...body,project}},'/studio/open');
  const driver={fixture:true,start:({input})=>{
    assert.ok(!interactive);
    prompts.push(JSON.parse(input.split('\n').at(-1)));
    return {done:Promise.resolve({output:{summary:'本次调整',actions:[replacement()]}})};
  }};
  if(interactive)driver.terminal=({request,workDir})=>{
    assert.equal(workDir,undefined);
    let exit;
    const done=new Promise(resolve=>{exit=resolve;});
    return {request,done,close:()=>exit(0),wake:()=>true,write:()=>true,resize:()=>true};
  };
  const globalTeam={...GT,chatAllowed:()=>true,recheckChat:()=>true,chatAuth:async()=>({
    textOnly:true,cfg:{expiresAt:Date.now()+60000},check:{version:'test'},node:{id:'test-node'},
    resource:{timeoutSec:30,model:'test/model-a'}})};
  const crew=store.crew=Crew.create({store,flags,local:{driver},globalTeam});
  const request=(url,fields)=>crew.route({...req,body:{...body,...fields}},url);
  const jobs=()=>db.prepare('SELECT directive,state,reason FROM crew_jobs WHERE scope=? ORDER BY rowid').all(key);
  const projectRow=()=>JSON.parse(db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key).project);
  const archives=()=>require('../../agent/studio-plans.cjs').list(db,key);
  const terminal=async member=>{
    await request('/crew/terminal',{member,op:'open',cols:80,rows:25});
    const s=crew.terminals.current(key,member);await s.ready;
    return s.child.request;
  };
  const send=async(text,member=ids.director)=>{
    const res=request('/crew/messages',{channel:member,id:randomUUID(),impact:false,taskId:'',text});
    assert.equal(res.scheduled,1,res.notice);assert.equal(res.directive,'discuss');
    for(let i=0;i<50;i++){
      crew.pulse(at+=400);await tick();await tick();
      if(interactive&&crew.terminals.current(key,member)?.pending)return crew.terminals.current(key,member).child.request;
      if(!interactive&&jobs().at(-1).state==='done')return;
    }
    assert.fail(JSON.stringify(jobs()));
  };
  return {req,key,ids,jobs,archives,projectRow,terminal,send,prompts,db};
}
test('计划消息 · 空闲私聊也能核对全量清单并同步改案，不开工、不派单、不动验收记录',async t=>{
  const c=setup(t),call=await c.terminal(c.ids.director),initial=c.projectRow();
  const context=call({type:'context'});
  assert.equal(context.work,false);assert.equal(context.plan.total,4);assert.equal(context.plan.baseRevision,1);
  assert.match(context.roleMd,/归档失效任务/);
  const first=call({type:'plan-list',limit:2}),second=call({type:'plan-list',limit:2,after:first.after});
  assert.ok(first.more);assert.ok(!second.more);
  assert.equal(first.baseRevision,second.baseRevision);
  assert.deepEqual([...first.items,...second.items].map(x=>x.taskId),['a','a1','a2','b']);
  const packet={id:randomUUID(),...replacement()};
  const receipt=call(packet);
  assert.deepEqual(receipt,{id:packet.id,revision:2,retained:3,archived:1,added:1,duplicate:false});
  assert.deepEqual(call(packet),{...receipt,duplicate:true});
  assert.throws(()=>call({...packet,title:'另一个方案'}),{code:'DUPLICATE'});
  assert.throws(()=>call({...packet,id:randomUUID()}),{code:'PLAN_CHANGED'});
  assert.equal(c.archives().length,1);assert.equal(call({type:'context'}).plan.baseRevision,2);
  const tasks=c.projectRow().tasks;
  assert.deepEqual(tasks[1],initial.tasks[1]);assert.equal(tasks[0].phase,'验证');
  assert.equal(tasks.at(-1).status,'todo');assert.ok(!tasks.some(x=>x.id==='b'));
  assert.deepEqual(c.jobs(),[]);assert.equal(c.db.prepare('SELECT count(*) AS n FROM messages').get().n,0);
  assert.throws(()=>call({type:'dispatch',to:c.ids.engineer,text:'开始实施'}),/未开工/);
});
test('计划消息 · 秘书讨论回合先读最新指令，回执落库失败时连同归档和项目修订整批撤回',async t=>{
  const c=setup(t),call=await c.send('请将计划改成两阶段，先不开工',c.ids.secretary);
  const packet={id:randomUUID(),...replacement()},initial=c.projectRow();
  assert.throws(()=>call(packet),/context/);
  assert.match(call({type:'context'}).roleMd,/主动对照完整清单/);
  c.db.exec("CREATE TEMP TRIGGER reject_mail BEFORE INSERT ON crew_receipts WHEN NEW.id LIKE 'role-mail/%' BEGIN SELECT RAISE(ABORT,'receipt failed'); END");
  assert.throws(()=>call(packet),/receipt failed/);
  assert.deepEqual(c.projectRow(),initial);assert.equal(c.archives().length,0);
  c.db.exec('DROP TRIGGER reject_mail');
  assert.equal(call(packet).revision,2);assert.equal(c.archives().length,1);
  assert.equal(c.jobs().length,1);assert.equal(c.jobs()[0].directive,'discuss');
  assert.equal(c.jobs()[0].state,'running');call({type:'ready'});await tick();
  assert.equal(c.jobs()[0].state,'done');
});
test('计划消息 · 成员不能改案或代签，附带权限、状态、命令、重复编号和无效任务均拒绝',async t=>{
  const c=setup(t),worker=await c.terminal(c.ids.engineer),packet=replacement();
  assert.throws(()=>worker(packet),{code:'COORDINATE'});
  assert.throws(()=>worker({type:'plan-list'}),{code:'COORDINATE'});
  const lead=await c.terminal(c.ids.director);
  for(const item of [{member:c.ids.secretary},{title:' '},{mode:'continuous'},{tasks:[]},{text:'x'.repeat(1801)},
    {tasks:[{taskId:'a',status:'done'}]},{tasks:[{taskId:'a',command:'foo'}]},
    {tasks:[{taskId:'a'},{taskId:'a'}]},{tasks:[{title:'无阶段'}]},{tasks:[{taskId:'missing'}]}])
    assert.throws(()=>lead({...packet,...item}));
  assert.equal(c.archives().length,0);assert.equal(lead({type:'context'}).plan.baseRevision,1);
});
test('计划消息 · 预览建议、同伴消息、审查和独立分析均不会产生归档',async t=>{
  const c=setup(t),call=await c.send('只讨论改为两阶段的建议，先不要修改');
  call({type:'context'});
  assert.throws(()=>call(replacement()),/不会替换计划/);assert.equal(c.archives().length,0);
  for(const [directive,speaker] of [['discuss','peer'],['review','user'],['intake-plan','user']])
    assert.equal(Brain.planTurn({directive},{speaker,body:'确认替换为新计划'}),false);
});
test('计划消息 · 旧文本通道仅在用户明确改案时取得完整版本，普通问题不写入也不扩大上下文',async t=>{
  const c=setup(t,false);
  for(const text of ['现在进展如何？','只预览，不要改计划','给我建议','更新一下进度','计划修改了哪些文件','要换成两阶段吗'])await c.send(text);
  assert.equal(c.archives().length,0);assert.ok(c.prompts.every(p=>!p.plan));
  await c.send('归档旧计划，改成两阶段方案。');
  assert.equal(c.prompts.at(-1).plan.total,4);assert.equal(c.prompts.at(-1).plan.baseRevision,1);
  assert.equal(c.archives().length,1);assert.equal(c.projectRow().tasks.at(-1).title,'回归测试');
  assert.ok(c.jobs().every(j=>j.directive==='discuss'&&j.state==='done'));
});
