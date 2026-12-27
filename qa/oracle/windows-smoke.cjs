'use strict';
const path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {smoke}=require('../../ops/oracle/windows-test.cjs');
const {client,refs}=require('../hosting.cjs'),{transfer,connect}=require('../coop.cjs');
const {ORIGIN}=require('../../ops/oracle/client.cjs');
module.exports=async function winapp({profile,c,keys,peer,lab,s}){
  const w=transfer(),p=w.projects[0];
  p.name='部署验收 · Windows 隔离样例';w.selected=p.id=s.projectId;
  p.tasks.find(t=>t.id==='b').title='验证内置 Windows 控件';
  const a=client(await connect({origin:ORIGIN,call:(route,b)=>c.api(route,b)},w,s));
  let host=await a.get();
  if(host.status==='personal')host=await a.prepare();
  if(host.status==='prepared')host=await a.activate(host);
  assert.equal(host.status,'active');assert.equal(host.project.name,p.name);
  const route='/nodes/windows-test',taskId='b';
  const plan=await a.get(route);
  assert.ok(plan.enabled&&plan.device===keys.id);
  const guard={...s,...refs(host),taskId,device:keys.id,program:plan.program,requestId:randomUUID(),
    permit:require('node:crypto').randomBytes(32).toString('hex'),confirmed:true};
  await assert.rejects(c.api(route,{...guard,programPath:'invalid'}),{status:400});
  await assert.rejects(c.api(route,{...guard,confirmed:false}),{status:400});
  await assert.rejects(c.api(route,{...guard,taskId:'absent'}),{code:'WINDOWS_TASK'});
  assert.equal((await a.get(route)).history.length,plan.history.length);
  const steps=[];
  const report=await smoke({profile,c,keys,peer,engine:path.resolve(__dirname,'../..'),
    folder:path.join(lab,'smoke'),scope:s,host,taskId,observe:step=>steps.push(step)});
  assert.deepEqual(steps,['connected','closed']);
  assert.equal(report.passed,true);assert.equal(report.checks,6);
  const record=(await a.get(route)).history.filter(r=>r.requestId===report.requestId);
  assert.deepEqual(record.map(r=>r.kind),['windows-result','windows-request']);
  assert.equal(record[0].proof,report.proof);
  assert.equal(record[0].digest,host.digest);
  assert.equal(record[0].revision,host.revision);
  await assert.rejects(c.api(route,{...guard,requestId:report.requestId}),{code:'WINDOWS_REPLAY'});
  assert.deepEqual((await a.get()).project,host.project);
  return {...report,steps,denied:4,hostUnchanged:true,program:plan.program};
};
