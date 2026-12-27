'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {stable}=require('../../dist/project-access.js');
const {hash}=require('../../agent/database.cjs');
const {setup}=require('../../qa/hosting.cjs');
const {demo,spec}=require('../../qa/cycles.cjs');
const {lab}=require('../../qa/ui-agent.cjs');
const {until}=require('../../qa/lab.cjs');
const {configFixture}=require('../../qa/real-lab.cjs');
const {co,screen,apply,confirm,panel,host,active}=require('../../qa/host-ui.cjs');
const {transfer}=require('../../qa/coop.cjs');
const proposal=()=>({requestId:randomUUID(),goal:'断线恢复指引示例',tasks:[
  {title:'起草协议',phase:'设计',after:0,acceptance:'重连后编号不变'},
  {title:'复验协议',phase:'复核',after:1,acceptance:'真实复现断线'}
]});
const plan=(p,d)=>({id:d.id,version:1,digest:d.digest,base:hash(stable(p)),confirmed:true,
  startNumber:p.tasks.reduce((n,t)=>Math.max(n,t.number),0)+1,
  tasks:d.original.tasks.map(t=>({...t,start:'2027-01-01',due:'2027-01-10'}))});
const receipt=(a,d,state='applied',expected=200)=>a.post('/breakdowns/decision',{id:d.id,version:d.version,proof:d.proof,
  state,reason:'示例核对',confirmed:true,receipt:d.packet?.receipt},expected);
