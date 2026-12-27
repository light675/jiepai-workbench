'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {legacyProject}=require('../../qa/ui-agent.cjs');
const {lab,click}=require('../../qa/ui-agent.cjs');
const {transfer}=require('../../qa/coop.cjs');
const {until}=require('../../qa/lab.cjs');
const {co,apply,screen,confirm,panel,host,active}=require('../../qa/host-ui.cjs');
const field=(p,name)=>p.locator('#ag-coop [name="'+name+'"]');
const show=(p,status)=>p.locator('[data-cycle-state="'+status+'"]').waitFor();
const raw=p=>p.evaluate(()=>localStorage.getItem(STORAGE_KEY));
const details=p=>p.evaluate(async()=>(await AgentClient.request('/cycles?'+new URLSearchParams(AgentWorkflow.scope()))).current);
const control=async(p,action,task='')=>{
  await p.locator('[data-co=control][data-key="'+action+'"]'+(task?'[data-task="'+task+'"]':'')).first().click();
  await screen(p,'cycleChange');
  await field(p,'reason').fill('复核现有阶段与原始证据');
};
async function act(p,action,status){
  await control(p,action);
  await confirm(p);await screen(p,'cycles');await show(p,status);
}
function rollout(server){
  let clock=Date.now();
  return (n=1)=>{for(let i=0;i<n;i++)server.runtime.advance(clock+=2700);};
}
async function open(p,mode='stage',executor='mock'){
  await panel(p,'cycles');await co(p,'create');await screen(p,'cycleNew');
  assert.equal(await p.locator('#ag-coop .co-body').evaluate(el=>el.scrollTop),0);
  await field(p,'executor').selectOption(executor);await field(p,'mode').selectOption(mode);
  await field(p,'goal').fill('完成双端断线恢复');
  await field(p,'limits').fill('不得离开隔离项目，不发布数据');
  await field(p,'acceptance').fill('两端均通过预先规定的核验');
  await field(p,'arrange').selectOption('manual');
  await field(p,'parallel').fill('2');
}
async function preview(p){
  await apply(p);await screen(p,'cycleItems');
  for(let i=0;i<4;i++){
    await field(p,'phase'+i).fill(i<2?'1':'2');
    await field(p,'member'+i).selectOption(['gamma','beta','gamma','nova'][i]);
  }
  await apply(p);await screen(p,'cycleReview');
}
async function begin(p,mode){
  await open(p,mode);await preview(p);await confirm(p);await show(p,'running');
}
test('V8-02 · Edge 两个阶段逐段确认，开启下一阶段与签收均需另行动作',async t=>{
  const {tab,server}=await lab(t,{manualClock:true});
  const p=await legacyProject(tab,transfer()),original=await raw(p),pump=rollout(server);
  await active(p);await begin(p,'stage');
  pump(12);
  await co(p,'reload');await show(p,'gate');
  const first=await details(p);
  assert.equal(first.issued,2);assert.equal(first.phase,1);
  await act(p,'confirm','ready');pump(4);assert.equal((await details(p)).issued,2);
  await act(p,'startNext','running');pump(12);await co(p,'reload');await show(p,'gate');
  assert.equal((await details(p)).phase,2);
  await act(p,'confirm','final');assert.equal((await details(p)).gates.some(x=>x.kind==='user-signed'),false);
  await act(p,'sign','signed');assert.equal((await details(p)).gates[0].kind,'user-signed');
  assert.equal((await host(p)).revision,5);assert.equal(await raw(p),original);
});
test('V8-03 · Edge 全项目模式关闭全部页面，服务推进两个阶段，重开待签收，个人工作区原文不变',async t=>{
  const {tab,server,context}=await lab(t,{manualClock:true});
  const p=await legacyProject(tab,transfer()),original=await raw(p),pump=rollout(server);
  await active(p);await begin(p,'project');
  assert.equal((await host(p)).revision,1);
  await p.close();assert.equal(context.pages().length,0);
  pump(24);
  const next=await tab('agent');
  await until(next,()=>document.querySelector('#save-status').textContent.includes('托管主本 · r5'));
  await click(next,'coop','cycles');await show(next,'final');
  const c=await details(next);
  assert.equal(c.gates.filter(x=>x.kind==='phase-verified').length,2);
  assert.equal(c.gates.some(x=>x.kind==='user-signed'),false);
  assert.equal(await raw(next),original);
  assert.ok((await host(next)).project.tasks.every(t=>t.status==='done'));
});
test('V8-02 · Edge 计划优先级、模式变更预览，暂停与接管，原有运行和依据保留',async t=>{
  const {tab,server}=await lab(t,{manualClock:true});
  const p=await legacyProject(tab,transfer()),pump=rollout(server);
  await active(p);await begin(p,'stage');
  await control(p,'priority','join');
  await field(p,'priority').fill('320');
  await apply(p);await screen(p,'cycleImpact');await confirm(p);await show(p,'running');
  assert.equal((await details(p)).spec.items.find(t=>t.id==='join').priority,320);
  await control(p,'mode');await apply(p);await screen(p,'cycleImpact');
  assert.equal((await details(p)).spec.mode,'stage');
  await confirm(p);await show(p,'running');
  assert.equal((await details(p)).spec.mode,'project');
  pump();await co(p,'reload');await act(p,'pause','paused');
  pump(5);assert.equal((await details(p)).attempts.length,0);
  await act(p,'resume','running');
  await act(p,'takeover','takeover');pump(10);
  const c=await details(p);
  assert.equal(c.status,'takeover');assert.equal(c.versions.length,3);assert.equal(c.issued,2);
  assert.equal((await host(p)).revision,1);
});


