'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const {once}=require('node:events');
const net=require('node:net');
const {tmp,storeFixture,env,delegation}=require('../../qa/lab.cjs');
const {ready}=require('../../qa/ui-agent.cjs');
const {setup}=require('../../qa/cli-workflow.cjs');
const {hash}=require('../../agent/database.cjs');
const L=require('../../agent/coordinator.cjs');
const watch=require('../../agent/watchdog.cjs');
const cap=require('../../agent/capacity.cjs');
const actor={owner:hash('lab'),source:'http://127.0.0.1:17943'};
test('V8-05 · 原实例和备用实例竞争同一代次，失效持有者不能发起派工、续期或写入',t=>{
  const store=storeFixture(t),at=Date.now(),key='x';
  const write=store.write;
  L.recover(store,at);
  const first=write(()=>L.acquire(store,key,at));
  assert.equal(first.epoch,1);
  const old=write(()=>L.heartbeat(store,key,first,at+10001));
  assert.equal(old.epoch,1);
  assert.throws(()=>L.verify(store,key,old,at+40000),e=>e.code==='LEADER_EPOCH');
  const opts={expected:1,line:'backup'};
  assert.throws(()=>write(()=>L.claim(store,key,opts,at+40000)),/调度权/);
  const refreshed=write(()=>L.acquire(store,key,at+40000));
  assert.equal(refreshed.line,'primary');assert.equal(refreshed.epoch,2);
  assert.throws(()=>write(()=>L.heartbeat(store,key,first,at+40001)),/调度权/);
  const hold=write(()=>L.stop(store,key,refreshed,'人工接管',at+40002));
  assert.equal(write(()=>L.acquire(store,key,at+600000)),null);
  const candidates=['backup','primary'].map(line=>{
    try{return write(()=>L.claim(store,key,{expected:hold.epoch,line,explicit:true},at+40003));}
    catch(e){assert.equal(e.code,'LEADER_EPOCH');return null;}
  }).filter(Boolean);
  assert.equal(candidates.length,1);
  const master=candidates[0];assert.equal(master.line,'backup');
  const dispatch=ticket=>write(()=>cap.reserveMock({actor,store,leadTicket:ticket,clock:at+40005},key,randomUUID(),'gamma','b',2));
  assert.throws(()=>dispatch(first),/调度权/);
  assert.throws(()=>dispatch(refreshed),/调度权/);
  const row=dispatch(master);
  assert.equal(row.state,'held');
  L.recover(store,at+41000);
  assert.throws(()=>L.verify(store,key,master,at+41000),/调度权/);
  const reloaded=write(()=>L.acquire(store,key,at+43000));
  assert.ok(reloaded.epoch>master.epoch);
  assert.deepEqual(L.handover(store.db,key).active.map(x=>x.work),[row.id]);
});
test('V8-05 · 模拟时钟累计故障，优先重开原实例，再启用备用，连续失败最终停止',t=>{
  const store=storeFixture(t);L.initialize(store);
  let now=Date.now();
  for(const [count,line] of ['primary','primary','backup','backup'].entries()){
    const holder=store.write(()=>L.acquire(store,'a',now));assert.equal(holder.line,line);
    const state=store.write(()=>L.stop(store,'a',holder,'合成故障',now+1,true,10));
    assert.equal(state.failures,count+1);
    assert.equal(store.write(()=>L.acquire(store,'a',now+500)),null);
    if(count<3){assert.equal(state.cooldown,now+11+1000*2**count);now=state.cooldown;}
    else assert.equal(state.state,'held');
  }
  assert.equal(store.write(()=>L.acquire(store,'a',now+86400000)),null);
});
test('V8-05 · 看门狗重启窗口与冷却上限、退出不明、手动停止和不可恢复错误',()=>{
  let r={desired:'run',failures:[],phase:'online',pid:123},now=100;
  for(const ms of [2000,4000,8000]){
    r={...r,...watch.plan(r,{confirmed:true},now,64)};
    assert.equal(r.cooldown,now+ms+64);now=r.cooldown;
  }
  assert.equal(watch.plan(r,{confirmed:true},now).desired,'hold');
  assert.equal(watch.plan(r,{confirmed:true},now+610000).phase,'cooling');
  assert.equal(watch.plan({...r,desired:'stop'},{confirmed:true},now).phase,'stopped');
  assert.equal(watch.plan(r,{confirmed:true,fatal:true},now).phase,'held');
  const uncertain=watch.plan(r,{confirmed:false},now);assert.equal(uncertain.phase,'uncertain');
  assert.equal(uncertain.desired,'hold');
});
async function until(read,fn,limit=12000){
  const deadline=Date.now()+limit;
  let s;
  do{s=read();if(fn(s))return s;await sleep(60);}while(Date.now()<deadline);
  throw Error('等待服务状态超时 '+s.phase+' · '+s.note);
}
async function port(){
  const s=net.createServer();s.listen(0,'127.0.0.1');await once(s,'listening');
  const n=s.address().port;await new Promise(resolve=>s.close(resolve));return n===17641?port():n;
}
test('V8-05 · 实际子服务退出后限次重开，跨进程保留原运行和额度，手动停机后持久静默',{timeout:30000},async t=>{
  const dir=tmp(t),p=await port(),origin='http://127.0.0.1:'+p;
  const created=[];
  const settings={dir,env:{...process.env,...env,JIEPAI_PORT:String(p),JIEPAI_ENGINE_CONFIG:'',JIEPAI_EXEC_CONFIG:''},onChild:cp=>created.push(cp)};
  let monitor=watch.launch(settings);
  const read=()=>watch.view(dir);
  const id=randomUUID();
  async function session(){
    const page=await (await fetch(origin+'/')).text();
    const nonce=page.match(/name="jiepai-runtime" content="([^"]+)"/)[1];
    return async(path,body)=>{
      const r=await fetch(origin+'/api/agent'+path,{method:body?'POST':'GET',headers:{origin,'x-jiepai-owner':id,
        'x-jiepai-client':nonce,'content-type':'application/json',connection:'close'},body:JSON.stringify(body)});
      const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;
    };
  }
  try{
    const a=await until(read,r=>r.phase==='online');
    assert.ok(a.alive);
    const api=await session(),input=delegation(origin,ready());
    const b=await api('/bindings',input);
    const run=await api('/runs',{requestId:randomUUID(),bindingId:b.bindingId,expectedRevision:b.revision,
      member:'gamma',mode:'stage',executor:'mock',scenario:'delay'});
    await sleep(800);
    assert.equal((await api('/runs/'+run.id)).status,'running');
    assert.throws(()=>watch.launch(settings),/locked|busy/i);
    created[0].kill('SIGKILL');
    const paused=await until(read,r=>r.phase==='cooling');
    assert.ok(paused.cooldown>paused.last_at);
    const b2=await until(read,r=>r.phase==='online');
    assert.notEqual(b2.session,a.session);assert.equal(created.length,2);
    const again=await session();
    assert.equal((await again('/runs/'+run.id)).status,'interrupted');
    const q=new URLSearchParams({instance:input.instance,generation:input.generation,projectId:input.projectId});
    const data=await again('/supervision?'+q);
    assert.equal(data.processes.length,1);assert.equal(data.processes[0].status,'interrupted');
    assert.equal(data.watch.restarts,1);
    assert.equal((await again('/capacity?'+q)).pools[0].active,1);
    watch.control(dir,'stop');await monitor.finished;
    assert.equal(read().desired,'stop');assert.equal(read().alive,false);
    assert.throws(()=>watch.launch(settings),/resume/);
    assert.equal(created.length,2);
    monitor=watch.launch({...settings,resume:true});
    await until(read,r=>r.phase==='online');assert.equal(created.length,3);
    const restored=await session();
    assert.equal((await restored('/runs/'+run.id)).status,'interrupted');
    await restored('/runs/'+run.id+'/actions',{action:'cancel'});
    assert.equal((await restored('/capacity?'+q)).pools[0].active,0);
  }finally{monitor.stop();await monitor.finished;}
});
test('V8-05 · 看门狗核对受管的真实替身进程、磁盘副本与活动时间，不因无新文字重派',async t=>{
  const a=await setup(t,'slow'),r=await a.call('/runs',(await a.prepare()).body);
  const read=()=>a.call('/supervision'+a.query);
  let snapshot;
  for(let i=0;i<45;i++){
    snapshot=(await read()).processes[0];
    if(snapshot?.alive)break;
    await sleep(80);
  }
  assert.ok(snapshot?.alive);assert.ok(snapshot.managed);
  assert.ok(snapshot.evidence.matches);assert.equal(snapshot.work,r.id);
  assert.ok(snapshot.last);
  await a.call('/runs/'+r.id+'/actions',{action:'cancel'});
  await require('../../qa/cli-workflow.cjs').wait(a.call,r.id);
  assert.equal((await read()).processes.length,0);
});
