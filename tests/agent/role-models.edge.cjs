'use strict';
// Isolated UI contract test. The page, catalog and save responses are all in memory.
// No CLI, user profile, paired device, login or billable request is involved.
const test=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),{randomUUID}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const R=require('../../dist/agent-roster.js'),{validate}=require('../../agent/resource-policy.cjs');
const asset=name=>fs.readFileSync(path.join(__dirname,'../../dist',name),'utf8');
const long='openrouter/~deepseek/实验 任务'+'测试'.repeat(89)+':tee#max';
const catalog=['opencode/big-pickle','opencode/sample-free','openrouter/~deepseek/deepseek-flash-latest:tee','provider/model@revision/a:b#fast',long];
const quota={provider:'OpenCode',alias:'Team'};
const dynamic={type:'opencode',model:'@role',terms:'role',id:'agent',quota,catalog};
function team(){
  const config=R.preset('lite'),account={id:randomUUID(),provider:'opencode',alias:'ＴＥＡＭ'};
  config.accounts.push(account);
  for(let i=0;i<2;i++){
    const model={id:randomUUID(),channel:'codex',name:'codex'+i,enabled:true,account:account.id,node:config.nodes[0].id,parallel:1,endpoint:''};
    config.models.push(model);config.members[0].models.push(model.id);
  }
  config.members[0].nodes=[config.nodes[0].id];
  return config;
}
async function editor(t,local=false){
  const browser=await chromium.launch({channel:'msedge',headless:true});
  t.after(()=>browser.close());
  const p=await browser.newPage({viewport:{width:local?400:960,height:820}});
  p.setDefaultTimeout(6000);
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><body><dialog id="dialog"></dialog></body></html>'}));
  await p.goto('https://isolated.invalid/');
  for(const name of ['style.css','agent.css'])await p.addStyleTag({content:asset(name)});
  await p.addScriptTag({content:asset('agent-roster.js')});
  const items=[
    {id:randomUUID(),name:'节点 A',live:true,status:'paired',access:{active:false},
      capabilities:{adapters:[dynamic,{...dynamic,id:'fixed',model:'opencode/big-pickle',terms:'free'}]}},
    {id:randomUUID(),name:'节点 B',status:'paired',access:{active:true,policy:{adapters:['agent']}},
      capabilities:{adapters:[{...dynamic,catalog:['opencode/model-b-free']}]}},
    {id:randomUUID(),name:'待确认',status:'pending',capabilities:{adapters:[dynamic]}}
  ];
  const resources=[{channel:'opencode',provider:quota.provider,account:quota.alias,terms:'role',model:'@role',check:{catalog}}];
  await p.evaluate(({config,items,resources,local})=>{
    const dialog=document.querySelector('#dialog');
    Object.assign(window,{dialog,esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
      cancelButton:()=>'<button type="button" id="cancel">取消</button>',pendingSync:false,
      AgentWorkflow:{ensure:async()=>({projectId:'p',instance:'i',generation:'g'})},AgentViews:{avatar:()=>''},
      option:(k,v,w)=>'<option value="'+esc(k)+'" '+(k===w?'selected':'')+'>'+esc(v)+'</option>',
      modal:(t,body)=>{dialog.innerHTML=body;dialog.showModal();},
      AgentClient:{hub:!local,request:async(path,body)=>{
        calls.push([path,body?.action]);
        if(path.startsWith('/teams?'))return {revision:1,enabled:true,versions:[],quotas:[],config:structuredClone(config)};
        if(path.startsWith('/nodes?'))return {items};
        if(path.startsWith('/execution?'))return {authorized,resources};
        if(path!=='/teams'||body.action!=='save')throw Error('意外请求 '+path);
        config=structuredClone(body.config);
        return {enabled:true,members:config.members,lead:config.members[0].id,revision:2};
      }},
      calls:[],authorized:true,saved:()=>config,items,m:{project:{id:'p'},health:{configured:{real:local}}}
    });
    dialog.addEventListener('click',e=>{if(e.target.id==='cancel')dialog.close();});
  },{config:team(),items,resources,local});
  await p.addScriptTag({content:asset('agent-team.js')});
  const open=()=>p.evaluate(()=>AgentTeam.open(m,'',work=>work()));
  const save=async()=>{
    await p.locator('[type=submit]').click();await p.locator('#dialog').waitFor({state:'hidden'});
    const value=await p.evaluate(()=>saved());validate(value);return value;
  };
  const member=i=>p.locator('[data-team=select]').nth(i).click(),field=k=>p.locator('[data-field='+k+']');
  await open();
  return {p,open,save,member,field,model:p.locator('#at-role-name'),source:p.locator('#at-role-source'),
    list:p.locator('#at-role-catalog'),consent:p.locator('#at-role-consent'),apply:p.locator('[data-team=role-model]'),
    state:p.locator('#at-role-state'),billing:p.locator('[data-billing=kind]'),cap:p.locator('[data-billing=upperCents]')};
}
test('角色选模 · 模拟远端目录、计费、权限确认、取消、复用与候选顺序',async t=>{
  const {p,open,save,member,model,source,list,consent,apply,state,billing,cap,field}=await editor(t);
  assert.equal(await source.locator('option').count(),2);assert.equal(await list.locator('option').count(),catalog.length+1);
  await model.fill('deepseek');assert.equal(await list.locator('option').count(),3);
  await list.selectOption(long);assert.equal(await model.inputValue(),long);assert.match(await state.textContent(),/已列出/);
  assert.match(await state.textContent(),/尚未获得项目授权/);
  assert.match(await p.locator('#at-role-grants').innerText(),/联网/);
  assert.equal(await apply.isDisabled(),true);await consent.check();
  await billing.selectOption('metered');assert.equal(await apply.isDisabled(),true);
  await cap.fill('1.5');assert.equal(await apply.isDisabled(),true);
  await cap.fill('12');await apply.click();assert.equal(await consent.count(),0);
  await p.locator('#cancel').click();
  assert.equal(await p.evaluate(()=>saved().models.length),2);await open();
  assert.equal(await model.inputValue(),'');await list.selectOption(long);
  await billing.selectOption('metered');await cap.fill('12');await consent.check();await apply.click();
  await model.fill('not-listed/model');assert.match(await state.innerText(),/未核验/);assert.equal(await billing.inputValue(),'');
  await model.press('Enter');assert.equal(await p.locator('#dialog').isVisible(),true);
  await source.selectOption('1');assert.equal(await model.inputValue(),'');assert.equal(await list.locator('option').count(),2);
  await source.selectOption('0');assert.equal(await model.inputValue(),long);assert.equal(await cap.inputValue(),'12');
  await member(1);assert.equal(await model.inputValue(),'');await list.selectOption(long);assert.equal(await cap.inputValue(),'12');
  await consent.check();await apply.click();
  await member(2);await field('kind').selectOption('auditor');
  await list.selectOption('opencode/big-pickle');assert.equal(await billing.count(),0);assert.equal(await apply.isDisabled(),true);
  assert.match(await p.locator('#at-role-grants').innerText(),/成员补充仅允许模型请求，共享节点补充仅允许模型请求/);
  assert.equal(await p.locator('[data-field=grants][value=network]').count(),0);
  await consent.check();assert.equal(await apply.isEnabled(),true);
  await field('kind').selectOption('engineer');assert.equal(await model.inputValue(),'');
  assert.equal(await p.locator('[data-field=grants][value=write]').isChecked(),false);
  for(const name of ['x','a/../b','a/.','a/ b','a/b /c','a/b#','a/b#a#b','a/'+'x'.repeat(511)]){
    await model.fill(name);assert.equal(await apply.isDisabled(),true,name);
  }
  await model.fill('opencode/sample-free#fast');assert.match(await state.textContent(),/变体未核验/);
  assert.equal(await billing.count(),0);await consent.check();await apply.click();
  await member(0);await list.selectOption('opencode/big-pickle');await apply.click();
  await list.selectOption(long);await apply.click();
  assert.deepEqual(await p.evaluate(()=>calls.map(([url])=>url.split('?')[0])),['/teams','/nodes','/teams','/nodes']);
  const saved=await save(),[lead,second,third]=saved.members;
  assert.equal(saved.nodes.length,2);assert.equal(saved.accounts.length,1);assert.equal(saved.models.length,5);
  assert.deepEqual(saved.nodes[1].grants,['read','network']);assert.equal(saved.nodes[1].type,'remote');
  assert.deepEqual(saved.models[2].billing,{kind:'metered',upperCents:12});
  assert.equal(lead.models[0],second.models[0]);assert.deepEqual(lead.models,[2,4,0,1].map(i=>saved.models[i].id));
  assert.deepEqual(third.grants,['read','test','network']);assert.equal(saved.models[3].billing,undefined);
  await open();await p.locator('[data-team=tab][data-key=models]').click();await member(2);
  assert.equal(await cap.inputValue(),'12');await field('name').fill('provider/new');assert.equal(await billing.inputValue(),'');
  assert.equal(await field('name').getAttribute('maxlength'),'512');
  await billing.selectOption('included');await field('node').selectOption(saved.nodes[0].id);
  assert.equal(await billing.inputValue(),'');
  // The second member only has access to the original node. Changing a model must not add another node.
  await field('node').selectOption(saved.nodes[1].id);await billing.selectOption('included');
  await field('channel').selectOption('codex');assert.equal(await billing.count(),0);
  assert.equal(await field('name').getAttribute('maxlength'),'160');
  assert.equal((await save()).models[2].billing,undefined);
  await p.evaluate(()=>{items[0].capabilities.adapters.shift();items.splice(1);});await open();assert.equal(await model.count(),0);
});
test('角色选模 · 模拟本机授权、套餐声明、窄屏与未授权隐藏',async t=>{
  const {p,open,save,model,source,list,consent,apply,billing}=await editor(t,true);
  assert.equal(await source.locator('option').count(),1);
  await list.selectOption('provider/model@revision/a:b#fast');await billing.selectOption('included');
  await consent.check();await apply.click();
  assert.equal(await p.locator('.at-editor').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
  const l=await save();assert.equal(l.nodes.length,1);assert.equal(l.models.at(-1).node,l.nodes[0].id);
  assert.equal(l.models.at(-1).billing.kind,'included');assert.equal(l.accounts.length,1);
  await p.evaluate(()=>{window.authorized=false;});await open();assert.equal(await model.count(),0);
});
test('角色选模 · 模拟远程多选共享，不自动授权和声明计费，角色独立排序',async t=>{
  const {p,save,member,field,open,billing,cap}=await editor(t);
  const act=op=>p.locator('[data-team='+op+']').first().click();
  const tab=k=>p.locator('[data-team=tab][data-key='+k+']').click();
  const item=i=>p.locator('[data-catalog-index="'+i+'"]');
  await tab('models');await act('catalog');await item(1).check();await item(2).check();await item(0).check();
  assert.equal(await p.locator('#at-catalog-source').isDisabled(),true);
  assert.equal(await p.locator('#at-catalog-consent').count(),0);await act('catalog-add');
  const initial=await save();
  assert.deepEqual(initial.nodes[1].grants,[]);assert.equal(initial.members[1].models.length,0);
  assert.equal(initial.models[3].billing,undefined);assert.equal(initial.accounts.length,1);
  await open();await tab('models');await p.locator('#at-model-source').selectOption('1');await act('catalog');
  assert.equal(await item(0).count(),1);assert.equal(await item(1).count(),0);await act('catalog-close');
  await member(3);await billing.selectOption('metered');await cap.fill('10');
  await tab('members');await member(1);await act('catalog');await item(0).check();await item(2).check();await item(1).check();
  await p.locator('#at-catalog-consent').check();
  assert.equal(await p.locator('[data-team=catalog-add]').isDisabled(),true);
  await p.locator('#at-catalog-paid input').check();await act('catalog-add');
  assert.equal(await field('fallback').isChecked(),false);
  await field('fallback').check();await p.locator('[data-team=rank-up]').nth(2).click();
  await member(2);assert.equal(await field('fallback').isChecked(),false);
  await act('catalog');await item(1).check();await item(0).check();await p.locator('#at-catalog-consent').check();await act('catalog-add');
  const final=await save(),ids=final.models.map(x=>x.id);
  assert.equal(final.models.length,5);assert.equal(final.accounts.length,1);
  assert.deepEqual(final.members[1].models,[ids[4],ids[2],ids[3]]);assert.equal(final.members[1].fallback,true);
  assert.deepEqual(final.members[2].models,[ids[2],ids[4]]);assert.ok(!final.members[2].fallback);
  assert.deepEqual(final.nodes[1].grants,['read','network']);assert.deepEqual(final.models[3].billing,{kind:'metered',upperCents:10});
  assert.deepEqual(await p.evaluate(()=>[...new Set(calls.map(([url])=>url.split('?')[0]))]),['/teams','/nodes']);
});
