'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),{setTimeout:wait}=require('node:timers/promises');
const {storeFixture,tmp}=require('../../qa/lab.cjs');
const {fixture,git,codeName,makeCode}=require('../../qa/engineering.cjs');
const B=require('../../agent/bounded-delivery.cjs'),T=require('../../agent/candidate-check.cjs');
const {createEngineering}=require('../../agent/engineering.cjs');
const {hash}=require('../../agent/database.cjs');
const {scope}=require('../../agent/records.cjs');
const {requiresReview}=require('../../agent/changesets.cjs');
const {inspect}=require('../../agent/verified-merge.cjs');
const actor={owner:hash('isolated'),source:'http://127.0.0.1:1'};
test('V10-D1 · 本机模型关闭远程模型目录拉取，不加载项目配置，不继承账户代理',t=>{
  const {minimal}=require('../../agent/cli.cjs');
  const endpoint='http://127.0.0.1:12345/v1';
  const env=minimal({channel:'opencode',terms:'local',endpoint},tmp(t));
  assert.equal(env.OPENCODE_DISABLE_MODELS_FETCH,'1');
  assert.equal(env.OPENCODE_DISABLE_CLAUDE_CODE,'1');
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG,'true');
  assert.equal(env.NO_PROXY,'localhost,127.0.0.1');
  assert.ok(!Object.keys(env).some(x=>/^https?_proxy$/i.test(x)));
  const config=JSON.parse(fs.readFileSync(env.OPENCODE_CONFIG,'utf8'));
  assert.deepEqual(config.providers,{ollama:{settings:{baseURL:endpoint}}});
  assert.deepEqual(config.permissions,[{action:'*',resource:'*',effect:'deny'}]);
});
const raw={test:'retry',expected:'example maxAttempts=3',repair:'改为最多三次。'};
const item={id:'b',difficulty:'B',write:[codeName],files:[codeName],
  candidates:[{member:'gamma',terms:'local',policy:'local-test',fixture:false,grant:'g'}],
  criteria:[{kind:'equals',file:codeName,expected:makeCode(3)}]};
