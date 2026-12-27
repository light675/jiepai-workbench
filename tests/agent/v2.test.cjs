'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const {sample,delegation,env,service,start,tmp}=require('../../qa/lab.cjs');
const {openDatabase,verifyBackup,migrations,hash}=require('../../agent/database.cjs');
const {bind}=require('../../agent/bindings.cjs');
function spec(b,scenario='success'){
  return {executor:'mock',mode:'stage',member:'gamma',scenario,bindingId:b.bindingId,requestId:randomUUID(),expectedRevision:b.revision};
}
async function setup(t,options={}) {
  const app=await service(t,{manualClock:true,...options});
  const w=sample();w.projects[0].tasks[0].status='done';
  const input=delegation(app.origin,w);
  const b=await app.call('/bindings',input);
  const s={instance:input.instance,generation:input.generation,projectId:input.projectId};
  const query='?'+new URLSearchParams(s);
  const advance=time=>app.server.runtime.advance(Date.now()+time);
  return {...app,w,input,b,s,query,advance,async finish(id){advance(300);advance(46000);return app.call('/runs/'+id);}};
}
test('V2-03 · 前置的母任务未确认、已完成任务与有子项的母任务分别阻塞',async t=>{
  const {call,origin}=await service(t),w=sample();
  for(const [task,reason] of [['b',/协议确认/],['a',/末级/],['a2',/已完成/]]) {
    const b=await call('/bindings',delegation(origin,w,task));
    const result=await call('/runs',spec(b),409);
    assert.equal(result.error,'BLOCKED');assert.match(result.message,reason);
  }
});
test('V2-03 · 两请求同一委派只生成一条活动运行，重放和请求冲突可区分',async t=>{
  const {call,b,query}=await setup(t),request=spec(b,'delay');
  const [r,s]=await Promise.all([call('/runs',request),call('/runs',request)]);
  assert.equal(r.id,s.id);assert.equal(r.status,'queued');
  assert.equal((await call('/runs',{...request,scenario:'failure'},409)).error,'REQUEST_REUSED');
  assert.equal((await call('/runs',spec(b),409)).details.runId,r.id);
  const list=await call('/runs'+query);
  assert.equal(list.active.length,1);assert.equal(list.records.length,1);
  assert.equal((await call('/runs/'+s.id,undefined,404,{headers:{'x-jiepai-owner':randomUUID()}})).error,'NOT_FOUND');
  await call('/runs',{...spec(b),executor:'real'},400);
  assert.equal((await call('/runs/'+r.id+'/actions',{action:'cancel'})).status,'cancelled');
  assert.equal((await call('/runs',request)).status,'cancelled');
});
test('V2-04 · 延迟、暂停、继续、项目紧急停止、显式恢复、关联重试与分页事件',async t=>{
  const {call,b,advance,s,finish}=await setup(t);
  const row=await call('/runs',spec(b,'delay')),url='/runs/'+row.id;
  advance(300);advance(2200);assert.equal((await call(url)).status,'running');
  assert.equal((await call(url+'/actions',{action:'pause'})).status,'paused');
  advance(35000);assert.equal((await call(url)).status,'paused');
  await call('/controls',{...s,mode:'paused'});
  assert.equal((await call(url+'/actions',{action:'resume'},409)).error,'PAUSED');
  await call('/controls',{...s,mode:'open'});
  assert.equal((await call(url+'/actions',{action:'resume'})).status,'queued');
  const stopped=await call('/controls',{...s,mode:'stopped'});
  assert.equal(stopped.stopped,1);
  assert.equal((await call(url)).status,'cancelled');
  const retry={action:'retry',requestId:randomUUID(),scenario:'success'};
  await call(url+'/actions',retry,409);
  await call('/controls',{...s,mode:'open'});
  const next=await call(url+'/actions',retry);
  assert.notEqual(next.id,row.id);assert.equal(next.previousId,row.id);
  assert.equal((await call(url+'/actions',retry)).id,next.id);
  assert.equal((await call(url+'/actions',{...retry,requestId:randomUUID()},409)).error,'ALREADY_RETRIED');
  const finished=await finish(next.id);assert.equal(finished.status,'succeeded');
  assert.equal(finished.decision,'pending');assert.equal(finished.artifact.model,null);
  assert.ok(finished.artifact.checks.every(r=>r.result.includes('未实际测试')));
  let cursor=0;const events=[];
  for(let i=0;i<15;i++){
    const stream=await call('/events?runId='+row.id+'&limit=2&after='+cursor);
    events.push(...stream.items);
    cursor=stream.after;
    if(!stream.more)break;
  }
  assert.ok(events.every((e,i)=>e.simulated && e.runId===row.id && (!i || events[i-1].seq<e.seq)));
  assert.equal(new Set(events.map(e=>e.id)).size,events.length);
  assert.equal(events.at(-1).type,'cancelled');
  await call('/events?runId='+row.id+'&limit=-1',undefined,400);
});
test('V2-04 · 失败、过期、退回、复查与改动委派不会混用产物',async t=>{
  const {call,b,finish,input}=await setup(t);
  for(const scenario of ['failure','expired','success']) {
    const r=await call('/runs',spec(b,scenario));
    const a=await finish(r.id),review='/runs/'+r.id+'/reviews';
    if(scenario==='failure'){assert.equal(a.status,'failed');assert.equal(a.artifact,null);continue;}
    if(scenario==='expired'){
      assert.equal(a.decision,'needs_recheck');
      assert.equal((await call(review,{version:a.version,decision:'complete'},409)).error,'EXPIRED'); continue;
    }
    assert.equal((await call('/runs',spec(b),409)).error,'PENDING_REVIEW');
    await call(review,{version:a.version,decision:'reject',reason:'  '},400);
    const denied=await call(review,{version:a.version,decision:'reject',reason:'补充测试证据'});
    assert.equal(denied.decision,'rejected');assert.equal(denied.artifact.digest,a.artifact.digest);
    assert.equal((await call(review,{version:a.version,decision:'progress'},409)).error,'REVIEWED');
  }
  const newer=await call('/bindings',{...input,goal:'修改协议'});
  assert.equal(newer.revision,b.revision+1);
  const conflict=await call('/runs',spec(b),409);
  assert.deepEqual(conflict.details.changed,['goal']);assert.equal(conflict.error,'STALE_REVISION');
});
test('V2-05 · 审核与应用分开，准备、失败、重试和回执唯一，篡改回执被拒',async t=>{
  const {call,b,finish}=await setup(t),r=await call('/runs',spec(b)),row=await finish(r.id);
  const path='/runs/'+row.id+'/reviews',body={version:row.version,decision:'complete',note:'确认交付'};
  const decided=await call(path,body),a=decided.application;
  assert.equal(decided.decision,'accepted');assert.equal(a.status,'pending');assert.equal(a.attemptedAt,null);
  assert.equal((await call(path,body)).application.id,a.id);
  const apply='/applications/'+a.id,receipt={status:'applied',marker:a.id,version:row.version};
  assert.equal((await call(apply+'/ack',receipt,409)).error,'NO_INTENT');
  const prepare={generation:row.generation,version:row.version,digest:row.digest};
  await call(apply+'/prepare',{...prepare,digest:'bad'},409);
  await call(apply+'/prepare',prepare);
  await call(apply+'/ack',{...receipt,marker:'bad'},409);
  assert.equal((await call(apply+'/prepare',prepare,409)).error,'RECHECK');
  const failed=await call(apply+'/ack',{version:row.version,status:'failed',reason:'空间不足'});
  assert.equal(failed.application.status,'failed');assert.equal(failed.application.attemptedAt,null);
  await call(apply+'/prepare',prepare);
  const ok=await call(apply+'/ack',{...receipt,undone:true});
  assert.match(ok.application.settledNote,/撤销/);
  assert.deepEqual(await call(apply+'/ack',receipt),ok);
});
test('V2-04 · 服务退出和重开使用真实库，保留旧事件，禁止中断未核对就重派',async t=>{
  const {call,dir,b,advance,stop,owner,server}=await setup(t);
  const row=await call('/runs',spec(b,'delay'));
  advance(500);
  const port=server.address().port;
  await stop();
  const restart=await start({dir,manualClock:true},port);
  t.after(()=>restart.stop());
  const again=(path,body,expected)=>restart.call(path,body,expected,{headers:{'x-jiepai-owner':owner}});
  const url='/runs/'+row.id;
  try{
    assert.equal((await again(url)).status,'interrupted');
    assert.equal((await again('/runs',spec(b),409)).error,'BUSY');
    assert.equal((await again(url+'/actions',{action:'reconcile'})).status,'queued');
    restart.server.runtime.advance(Date.now()+500);
    restart.server.runtime.advance(Date.now()+35000);
    assert.equal((await again(url)).status,'succeeded');
    const history=await again('/events?runId='+row.id);
    assert.ok(history.items.some(x=>x.type==='interrupted'));
    assert.equal(history.items.filter(x=>x.type==='artifact').length,1);
  } finally {await restart.stop();}
});
test('V2-06 · 关闭模拟后无法创建作业，真实开关不会代替模拟开关',async t=>{
  const {call,b}=await setup(t,{env:{...env,JIEPAI_SIMULATE:'0',JIEPAI_REAL:'1'}});
  assert.equal((await call('/runs',spec(b),403)).error,'SIMULATION_OFF');
});
test('V2-01 · 影响计划的消息同步总设计师，普通私聊隔离、去重、按工作区代次区分',async t=>{
  const {call,s,query}=await setup(t);
  const msg={...s,id:randomUUID(),channel:'delta',taskId:'b',text:'测试超时怎么办',impact:false};
  const sent=await call('/messages',msg);
  assert.deepEqual(await call('/messages',msg),sent);
  await call('/messages',{...msg,id:randomUUID(),text:'改为重连五次',impact:true});
  const alpha=await call('/messages'+query+'&channel=alpha');
  assert.equal(alpha.items.length,1);assert.equal(alpha.items[0].channel,'delta');
  assert.equal((await call('/messages'+query+'&channel=delta')).items.length,2);
  assert.equal((await call('/messages'+query.replace(s.generation,randomUUID())+'&channel=delta')).items.length,0);
});
test('V2-06 · V1 实际迁移先备份，保留快照与绑定，旧结构仍可脱机备份',t=>{
  const dir=tmp(t),actor={owner:hash(randomUUID()),source:'http://127.0.0.1:1'};
  const older=openDatabase({dir,list:migrations.slice(0,1)});
  const body=delegation();
  const before=bind({store:older,actor,body});older.close();
  const read=openDatabase({dir,upgrade:false});
  assert.equal(read.version,1);assert.equal(verifyBackup(read.backup().file),1);read.close();
  const current=openDatabase({dir});
  try{
    assert.ok(fs.existsSync(current.preMigration.file));
    assert.equal(verifyBackup(current.preMigration.file),1);assert.ok(current.version>=2);
    assert.deepEqual(bind({store:current,actor,body}),before);
  }finally{current.close();}
  assert.ok(fs.existsSync(path.join(dir,'runtime.sqlite')));
});
