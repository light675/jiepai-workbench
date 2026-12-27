'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {setup,client}=require('../../qa/hosting.cjs');
const {connect,transfer}=require('../../qa/coop.cjs');

const entry=(a,h)=>({...a.s,hostId:h.id});
const known=(a,h)=>({...entry(a,h),known:{revision:h.revision,status:h.status,digest:h.digest,rawDigest:h.rawDigest}});
const same=h=>({id:h.id,same:true});
const batch=(a,items,status,options)=>a.call('/host-snapshot',{items},status,options);
async function pair(t){
  const a=await setup(t),w=transfer();
  w.selected=w.projects[0].id='second';
  w.projects[0].name='第二个独立项目';
  const b=client(await connect(a,w,{...a.s,projectId:w.selected}));
  const h=await a.activate(await a.prepare()),k=await b.activate(await b.prepare());
  return {a,b,h,k};
}
test('托管快照 · 保留请求顺序，已知版本只返标识，单个项目写入仅更新该项和工作区摘要',async t=>{
  const {a,b,h,k}=await pair(t);
  const first=await batch(a,[entry(b,k),entry(a,h)]);
  assert.match(first.tag,/^[a-f0-9]{64}$/);
  assert.deepEqual(first.items,[k,h]);
  const cached=[known(a,h),known(b,k)];
  assert.deepEqual(await batch(a,cached),{tag:first.tag,items:[same(h),same(k)]});
  const updated=await b.save(k,{...k.project,description:'另一项目已修改'});
  const changed=await batch(a,cached);
  assert.notEqual(changed.tag,first.tag);
  assert.deepEqual(changed.items,[same(h),updated]);
  assert.deepEqual(await batch(a,[known(b,updated)]),{tag:changed.tag,items:[same(updated)]});
  assert.equal((await a.get('/hosting/history')).items.length,1);
  assert.equal((await b.get('/hosting/history')).items.length,2);
});
test('托管快照 · 不接受跨项目、跨代次、跨所有者或席位读取，失败时不泄露已匹配的前项',async t=>{
  const {a,b,h,k}=await pair(t);
  const first=entry(a,h),second=known(b,k);
  for(const bad of [{hostId:h.id},{projectId:'unknown'},{instance:randomUUID()},{generation:randomUUID()},{hostId:randomUUID()}]){
    const result=await batch(a,[first,{...second,...bad}],409);
    assert.equal(result.error,'HOST_STATE');
    assert.equal(result.items,undefined);
    assert.equal(result.tag,undefined);
    assert.ok(!JSON.stringify(result).includes(h.project.name));
  }
  const other=await batch(a,[first],409,{headers:{'x-jiepai-owner':randomUUID()}});
  assert.equal(other.error,'HOST_STATE');
  await batch(a,[first],403,await a.seat('gamma'));
});
test('托管快照 · 相同修订的状态变化强制回传完整记录，退回后拒绝陈旧引用',async t=>{
  const a=await setup(t),prepared=await a.prepare();
  const before=await batch(a,[entry(a,prepared)]);
  const h=await a.activate(prepared);
  assert.equal(h.revision,prepared.revision);
  const active=await batch(a,[known(a,prepared)]);
  assert.notEqual(active.tag,before.tag);
  assert.deepEqual(active.items,[h]);
  const out=await a.get('/hosting/export');
  const draining=await a.transition('release',h,{proof:out.proof,exportDigest:out.digest});
  const pending=await batch(a,[known(a,h)]);
  assert.notEqual(pending.tag,active.tag);
  assert.deepEqual(pending.items,[draining]);
  await a.transition('finish',draining,{exportDigest:out.digest});
  assert.equal((await batch(a,[known(a,draining)],409)).error,'HOST_STATE');
});
test('托管快照 · 校验批量上限、重复作用域、版本与摘要，异常不能产生缓存命中',async t=>{
  const a=await setup(t),h=await a.activate(await a.prepare()),v=known(a,h);
  const withKnown=patch=>({...v,known:{...v.known,...patch}});
  const many=Array.from({length:49},()=>({...v,instance:randomUUID()}));
  assert.equal((await batch(a,many.slice(0,48),409)).error,'HOST_STATE');
  for(const items of [[],many,[v,v],[{...v,owner:a.owner}],[withKnown({revision:0})],
    [withKnown({rawDigest:'invalid'})],[withKnown({digest:'invalid'})],[withKnown({proof:'invalid'})]]){
    await batch(a,items,400);
  }
  assert.equal((await batch(a,[withKnown({digest:'0'.repeat(64)})],409)).error,'HOST_DAMAGED');
  assert.deepEqual((await batch(a,[withKnown({rawDigest:'0'.repeat(64)})])).items,[h]);
  assert.deepEqual((await batch(a,[v])).items,[same(h)]);
});
