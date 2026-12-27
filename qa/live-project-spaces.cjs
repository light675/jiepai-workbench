'use strict';
// Explicit opt-in. Only the generated, isolated project directory is populated.
// Discover other tools by inspecting their catalog; only a verified loopback provider sees the example.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{setTimeout:delay}=require('node:timers/promises');
const {start,tmp,clean,delegation}=require('./lab.cjs'),{scope}=require('./team.cjs'),{ready}=require('./ui-agent.cjs');
const {environment}=require('../agent/desktop.cjs');
const {wait}=require('./cli-workflow.cjs');
const {inside}=require('../agent/workbox.cjs');
async function main(){
  const [flag,profile]=process.argv.slice(2);
  assert.equal(flag,'--check-catalog-and-loopback');
  assert.ok(path.isAbsolute(profile));
  const dir=tmp(),data=path.join(dir,'runtime');
  const file=name=>path.join(dir,name);
  const read=name=>JSON.parse(fs.readFileSync(path.join(profile,name),'utf8'));
  const x=read('execution.json'),r=read('ollama-runtime.json');
  assert.ok(x.spaces&&x.resources.every(a=>a.mode==='read')&&inside(profile,x.root));
  assert.ok(r.port>1024&&r.port<=65535);
  const url='http://127.0.0.1:'+r.port;
  const ps=async()=>fetch(url+'/api/ps',{signal:AbortSignal.timeout(1000),redirect:'error'}).then(x=>x.json());
  x.root=file('workspaces');fs.mkdirSync(x.root,{mode:0o700});
  for(const a of x.resources)if(a.profileFile){
    const n=path.basename(a.profileFile);
    assert.ok(['free.json','local.json','catalog.json'].includes(n));
    a.profileFile=file(n);
    const p=read(n);
    if(n==='catalog.json')assert.deepEqual(p,{providers:{}});
    else assert.ok(p.freeOnly||p.localOnly&&!p.loginData&&p.providers.localbench.endpoint===url+'/v1');
    fs.writeFileSync(file(n),JSON.stringify(p),{flag:'wx',mode:0o600});
  }
  fs.writeFileSync(file('ollama-runtime.json'),JSON.stringify(r),{flag:'wx',mode:0o600});
  fs.writeFileSync(file('execution.json'),JSON.stringify(x),{flag:'wx',mode:0o600});
  const env=environment({execution:file('execution.json'),dir:data});
  const {call,origin,stop}=await start({dir:data,env});
  const s=scope(),q='?'+new URLSearchParams(s);
  const report={catalog:{},probes:{},fixture:false};
  try{
    const init=await call('/teams/defaults',{...s,action:'initialize'});
    assert.equal(init.revision,1);
    const d=await call('/execution'+q);
    assert.ok(!d.authorized&&d.available&&d.spaces&&!d.fixture&&inside(x.root,d.location));
    await call('/execution/activate',{...s,space:d.challenge,confirmed:true});
    const f=path.join(d.location,'sum.js'),sample='function sum(){ return 1; }\n';
    fs.writeFileSync(f,sample,{flag:'wx'});
    for(const a of x.resources){
      const z=await call('/execution/probe',{...s,resource:a.id});
      console.log(a.id,z.stage,z.catalog?.length||0,z.error||'');
      report.catalog[a.id]=z.catalog?.length||0;
      report.probes[a.id]=z.stage;
    }
    const a=(await call('/execution'+q)).resources.find(x=>x.localOnly);
    assert.ok(a&&a.check?.stage==='connected'&&a.check.localOnly&&!a.check.fixture);
    const team=await call('/teams'+q),eng=team.config.members.find(m=>m.kind==='engineer');
    const match=a.matches.find(m=>m.member===eng.id);
    assert.ok(match&&!match.reason&&match.terms==='local');
    const b=await call('/bindings',{...delegation(origin,ready()),...s,goal:'只读检查 sum.js。给出 sum 函数返回值，原文证据填写 return 1;。',acceptance:['正确引用 return 1;']});
    const params={member:eng.id,model:match.model,resource:a.id,checkId:a.check.id,teamRevision:team.revision,
      bindingId:b.bindingId,expectedRevision:b.revision,files:['sum.js'],write:[]};
    const p=await call('/execution/preview',params);
    assert.equal(p.plan.terms,'local');assert.ok(p.plan.model.startsWith('localbench/'));
    const run=await call('/runs',{...params,proof:p.proof,requestId:randomUUID(),confirmed:true,mode:'stage',executor:'opencode'});
    const result=await wait(call,run.id,undefined,270000);
    report.status=result.status;
    report.outcome=result.local?.outcome;
    report.unchanged=fs.readFileSync(f,'utf8')===sample;
    report.observed=(await ps()).models.some(m=>'localbench/'+m.name===p.plan.model);
    report.evidence=result.artifact?.diff?.evidence?.quote;
    report.noExternalInference=true;
    console.log(JSON.stringify(report));
    assert.ok(report.unchanged&&report.observed&&report.status==='succeeded'&&sample.includes(report.evidence));
    assert.ok(Object.values(report.probes).every(x=>x==='connected'));
    await call('/execution/revoke',s);
    assert.equal((await call('/execution'+q)).authorized,false);
  }finally{
    await stop();
    let closed=false;
    for(let j=0;j<40;j++){try{await ps();}catch{closed=true;break;}await delay(250);}
    await delay(500);
    clean(dir);assert.ok(closed);
    console.log('loopback process closed');
  }
}
main().catch(e=>{console.error(e.name, e.message.split('\n')[0].slice(0,140),e.stack.split('\n').find(l=>l.includes('live-project-spaces.cjs:'))?.split(':').slice(-2));process.exitCode=1;});
