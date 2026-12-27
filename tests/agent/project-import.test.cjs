'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {tmp,clean}=require('../../qa/lab.cjs'),{transfer}=require('../../qa/coop.cjs');
const {git}=require('../../qa/engineering.cjs');
const {openDatabase,migrations,verifyBackup,hash}=require('../../agent/database.cjs');
const {scope}=require('../../agent/records.cjs'),H=require('../../agent/hosted.cjs');
const S=require('../../agent/studio.cjs'),GT=require('../../agent/global-team.cjs');
const I=require('../../agent/project-import.cjs');
const net=require('node:net');

test('公开模型目录 · 受限主控只发送固定操作，拒收外部指定的地址及无效模型',async t=>{
  const a=fixture(t,{server:true});
  const address=process.platform==='win32'?'\\\\.\\pipe\\catalog-'+randomUUID():path.join(a.mount,'catalog.sock');
  let calls=0,items=['test/text-1'];
  const server=net.createServer({allowHalfOpen:true},socket=>{
    I.servePublic(socket,()=>assert.fail('不读取工程'),async()=>{calls++;return items;});
  });
  await new Promise((resolve,fail)=>server.once('error',fail).listen(address,resolve));
  t.after(()=>server.close());
  assert.deepEqual(await I.publicModels(address),items);
  const socket=net.createConnection({path:address});
  const end=new Promise((resolve,fail)=>socket.once('end',resolve).once('error',fail));
  socket.resume();socket.write('{"kind":"public-models-v1","url":"https://example.invalid"}\n');
  await end;assert.equal(calls,1);
  items=['test/text-1','../invalid'];
  await assert.rejects(I.publicModels(address));
  assert.equal(calls,2);
});

test('工程来源 · 独立 GitHub 服务只收公开地址，限制收发，只返回校验过的工程摘要',{timeout:15000},async t=>{
  const a=fixture(t,{server:true});
  git(a.root,'init','-b','main');git(a.root,'add','main.py');git(a.root,'commit','-m','阶段一');
  const address=process.platform==='win32'?'\\\\.\\pipe\\jp-'+randomUUID():path.join(a.mount,'intake.sock');
  const calls=[];
  let override;
  const server=net.createServer({allowHalfOpen:true},socket=>{
    if(override){
      socket.on('error',()=>{});socket.once('data',()=>socket.end(override+'\n'));return;
    }
    I.servePublic(socket,async(url,inspect)=>{
      calls.push(url);
      return inspect(a.root,'sample');
    });
  });
  await new Promise((resolve,fail)=>server.once('error',fail).listen(address,resolve));
  t.after(()=>server.close());
  const url='https://github.com/team/sample.git';
  const report=await I.publicCheckout(url,address);
  assert.equal(report.name,'sample');privateLabels(a,report);
  assert.equal(report.git.head,git(a.root,'rev-parse','HEAD'));
  const send=async value=>new Promise((resolve,fail)=>{
    const socket=net.createConnection({path:address});
    let result='';
    socket.on('data',chunk=>result+=chunk).once('end',()=>resolve(result)).once('error',fail);
    socket.write(JSON.stringify(value)+'\n');
  });
  for(const value of [{url,path:a.root},{url:'file:///tmp'},{url:'https://fake.example.com/user/sample.git'}]){
    assert.equal(await send(value),'{}\n');
  }
  assert.deepEqual(calls,[url]);
  for(const malformed of [{url,report:{...report,path:a.root}},{url,report:{...report,summary:'password=example-value'}},
    {url,report:{...report,git:{...report.git,head:'oops'}}},{url:url+'x',report},{url,report:{...report,summary:'x'.repeat(65000)}}]){
    override=JSON.stringify(malformed);
    await assert.rejects(I.publicCheckout(url,address),{code:'GIT_FETCH'});
  }
});

