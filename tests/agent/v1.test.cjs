'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const path=require('node:path'), fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {tmp,clean,storeFixture,delegation,sample,service,env}=require('../../qa/lab.cjs');
const {bind,binding,compare}=require('../../agent/bindings.cjs');
const access=require('../../dist/project-access.js');
const {openDatabase,restore,verifyBackup,failure,hash,migrations}=require('../../agent/database.cjs');
const {policy}=require('../../agent/runtime.cjs');
const code=expected=>e=>e.runtimeCode===expected || e.code===expected;
const actor={owner:hash(randomUUID()),source:'http://127.0.0.1:1'};

test('V1-02 · 子进程实际关闭 Node SQLite 后，服务报告降级且保留个人入口',t=>{
  const dir=tmp(t);
  const code=`const {createRuntime}=require('./agent/runtime.cjs');
    const service=createRuntime({dir:process.argv[1],env:{JIEPAI_AGENT:'1',JIEPAI_SIMULATE:'1'}});
    service.start();console.log(JSON.stringify(service.health()));service.close();`;
  const result=spawnSync(process.execPath,['--no-experimental-sqlite','-e',code,dir],{cwd:path.join(__dirname,'../..'),windowsHide:true,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const status=JSON.parse(result.stdout);
  assert.equal(status.ready,false);assert.equal(status.code,'NO_SQLITE');
  assert.ok(!fs.existsSync(path.join(dir,'runtime.sqlite')));
});

test('V1-03 · 定位使用真实项目和任务 ID，快照深冻结，母任务和直接前置不投影',()=>{
  const w=sample(), p=w.projects[0];
  const sibling=structuredClone(p); sibling.id='p2';sibling.tasks[3].title='同号异项目';
  w.projects.push(sibling);p.tasks[3].unknown='不应复制';
  const ctx=access.context(w,'p','b');
  assert.equal(ctx.task.title,'断线重连');assert.ok(!('unknown' in ctx.task));
  assert.equal(access.context(w,'p2','b').task.title,'同号异项目');
  assert.equal(ctx.predecessor.id,'a');assert.match(access.blocks(ctx).join(),/协议确认/);
  assert.equal(ctx.requirements.length,1);assert.equal(ctx.defects.length,1);
  assert.throws(()=>{ctx.requirements[0].title='覆盖';},TypeError);
  p.tasks[0].status='done';assert.equal(ctx.predecessor.status,'todo');
  assert.deepEqual(access.blocks(access.context(w,'p','b')),[]);
  assert.throws(()=>access.locate(w,'p','tasks','T-04'),/已删除/);
  assert.throws(()=>access.locate(w,'p','__proto__','b'));
  assert.ok(access.blocks(access.context(w,'p','a')).length>0);
  assert.equal(access.stable({a:1,b:[2,3]}),access.stable({b:[2,3],a:1}));
  assert.deepEqual(access.diff(ctx,access.context(w,'p','b')),['predecessor']);
});
test('V1-03 · 独立开关不会越权，静态与默认路径不创建数据库',async t=>{
  for(let i=0;i<8;i++){
    const cfg=policy({JIEPAI_AGENT:String(i&1),JIEPAI_SIMULATE:String((i>>1)&1),JIEPAI_REAL:String((i>>2)&1)});
    assert.equal(cfg.enabled,!!(i&1));assert.equal(cfg.simulate,(i&3)===3);assert.equal(cfg.real,(i&5)===5);
  }
  const app=await service(t,{env:{JIEPAI_REAL:'1'}});
  assert.equal(app.nonce,'off');await app.call('/health',undefined,404);
  assert.deepEqual(fs.readdirSync(app.dir),[]);
});
test('V1-03 · 同源、身份与 JSON 限制，禁止未经确认的工作区或敏感字段进入运行库',async t=>{
  const app=await service(t),body=delegation(app.origin);
  assert.ok((await app.call('/health')).ready);
  await app.call('/health',undefined,401,{headers:{'x-jiepai-client':''}});
  await app.call('/bindings',body,403,{headers:{origin:'http://localhost'}});
  await app.call('/bindings',body,401,{headers:{'x-jiepai-owner':''}});
  await app.call('/bindings',body,415,{headers:{'content-type':'text/plain'}});
  await app.call('/bindings',body,405,{method:'PATCH'});
  await app.call('/bindings',body,400,{body:'{Bad Syntax'});
  await app.call('/bindings',{...body,goal:'x'.repeat(524289)},413);
  for(const patch of [{confirmed:false},{source:'https://other'},{projectId:'not-p'},{taskId:'other'},{unexpected:true},{context:{...body.context,data:true}}]){
    await app.call('/bindings',{...body,...patch},400);
  }
  await app.call('/bindings',{...body,goal:'password=TEST-FIXTURE'},422);
  const a=await app.call('/bindings',body);
  assert.equal(a.revision,1);assert.equal(a.blocks.length,1);
  const b=await app.call('/bindings',body,200,{headers:{'x-jiepai-owner':randomUUID()}});
  assert.notEqual(a.bindingId,b.bindingId);
  for(const name of ['runtime.sqlite','agent/runtime.cjs','agent/database.cjs','agent/migrations/001-runtime.sql','node_modules/','%2e%2e/runtime.sqlite']){
    assert.equal((await fetch(app.origin+'/'+name)).status,404);
  }
});
test('V1-03 · 重复输入复用修订，内容变化递增，旧版和其他身份不能继续使用',t=>{
  const store=storeFixture(t),body=delegation(),db=store.db;
  const req={store,body,actor};
  const first=bind(req);assert.deepEqual(bind(req),first);
  body.goal='补充协议';
  const next=bind(req);assert.equal(next.revision,2);
  assert.throws(()=>compare(db,first.bindingId,1),code('STALE_REVISION'));
  assert.throws(()=>binding(db,{...actor,owner:'different'},first.bindingId),code('MISSING_BINDING'));
  assert.throws(()=>db.prepare('UPDATE snapshots SET author=?').run('x'),/IMMUTABLE/);
  assert.throws(()=>db.exec('DELETE FROM snapshots'),/IMMUTABLE/);
  const replacement=bind({...req,body:{...body,generation:randomUUID()}});
  assert.notEqual(replacement.bindingId,first.bindingId);
  assert.throws(()=>bind(req),code('RETIRED'));
  assert.equal(binding(db,actor,first.bindingId,false).id,first.bindingId);
});
test('V1-04 · 真库事务、唯一键、外键、单进程所有权及关闭重开',t=>{
  const store=storeFixture(t),db=store.db;
  assert.equal(store.verify(),migrations.length);
  assert.throws(()=>openDatabase({dir:store.folder}),code('IN_USE'));
  const a=bind({store,actor,body:delegation()});
  const add=(id,request)=>db.prepare('INSERT INTO runs(id,binding_id,snapshot_id,owner,request_id,request_hash,mode,executor,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,a.bindingId,a.snapshotId,actor.owner,request,'hash','stage','mock','queued',Date.now());
  assert.throws(()=>store.write(()=>{add('first','one');throw Error('abort');}),/abort/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM runs').get().n,0);
  add('first','one');assert.throws(()=>add('second','two'),/UNIQUE/);
  db.exec("UPDATE runs SET status='failed'");
  assert.throws(()=>add('second','one'),/UNIQUE/);add('second','two');
  const event=db.prepare("INSERT INTO events(id,run_id,type,data,at) VALUES(?,?,'start','{}',0)");
  assert.throws(()=>event.run('e','unknown'),/FOREIGN KEY/);
  const e1=event.run('e','first'),e2=event.run('f','second');
  assert.ok(e2.lastInsertRowid>e1.lastInsertRowid);
  assert.throws(()=>event.run('e','second'),/UNIQUE/);
  assert.throws(()=>db.exec('DELETE FROM events'),/IMMUTABLE/);
  store.close();
  const resumed=openDatabase({dir:store.folder});
  try {assert.equal(resumed.db.prepare('SELECT COUNT(*) n FROM events').get().n,2);} finally{resumed.close();}
});
test('V1-04 · 真实备份校验、只恢复到新目录、保留后续改动、拒绝篡改',t=>{
  const store=storeFixture(t),body=delegation();
  const first=bind({store,actor,body});
  const backup=store.backup();
  assert.equal(verifyBackup(backup.file),migrations.length);
  bind({store,actor,body:{...body,goal:'新目标'}});
  const dest=path.join(store.folder,'recovery');
  restore(backup.file,dest);
  const recovered=openDatabase({dir:dest});
  try{
    assert.equal(compare(recovered.db,first.bindingId,1).digest,first.digest);
    assert.equal(compare(store.db,first.bindingId,2).revision,2);
    assert.throws(()=>restore(backup.file,dest),code('EXISTING_DIR'));
  }finally{recovered.close();}
  fs.appendFileSync(backup.file,'changed');
  assert.throws(()=>verifyBackup(backup.file),code('BAD_BACKUP'));
  assert.equal(store.verify(),migrations.length);
});
test('V1-05 · 进程在迁移中强制退出后，旧库与迁移前备份均可读，首次建库失败可重试',t=>{
  const dir=tmp(t),store=openDatabase({dir});
  const first=bind({store,actor,body:delegation()});
  store.close();
  const child=spawnSync(process.execPath,['-e',
    "const {openDatabase,migrations}=require('./agent/database.cjs');openDatabase({dir:process.argv[1],list:[...migrations,'../../qa/migration-probe.sql'],beforeCommit(){process.exit(67)}})",
    dir],{cwd:path.resolve(__dirname,'../..'),windowsHide:true,encoding:'utf8'});
  assert.equal(child.status,67,child.stderr);
  const recovered=openDatabase({dir});
  try{
    assert.equal(compare(recovered.db,first.bindingId,1).digest,first.digest);
    const bdir=path.join(dir,'backups');
    const files=fs.readdirSync(bdir).filter(n=>n.endsWith('.sqlite'));
    assert.equal(files.length,1);assert.equal(verifyBackup(path.join(bdir,files[0])),migrations.length);
    assert.equal(recovered.db.prepare("SELECT name FROM sqlite_schema WHERE name='migration_probe'").get(),undefined);
  }finally{recovered.close();}
  const other=tmp(t);
  assert.throws(()=>openDatabase({dir:other,beforeCommit(){throw Error('interrupted');}}),/interrupted/);
  assert.ok(!fs.existsSync(path.join(other,'runtime.sqlite')));
  openDatabase({dir:other}).close();
});
test('V1-05 · 错误目录、损坏库、版本超前、SQLite 缺失均安全降级',async t=>{
  for(const dir of [path.resolve(__dirname,'../..'),path.resolve(__dirname,'../../dist'),'.']) assert.throws(()=>openDatabase({dir}),code('INVALID_DIR'));
  const dir=tmp(t),file=path.join(dir,'runtime.sqlite');
  fs.writeFileSync(file,'not a database');
  assert.throws(()=>openDatabase({dir}),code('CORRUPT'));
  const bad=await service(t,{dir});
  const info=await bad.call('/health');
  assert.equal(info.code,'CORRUPT');assert.equal(info.ready,false);assert.match(info.reason,/损坏/);
  assert.equal(fs.readFileSync(file,'utf8'),'not a database');
  const missing=await service(t,{env,open:()=>openDatabase({driver:()=>{throw failure('NO_SQLITE');}})});
  assert.equal((await missing.call('/health')).code,'NO_SQLITE');
  await missing.call('/bindings',{},503);
  const newer=tmp(t),db=openDatabase({dir:newer});
  db.db.exec('PRAGMA user_version=10000');db.close();
  assert.throws(()=>openDatabase({dir:newer}),code('NEWER_SCHEMA'));
  assert.equal(await(await fetch(missing.origin+'/health')).text(),'jiepai-edge-workspace');
});
test('V1-04 · 建库链接后强制退出可继续，未知硬链接不自动处置',t=>{
  const dir=tmp(t);
  const child=spawnSync(process.execPath,['-e',
    "require('./agent/database.cjs').openDatabase({dir:process.argv[1],afterLink(){process.exit(68)}})",
    dir],{cwd:path.resolve(__dirname,'../..'),windowsHide:true,encoding:'utf8'});
  assert.equal(child.status,68,child.stderr);
  const file=path.join(dir,'runtime.sqlite');
  assert.equal(fs.statSync(file).nlink,2);
  const db=openDatabase({dir});
  try {assert.equal(db.verify(),migrations.length);assert.equal(fs.statSync(file).nlink,1);}finally{db.close();}
  const unrelated=path.join(dir,'other.db');
  fs.linkSync(file,unrelated);
  assert.throws(()=>openDatabase({dir}),code('INVALID_DIR'));
  assert.ok(fs.existsSync(unrelated));assert.equal(fs.statSync(file).nlink,2);
});
test('V1-04 · 强制退出保留已提交 WAL，下一进程重新获得锁且不重复绑定',t=>{
  const dir=tmp(t),body=delegation();
  const child=spawnSync(process.execPath,['-e',
    "const store=require('./agent/database.cjs').openDatabase({dir:process.argv[1]});const data=JSON.parse(process.argv[2]);require('./agent/bindings.cjs').bind({store,...data});process.exit(69)",
    dir,JSON.stringify({actor,body})],{cwd:path.resolve(__dirname,'../..'),windowsHide:true,encoding:'utf8'});
  assert.equal(child.status,69,child.stderr);
  assert.ok(fs.statSync(path.join(dir,'runtime.sqlite-wal')).size>0);
  const store=openDatabase({dir});
  try {
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM snapshots').get().n,1);
    assert.equal(bind({store,actor,body}).revision,1);
    assert.equal(store.verify(),migrations.length);
  } finally{store.close();}
});
