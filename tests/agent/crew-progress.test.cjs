'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {tmp,clean,sample}=require('../../qa/lab.cjs');
const {openDatabase,hash}=require('../../agent/database.cjs'),{scope}=require('../../agent/records.cjs');
const Crew=require('../../agent/crew.cjs'),GT=require('../../agent/global-team.cjs'),Teams=require('../../agent/teams.cjs');
const Studio=require('../../agent/studio.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t,answer){
  const dir=tmp(),store=openDatabase({dir}),{db}=store;
  t.after(()=>{store.crew?.close();store.close();clean(dir);});
  const flags={real:true,enabled:true,simulate:false};
  const actor={owner:hash(randomUUID()),source:'http://127.0.0.1:14356'},project=sample().projects[0];
  for(const task of project.tasks)Object.assign(task,{phase:'第一阶段',title:'核对接口'});
  const body={instance:randomUUID(),generation:randomUUID(),projectId:project.id},key=scope(actor,body);
  const req={actor,store,method:'POST',body,flags},prompts=[];
  store.write(()=>GT.apply(req,key));
  const ids=Object.fromEntries(Teams.roster(db,key).team.config.members.map(m=>[m.kind,m.id]));
  Studio.route({...req,body:{...body,project}},'/studio/open');
  const local={driver:{fixture:true,start:({input})=>{
    const lines=input.split('\n'),data=JSON.parse(lines.pop());
    prompts.push({data,instructions:lines.join('\n')});
    return {done:Promise.resolve({output:answer(data,prompts.length)})};
  }}};
  const globalTeam={...GT,chatAllowed:()=>true,recheckChat:()=>true,chatAuth:async()=>({
    textOnly:true,cfg:{expiresAt:Date.now()+60000},check:{version:'test'},node:{id:'fixture'},
    resource:{timeoutSec:30,model:'demo/model'}})};
  const crew=store.crew=Crew.create({store,flags,local,globalTeam});
  let at=Date.now();
  const run=async(text='开始执行',taskId='')=>{
    const result=crew.route({...req,body:{...body,id:randomUUID(),text,taskId,impact:false,channel:ids.director}},'/crew/messages');
    assert.equal(result.scheduled,1,result.notice);
    for(let i=0;i<50;i++){
      crew.pulse(at+=400);await tick();await tick();
      const jobs=db.prepare('SELECT state,reason FROM crew_jobs WHERE scope=?').all(key);
      if(jobs.every(j=>j.state==='done'))return;
      assert.ok(!jobs.some(j=>j.state==='failed'),JSON.stringify(jobs));
    }
    assert.fail('未收到全部工作回报。');
  };
  const task=id=>JSON.parse(db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key).project).tasks.find(t=>t.id===id);
  return {ids,prompts,run,task};
}
test('旧文本模式 · 总设计师验收只更新明确编号，重复核验不改原完成日，重新打开须有明确动作',async t=>{
  const evidence='已复测接口，test_api.py 通过 7/7。';
  const c=setup(t,(_p,n)=>({summary:'阶段结论',actions:n===1?[
    {type:'progress',taskId:'a',status:'done',text:evidence},
    {type:'progress',taskId:'a1',status:'done',text:'复核已通过的发送用例，结果一致。'},
    {type:'next',text:'进入第二阶段'}
  ]:n===2?[{type:'progress',taskId:'a',text:'归档复测结果。'}]:
    [{type:'progress',taskId:'a',status:'todo',text:'出现新的兼容性回归，重新验证。'}]}));
  await c.run();
  assert.match(c.prompts[0].instructions,/"status":"done"/);
  assert.match(c.prompts[0].instructions,/"status":"todo"/);
  assert.equal(c.task('a').status,'done');assert.ok(c.task('a').completedOn);
  assert.equal(c.task('a').progressLog.at(-1).note,evidence);
  assert.equal(c.task('a1').completedOn,'2026-01-02');
  assert.equal(c.task('b').status,'todo');
  await c.run();assert.equal(c.task('a').status,'done');
  await c.run();assert.equal(c.task('a').status,'todo');assert.equal(c.task('a').completedOn,'');
});
test('旧文本模式 · 相同阶段、调用结束或缺少明确验收信息均不推断任务完成',async t=>{
  const c=setup(t,()=>({summary:'第一阶段已通过，进入第二阶段。',actions:[
    {type:'progress',phase:'第一阶段',status:'done',text:'阶段通过'},
    {type:'progress',taskId:'第一阶段',status:'done',text:'阶段通过'},
    {type:'progress',taskId:'a',status:'done',text:' '},
    {type:'progress',taskId:'a',status:'finished',text:'完成'},
    {type:'progress',taskId:'b',text:'成员调用已正常结束，等待核对。'},
    {type:'finish',text:'第一阶段结束'}
  ]}));
  await c.run('开始执行','a');
  assert.equal(c.task('a').status,'todo');assert.equal(c.task('b').status,'todo');
  assert.equal(c.task('b').progressLog.length,1);
  assert.equal(c.task('a1').status,'done');
});
test('旧文本模式 · 未开工及仅审查时不写任务状态',async t=>{
  const c=setup(t,()=>({summary:'记录建议',actions:[{type:'progress',taskId:'a',status:'done',text:'建议通过。'}]}));
  await c.run('讨论方案');await c.run('请审查第一阶段');
  assert.equal(c.task('a').status,'todo');assert.equal(c.task('a').progressLog.length,0);
});
test('旧文本模式 · 旧成员回报继续记入受派任务，不覆盖已确认状态或改动同阶段其他任务',async t=>{
  const c=setup(t,({role,taskId},n)=>{
    if(n===1)return {summary:'核对已验收任务的交接说明',actions:[{type:'assign',taskId:'a1',to:[c.ids.engineer],text:'补充交接记录。'}]};
    if(role==='engineer')return {summary:'核查完毕',actions:[
      {type:'progress',taskId,text:'既有成员提交的结果。'},
      {type:'progress',taskId,status:'todo',text:'补充交接资料。'},
      {type:'progress',taskId:'b',status:'done',text:'其他任务'}
    ]};
    return {summary:'已收到交接记录。',actions:[]};
  });
  await c.run();
  assert.equal(c.prompts[1].data.role,'engineer');assert.equal(c.prompts[1].data.taskId,'a1');
  assert.equal(c.task('a1').status,'done');assert.equal(c.task('a1').completedOn,'2026-01-02');
  assert.ok(c.task('a1').progressLog.some(p=>p.note==='既有成员提交的结果。'));
  assert.equal(c.task('b').status,'todo');assert.equal(c.task('b').progressLog.length,0);
});