function fixture(t,{server=false,...overrides}={}){
  const dir=tmp(),mount=tmp(t),p=transfer().projects[0];
  const root=path.join(mount,'半成品'),actor={owner:hash(randomUUID()),source:'http://127.0.0.1:21762'};
  fs.mkdirSync(root);fs.writeFileSync(path.join(root,'main.py'),'# TODO: later\n');
  const a={dir,mount,root,actor,fields:{instance:randomUUID(),generation:randomUUID(),projectId:p.id},p};
  const route=I.create({
    allowed:()=>[{name:'工作目录',dir:mount}],
    picker:async()=>root,
    // Never call the native picker or connect to GitHub during regression tests.
    checkout:async()=>assert.fail('unexpected checkout'),
    ...overrides
  });
  function start(){
    a.store=openDatabase({dir});
    a.store.studio=S.create(a.store,{hub:server,manualClock:true,env:{}});
    if(server)a.store.network={};
  }
  start();t.after(()=>{a.store.close();clean(dir);});
  a.restart=()=>{a.store.close();start();};
  a.post=(op,body={},who=actor)=>route({store:a.store,method:'POST',body,actor:who},'/project-import/'+op);
  a.read=(fields=a.fields,who=actor)=>route({store:a.store,method:'GET',actor:who,
    url:new URL('http://localhost/?'+new URLSearchParams(fields))},'/project-import/state');
  a.attach=async(fields=a.fields,who=actor)=>{
    const req=body=>({store:a.store,method:'POST',actor:who,body:{...fields,...body}});
    const project={...p,id:fields.projectId};
    if(server){
      // Actual hosted master, not a fake studio_projects row.
      const host=(op,data)=>H.route(req(data),'/hosting/'+op);
      const data={project,rawDigest:hash(JSON.stringify(project)),version:3};
      const {proof}=host('inspect',data);
      const h=host('prepare',{...data,proof,requestId:randomUUID(),confirmed:true});
      host('activate',{hostId:h.id,digest:h.digest,expectedRevision:h.revision,rawDigest:data.rawDigest,proof,confirmed:true});
    }
    await GT.route(req({expectedTeam:0,expectedRevision:0}),'/global-team/apply');
    S.route(req({project}),'/studio/open');
    return scope(who,fields);
  };
  a.local=()=>a.post('preview',{kind:'local',gitOnly:false});
  a.bind=(ticket,fields=a.fields,who=actor)=>a.post('bind',{...fields,ticket},who);
  a.refresh=()=>a.post('refresh',a.fields);
  return a;
}
const absent={absent:true};
function privateLabels(a,item){
  const json=JSON.stringify(item);
  for(const value of [path.basename(a.dir),path.basename(a.mount),'locator','identity','work-secret','access_token'])assert.ok(!json.includes(value));
}
test('工程来源 · 初始化前只预览，绑定幂等、票据仅一次、跨项目不覆盖，重开可刷新且不自动执行',async t=>{
  const a=fixture(t);
  const {ticket,report}=await a.local();
  assert.equal(report.todos,1);assert.equal(report.name,'半成品');privateLabels(a,report);
  await assert.rejects(a.bind(ticket),{code:'STUDIO_FIRST'});
  const key=await a.attach();
  assert.deepEqual(await a.read(),absent);
  const other={...a.fields,projectId:randomUUID()};await a.attach(other);
  const first=await a.bind(ticket);
  assert.equal(first.kind,'local');assert.equal(first.revision,1);
  assert.deepEqual(await a.bind(ticket),first);
  await assert.rejects(a.bind(ticket,other),{code:'IMPORT_EXPIRED'});
  assert.deepEqual(await a.read(other),absent);
  const second=await a.local();
  await assert.rejects(a.bind(second.ticket),{code:'IMPORT_EXISTS'});
  const approval=a.store.db.prepare('UPDATE project_imports SET approved=1 WHERE scope=?');
  approval.run(key);
  a.restart();assert.deepEqual(await a.read(),first);
  await assert.rejects(a.bind(second.ticket,other),{code:'IMPORT_EXPIRED'});
  fs.writeFileSync(path.join(a.root,'README.md'),'- [ ] later\n');
  const update=await a.refresh();
  assert.equal(update.revision,2);assert.equal(update.report.pending,1);privateLabels(a,update);
  assert.equal(I.fetchRow(a.store.db,key).approved,0);
  assert.equal(a.store.db.prepare('SELECT count(*) n FROM crew_jobs').get().n,0);
  const saved=a.store.db.prepare('SELECT project FROM studio_projects WHERE scope=?').get(key);
  assert.deepEqual(JSON.parse(saved.project).tasks,a.p.tasks);
  assert.doesNotMatch(saved.project,/半成品|main\.py|work-secret/);
  fs.renameSync(a.root,path.join(a.mount,'old'));
  fs.mkdirSync(a.root);
  await assert.rejects(a.refresh(),{code:'IMPORT_PATH'});
  assert.deepEqual(await a.read(),update);
});

