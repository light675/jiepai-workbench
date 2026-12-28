'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const Peer=require('../../agent/crew-peer.cjs'),W=require('../../agent/direct-work.cjs'),{tmp,clean}=require('../../qa/lab.cjs');
test('网络退避只重试只读或明确未发送的请求，取消和不确定写入均不重放',async t=>{
  const waits=[];
  t.mock.method(require('node:timers/promises'),'setTimeout',async ms=>{waits.push(ms);});
  let n=0;
  const run=(workDir,safeReconnect)=>Peer.freeAttempt({resource:{channel:'codex'},signal:new AbortController().signal,
    deadline:Date.now()+60000,current:()=>true,workDir},async()=>{n++;return {error:'OFFLINE',safeReconnect};});
  await run('demo',false);assert.equal(n,1);
  await run('demo',true);assert.equal(n,4);assert.deepEqual(waits,[1500,4500]);
  await run(undefined,false);assert.equal(n,7);
});
test('只有工程免费模型的启动前临时限流能退避一次，等待期间重验连接和目录',async t=>{
  const state=tmp(),cwd=path.join(state,'demo');
  const before={root:process.env.JIEPAI_CREW_ROOT,work:process.env.JIEPAI_CREW_WORK};
  t.after(()=>{
    for(const [k,v] of [['JIEPAI_CREW_ROOT',before.root],['JIEPAI_CREW_WORK',before.work]]){
      if(v===undefined)delete process.env[k];else process.env[k]=v;
    }
    clean(state);
  });
  fs.mkdirSync(cwd);
  process.env.JIEPAI_CREW_ROOT=state;process.env.JIEPAI_CREW_WORK='1';
  let waits=0,valid=true,starts=0;
  const pause=t.mock.method(require('node:timers/promises'),'setTimeout',async ms=>{waits++;assert.equal(ms,15000);});
  const run=async(rate,free=true)=>{
    starts=0;waits=0;
    const model=free?'opencode/demo-free':'vendor/demo',terms=free?'free':'paid';
    const tool={id:'primary',type:'opencode',timeout:60,resource:{channel:'opencode',model:'@role',terms:'role'}};
    const check={version:'test',catalog:[model]};
    const opts={tools:[tool],details:new Map([[tool.id,check]]),state,
      driver:{start(o){assert.equal(o.resource.model,model);starts++;return {done:Promise.resolve({error:'QUOTA',rateLimitedBeforeStart:rate})};}}};
    const work={base:'demo',parts:[],scope:'1'.repeat(64),identity:W.identity(cwd)};
    return Peer.runText(opts,{adapter:tool.id,model,terms,cents:null,work,expires:Date.now()+90000},new AbortController().signal,80000,{current:()=>valid});
  };
  assert.equal((await run(true)).error,'QUOTA');assert.deepEqual([starts,waits],[2,1]);
  assert.equal((await run(false)).error,'QUOTA');assert.deepEqual([starts,waits],[1,0]);
  assert.equal((await run(true,false)).error,'QUOTA');assert.deepEqual([starts,waits],[1,0]);
  pause.mock.mockImplementation(async()=>{valid=false;});
  assert.equal((await run(true)).error,'CANCELLED');assert.equal(starts,1);
  valid=true;
  pause.mock.mockImplementation(async()=>{fs.renameSync(cwd,cwd+'-old');fs.mkdirSync(cwd);});
  await assert.rejects(run(true),e=>e.reason==='WORKSPACE');assert.equal(starts,1);
});