function setup(t,opts={}){
  const f=fixture(t,opts),store=storeFixture(t);
  const s={instance:randomUUID(),generation:randomUUID(),projectId:'p'},key=scope(actor,s);
  store.engine=createEngineering(store,f.permitPath);
  const call=(route,body)=>store.engine.route({actor,store,method:'POST',body:{...s,...body}},'/sources/'+route);
  call('activate',{code:f.pin});
  const info=call('preview',{key:'main'});
  const source=call('bind',{key:'main',proof:info.proof,confirmed:true});
  // Policy unit test only, never dispatch through this test object.
  const local={policy:{policy:()=>({root:f.root,expiresAt:f.permit.expiresAt,policyHash:'local-test'}),grant:()=>({id:'g'})},driver:{}};
  const req={store,actor,local};
  const preview=(changes={},config=raw)=>B.preview(req,key,{...item,...changes},config);
  return {f,store,key,source,preview,call,req};
}
function plan(delivery){
  const current={...item,delivery};
  const spec={executor:'cli',teamRevision:0,tester:'delta',lead:'alpha',auditor:'sigma',items:[current],deadline:Date.now()+60000};
  const step={task:'b'};
  return {spec,current,step,c:{data:{steps:[step]},spec}};
}
test('V10-D1 · 预授权的范围必须与原始工程、独立职责、固定测试和逐文件目标同时匹配',t=>{
  const {req,preview,key,f,source}=setup(t);
  const d=preview();
  assert.equal(d.source,source.id);
  assert.equal(d.commit,git(f.root,'rev-parse','HEAD'));
  assert.equal(d.targets[0].sha256,hash(makeCode(3)));
  assert.equal(d.script,hash(fs.readFileSync(f.script)));
  const {spec,current}=plan(d);
  const proof=B.confirm(req,key,spec,'exact plan');
  assert.match(proof,/^[a-f0-9]{64}$/);assert.notEqual(proof,B.confirm(req,key,spec,'another plan'));
  for(const changes of [{teamRevision:2},{auditor:'gamma'},{lead:'sigma'},{network:true},{simulated:true},
    {deadline:d.expires+1},{items:[current,current]},{items:[current,{files:[codeName],write:[]}]}]){
    assert.throws(()=>B.confirm(req,key,{...spec,...changes},'plan'));
  }
  assert.throws(()=>B.confirm({...req,actor:{...actor,member:'alpha'}},key,spec,'plan'),{code:'OWNER'});
  assert.equal(B.confirm(req,key,{items:[item]},'plan'),undefined);
  assert.ok(!JSON.stringify(d).includes(f.pin)&&!JSON.stringify(d).includes(f.root));
});
test('V10-D1 · 关键任务、替身、联网候选、模糊验收和公共接口不接受预授权',t=>{
  const {preview}=setup(t);
  for(const changes of [{critical:true},{difficulty:'A'},{candidates:[{fixture:true,terms:'local'}]},{candidates:[{terms:'free'}]},
    {write:[]},{criteria:[{file:codeName,kind:'contains',expected:'3'}]},{criteria:[{kind:'engineering'}]},
    {write:['api.cjs']},{criteria:[{kind:'equals',file:codeName,expected:makeCode(1)}]}]){
    assert.throws(()=>preview(changes));
  }
  for(const cfg of [{expected:'OK'},{expected:'line1\nline2'},{test:'missing'},{repair:''},{url:'https://example.invalid'}])
    assert.throws(()=>preview({},{...raw,...cfg}));
  for(const name of ['api/open.js','db.cjs','src/package.json','views/public-a.js','v1/users.sql','app/interface.ts'])assert.equal(requiresReview(name),true);
});
test('V10-D1 · Git 未提交的工程外改动、来源无合并权和混合资料阻断',t=>{
  const {preview,f}=setup(t);
  fs.writeFileSync(path.join(f.root,'outside.md'),'原工作区后续修改');
  assert.throws(()=>preview(),/干净 Git/);
  assert.equal(fs.readFileSync(path.join(f.root,'outside.md'),'utf8'),'原工作区后续修改');
  const locked=setup(t,{source:{allow:['propose','test','review']}});
  assert.throws(()=>locked.preview(),{code:'RIGHTS'});
  const mixed=setup(t,{kind:'hybrid'});assert.throws(()=>mixed.preview(),/Git/);
});
test('V10-D3 · 任务过期、撤权、分支变更及在途占用均不能越过合并前检查',t=>{
  const {store,key,req,preview,f,call}=setup(t);
  const d=preview(),{spec,c,step,current}=plan(d);c.key=key;
  const initial=git(f.root,'rev-parse','HEAD');
  assert.equal(B.before(req,c,current,step,Date.now()),d.initial);
  assert.throws(()=>B.before(req,c,current,step,spec.deadline+1));
  assert.throws(()=>B.before(req,c,current,{...step,manualReview:true},Date.now()));
  c.data.steps.push({run:'other',task:'b'});assert.throws(()=>B.before(req,c,current,step,Date.now()),{code:'SERIAL'});
  c.data.steps.pop();
  git(f.root,'switch','-q','-c','other');assert.throws(()=>B.before(req,c,current,step,Date.now()),/基线/);
  git(f.root,'switch','-q','main');
  call('revoke',{});assert.throws(()=>B.before(req,c,current,step,Date.now()),{code:'ENGINE_GRANT'});
  assert.equal(git(f.root,'rev-parse','HEAD'),initial);
  assert.equal(store.db.prepare('SELECT count(*) n FROM delivery_intents').get().n,0);
});
test('V10-D3 · 工程许可和执行白名单变化均需用户重新确认',t=>{
  const {key,req,preview,f}=setup(t);
  const {step,c,current}=plan(preview());c.key=key;
  const check=()=>B.current(req,c,current,step,Date.now());
  req.local.driver.fixture=true;assert.throws(check);
  req.local.driver.fixture=false;
  req.local.policy.grant=()=>({id:'another'});
  assert.throws(check);req.local.policy.grant=()=>({id:'g'});
  fs.appendFileSync(f.script,'\n// modified\n');assert.throws(check,{code:'PROGRAM_CHANGED'});
});
function runner(t,source){
  const home=tmp(t),script=path.join(home,'fixed.cjs'),dir=path.join(home,'case');
  fs.mkdirSync(dir);fs.writeFileSync(script,source);
  return {script:{path:script,digest:hash(source),key:'example'},v:{base:dir,sealed:dir},expected:'ZTransfer OK'};
}
test('V10-D2 · 独立测试必须有确定退出状态、完整末行、可信输出，零退出码不代表通过',async t=>{
  for(const [src,stage] of [["console.log('ZTransfer OK')",'pass'],["console.log('NO ZTransfer OK')",'unverified'],
    ["console.log('ZTransfer OK\\nnot tested')",'unverified'],['','unverified'],
    ["console.log('not fixed');process.exitCode=1",'fail'],["console.log('not fixed');process.exitCode=2",'unverified'],
    ["console.error('warning');console.log('ZTransfer OK')",'unverified'],
    ["console.log('pass'+'word=private-example\\nZTransfer OK')",'unverified']]){
    const {script,v,expected}=runner(t,src);
    const value=await T.execute(script,v.base,expected,new AbortController().signal);
    assert.equal(value.stage,stage);
    assert.ok(!JSON.stringify(value).includes('private-example'));
  }
});
test('V10-D2 · 测试无法在旧版复现时，不运行候选也不重放',async t=>{
  const src=runner(t,"console.log('ZTransfer OK')"),tests=T.create();
  let reads=0;
  const load=()=>{reads++;return src;};
  tests.launch('one',load);tests.launch('one',load);
  for(let i=0;i<100&&tests.track('one').state==='running';i++)await wait(20);
  const r=tests.track('one');assert.equal(r.state,'done');assert.equal(reads,1);
  assert.equal(r.result.before.stage,'pass');assert.equal(r.result.after,null);
  tests.begin();tests.end();assert.equal(tests.count(),0);
  tests.close();
});
test('V10-D3 · 测试进程可取消，丢失回执、已经批准的合并请求均只核对不重发',async t=>{
  const tests=T.create(),src=runner(t,"setTimeout(()=>console.log('ZTransfer OK'),5000)");
  let calls=0;
  tests.launch('once',()=>{calls++;return src;});
  const job=tests.track('once');tests.begin();tests.end();assert.ok(job.cancel.signal.aborted);
  assert.equal(tests.count(),0);
  const task={delivery:{}},req={store:{candidateTests:tests}};
  for(const state of ['testing','approved','recheck']){
    assert.throws(()=>inspect(req,{},{inspection:{id:'missing',state}},task,{},Date.now()),/禁止重放/);
  }
  await wait(80);assert.equal(calls,1);tests.close();
});