test('工程来源 · 禁止成员、跨账号、任意路径、过期票据和被替换的目录，错误不泄露私有配置',async t=>{
  let chosen;
  const a=fixture(t,{picker:async()=>chosen});
  const other={...a.actor,owner:hash(randomUUID())};
  await a.attach();await a.attach(a.fields,other);
  const request={kind:'local',gitOnly:false};
  await assert.rejects(a.post('preview',{...request,path:a.root}),{code:'INVALID'});
  await assert.rejects(a.post('preview',request,{...a.actor,member:'alpha'}),{code:'OWNER'});
  await assert.rejects(a.post('browse'),{code:'IMPORT_PATH'});
  await assert.rejects(a.post('preview',{kind:'server',gitOnly:false,cursor:randomUUID()}),{code:'INVALID'});
  for(const p of [a.dir,path.join(a.mount,'secrets'),path.join(a.mount,'.ssh'),path.join(a.mount,'credentials')]){
    fs.mkdirSync(p,{recursive:true});chosen=p;
    await assert.rejects(a.local(),{code:'IMPORT_PATH'});
  }
  chosen=a.root;
  await assert.rejects(a.post('preview',{...request,gitOnly:true}),{code:'NOT_GIT'});
  const {ticket}=await a.local();
  await assert.rejects(a.bind(ticket,a.fields,other),{code:'IMPORT_EXPIRED'});
  await assert.rejects(a.bind(ticket,a.fields,{...a.actor,member:'alpha'}),{code:'OWNER'});
  const now=Date.now();
  const time=t.mock.method(Date,'now',()=>now+21*60000);
  try{await assert.rejects(a.bind(ticket),{code:'IMPORT_EXPIRED'});}finally{time.mock.restore();}
  const preview=await a.local();
  fs.renameSync(chosen,path.join(a.mount,'old'));fs.mkdirSync(chosen);
  await assert.rejects(a.bind(preview.ticket),{code:'IMPORT_PATH'});
  assert.deepEqual(await a.read(),absent);
});

test('工程来源 · 服务端只列挂载目录，游标分页与回退、跨用户隔离、真实服务器主本、撤销授权',async t=>{
  let permitted=true;
  const a=fixture(t,{server:true,allowed:()=>permitted?[{name:'云端',dir:a.mount}]:[]});
  for(const name of ['.ssh','.env','secrets','credentials','node_modules','private','vendor','certs','keys'])fs.mkdirSync(path.join(a.mount,name));
  const outside=tmp(t);
  fs.symlinkSync(outside,path.join(a.mount,'external'),process.platform==='win32'?'junction':'dir');
  fs.writeFileSync(path.join(a.mount,'work-secret'),'sensitive');
  const browse=cursor=>a.post('browse',cursor?{cursor}:{});
  const first=await browse();assert.equal(first.selectable,false);privateLabels(a,first);
  assert.deepEqual(first.dirs.map(x=>x.name),['云端']);
  const cursor=first.dirs[0].cursor;
  await assert.rejects(a.post('browse',{cursor,path:'..'}),{code:'INVALID'});
  await assert.rejects(browse(randomUUID()),{code:'IMPORT_EXPIRED'});
  await assert.rejects(a.post('browse',{cursor},{...a.actor,source:'http://localhost:9999'}),{code:'IMPORT_EXPIRED'});
  await assert.rejects(a.post('browse',{cursor},{...a.actor,member:'alpha'}),{code:'OWNER'});
  await assert.rejects(a.local(),{code:'INVALID'});
  const mounted=await browse(cursor);privateLabels(a,mounted);
  assert.deepEqual(mounted.dirs.map(x=>x.name),['半成品']);
  const project=await browse(mounted.dirs[0].cursor);
  assert.equal(project.name,'云端 / 半成品');assert.equal(project.selectable,true);
  assert.equal((await browse(project.parent)).name,mounted.name);
  assert.equal((await browse(mounted.parent)).selectable,false);
  const preview=await a.post('preview',{kind:'server',cursor:project.cursor,gitOnly:false});
  privateLabels(a,preview);
  await assert.rejects(browse(preview.ticket),{code:'IMPORT_EXPIRED'});
  const key=await a.attach();
  assert.equal(H.current(a.store.db,key).status,'active');
  const bound=await a.bind(preview.ticket);assert.equal(bound.kind,'server');
  assert.equal((await a.refresh()).revision,2);
  for(let n=0;n<82;n++)fs.mkdirSync(path.join(a.root,'module-'+n));
  const page=await browse(project.cursor),more=await browse(page.more);
  assert.equal(page.dirs.length,80);assert.equal(more.dirs.length,2);
  assert.equal(new Set([...page.dirs,...more.dirs].map(i=>i.name)).size,82);
  a.restart();assert.equal((await a.read()).revision,2);await assert.rejects(browse(cursor),{code:'IMPORT_EXPIRED'});
  permitted=false;assert.deepEqual((await browse()).dirs,[]);
  await assert.rejects(a.refresh(),{code:'IMPORT_PATH'});
  assert.equal((await a.read()).revision,2);
  assert.equal(a.store.db.prepare('SELECT count(*) n FROM crew_jobs').get().n,0);
});

