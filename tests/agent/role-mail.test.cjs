'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {tmp,storeFixture}=require('../../qa/lab.cjs');
const {hash}=require('../../agent/database.cjs');
const {scope}=require('../../agent/records.cjs');
const GT=require('../../agent/global-team.cjs'),T=require('../../agent/teams.cjs');
const {exchange,openMailbox}=require('../../agent/role-mail.cjs');

function fixture(t){
  const store=storeFixture(t),db=store.db;
  const actor={owner:hash(randomUUID()),source:'http://127.0.0.1:17340'};
  const body={instance:randomUUID(),generation:randomUUID(),projectId:'mail'};
  const key=scope(actor,body),req={store,actor,body};
  store.write(()=>GT.apply(req,key));
  const roles=T.roster(db,key).team.config.members;
  const ids=Object.fromEntries(roles.map(m=>[m.kind,m.id]));
  const events=[];
  const use=(member,packet,active=false)=>exchange({req,key,member,packet,active,onEvent:e=>{events.push(e);}});
  return {use,ids,events,db,req,key,roles};
}
test('角色消息 · 项目群、用户私聊、双人会话和讨论组分别可见，游标不跨房间',t=>{
  const {use,ids:{director,engineer,tester,auditor},events,db}=fixture(t);
  const direct=use(engineer,{type:'send',to:'user',text:'用户私聊'});
  assert.equal(direct.channel,engineer);
  assert.deepEqual(events.at(-1).targets,[]);
  assert.equal(use(director,{type:'read',to:'user'}).items.length,0);
  assert.equal(use(auditor,{type:'read',to:engineer}).items.length,0);
  assert.equal(use(engineer,{type:'read',to:'user'}).items[0].text,'用户私聊');
  const pair=use(engineer,{type:'send',to:tester,text:'请复验'});
  assert.deepEqual(events.at(-1).targets,[tester]);
  assert.notEqual(pair.channel,tester);
  assert.throws(()=>use(auditor,{type:'read',to:pair.channel}),{code:'PRIVATE'});
  assert.throws(()=>use(auditor,{type:'send',to:pair.channel,text:'越界'}),{code:'PRIVATE'});
  assert.equal(use(tester,{type:'read',to:engineer}).items[0].text,'请复验');
  use(tester,{type:'send',to:pair.channel,text:'已收到'});
  assert.deepEqual(events.at(-1).targets,[engineer]);
  const first=use(engineer,{type:'read',to:tester,limit:1});
  assert.ok(first.more);
  assert.equal(use(engineer,{type:'read',to:tester,after:first.after}).items[0].speaker,tester);
  const group=use(director,{type:'send',to:[engineer,tester],text:'核对'});
  assert.deepEqual(events.at(-1).targets.sort(),[engineer,tester].sort());
  assert.equal(use(tester,{type:'list'}).rooms.length,2);
  assert.equal(use(auditor,{type:'list'}).rooms.length,0);
  use(tester,{type:'send',to:group.channel,mentions:[engineer],text:'请回复'});
  assert.deepEqual(events.at(-1).targets,[engineer]);
  use(engineer,{type:'send',to:'team',text:'群内记录'});
  assert.deepEqual(events.at(-1).targets,[]);
  use(engineer,{type:'send',to:'team',text:'@Delta 请核实'});
  assert.deepEqual(events.at(-1).targets,[tester]);
  use(tester,{type:'send',to:'team',mentions:[tester],text:'我已确认'});
  assert.deepEqual(events.at(-1).targets,[]);
  assert.equal(use(auditor,{type:'read'}).items.length,3);
  db.prepare('UPDATE conversation_topics SET archived_at=? WHERE scope IS NOT NULL AND id=?').run(Date.now(),pair.channel);
  assert.throws(()=>use(engineer,{type:'send',to:pair.channel,text:'归档'}),{code:'ARCHIVED'});
});
test('角色消息 · 成员身份、项目、暂停、讨论和派工权限在主控重查，拒绝附带命令',t=>{
  const {use,ids:{director,engineer,tester},events,db,req,key}=fixture(t);
  const packet={type:'dispatch',to:engineer,id:randomUUID(),text:'核对改动'};
  assert.throws(()=>use(director,packet));
  assert.throws(()=>use(tester,packet,true),{code:'COORDINATE'});
  assert.throws(()=>use(tester,{...packet,member:director},true));
  assert.throws(()=>use(director,{...packet,cmd:'whoami'},true));
  assert.throws(()=>use(director,{...packet,text:'password=example-only'},true),{code:'SENSITIVE'});
  assert.throws(()=>exchange({req,key:'another',member:director,packet,active:true}));
  assert.throws(()=>exchange({req:{...req,actor:{...req.actor,member:tester}},key,member:director,packet,active:true}));
  assert.throws(()=>use(director,{...packet,to:director},true));
  assert.throws(()=>exchange({req,key,member:director,packet,active:true,onEvent(){throw Error('派送失败');}}));
  assert.equal(db.prepare('SELECT count(*) n FROM messages').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM conversation_topics').get().n,0);
  const scheduled=use(director,packet,true);
  assert.deepEqual(events[0].targets,[engineer]);
  assert.deepEqual(use(director,packet,true),{...scheduled,duplicate:true});
  assert.throws(()=>use(director,{...packet,type:'send'},true),{code:'DUPLICATE'});
  assert.throws(()=>use(director,{...packet,text:'改动'},true),{code:'DUPLICATE'});
  assert.equal(events.length,1);
  for(const type of ['report','finish','blocked']){
    assert.throws(()=>use(engineer,{type,text:'状态'}));
    use(engineer,{type,text:'状态'},true);
    assert.deepEqual(events.at(-1).targets,[director]);
    assert.equal(events.at(-1).channel,'team');
  }
  use(director,{type:'finish',text:'验收'},true);
  assert.deepEqual(events.at(-1).targets,[]);
  const ready={type:'ready',id:randomUUID()};
  use(engineer,ready);
  assert.equal(events.at(-1).type,'ready');
  assert.equal(events.at(-1).seq,0);
  assert.equal(use(engineer,ready).duplicate,true);
  assert.equal(db.prepare('SELECT count(*) n FROM messages').get().n,5);
  assert.equal(db.prepare('SELECT count(*) n FROM crew_jobs').get().n,0);
  db.prepare("INSERT INTO crew_members(scope,member,mode) VALUES(?,?,'paused')").run(key,director);
  assert.throws(()=>use(director,{...packet,id:randomUUID()},true),/暂停/);
});
test('角色同步 · 秘书按回执建单和登记进展，重复调用仍返回原任务编号，仅实际派工写入会话',async t=>{
  const {req,key,db,ids:{director,engineer}}=fixture(t);
  const Studio=require('../../agent/studio.cjs');
  const project={...require('../../qa/lab.cjs').sample().projects[0],id:req.body.projectId,tasks:[],requirements:[],defects:[]};
  Studio.route({...req,method:'POST',body:{...req.body,project}},'/studio/open');
  const tasks=()=>JSON.parse(db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key).project).tasks;
  const logged=[];
  const relay=(member,packet,active=true)=>exchange({req,key,member,packet,active,onEvent:e=>{
    logged.push(e);
    if(e.type==='dispatch')return;
    assert.equal(e.seq,0);
    assert.deepEqual(e.targets,[]);
    return Studio.record(req.store,key,{...e,id:'tty/'+e.id});
  }});
  const add={type:'task',id:randomUUID(),title:'接口测试',text:'验证异常输入'};
  assert.throws(()=>relay(director,add,false),/未开工/);
  assert.throws(()=>relay(director,{...add,title:' '}));
  assert.throws(()=>relay(director,{...add,at:1}));
  const added=relay(director,add);
  assert.equal(tasks().length,1);
  assert.equal(tasks()[0].title,add.title);
  assert.equal(added.taskId,tasks()[0].id);
  assert.deepEqual(relay(director,add),{...added,duplicate:true});
  assert.throws(()=>relay(director,{...add,title:'另一任务'}),{code:'DUPLICATE'});
  const progress={type:'progress',taskId:added.taskId,text:'空值已验证'};
  assert.throws(()=>relay(engineer,progress,false),/未开工/);
  assert.throws(()=>relay(engineer,{...progress,taskId:'unknown'}),/任务/);
  assert.throws(()=>relay(engineer,{...progress,status:'failed'}));
  assert.throws(()=>relay(engineer,{...progress,recordedAt:123}));
  assert.throws(()=>relay(engineer,{...progress,taskId:''}));
  const before=Date.now();
  const updated=relay(engineer,progress);
  assert.equal(updated.taskId,added.taskId);
  assert.deepEqual(relay(engineer,{...progress,id:updated.id}),{...updated,duplicate:true});
  assert.equal(tasks()[0].status,'todo');
  assert.equal(tasks()[0].progressLog.length,1);
  assert.ok(Date.parse(tasks()[0].progressLog[0].recordedAt)>=before);
  const done={...progress,id:randomUUID(),status:'done',text:'复核通过'};
  assert.equal(relay(engineer,done).taskId,added.taskId);
  assert.equal(relay(engineer,done).duplicate,true);
  assert.equal(tasks()[0].status,'done');
  assert.equal(tasks()[0].progressLog.length,2);
  assert.equal(logged.length,3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n,0);
  const assign={id:randomUUID(),type:'dispatch',to:engineer,taskId:added.taskId,text:'交叉复核'};
  assert.throws(()=>relay(director,{...assign,taskId:'another-project'}),/任务/);
  const receipt=relay(director,assign);
  assert.equal(receipt.taskId,added.taskId);
  assert.equal(logged.at(-1).taskId,added.taskId);
  assert.deepEqual(relay(director,assign),{...receipt,duplicate:true});
  assert.equal(logged.length,4);
  assert.equal(db.prepare('SELECT task_id FROM messages WHERE id=?').get(receipt.id).task_id,added.taskId);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n,1);
  const mail=await openMailbox({dir:tmp(t),request:packet=>relay(director,packet)});
  try{
    const command={type:'task',title:'回归验证',text:'核对边界'};
    const made=await invoke(tmp(t),mail,command);
    assert.equal(made.code,0,made.err);
    const response=JSON.parse(made.out);
    assert.equal(response.taskId,tasks()[1].id);
    const retried=await invoke(tmp(t),mail,{...command,id:response.id});
    assert.deepEqual(JSON.parse(retried.out),{...response,duplicate:true});
    assert.equal(tasks().length,2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n,1);
  }finally{mail.close();}
});
test('角色消息 · 同轮同人派工去重并保留任务号，重叠讨论组只唤醒新增成员',t=>{
  const {req,key,db,ids:{director,engineer,tester}}=fixture(t);
  const Studio=require('../../agent/studio.cjs');
  const project={...require('../../qa/lab.cjs').sample().projects[0],id:req.body.projectId,tasks:[],requirements:[],defects:[]};
  Studio.route({...req,method:'POST',body:{...req.body,project}},'/studio/open');
  const events=[],round=randomUUID();
  const assign=(roundId,packet)=>exchange({req,key,member:director,packet,roundId,active:true,onEvent:e=>{
    events.push(e);
    return e.taskId?{taskId:e.taskId}:Studio.record(req.store,key,{id:'tty/'+e.id,type:'task',title:'复核',text:e.text,member:e.member});
  }});
  const packet={type:'dispatch',to:engineer,text:'复验\n接口'};
  const first=assign(round,packet);
  assert.ok(first.taskId);
  const again={...packet,text:'  复验   接口  ',id:randomUUID()};
  assert.deepEqual(assign(round,again),{...first,duplicate:true});
  assert.deepEqual(assign(round,again),{...first,duplicate:true});
  assert.throws(()=>assign(round,{...again,text:'新任务'}),{code:'DUPLICATE'});
  assert.deepEqual(assign(round,{...packet,taskId:first.taskId}),{...first,duplicate:true});
  assert.equal(db.prepare('SELECT count(*) n FROM messages').get().n,1);
  const group=assign(round,{...packet,to:[engineer,tester]});
  assert.equal(group.taskId,first.taskId);
  assert.deepEqual(events.map(e=>e.targets),[[engineer],[tester]]);
  assert.equal(assign(round,{...packet,to:[tester,engineer]}).duplicate,true);
  assert.equal(assign(round,{...packet,to:tester}).duplicate,true);
  assert.equal(db.prepare('SELECT count(*) n FROM messages').get().n,2);
  assert.equal(db.prepare('SELECT count(*) n FROM conversation_topics').get().n,2);
  const next=randomUUID();
  assert.equal(assign(next,{...packet,taskId:first.taskId}).duplicate,false);
  assert.equal(assign(next,packet).duplicate,true);
  assert.equal(assign(next,{...packet,taskId:first.taskId,text:'另一要求'}).duplicate,false);
  assert.equal(assign(undefined,{...packet,taskId:first.taskId}).duplicate,false);
  assert.equal(assign(undefined,{...packet,taskId:first.taskId}).duplicate,false);
  assert.equal(events.length,6);
  assert.equal(JSON.parse(db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key).project).tasks.length,1);
});
test('角色消息 · 同伴答复不再唤起发问者，需追问时显式 ask，首次 send 兼容原通知',t=>{
  const {req,key,db,ids:{engineer,tester},use,events}=fixture(t);
  const msg=use(engineer,{type:'send',to:tester,text:'有结果吗？'});
  assert.deepEqual(events.at(-1).targets,[tester]);
  const roundId=randomUUID();
  db.prepare("INSERT INTO crew_projects(scope,owner,source,identity,directive,revision,next_report,updated) VALUES(?,?,?,?,'discuss',1,?,?)")
    .run(key,req.actor.owner,req.actor.source,JSON.stringify(req.body),Date.now(),Date.now());
  db.prepare("INSERT INTO crew_jobs(id,scope,root,message,channel,member,task_id,depth,fingerprint,directive,revision,state,created) VALUES(?,?,?,?,?,?,'',0,?,'discuss',1,'running',?)")
    .run(roundId,key,msg.id,msg.id,msg.channel,tester,hash(msg.id),Date.now());
  const answer=packet=>exchange({req,key,roundId,member:tester,packet,onEvent:e=>{events.push(e);}});
  answer({type:'send',to:msg.channel,text:'已处理'});
  assert.deepEqual(events.at(-1).targets,[]);
  answer({type:'reply',to:'team',text:'已处理',mentions:[engineer]});
  assert.deepEqual(events.at(-1).targets,[]);
  answer({type:'ask',to:engineer,text:'还需要哪些证据？'});
  assert.equal(events.at(-1).type,'send');
  assert.deepEqual(events.at(-1).targets,[engineer]);
  answer({type:'ask',to:'team',mentions:[engineer],text:'有其他要求吗？'});
  assert.deepEqual(events.at(-1).targets,[engineer]);
  assert.throws(()=>answer({type:'ask',to:'team',text:'缺少接收人'}));
  assert.throws(()=>answer({type:'ask',to:engineer,text:'越权',roundId:randomUUID()}));
  assert.equal(use(tester,{type:'read',to:engineer}).items.length,3);
  assert.equal(use(tester,{type:'read',to:'team'}).items.length,2);
});
function invoke(dir,mail,packet,custom={}){
  const env={...process.env,...mail.env,...custom.env};
  const args=custom.args||[env.JIEPAI_MAIL_HELPER];
  const input=custom.input??JSON.stringify(packet);
  return new Promise((resolve,reject)=>{
    const p=spawn(custom.exe||process.execPath,args,{cwd:dir,env,windowsHide:true,shell:false});
    let out='',err='';
    p.stdout.setEncoding('utf8');p.stderr.setEncoding('utf8');
    p.stdout.on('data',data=>out+=data);p.stderr.on('data',data=>err+=data);
    p.once('error',reject);p.stdin.on('error',()=>{});p.stdin.end(input);
    p.once('close',code=>resolve({code,out,err}));
  });
}
test('角色消息 · 终端助手写出角色说明后单独确认送达，隐藏回执且不代发待命',async t=>{
  const dir=tmp(t),id=randomUUID(),seen=[],roleBriefing={name:'甲'};
  const mail=await openMailbox({dir,request:packet=>{
    seen.push(packet);
    if(packet.type==='context')return seen.length===1?{roleBriefing,briefingReceipt:id}:{mode:'discuss'};
    return {ok:true};
  }});
  try{
    for(const expected of [{roleBriefing},{mode:'discuss'}]){
      const result=await invoke(dir,mail,{type:'context'});
      assert.equal(result.code,0,result.err);
      assert.deepEqual(JSON.parse(result.out),expected);
      assert.ok(!result.err.includes(id));
    }
    assert.deepEqual(seen,[{type:'context'},{type:'briefing-received',id},{type:'context'}]);
  }finally{mail.close();}
});
test('角色消息 · 本机回环信箱隔离角色，关闭后不再接收',async t=>{
  let seen=0;
  const dir=tmp(t),mail=await openMailbox({dir,loopback:true,request:()=>({seen:++seen})});
  const port=Number(mail.env.JIEPAI_MAIL_ADDR.split(':')[1]);
  try{
    assert.ok(port>0);
    const result=await invoke(dir,mail,{type:'context'});
    assert.equal(result.code,0,result.err);
    assert.equal(JSON.parse(result.out).seen,1);
    const rejected=await invoke(dir,mail,{type:'context'},{env:{JIEPAI_MAIL_NONCE:'f'.repeat(64)}});
    assert.notEqual(rejected.code,0);assert.equal(seen,1);
    assert.ok(!(rejected.out+rejected.err).includes(mail.env.JIEPAI_MAIL_NONCE));
  }finally{mail.close();}
  const net=require('node:net');
  await new Promise((resolve,reject)=>{
    const socket=net.createConnection({host:'127.0.0.1',port});
    socket.once('connect',()=>{socket.destroy();reject(Error('信箱仍在监听'));});
    socket.once('error',resolve);
  });
});
test('角色消息 · 独立终端运行实际 JSON 命令，含空格路径，身份隔离、无密钥回显、断线清理',async t=>{
  const {use,ids:{director,engineer},events}=fixture(t);
  const dir=tmp(t),project=tmp(t),a=path.join(dir,'角色 A'),b=path.join(dir,'角色 B');
  fs.mkdirSync(a);fs.mkdirSync(b);
  const open=(d,id)=>openMailbox({dir:d,request:packet=>packet.type==='context'?{md:'review'}:use(id,packet,true)});
  const x=await open(a,director),y=await open(b,engineer);
  try{
    assert.notEqual(x.env.JIEPAI_MAIL_NONCE,y.env.JIEPAI_MAIL_NONCE);
    assert.ok(!x.instructions.includes(x.env.JIEPAI_MAIL_NONCE));
    assert.ok(!fs.readFileSync(x.command,'utf8').includes(x.env.JIEPAI_MAIL_NONCE));
    const myWindows=process.platform==='win32';
    const exe=myWindows?'powershell.exe':'/bin/sh';
    const args=myWindows?['-NoProfile','-NonInteractive','-Command',x.contextCommand]:['-c',x.contextCommand];
    const ctx=await invoke(project,x,{}, {exe,args,input:''});
    assert.equal(ctx.code,0,ctx.err);
    assert.equal(JSON.parse(ctx.out).md,'review');
    const packet={type:'dispatch',to:engineer,text:'核对接口',id:randomUUID()};
    const sent=await invoke(project,x,packet);
    assert.equal(sent.code,0,sent.err);
    assert.equal(JSON.parse(sent.out).duplicate,false);
    const mark=await invoke(project,x,packet);
    assert.equal(JSON.parse(mark.out).duplicate,true);
    assert.equal(events.length,1);
    const received=await invoke(project,y,{type:'read',to:director});
    assert.equal(JSON.parse(received.out).items[0].text,'核对接口');
    const fake=await invoke(project,x,{type:'ready'},{env:{JIEPAI_MAIL_NONCE:y.env.JIEPAI_MAIL_NONCE}});
    assert.notEqual(fake.code,0);
    assert.ok(!fake.err.includes(y.env.JIEPAI_MAIL_NONCE));
    const invalid=await invoke(project,x,{type:'send',to:'user',text:'hello',speaker:engineer});
    assert.notEqual(invalid.code,0);
    assert.equal(events.length,1);
    const shell=myWindows?{exe:process.env.ComSpec,args:['/d','/c','jiepai.cmd']}:{exe:x.command,args:[]};
    const posted=await invoke(project,x,{type:'ready'},{...shell,env:{PATH:a+path.delimiter+process.env.PATH}});
    assert.equal(posted.code,0,posted.err);
    assert.equal(events.at(-1).type,'ready');
    assert.deepEqual(fs.readdirSync(project),[]);
  }finally{x.close();y.close();}
  assert.deepEqual(fs.readdirSync(a),[]);
  assert.deepEqual(fs.readdirSync(b),[]);
});
