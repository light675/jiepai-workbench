'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path');
const {start,tmp}=require('../../qa/lab.cjs');
const {build,connect}=require('../../qa/coop.cjs');
const {project}=require('../../qa/node-tasks.cjs');
const {openDatabase,restore,migrations}=require('../../agent/database.cjs');
async function restart(a,dir,fn){
  const b=await start({dir,manualClock:true},Number(new URL(a.origin).port));
  const call=(url,body,status=200,options)=>b.call(url,body,status,{headers:{'x-jiepai-owner':a.owner,...options?.headers}});
  try{assert.equal(b.server.runtime.health().ready,true);await fn(await connect({...b,call},a.w,a.s));}
  finally{await b.stop();}
}
test('AT-05/15/19 · 异地恢复时旧席位和所有待派任务冻结，整项目恢复不能重玩，原服务正常重启不受影响',async t=>{
  const a=await build(t);await a.sync();
  const seat=await a.seat('gamma');
  await a.order('b',{method:'claim'});await a.pulse();await a.order('srv');
  assert.equal((await a.get('b')).state,'claimable');assert.equal((await a.get('srv')).state,'queued');
  const dir=path.join(tmp(t),'recovered');
  await a.stop();
  const db=openDatabase({dir:a.dir});
  try{restore(db.backup().file,dir);}finally{db.close();}
  for(let i=0;i<2;i++)await restart(a,dir,async b=>{
    const h=await b.call('/health');
    assert.equal(!!h.accessReset,i===0);
    assert.equal((await b.list()).control,i?'open':'stopped');
    await b.call('/orders'+b.query,undefined,401,seat);
    await b.call('/controls',{...a.s,mode:'open'});await b.pulse();b.advance(120000);
    for(const id of ['b','srv']){
      const v=await b.get(id);assert.equal(v.state,'held');assert.equal(v.runId,null);
    }
    if(i){
      await b.action(await b.get('srv'),'resume');await b.pulse();
      assert.ok((await b.get('srv')).runId);assert.equal((await b.get('b')).runId,null);
    }
  });
  await restart(a,a.dir,async b=>{
    const h=await b.call('/health');assert.equal(h.accessReset,undefined);
    await b.call('/orders'+b.query,undefined,200,seat);
    assert.equal((await b.get('b')).state,'claimable');assert.equal((await b.get('srv')).state,'queued');
  });
});
test('AT-14/15 · WSS 运行库恢复不能沿用旧设备和项目权限，原运行中的本机主控及配对保持不变',async t=>{
  const app=await project(t),d=await app.device('示例本机节点'),src=app.store();
  const dest=path.join(tmp(t),'moved');
  await app.invite();
  const counts=db=>['devices WHERE status=\'paired\'','node_access WHERE revoked IS NULL','node_invitations WHERE state=\'waiting\'',
    'device_keys WHERE retired IS NULL'].map(q=>db.prepare('SELECT COUNT(*) n FROM '+q).get().n);
  assert.deepEqual(counts(src.db),[1,1,1,1]);
  restore(src.backup().file,dest);
  const b=await start({dir:dest,manualClock:true});
  try{assert.equal(b.server.runtime.health().accessReset,true);}finally{await b.stop();}
  const checked=openDatabase({dir:dest});
  try{
    assert.deepEqual(counts(checked.db),[0,0,0,0]);
    assert.equal(checked.db.prepare("SELECT count(*) n FROM automation_audit WHERE kind='access_retired'").get().n,1);
    assert.equal(checked.db.prepare('SELECT status FROM devices WHERE id=?').get(d.id).status,'revoked');
  }finally{checked.close();}
  assert.deepEqual(counts(src.db),[1,1,1,1]);
});
test('V10 · V9 运行库首次启用主控标识时原始表数据可读，旧临时席位不在新身份下继续生效',async t=>{
  const dir=tmp(t),db=openDatabase({dir,list:migrations.slice(0,9)});
  let proof;
  try{
    db.db.prepare('INSERT INTO seat_grants VALUES(?,?,?,?,?,?,?,?,?,?)').run('seat','scope','author','origin','gamma',0,'synthetic',Date.now()+60000,null,Date.now());
    proof=db.backup().sha256;
  }finally{db.close();}
  const b=await start({dir,manualClock:true});
  try{assert.equal(b.server.runtime.health().accessReset,true);}finally{await b.stop();}
  const check=openDatabase({dir});
  try{
    assert.equal(check.version,migrations.length);assert.ok(check.db.prepare('SELECT revoked_at FROM seat_grants').get().revoked_at);
    assert.ok(proof);
  }finally{check.close();}
});
