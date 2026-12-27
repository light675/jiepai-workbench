'use strict';
// Operator explicitly opts into this desktop rehearsal. Use a disposable project and browser profile.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {tmp,clean,edge}=require('./lab.cjs');
const {desktop}=require('./desktop-session.cjs');
const {co,panel,screen,apply,active,host}=require('./host-ui.cjs');
const {git}=require('./engineering.cjs');
const Z=require('./ztransfer.cjs');
const {hash}=require('../agent/database.cjs');
const input=(p,k)=>p.locator('#ag-coop [name="'+k+'"]');
async function exercise(exe,model,out,portable){
  const base=tmp(),cleanup=[],t={after(fn){cleanup.unshift(fn);}};
  const data={at:new Date().toISOString(),step:'setup',passed:false,model,version:10,scope:'独立示例，用户界面实测，合成任务和临时 Git'};
  let p,f,get,post;
  try{
    f=Z.authorize(base,exe,model);
    const app=await desktop(t,path.join(base,'runtime'),{execution:f.env.JIEPAI_EXEC_CONFIG,engineering:f.env.JIEPAI_ENGINE_CONFIG,portable});
    data.desktop={portable:!!portable,version:app.health.version,real:app.health.configured.real};
    const {tab,browser}=await edge(t,app);data.browser=browser.version();
    p=await tab('agent',Z.workspace());p.setDefaultTimeout(15000);
    const s=await p.evaluate(()=>AgentWorkflow.ensure('p'));
    post=(api,body={})=>p.evaluate(({api,body})=>AgentClient.request(api,body),{api,body:{...s,...body}});
    get=async(api,fields={})=>p.evaluate(path=>AgentClient.request(path),api+'?'+new URLSearchParams({...s,...fields}));
    const field=name=>input(p,name);
    data.step='authorization';
    await post('/teams',{action:'save',expectedRevision:0,config:f.team.config});
    await post('/execution/activate',{code:f.code});
    await post('/sources/activate',{code:f.pin});
    const baseline=await post('/sources/preview',{key:'main'});
    await post('/sources/bind',{key:'main',proof:baseline.proof,create:false,confirmed:true});
    const probe=await post('/execution/probe',{resource:'lab-patch'});
    assert.ok(!probe.fixture&&probe.stage!=='failed');
    data.probe={stage:probe.stage,version:probe.version};
    const cli=await get('/execution'),j=cli.files.indexOf(Z.files[0]);
    assert.ok(j>=0&&cli.authorized&&!cli.fixture);
    await p.reload();
    const original=await p.evaluate(()=>localStorage.getItem(STORAGE_KEY));
    data.step='hosting';
    await active(p);
    data.step='draft';
    await panel(p,'cycles');await co(p,'create');await screen(p,'cycleNew');
    await field('executor').selectOption('cli');
    await field('mode').selectOption('stage');
    await field('limits').fill('只调整示例服务端，不准调用工具、联网、发布或签收。');
    await field('acceptance').fill('断线后按编号查到两条已传分片。');
    const due=new Date(Date.now()+1800000);
    await field('deadline').fill(new Date(due.getTime()-due.getTimezoneOffset()*60000).toISOString().slice(0,16));
    await co(p,'clear');await p.locator('#ag-coop [name=pick][value=srv]').check();
    await apply(p);await screen(p,'cycleItems');
    data.step='files';
    await field('job0').fill('把 receiptMode=volatile 精确改为 receiptMode=durable。evidence 和 before 逐字取原文 receiptMode=volatile。');
    await field('criterion0').fill('断线后按上传编号查询到 0 和 1 两个已提交分片。');
    await p.locator('#ag-coop label.co-check').filter({hasText:'改副本'}).locator('[name=actors0]').first().check();
    await field('file0_'+j).selectOption('sha256');
    const expected=hash('receiptMode=durable\n');
    await field('want0_'+j).fill(expected);
    assert.equal(await field('deliver0').isChecked(),false);
    await field('deliver0').check();await field('test0').selectOption('server');
    await field('expect0').fill('ZTransfer server verified');await field('repair0').fill('保留上传编号，按分片序号复查。');
    data.step='preview';await apply(p);await screen(p,'cycleReview');
    const view=await p.locator('#ag-coop .cy-delivery').textContent();
    assert.ok(view.includes(expected)&&view.includes(f.commit.slice(0,12))&&view.includes('ZTransfer server verified'));
    assert.equal(await p.locator('#ag-coop [data-co=schedule]').count(),0);
    let submits=0;
    p.on('request',r=>{if(r.url().endsWith('/cycles/start'))submits++;});
    await field('checked').check();await apply(p);
    await p.locator('#ag-coop .form-error:not([hidden])').waitFor({timeout:4000});
    assert.equal((await get('/cycles/status')).active,false);assert.equal(submits,0);
    assert.equal(git(f.root,'rev-parse','HEAD'),f.commit);data.noSubmissionWithoutApproval=true;
    data.step='consent';
    await field('deliveryConfirm').check();
    const started=p.waitForResponse(r=>r.url().endsWith('/cycles/start'));
    await apply(p);const response=await started;assert.equal(response.status(),200);
    await screen(p,'cycles');
    assert.equal(submits,1);data.step='wait-for-gate';
    let c;const until=Date.now()+560000;
    while(Date.now()<until){
      c=(await get('/cycles')).current;
      if(c.status!=='running'||c.steps.some(t=>t.hold))break;
      await pause(500);
    }
    data.end={status:c.status,task:c.steps[0].task,issued:c.issued,reason:c.steps[0].reason,hold:c.steps[0].hold};
    assert.equal(c.status,'gate');assert.ok(!c.spec.simulated);
    assert.equal(c.steps.length,1);assert.equal(c.steps[0].status,'passed');
    assert.ok(c.steps[0].integration?.revision);
    assert.equal(git(f.root,'rev-parse','HEAD'),c.steps[0].integration.revision);
    assert.equal(git(f.root,'rev-parse','HEAD^'),f.commit);
    assert.equal(git(f.root,'status','--porcelain'),'');
    assert.equal(hash(fs.readFileSync(path.join(f.root,Z.files[0]))),expected);
    const manifest=await get('/changes',{id:c.steps[0].previous});
    assert.deepEqual(manifest.ledger.map(v=>v.actor),['rule:director','rule:audit','rule:test']);
    assert.equal(manifest.ledger[2].payload.before.stage,'fail');assert.equal(manifest.ledger[2].payload.after.stage,'pass');
    data.evidence={submitted:submits,rule:c.steps[0].inspection,merged:c.steps[0].integration,
      userSigned:c.gates.some(g=>g.kind==='user-signed'),file:Z.files[0],expected};
    assert.equal(data.evidence.userSigned,false);
    assert.equal((await host(p)).project.tasks.find(t=>t.id==='srv').status,'done');
    assert.equal(await p.evaluate(()=>localStorage.getItem(STORAGE_KEY)),original);
    data.step='screen';
    await co(p,'reload');await p.locator('[data-cycle-state=gate]').waitFor();
    await p.getByText(/Git 已合并/).first().scrollIntoViewIfNeeded();
    const shown=await p.locator('#ag-coop').innerText();assert.ok(!shown.includes(f.pin)&&!shown.includes(f.code)&&!shown.includes(f.root));
    await p.screenshot({path:out+'.png'});
    await post('/sources/revoke');await post('/execution/revoke');
    data.step='complete';data.passed=true;
  }catch(e){
    if(p)try{
      const alert=await p.locator('#ag-coop .form-error').first().textContent({timeout:800});
      if(alert&&!alert.includes(f.root)&&!alert.includes(f.pin)&&!alert.includes(f.code))data.hint=alert.slice(0,180);
    }catch{}
    data.location=e.stack.split('\n').find(s=>s.includes('live-delivery.cjs:'))?.match(/live-delivery\.cjs:\d+/)?.[0];
    data.error=e.name;
    throw e;
  }finally{
    for(const fn of cleanup)try{await fn();}catch(e){data.cleanupError=e.name;data.passed=false;}
    if(!data.cleanupError)clean(base);
    data.cleaned=!fs.existsSync(base);
    fs.writeFileSync(out,JSON.stringify(data,null,2),{flag:'wx',mode:0o600});
    console.log('Edge',data.step,data.end?.status,data.passed,data.cleaned);
    if(!data.cleaned||!data.passed)process.exitCode=1;
  }
}
if(require.main===module){
  const [flag,exe,model,out,portable]=process.argv.slice(2);
  assert.equal(flag,'--authorized-local-only');assert.ok(model.startsWith('ollama/')&&!fs.existsSync(out)&&!fs.existsSync(out+'.png'));
  exercise(exe,model,out,portable).catch(e=>{console.error(e.name,e.code||'');process.exitCode=1;});
}
