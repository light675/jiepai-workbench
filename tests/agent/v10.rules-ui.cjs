'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lab}=require('../../qa/ui-agent.cjs'),{transfer}=require('../../qa/coop.cjs');
const {co,screen,apply,confirm,panel,active,file}=require('../../qa/host-ui.cjs');
const field=(p,key,value)=>p.locator('#ag-coop [name="'+key+'"]'+(value?'[value="'+value+'"]':''));
const view=p=>p.evaluate(()=>AgentClient.request('/rules?'+new URLSearchParams(AgentWorkflow.scope())));
async function policy(p,allow){
  await panel(p,'rules');await co(p,'policy');await screen(p,'rulePolicy');
  for(const k of allow)await field(p,'allow',k).check();
  await confirm(p);await screen(p,'rules');await p.locator('#ag-coop [data-co=newRule]').waitFor();
}
test('V10-01 · Edge 句式生成、修改条件、确认生效、下载真实备份、停用与撤销可核对',async t=>{
  const {tab,server}=await lab(t,{manualClock:true}),p=await tab('agent',transfer());
  const old=await p.evaluate(()=>localStorage.getItem(STORAGE_KEY));
  const h=await active(p);await policy(p,['backup','inspect','review']);
  await co(p,'newRule');await screen(p,'ruleNew');
  await field(p,'phrase').fill('每两小时备份，错过补跑一次');await apply(p);await screen(p,'ruleEdit');
  assert.equal(await field(p,'action').inputValue(),'backup');
  assert.equal(await field(p,'unit').inputValue(),'hour');
  await co(p,'add');await field(p,'value').fill('30');await apply(p);await screen(p,'rulePreview');
  assert.equal((await view(p)).rules.length,0);
  await confirm(p);await screen(p,'rules');
  const before=await view(p);assert.equal(before.rules.length,1);
  const time=before.rules[0].nextAt;
  server.runtime.advance(time+500);
  const v=await view(p);assert.equal(v.fires.length,1);
  assert.equal(v.fires[0].state,'done');
  await co(p,'history');await screen(p,'ruleHistory');
  const w=JSON.parse((await file(p,'backup')).toString());
  assert.deepEqual(w.projects[0],h.project);
  await co(p,'version');await screen(p,'ruleVersion');await co(p,'back');await screen(p,'ruleHistory');
  await co(p,'back');await screen(p,'rules');
  await co(p,'disable');await screen(p,'ruleStop');await confirm(p);await screen(p,'rules');
  assert.equal((await view(p)).rules[0].state,'disabled');
  await co(p,'revoke');await screen(p,'ruleStop');await confirm(p);await screen(p,'rules');
  assert.equal((await view(p)).rules[0].state,'revoked');
  assert.equal(await p.evaluate(()=>localStorage.getItem(STORAGE_KEY)),old);
});
test('V10-02 · Edge 带入已核对迭代，等待指定时刻，不提前启动或跳过用户签收',async t=>{
  const {tab,server}=await lab(t,{manualClock:true}),p=await tab('agent',transfer());
  await active(p);await policy(p,['cycle']);
  await p.locator('#ag-coop .co-nav [data-tab=cycles]').click();await screen(p,'cycles');
  await co(p,'create');await screen(p,'cycleNew');
  await field(p,'executor').selectOption('mock');await field(p,'mode').selectOption('stage');
  await field(p,'goal').fill('示例断线恢复');await field(p,'limits').fill('仅限演练，不对外提交');
  await field(p,'acceptance').fill('新建隔离工作区复核');await field(p,'arrange').selectOption('manual');
  await apply(p);await screen(p,'cycleItems');
  for(let i=0;i<4;i++){
    await field(p,'phase'+i).fill(i<2?'1':'2');
    await field(p,'member'+i).selectOption(['gamma','beta','gamma','nova'][i]);
  }
  await apply(p);await screen(p,'cycleReview');
  await co(p,'schedule');await screen(p,'ruleNew');
  await apply(p);await screen(p,'ruleEdit');
  assert.equal(await field(p,'action').inputValue(),'cycle');await apply(p);await screen(p,'rulePreview');
  const cycle=()=>p.evaluate(()=>AgentClient.request('/cycles/status?'+new URLSearchParams(AgentWorkflow.scope())));
  assert.equal((await cycle()).active,false);
  await confirm(p);await screen(p,'rules');
  const now=(await view(p)).rules[0].nextAt;
  assert.equal((await cycle()).active,false);
  for(let i=0;i<18;i++)server.runtime.advance(now+2800*i);
  const activeCycle=await cycle();assert.equal(activeCycle.status,'gate');assert.equal(activeCycle.phase,1);
  assert.equal((await view(p)).fires[0].work,activeCycle.id);
});
