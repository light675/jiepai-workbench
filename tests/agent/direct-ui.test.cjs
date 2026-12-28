'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs');
const {lab,ready,click,legacyDraft}=require('../../qa/ui-agent.cjs');
const {isolated}=require('../../qa/global-team-lab.cjs');
const crew=p=>p.evaluate(()=>AgentClient.request('/crew?'+new URLSearchParams(AgentWorkflow.scope())));
const refresh=p=>p.evaluate(()=>window.dispatchEvent(new CustomEvent('jiepai-team-changed')));
const start=p=>click(p,'start-work');
async function setup(t,legacy=false){
  const f=isolated(t),{tab,context}=await lab(t,{env:{...f.env,JIEPAI_SIMULATE:'0'},driver:f.driver});
  if(legacy)await context.route('**/api/agent/stream-ticket',async r=>{
    const response=await r.fetch(),json=await response.json();
    delete json.snapshot;await r.fulfill({response,json});
  });
  const p=await tab('agent',ready());
  await p.locator('#ag-root [data-connection=live]').waitFor();
  const dialog=p.locator('.crew-work-dialog'),draft=p.locator('[data-role-draft] p').first();
  return {p,f,dialog,draft,accept:dialog.locator('[data-accept]'),revoke:dialog.locator('[data-revoke]')};
}
test('工程执行 · 浏览器使用真实一次性工作目录授权，未配置总设计师时阻止开工，刷新后可撤销',async t=>{
  const {p,f,dialog,draft,accept,revoke}=await setup(t);
  const before=await crew(p);
  assert.equal(before.work.kind,'new');assert.ok(before.work.available,before.work.reason);
  const sent=[];
  p.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/api/agent/crew/'))sent.push(new URL(r.url()).pathname);});
  await legacyDraft(p,'还没说完');
  await start(p);await dialog.waitFor();
  assert.match(await dialog.innerText(),/账号权限/);
  await p.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  assert.deepEqual(sent,[]);
  await start(p);await dialog.waitFor();
  assert.ok(await accept.isEnabled(),await dialog.locator('[data-block]').textContent());
  await accept.click();
  await revoke.waitFor();
  assert.equal((await crew(p)).work.enabled,true);
  assert.equal(fs.readdirSync(f.folder).filter(x=>x.startsWith('crew-')).length,1);
  assert.ok(await accept.isDisabled());
  assert.match(await dialog.locator('[data-block]').innerText(),/模型/);
  assert.equal(await draft.textContent(),'还没说完');
  await p.reload();await p.locator('.crew-work small').filter({hasText:'工程已授权'}).waitFor();
  await start(p);await revoke.click();await dialog.waitFor({state:'detached'});
  assert.equal((await crew(p)).work.enabled,false);
  assert.deepEqual(sent,['/api/agent/crew/work','/api/agent/crew/work']);
  assert.equal(f.calls.includes('run'),false);
});
test('工程执行 · 旧私聊开工草稿只读，群聊提问不触发私聊授权或派工',async t=>{
  const {p,dialog,accept}=await setup(t);
  const original='自动下一阶段，先测试，再整理交付物。';
  const draft=await legacyDraft(p,original);
  const lead=await p.locator('.ag-log').getAttribute('data-room'),messages=[];
  p.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/crew/messages'))messages.push(r.postDataJSON());});
  const recognized=await p.evaluate(()=>{
    const m={lead:'a',channel:'a',scope:{},crew:{work:{enabled:false}}};
    return ['开始执行是什么意思？','开始执行','自动下一阶段，先测试，再整理交付物。'].map(text=>!!Crew.workMessage(m,text));
  });
  assert.deepEqual(recognized,[false,true,true]);
  await click(p,'talk','team');
  await p.locator('#ag-compose textarea').fill('开始执行是什么意思？');
  await p.locator('#ag-compose [type=submit]').click();
  await p.locator('.ag-post').filter({hasText:'开始执行是什么意思？'}).waitFor();
  assert.equal(messages.length,1);assert.equal(messages[0].channel,'team');assert.equal(messages[0].workChallenge,undefined);
  await click(p,'talk',lead);await click(p,'tty-history');
  assert.equal(await draft.textContent(),original);
  await start(p);await dialog.waitFor();
  await p.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  assert.equal(await draft.textContent(),original);assert.equal(messages.length,1);
  await start(p);await accept.click();await dialog.locator('[data-revoke]').waitFor();
  const after=await crew(p);
  assert.ok(after.work.enabled);assert.equal(after.jobs.length,0);assert.equal(messages.length,1);
  assert.equal(await draft.textContent(),original);
  assert.equal(await dialog.locator('textarea').inputValue(),'');
});
test('工程执行 · 浏览器开工对接本机队列，隔离 CLI 拒绝写入后显示失败并保留草稿',async t=>{
  const {p,f,dialog,draft,accept,revoke}=await setup(t);
  // The isolated codex process in qa/cli-fixture.cjs requires read-only mode.
  // This intentionally exercises the rejection path on a write-enabled job.
  await p.evaluate(async()=>{
    const api=AgentClient.request,scope=AgentWorkflow.scope();
    const original=await api('/global-team');
    const selected=original.scans.filter(s=>s.ready&&s.channel==='codex').map(s=>s.id);
    const lib=await api('/global-team/scan',{selected,confirmed:true,expectedRevision:original.revision});
    const d=lib.scans.find(s=>s.channel==='codex');
    const {roles,teams,defaultTeam}=lib;
    roles.find(r=>r.kind==='director').models=[{tool:d.id,name:d.catalog[0]}];
    const saved=await api('/global-team',{config:{roles,teams,chat:true,defaultTeam},expectedRevision:lib.revision});
    const roster=await api('/teams/roster?'+new URLSearchParams(scope));
    await api('/global-team/apply',{...scope,expectedRevision:saved.revision,expectedTeam:roster.revision,team:defaultTeam});
  });
  await p.reload();await p.locator('#ag-root [data-connection=live]').waitFor();
  await legacyDraft(p,'未发送的讨论草稿');
  await start(p);await accept.click();await revoke.waitFor();
  assert.ok(await accept.isEnabled(),await dialog.innerText());
  assert.equal((await crew(p)).jobs.length,0);
  await dialog.locator('textarea').fill('执行隔离测试');
  await accept.click();await dialog.waitFor({state:'detached'});
  const failure=p.locator('[data-job-state=failed]');
  await failure.waitFor({timeout:12000});
  assert.match(await failure.innerText(),/执行失败.*未自动重试/);
  const jobs=(await crew(p)).jobs;
  assert.equal(jobs.length,1);assert.equal(jobs[0].directive,'step');assert.equal(jobs[0].direct,true);
  assert.equal(await draft.textContent(),'未发送的讨论草稿');
  assert.equal(f.calls.filter(x=>x==='exec').length,1);
});
test('团队运行图 · 上轮失败保留原因与时间，本轮复核只显示真实状态',async t=>{
  const {p}=await setup(t,true);
  const current=await crew(p),lead=await p.locator('.ag-log').getAttribute('data-room');
  const ids=await p.locator('.ag-peers button.ag-person[data-ag=talk]').evaluateAll(rows=>rows.map(el=>el.dataset.id));
  const [old,legacy,last]=ids.filter(x=>x!==lead);
  assert.ok(old&&legacy&&last);
  const at=Date.now()-80000;
  function job(id,member,state,overrides={}){
    return {id,member,channel:member,at,text:'测试任务',startedAt:at+100,endedAt:at+20000,state,
      directive:'step',direct:true,reason:'',...overrides};
  }
  current.work={enabled:true,available:true,granted:true,kind:'local',name:'example',challenge:'test'};
  current.directive='continuous';
  current.jobs=[
    job('a',lead,'running',{directive:'failure-review',endedAt:null,direct:false,startedAt:at+30000}),
    job('b',last,'failed',{reason:'本轮核对失败'}),
    job('c',old,'failed',{historical:true,reason:'额度限制 <img src=test>'}),
    job('d',legacy,'failed',{reason:'历史记录 · 12-28 00:42（北京时间） · 上轮无可用回复'})
  ];
  await p.route('**/api/agent/crew?*',r=>r.fulfill({json:current}));
  await refresh(p);
  await p.locator('.crew-work small').filter({hasText:'复核中'}).waitFor();
  await click(p,'layout','org');
  const card=id=>p.locator('.studio-node[data-member="'+id+'"]');
  assert.equal(await card(lead).getAttribute('data-tone'),'busy');
  assert.equal(await card(last).getAttribute('data-tone'),'error');
  assert.match(await card(last).innerText(),/耗时/);
  assert.equal(await p.locator('.studio-metrics [data-tone=error] b').innerText(),'1');
  for(const id of [old,legacy]){
    assert.equal(await card(id).getAttribute('data-tone'),'quiet');
    assert.match(await card(id).innerText(),/空闲.*|本轮暂无任务/);
  }
  await card(old).locator('.studio-job').click();
  const panel=p.locator('.ag-side .studio-events');
  assert.match(await panel.innerText(),/\d\d:\d\d.*历史.*执行失败[\s\S]*额度限制/);
  assert.equal(await panel.locator('img').count(),0);
  await click(p,'hide-detail');
  current.jobs[0].state='done';current.jobs[0].endedAt=Date.now();
  await refresh(p);await card(lead).locator('.studio-status').filter({hasText:'推进受阻'}).waitFor();
  assert.equal(await card(lead).getAttribute('data-tone'),'blocked');
  assert.equal(await p.locator('.studio-metrics [data-tone=busy] b').innerText(),'0');
  await click(p,'history');
  if(await panel.locator('summary').count())await panel.locator('summary').click();
  const history=await panel.innerText();
  assert.match(history,/上轮无可用回复/);
  assert.match(history,/复核结束，已停止自动推进/);
  assert.match(history,/本轮核对失败/);
});
test('工程执行 · 服务器协议交互，独立目标、连续开工、权限变更与旧端兼容',async t=>{
  const {p,dialog,draft,accept,revoke}=await setup(t,true);
  await legacyDraft(p,'不要发送这个草稿');
  // HTTP fixtures for remote UI states. No model or external service is contacted.
  const current=await crew(p),who=await p.locator('.ag-log').getAttribute('data-room');
  const work={enabled:false,available:true,granted:false,kind:'server',name:'projects/<img src=test>',challenge:'initial'};
  current.work=work;current.readiness[who]={ready:true};
  const changes=[],messages=[];
  await p.route('**/api/agent/crew?*',r=>r.fulfill({json:current}));
  await p.route('**/api/agent/crew/work',r=>{
    const body=r.request().postDataJSON();changes.push(body);
    work.enabled=work.granted=body.enabled;work.challenge='grant'+changes.length;
    return r.fulfill({json:current});
  });
  await p.route('**/api/agent/crew/messages',r=>{
    const body=r.request().postDataJSON();messages.push(body);
    return r.fulfill({json:{id:body.id,scheduled:1}});
  });
  await refresh(p);await p.locator('[data-readiness]').waitFor({state:'detached'});
  assert.equal(await p.locator('#ag-compose').count(),0);
  await start(p);await dialog.waitFor();
  assert.match(await dialog.innerText(),/服务器工程.*projects/);
  assert.equal(await dialog.locator('img').count(),0);
  await accept.evaluate(b=>{b.click();b.click();});
  await revoke.waitFor();
  assert.equal(changes.length,1);assert.equal(changes[0].challenge,'initial');assert.equal(changes[0].confirmed,true);
  assert.equal(messages.length,0);
  for(const width of [320,960,1440]){
    await p.setViewportSize({width,height:750});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await dialog.locator('textarea').fill('运行单元测试');
  await accept.click();await dialog.waitFor({state:'detached'});
  assert.equal(messages.length,1);assert.equal(messages[0].workChallenge,'grant1');
  assert.equal(messages[0].channel,who);assert.equal(messages[0].text,'开始执行，运行单元测试');
  assert.equal(await draft.textContent(),'不要发送这个草稿');
  await start(p);await dialog.locator('[value=continuous]').check();
  await accept.click();await dialog.waitFor({state:'detached'});
  assert.match(messages[1].text,/^自动下一阶段，/);
  await start(p);await dialog.waitFor();
  current.jobs=[{id:'active',channel:who,member:who,state:'running',direct:true}];
  await refresh(p);await p.locator('.crew-work small').filter({hasText:'CLI 执行中'}).waitFor();
  assert.ok(await revoke.isDisabled());assert.ok(await accept.isDisabled());
  current.jobs=[];Object.assign(work,{challenge:'changed',enabled:false,available:false,reason:'工程已移动'});
  await refresh(p);await dialog.locator('[data-block]').filter({hasText:'已变化'}).waitFor();
  assert.ok(await revoke.isDisabled());assert.ok(await accept.isDisabled());
  await p.keyboard.press('Escape');await dialog.waitFor({state:'detached'});await start(p);
  assert.match(await dialog.locator('[data-block]').innerText(),/工程已移动/);
  await revoke.click();await dialog.waitFor({state:'detached'});
  assert.equal(changes[1].challenge,'changed');assert.equal(changes[1].enabled,false);
  assert.equal(messages.length,2);
  await click(p,'tty-show');
  const reloaded=p.waitForResponse(r=>r.url().includes('/api/agent/crew?'));
  delete current.work;await refresh(p);await reloaded;await p.locator('[data-ag=start-work]').waitFor({state:'detached'});
  await p.locator('.role-status-empty').waitFor();
  assert.equal(await p.locator('#ag-compose').count(),0);
  assert.equal(await p.locator('[data-ag=start-work]').count(),0);
});
