'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {tmp}=require('../../qa/lab.cjs'),{labHub}=require('../../qa/hub.cjs');
const W=require('../../agent/node-wire.cjs'),P=require('../../agent/windows-checks.cjs');
const T=require('../../ops/oracle/windows-test.cjs');
function post(port,body,route='/v1/smoke'){
  return new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port,path:route,method:'POST',agent:false,
      headers:{host:'127.0.0.1:17648','Content-Type':'application/json'}},res=>{
      const chunks=[];res.on('data',b=>chunks.push(b));
      res.on('end',()=>resolve({status:res.statusCode,data:Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error',reject);req.end(JSON.stringify(body));
  });
}
test('Windows · 关闭时不接收请求，临时监听只接受一次当前任务的认证挑战',async t=>{
  const keys=W.identity(),permit=W.random(),binding=W.random(),challenge=W.random(),stop=new AbortController();
  let calls=0;
  const local=await T.arm({permit,binding,keys,protocol:P,signal:stop.signal,execute:async()=>{calls++;return true;}});
  t.after(()=>local.close());
  const msg={binding,challenge,mac:P.mac(permit,binding,challenge)};
  for(const bad of [{...msg,command:'ignored'},{...msg,challenge:W.random()},{...msg,binding:W.random()},
    {...msg,mac:W.random()},{...msg,mac:[]},null]){
    assert.equal((await post(local.port,bad)).status,403);
  }
  assert.equal(calls,0);
  const pair=await Promise.all([post(local.port,msg),post(local.port,msg)]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,403]);
  assert.equal(calls,1);
  const signed=JSON.parse(pair.find(r=>r.status===200).data);
  assert.equal(P.verify(keys.publicKey,binding,challenge,signed).checks,6);
  assert.throws(()=>P.verify(keys.publicKey,binding,W.random(),signed));
  assert.throws(()=>P.verify(W.identity().publicKey,binding,challenge,signed));
  assert.throws(()=>P.verify(keys.publicKey,binding,challenge,{...signed,elapsed:10001}));
  assert.throws(()=>P.verify(keys.publicKey,binding,challenge,{...signed,args:[]}));
  stop.abort();await local.close();await assert.rejects(post(local.port,msg));
});
test('Windows · 换项目、任务、设备、程序或修订后认证失效',()=>{
  const spec={instance:randomUUID(),generation:randomUUID(),projectId:'p',hostId:randomUUID(),expectedRevision:2,
    digest:W.random(),taskId:'t',device:randomUUID(),program:W.random(),requestId:randomUUID()};
  const original=P.context(spec);
  for(const key of Object.keys(spec))assert.notEqual(P.context({...spec,[key]:'other'}),original);
});
test('Windows · 主控按需读取独立许可，停发、过期、额外参数、其他设备、撤销或无托管均不能触发测试',async t=>{
  const file=path.join(tmp(t),'windows-test.json');
  const a=await labHub(t,{dispatch:true,windowsPolicy:file});await a.login();
  const route='/nodes/windows-test',d=await a.add();
  const plan={device:d.current.id,fingerprint:d.current.fingerprint,program:W.random(),expires:Date.now()+180000};
  const body={confirmed:true,permit:W.random(),requestId:randomUUID(),device:plan.device,program:plan.program,
    hostId:randomUUID(),expectedRevision:1,digest:W.random(),taskId:'test'};
  assert.equal((await a.get(route)).enabled,false);
  await a.post(route,body,403);
  const write=p=>fs.writeFileSync(file,JSON.stringify(p),{mode:0o600});
  write({...plan,expires:Date.now()-2000});assert.equal(P.policy(file),null);
  write({...plan,port:100});assert.equal(P.policy(file),null);
  write(plan);
  assert.equal((await a.get(route)).enabled,true);
  for(const k of ['args','shell','host','port','url','programPath'])await a.post(route,{...body,[k]:'invalid'},400);
  await a.post(route,{...body,confirmed:false},400);
  await a.post(route,{...body,program:W.random()},403);
  await a.post(route,{...body,device:randomUUID()},403);
  await a.post(route,body,process.platform==='win32'?409:403);
  await a.act(d.current,'revoke');
  await a.post(route,body,409);
  assert.equal((await a.get(route)).history.length,0);
});
