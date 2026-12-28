'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {tmp,clean,sample}=require('../../qa/lab.cjs');
const {openDatabase,hash}=require('../../agent/database.cjs'),{scope}=require('../../agent/records.cjs');
const Crew=require('../../agent/crew.cjs'),GT=require('../../agent/global-team.cjs'),T=require('../../agent/teams.cjs');
const Studio=require('../../agent/studio.cjs'),H=require('../../agent/hosted.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

// Fixture transports terminate at the PTY boundary. All mail, grant, scheduler,
// secretary, project version and hosted Windows queue paths run in SQLite.
async function setup(t,server=false){
  const dir=tmp(),root=tmp(),store=openDatabase({dir}),{db}=store;
  t.after(()=>{store.crew?.close();store.close();clean(dir);clean(root);});
  const actor={owner:hash(randomUUID()),source:'http://127.0.0.1:14356'};
  const project=sample().projects[0],flags={real:true,enabled:true,simulate:false};
  const body={instance:randomUUID(),generation:randomUUID(),projectId:project.id},key=scope(actor,body);
  const sessions=[],deny=new Set();
  function terminal(opt){
    let finish;
    const done=new Promise(r=>{finish=r;});
    sessions.push(opt.request);
    return {request:opt.request,done,close:()=>finish(0),write:()=>true,wake:()=>true,resize:()=>true};
  }
  const local={driver:{fixture:true,terminal},policy:{inventory:()=>({spaces:true,root})}};
  const req={actor,store,method:'POST',body,flags,local};
  const fields=extra=>({...req,body:{...body,...extra}});
  const globalTeam={...GT,chatAllowed:()=>true,allows:(db,key,id,type,active)=>!deny.has(type)&&GT.allows(db,key,id,type,active),
    chatAuth:async()=>({textOnly:true,cfg:{expiresAt:Date.now()+60000},check:{version:'test'},node:{id:'fixture'},
      resource:{timeoutSec:30,model:'demo/model'}}),recheckChat:()=>true};
  let hostId;
  if(server){
    for(const [name,value] of Object.entries({JIEPAI_CREW_WORK:'1',JIEPAI_CREW_ROOT:root})){
      const old=process.env[name];process.env[name]=value;
      t.after(()=>{if(old===undefined)delete process.env[name];else process.env[name]=old;});
    }
    fs.mkdirSync(path.join(root,'jiepai-managed'));
    const data={project,version:3,rawDigest:hash(JSON.stringify(project))};
    const {proof}=H.route(fields(data),'/hosting/inspect');
    const host=H.route(fields({...data,proof,requestId:randomUUID(),confirmed:true}),'/hosting/prepare');
    hostId=host.id;
    H.route(fields({hostId,digest:host.digest,expectedRevision:host.revision,rawDigest:data.rawDigest,proof,confirmed:true}),'/hosting/activate');
    const s={crewTerminal:true,info:{expires:Date.now()+60000}};
    store.network={clients:new Map([['fixture',s]])};
    t.mock.method(require('../../agent/crew-peer.cjs'),'remoteChoice',(_req,_key,member)=>({
      s,member:{id:member},node:{id:'fixture'},channel:'codex',model:'demo/model',source:{},packet:{policy:'ok',adapter:'fixture'}}));
    t.mock.method(require('../../agent/role-wire.cjs'),'hub',()=>({open:(_selection,opt)=>({ready:Promise.resolve(),child:terminal(opt)})}));
  }
  store.write(()=>GT.apply(req,key));
  const members=T.roster(db,key).team.config.members;
  const ids=Object.fromEntries(members.map(m=>[m.kind,m.id]));
  Studio.route(fields({project}),'/studio/open');
  const crew=store.crew=Crew.create({store,flags,local,globalTeam});
  const state=()=>crew.route({...req,method:'GET',url:new URL('http://localhost/crew?'+new URLSearchParams(body))},'/crew');
  const approved=await crew.route(fields({enabled:true,confirmed:true,challenge:state().work.challenge}),'/crew/work');
  let at=Date.now();
  const pump=async()=>{crew.pulse(at+=500);await tick();await tick();};
  const wake=async (id,n=sessions.length+1)=>{
    for(let i=0;i<10&&sessions.length<n;i++)await pump();
    assert.equal(sessions.length,n,JSON.stringify(state().jobs));
    const r=crew.terminals.current(key,id);
    assert.ok(r?.pending);
    return r.child.request;
  };
  const begin=async(text='开始执行',taskId='a')=>{
    const n=sessions.length;
    const result=crew.route(fields({id:randomUUID(),channel:ids.director,taskId,impact:false,text,
      ...(text==='开始执行'?{workChallenge:approved.work.challenge}:{})}),'/crew/messages');
    assert.equal(result.scheduled,1,result.notice);
    return wake(ids.director,n+(text==='开始执行'?T.roster(db,key).ids.length:1));
  };
  return {db,store,key,deny,ids,pump,wake,begin,hostId,fields};
}
const knowledge={type:'knowledge',title:'设计依据',text:'检查输入格式，来源为本轮记录。'};
const hire={type:'hire',kind:'engineer'};
const release={type:'release',phase:'一期',title:'候选一',text:'供独立核对',files:[{name:'src/a.js',text:'const a=1;\n'},{name:'README.md',text:'说明'}]};
const smoke={type:'windows-test',text:'核对 Windows 环境'};
test('角色终端 · 仅开工后启用工程工具，校验工具权限、成员职责及输入，拒绝代签与自动派工',async t=>{
  const {begin,pump,deny,db,key,wake,ids}=await setup(t);
  const talk=await begin('先讨论');
  assert.equal(talk({type:'context'}).projectTools,undefined);
  for(const packet of [knowledge,release,hire,smoke])assert.throws(()=>talk(packet));
  talk({type:'ready'});await pump();
  const lead=await begin();
  for(const packet of [knowledge,release,hire,smoke])assert.throws(()=>lead(packet),/context/);
  deny.add('release');
  const context=lead({type:'context'});
  assert.deepEqual(context.projectTools.examples.map(x=>x.type),['knowledge','hire']);
  assert.throws(()=>lead(release));deny.clear();
  for(const invalid of [smoke,{...knowledge,approved:true},{...hire,kind:'director'},{...hire,text:'顺便开工'},
    {...hire,slot:0},{...release,files:[{name:'../test',text:'外部路径'}]},{...release,publish:true}])
    assert.throws(()=>lead(invalid));
  const count=T.roster(db,key).ids.length,added=lead(hire);
  assert.ok(T.roster(db,key).ids.includes(added.memberId));
  assert.equal(T.roster(db,key).ids.length,count+1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM crew_jobs WHERE scope=?').get(key).n,2);
  assert.equal(lead({...hire,slot:1}).memberId,added.memberId);
  assert.notEqual(lead({...hire,slot:2}).memberId,added.memberId);
  assert.equal(T.roster(db,key).ids.length,count+2);
  lead({type:'dispatch',to:added.memberId,taskId:'a',text:'核对需求'});
  const worker=await wake(added.memberId);
  const work=worker({type:'context'});
  assert.equal(work.memberId,added.memberId);
  assert.equal(work.director,ids.director);
  assert.ok(!work.projectTools.examples.some(x=>x.type==='hire'));
  assert.throws(()=>worker(hire));
  assert.match(worker(knowledge).receipt,/草稿/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM studio_events WHERE scope=? AND kind='progress'").get(key).n,0);
  deny.add('knowledge');
  assert.throws(()=>worker({...knowledge,text:'新内容'}));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM knowledge WHERE scope=? AND active=0').get(key).n,1);
});
test('角色终端 · 同任务重试返回原成员和候选版本，多条草稿不碰撞且不会发到群里',async t=>{
  const {begin,pump,db,key,store}=await setup(t);
  const first=await begin(),context=first({type:'context'});
  const messages=()=>db.prepare('SELECT COUNT(*) n FROM messages WHERE scope=?').get(key).n;
  const before=messages(),id=randomUUID();
  const draft=first({...knowledge,id});
  assert.equal(first({...knowledge,id}).duplicate,true);
  assert.throws(()=>first({...knowledge,id,text:'改写'}),{code:'DUPLICATE'});
  assert.equal(first(knowledge).eventId,draft.eventId);
  assert.notEqual(first({...knowledge,title:'其他依据'}).eventId,draft.eventId);
  const added=first(hire),version=first(release);
  assert.equal(version.versionId,context.roundId);
  assert.deepEqual(Studio.files(store,key,version.versionId),release.files);
  assert.throws(()=>first({...release,files:[{name:'other',text:'other'}]}),/本轮已归档/);
  assert.equal(before,messages());
  first({type:'finish',text:'候选已登记'});await pump();
  const checked=require('../../agent/crew-check.cjs').version(store,Studio,{scope:key,directive:'step',task_id:'a'},'tester');
  assert.equal(checked.id,version.versionId);
  assert.equal(require('../../agent/studio-git.cjs').next(db),null);
  const next=await begin();
  assert.notEqual(next({type:'context'}).roundId,context.roundId);
  assert.equal(next(hire).memberId,added.memberId);
  const again=next({...release,files:[...release.files].reverse()});
  assert.ok(again.duplicate);assert.equal(again.versionId,version.versionId);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM studio_versions WHERE scope=?').get(key).n,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM knowledge WHERE scope=?').get(key).n,2);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM team_versions WHERE scope=? AND action='studio.expand'").get(key).n,1);
});
test('角色终端 · 回执事务失败时撤销增派与归档，授权失效后不再写入',async t=>{
  const {begin,db,key}=await setup(t);
  const lead=await begin();lead({type:'context'});
  const count=T.roster(db,key).ids.length,packet={...hire,id:randomUUID()};
  db.exec("CREATE TEMP TRIGGER block_receipt BEFORE INSERT ON crew_receipts WHEN NEW.id LIKE 'role-mail/%' "+
    "BEGIN SELECT RAISE(ABORT,'fixture rollback'); END");
  assert.throws(()=>lead(packet),/fixture rollback/);
  assert.throws(()=>lead(release),/fixture rollback/);
  assert.equal(T.roster(db,key).ids.length,count);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM studio_versions WHERE scope=?').get(key).n,0);
  db.exec('DROP TRIGGER block_receipt');
  assert.ok(lead(packet).memberId);assert.equal(T.roster(db,key).ids.length,count+1);
  db.prepare("DELETE FROM crew_receipts WHERE scope=? AND id GLOB 'work/grant/*'").run(key);
  assert.throws(()=>lead(knowledge));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM knowledge WHERE scope=?').get(key).n,0);
});
test('角色终端 · 甲骨文只提交当前任务的 WindowsSmoke 请求，拒绝自报通过或额外命令',async t=>{
  const {begin,hostId,fields,db,key}=await setup(t,true);
  const lead=await begin(),context=lead({type:'context'});
  assert.ok(context.projectTools.examples.some(x=>x.type==='windows-test'));
  for(const extra of [{taskId:'b'},{command:'test'},{passed:true},{hostId}])assert.throws(()=>lead({...smoke,...extra}));
  const accepted=lead(smoke);
  assert.match(accepted.receipt,/等待结果/);assert.equal(lead(smoke).duplicate,true);
  const post=extra=>Studio.route(fields({hostId,...extra}),'/studio/windows');
  const received=post({});
  assert.equal(received.id,accepted.eventId);assert.equal(received.taskId,'a');assert.ok(post({}).idle);
  assert.throws(()=>post({...received,passed:true,receipt:randomUUID()}));
  assert.equal(db.prepare('SELECT state FROM studio_windows WHERE scope=?').get(key).state,'running');
});
