'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lab,click,legacyProject}=require('../../qa/ui-agent.cjs'),{active,host,confirm,screen}=require('../../qa/host-ui.cjs');
const {transfer}=require('../../qa/coop.cjs'),{spec}=require('../../qa/cycles.cjs'),{refs}=require('../../qa/hosting.cjs');
const {stable}=require('../../dist/project-access.js'),{hash}=require('../../agent/database.cjs');
async function download(p,op){
  const [d]=await Promise.all([p.waitForEvent('download'),p.locator('.cy-delivery [data-co="'+op+'"]').click()]);
  assert.match(d.suggestedFilename(),/^jiepai-demo-delivery-[a-f0-9]{12}\.(md|json)$/);
  return require('node:fs').readFileSync(await d.path(),'utf8');
}
async function ready(p,server){
  const h=await active(p);
  const plan=spec('project',{goal:'示例断线重连 ![外部](https://example.invalid) <img src=x>'});
  await p.evaluate(async f=>{
    const src=AgentWorkflow.scope(),body={...src,...f};
    const v=await AgentClient.request('/cycles/preview',body);
    await AgentClient.request('/cycles/start',{...body,proof:v.proof,confirmed:true,requestId:crypto.randomUUID()});
  },{...refs(h),plan});
  for(let i=1;i<=20;i++)server.runtime.advance(Date.now()+i*2800);
  await click(p,'coop','cycles');
  await p.locator('[data-cycle-state=final]').waitFor();
}
test('V10 · Edge 最终签收前后，Markdown 与 JSON 分离演练、用户决定和仍待处理的业务记录',async t=>{
  const {tab,server}=await lab(t,{manualClock:true}),p=await legacyProject(tab,transfer());
  await ready(p,server);
  const r=p.locator('.cy-delivery');
  assert.match(await r.innerText(),/演练 · 最终交付 · 待用户确认/);
  assert.match(await r.innerText(),/仍有 1 条需求、1 条缺陷未完成/);
  assert.equal(await r.locator('.cy-checks li').count(),4);
  const md=await download(p,'summaryMD');
  assert.match(md,/本次仅为隔离演练/);assert.doesNotMatch(md,/!\[外部\]|<img/);
  const old=JSON.parse(await download(p,'proofJSON'));
  assert.equal(old.confirmation,null);assert.equal(old.simulation,true);assert.equal(old.status,'待用户确认');
  assert.equal(hash(stable(old.gate.report)),old.gate.digest);assert.ok(md.includes(old.gate.digest));
  assert.equal(old.gate.report.details.length,4);
  const prev=await host(p);assert.equal(prev.revision,5);
  await p.locator('[data-co=control][data-key=sign]').click();await screen(p,'cycleChange');
  await p.locator('#ag-coop [name=reason]').fill('演练核对完成');
  await confirm(p);await screen(p,'cycles');
  await p.locator('[data-cycle-state=signed]').waitFor();
  const signed=JSON.parse(await download(p,'proofJSON'));
  assert.equal(signed.gate.digest,old.gate.digest);assert.equal(signed.confirmation.report.proof,old.gate.digest);
  assert.equal(signed.confirmation.kind,'user-signed');
  assert.equal(hash(stable(signed.confirmation.report)),signed.confirmation.digest);
  assert.match(await download(p,'summaryMD'),/用户意见 · 演练核对完成/);
  assert.deepEqual((await host(p)).project,prev.project);
});
