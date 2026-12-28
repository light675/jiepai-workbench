'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {getEventListeners}=require('node:events');
const {tmp}=require('../../qa/lab.cjs'),{fixture}=require('../../qa/real-lab.cjs');
const CLI=require('../../agent/cli.cjs'),{authorized}=require('../../agent/worker-tools.cjs');

// Keep the real worker catalog, selection and role lifecycle. Only the CLI
// driver is replaced, so the tests never access installed tools or accounts.
function lab(t){
  const probes=[],opened=[],pulses=[];
  const expires=Date.now()+60000;
  const adapters=['codex','agy'].map(type=>{
    const resource={...fixture(type),mode:'read',terms:'subscription',model:'@role',binaryHash:'a'.repeat(64)};
    return {id:type,type,name:type,resource,timeout:resource.timeoutSec,grade:'B'};
  });
  t.mock.method(CLI,'cli',()=>({
    probe(resource,dir,signal){
      const {promise,resolve,reject}=Promise.withResolvers();
      probes.push({id:resource.id,signal,reject,finish:()=>resolve({version:'1',catalog:['model-a','model-b']})});
      return promise;
    },
    terminal({resource,signal,dir}){
      opened.push({model:resource.model,signal,dir});
      return {done:Promise.resolve(0)};
    }
  }));
  const tools=authorized({state:tmp(t),origin:'https://worker.invalid',name:'worker',roots:[],adapters,expires,parallel:1});
  const chat=(signal,model='model-a',adapter='codex')=>tools.chat(
    {adapter,model,terms:'subscription',cents:null,expires},signal,10000,{terminal:{},onProbe:()=>pulses.push(model)});
  return {tools,chat,probes,opened,pulses};
}
test('工作端 · 同一工具的角色共用冷启动探测，分别选择模型并启动独立终端',async t=>{
  const {chat,probes,opened,pulses}=lab(t);
  const roles=Array.from({length:7},()=>new AbortController());
  const pending=roles.map((c,i)=>chat(c.signal,i%2?'model-a':'model-b'));
  assert.equal(probes.length,1);
  const stopped=assert.rejects(pending[0],{name:'AbortError'});
  roles[0].abort();await stopped;
  assert.equal(probes[0].signal.aborted,false);
  probes[0].finish();
  await Promise.all(pending.slice(1));
  assert.equal(opened.length,6);
  assert.equal(new Set(opened.map(x=>x.dir)).size,6);
  assert.equal(pulses.length,6);
  for(const [i,c] of roles.entries()){
    assert.equal(opened.find(x=>x.signal===c.signal)?.model,!i?undefined:i%2?'model-a':'model-b');
    assert.equal(getEventListeners(c.signal,'abort').length,0);
  }
  await chat(new AbortController().signal);
  assert.equal(probes.length,1);
  assert.equal(opened.length,7);
});
test('工作端 · 全员取消才取消探测，迟到的旧结果不影响接替批次',async t=>{
  const {chat,probes,opened}=lab(t);
  await assert.rejects(chat(AbortSignal.abort()),{name:'AbortError'});
  assert.equal(probes.length,0);
  const a=new AbortController(),b=new AbortController();
  const cancelled=[a,b].map(c=>assert.rejects(chat(c.signal),{name:'AbortError'}));
  b.abort();assert.equal(probes[0].signal.aborted,false);
  a.abort();assert.equal(probes[0].signal.aborted,true);
  const first=chat(new AbortController().signal);
  assert.equal(probes.length,2);
  probes[0].finish();
  await Promise.all(cancelled);
  await new Promise(resolve=>setImmediate(resolve));
  const second=chat(new AbortController().signal);
  assert.equal(probes.length,2);assert.equal(opened.length,0);
  probes[1].finish();
  await Promise.all([first,second]);
  assert.equal(opened.length,2);
});
test('工作端 · 不同工具、显式刷新相互独立，冷启动失败后允许重试',async t=>{
  const {tools,chat,probes,opened}=lab(t);
  const call=()=>chat(new AbortController().signal);
  const failures=[call(),call()].map(p=>assert.rejects(p,/cold failure/));
  const other=chat(new AbortController().signal,'model-a','agy');
  const scan=new AbortController();
  const explicit=assert.rejects(tools.probe('codex',scan.signal),{name:'AbortError'});
  assert.deepEqual(probes.map(p=>p.id),['codex','agy','codex']);
  scan.abort();probes[2].finish();await explicit;
  assert.equal(probes[0].signal.aborted,false);
  probes[1].finish();await other;
  probes[0].reject(Error('cold failure'));
  await Promise.all(failures);
  const retry=call();
  assert.equal(probes.length,4);
  probes[3].finish();await retry;
  assert.equal(opened.length,2);
});
