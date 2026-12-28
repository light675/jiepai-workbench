'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {tmp,clean}=require('../../qa/lab.cjs'),{transfer}=require('../../qa/coop.cjs');
const {openDatabase,migrations,verifyBackup,hash}=require('../../agent/database.cjs');
const {scope}=require('../../agent/records.cjs'),H=require('../../agent/hosted.cjs');
const S=require('../../agent/studio.cjs'),G=require('../../agent/studio-git.cjs');
const {stable}=require('../../dist/project-access.js');
function fixture(t,server=false){
  const dir=tmp(),p=transfer().projects[0],actor={owner:hash(randomUUID()),source:'http://127.0.0.1:21762'};
  const fields={instance:randomUUID(),generation:randomUUID(),projectId:p.id};
  const key=scope(actor,fields),changes=[];
  const o={p,key,fields,changes,dir,actor};
  function start(){
    const s=o.store=openDatabase({dir});
    s.studio=S.create(s,{hub:server,manualClock:true,env:{}});
    s.crew={changed:(k,v)=>changes.push([k,v])};
  }
  start();t.after(()=>{o.store.close();clean(dir);});
  o.restart=()=>{o.store.close();start();};
  const post=o.post=(op,x={})=>{
    const req={store:o.store,body:{...fields,...x},actor,method:'POST'};
    return op.startsWith('hosting/')?H.route(req,'/'+op):S.route(req,'/studio/'+op);
  };
  o.get=(op,x={})=>S.route({store:o.store,url:new URL('http://localhost/?'+new URLSearchParams({...fields,...x})),actor,method:'GET'},'/studio/'+op);
  o.record=x=>S.record(o.store,key,{id:randomUUID(),...x});
  if(server){
    const data={project:p,rawDigest:hash(JSON.stringify(p)),version:3};
    const {proof}=post('hosting/inspect',data);
    const h=post('hosting/prepare',{...data,proof,requestId:randomUUID(),confirmed:true});
    o.h=post('hosting/activate',{hostId:h.id,digest:h.digest,expectedRevision:h.revision,rawDigest:data.rawDigest,proof,confirmed:true});
    o.store.network={};
  }
  o.open=post('open',{project:p});
  return o;
}
test('V11 · 升级前自动备份，原有数据校验且二次启动不再迁移',t=>{
  const dir=tmp();t.after(()=>clean(dir));
  const before=openDatabase({dir,list:migrations.slice(0,10)});
  before.db.exec("INSERT INTO node_audit(id,owner,source,kind,actor,ts,entry) VALUES('qa','fixture','test','sample','user',137,'{}')");before.close();
  const s=openDatabase({dir});
  try{
    assert.equal(s.version,migrations.length);assert.equal(verifyBackup(s.preMigration.file),10);
    assert.equal(s.db.prepare('SELECT ts FROM node_audit').get().ts,137);
    assert.equal(s.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  }finally{s.close();}
  const after=openDatabase({dir});try{assert.ok(!after.preMigration);}finally{after.close();}
});

test('工程接入 · 升级历史 V11 时保留讨论状态，不生成来源、派工或已读回执',t=>{
  const dir=tmp();t.after(()=>clean(dir));
  const legacy=migrations.slice(0,11);
  assert.equal(legacy.at(-1),'011-studio.sql');
  assert.equal(migrations[legacy.length],'012-project-import.sql');
  const old=openDatabase({dir,list:legacy});
  try{
    old.db.exec("INSERT INTO crew_projects VALUES('scope','owner','local','{}','discuss',4,0,137)");
    old.db.exec("INSERT INTO crew_receipts VALUES('scope','receipt',137)");
  }finally{old.close();}
  assert.throws(()=>openDatabase({dir,beforeCommit(n){if(n===legacy.length+1)throw Error('模拟迁移中止');}}));
  const prior=openDatabase({dir,list:legacy});
  try{
    assert.equal(prior.verify(),legacy.length);
    assert.equal(prior.db.prepare("SELECT directive FROM crew_projects WHERE scope='scope'").get().directive,'discuss');
  }finally{prior.close();}
  const current=openDatabase({dir});
  try{
    assert.equal(verifyBackup(current.preMigration.file),legacy.length);
    assert.equal(current.verify(),migrations.length);
    assert.deepEqual({...current.db.prepare("SELECT directive,revision FROM crew_projects WHERE scope='scope'").get()},
      {directive:'discuss',revision:4});
    assert.equal(current.db.prepare("SELECT at FROM crew_receipts WHERE id='receipt'").get().at,137);
    for(const table of ['project_imports','project_intake','role_receipts','crew_jobs'])
      assert.equal(current.db.prepare('SELECT count(*) n FROM '+table).get().n,0,table);
  }finally{current.close();}
  const reopened=openDatabase({dir});
  try{assert.ok(!reopened.preMigration);assert.equal(reopened.verify(),migrations.length);}finally{reopened.close();}
});

test('V11 · GitHub 发布协议只建私有库、逐项目编号，重试不改已有标签，不接受强推',async t=>{
  const a=fixture(t),db=a.store.db,p=structuredClone(a.p);p.id=randomUUID();
  const change=(op,x)=>a.post(op,{...x,projectId:p.id});
  change('open',{project:p});change('github',{enabled:true});
  a.post('github',{enabled:true});
  const repos=new Map(),calls=[],commits=new Map();
  const base='1'.repeat(40),head='2'.repeat(40);
  const user={login:'fixture',id:1};
  const missing=()=>{throw Object.assign(Error('fixture'),{missing:true});};
  const remote=async(args,body)=>{
    calls.push(args[0]+' '+args[1]);
    if(args[0]==='repo'){
      assert.equal(args[1],'create');assert.ok(args.includes('--private'));assert.ok(!args.includes('--public'));
      repos.set(args[2],{head:base,info:{full_name:args[2],owner:user,private:true,default_branch:'main',description:args[args.indexOf('--description')+1]}});
      return '';
    }
    if(args[1]==='user')return user;
    const [,name,id,...tail]=args[1].split('/'),op=tail.join('/'),repo=repos.get(name+'/'+id);
    if(!repo)return missing();
    if(!op)return repo.info;
    if(op==='git/ref/tags/v1')return repo.tag?{object:{sha:repo.tag}}:missing();
    if(op==='git/ref/heads/main')return {object:{sha:repo.head}};
    if(op==='git/commits/'+base)return {message:'initial',sha:base,tree:{sha:base}};
    if(op==='git/commits/'+head)return commits.get(id);
    if(op==='git/trees'){
      assert.deepEqual(body.tree.map(v=>v.path),['PROJECT.md','DELIVERY.md','deliveries/v1/manifest.json']);
      return {sha:base};
    }
    if(op==='git/commits'){commits.set(id,{sha:head,message:body.message});return {sha:head};}
    if(op==='git/refs/heads/main'){
      assert.ok(args.includes('PATCH'));assert.equal(body.force,false);repo.head=body.sha;return {};
    }
    if(op==='git/refs'){assert.equal(body.ref,'refs/tags/v1');repo.tag=body.sha;return {};}
    assert.fail(op);
  };
  for(let i=0;i<2;i++){
    const item=G.next(db,a.actor);assert.equal(item.seq,1);
    const out=await G.publish(item,remote);
    assert.deepEqual(await G.publish(item,remote),out);G.ack(db,item,out);
  }
  assert.equal(repos.size,2);assert.equal(G.next(db,a.actor),null);
  assert.equal(calls.filter(x=>x==='repo create').length,2);
});

test('V11 · 资料仅在批准后按角色供模型引用，停用后立即移出，私聊草稿不写入版本',t=>{
  const a=fixture(t),K=require('../../agent/knowledge.cjs');
  const req=(path,body)=>K.knowledge({method:'POST',actor:a.actor,store:a.store,body:{...a.fields,...body}},'/knowledge'+path);
  const d=req('',{layer:'project',doc:{category:'decision',title:'参数说明',source:'内部文档',content:'项目试验标记',automatic:true,roles:['director']}});
  const read=member=>S.context(a.store,a.key,member);
  assert.doesNotMatch(read('alpha'),/项目试验标记/);
  const approved=req('/approve',{id:d.id,expected:d.epoch,reason:'供总设计师使用'});
  assert.match(read('alpha'),/项目试验标记/);
  assert.doesNotMatch(read('gamma'),/项目试验标记/);
  assert.doesNotMatch(a.get('versions').md,/项目试验标记/);
  req('/disable',{id:d.id,expected:approved.epoch,reason:'停止引用'});
  assert.doesNotMatch(read('alpha'),/项目试验标记/);
});
test('V11 · 秘书录入、撤销、回写、冲突留档、重启后按事件投递变更',t=>{
  const a=fixture(t),id=randomUUID(),project=structuredClone(a.p);
  const {taskId}=a.record({id,type:'task',title:'新建测试项',phase:'核对',priority:'P1',text:'验证'});
  assert.ok(taskId);assert.equal(a.record({id,type:'task',title:'不重复'}).duplicate,true);
  a.record({type:'progress',status:'done',taskId,text:'第一步完成'});
  const view=a.get('state');
  assert.equal(view.project.tasks.at(-1).status,'done');assert.equal(view.digest,hash(stable(view.project)));
  a.record({type:'progress',taskId,status:'todo',text:'重新核对'});
  const before=a.get('state');
  assert.equal(before.project.tasks.at(-1).progressLog.length,2);
  assert.equal(a.get('state',{digest:before.digest}).project,undefined);
  assert.equal(a.get('state',{generation:randomUUID()}).absent,true);
  assert.equal(a.changes.length,0);
  project.tasks[0].title='用户指定';
  assert.throws(()=>a.post('open',{base:a.open.digest,project}),e=>e.code==='DIVERGED');
  assert.equal(a.post('reconcile',{base:before.digest,project}).revision,before.revision+1);
  assert.equal(a.get('versions').versions.at(-1).phase,'冲突备份');
  a.restart();S.pulse(a.store,Date.now());S.pulse(a.store,Date.now()+1500);
  assert.equal(a.changes.length,1);assert.ok(a.changes[0][1].deleted.includes(taskId));
  assert.match(fs.readFileSync(path.join(a.dir,'studio',a.key,'PROJECT.md'),'utf8'),/用户指定/);
  assert.ok(!a.get('versions').md.includes('undefined'));
});
test('V11 · 知识挂载去重，秘书定时与异常通知停在 DSH 接口，无外发',t=>{
  const a=fixture(t);
  const data={items:[{name:'设计.md',text:'要点一\n要点二'}]};
  const ids=a.post('library',data).ids;
  assert.deepEqual(a.post('library',data).ids,ids);
  assert.equal(a.get('library').items.length,1);
  assert.throws(()=>a.post('library',{items:[{name:'../secret.md',text:'内容'}]}));
  a.post('notify',{enabled:true,period:5});
  a.record({type:'failure',text:'测试未通过'});
  S.pulse(a.store,Date.now()+301000);
  const r=a.get('reports');assert.equal(r.connected,false);assert.equal(r.transport,'dsh-qqbot');
  assert.deepEqual(r.items.map(x=>x.kind),['progress','failure','progress']);
  assert.equal(a.get('reports',{after:r.items[1].id}).items.length,1);
  a.post('notify',{enabled:false,period:5});S.pulse(a.store,Date.now()+800000);assert.equal(a.get('reports').items.length,3);
});
test('V11 · 阶段交付不可变，阻止路径穿越，停用 GitHub 时不出队',async t=>{
  const a=fixture(t),files=[{name:'sample/app.js',text:'console.log(123);\n'}];
  const v=a.post('save-version',{title:'候选',phase:'一',text:'staged',files});
  const copy=a.get('version',v);
  a.record({type:'task',title:'之后的任务'});S.pulse(a.store,Date.now());
  assert.deepEqual(copy,a.get('version',v));
  assert.equal(fs.readFileSync(path.join(a.dir,'studio',a.key,'deliveries','1','artifacts','sample','app.js'),'utf8'),files[0].text);
  assert.throws(()=>G.validateFiles([{name:'.github/workflows/a',text:'x'}]));
  assert.throws(()=>G.validateFiles(files.concat(files)));
  assert.equal(G.next(a.store.db),null);
  a.post('github',{enabled:true});
  const item=G.next(a.store.db,a.actor);
  assert.equal(item.id,v.id);assert.equal(G.next(a.store.db,{...a.actor,owner:hash('other')}),null);
  await assert.rejects(G.publish(item,async args=>args[1]==='user'?{login:'fixture',id:1}:{private:false}));
  a.post('github',{enabled:false});assert.equal(G.next(a.store.db),null);
});
test('V11 · 甲骨文主本收到秘书追加，用户编辑同一主本，样例请求一次领取且不能伪造通过',t=>{
  const a=fixture(t,true),{taskId}=a.record({type:'task',title:'联调准备'});
  const h=H.current(a.store.db,a.key),r=H.revision(a.store.db,h);
  assert.equal(r.project.tasks.at(-1).id,taskId);assert.equal(r.revision,2);
  assert.equal(a.store.studio.notices.size,0);
  a.post('request-test',{taskId});
  const project=structuredClone(r.project);project.name='用户已更名';
  a.post('hosting/save',{hostId:h.id,expectedRevision:r.revision,digest:r.digest,project,requestId:randomUUID(),reason:'更名'});
  assert.equal(a.get('state').project.name,project.name);
  assert.equal(a.store.studio.notices.size,1);
  const hostId=h.id;
  assert.throws(()=>a.post('windows',{hostId:randomUUID()}));
  const job=a.post('windows',{hostId});assert.equal(job.taskId,taskId);assert.equal(job.host.revision,3);
  assert.ok(a.post('windows',{hostId}).idle);
  assert.throws(()=>a.post('windows',{hostId,...job,passed:true,receipt:randomUUID()}));
  a.post('windows',{hostId,...job,passed:false});
  assert.throws(()=>a.post('windows',{hostId,...job,passed:false}));
  assert.equal(a.get('state').project.tasks.at(-1).status,'todo');
});

for(const server of [false,true])test('改案归档与项目面板原子同步 · '+(server?'服务器':'本机'),t=>{
  const f=fixture(t,server),{store,key,get}=f;
  const before=get('state'),a=before.project.tasks[0],old=before.project.tasks.at(-1);
  const packet={id:randomUUID(),member:'echo',title:'新方案',text:'根据用户决定切换至新计划',baseRevision:before.revision,tasks:[
    {taskId:a.id,phase:'阶段一'},{title:'新需求',phase:'阶段二',text:'接受测试',dependency:a.id}
  ]};
  const result=S.replacePlan(store,key,packet),after=get('state');
  assert.deepEqual(result,{revision:before.revision+1,archived:before.project.tasks.length-1,retained:1,added:1});
  assert.equal(after.project.tasks.length,2);
  assert.deepEqual(after.project.tasks[0],{...a,phase:'阶段一'});
  assert.equal(after.project.tasks[1].status,'todo');
  assert.equal(after.project.tasks[1].dependency,a.id);
  assert.equal(after.project.tasks[1].number,old.number+1);
  assert.ok(after.project.requirements.concat(after.project.defects).every(x=>!x.task||x.task===a.id));
  assert.equal(after.digest,H.checksum(after.project));
  if(server){
    const hosted=H.revision(store.db,H.current(store.db,key));
    assert.equal(hosted.digest,after.digest);
    assert.deepEqual(require('../../agent/dependencies.cjs').graph(store.db,key).tasks.map(t=>t.id),after.project.tasks.map(t=>t.id));
  }
  S.pulse(store,Date.now());
  assert.equal(f.changes.length,0);
  assert.equal(store.db.prepare('SELECT count(*) n FROM crew_jobs').get().n,0);
  const panel=get('versions');
  assert.equal(panel.planArchives.length,1);assert.equal(panel.versions.length,0);
  assert.ok(panel.md.includes('新需求'));assert.ok(!panel.md.includes(old.id));
  assert.equal(get('library').items.length,0);
  assert.ok(require('../../agent/studio-plans.cjs').archivedTitles(store.db,key).has(old.title));
  const archive=get('plan-archive',{id:packet.id});
  assert.deepEqual(archive.project,before.project);
  assert.deepEqual(archive.archivedIds,before.project.tasks.slice(1).map(t=>t.id));
  assert.deepEqual(S.replacePlan(store,key,packet),result);
  assert.throws(()=>S.replacePlan(store,key,{...packet,title:'重复编号'}));
  assert.throws(()=>S.replacePlan(store,key,{...packet,id:randomUUID()}),{code:'PLAN_CHANGED'});
  assert.throws(()=>f.record({type:'progress',taskId:old.id,status:'done',text:'旧回执'}));
  assert.equal(get('state').revision,after.revision);
  f.restart();assert.deepEqual(get('plan-archive',{id:packet.id}),archive);
  assert.equal(get('state').digest,after.digest);
});
test('改案保护 · 冲突、误验收、空清单、在途工作、回滚和隔离',t=>{
  const f=fixture(t),{store,key,get}=f,before=get('state'),a=before.project.tasks[0];
  const put=tasks=>S.replacePlan(store,key,{id:randomUUID(),member:'echo',title:'改案',baseRevision:before.revision,text:'用户选定',tasks});
  for(const list of [[],[{taskId:'不存在'}],[{taskId:a.id},{taskId:a.id}],[{taskId:a.id,status:'done'}],
    [{taskId:a.id,parent:a.id}],[{title:'缺少阶段'}],[{phase:'第二阶段',title:'新项',dependency:'不存在'}]])
    assert.throws(()=>put(list));
  const task={phase:'第二阶段',title:'新项'};
  store.db.prepare("INSERT INTO studio_windows(scope,id,host,task_id,digest,at,state) VALUES(?,?,?,?,?,?,'running')")
    .run(key,randomUUID(),'qa',a.id,before.digest,Date.now());
  assert.throws(()=>put([task]),{code:'PLAN_IN_USE'});
  assert.throws(()=>store.write(()=>{put([{taskId:a.id},task]);throw Error('rollback')}),/rollback/);
  assert.deepEqual(get('state'),before);assert.equal(get('versions').planArchives.length,0);
  put([{taskId:a.id},task]);
  const id=get('versions').planArchives[0].id;
  assert.throws(()=>require('../../agent/studio-plans.cjs').read(store.db,'other',id));
  store.db.prepare("UPDATE studio_notes SET content='{}' WHERE id=?").run(id);
  assert.throws(()=>get('plan-archive',{id}),/校验失败/);
});
test('手工改阶段时保存旧方案，单纯进度不归档，秘书不复用旧编号',t=>{
  const f=fixture(t),{store,key,get}=f,before=get('state'),p=structuredClone(before.project);
  const max=p.tasks.at(-1).number;
  p.tasks[0].status='todo';p.tasks[0].completedOn='';
  let row=f.post('open',{project:p,base:before.digest});assert.equal(get('versions').planArchives.length,0);
  p.tasks.pop();p.tasks[0].phase='改案后';
  f.post('open',{project:p,base:row.digest});
  assert.equal(get('versions').planArchives.length,1);
  const {taskId}=f.record({type:'task',title:'秘书追加',phase:'改案后'});
  assert.equal(get('state').project.tasks.find(x=>x.id===taskId).number,max+1);
});
