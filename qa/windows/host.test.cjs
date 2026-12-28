'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {migrations}=require('../../agent/database.cjs');
const {activity,config,verifyEngine,closeDesktopServer}=require('../../windows/host.cjs');
const engine=require('../../agent/desktop.cjs');

test('桌面关窗后释放未完成请求头的浏览器预连接，端口立即可复用',{timeout:5000},async t=>{
  const {once}=require('node:events'),http=require('node:http'),net=require('node:net');
  const server=http.createServer((req,res)=>res.end('ok'));
  t.after(()=>{server.close();server.closeAllConnections();});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const {address,port}=server.address();
  const accepted=once(server,'connection');
  const client=net.connect(port,address);
  t.after(()=>client.destroy());
  client.on('error',e=>{if(e.code!=='ECONNRESET')throw e;});
  const [socket]=await accepted;
  const bytes=once(socket,'data');
  client.write('GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n');
  await bytes;
  const closed=new Promise(resolve=>client.once('close',resolve));
  await Promise.all([new Promise(resolve=>closeDesktopServer(server,resolve)),closed]);
  assert.equal(server.listening,false);
  server.listen(port,address);
  await once(server,'listening');
  assert.equal(server.address().port,port);
});
const dir=path.resolve(__dirname,'../../agent/migrations');
const home=path.resolve(__dirname,'../../never-write-an-account');
const probe=(mode,grants=[])=>config(mode,grants,home,engine);

test('桌面端校验运行清单，版本与架构固定，提交和文件数随构建变化',t=>{
  const root=path.resolve(__dirname,'../..');
  const proof={version:'11.6.3',system:'win32-x64',commit:'1'.repeat(40),files:217};
  const stub=t.mock.method(require('../../agent/integrity.cjs'),'check',app=>{
    assert.equal(app,root);
    return proof;
  });
  assert.deepEqual(verifyEngine(root),proof);
  const next={...proof,commit:'a'.repeat(40),files:218};
  stub.mock.mockImplementationOnce(()=>next);
  assert.deepEqual(verifyEngine(root),next);
  for(const override of [{version:'V10'},{system:'linux-x64'},{commit:'0'.repeat(40)},{commit:'short'},{files:0},{files:1.5}]){
    stub.mock.mockImplementationOnce(()=>({...proof,...override}));
    assert.throws(()=>verifyEngine(root),/PACKAGE/);
  }
  stub.mock.mockImplementationOnce(()=>{throw Error('INTEGRITY');});
  assert.throws(()=>verifyEngine(root),/INTEGRITY/);
});

test('四个入口各用独立端口和存储位置，默认无模型、工程和外发许可',()=>{
  for(const [mode,port,sub] of [['app',17644,'Desktop/Main/Service'],['demo',17645,'Desktop/Demo/Service'],['edge',17642,'Agent-17642'],['edge-demo',17643,'Demo-17643']]){
    const {options,demo,edge}=probe(mode);
    assert.equal(options.port,port);
    assert.equal(!!options.demo,demo);
    assert.equal(edge,mode.startsWith('edge'));
    assert.equal(options.web,true);
    if(process.platform==='win32'||!edge)assert.equal(options.dir,path.join(home,'Jiepai',sub));
    const env=engine.environment(options);
    assert.equal(env.JIEPAI_REAL,'0');
    assert.equal(env.JIEPAI_SIMULATE,demo?'1':'0');
    for(const key of ['JIEPAI_EXEC_CONFIG','JIEPAI_ENGINE_CONFIG','JIEPAI_ORACLE_CONFIG'])assert.equal(env[key],undefined);
  }
  assert.equal(fs.existsSync(home),false);
});
test('拒绝混用演练与许可、替换端口或数据根目录和重复许可',()=>{
  for(const mode of [null,'__proto__','constructor','edge-live','web','', ['app']])assert.throws(()=>probe(mode));
  for(const grant of ['--execution','--engineering','--oracle']){
    for(const mode of ['demo','edge-demo'])assert.throws(()=>probe(mode,[grant,home]));
    assert.throws(()=>probe('app',[grant,home,grant,home]));
    assert.throws(()=>probe('app',[grant,'relative']));
  }
  for(const grants of [undefined,null,{},['--port','17641'],['--data-dir',home],['--demo'],['--execution',123],['--web','']])
    assert.throws(()=>config('app',grants,home,engine));
});
test('关闭检查覆盖所有正式迁移文件，并按数据库迁移顺序执行实际查询',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const files=fs.readdirSync(dir).filter(name=>name.endsWith('.sql')).sort();
  // The two V11 scripts are one migration, executed in a defined order.
  const ordered=migrations.flatMap(file=>file==='011-studio.sql'?[file,'011-crew.sql']:[file]);
  assert.deepEqual(files,[...ordered].sort());
  for(const file of ordered)db.exec(fs.readFileSync(path.join(dir,file),'utf8'));
  const store={db,version:migrations.length},runtime={health:()=>({ready:true}),monitor:()=>require('../../agent/supervision.cjs').summary(store)};
  assert.equal(activity({runtime},store,new Set()),'IDLE');
  assert.equal(activity({runtime},store,new Set([1])),'SAVING');
  for(const monitor of [{pending:1},{processes:[{alive:true}]},{processes:[{state:'stopping'}]}]){
    assert.equal(activity({runtime:{...runtime,monitor:()=>monitor}},store,new Set()),'ACTIVE');
  }
});
test('关闭规则分清正在执行、待调度、已暂停和已结束的记录',t=>{
  // Narrow, in-memory state matrix for the shutdown predicate. No persistent fixtures.
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const runtime={health:()=>({ready:true}),monitor:()=>({pending:0})};
  const status=()=>activity({runtime},{db},new Set());
  const rows=[
    ['runs','status',['running','pausing','stopping'],['queued'],['succeeded','paused','cancelled']],
    ['notice_outbox','status',['sending'],['queued','retry'],['frozen','unknown','accepted']],
    ['conversation_calls','state',['running','stopping'],[],['interrupted','failed']],
    ['rules','state',[],['enabled'],['disabled','revoked','finished']],
    ['rule_fires','state',[],['queued','waiting','running'],['skipped','done']],
    ['project_cycles','state',[],['running'],['paused','ready']],
    ['work_orders','state',[],['queued','waiting','claimable','assigned','blocked','running'],['proposed','decision']]
  ];
  for(const [table,column] of rows)db.exec('CREATE TABLE '+table+' ('+column+' TEXT,held INTEGER DEFAULT 0)');
  for(const [table,column,live,later,done] of rows){
    for(const [expected,values] of [['ACTIVE',live],['SCHEDULED',later],['IDLE',done]]){
      for(const state of values){
        db.prepare('INSERT INTO '+table+' ('+column+') VALUES (?)').run(state);
        assert.equal(status(),expected,table+' '+state);
        if(table==='work_orders'){
          db.exec('UPDATE work_orders SET held=1');
          assert.equal(status(),'IDLE');
        }
        db.exec('DELETE FROM '+table);
      }
    }
  }
});
