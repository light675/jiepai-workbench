'use strict';
// Deliberately lose the result after a real Git fast-forward. This hook is local to the QA process, never shipped.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {tmp,clean,start,edge}=require('./lab.cjs');
const {connect}=require('./coop.cjs'),{client}=require('./hosting.cjs'),{cycles}=require('./cycles.cjs');
const {active,co,panel,screen,apply,host}=require('./host-ui.cjs');
const {git}=require('./engineering.cjs');
const Z=require('./ztransfer.cjs'),files=require('../agent/engineering-files.cjs');
async function rehearse(exe,model,out){
  const base=tmp(),cleanup=[],t={after(fn){cleanup.unshift(fn);}};
  const result={at:new Date(),step:'initialize',model,passed:false,example:'ZTransfer 示例 · Git 快进后与稳定版落库前的合成故障'};
  const finish=files.finish;
  let app,p,f;
  try{
    f=Z.authorize(base,exe,model);
    const config={dir:path.join(base,'runtime'),env:f.env,manualClock:true};
    app=await start(config);
    const port=Number(new URL(app.origin).port),{tab,browser}=await edge(t,app);
    result.browser=browser.version();
    p=await tab('agent',Z.workspace());p.setDefaultTimeout(15000);
    const scope=await p.evaluate(()=>AgentWorkflow.ensure('p'));
    const owner=await p.evaluate(()=>ProjectAccess.identity().owner);
    const bridge=async()=>{
      const call=(route,body,expected,opts={})=>app.call(route,body,expected,{...opts,headers:{...opts.headers,'x-jiepai-owner':owner}});
      return client(await connect({...app,call},Z.workspace(),scope));
    };
    const a=await bridge();
    result.step='permission';
    await a.post('/teams',{action:'save',expectedRevision:0,config:f.team.config});
    await a.post('/execution/activate',{code:f.code});
    await a.post('/sources/activate',{code:f.pin});
    const before=await a.post('/sources/preview',{key:'main'});
    await a.post('/sources/bind',{key:'main',proof:before.proof,create:false,confirmed:true});
    const probe=await a.post('/execution/probe',{resource:'lab-patch'});
    assert.ok(probe.version&&!probe.fixture&&probe.stage!=='failed');
    result.cli=probe.version;
    await p.reload();
    const origin=await p.evaluate(()=>localStorage.getItem(STORAGE_KEY));
    const h=await active(p);
    assert.equal(h.revision,1);
    const plan=Z.makePlan(f,{patch:probe,read:probe},'stage');
    plan.tasks=plan.tasks.filter(x=>x.taskId==='srv');
    require('./verified-transfer.cjs').plan(plan);
    const job=cycles(a,h);
    result.step='preview';
    const pre=await job.preview(plan);
    assert.ok(pre.deliveryProof&&!pre.spec.simulated&&!pre.blockers.length);
    result.step='run';
    const head=()=>git(f.root,'rev-parse','HEAD');
    let drops=0;
    files.finish=function(...args){
      const value=finish.apply(this,args);
      if(head()!==f.commit&&++drops===1)throw Error('TEST_AFTER_FAST_FORWARD');
      return value;
    };
    await job.start(plan,{proof:pre.proof,deliveryProof:pre.deliveryProof});
    let c;const until=Date.now()+400000;
    do{
      app.server.runtime.advance(Date.now());
      c=await job.getCycle();
      if(c.status!=='running'||c.steps[0].hold)break;
      await wait(300);
    }while(Date.now()<until);
    const s=c.steps[0];
    result.interruption={cycle:c.id,run:s.run,task:s.task,status:s.status,reason:s.reason,manual:s.manualReview,
      issued:c.issued,base:f.commit,revision:head(),inspection:s.inspection?.id,state:s.inspection?.state,drops};
    assert.equal(drops,1);assert.equal(s.status,'recheck');assert.ok(s.hold&&s.manualReview);
    assert.equal(s.inspection.state,'recheck');assert.equal(c.issued,1);
    assert.equal(git(f.root,'rev-parse','HEAD^'),f.commit);
    assert.equal(fs.readFileSync(path.join(f.root,Z.files[0]),'utf8'),'receiptMode=durable\n');
    const pending=await a.get('/versions');
    assert.equal(pending.items.length,0);assert.equal(pending.pending.length,1);
    const intent=pending.pending[0];assert.equal(intent.status,'uncertain');
    const run=await a.run(s.run);assert.ok(!run.simulated&&run.local.version&&run.status==='succeeded');
    assert.equal((await host(p)).project.tasks.find(x=>x.id==='srv').status,'todo');
    result.step='reopen';
    files.finish=finish;
    const boot=app.nonce;
    await p.close();await app.stop();
    app=await start(config,port);
    assert.notEqual(app.nonce,boot);
    p=await tab('agent');p.setDefaultTimeout(15000);
    const b=await bridge(),resume=cycles(b,await b.get());
    const initial=(await b.get('/supervision')).lease;
    assert.equal(initial.state,'cooling');
    const tick=Math.max(initial.cooldown+1,Date.now());
    result.clock={restart:initial.state,epoch:initial.epoch,deadline:initial.cooldown,tick};
    app.server.runtime.advance(initial.cooldown-1);
    assert.equal((await b.get('/supervision')).lease.state,'cooling');
    const early=await resume.adjust(await resume.getCycle(),'associate',{taskId:'srv'},400);
    assert.equal(early.error,'INVALID');assert.match(early.message,/请先恢复调度权/);
    result.clock.early=early.message;
    assert.equal((await resume.getCycle()).issued,1);
    for(let i=0;i<5;i++)app.server.runtime.advance(tick+i*50);
    const lease=(await b.get('/supervision')).lease;
    result.clock.recovered=lease.state;result.clock.activeEpoch=lease.epoch;
    assert.equal(lease.state,'active');assert.ok(lease.epoch>initial.epoch);
    const u=await resume.getCycle(),u0=u.steps[0];
    result.recovery={intent:intent.id,cycle:u.id,task:u0.task,status:u0.status,manual:u0.manualReview,issued:u.issued,run:u0.run,
      inspection:u0.inspection?.id,head:head(),pending:(await b.get('/versions')).pending};
    assert.equal(u.id,c.id);assert.equal(u0.run,s.run);assert.equal(u.issued,1);
    assert.equal(u0.inspection.id,s.inspection.id);assert.ok(u0.hold&&u0.manualReview);
    assert.equal(head(),result.interruption.revision);
    assert.deepEqual(result.recovery.pending,pending.pending);
    await panel(p,'cycles');
    const text=await p.locator('#ag-coop').innerText();
    assert.match(text,/待复核/);assert.match(text,/自动合并已停用/);
    assert.ok(!text.includes(f.pin)&&!text.includes(f.code)&&!text.includes(f.root));
    await p.getByText(/自动合并已停用/).first().scrollIntoViewIfNeeded();
    await p.screenshot({path:out+'.png'});
    result.step='reconcile';
    const request={id:intent.id,confirmed:true,reason:'示例 · 原分支已变，不可谎报未交付。'};
    const denied=await b.post('/delivery/reconcile',{...request,action:'discard'},409);
    assert.equal(denied.error,'PARTIAL');
    await co(p,'checkVersion');await screen(p,'versions');
    await co(p,'settle');await screen(p,'settle');
    await p.fill('#ag-coop [name=reason]','示例 · 用户席位已核对原分支、实际文件与测试证据。');
    await p.check('#ag-coop [name=confirm]');await apply(p);await screen(p,'versions');
    const after=await b.get('/versions');
    assert.equal(after.pending.length,0);assert.equal(after.items.length,1);
    const version=after.items[0];assert.equal(version.revision,head());assert.equal(version.id,intent.id);
    const replay=await b.post('/delivery/reconcile',{...request,action:'verify'},409);
    assert.equal(replay.error,'NOT_PENDING');
    assert.equal((await resume.getCycle()).issued,1);
    assert.equal((await host(p)).project.tasks.find(x=>x.id==='srv').status,'todo');
    result.step='associate';
    const held=await resume.getCycle();
    const confirmed=await resume.adjust(held,'associate',{taskId:'srv'});
    assert.equal(confirmed.steps[0].run,s.run);
    for(let i=0;i<5;i++)app.server.runtime.advance(Math.max(tick+250,Date.now())+i*50);
    const gate=await resume.getCycle();
    result.final={status:gate.status,step:gate.steps[0].status,issued:gate.issued,reason:gate.steps[0].reason,head:head(),
      versions:(await b.get('/versions')).items.length,manualReconcile:true,userSigned:gate.gates.some(g=>g.kind==='user-signed'),
      decision:denied.error,duplicate:replay.error,personalUnchanged:await p.evaluate(()=>localStorage.getItem(STORAGE_KEY))===origin};
    assert.equal(gate.status,'gate');assert.equal(gate.steps[0].status,'passed');
    assert.equal(gate.issued,1);assert.equal(gate.steps[0].integration.revision,result.interruption.revision);
    assert.equal(head(),result.interruption.revision);assert.equal(result.final.versions,1);assert.equal(result.final.userSigned,false);
    const evidence=gate.gates.find(g=>g.id===gate.activeGate).report.details[0];
    assert.equal(evidence.rule.rechecked,true);assert.equal(evidence.rule.id,s.inspection.id);
    assert.equal(evidence.approval,s.inspection.approval);
    await p.locator('#ag-coop .co-nav [data-tab=cycles]').click();await screen(p,'cycles');
    const updated=await p.locator('#ag-coop').innerText();
    assert.ok(updated.includes('Git 已合并')&&!updated.includes('自动合并已停用'));
    assert.ok(updated.includes('中断后已核对实际交付')&&updated.includes('规则判定'));
    const summary=(await require('./host-ui.cjs').file(p,'summaryMD')).toString('utf8');
    assert.ok(summary.includes('中断后已核对实际交付')&&summary.includes('规则判定 '+evidence.approval));
    result.final.rule=evidence.rule;result.final.markdown=true;
    assert.equal((await host(p)).project.tasks.find(x=>x.id==='srv').status,'done');
    assert.equal(git(f.root,'status','--porcelain'),'');assert.ok(result.final.personalUnchanged);
    await b.post('/sources/revoke');await b.post('/execution/revoke');
    result.step='done';result.passed=true;
  }catch(e){
    const message=e.message?.match(/HTTP (\d{3}).*?"error":"([A-Z_]+)","message":"([^"]+)"/);
    result.fault={type:e.name,code:e.code,at:e.stack?.match(/live-merge-fault\.cjs:\d+/)?.[0],
      status:message?.[1],api:message?.[2],reason:message?.[3]?.match(/^[\p{Script=Han}，。]{1,90}$/u)?.[0]};
    console.error(result.step,result.fault);
    if(e.name==='AssertionError'&&typeof e.actual==='string'&&/^[a-z_-]{1,30}$/.test(e.actual))console.error(e.actual);
  }finally{
    files.finish=finish;
    try{
      for(const done of cleanup)await done();
      if(app)await app.stop();
      clean(base);
    }catch(e){result.cleanupError=e.code||e.name;}
    result.cleaned=!fs.existsSync(base);
    fs.writeFileSync(out,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
    console.log(result.step,result.passed,result.cleaned);
    if(!result.passed||!result.cleaned)process.exitCode=1;
  }
}
if(require.main===module){
  const [flag,exe,model,out]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');assert.ok(model.startsWith('ollama/')&&path.isAbsolute(out)&&!fs.existsSync(out));
  rehearse(exe,model,out).catch(()=>{process.exitCode=1;});
}