test('V10 · 非本人只可提议，变更、重复、伪造及越权不造成额外写入',async t=>{
  const a=await setup(t),seat=await a.seat('echo'),lead=await a.seat('alpha');
  const body=proposal(),v=await a.post('/breakdowns',body,200,seat);
  assert.deepEqual(v,{id:body.requestId,state:'draft'});
  assert.equal((await a.get('/breakdowns',{},403,seat)).error,'OWNER');
  const d=await a.get('/breakdowns',v);assert.equal(d.origin,'proposal');
  const r=await a.post('/breakdowns',proposal(),200,lead);
  assert.equal((await a.get('/breakdowns',r)).origin,'director');
  assert.equal((await receipt(a,d,'declined')).state,'declined');
  await a.post('/breakdowns/prepare',plan(a.w.projects[0],d),409);
  await a.post('/breakdowns',{...body,goal:'同编号冒用'},409);
  const original=proposal(),p=await a.post('/breakdowns',original);
  assert.deepEqual(await a.post('/breakdowns',original),p);
  for(const change of [{after:1},{after:-1},{title:'复验协议'},{status:'done'},{phase:' '},{title:'多行\n标题'}]){
    const u=proposal();Object.assign(u.tasks[0],change);await a.post('/breakdowns',u,400);
  }
  const base=plan(a.w.projects[0],p),broken=structuredClone(base);
  broken.tasks[1].due='2025-01-01';
  await a.post('/breakdowns/prepare',base,403,lead);
  await a.post('/breakdowns/prepare',broken,422);
  await a.post('/breakdowns/prepare',{...base,confirmed:false},400);
  await a.post('/breakdowns/prepare',{...base,digest:hash('x')},409);
  const [u,x]=await Promise.all([1,2].map(()=>a.post('/breakdowns/prepare',base)));
  assert.deepEqual(u,x);
  assert.equal(u.packet.tasks[1].dependency,u.packet.tasks[0].id);
  assert.ok(u.packet.tasks.every(t=>t.status==='todo'&&!t.completedOn&&t.progressLog.length===0));
  await a.post('/breakdowns/prepare',{...base,startNumber:12},409);
  assert.ok((await a.inspect()).blockers.some(x=>x.type.includes('提案')));
  assert.equal((await receipt(a,u,'conflict')).state,'conflict');
  await receipt(a,u,'applied',409);
  assert.equal((await a.inspect()).blockers.length,0);
});
test('V10 · 托管主本核对版本、目标及任务内容，迭代与未决确认互斥',async t=>{
  const a=await demo(t),p=a.h.project,d=await a.post('/breakdowns',proposal()),body=plan(p,d);
  await a.post('/breakdowns/prepare',{...body,startNumber:100},409);
  await a.post('/breakdowns/prepare',{...body,base:hash('x')},409);
  const v=await a.post('/breakdowns/prepare',body);
  await receipt(a,v,'applied',409);
  assert.equal((await a.preview(spec(),409)).error,'PENDING_GOALS');
  const q=structuredClone(p);q.tasks.push(...v.packet.tasks);
  const h=await a.save(a.h,q);
  const r=await receipt(a,v);assert.equal(r.state,'applied');
  assert.deepEqual(await receipt(a,v),r);
  assert.equal(h.revision,a.h.revision+1);
  assert.deepEqual((await a.get()).project.tasks,q.tasks);
});
test('V10 · 已启动迭代的项目只能先存草稿，不能静默追加任务',async t=>{
  const a=await demo(t),p=a.h.project;await a.start(spec());
  const d=await a.post('/breakdowns',proposal());
  assert.equal((await a.post('/breakdowns/prepare',plan(p,d),409)).error,'ACTIVE_CYCLE');
  assert.equal((await a.get('/breakdowns',{id:d.id})).state,'draft');
});
for(const scenario of ['breakdown','success'])test('V10 · 命名总设计师仅产生待核对提案，替身输出不允许写入 · '+scenario,async t=>{
  const f=configFixture(t,scenario),a=await setup(t,undefined,{env:f.env,driver:f.driver});
  await a.sync();await a.post('/teams',{expectedRevision:0,action:'save',config:f.config});
  await a.post('/execution/activate',{code:f.code});
  const probe=await a.post('/execution/probe',{resource:'codex'});
  const m=await a.msg({channel:f.lead.id,text:'如何拆成两项？',taskId:''});
  const req={resource:'codex',model:f.config.models[0].id,member:f.lead.id,teamRevision:1,checkId:probe.id,channel:f.lead.id,messageId:m.id,kind:'breakdown'};
  await a.post('/calls/preview',{...req,member:f.writer.id},403);
  const preview=await a.post('/calls/preview',req);
  const sample=JSON.parse(preview.input.split('\n').find(s=>s.includes('{"summary"')).replace(/^[^{]+/,''));
  assert.deepEqual(sample.tasks.map(x=>x.after),[0,1]);assert.equal(preview.plan.fixture,true);
  assert.equal((await a.get('/breakdowns')).items.length,0);
  const c=await a.post('/calls',{...req,proof:preview.proof,requestId:randomUUID(),confirmed:true});
  let done;
  for(let i=0;i<100;i++){
    done=(await a.get('/calls')).items.find(x=>x.id===c.id);
    if(done.state!=='running')break;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  const drafts=(await a.get('/breakdowns')).items;
  const messages=(await a.get('/messages',{channel:f.lead.id})).items;
  if(scenario==='success'){
    assert.equal(done.state,'failed');assert.equal(drafts.length,0);assert.equal(messages.length,1);return;
  }
  assert.equal(done.state,'succeeded',done.reason);
  assert.equal(drafts.length,1);assert.equal(done.draftId,c.id);
  const d=await a.get('/breakdowns',{id:c.id});
  assert.deepEqual(d.original.tasks.map(t=>t.after),[0,1]);
  assert.equal(d.origin,'fixture');assert.equal(messages.at(-1).id,d.reply_id);
  assert.equal((await a.post('/breakdowns/prepare',plan(a.w.projects[0],d),409)).error,'SIMULATED');
});


const block=(p,i)=>p.locator('#ag-coop [data-bd-row]').nth(i);
const draftList=p=>p.evaluate(()=>AgentClient.request('/breakdowns?'+new URLSearchParams(AgentWorkflow.scope())));
function empty(){
  const w=transfer();Object.assign(w.projects[0],{tasks:[],requirements:[],defects:[]});return w;
}
async function form(p,short=false){
  await panel(p,'breakdowns');await co(p,'new');await screen(p,'breakdownNew');
  const v=proposal();
  await p.locator('#ag-coop [name=goal]').fill(v.goal);
  for(let i=0;i<(short?1:2);i++){
    const row=block(p,i);
    if(i)await co(p,'more');
    const task=v.tasks[i];
    await row.locator('[name=label]').fill(task.title);
    await row.locator('[name=phase]').fill(task.phase);
    await row.locator('[name=acceptance]').fill(task.acceptance);
    assert.equal(await row.locator('[name=start]').inputValue(),await p.evaluate(()=>today()));
    await row.locator('[name=after]').selectOption(String(task.after));
    await row.locator('summary').click();
    if(i)await row.locator('[data-quick-due="7"]').click();
    else await row.locator('[name=remaining]').fill('2');
    assert.equal(await row.locator('[name=due]').inputValue(),await p.evaluate(n=>dueFromRemaining(n),i?'7':'2'));
    assert.equal(await row.locator('[name=remaining]').inputValue(),i?'7':'2');
  }
  if(!short){
    await co(p,'more');await block(p,2).locator('[data-co=remove]').click();
    assert.equal(await block(p,0).locator('[name=remaining]').inputValue(),'2');
    assert.equal(await block(p,1).locator('[name=remaining]').inputValue(),'7');
  }
  await apply(p);await screen(p,'breakdownCheck');
}
async function applied(p){
  await screen(p,'breakdownView');
  await p.locator('#ag-coop [data-co=tasks]').waitFor();
  const list=await draftList(p);
  assert.equal(list.items.length,1);assert.equal(list.items[0].state,'applied');
}
test('V10 · Edge 空项目目标拆解和日期互算，丢回执跨刷新核对，原 ID 和依赖不重复',async t=>{
  const {tab}=await lab(t,{manualClock:true}),p=await tab('agent',empty());
  const read=()=>p.evaluate(()=>JSON.parse(localStorage.getItem(STORAGE_KEY)).projects[0]);
  const original=await read();
  await form(p);await co(p,'edit');await screen(p,'breakdownEdit');
  await block(p,1).locator('[name=label]').fill('用户改名并复验');
  await apply(p);await screen(p,'breakdownCheck');
  assert.deepEqual(await read(),original);
  await p.route('**/api/agent/breakdowns/decision',r=>r.abort(),{times:1});
  await confirm(p);await p.locator('#ag-coop .form-error:visible').waitFor();
  assert.match(await p.locator('#ag-coop .form-error').textContent(),/回执待核实/);
  const q=await read();assert.equal(q.tasks.length,2);
  assert.equal(q.tasks[1].title,'用户改名并复验');assert.equal(q.tasks[1].dependency,q.tasks[0].id);
  assert.deepEqual(q.tasks.map(x=>x.number),[1,2]);
  assert.equal((await draftList(p)).items[0].state,'pending');
  await p.reload();await panel(p,'breakdowns');await co(p,'view');await screen(p,'breakdownView');
  assert.equal(await p.locator('#ag-coop [type=submit]').textContent(),'仅补回执');
  await confirm(p);await applied(p);assert.deepEqual(await read(),q);
  await p.locator('#ag-coop [data-co=task]').first().click();
  await p.locator('#dialog').waitFor({state:'hidden'});
});
test('V10 · Edge 托管写入只改主本，原职业、需求、缺陷、原任务与个人副本保持一致',async t=>{
  const {tab}=await lab(t,{manualClock:true}),p=await tab('agent',transfer());
  const raw=()=>p.evaluate(()=>localStorage.getItem(STORAGE_KEY)),before=await raw();
  const h=await active(p);await form(p);await confirm(p);await applied(p);
  const after=await host(p);
  assert.equal(after.revision,h.revision+1);
  const q=after.project,added=q.tasks.splice(h.project.tasks.length);
  assert.deepEqual(q,h.project);assert.equal(added.length,2);
  assert.equal(added[1].dependency,added[0].id);assert.equal(await raw(),before);
});
test('V10 · 两个 Edge 窗口同时确认同一份提案，仅追加一个 ID，丢失确认可重新核对',async t=>{
  const {tab}=await lab(t,{manualClock:true}),p=await tab('agent',empty());
  await form(p,true);
  const q=await tab('agent');
  await panel(q,'breakdowns');await co(q,'view');await co(q,'edit');await screen(q,'breakdownEdit');
  await block(q,0).locator('summary').click();await block(q,0).locator('[name=remaining]').fill('2');
  await apply(q);await screen(q,'breakdownCheck');
  // Delay the actual acknowledgement on both pages. Both continue to use the real local service.
  let release;
  const barrier=new Promise(resolve=>{release=resolve;});
  let arrived=0;
  for(const page of [p,q])await page.route('**/api/agent/breakdowns/decision',async route=>{
    arrived++;await barrier;await route.continue();
  });
  await Promise.all([p,q].map(z=>z.locator('#ag-coop [name=checked]').check()));
  try{
    await Promise.all([p,q].map(z=>z.locator('#ag-coop [type=submit]').evaluate(b=>b.click())));
    await until(p,()=>JSON.parse(localStorage.getItem(STORAGE_KEY)).projects[0].tasks.length===1);
    assert.equal((await draftList(p)).items[0].state,'pending');
  }finally{release();}
  // This browser driver can resolve waitForFunction on a truthy Promise even when it resolves to false.
  await until(p,async()=>{const x=await AgentClient.request('/breakdowns?'+new URLSearchParams(AgentWorkflow.scope()));return x.items[0].state==='applied';});
  assert.ok(arrived>=1);
  await Promise.all([p.reload(),q.reload()]);
  for(const z of [p,q]){
    await panel(z,'breakdowns');await co(z,'view');await applied(z);
    const tasks=await z.evaluate(()=>currentProject().tasks);
    assert.equal(tasks.length,1);assert.equal(tasks[0].number,1);
  }
  assert.deepEqual(await p.evaluate(()=>currentProject().tasks),await q.evaluate(()=>currentProject().tasks));
});
