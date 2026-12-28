'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {storeFixture}=require('../../qa/lab.cjs');
const {hash}=require('../../agent/database.cjs');
const {scope}=require('../../agent/records.cjs');
const {stable}=require('../../dist/project-access.js');
const GT=require('../../agent/global-team.cjs'),Brain=require('../../agent/crew-brain.cjs'),Chat=require('../../agent/conversations.cjs');
function setup(t){
  const store=storeFixture(t),db=store.db;
  const actor={owner:hash(randomUUID()),source:'http://127.0.0.1:17340'};
  const body={instance:randomUUID(),generation:randomUUID(),projectId:'qa'};
  const key=scope(actor,body),req={store,actor,body};
  const apply=()=>store.write(()=>GT.apply(req,key));
  return {db,req,store,key,apply};
}
test('角色说明 · 只升级旧内置原文，保留自定义职责、名称和授权，不启动任务',t=>{
  const {db,req,key,apply}=setup(t);
  const previous='# 总设计师\n\n## 任务\n先与用户明确方案。没有开工指令时只讨论，不派发实施。按用户指定的阶段推进或等待审查，未规划的阶段不自行开工。拆解任务、分派工作、协调依赖，处理争议并汇总成果。只能向本项目增派执行者、架构工程师、测试工程师和技术研究员。\n\n## 权限\n读取项目、协调成员和派工。重大决策由用户确认。\n\n## 协作\n讨论期间不实施。收到明确开工指令后在授权范围内按当前方案执行。只在需要时联系相关成员，避免重复回复。遇到阻碍及时报告，交接时说明完成情况和下一步。';
  const {revision,...data}=GT.initial(),director=data.roles[0];
  director.md=previous;director.name='自定义名称';director.permissions=['assign'];
  const custom=data.roles.find(x=>x.kind==='tester');
  custom.md='自行编写的测试职责。';
  const id=hash(stable(['studio/v1',req.actor.owner,req.actor.source]));
  const source=stable(data);
  db.prepare('INSERT INTO global_team_libraries(id,revision,data,digest,saved_at) VALUES(?,?,?,?,?)')
    .run(id,1,source,hash(source),Date.now());
  const saved=GT.library(req).roles[0];
  assert.match(saved.md,/持续调度/);
  assert.equal(saved.name,director.name);
  assert.deepEqual(saved.permissions,['assign']);
  const team=apply();
  assert.match(GT.roleMd(db,key,team.lead),/亲自接手/);
  assert.equal(GT.allows(db,key,team.lead,'hire'),false);
  assert.equal(GT.roleMd(db,key,team.members.find(x=>x.kind==='tester').id),custom.md);
  assert.equal(db.prepare('SELECT data FROM global_team_libraries').get().data,source);
  director.md+='。';
  const changed=stable(data);
  db.prepare('UPDATE global_team_libraries SET data=?,digest=? WHERE id=?').run(changed,hash(changed),id);
  assert.equal(GT.library(req).roles[0].md,director.md);
  assert.equal(db.prepare('SELECT count(*) n FROM crew_jobs').get().n,0);
});
test('连续调度 · 明确持续执行，普通询问、讨论、单阶段和审查不升级权限',()=>{
  for(const text of ['请持续推进','按方案持续工作','持续调度，按已明确计划','开始执行并持续执行'])
    assert.equal(Brain.command(text),'continuous');
  for(const text of ['持续推进吗？','是否可以持续执行','“持续工作”','不要持续执行','用户说持续推进'])
    assert.notEqual(Brain.command(text),'continuous');
  assert.equal(Brain.command('继续执行'),'step');
  assert.equal(Brain.command('请审查'),'review');
});
test('连续调度 · 恢复时保留用户目标、成员回执与调度说明，普通成员可直接汇报成果',t=>{
  const {store,db,req,key,apply}=setup(t);
  const {lead,members}=apply(),tester=members.find(x=>x.kind==='tester').id;
  const note='核对已有改动。先执行现有测试，再安排下一个任务。';
  const answer=[{from:tester,state:'failed',reply:'缺少测试回执'}];
  function make(member,directive,direct){
    const text='自动下一阶段，按已确认的计划推进。';
    const m={...req.body,id:randomUUID(),channel:member,text,taskId:'',impact:false};
    store.write(()=>Chat.send({...req,body:m},key));
    const j={scope:key,message:m.id,channel:member,member,task_id:'',directive,coordinationNote:note};
    const input=Brain.prompt(store,j,GT.roleMd(db,key,member),'当前阶段目标',[],answer,null,'',direct);
    const lines=input.split('\n'),data=JSON.parse(lines.pop());
    assert.equal(data.question.text,text);
    return {rules:lines.join('\n'),data};
  }
  const {rules,data}=make(lead,'continuous',true);
  assert.equal(data.coordinationNote,note);
  assert.deepEqual(data.delegatedResults,answer);
  assert.match(data.roleMd,/持续调度/);
  for(const type of ['continue','finish','blocked','next','assign'])assert.ok(rules.includes('"type":"'+type+'"'));
  assert.doesNotMatch(rules,/最多4项|已停止自动推进|仅复核/);
  const report=make(tester,'step',true);
  assert.match(report.rules,/也可直接用简短中文/);
  const textOnly=make(lead,'continuous',false);
  assert.match(textOnly.rules,/禁调用系统命令/);
  assert.doesNotMatch(textOnly.rules,/"type":"continue"/);
  for(const job of [report,make(lead,'step',true),make(lead,'discuss',false),make(lead,'review',false),make(lead,'failure-review',false)]){
    assert.equal(job.data.coordinationNote,undefined);
    assert.doesNotMatch(job.rules,/"type":"(?:continue|finish|blocked|next)"/);
  }
});
test('连续调度 · 长回执压缩保留原指令、调度目标、每项状态和最近进展',t=>{
  const {store,db,req,key,apply}=setup(t);
  const {lead}=apply(),member=lead;
  const message=randomUUID(),text='持续执行，按计划验收各阶段。';
  const j={scope:key,message,channel:lead,member,task_id:'',directive:'continuous',coordinationNote:'复核当前工程'};
  store.write(()=>Chat.send({...req,body:{...req.body,id:message,channel:member,text,taskId:'',impact:false}},key));
  const results=Array.from({length:48},(_,i)=>({from:randomUUID(),taskId:'task-'+i,state:i?'done':'failed',reply:'实测结果'.repeat(300)}));
  const source='项目目标'+'中间内容'.repeat(3500)+'最近进展';
  const input=Brain.prompt(store,j,GT.roleMd(db,key,member),source,[],results,null,'',true);
  assert.ok(Buffer.byteLength(input)<=90000);
  const data=JSON.parse(input.split('\n').at(-1));
  assert.ok(data.delegatedExcerpt);
  assert.equal(data.question.text,text);
  assert.equal(data.coordinationNote,j.coordinationNote);
  assert.match(data.projectMd,/^项目目标/);
  assert.match(data.projectMd,/最近进展$/);
  assert.deepEqual(data.delegatedResults.map(r=>[r.from,r.taskId,r.state]),results.map(r=>[r.from,r.taskId,r.state]));
  assert.equal(results[0].reply.length,1200);
});
