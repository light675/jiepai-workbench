'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {lab,ready,click,legacyDraft}=require('../../qa/ui-agent.cjs');
const {isolated}=require('../../qa/global-team-lab.cjs');
const {cli}=require('../../agent/cli.cjs');
const live=p=>p.locator('#ag-root [data-connection=live]').waitFor();
const crew=p=>p.evaluate(()=>AgentClient.request('/crew?'+new URLSearchParams(AgentWorkflow.scope())));
const box=(p,member,where='.ag-chat')=>p.locator(where+' [data-crew-effort][data-member="'+member+'"]');
const level=area=>area.locator('select[data-ag-change=effort]');
const status=area=>area.locator('[data-effort-status]');

async function narrow(p,area){
  await p.setViewportSize({width:360,height:780});
  for(const selector of ['select[data-ag-change=effort-member]','[data-effort-model]','select[data-ag-change=effort]','textarea','[type=submit]']){
    const el=p.locator('#ag-compose '+selector);
    await el.waitFor();
    assert.ok(await el.evaluate(e=>{
      const r=e.getBoundingClientRect();
      return r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1;
    }),selector+' 超出窄屏');
  }
  for(const el of [area,p.locator('#ag-compose')])assert.ok(await el.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await p.setViewportSize({width:1440,height:920});
}

async function save(p,area,value){
  const [response]=await Promise.all([
    p.waitForResponse(r=>r.url().endsWith('/api/agent/crew/effort')&&r.request().method()==='POST'),
    level(area).selectOption(value)
  ]);
  assert.ok(response.ok(),await response.text());
  await status(area).filter({hasText:'已保存'}).waitFor();
  assert.equal(await level(area).inputValue(),value);
  return response.request().postDataJSON();
}

test('推理强度 · 同模型成员分别保存，私聊、群聊和资料互通且不发送草稿',async t=>{
  const f=isolated(t),runs=[];
  // Advertise the supported levels through the same CLI discovery path as a real team.
  const driver=cli({fixture:(r,args)=>{
    const print=text=>['-e','console.log('+JSON.stringify(text)+')'];
    if(args.includes('--help'))return print('--json --sandbox read-only --ephemeral --ignore-user-config --ignore-rules --no-subagents --no-read-memories --web-search --disable --reasoning-summary --model --effort <LEVEL>');
    if(args[0]==='debug')return print(JSON.stringify({models:[{slug:'codex-test',default_reasoning_level:'low',
      supported_reasoning_levels:[{effort:'low',description:'Low'},{effort:'high',description:'High'}]}]}));
    if(args[0]==='exec'){
      runs.push(args);
      // cli-fixture.cjs expects a file-edit prompt. This process speaks the crew chat protocol.
      return ['-e',`
        let question='';
        process.stdin.setEncoding('utf8').on('data',s=>question+=s).on('end',()=>{
          if(!question.includes('请回答测试问题')||!process.argv.includes('read-only'))process.exit(8);
          const send=x=>console.log(JSON.stringify(x));
          send({type:'turn.started',model:'codex-test'});
          send({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({summary:'隔离测试回执',actions:[]})}});
          send({type:'turn.completed',usage:{input_tokens:10,output_tokens:8}});
        });`,'--',...args];
    }
    return [require.resolve('../../qa/cli-fixture.cjs'),r.channel,'success','codex-test',...args];
  }});
  const {tab}=await lab(t,{env:{...f.env,JIEPAI_SIMULATE:'0'},driver});
  const p=await tab('agent',ready());await live(p);
  const {lead,other,missing,scope,model}=await p.evaluate(async()=>{
    const api=AgentClient.request,scope=AgentWorkflow.scope(),original=await api('/global-team');
    const selected=original.scans.filter(s=>s.ready&&s.channel==='codex').map(s=>s.id);
    const lib=await api('/global-team/scan',{selected,confirmed:true,expectedRevision:original.revision});
    const tool=lib.scans.find(s=>s.channel==='codex'),model=tool.catalog[0];
    const {roles,teams,defaultTeam}=lib;
    for(const r of roles)if(['director','engineer'].includes(r.kind))r.models=[{tool:tool.id,name:model}];
    const saved=await api('/global-team',{config:{roles,teams,chat:true,defaultTeam},expectedRevision:lib.revision});
    const roster=await api('/teams/roster?'+new URLSearchParams(scope));
    const team=await api('/global-team/apply',{...scope,expectedRevision:saved.revision,expectedTeam:roster.revision,team:defaultTeam});
    const id=kind=>team.members.find(r=>r.kind===kind).id;
    return {lead:team.lead,other:id('engineer'),missing:id('tester'),scope,model};
  });
  await p.reload();await live(p);
  const posts=[];
  p.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/api/agent/crew/'))posts.push(new URL(r.url()).pathname);});
  const primary=box(p,lead),secondary=box(p,other),draft=p.locator('#ag-compose textarea');
  const initial=(await crew(p)).efforts[lead];
  assert.equal(initial.available,true,initial.hint);
  assert.ok(initial.levels.includes('high')&&initial.levels.includes('low'));
  await primary.locator('[data-effort-model]').filter({hasText:model}).waitFor();
  assert.equal(await level(primary).inputValue(),'default');
  assert.match(await level(primary).locator('option:checked').innerText(),/跟随模型.*低/);
  assert.deepEqual(await level(primary).locator('option').evaluateAll(os=>os.map(o=>o.value)),['default',...initial.levels]);
  const old=await legacyDraft(p,'给总设计师的未发送草稿');
  const first=await save(p,primary,'high');
  assert.deepEqual(first,{...scope,member:lead,model,channel:initial.channel,value:'high',expected:'default'});
  await level(primary).press('Control+Enter');
  assert.equal(await old.textContent(),'给总设计师的未发送草稿');
  const separate=await p.evaluate(async()=>{
    const api=AgentClient.request,scope=AgentWorkflow.scope('second'),query='?'+new URLSearchParams(scope);
    await api('/global-team/initialize',scope);
    const team=await api('/teams/roster'+query);
    return (await api('/crew'+query)).efforts[team.lead];
  });
  assert.equal(separate.model,model);assert.equal(separate.value,'default');
  await click(p,'talk',missing);await box(p,missing).waitFor();
  assert.ok(await level(box(p,missing)).isDisabled());
  await click(p,'talk',other);await secondary.waitFor();
  assert.equal(await level(secondary).inputValue(),'default');
  await click(p,'talk','team');
  const picker=p.locator('#ag-compose select[data-ag-change=effort-member]');
  await picker.waitFor();assert.equal(await picker.inputValue(),lead);
  await draft.fill('群聊也有草稿');
  await picker.selectOption(other);await secondary.waitFor();
  assert.equal(posts.length,1);
  const second=await save(p,secondary,'low');
  assert.equal(second.member,other);
  assert.equal(await draft.inputValue(),'群聊也有草稿');
  await narrow(p,secondary);
  await click(p,'layout','org');
  await p.locator('.studio-node[data-member="'+other+'"] .studio-owner [data-ag=member]').click();
  const profile=box(p,other,'.ag-details');await profile.waitFor();
  assert.equal(await level(profile).inputValue(),'low');
  const third=await save(p,profile,'default');assert.equal(third.expected,'low');
  await click(p,'layout','chat');await click(p,'talk',other);
  assert.equal(await level(secondary).inputValue(),'default');
  await click(p,'talk',lead);await click(p,'tty-history');assert.equal(await old.textContent(),'给总设计师的未发送草稿');
  assert.equal(await level(primary).inputValue(),'high');
  assert.deepEqual(posts,Array(3).fill('/api/agent/crew/effort'));
  assert.equal((await crew(p)).jobs.length,0);assert.equal(runs.length,0);
  await p.reload();await live(p);await primary.waitFor();
  assert.equal(await level(primary).inputValue(),'high');
  await click(p,'talk','team');
  await click(p,'coop','compose');
  await p.locator('#ag-coop [name=mentions][value="'+lead+'"]').check();
  await p.locator('#ag-coop [type=submit]').click();await p.locator('#dialog').waitFor({state:'hidden'});
  await draft.fill('请回答测试问题');await p.locator('#ag-compose [type=submit]').click();
  const job=p.locator('.crew-job:is([data-job-state=done],[data-job-state=failed])');
  await job.waitFor({timeout:12000});
  assert.equal(await job.getAttribute('data-job-state'),'done',await job.innerText());
  const record=job.locator('[data-effort-record]');
  assert.ok((await record.innerText()).includes(model));assert.match(await record.innerText(),/高/);
  assert.equal((await crew(p)).jobs[0].effort,'high');
  assert.equal(runs.length,1);assert.match(runs[0].join(' '),/--effort high/);
  await save(p,primary,'low');
  assert.match(await record.innerText(),/高/);
});

test('推理强度 · 旧记录不倒填，冲突时提示并保留草稿',async t=>{
  const f=isolated(t),{tab,context}=await lab(t,{env:{...f.env,JIEPAI_SIMULATE:'0'},driver:f.driver});
  // Force the HTTP fallback so the historical payload cannot be replaced with a new stream snapshot.
  await context.route('**/api/agent/stream-ticket',async r=>{
    const response=await r.fetch(),json=await response.json();
    delete json.snapshot;await r.fulfill({response,json});
  });
  const p=await tab('agent',ready());await live(p);
  const draft=await legacyDraft(p,'保存冲突时保留的内容');
  const id=randomUUID(),lead=await p.locator('.ag-log').getAttribute('data-room');
  await p.evaluate(({channel,id})=>AgentClient.request('/messages',{...AgentWorkflow.scope(),
    id,channel,text:'测试历史回执',impact:false,taskId:''}),{channel:lead,id});
  const current=await crew(p);
  const other=await p.locator('.ag-peers .ag-person[data-ag=talk][aria-pressed=false]').first().getAttribute('data-id');
  const fixed='example/provider-specific-long-model-identifier-for-a-narrow-screen';
  const job={messageId:id,member:lead,channel:lead,state:'done',at:Date.now(),text:'历史回执'};
  current.jobs=[
    {...job,id:'older',model:'model-old'},
    {...job,id:'auto',model:'model-auto',effort:'default'},
    {...job,id:'custom',model:'model-custom',effort:'low'}
  ];
  current.efforts={[lead]:{channel:'agy',model:'base-model',effectiveModel:'current-model',value:'high',levels:['low','high'],
    available:true,defaultLevel:'low',hint:''},
    [other]:{channel:'opencode',model:fixed,value:'default',levels:[],available:false,defaultLevel:'',hint:'当前模型不支持调节'}};
  current.readiness[lead]={ready:true,code:'READY',message:''};
  await p.route('**/api/agent/crew?*',r=>r.fulfill({json:current}));
  await p.route('**/api/agent/crew/effort',r=>r.fulfill({status:409,json:{error:'EFFORT_CHANGED',message:'强度已在另一窗口更新'}}));
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('jiepai-team-changed')));
  const primary=box(p,lead);
  await primary.locator('[data-effort-model]').filter({hasText:'current-model'}).waitFor();
  await level(primary).selectOption('low');
  await status(primary).filter({hasText:'另一窗口更新'}).waitFor();
  assert.equal(await level(primary).inputValue(),'high');
  assert.equal(await draft.textContent(),'保存冲突时保留的内容');
  for(const selector of ['.crew-job','.studio-event']){
    if(selector==='.studio-event')await click(p,'history');
    const rows=p.locator(selector);
    await rows.filter({hasText:'model-old'}).waitFor();
    const old=await rows.filter({hasText:'model-old'}).innerText();
    assert.match(old,/强度未记录/);assert.doesNotMatch(old,/跟随模型|高|低|current-model/);
    const records=rows.locator('[data-effort-record]');
    assert.match(await records.filter({hasText:'model-auto'}).innerText(),/跟随模型/);
    assert.match(await records.filter({hasText:'model-custom'}).innerText(),/低/);
  }
  await click(p,'tasks');await click(p,'hide-detail');await click(p,'talk','team');
  await click(p,'coop','compose');
  await p.locator('#ag-coop [name=mentions][value="'+other+'"]').check();
  await p.locator('#ag-coop [type=submit]').click();await p.locator('#dialog').waitFor({state:'hidden'});
  const secondary=box(p,other);
  await secondary.locator('[data-effort-model]').filter({hasText:fixed}).waitFor();
  assert.ok(await level(secondary).isDisabled());
  assert.equal(await secondary.locator('[data-ag-change=effort-member]').inputValue(),other);
  await narrow(p,secondary);
  // If the upstream removed a previously selected variant, default must still be reachable.
  Object.assign(current.efforts[other],{value:'high',available:true,hint:'档位已失效'});
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('jiepai-team-changed')));
  await status(secondary).filter({hasText:'档位已失效'}).waitFor();
  assert.deepEqual(await level(secondary).locator('option').evaluateAll(os=>os.map(o=>o.value)),['default','high']);
  await p.route('**/api/agent/crew/effort',r=>{
    Object.assign(current.efforts[other],{value:'default',available:false,hint:'当前模型不支持调节'});
    return r.fulfill({json:current});
  });
  const reset=await save(p,secondary,'default');
  assert.equal(reset.expected,'high');assert.equal(reset.model,fixed);
  assert.ok(await level(secondary).isDisabled());
});

