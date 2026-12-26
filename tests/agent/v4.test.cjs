'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {service,tmp,start,env,clean,delegation}=require('../../qa/lab.cjs');
const {configFixture,file,codeText}=require('../../qa/real-lab.cjs');
const {scope}=require('../../qa/team.cjs');
const {setup,wait,register,sleep}=require('../../qa/cli-workflow.cjs');
const {openDatabase,verifyBackup,migrations}=require('../../agent/database.cjs');
test('V4-02 · 一次性授权限定所有者与项目，错误登录不外泄，模拟开关不替代真实授权',async t=>{
  const f=configFixture(t,'login');
  const disabled=await service(t);
  const s=scope();
  await disabled.call('/execution/activate',{...s,code:f.code},403);
  const app=await service(t,{env:f.env,driver:f.driver});
  const {call}=app,query='?'+new URLSearchParams(s);
  assert.equal((await call('/execution'+query)).authorized,false);
  await call('/execution/activate',{...s,code:'bad'},403);
  await call('/execution/activate',{...s,code:f.code,root:'other'},400);
  await call('/execution/activate',{...s,code:f.code});
  await call('/execution/activate',{...s,projectId:'second',code:f.code},403);
  const foreign=await call('/execution'+query,undefined,200,{headers:{'x-jiepai-owner':randomUUID()}});
  assert.equal(foreign.resources,undefined);
  assert.equal((await call('/execution/probe',{...s,resource:'codex'})).error,'LOGIN');
  await call('/execution/revoke',s);
  await call('/execution/activate',{...s,code:f.code},403);
  await call('/execution/probe',{...s,resource:'codex'},403);
});
test('V4-02 · HTTP 预览冻结真实文件、节点和输入，拒绝修改后重复派发与越权参数',async t=>{
  const {call,prepare,root,config,s,query}=await setup(t);
  const {view,body}=await prepare();
  assert.match(view.input,/return 1;/);assert.ok(view.fixture);
  await call('/runs',{...body,command:'bad'},400);
  await call('/runs',{...body,confirmed:false},400);
  await call('/runs',{...body,proof:'changed'},409);
  await call('/runs',{...body,model:randomUUID()},403);
  fs.appendFileSync(path.join(root,file),'\n// updated');
  assert.equal((await call('/runs',body,409)).error,'BASE_CHANGED');
  assert.equal((await call('/runs'+query)).records.length,0);
  config.members[1].nodes=[];config.members[1].models=[];
  await call('/teams',{...s,action:'save',config,expectedRevision:1});
  assert.equal((await call('/runs',body,409)).error,'TEAM_CHANGED');
});
test('V4-03 · 写入仅发生在副本，返回原文、增量事件、退出码和摘要，替身不能标为已实测',async t=>{
  const {call,prepare,query,root,dir}=await setup(t,'success','opencode');
  const {body}=await prepare();
  const [one,two]=await Promise.all([call('/runs',body),call('/runs',body)]);
  assert.equal(one.id,two.id);
  const done=await wait(call,one.id);
  assert.equal(done.status,'succeeded',done.reason);
  assert.equal(done.simulated,true);assert.equal(done.decision,'pending');
  assert.equal(done.local.exitCode,0);assert.equal(done.local.outcome,'OK');
  assert.equal(done.artifact.verifiedCode,false);assert.equal(done.artifact.diff.patches[0].after,'return 3;');
  assert.equal(fs.readFileSync(path.join(root,file),'utf8'),codeText);
  assert.equal(fs.readFileSync(path.join(dir,done.local.workspace,file),'utf8'),codeText.replace('1','3'));
  const events=await call('/events?runId='+one.id);
  assert.ok(events.items.every(e=>e.simulated));assert.ok(events.items.find(e=>e.type==='cli-exit'));
  assert.ok(events.items.some(e=>e.data?.name==='response'));
  const info=await call('/execution'+query);
  assert.equal(info.resources[1].check.verified,false);assert.equal(info.resources[1].check.stage,'fixture');
  const review=await call('/runs/'+one.id+'/reviews',{decision:'progress',version:done.version});
  assert.equal(review.application.status,'pending');
  assert.match(review.application.payload.note,/模拟/);
});
test('V4-04 · 有停止回执才结束，取消、撤权、项目紧急停止都会终止在途替身',async t=>{
  for(const action of ['cancel','revoke','stop']){
    const {call,prepare,s}=await setup(t,'slow');
    const {body}=await prepare(),r=await call('/runs',body);
    await wait(call,r.id,x=>x.status==='running');
    await call('/runs/'+r.id+'/actions',{action:'pause'},409);
    if(action==='cancel')assert.equal((await call('/runs/'+r.id+'/actions',{action:'cancel'})).status,'stopping');
    if(action==='revoke')await call('/execution/revoke',s);
    if(action==='stop')await call('/controls',{...s,mode:'stopped'});
    const ended=await wait(call,r.id);
    assert.equal(ended.status,'cancelled');assert.equal(ended.artifact,null);
    assert.equal((await call('/runs',body)).id,r.id);
  }
});
test('V4-04 · 失败保留并关联重试，写入范围变更后旧授权不能重用',async t=>{
  let scenario='exit';
  const f=await setup(t,()=>scenario),{call,prepare}=f;
  const a=await call('/runs',(await prepare()).body);
  const failure=await wait(call,a.id);
  assert.equal(failure.status,'failed');assert.equal(failure.local.exitCode,12);
  scenario='success';
  const request=(await prepare(a.id)).body,b=await call('/runs',request);
  assert.equal(b.previousId,a.id);
  const done=await wait(call,b.id);assert.equal(done.status,'succeeded',done.reason);
  fs.writeFileSync(f.policyFile,JSON.stringify({...f.policy,write:[]}));
  assert.equal((await call('/execution'+f.query)).authorized,false);
  assert.equal((await call('/runs/'+a.id)).status,'failed');
});
test('V4-04 · 旧服务中断后不得后台重派，人工核对原执行端已停止才解除锁',async t=>{
  const f=configFixture(t,'slow'),dir=tmp(),options={env:f.env,dir,driver:f.driver};
  let app=await start(options);
  try{
    const {prepare}=await register(app,f);
    const oldOwner=app.owner;
    const r=await app.call('/runs',(await prepare()).body);
    await wait(app.call,r.id,x=>x.status==='running');
    const port=Number(new URL(app.origin).port);
    await app.stop();
    app=await start(options,port);
    const query=(url,data,status=200)=>app.call(url,data,status,{headers:{'x-jiepai-owner':oldOwner}});
    const url='/runs/'+r.id;
    assert.equal((await query(url)).status,'interrupted');
    await query(url+'/actions',{action:'reconcile',confirmedStopped:false},[400,409]);
    const receipt={action:'reconcile',confirmedStopped:true,reason:'已核对测试进程退出'};
    let row;
    for(let i=0;i<50;i++){
      row=await query(url+'/actions',receipt,[200,409]);
      if(row.status==='cancelled')break;
      await sleep(100);
    }
    assert.equal(row.status,'cancelled');
  }finally{await app.stop();clean(dir);}
});
test('V4-04 · 畸形输出、敏感文本和原始 stderr 不进入业务、事件与 SQLite 备份',async t=>{
  const marker=Buffer.from('test-credential-');
  let caseName='sensitive';
  const f=await setup(t,()=>caseName);
  const {call,prepare,dir}=f;
  const first=await call('/runs',(await prepare()).body);
  const failed=await wait(call,first.id);
  assert.equal(failed.status,'failed');assert.equal(failed.local.outcome,'SENSITIVE');
  caseName='stderr';
  const item=await call('/runs',(await prepare(first.id)).body);
  const done=await wait(call,item.id);
  assert.equal(done.status,'succeeded');
  assert.ok(!Buffer.from(JSON.stringify([failed,done,await call('/events?runId='+item.id)])).includes(marker));
  await f.stop();
  const store=openDatabase({dir});
  try{
    const backup=store.backup();
    for(const file of [store.file,backup.file]){
      const bytes=fs.readFileSync(file);
      for(const hidden of [marker,Buffer.from(f.code),Buffer.from(f.policyFile)])assert.ok(!bytes.includes(hidden));
    }
  }finally{store.close();}
});
test('V4-05 · 从已停用的 V3 运行库安全迁移，个人服务与运行历史不依赖真实程序',t=>{
  const dir=tmp(t);
  const src=openDatabase({dir,list:migrations.slice(0,3)});
  src.db.prepare('INSERT INTO controls VALUES(?,?,?,?)').run('p','stopped',1,'x');src.close();
  const db=openDatabase({dir});
  try{
    assert.equal(verifyBackup(db.preMigration.file),3);
    assert.equal(db.db.prepare('SELECT mode FROM controls WHERE scope=?').get('p').mode,'stopped');
  }finally{db.close();}
});
test('V4-04 · 提交后副本偏移阻止验收，验收后副本缺失也阻止写回',async t=>{
  const {call,prepare,dir}=await setup(t,'success','opencode');
  const dispatch=await call('/runs',(await prepare()).body);
  const done=await wait(call,dispatch.id);
  const local=path.join(dir,done.local.workspace,file),original=fs.readFileSync(local);
  const review={decision:'progress',version:done.version};
  fs.appendFileSync(local,'//later');
  assert.equal((await call('/runs/'+done.id+'/reviews',review,409)).error,'COPY_CHANGED');
  fs.writeFileSync(local,original);
  const {application}=await call('/runs/'+done.id+'/reviews',review);
  fs.renameSync(local,local+'.moved');
  const result=await call('/applications/'+application.id+'/prepare',{version:done.version,generation:done.generation,digest:done.digest},409);
  assert.equal(result.error,'COPY_CHANGED');
  assert.equal((await call('/runs/'+done.id)).application.attemptedAt,null);
});
