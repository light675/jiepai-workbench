'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lab,click,closed,ready,read,task,nav}=require('../../qa/ui-agent.cjs');
const {until}=require('../../qa/lab.cjs');
const {configFixture}=require('../../qa/real-lab.cjs');
async function setup(t,scenario='success',browserSettings={}){
  const f=configFixture(t,scenario);
  const app=await lab(t,{env:f.env,driver:f.driver},browserSettings);
  const p=await app.tab('overview',ready());
  await p.evaluate(async config=>{
    const scope=await AgentWorkflow.ensure('p');
    await AgentClient.request('/teams',{...scope,action:'save',expectedRevision:0,config});
  },f.config);
  await nav(p,'agent');await click(p,'task','b');
  await click(p,'local','b');
  const form=p.locator('#ag-local');
  const submit=()=>form.locator('[type=submit]').click();
  const action=op=>form.locator('[data-exec='+op+']').click();
  await form.locator('[name=code]').fill(f.code);
  await submit();await form.locator('[name=resource]').waitFor();
  async function preview(resource='opencode'){
    await form.locator('[name=resource]').selectOption(resource);
    await action('probe');
    await form.getByText(/节点已核对/).waitFor();
    await form.locator('[name=member]').selectOption(f.writer.id);
    if(await form.locator('[name=goal]').isEditable()){
      await form.locator('[name=goal]').fill('将重试次数调整到三次');
      await form.locator('[name=acceptance]').fill('复核上限与重试');
    }
    await submit();
    await form.locator('[name=confirm]').waitFor();
    assert.match(await form.innerText(),/return 1;/);
    await form.locator('[name=confirm]').check();
  }
  return {...f,...app,p,form,action,submit,preview};
}
test('V4-04 · Edge 从授权到预览、差异、人工审核和进度回写，替身明确标注，授权码不留存',async t=>{
  const {p,form,submit,preview,code}=await setup(t);
  await preview();
  assert.match(await form.innerText(),/验收环境 · 进程替身/);
  assert.match(await form.innerText(),/不会合并或发布/);
  await submit();await closed(p);
  await p.locator('.ex-receipt .ex-plus').waitFor({timeout:11000});
  assert.equal(await p.locator('.ex-plus').innerText(),'return 3;');
  assert.match(await p.locator('.ex-receipt').innerText(),/退出码 0/);
  await p.locator('[data-ag-note]').fill('已核对副本真实位置');await click(p,'progress');
  await p.locator('.ag-receipt').waitFor();
  const current=await task(p);
  assert.equal(current.status,'todo');assert.equal(current.progressLog.length,1);
  assert.match(current.progressLog[0].note,/模拟/);
  const storage=await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage]));
  assert.ok(!storage.includes(code));
  await nav(p,'tasks');assert.equal((await task(p)).progressLog.length,1);
});
test('V4-04 · Edge 关闭所有页面后服务仍完成并可重开核对，只读任务不会写入原项目',async t=>{
  const {p,form,submit,preview,tab}=await setup(t);
  const before=await read(p);
  await preview('codex');
  const submitted=p.waitForResponse(r=>r.url().endsWith('/api/agent/runs')&&r.request().method()==='POST');
  await submit();
  const created=await (await submitted).json();assert.equal(created.status,'queued');
  await p.close();
  const next=await tab('agent');
  await until(next,async id=>(await AgentClient.request('/runs/'+id)).status==='succeeded',created.id,12000);
  await click(next,'history');await click(next,'run',created.id);
  await next.locator('.ex-receipt').getByText(/副本内容未变化/).waitFor();
  assert.deepEqual(await read(next),before);
  await click(next,'local','b');
  await next.locator('[data-exec=revoke]').click();await next.locator('#ag-local [type=submit]').click();await closed(next);
  assert.equal(await next.evaluate(async()=>(await AgentClient.request('/execution?'+new URLSearchParams(AgentWorkflow.scope()))).authorized),false);
});
test('V4-04 · Edge 停止与重试控制忠实区分 CLI 和模拟器',async t=>{
  const {p,submit,preview,form}=await setup(t,'slow',{viewport:{width:1280,height:750}});
  await preview();await submit();await closed(p);
  await p.locator('[data-ag=cancel]').waitFor();
  assert.equal(await p.locator('[data-ag=pause-run]').count(),0);
  await click(p,'cancel');await p.locator('[data-ag=local-retry]').waitFor({timeout:12000});
  await click(p,'local-retry');
  await form.locator('[name=goal]').waitFor();
  assert.equal(await form.locator('[name=goal]').isEditable(),false);
});
test('V4-04 · Edge 预检失效保留原因，不允许继续确认',async t=>{
  const {p,form,action}=await setup(t,'missing');
  await action('probe');
  await form.locator('.form-error').getByText(/模型不可用/).waitFor();
  assert.ok(await form.locator('[type=submit]').isDisabled());
  assert.equal(await p.evaluate(async()=>(await AgentClient.request('/runs?'+new URLSearchParams(AgentWorkflow.scope()))).records.length),0);
});