test('推理强度 · 未提供原生档位的 OpenCode 角色可选低、中、高和极高偏好，仍使用原模型',async t=>{
  const f=isolated(t),{tab}=await lab(t,{env:{...f.env,JIEPAI_SIMULATE:'0'},driver:f.driver});
  const p=await tab('agent',ready());await live(p);
  const model='opencode/fixture-free';
  const member=await p.evaluate(async model=>{
    const api=AgentClient.request,scope=AgentWorkflow.scope(),lib=await api('/global-team');
    const selected=lib.scans.filter(x=>x.ready&&x.channel==='opencode').map(x=>x.id);
    const data=await api('/global-team/scan',{selected,confirmed:true,expectedRevision:lib.revision});
    const tool=data.scans.find(x=>x.channel==='opencode'&&x.catalog.includes(model));
    const {roles,teams,defaultTeam}=data;
    roles.find(r=>r.kind==='engineer').models=[{tool:tool.id,name:model}];
    const saved=await api('/global-team',{config:{roles,teams,chat:true,defaultTeam},expectedRevision:data.revision});
    const roster=await api('/teams/roster?'+new URLSearchParams(scope));
    const team=await api('/global-team/apply',{...scope,expectedRevision:saved.revision,expectedTeam:roster.revision,team:defaultTeam});
    return team.members.find(r=>r.kind==='engineer').id;
  },model);
  await p.reload();await live(p);await click(p,'talk',member);
  const area=box(p,member),select=level(area),config=(await crew(p)).efforts[member];
  const options=['pref-low','pref-medium','pref-high','pref-ultra'];
  assert.equal(config.preference,true);assert.deepEqual(config.levels,options);
  assert.ok(await select.isEnabled());assert.equal(await p.locator('#ag-compose').count(),0);
  const choices=await select.locator('option').evaluateAll(opts=>opts.map(o=>[o.value,o.textContent]));
  assert.deepEqual(choices.map(x=>x[0]),['default',...options]);
  for(const [i,label] of ['跟随模型','低','中','高','极高'].entries()){
    assert.ok(choices[i][1].includes(label),choices[i][1]);
  }
  let previous='default';
  for(const value of [...options,'default']){
    const body=await save(p,area,value);
    assert.equal(body.member,member);assert.equal(body.expected,previous);assert.equal(body.value,value);
    assert.equal(body.model,model);
    const saved=(await crew(p)).efforts[member];
    assert.equal(saved.value,value);assert.equal(saved.effectiveModel,model);
    assert.equal(await area.locator('[data-effort-model]').innerText(),model);
    previous=value;
  }
  assert.equal((await crew(p)).jobs.length,0);assert.ok(!f.calls.includes('run'));
});