test('工程来源 · GitHub 仅接受无凭据 HTTPS 仓库地址，隔离签出核实真实提交和刷新，不向上游写入',async t=>{
  const calls=[];
  const a=fixture(t,{checkout:async(url,read)=>{
    calls.push(url);return read(a.root,'sample');
  }});
  const preview=url=>a.post('preview',{kind:'github',url});
  for(const url of ['git@github.com:abc/project','file:///tmp/example','ssh://user@server','https://github.com/alpha/../project',
    'https://token@github.com/abc/project','https://github.com.example.invalid/org/repo','https://github.com/a/b?secret=x',
    'https://github.com/a/%2fhome','https://github.com/a/-h','https://github.com/a/.git','http://github.com/a/project',
    'https://github.com/a/project#head','https://github.com/a/project/tree/main']){
    await assert.rejects(preview(url),{code:'INVALID'});
  }
  assert.deepEqual(calls,[]);
  const url='https://github.com/Team-A/sample.git';
  await assert.rejects(preview(url),{code:'NOT_GIT'});
  git(a.root,'init','-b','main');git(a.root,'add','main.py');git(a.root,'commit','-m','阶段一');
  const original=git(a.root,'rev-parse','HEAD');
  const info=await preview('https://github.com/Team-A/sample/');
  assert.equal(info.report.name,'sample');assert.equal(info.report.git.head,original);
  assert.equal(info.report.git.dirty,0);assert.equal(info.report.git.commits[0].title,'阶段一');
  await a.attach();
  privateLabels(a,await a.bind(info.ticket));
  await a.refresh();
  assert.deepEqual(calls,[url,url,url]);
  assert.equal(git(a.root,'rev-parse','HEAD'),original);
  assert.equal(git(a.root,'status','--porcelain'),'');
});
test('工程来源 · v11 升级前备份可恢复，原工程内容不变，再打开不重复迁移',t=>{
  const dir=tmp();t.after(()=>clean(dir));
  const old=openDatabase({dir,list:migrations.slice(0,11)});
  old.db.prepare('INSERT INTO node_audit(id,owner,source,kind,actor,ts,entry) VALUES(?,?,?,?,?,?,?)')
    .run('existing','old','source','sample','user',987,'{}');
  old.close();
  const db=openDatabase({dir});
  try{
    assert.equal(verifyBackup(db.preMigration.file),11);assert.equal(db.version,migrations.length);
    assert.equal(db.db.prepare('SELECT ts FROM node_audit WHERE id=?').get('existing').ts,987);
    assert.equal(db.db.prepare('SELECT count(*) n FROM project_imports').get().n,0);
    assert.deepEqual(db.db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.db.prepare('PRAGMA quick_check').get().quick_check,'ok');
  }finally{db.close();}
  const again=openDatabase({dir});
  try{assert.ok(!again.preMigration);assert.equal(again.verify(),migrations.length);}finally{again.close();}
});
