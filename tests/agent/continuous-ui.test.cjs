'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {lab,ready,click,legacyDraft}=require('../../qa/ui-agent.cjs');
const {isolated}=require('../../qa/global-team-lab.cjs');
const refresh=p=>p.evaluate(()=>window.dispatchEvent(new CustomEvent('jiepai-team-changed')));

test('持续调度 · 旧项目主动接手保留草稿，区分排队、接手、等待、决定与完成',async t=>{
  const f=isolated(t),{tab,context}=await lab(t,{env:{...f.env,JIEPAI_SIMULATE:'0'},driver:f.driver});
  // Isolate the HTTP view from WS snapshots so the UI can visit each server outcome in order.
  await context.route('**/api/agent/stream-ticket',async r=>{
    const response=await r.fetch(),json=await response.json();
    delete json.snapshot;await r.fulfill({response,json});
  });
  const p=await tab('agent',ready());
  await p.locator('#ag-root [data-connection=live]').waitFor();
  const draft=await legacyDraft(p,'未发消息，请保留。');
  const lead=await p.locator('.ag-log').getAttribute('data-room');
  const peer=await p.locator('.ag-peers .ag-person[data-ag=talk][aria-pressed=false]').first().getAttribute('data-id');
  const scope=await p.evaluate(()=>AgentWorkflow.scope()),messageId=randomUUID();
  await p.evaluate(body=>AgentClient.request('/messages',body),
    {...scope,id:messageId,channel:lead,text:'自动下一阶段',impact:false,taskId:''});
  const current=await p.evaluate(()=>AgentClient.request('/crew?'+new URLSearchParams(AgentWorkflow.scope())));
  const at=Date.now()-30000,base={channel:lead,member:lead,messageId,directive:'continuous',at,state:'done',text:'自动下一阶段'};
  const old={...base,id:randomUUID(),directive:'failure-review',reason:'成员执行受阻，已停止自动推进。请先核对工程改动。'};
  const failed={...base,id:randomUUID(),member:peer,direct:true,state:'failed',reason:'测试中断'};
  current.work={enabled:true,available:true,granted:true,kind:'local',challenge:'scope-proof'};
  current.mode='open';current.directive='continuous';current.jobs=[old,failed];
  await p.route('**/api/agent/crew?*',r=>r.fulfill({json:current}));
  await refresh(p);
  const status=p.locator('.crew-work small'),resume=p.locator('[data-ag=resume-work]');
  await status.filter({hasText:'推进受阻'}).waitFor();
  assert.equal(await resume.count(),0);
  const requests=[],next={...base,id:randomUUID(),state:'queued',at:at+5000,direct:true,coordination:'scheduled',reason:'等待总设计师接手'};
  await p.route('**/api/agent/crew/resume',async r=>{
    requests.push(r.request().postDataJSON());
    delete current.resumeFrom;
    old.handled=true;failed.handled=true;
    current.jobs.unshift(next);
    await r.fulfill({json:current});
  });

  current.resumeFrom=old.id;
  await refresh(p);
  await resume.waitFor();
  assert.match(await resume.getAttribute('title'),/先核对已有工程改动/);
  assert.equal(requests.length,0);
  await resume.click();
  await status.filter({hasText:'排队中'}).waitFor();
  assert.deepEqual(requests,[{...scope,job:old.id,workChallenge:'scope-proof'}]);
  assert.equal(await resume.count(),0);
  assert.equal(await draft.textContent(),'未发消息，请保留。');
  const past=p.locator('.crew-job[data-job-state=history]');
  assert.equal(await past.count(),2);
  assert.doesNotMatch((await past.allInnerTexts()).join(''),/未自动重试/);
  Object.assign(next,{coordination:'waiting',reason:'将在 15 秒后核对现场'});
  await refresh(p);await status.filter({hasText:'等待核对'}).waitFor();
  Object.assign(next,{state:'running',coordination:'continued',reason:'检查上轮工程改动',startedAt:at+6000});
  await refresh(p);await status.filter({hasText:'继续推进'}).waitFor();
  await click(p,'layout','org');
  const card=id=>p.locator('.studio-node[data-member="'+id+'"]');
  const director=card(lead),label=director.locator('.studio-status');
  const count=tone=>p.locator('.studio-metrics [data-tone='+tone+'] b').innerText();
  assert.match(await director.innerText(),/继续推进/);
  assert.match(await director.innerText(),/检查上轮工程改动/);
  assert.doesNotMatch(await director.innerText(),/已停止自动推进/);
  assert.equal(await count('busy'),'1');assert.equal(await count('error'),'0');
  assert.match(await card(peer).innerText(),/已交总设计师/);
  Object.assign(next,{state:'done',endedAt:Date.now()});
  for(const [kind,title,reason,wait] of [
    ['continued','已接手','已核对原工程','0'],
    ['scheduled','已安排调度','已安排新的执行任务','0'],
    ['waiting','等待成员','等待测试回执','1'],
    ['blocked','待你决定','请选择发布范围 <img src=test>','1'],
    ['complete','已完成','已核验交付结果','0']
  ]){
    Object.assign(next,{coordination:kind,reason});
    await refresh(p);
    await label.filter({hasText:title}).waitFor();
    assert.equal(await director.locator('.studio-job').getAttribute('title'),reason);
    assert.equal(await director.locator('img').count(),0);
    assert.equal(await count('busy'),'0');assert.equal(await count('wait'),wait);
  }
  await click(p,'layout','chat');await status.filter({hasText:'已完成'}).waitFor();
  await click(p,'tty-history');
  assert.equal(await draft.textContent(),'未发消息，请保留。');
  assert.match(await p.locator('.crew-job[data-job-state=done]').innerText(),/已完成.*已核验交付结果/);
  assert.equal(requests.length,1);
  const recognized=await p.evaluate(lead=>{
    const m={lead,channel:lead,scope:{},crew:{work:{enabled:true}}};
    return ['持续推进','持续工作','持续执行','持续调度，先核对改动','持续推进是什么意思？','暂时不要持续执行']
      .map(text=>!!Crew.workMessage(m,text));
  },lead);
  assert.deepEqual(recognized,[true,true,true,true,false,false]);
});
