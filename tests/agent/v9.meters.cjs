'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {meters}=require('../../agent/node-worker.cjs');
const {limits,resources}=require('../../agent/worker-tools.cjs');
test('工作端首次派工有实际负载读数，紧接的复检复用采样，未知或过载继续拒绝',()=>{
  let t=0,idle=50,user=50;
  const read=meters(__dirname,{now:()=>t,processors:()=>[{times:{idle,user}}]});
  const guard=()=>resources(limits({maxLoad:95}),read());
  assert.equal(read().load,null);assert.throws(guard,/不允许工作/);
  t=270;idle+=98;user+=2;
  assert.equal(read().load,2);assert.doesNotThrow(guard);
  t+=5;user+=1;assert.equal(read().load,2);assert.doesNotThrow(guard);
  t+=500;user+=96;assert.equal(read().load,100);assert.throws(guard,/不允许工作/);
  t+=500;assert.equal(read().load,null);assert.throws(guard,/不允许工作/);
  t+=500;idle+=90;user+=10;assert.doesNotThrow(guard);
});
