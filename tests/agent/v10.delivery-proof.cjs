'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {fixture,attach,git,makeCode,codeName,drawing,asset,jury,deliveries}=require('../../qa/engineering.cjs');
const {hash,openDatabase}=require('../../agent/database.cjs');
const {service}=require('../../qa/lab.cjs');
const R=require('../../agent/records.cjs'),E=require('../../agent/assurance.cjs');
const proof=require('../../agent/delivery-proof.cjs');
const {change}=require('../../agent/changesets.cjs');
async function sample(t,kind){
  let store;
  const f=fixture(t,{kind}),app=await service(t,{env:f.env,manualClock:true,open:config=>(store=openDatabase(config))});
  const a=await attach(app,f);await a.activate();
  const source=await a.bind(await a.preview()),review=await jury(a),delivery=deliveries(a);
  const actor={owner:hash(a.owner),source:a.origin},key=R.scope(actor,a.s);
  async function merge(task,name,contents){
    const v=await a.begin(source,task,{paths:[name]});
    const r=await review.pass(await a.seal(await a.edit(v,contents,name)));
    const receipt=await delivery.integrate(r),run=R.run(store.db,actor,r.id);
    const row=change(store.db,key,r.id),m=E.matrix(store.db,row,run);
    return {run,receipt,proof:{approval:m.approval,audit:m.audit,tests:m.tests,baseline:row.sealed.digest}};
  }
  return {...a,merge,check:(...records)=>proof.confirm(store,key,records)};
}
test('AT-08/16 · 两次合并到同一混合工程，分支、清单、索引及签署必须同时有效',async t=>{
  const a=await sample(t,'hybrid');
  const first=await a.merge('b',codeName,makeCode(3));
  const second=await a.merge('srv',asset,drawing(2));
  const clean=()=>a.check(first,second);
  const [result]=clean();
  assert.equal(result.latest,second.receipt.id);
  assert.deepEqual(result.versions.map(x=>x.changes),[[codeName],[asset]]);
  assert.equal(result.versions[0].id,first.receipt.id);
  assert.throws(()=>a.check({...first,proof:{...first.proof,approval:'not-approved'}},second),{code:'STABLE_CHANGED'});
  fs.writeFileSync(path.join(a.root,asset),drawing(3));
  assert.throws(clean,{code:'FILES_CHANGED'});
  assert.deepEqual(fs.readFileSync(path.join(a.root,asset)),drawing(3));
  fs.writeFileSync(path.join(a.root,asset),drawing(2));
  const target=path.join(a.root,codeName);
  fs.writeFileSync(target,makeCode(5));git(a.root,'add','--',codeName);fs.writeFileSync(target,makeCode(3));
  assert.throws(clean,{code:'STABLE_CHANGED'});assert.equal(git(a.root,'show',':'+codeName),makeCode(5).trim());
  git(a.root,'add','--',codeName);assert.deepEqual(clean(),[result]);
  git(a.root,'commit','--allow-empty','-m','another change');
  assert.throws(clean,{code:'STABLE_CHANGED'});
});
test('AT-08/16 · 快照同一图纸后续再次交付，旧版的测试不能证明最新改动通过',async t=>{
  const a=await sample(t,'snapshot');
  const old=await a.merge('b',asset,drawing(2));assert.equal(a.check(old).length,1);
  const recent=await a.merge('srv',asset,drawing(3));
  assert.throws(()=>a.check(old),{code:'STABLE_CHANGED'});
  assert.throws(()=>a.check(old,recent),{code:'STABLE_CHANGED'});
  assert.equal(a.check(recent)[0].latest,recent.receipt.id);
});