test('V8-03 · Edge 在项目托管中配置逐文件核验，启动进程替身，凭摘要通过，仍然标为演练',async t=>{
  const {configFixture,codeText}=require('../../qa/real-lab.cjs');
  const {ready}=require('../../qa/ui-agent.cjs');
  const {hash}=require('../../agent/database.cjs');
  const f=configFixture(t),app=await lab(t,{env:f.env,driver:f.driver});
  const p=await legacyProject(app.tab,ready());
  const before=await raw(p);
  await p.evaluate(async({code,config})=>{
    const scope=await AgentWorkflow.ensure('p');
    await AgentClient.request('/teams',{...scope,action:'save',expectedRevision:0,config});
    await AgentClient.request('/execution/activate',{...scope,code});
    await AgentClient.request('/execution/probe',{...scope,resource:'opencode'});
  },{code:f.code,config:f.config});
  await p.reload();await active(p);
  await open(p,'project','cli');await apply(p);await screen(p,'cycleItems');
  await field(p,'criterion0').fill('核实修改后的完整摘要');
  await field(p,'actors0').first().check();
  await field(p,'file0_0').selectOption('sha256');
  await field(p,'want0_0').fill(hash(codeText.replace('return 1;','return 3;')));
  await field(p,'external').check();
  await apply(p);await screen(p,'cycleReview');
  assert.match(await p.locator('#ag-coop').innerText(),/演练/);
  await confirm(p);await screen(p,'cycles');
  await until(p,async()=>{const c=await AgentClient.request('/cycles?'+new URLSearchParams(AgentWorkflow.scope()));return c.current.status==='final';},undefined,18000);
  await co(p,'reload');await show(p,'final');
  const c=await details(p);
  assert.ok(c.spec.simulated);assert.equal(c.attempts[0].score,1);
  assert.equal((await host(p)).revision,2);assert.equal(await raw(p),before);
});


test('V8-07 · Edge 两种主题五档宽度，托管、计划、验收、预算、看门狗和接口分析等十二屏',async t=>{
  const {tab,server}=await lab(t,{manualClock:true}),w=transfer();
  w.projects[0].name='ZTransfer · 双端阶段进度'.repeat(5);
  w.projects[0].tasks[4].title='HTTPTransferTest'.repeat(5);
  const p=await legacyProject(tab,w),pump=rollout(server);
  let count=0;
  async function inspect(){
    for(const mode of ['light','dark']){
      await p.evaluate(mode=>{appearance.mode=mode;applyAppearance();},mode);
      for(const [width,height] of [[320,610],[390,800],[680,460],[1024,740],[1440,910]]){
        await p.setViewportSize({width,height});
        const out=await p.locator('#ag-coop').evaluate(async form=>{
          await document.fonts.ready;await new Promise(requestAnimationFrame);
          const selected=[form,...form.querySelectorAll('.co-main,.co-body,.cy-item,.hs-summary,.cp-limits,.co-pair,.dialog-actions,.co-title,.co-picker,.co-row,.co-entry')];
          const over=selected.filter(n=>n.clientWidth&&n.scrollWidth-n.clientWidth>2).map(n=>[n.className,n.scrollWidth-n.clientWidth]);
          return {over,screen:form.dataset.screen,height:form.getBoundingClientRect().bottom,width:form.offsetWidth,
            help:!!form.querySelector('.co-heading .help-button')};
        });
        assert.ok(!out.over.length&&out.help&&out.height<=height+1&&out.width<=width,JSON.stringify({width,height,...out}));
        count++;
      }
    }
  }
  const to=name=>require('../../qa/ui-agent.cjs').openPanel(p,name);
  await active(p);await panel(p,'hosting');await inspect();
  await to('cycles');await co(p,'create');await screen(p,'cycleNew');await inspect();
  await field(p,'limits').fill('不得离开测试范围');await field(p,'acceptance').fill('两端均有证据');
  await apply(p);await screen(p,'cycleItems');await inspect();
  await apply(p);await screen(p,'cycleReview');await inspect();
  await confirm(p);await show(p,'running');await inspect();
  pump(30);await co(p,'reload');await show(p,'gate');await inspect();
  await control(p,'confirm');await inspect();
  await to('capacity');await inspect();
  await co(p,'account');await screen(p,'capRules');await inspect();
  await to('supervision');await inspect();
  await to('shapes');await inspect();
  await co(p,'grant');await screen(p,'shapeGrant');await inspect();
  assert.equal(count,120);
});
