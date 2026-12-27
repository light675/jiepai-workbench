'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {legacyProject}=require('../../qa/ui-agent.cjs');
const {lab,click,closed,read,approve,task}=require('../../qa/ui-agent.cjs');
const {transfer}=require('../../qa/coop.cjs');
const {until}=require('../../qa/lab.cjs');
const {consume}=require('../../dist/agent-stream.js');
const form=p=>p.locator('#ag-coop');
const field=(p,k)=>form(p).locator('[name="'+k+'"]');
const co=(p,k)=>form(p).locator('[data-co="'+k+'"]').first().click();
const open=require('../../qa/ui-agent.cjs').openPanel;
async function screen(p,key){
  try{await p.locator('#ag-coop[data-screen="'+key+'"]').waitFor();}
  catch(e){throw Error('未打开 '+key+' '+(await p.locator('#dialog').innerText()).slice(-420)+' '+e.message);}
}
async function submit(p,screenName){
  await form(p).locator('[type=submit]').click();
  if(screenName)await screen(p,screenName);
}
const dialogClose=async p=>{await p.locator('#dialog .dialog-head [data-action=close]').click();await closed(p);};
const readQueue=p=>p.evaluate(()=>AgentClient.request('/orders?'+new URLSearchParams(AgentWorkflow.scope())));
async function plan(p){
  await click(p,'coop','queue');await screen(p,'queue');await co(p,'plan');await screen(p,'plan');
  await field(p,'taskId').selectOption('join');
  await form(p).locator('.co-summary').getByText('无').last().waitFor();
  await form(p).locator('[name=extra][value=b]').check();await form(p).locator('[name=extra][value=srv]').check();
  await submit(p,'queue');return readQueue(p);
}
async function schedule(p,id,method='smart'){
  await co(p,'new');await screen(p,'order');
  await field(p,'taskId').selectOption(id);
  await until(p,x=>document.querySelector('#ag-coop [name=goal]')?.value===x,({b:'客户端',srv:'服务端',join:'双端集成',doc:'说明文档'})[id]);
  await field(p,'method').selectOption(method);
  await submit(p,'queue');await form(p).locator('[data-order="'+id+'"]').first().waitFor();
}
test('V5-04 · 重连事件去重，交错项目的序号间断不会丢后续事件',()=>{
  const s={after:10,ids:new Set()},packet=items=>consume(s,{type:'events',items});
  const a={seq:14,id:'a'},b={seq:20,id:'b'},c={seq:23,id:'c'};
  assert.deepEqual(packet([a,b]),[a,b]);
  assert.deepEqual(packet([a,b,{...a,seq:21},c]),[c]);assert.equal(s.after,23);
  assert.deepEqual(packet([c]),[]);
});
test('V5-01 · Edge 原任务图、三个派工、模拟验收与回写，直到必要前置全部完成',async t=>{
  const {tab,server}=await lab(t,{manualClock:true});
  const p=await legacyProject(tab,transfer()),before=await read(p);
  const q=await plan(p);
  assert.deepEqual(q.graph.tasks.find(t=>t.id==='join').extra,['b','srv']);
  await schedule(p,'b');await schedule(p,'srv');await schedule(p,'join');
  const queue=await readQueue(p);
  assert.equal(queue.orders.find(o=>o.taskId==='join').state,'waiting');
  assert.equal(queue.orders.filter(o=>o.state==='running').length,2);
  assert.deepEqual(await read(p),before);
  server.runtime.advance(Date.now()+500);server.runtime.advance(Date.now()+2500);
  for(const id of ['b','srv']){
    await co(p,'reload');await form(p).locator('[data-order='+id+'] [data-co=run]').click();await closed(p);
    await p.locator('.ag-proof').waitFor();await approve(p,'complete',id+' 已测试');
    assert.equal((await task(p,id)).progressLog.length,1);
    await click(p,'coop','queue');await screen(p,'queue');
    await p.evaluate(()=>AgentClient.request('/queue/advance',AgentWorkflow.scope()));
    const next=await readQueue(p);assert.equal(!!next.orders.find(o=>o.taskId==='join').runId,id==='srv');
  }
  assert.equal((await task(p,'join')).status,'todo');
  assert.equal((await task(p,'join')).dependency,'');
  assert.equal((await task(p,'join')).extra,undefined);
  assert.equal((await task(p,'b')).dependency,'a');
});
test('V5-03 · Edge 讨论组、点名与文本附件、引用、网络丢回执后重试不重复，隔离标签实时接收',async t=>{
  const {tab}=await lab(t);const p=await legacyProject(tab,transfer());
  await click(p,'coop','topics');await screen(p,'topics');await co(p,'new');
  await screen(p,'newTopic');await field(p,'label').fill('接口讨论');
  await field(p,'kind').selectOption('discussion');await form(p).locator('[name=audience][value=gamma]').check();
  await submit(p);await closed(p);await p.locator('.ag-subhead').getByText('接口讨论').waitFor();
  await p.locator('[data-connection=live]').waitFor();
  const b=await tab('agent');await b.locator('.ag-people').getByText('接口讨论').click();
  await b.locator('[data-connection=live]').waitFor();
  const box=b.locator('#ag-compose textarea');await box.fill('完整草稿，保留焦点');
  await click(p,'coop','compose');await screen(p,'compose');
  await form(p).locator('[name=mentions][value=gamma]').check();
  await field(p,'files').setInputFiles({name:'规范.md',mimeType:'text/markdown',buffer:Buffer.from('版本二的独立样例')});
  await submit(p);await closed(p);
  await p.fill('#ag-compose textarea','检查协议');let interrupted=false;
  await p.route('**/api/agent/crew/messages',async route=>{
    if(!interrupted&&route.request().method()==='POST'){
      interrupted=true;await route.fetch();return route.abort('failed');
    }
    return route.continue();
  });
  await p.locator('#ag-compose button[type=submit]').click();
  await p.locator('[data-ag=resend]').waitFor();await click(p,'resend');
  await p.locator('[data-ag=resend]').waitFor({state:'hidden'});
  assert.equal(await p.locator('.ag-post p').getByText('检查协议',{exact:true}).count(),1);
  await b.locator('.ag-post').getByText('检查协议',{exact:true}).waitFor();
  assert.equal(await box.inputValue(),'完整草稿，保留焦点');assert.match(await b.locator('.ag-post').first().innerText(),/@Gamma/);
  await click(p,'attachment');await form(p).getByText('版本二的独立样例',{exact:true}).waitFor();
  await dialogClose(p);await click(p,'quote');await p.fill('#ag-compose textarea','这次回归');await p.press('#ag-compose textarea','Control+Enter');
  await b.locator('.ag-post blockquote').getByText('检查协议').waitFor();
  await p.reload();await p.locator('.ag-subhead').getByText('接口讨论').waitFor();
  assert.equal(await p.locator('.ag-post').count(),2);
});
test('V5-05 · Edge 首轮互不可见、异议纪要、凭单裁决与转任务草稿，全程不自动改个人项目',async t=>{
  const {tab}=await lab(t);const p=await legacyProject(tab,transfer()),before=await read(p);
  await click(p,'coop','meetings');await co(p,'new');await field(p,'topic').fill('协议重发策略');
  await submit(p,'meeting');
  for(const s of ['alpha','echo','sigma']){
    await field(p,'speaker').selectOption(s);await field(p,'text').fill('代录观点 '+s);await submit(p);
    await until(p,()=>document.querySelector('#ag-coop [name=text]')?.value==='');
    assert.doesNotMatch(await form(p).innerText(),/代录观点/);
  }
  await co(p,'lock');await form(p).getByText('代录观点 alpha',{exact:true}).waitFor();
  await field(p,'speaker').selectOption('sigma');await field(p,'kind').selectOption('objection');
  await field(p,'text').fill('保留所有原始回执');await submit(p);
  await form(p).locator('.co-thread').getByText('保留所有原始回执').waitFor();
  await co(p,'finish');await co(p,'summarize');await screen(p,'minutes');
  for(const [key,value] of Object.entries({consensus:'编号不能变',differences:'最大次数',decision:'按幂等方式重发',deadline:'联调前',newTitle:'重发测试'}))
    await field(p,key).fill(value);
  await submit(p,'meeting');await form(p).locator('[data-co=decision]').waitFor();
  await open(p,'access');await submit(p);
  const secret=form(p).locator('#co-key input');await secret.waitFor();
  const value=await secret.inputValue();assert.equal(value.length,64);
  await open(p,'meetings');await co(p,'open');await co(p,'decision');await screen(p,'decision');
  await field(p,'action').selectOption('approve');await field(p,'text').fill('确认复测');await field(p,'seat').fill(value);await submit(p,'meeting');
  await co(p,'draft');
  await p.locator('#dialog [name=title]').waitFor();assert.equal(await p.inputValue('#dialog [name=title]'),'重发测试');
  assert.deepEqual(await read(p),before);
  assert.equal(await p.evaluate(val=>JSON.stringify(localStorage).includes(val)||JSON.stringify(sessionStorage).includes(val),value),false);
});
test('V5-06 · 新面板跨 4 档窗口及深浅色，无横向内容丢失、保存和导出没有混入执行库',async t=>{
  const {tab}=await lab(t),p=await legacyProject(tab,transfer()),before=await read(p);await click(p,'coop','queue');
  for(const [width,height] of [[1536,864],[1024,768],[768,720],[390,720]]){
    await p.setViewportSize({width,height});
    for(const mode of ['dark','light']){
      await p.evaluate(m=>{appearance.mode=m;applyAppearance();},mode);
      for(const k of ['queue','plan','directives','topics','meetings','bulletins','calls','access']){
        await open(p,k);await screen(p,k);
        const errors=await p.evaluate(()=>[...document.querySelectorAll('#dialog,#ag-coop,.co-main,.co-body,.co-entry')]
          .filter(n=>n.scrollWidth>n.clientWidth+3||n.getBoundingClientRect().right>innerWidth+2||n.getBoundingClientRect().left<0).map(n=>n.className||n.id));
        assert.deepEqual(errors,[],width+' '+k+' '+mode+' '+errors.join(','));
      }
    }
  }
  assert.deepEqual(await read(p),before);
  assert.deepEqual(await p.evaluate(()=>JSON.parse(ProjectAccess.exportJSON(state))),{...before,role:'general'});
});
