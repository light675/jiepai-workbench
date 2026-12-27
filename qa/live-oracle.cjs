'use strict';
// Opt-in acceptance only. Never run from package tests. Use one new directory per written approval.
// The directory holds the preview and an exclusive no-retry marker. Keep it after a result, even an uncertain one.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {edge,tmp,clean}=require('./lab.cjs'),{desktop}=require('./desktop-session.cjs');
const F=require('./oracle-flow.cjs'),{confirm,co,screen}=require('./host-ui.cjs');
const O=require('../agent/oracle-bot.cjs'),S=require('../agent/oracle-ssh.cjs'),{hash}=require('../agent/database.cjs');
const root=path.resolve(__dirname,'..');
function source(){
  const files=['agent/oracle-bot.cjs','agent/oracle-remote.cjs','agent/oracle-ssh.cjs','agent/notice-content.cjs',
    'agent/notice-contract.cts','agent/notice-outbox.cjs','agent/notice-delivery.cjs','agent/notice-routes.cjs',
    'agent/notifications.cjs','agent/desktop.cjs','dist/agent-notifications.js','qa/desktop-session.cjs','qa/oracle-flow.cjs','qa/live-oracle.cjs'];
  return Object.fromEntries(files.map(name=>[name,hash(fs.readFileSync(path.join(root,name)))]));
}
const now=()=>new Date().toISOString();
const state={started:now(),step:'arguments',submitted:false,complete:false};
async function main(){
  const [action,alias,directory,...extra]=process.argv.slice(2);
  assert.ok(!extra.length&&path.isAbsolute(directory)&&path.isAbsolute(process.env.JIEPAI_QA_ROOT));
  assert.ok(!require('../agent/workbox.cjs').inside(root,directory));
  const live=action==='--send-one-approved-test';
  assert.ok(live||action==='--preview-only');
  const name=live?'approved':'preview',file=s=>path.join(directory,s);
  const keep=(s,x)=>{
    const fd=fs.openSync(file(s),'wx',0o600);
    try{fs.writeFileSync(fd,JSON.stringify(x,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  };
  state.mode=name;state.files=source();state.textHash=hash(F.testText);state.contract=S.digest;
  if(!live)fs.mkdirSync(directory,{mode:0o700});
  assert.ok(!fs.lstatSync(directory).isSymbolicLink());
  if(live){
    const before=JSON.parse(fs.readFileSync(file('preview.json'),'utf8'));
    assert.ok(before.complete&&before.noDelivery&&before.disconnected&&before.cleaned&&before.textHash===state.textHash);
    assert.deepEqual(before.files,state.files);assert.equal(before.contract,S.digest);
    const elapsed=Date.now()-Date.parse(before.finished);
    assert.ok(elapsed>=0&&elapsed<900000);
    assert.ok(!fs.existsSync(file('approved.json')));
    keep('reserved.once',{at:now(),mode:name,contract:S.digest,textHash:state.textHash});
  }
  const base=tmp(),tasks=[],t={after(fn){tasks.unshift(fn);}};
  const permitFile=path.join(base,'permission.json'),marker=permitFile+'.used-1';
  try{
    state.step='check-authorization';
    const permit=await O.issue(alias,permitFile,'test',15,1);
    assert.ok(permit.purpose==='test'&&permit.maximum===1);
    state.step='desktop';
    const instance=await desktop(t,path.join(base,'data'),{oracle:permitFile});
    const {tab,browser}=await edge(t,instance);state.edge=browser.version();
    const p=await tab('agent',F.workspace());p.setDefaultTimeout(22000);
    let submits=0;
    p.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/notifications/submit'))submits++;});
    state.step='preview';
    const target=await F.preview(p,permit);
    assert.ok(!fs.existsSync(marker)&&submits===0);
    state.noDelivery=true;
    const capture=async suffix=>{
      assert.equal(await p.locator('#ag-coop [name=code]').count(),0);
      await p.screenshot({path:file(name+'-'+suffix+'.png')});
    };
    await capture('before');
    if(live){
      state.step='single-submit';
      assert.ok(!fs.existsSync(marker)&&submits===0&&Date.now()<permit.expires-60000);
      assert.deepEqual(source(),state.files);
      keep('submitted.once',{at:now(),mode:name,textHash:state.textHash});
      state.submitted=true;state.noDelivery=false;
      await confirm(p);
      state.step='read-receipt';
      let view;
      for(let i=0;i<120;i++){
        await pause(300);
        view=await F.read(p);
        if(view.outbox[0]&&!['queued','sending','retry'].includes(view.outbox[0].status))break;
      }
      const row=view.outbox[0],proof=view.audit.find(r=>r.outbox===row?.id&&r.operation==='accepted')?.data?.proof;
      state.result={status:row?.status,attempts:row?.attempts,submits,records:view.outbox.length,
        observed:row?.observed,transport:row?.transport,purpose:row?.purpose,
        claim:fs.existsSync(marker),remaining:O.open(permitFile)?.status()?.remaining,events:view.audit.map(r=>r.operation).reverse()};
      if(/^ref-[0-9a-f]{64}$/.test(row?.receipt))state.result.receipt=row.receipt;
      if(proof?.provider==='dsh-qqbot'&&proof.ok===true&&proof.chunks===1&&proof.textHash===state.textHash&&proof.contract===S.digest)
        state.result.proof={ok:true,provider:'dsh-qqbot',chunks:1,contract:S.digest,textHash:state.textHash};
      keep('observed.json',state.result);
      assert.ok(submits===1&&view.outbox.length===1&&row.target===target.id&&row.purpose==='test'&&row.attempts===1);
      assert.ok(row.transport==='oracle'&&row.status==='accepted'&&state.result.receipt&&state.result.proof&&state.result.claim);
      assert.equal(state.result.remaining,0);
      assert.ok(!fs.existsSync(permitFile+'.used-2'));
      state.step='verify-ui';
      await screen(p,'notificationLog');await co(p,'back');await screen(p,'notifications');await co(p,'log');
      await p.locator('#ag-coop [data-notice-state=accepted]').waitFor();
      await capture('receipt');
    }else{
      assert.equal((await F.read(p)).outbox.length,0);
      assert.equal(O.open(permitFile).status().remaining,1);
    }
    state.step='revoke-local';
    await p.evaluate(async ({profile,credentialRef})=>{
      const fields=AgentWorkflow.scope();
      await AgentClient.request('/notifications/freeze',{...fields,confirmed:true});
      await AgentClient.request('/notifications/connection',{...fields,transport:'oracle',enabled:false,confirmed:true,
        profile,credentialRef,expectedRevision:1});
    },{profile:permit.profile,credentialRef:permit.credentialRef});
    const final=await F.read(p);
    assert.equal(final.connections.find(x=>x.transport==='oracle').config.enabled,false);
    assert.ok(!final.items.some(x=>x.active||x.spec.enabled));
    assert.equal(final.outbox.length,live?1:0);
    assert.equal(submits,live?1:0);assert.equal(fs.existsSync(marker),live);
    state.disconnected=true;
    state.step='cleanup';
  }finally{
    let failed=false;
    for(const f of tasks)try{await f();}catch{failed=true;}
    if(!failed)try{clean(base);state.cleaned=!fs.existsSync(base);}catch{failed=true;}
    state.complete=state.step==='cleanup'&&state.cleaned===true&&!failed;
    state.finished=now();
    keep(name+'.json',state);
    if(state.complete)console.log({mode:name,step:state.step,complete:state.complete,submitted:state.submitted,result:state.result});
    else process.exitCode=1;
  }
}
main().catch(e=>{
  console.error({step:state.step,submitted:state.submitted,error:e.name,code:typeof e.code==='string'&&/^[A-Z_]+$/.test(e.code)?e.code:null});
  process.exitCode=1;
});
