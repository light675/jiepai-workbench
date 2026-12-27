'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {tmp}=require('../lab.cjs'),{issue,config}=require('../../agent/permit.cjs');
const {plan,catalogOnly}=require('../../ops/local/execution.cjs');
function fixture(t){
  const dir=tmp(t),file=name=>path.join(dir,name);
  const exe=file(process.platform==='win32'?'opencode.exe':'opencode');
  fs.copyFileSync(path.resolve(__dirname,'../cli-fixture.cjs'),exe);fs.chmodSync(exe,0o700);
  const opts={dir,spaces:true,free:true,opencode:exe},scope=plan(opts);
  fs.mkdirSync(scope.root,{mode:0o700});
  fs.writeFileSync(file('free.json'),'{"freeOnly":true,"providers":{}}');
  fs.writeFileSync(file('local.json'),'{"localOnly":true}');
  const {permit}=issue(scope,180);
  fs.writeFileSync(file('execution.json'),JSON.stringify(permit));
  const run=(upgrade=false,probe=()=>({catalog:['vendor/full','opencode/test-free']}))=>
    catalogOnly({dir,upgradeCatalog:upgrade,checkCatalog:!upgrade},probe);
  return {file,run,permit,opts};
}
test('V11 本机全目录 · 可选签发、升级前检查、原位追加、原件留存和重复执行',t=>{
  const {file,run,permit,opts}=fixture(t);
  const prior=fs.readFileSync(file('execution.json'));
  assert.equal(plan({...opts,catalog:true}).resources.at(-1).id,'opencode-catalog');
  assert.throws(()=>plan({...opts,catalog:true,spaces:false}));
  assert.equal(run().enabled,false);
  assert.ok(!fs.existsSync(file('catalog.json')));
  assert.throws(()=>run(true,()=>{throw Error();}));
  assert.deepEqual(fs.readFileSync(file('execution.json')),prior);
  const proof=run(true);
  assert.equal(proof.enabled,true);assert.equal(proof.action,'upgraded');
  assert.deepEqual(fs.readFileSync(file(proof.backup)),prior);
  const next=config(file('execution.json'),file('service-check'));
  assert.equal(next.expiresAt,permit.expiresAt);assert.equal(next.codeHash,permit.codeHash);
  assert.deepEqual(next.resources.slice(0,-1),permit.resources);
  assert.deepEqual(next.write,[]);assert.deepEqual(fs.readdirSync(next.root),[]);
  assert.equal(next.resources.at(-1).mode,'read');
  assert.equal(next.resources.at(-1).binaryHash,permit.resources[0].binaryHash);
  assert.equal(run().enabled,true);
  assert.equal(run(true).action,'checked');
  assert.deepEqual(fs.readFileSync(file(proof.backup)),prior);
});
test('V11 本机全目录 · 已有未知配置、程序更改、检查期间许可变化都无法覆盖原许可',t=>{
  const {file,run,permit}=fixture(t);
  const original=fs.readFileSync(file('execution.json'));
  fs.writeFileSync(file('catalog.json'),'{"freeOnly":true}');
  assert.throws(()=>run(true));
  assert.deepEqual(fs.readFileSync(file('execution.json')),original);
  fs.writeFileSync(file('catalog.json'),'{"providers":{}}');
  assert.throws(()=>run(true,()=>{
    fs.writeFileSync(file('execution.json'),JSON.stringify({...permit,label:'外部更改'}));return {catalog:['vendor/full']};
  }));
  assert.equal(config(file('execution.json'),file('service-check')).label,'外部更改');
  fs.appendFileSync(permit.resources[0].exe,'\n');
  assert.throws(()=>run(true),e=>e.code==='CHANGE');
});
