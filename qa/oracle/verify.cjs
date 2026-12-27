'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {client}=require('../../ops/oracle/client.cjs');
const {open,read}=require('../../ops/oracle/tunnel.cjs');
const {pairLocal,context}=require('../../ops/oracle/enroll.cjs');
const [op,dir,lab,engine]=process.argv.slice(2);
async function main(){
  const named=op==='roles'?'roles-scope.json':op==='winapp'?'smoke-scope.json':['suspend','check-suspend','free','cleanup-free'].includes(op)?'free-scope.json':'scope.json';
  const profile=read(dir),c=client(profile.ca),s=context(path.join(lab,named));
  const config=path.join(dir,'device/active.json');
  const nw=require(path.join(engine,'agent/node-worker.cjs'));
  const {keys,cfg}=nw.readOptions(config);
  const fp=require(path.join(engine,'agent/node-wire.cjs')).fingerprint(keys.publicKey);
  assert.equal(cfg.roots.length,0);assert.equal(cfg.adapters.length,0);assert.equal(cfg.terminal,null);
  const input=[];for await(const part of process.stdin)input.push(part);
  const link=await open(profile,undefined,c);
  let peer;
  const list=async()=>(await c.api('/nodes?'+new URLSearchParams(s))).items;
  const until=async(fn,ms=13000)=>{
    const end=Date.now()+ms;
    while(Date.now()<end){
      const hit=await fn();
      if(hit)return hit;
      await new Promise(done=>setTimeout(done,200));
    }
    throw Error('POLL');
  };
  try{
    await c.login(Buffer.concat(input).toString());input.forEach(b=>b.fill(0));
    const health=await c.api('/health');
    assert.equal(health.hub,true);assert.equal(health.ready,true);
    if(op==='pair'){
      assert.ok(!(await list()).find(n=>n.id===keys.id));
      const ok=await pairLocal(c,s,engine,config,keys.id,fp);
      assert.equal(ok.status,'paired');
    }
    if(['pair','health','winapp'].includes(op)){
      peer=await nw.start(config);
      await until(async()=>peer.online()&&(await list()).some(n=>n.live&&n.id===keys.id&&n.fingerprint===fp));
    }
    const devices=await list();
    const linux=devices.find(d=>d.os==='linux'&&d.live);
    assert.ok(linux);
    const report={op,version:health.version,devices:devices.map(d=>({name:d.name,os:d.os,paired:d.status==='paired',online:d.live,terminal:d.capabilities.terminal,roots:d.capabilities.roots.length,granted:d.access.active}))};
    if(!['pair','health'].includes(op))report.work=await require('./jobs.cjs')({op,dir,lab,engine,c,s,linux,keys,cfg,peer,profile,until,list});
    report.passed=true;
    console.log(JSON.stringify(report,null,2));
  }finally{
    peer?.close();
    try{await c.logout();}finally{await link.close();}
  }
}
main().catch(e=>{
  const at=String(e.stack).split('\n').filter(l=>/^\s*at /.test(l)).slice(0,3);
  console.error('verify',e.code||'CHECK',e.status||'',at.join(' '));process.exitCode=1;
});
