'use strict';
// Synthetic empty project, authenticated loopback CLI, clean Edge profile. No account material in the evidence.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:sleep}=require('node:timers/promises');
const {authorize,workspace,txt}=require('./ztransfer.cjs');
const {tmp,clean,edge}=require('./lab.cjs');
const {desktop}=require('./desktop-session.cjs');
const {click,closed,openPanel}=require('./ui-agent.cjs');
const {co,panel,screen,apply,confirm}=require('./host-ui.cjs');
const {hash}=require('../agent/database.cjs'),{stable}=require('../dist/project-access.js');
async function exercise(exe,model,out,portable){
  const base=tmp(),cleanup=[],t={after(fn){cleanup.unshift(fn);}};
  const r={at:new Date().toISOString(),step:'init',passed:false,version:10,requestedModel:model,approver:'隔离示例操作员',project:'ZTransfer · 空项目示例'};
  let p,post;
  try{
    const f=authorize(base,exe,model),w=workspace();
    Object.assign(w.projects[0],{name:r.project,tasks:[],requirements:[],defects:[]});
    const instance=await desktop(t,path.join(base,'运行库'),{execution:f.env.JIEPAI_EXEC_CONFIG,engineering:f.env.JIEPAI_ENGINE_CONFIG,portable});
    r.launch={portable:!!portable,version:instance.health.version,real:instance.health.configured.real,engineering:instance.health.engineering};
    const {tab}=await edge(t,instance);
    p=await tab('overview',w);
    const scope=await p.evaluate(()=>AgentWorkflow.ensure('p'));
    post=(api,body={})=>p.evaluate(({api,body})=>AgentClient.request(api,body),{api,body:{...scope,...body}});
    const get=(api,fields={})=>p.evaluate(url=>AgentClient.request(url),api+'?'+new URLSearchParams({...scope,...fields}));
    const read=()=>p.evaluate(()=>JSON.parse(localStorage.getItem(STORAGE_KEY)).projects[0]);
    r.step='team';
    await post('/teams',{action:'save',expectedRevision:0,config:f.team.config});
    await p.locator('#navigation a[href="#agent"]').click();
    await panel(p,'breakdowns');await co(p,'resources');await screen(p,'breakdownResources');
    r.step='bind';
    await p.locator('#ag-coop [name=code]').fill(f.code);await apply(p);
    const probe=p.locator('#ag-coop [data-co=probe][data-key="lab-read"]');
    await probe.waitFor();
    r.step='probe';
    const wait=p.waitForResponse(x=>x.url().endsWith('/execution/probe'),{timeout:65000});
    await probe.click();
    const reply=await wait;assert.equal(reply.status(),200);
    const check=await reply.json();
    r.probe={id:check.id,version:check.version,stage:check.stage};
    const data=await get('/execution');
    assert.equal(data.fixture,false);assert.ok(data.resources[0].matches.some(m=>m.member===f.team.lead.id&&!m.reason));
    await p.locator('#ag-coop').getByText(/已预检/).waitFor();
    await co(p,'lead');await closed(p);
    r.step='compose';
    const goal='ZTransfer 示例要求断线续传。请恰好拆成两项。先起草上传编号协议，再依据这份协议验证重连续传。第二项的 after 必须为 1。每项提供可观察的验收条件。';
    // Historical preview fixture: record without asking the current crew to reply.
    const id=require('node:crypto').randomUUID();
    await post('/messages',{id,text:goal,channel:f.team.lead.id,taskId:'',impact:false});
    await p.locator('.ag-post').getByText(goal,{exact:true}).waitFor();
    await openPanel(p,'breakdownAsk',id);
    r.step='preview';
    await apply(p);
    await p.locator('#ag-coop [name=approve]').check();
    const text=await p.locator('#ag-coop details pre').first().textContent();
    assert.ok(text.includes(goal));assert.ok(!text.includes(f.code)&&!text.includes(f.root));
    assert.equal((await get('/calls')).items.length,0);
    assert.equal((await read()).tasks.length,0);
    r.step='call';await apply(p);await screen(p,'calls');
    let call;
    const end=Date.now()+185000;
    while(Date.now()<end){
      const x=await get('/calls');assert.equal(x.items.length,1);call=x.items[0];
      if(!['running','stopping'].includes(call.state))break;
      await sleep(500);
    }
    r.call=call;
    assert.equal(call.state,'succeeded',call.reason);assert.equal(call.fixture,false);
    assert.equal(call.breakdown,true);assert.equal(call.draftId,call.id);
    assert.equal(call.inputDigest,hash(text));
    assert.equal((await read()).tasks.length,0);
    r.step='review';
    await co(p,'reload');await co(p,'draft');await screen(p,'breakdownView');
    const d=await get('/breakdowns',{id:call.id});
    assert.equal(d.origin,'model');assert.equal(d.state,'draft');
    assert.equal(d.original.goal,goal);assert.equal(d.original.tasks.length,2);
    assert.deepEqual(d.original.tasks.map(t=>t.after),[0,1]);
    assert.ok(d.original.tasks.every(t=>t.acceptance.length>2));
    r.proposal=d.original;r.proposalDigest=d.digest;
    await co(p,'edit');await screen(p,'breakdownEdit');
    await apply(p);await screen(p,'breakdownCheck');
    assert.equal((await read()).tasks.length,0);
    const shot=out+'.png';
    await p.screenshot({path:shot});r.previewDigest=hash(fs.readFileSync(shot));
    r.step='acknowledge';
    await confirm(p);await p.locator('#ag-coop [data-co=tasks]').waitFor();
    await p.reload();await panel(p,'breakdowns');await co(p,'view');await screen(p,'breakdownView');
    const final=await get('/breakdowns',{id:call.id}),after=await read();
    assert.equal(final.state,'applied');assert.deepEqual(after.tasks,final.packet.tasks);
    assert.equal(after.tasks.length,2);assert.equal(after.tasks[1].dependency,after.tasks[0].id);
    assert.ok(after.tasks.every((q,i)=>q.status==='todo'&&q.description.endsWith(d.original.tasks[i].acceptance)&&q.title===d.original.tasks[i].title));
    assert.equal((await get('/runs')).records.length,0);
    r.tasks=after.tasks;r.receipt=hash(stable(after.tasks));
    assert.equal(r.receipt,final.packet.receipt);
    for(const [name,content] of Object.entries(txt))assert.equal(fs.readFileSync(path.join(f.root,name),'utf8'),content);
    r.originalIntact=true;r.noAutoDispatch=true;
    await post('/execution/revoke');
    assert.equal((await get('/execution')).authorized,false);
    r.revoked=true;r.step='done';r.passed=true;
  }finally{
    let failed;
    for(const fn of cleanup)try{await fn();}catch(e){failed=e;r.passed=false;}
    try{clean(base);r.cleaned=true;}
    catch(e){failed??=e;r.passed=false;r.cleaned=false;}
    fs.writeFileSync(out,JSON.stringify(r,null,2),{flag:'wx'});
    if(failed)throw failed;
    console.log(r.step,r.call?.state,r.tasks?.length);
  }
}
if(require.main===module){
  const [flag,exe,model,out,portable]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');assert.ok(model.startsWith('ollama/')&&!fs.existsSync(out)&&!fs.existsSync(out+'.png'));
  exercise(exe,model,out,portable).catch(e=>{console.error(e.message.slice(0,380));process.exitCode=1;});
}
