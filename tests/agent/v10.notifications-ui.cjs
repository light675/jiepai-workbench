'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lab}=require('../../qa/ui-agent.cjs'),{transfer}=require('../../qa/coop.cjs');
const {co,screen,apply,confirm,panel,active}=require('../../qa/host-ui.cjs');
const {until}=require('../../qa/lab.cjs');
const input=(p,k,v)=>p.locator('#ag-coop [name="'+k+'"]'+(v?'[value="'+v+'"]':''));
const act=(p,k,id)=>p.locator('#ag-coop [data-co="'+k+'"][data-key="'+id+'"]').click();
const tab=async(p,key)=>{await p.locator('#ag-coop .co-nav [data-tab="'+key+'"]').click();await screen(p,key);};
const read=p=>p.evaluate(()=>AgentClient.request('/notifications?'+new URLSearchParams(AgentWorkflow.scope())));
async function connect(p,mode='online'){
  await act(p,'configure','simulation');await screen(p,'notificationConnection');
  await input(p,'mode').selectOption(mode);await input(p,'enabled').check();await confirm(p);await screen(p,'notifications');
}
test('V10-03 · Edge 连接检查、引用配置、获准测试、丢回执只查原请求、冻结目标',async t=>{
  const app=await lab(t,{manualClock:true}),p=await app.tab('agent',transfer());
  await panel(p,'notifications');
  await act(p,'check','oracle');await screen(p,'notificationCheck');
  assert.match(await p.locator('#ag-coop .co-body').innerText(),/实机联调待完成/);
  await co(p,'back');await act(p,'configure','oracle');await screen(p,'notificationConnection');
  assert.equal(await input(p,'enabled').count(),0);
  await input(p,'profile').fill('existing-bot');await input(p,'credentialRef').fill('vault:bot-main');
  await confirm(p);await screen(p,'notifications');
  await connect(p,'lost');await co(p,'addTarget');await screen(p,'notificationAdd');await apply(p);await screen(p,'notificationTarget');
  await input(p,'destination').fill('check-only');await confirm(p);await screen(p,'notifications');
  await co(p,'write');await screen(p,'notificationPreview');assert.equal((await read(p)).outbox.length,0);
  await confirm(p);await screen(p,'notificationLog');app.server.runtime.advance();
  await until(p,async()=>(await AgentClient.request('/notifications?'+new URLSearchParams(AgentWorkflow.scope()))).counts.unknown===1);
  await co(p,'reload');await co(p,'lookup');await screen(p,'notificationLookup');await confirm(p);await screen(p,'notificationLog');
  const v=await read(p);assert.equal(v.outbox.length,1);assert.equal(v.counts.simulated,1);assert.equal(v.outbox[0].attempts,1);
  await co(p,'back');await co(p,'stop');await screen(p,'notificationStop');await confirm(p);await screen(p,'notifications');
  assert.equal((await read(p)).items[0].active,false);
});
test('V10-07 · Edge 自动化与通知十二屏，五档宽度，明暗模式、可访问帮助与内容宽度',async t=>{
  const app=await lab(t,{manualClock:true}),p=await app.tab('agent',transfer());
  let screens=0;
  async function inspect(){
    for(const mode of ['light','dark']){
      await p.evaluate(x=>{appearance.mode=x;applyAppearance();},mode);
      for(const [width,height] of [[320,610],[390,780],[680,480],[1024,720],[1440,900]]){
        await p.setViewportSize({width,height});
        const info=await p.locator('#ag-coop').evaluate(async form=>{
          await document.fonts.ready;await new Promise(requestAnimationFrame);
          const selected=[form,...form.querySelectorAll('.co-main,.co-body,.co-pair,.co-title,.co-picker,.rp-group,.rp-item,.rp-checks,.rp-condition,.rp-details,.rp-upcoming,.dialog-actions')];
          return {over:selected.filter(n=>n.clientWidth&&n.scrollWidth-n.clientWidth>2).map(n=>[n.className,n.scrollWidth-n.clientWidth]),
            help:!!form.querySelector('.co-heading .help-button'),screen:form.dataset.screen,bottom:form.getBoundingClientRect().bottom};
        });
        assert.ok(!info.over.length&&info.help&&info.bottom<=height+1,JSON.stringify({width,height,...info}));screens++;
      }
    }
  }
  await active(p);await panel(p,'notifications');await inspect();await connect(p);
  await co(p,'addTarget');await screen(p,'notificationAdd');await inspect();await input(p,'purpose').selectOption('project');
  await apply(p);await screen(p,'notificationTarget');await input(p,'quietOn').check();await inspect();
  await input(p,'destination').fill('project-one');await input(p,'event','custom').check();await confirm(p);await screen(p,'notifications');
  await co(p,'write');await screen(p,'notificationWrite');await input(p,'kind').selectOption('custom');await inspect();
  await input(p,'text').fill('证据已齐全，请复核进度');await apply(p);await screen(p,'notificationPreview');await inspect();
  await confirm(p);await screen(p,'notificationLog');await inspect();
  await tab(p,'rules');await inspect();await co(p,'policy');await screen(p,'rulePolicy');
  await input(p,'allow','inspect').check();await input(p,'projectOn').check();await inspect();
  await confirm(p);await screen(p,'rules');
  await co(p,'newRule');await screen(p,'ruleNew');await inspect();
  await apply(p);await screen(p,'ruleEdit');await co(p,'add');await input(p,'whenOn').check();await inspect();
  await apply(p);await screen(p,'rulePreview');await inspect();
  await confirm(p);await screen(p,'rules');await co(p,'history');await screen(p,'ruleHistory');await inspect();
  assert.equal(screens,120);
});
