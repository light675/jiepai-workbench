'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs');
const {edge,service}=require('../../qa/lab.cjs'),{scope}=require('../../qa/team.cjs');
const {isolated}=require('../../qa/global-team-lab.cjs');
test('V11 Edge · 未建项目时发现 CLI、选模、调整 ROLE.md、保存和应用团队，不自动授权项目目录',async t=>{
  const f=isolated(t,{full:true}),app=await service(t,{env:f.env,driver:f.driver}),{tab}=await edge(t,app);
  const fetch=globalThis.fetch;
  let catalogs=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url!=='https://models.dev/api.json'){
      assert.ok(!String(url).endsWith('/models'),'隔离测试不得请求实际供应商目录');
      return fetch(url,options);
    }
    catalogs++;
    return Response.json({public:{models:Object.fromEntries(Array.from({length:10050},(_,n)=>['example-'+n,{}]))}});
  });
  const p=await tab(),s=scope();
  await p.evaluate(()=>GlobalTeam.open());
  const ui=p.locator('dialog.gt-window');
  const click=async(cmd,id)=>{
    await ui.locator((cmd==='tab'?'nav ':'')+'[data-gt="'+cmd+'"]'+(id?'[data-id="'+id+'"]':'')).click();
    await ui.locator('.gt-layout:not([inert])').waitFor({state:'attached',timeout:12000});
    assert.equal(await ui.locator('.gt-error').count(),0,await ui.locator('.gt-note').innerText());
  };
  const fits=async()=>{
    const result=await ui.evaluate(d=>[d,...d.querySelectorAll('.gt-body,.gt-main,.gt-layout')].map(x=>x.scrollWidth-x.clientWidth));
    assert.ok(result.every(v=>v<=1),'横向溢出 '+result.join(','));
  };
  await fits();
  const upstream=ui.locator('.gt-source').filter({hasText:'OpenCode CLI'}).locator('input');
  assert.equal(await upstream.isChecked(),true);
  assert.equal(await ui.locator('[data-upstream]').count(),0);
  assert.equal(catalogs,0);
  await click('scan');
  assert.equal(catalogs,0);
  await ui.locator('[data-chat]').check();
  await click('tab','roles');
  await ui.locator('[data-picker]').selectOption({index:1});
  assert.equal(await ui.locator('[data-match] option').count(),2);
  assert.equal(await ui.locator('[data-available]').count(),0);
  assert.equal(await ui.locator('[data-provider] option').count(),3);
  assert.equal(await ui.locator('[data-match] optgroup').count(),2);
  await ui.locator('[data-search]').fill('public/example-10000');
  assert.equal(await ui.locator('[data-match] option').innerText(),'无匹配的可选模型');
  assert.ok(await ui.locator('[data-gt=add-model]').isDisabled());
  await ui.locator('[data-search]').fill('');
  await ui.locator('[data-provider]').selectOption('vendor');
  assert.equal(await ui.locator('[data-match] option').innerText(),'vendor/Model A');
  assert.equal(await ui.locator('[data-paid]').isVisible(),true);
  await ui.locator('[data-provider]').selectOption('opencode');
  assert.equal(await ui.locator('[data-paid]').isVisible(),false);
  await ui.locator('[data-match]').selectOption({label:'opencode/fixture-free'});
  await click('add-model');await click('share');
  await click('role','secretary');
  const tools=ui.locator('[data-tool-status]');
  assert.equal(await ui.locator('[data-permission=search]').isVisible(),false);
  await tools.click();
  assert.equal(await ui.locator('[data-permission]:checked').count(),5);
  await ui.locator('[data-permission=test]').uncheck();
  assert.match(await tools.innerText(),/已关闭 1 项/);
  await click('role','researcher');
  await tools.click();
  await ui.locator('[data-permission=search]').uncheck();
  await ui.locator('[data-md]').fill('# 技术研究员\n检索公开论文并保留来源。');
  await click('tab','teams');await click('more','engineer');
  await click('save');
  await p.setViewportSize({width:390,height:760});
  await fits();await click('tab','roles');await fits();await click('tab','tools');await fits();
  await ui.locator('[data-gt=close]').click();
  const lib=await p.evaluate(()=>GlobalTeam.list());
  assert.equal(lib.teams[0].roles.length,8);
  assert.deepEqual(fs.readdirSync(f.folder),[]);
  await p.evaluate(s=>GlobalTeam.open({scope:s}),s);
  await ui.locator('[data-gt=apply]').click();
  await ui.waitFor({state:'detached'});
  const data=await p.evaluate(s=>AgentClient.request('/global-team?'+new URLSearchParams(s)),s);
  assert.equal(data.chat,true);assert.equal(data.project.roster.length,8);
  assert.ok(data.roles.every(r=>r.models[0].name==='opencode/fixture-free'));
  assert.match(data.roles.find(r=>r.kind==='researcher').md,/公开论文/);
  assert.deepEqual(data.roles.find(r=>r.kind==='researcher').permissions,['knowledge','release','test','windows-test']);
  assert.deepEqual(data.roles.find(r=>r.kind==='secretary').permissions,['search','knowledge','release','windows-test']);
  assert.deepEqual(fs.readdirSync(f.folder),[]);
  assert.ok(!f.calls.includes('run'));
});
test('OpenCode · 同一工作端合并目录，保留免费来源、不同账号和失效角色的原始引用',async t=>{
  const {tab}=await edge(t,await service(t)),p=await tab();
  const lib=await p.evaluate(()=>GlobalTeam.list().then(()=>AgentClient.request('/global-team')));
  const base={nodeId:'local',nodeName:'本机',channel:'opencode',label:'OpenCode CLI',provider:'OpenCode',selected:true,ready:true};
  const server={...base,nodeId:'server',nodeName:'甲骨文',remote:true,provider:'vendor',catalog:['vendor/same']};
  lib.scans=[
    {...base,id:'catalog',adapter:'opencode-catalog',account:'上游全目录',catalog:['opencode/big-pickle','sub2api/alpha','opencode/example-free']},
    {...base,id:'free',adapter:'opencode-free',account:'公共免费',catalog:['opencode/big-pickle','opencode/example-free']},
    {...base,id:'ollama',localOnly:true,account:'Ollama',label:'Ollama · OpenCode',catalog:['ollama/local']},
    {...server,id:'first',adapter:'opencode-free',account:'工作一'},
    {...server,id:'second',adapter:'opencode-catalog',account:'工作二',reason:'部分上游目录读取失败，仅显示本次已核对的模型。'}
  ];
  const saved=[],scanned=[],old={tool:'catalog',name:'old/missing',billing:'accepted'};
  lib.roles[0].models=[old];
  await p.route('**/api/agent/global-team',r=>{
    if(r.request().method()==='POST')saved.push(r.request().postDataJSON().config);
    // Upgrade from an existing workspace that only selected the old catalog.
    if(!scanned.length)return r.fulfill({json:{...lib,scans:lib.scans.map(s=>s.id==='free'?{...s,selected:false,catalog:[]}:s)}});
    return r.fulfill({json:{...lib,...saved.at(-1)}});
  });
  await p.route('**/api/agent/global-team/scan',r=>{
    scanned.push(r.request().postDataJSON());
    return r.fulfill({json:lib});
  });
  await p.evaluate(()=>GlobalTeam.open(null,null,'tools'));
  const ui=p.locator('dialog.gt-window'),click=async(cmd,id)=>{
    await ui.locator('[data-gt="'+cmd+'"]'+(id?'[data-id="'+id+'"]':'')).click();
    await ui.locator('.gt-layout:not([inert])').waitFor();
  };
  assert.equal(await ui.locator('.gt-source').count(),3);
  const local=ui.locator('.gt-source:has([data-source=catalog])');
  assert.match(await local.innerText(),/opencode 2 · sub2api 1/);
  assert.equal(await local.locator('button').innerText(),'3 个模型');
  assert.match(await ui.locator('.gt-incomplete').innerText(),/工作二.*部分上游目录读取失败/);
  await ui.locator('.gt-accounts summary').click();
  await ui.locator('[data-account=first]').uncheck();
  assert.ok(await ui.locator('[data-source=first]').evaluate(el=>el.indeterminate));
  await ui.locator('[data-account=first]').check();
  await click('scan');
  assert.deepEqual(scanned[0].selected.sort(),lib.scans.map(s=>s.id).sort());
  assert.equal('includeUpstream' in scanned[0],false);
  assert.match(await ui.locator('.gt-note').innerText(),/1 个角色仍保留失效模型/);
  await click('catalog','catalog');
  assert.match(await ui.locator('.gt-choice .gt-incomplete').innerText(),/未列出此模型.*移除后重选/);
  assert.match(await ui.locator('.gt-warning').innerText(),/应用团队前请恢复或移除失效模型/);
  assert.ok(await ui.locator('[data-gt=share]').isDisabled());
  const models=ui.locator('[data-match]'),paid=ui.locator('[data-paid]');
  assert.equal(await ui.locator('[data-picker] option').count(),3);
  await models.selectOption('opencode/big-pickle');
  assert.equal(await paid.isVisible(),false);
  await click('add-model');
  await ui.locator('[data-provider]').selectOption('sub2api');
  await click('add-model');
  assert.match(await ui.locator('.gt-error').innerText(),/计费/);
  await paid.check();await click('add-model');
  await ui.locator('[data-picker]').selectOption('first');
  assert.deepEqual(await models.locator('option').allTextContents(),['vendor/same · 工作一 / vendor','vendor/same · 工作二 / vendor']);
  await ui.locator('[data-search]').fill('工作二');
  assert.match(await ui.locator('[data-origin]').innerText(),/甲骨文.*工作二/);
  await paid.check();await click('add-model');
  assert.match(await models.locator('option').innerText(),/工作一/);
  await paid.check();await click('add-model');await click('save');
  assert.deepEqual(saved[0].roles[0].models,[old,{tool:'free',name:'opencode/big-pickle'},
    {tool:'catalog',name:'sub2api/alpha',billing:'accepted'},{tool:'second',name:'vendor/same',billing:'accepted'},
    {tool:'first',name:'vendor/same',billing:'accepted'}]);
  await p.setViewportSize({width:360,height:780});
  assert.ok(await ui.locator('.gt-body').evaluate(e=>e.scrollWidth-e.clientWidth<2));
});
