'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {configFixture,fixture,codeText,file}=require('../../qa/real-lab.cjs');
const {register,wait}=require('../../qa/cli-workflow.cjs');
const {service}=require('../../qa/lab.cjs');
const {argsFor,info,prompt}=require('../../agent/cli.cjs');
const {makeCopy,collect,inspect}=require('../../agent/workbox.cjs');
const {tmp}=require('../../qa/lab.cjs');
const {randomUUID}=require('node:crypto');
const {validate,resource}=require('../../agent/permit.cjs');

async function local(t,mode,scenario='codex-patch'){
  const f=configFixture(t,scenario);
  f.policy.resources[0].mode=mode;
  fs.writeFileSync(f.policyFile,JSON.stringify(f.policy));
  const app=await service(t,{env:f.env,driver:f.driver});
  return {...app,...f,...await register(app,f,'codex')};
}
test('V10-X1 · Codex 修改副本沿用只读临时进程，要求逐文件签发、禁止付费替代及自定义端点',t=>{
  const read=fixture(),write={...read,mode:'patch'},policy=configFixture(t).policy;
  assert.deepEqual(info.codex.modes,['read','patch']);
  assert.deepEqual(argsFor(write),argsFor(read));
  assert.equal(argsFor(write)[argsFor(write).indexOf('--sandbox')+1],'read-only');
  for(const key of ['--no-subagents','--ephemeral','shell_tool'])assert.ok(argsFor(write).includes(key));
  for(const change of [{terms:'free'},{terms:'paid'},{endpoint:'https://example.invalid'},{mode:'write'}])
    assert.throws(()=>resource({...write,...change}));
  assert.throws(()=>validate({...policy,write:[],resources:[write]}));
  assert.equal(validate({...policy,resources:[write]}).resources[0].mode,'patch');
});
test('V10-X2 · 单字替换需引用原文上下文，短引文拒绝后可独立提交完整证据',t=>{
  const {root}=configFixture(t),snapshot=inspect(root,[file]);
  const box=makeCopy(tmp(t),randomUUID(),snapshot);
  const input=prompt({goal:'仅替换数字',context:{},acceptance:[]},snapshot,[file]);
  assert.match(input,/shorter than 3 characters.+surrounding original statement/);
  const result={summary:'数字修改',file,evidence:'1',edits:[{file,before:'1',after:'3'}]};
  assert.throws(()=>collect(box,snapshot,result,[file]),e=>e.code==='PROOF_LENGTH');
  assert.equal(fs.readFileSync(path.join(box.work,file),'utf8'),codeText);
  const diff=collect(box,snapshot,{...result,evidence:'return 1;'},[file]);
  assert.equal(diff.patches.length,1);
  assert.equal(fs.readFileSync(path.join(box.work,file),'utf8'),codeText.replace('1','3'));
  assert.equal(fs.readFileSync(path.join(root,file),'utf8'),codeText);
});
test('V10-X1 · 只读授权无法通过页面参数加写权限，拒绝模型越权修改',async t=>{
  const w=await local(t,'read');
  const p=await w.prepare();
  assert.equal((await w.preview({...p.values,write:[file]},403)).error,'FILE_DENIED');
  const run=await w.call('/runs',p.body);
  const done=await wait(w.call,run.id);
  assert.equal(done.status,'failed');
  assert.equal(fs.readFileSync(path.join(w.root,file),'utf8'),codeText);
  assert.equal(fs.readFileSync(path.join(w.dir,done.local.workspace,file),'utf8'),codeText);
});
test('V10-X1 · 修改授权绑定预览、初始文本和文件清单，替身补丁仅落在一次性副本',async t=>{
  const w=await local(t,'patch');
  const {values,view,body}=await w.prepare();
  assert.deepEqual(view.plan.write,[file]);
  assert.equal(view.plan.channel,'codex');
  assert.equal(view.plan.mode,'patch');
  assert.equal(view.plan.terms,'subscription');
  for(const write of [[],['other.cjs'],[file,file]])assert.equal((await w.preview({...values,write},403)).error,'FILE_DENIED');
  await w.call('/runs',{...body,confirmed:false},400);
  await w.call('/runs',{...body,proof:'invalid'},409);
  const one=await w.call('/runs',body);
  const done=await wait(w.call,one.id);
  assert.equal(done.status,'succeeded',done.reason);
  assert.ok(done.simulated&&!done.artifact.verifiedCode);
  assert.equal(done.decision,'pending');
  assert.equal(done.artifact.diff.patches[0].before,'return 1;');
  assert.equal(done.artifact.diff.patches[0].after,'return 3;');
  assert.equal(fs.readFileSync(path.join(w.root,file),'utf8'),codeText);
  assert.equal(fs.readFileSync(path.join(w.dir,done.local.workspace,file),'utf8'),codeText.replace('1','3'));
});
test('V10-X1 · 刷新基准或收回授权后拒绝使用旧 Codex 修改预览',async t=>{
  const w=await local(t,'patch');
  const {body}=await w.prepare();
  fs.appendFileSync(path.join(w.root,file),'\n');
  assert.equal((await w.call('/runs',body,409)).error,'BASE_CHANGED');
  const fresh=await w.prepare();
  await w.call('/execution/revoke',w.s);
  await w.call('/runs',fresh.body,403);
  assert.equal((await w.call('/runs'+w.query)).records.length,0);
});
