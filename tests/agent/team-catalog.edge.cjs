'use strict';
// Real editor, loopback team routes and a throwaway database. Only the host's
// model directory is simulated; this suite never starts a CLI or submits work.
const test=require('node:test'),assert=require('node:assert/strict');
const {legacyProject}=require('../../qa/ui-agent.cjs');
const {lab,click,closed,ready}=require('../../qa/ui-agent.cjs');
const {until}=require('../../qa/lab.cjs');
async function setup(t,directory){
  const {tab,context}=await lab(t,{manualClock:true},{viewport:{width:400,height:760}});
  const requests=[];
  if(directory){
    await context.route('**/api/agent/health',async r=>{
      const response=await r.fetch(),json=await response.json();
      json.configured.real=true;await r.fulfill({response,json});
    });
    await context.route('**/api/agent/execution*',async r=>{
      const req=r.request();
      requests.push([req.method(),new URL(req.url()).pathname]);
      await r.fulfill({json:directory});
    });
  }
  const p=await legacyProject(tab,ready()),form=p.locator('#ag-team');
  const open=async()=>{await require('../../qa/ui-agent.cjs').openLegacyTeam(p);};
  const action=op=>form.locator('[data-team='+op+']').first().click();
  const section=k=>form.locator('[data-team=tab][data-key='+k+']').click();
  const team=()=>p.evaluate(()=>AgentClient.request('/teams?'+new URLSearchParams(AgentWorkflow.scope())));
  const save=async()=>{await form.locator('[type=submit]').click();await closed(p);return team();};
  await open();
  return {p,form,requests,open,action,section,team,save};
}
test('团队目录 · 本机 Ollama 未授权可预配、翻页多选、探测优先、单独排序并保存',async t=>{
  const catalog=Array.from({length:76},(_,i)=>'ollama/本地模型 '+i+':8b');
  const resource={channel:'opencode',terms:'role',model:'@role',localOnly:true,provider:'Ollama',account:'设备一',catalog};
  const directory={authorized:false,spaces:true,resources:[resource]};
  const {form,requests,open,action,section,save}=await setup(t,directory);
  const item=i=>form.locator('[data-catalog-index="'+i+'"]'),search=form.locator('#at-catalog-search');
  const list=form.locator('#at-role-catalog'),fallback=form.locator('[data-field=fallback]');
  assert.match(await form.locator('#at-role-state').innerText(),/先启用本项目工作区/);
  assert.equal(await list.locator('option').count(),77);
  await list.selectOption(catalog[0]);assert.equal(await form.locator('[data-billing=kind]').count(),0);
  await action('catalog');await item(0).check();await action('catalog-next');await item(25).check();
  await search.fill('本地模型 75');await item(75).check();await search.clear();
  await form.locator('#at-catalog-only').check();assert.equal(await form.locator('[data-catalog-index]').count(),3);
  const consent=form.locator('#at-catalog-consent');
  assert.doesNotMatch(await consent.locator('..').innerText(),/联网|写入|模型请求/);
  assert.equal(await form.locator('.at-editor').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
  await consent.check();await action('catalog-add');await fallback.check();
  await action('rank-down');
  const first=await save(),lead=first.config.members[0],models=first.config.models;
  assert.deepEqual(models.map(m=>m.name),[catalog[0],catalog[25],catalog[75]]);
  assert.deepEqual(lead.models,[models[1].id,models[0].id,models[2].id]);
  assert.ok(models.every(m=>m.billing?.kind==='included'));
  assert.ok(lead.fallback);assert.deepEqual(first.config.nodes[0].grants,['read']);assert.deepEqual(lead.grants,['read','coordinate']);
  resource.check={catalog:[catalog[25]]};directory.authorized=true;
  await open();assert.equal(await list.locator('option').count(),2);assert.equal(await fallback.isChecked(),true);
  await fallback.uncheck();await section('tools');assert.match(await form.locator('.at-editor').innerText(),/MCP/);
  await action('model-tab');assert.match(await form.locator('.at-picker').innerText(),/同一工作端/);
  const second=await save();assert.ok(!second.config.members[0].fallback);
  resource.check={catalog:[]};await open();await action('catalog');
  assert.match(await form.locator('#at-catalog-list').innerText(),/还没有可用目录/);
  assert.equal(await form.locator('[data-team=catalog-add]').isDisabled(),true);
  assert.deepEqual(requests,Array.from({length:3},()=>['GET','/api/agent/execution']));
});
test('团队默认 · 真实隔离服务设置、取消确认、套用生成新版本、清除默认',async t=>{
  const {p,form,open,action,section,team,save}=await setup(t);
  const versions=()=>section('versions');
  const enabled=flag=>until(p,async expected=>(await AgentClient.request('/teams?'+new URLSearchParams(AgentWorkflow.scope()))).defaults.enabled===expected,flag);
  await versions();assert.equal(await form.locator('[data-team=default-set]').isDisabled(),true);
  const first=await save();await open();await versions();
  await action('default-set');await action('no');assert.equal((await team()).defaults.enabled,false);
  await action('default-set');await action('yes');await enabled(true);
  await section('budget');await form.locator('[data-field=name]').fill('项目独立团队');await versions();
  assert.equal(await form.locator('[data-team=default-set]').isDisabled(),true);
  const changed=await save();await open();await versions();
  await action('default-apply');await action('no');assert.equal((await team()).revision,changed.revision);
  await action('default-apply');await action('yes');await closed(p);
  const restored=await team();
  assert.equal(restored.revision,changed.revision+1);assert.equal(restored.config.name,first.config.name);
  assert.equal(restored.lead,first.lead);
  await open();await versions();await action('default-clear');await action('yes');await enabled(false);
  assert.equal((await team()).revision,restored.revision);
});
test('团队目录 · 本机 Codex 与 OpenCode 共用账号，各自选模，Codex 不继承计费与推理例外',async t=>{
  const account={provider:'测试工作端',account:'共享别名'};
  const codex={...account,channel:'codex',model:'@role',terms:'subscription'};
  const directory={authorized:true,spaces:true,resources:[
    {...account,channel:'opencode',model:'@role',terms:'role',check:{catalog:['opencode/big-pickle']}},
    codex,{...codex,model:'fixed-model'}
  ]};
  const {form,action,open,save,requests}=await setup(t,directory);
  const source=form.locator('#at-role-source'),list=form.locator('#at-role-catalog'),name=form.locator('#at-role-name');
  assert.equal(await source.locator('option').count(),2);await source.selectOption('1');
  assert.match(await form.locator('#at-role-state').innerText(),/核对程序和账号模型/);
  await name.fill('provider/name');await form.locator('#at-role-consent').check();
  assert.equal(await form.locator('[data-team=role-model]').isDisabled(),true);
  await name.fill('codex-unlisted');assert.match(await form.locator('#at-role-state').innerText(),/未核验/);
  assert.equal(await form.locator('[data-billing=kind]').count(),0);
  await source.selectOption('0');await list.selectOption('opencode/big-pickle');
  await form.locator('#at-role-consent').check();await action('role-model');await save();
  codex.check={catalog:['gpt-6.1-sol','other-1','invalid/slug','bad..slug']};
  await open();await source.selectOption('1');assert.equal(await list.locator('option').count(),3);
  await action('catalog');await form.locator('[data-catalog-index="0"]').check();
  await form.locator('[data-catalog-index="1"]').check();await action('catalog-add');
  await form.locator('[data-team=rank-up]').nth(2).click();
  await form.locator('[data-team=select]').nth(1).click();await form.locator('[data-field=kind]').selectOption('auditor');
  await source.selectOption('1');await list.selectOption('gpt-6.1-sol');
  assert.match(await form.locator('#at-role-grants').innerText(),/不允许联网/);
  assert.equal(await form.locator('[data-team=role-model]').isDisabled(),true);
  const {config}=await save();
  assert.equal(config.accounts.length,1);assert.equal(config.nodes.length,1);
  assert.deepEqual(config.models.map(m=>m.channel),['opencode','codex','codex']);
  assert.ok(config.models.every(m=>!m.billing));assert.deepEqual(config.members[0].models,[0,2,1].map(i=>config.models[i].id));
  assert.deepEqual(requests,[['GET','/api/agent/execution'],['GET','/api/agent/execution']]);
});