test('V10-D3 · 进度更新且原任务从未派发时可重新确认，不追溯批准旧尝试',t=>{
  const {key,req,preview}=setup(t);
  const {step,c,current}=plan(preview());
  Object.assign(c,{id:randomUUID(),key,revision:1,version:4});
  Object.assign(step,{hold:true,round:0});Object.assign(current,{basis:'approved',original:'prior'});
  const impact={basis:'approved',content:'new progress'},task={status:'todo'};
  const renew=(fields={},role=req,state=step,subject=task)=>B.renewal(role,c,state,current,{...impact,...fields},subject);
  const first=renew();
  assert.match(first.proof,/^[a-f0-9]{64}$/);
  assert.deepEqual(first.targets,current.delivery.targets);
  assert.notEqual(first.proof,renew({content:'later progress'}).proof);
  assert.equal(renew({basis:'modified requirement'}),undefined);
  assert.equal(renew({content:'prior'}),undefined);
  assert.equal(renew({},req,step,{status:'done'}),undefined);
  for(const x of [{round:1},{hold:false},{manualReview:true},{run:'interrupted'},{previous:'rejected'},{inspection:{state:'testing'}}])
    assert.equal(renew({},req,{...step,...x}),undefined);
  assert.throws(()=>renew({},{...req,actor:{...actor,member:'alpha'}}),{code:'OWNER'});
});
