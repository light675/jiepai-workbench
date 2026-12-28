'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lab,ready,click}=require('../../qa/ui-agent.cjs');
const {isolated}=require('../../qa/global-team-lab.cjs');
const connected=p=>p.locator('#ag-root [data-connection=live]').waitFor();
const crew=p=>p.evaluate(()=>AgentClient.request('/crew?'+new URLSearchParams(AgentWorkflow.scope())));
const refresh=p=>p.evaluate(()=>window.dispatchEvent(new CustomEvent('jiepai-team-changed')));
const input=p=>p.locator('#ag-compose textarea');
const ui=p=>p.locator('dialog.gt-window');
const waitDialog=p=>ui(p).locator('.gt-layout:not([inert])').waitFor();
// These tests supply synthetic /crew HTTP responses. Use the original ticket
// shape to exercise older servers. Fast-path tests use the real WS contract.
async function originalTicket(context){
  await context.route('**/api/agent/stream-ticket',async r=>{
    const response=await r.fetch(),json=await response.json();
    delete json.snapshot;await r.fulfill({response,json});
  });
}
function remote(id,channel,account,catalog,fixed=false){
  return {id,nodeId:'test-node',nodeName:'甲骨文',remote:true,channel,provider:channel,account,
    label:{agy:'Antigravity CLI (agy)',codex:'Codex CLI',opencode:'OpenCode CLI'}[channel],selected:true,
    fixed:fixed?catalog[0]:'',dynamic:!fixed,live:true,ready:true,catalog};
}
test('角色选模 · 历史固定行和动态模型按工具、工作端、账号合并，保存仍使用对应来源',async t=>{
  const {tab}=await lab(t),p=await tab('overview',ready());
  const lib=await p.evaluate(()=>GlobalTeam.list().then(()=>AgentClient.request('/global-team')));
  lib.scans=[
    remote('old-1','codex','A',['foo'],true),remote('old-2','codex','A',['bar'],true),
    remote('live','codex','A',['foo','fast']),remote('other','codex','B',['foo']),
    remote('agy','agy','A',['one','two']),remote('oc','opencode','A',['opencode/test-free','vendor/demo'])
  ];
  lib.roles[0].models=[{tool:'old-2',name:'bar'}];
  const saved=[],scanned=[];
  await p.route('**/api/agent/global-team',r=>{
    if(r.request().method()==='POST')saved.push(r.request().postDataJSON().config);
    return r.fulfill({json:{...lib,...saved.at(-1)}});
  });
  await p.route('**/api/agent/global-team/scan',r=>{
    scanned.push(r.request().postDataJSON().selected);
    return r.fulfill({json:{...lib,...saved.at(-1)}});
  });
  await p.evaluate(()=>GlobalTeam.open());await waitDialog(p);
  const dialog=ui(p),act=async(cmd,id)=>{
    await dialog.locator((cmd==='tab'?'nav ':'')+'[data-gt='+cmd+']'+(id?'[data-id="'+id+'"]':'')).click();
    await waitDialog(p);
  };
  await act('tab','tools');
  assert.equal(await dialog.locator('.gt-source').count(),4);
  assert.equal(await dialog.locator('.gt-source:has-text("Codex CLI")').count(),2);
  await act('scan');
  assert.deepEqual(scanned[0],lib.scans.map(x=>x.id));
  await act('tab','roles');
  const tools=dialog.locator('[data-picker]'),models=dialog.locator('[data-match]');
  const names=()=>models.locator('option').evaluateAll(os=>os.map(o=>o.value));
  assert.equal(await tools.locator('option').count(),4);
  assert.deepEqual(await names(),['foo','fast']);
  await models.selectOption('fast');await act('add-model');
  assert.deepEqual(await names(),['foo']);
  await tools.selectOption('other');await act('add-model');
  await tools.selectOption('agy');await models.selectOption('two');await act('add-model');
  await tools.selectOption('oc');await models.selectOption('vendor/demo');
  assert.ok(await dialog.locator('[data-paid]').isVisible());
  await models.selectOption('opencode/test-free');await act('add-model');await act('save');
  assert.deepEqual(saved[0].roles[0].models,[{tool:'old-2',name:'bar'},{tool:'live',name:'fast'},
    {tool:'other',name:'foo'},{tool:'agy',name:'two'},{tool:'oc',name:'opencode/test-free'}]);
  assert.match(await dialog.locator('.gt-warning').innerText(),/未授权.*6 个角色/);
  await p.setViewportSize({width:360,height:780});
  assert.ok(await dialog.locator('.gt-body').evaluate(e=>e.scrollWidth-e.clientWidth<2));
});
test('对话 · 未配置允许保存但不运行，消息旁持久显示原因，快捷入口定位授权、角色和团队',async t=>{
  const f=isolated(t),{tab,context}=await lab(t,{env:{...f.env,JIEPAI_SIMULATE:'0'},driver:f.driver});
  await originalTicket(context);
  const p=await tab('agent',ready());await connected(p);
  const code=x=>p.locator('[data-readiness="'+x+'"]');
  await code('NO_MODEL').waitFor();await code('NO_MODEL').locator('button').click();
  await waitDialog(p);
  assert.equal(await ui(p).locator('aside .gt-active').getAttribute('data-id'),'director');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#ag-compose').count(),0);
  assert.ok(!await p.locator('[data-ag=tty-open]').isEnabled());
  const who=await p.locator('.ag-log').getAttribute('data-room');
  await click(p,'talk','team');
  await click(p,'coop','compose');
  await p.locator('#ag-coop [name=mentions][value="'+who+'"]').check();
  await p.locator('#ag-coop [type=submit]').click();await p.locator('#dialog').waitFor({state:'hidden'});
  await input(p).fill('先讨论，暂不开工');await p.locator('#ag-compose [type=submit]').click();
  const receipt=p.locator('.ag-post .crew-receipt[data-queued=false]');
  await receipt.waitFor();assert.match(await receipt.innerText(),/未调用模型.*选择模型/);
  await click(p,'dismiss');await p.reload();await connected(p);await receipt.waitFor();
  const current=await crew(p);
  assert.equal(current.jobs.length,0);assert.equal(current.directive,'discuss');
  assert.equal(f.calls.includes('run'),false);
  await click(p,'talk',who);
  await p.route('**/api/agent/crew?*',r=>r.fulfill({json:current}));
  for(const [k,section] of [['CHAT_OFF','tools'],['APPLY_TEAM','teams'],['OFFLINE','tools'],['MODEL_UNAVAILABLE','roles'],['PAUSED'],['STOPPED']]){
    current.readiness[who]={ready:false,code:k,message:'状态 <img> '+k};await refresh(p);
    await code(k).waitFor();assert.equal(await code(k).locator('img').count(),0);
    if(!section)continue;
    await code(k).locator('button').click();await waitDialog(p);
    assert.equal(await ui(p).locator('nav .gt-active').getAttribute('data-id'),section);
    await p.keyboard.press('Escape');await ui(p).waitFor({state:'detached'});
  }
});
test('对话 · 真实消息与运行关联，增量与轮询保留草稿、选区和输入法，失败后丢弃迟到包',async t=>{
  const {tab,context}=await lab(t);
  await originalTicket(context);
  await context.addInitScript(()=>{
    const WebSocket=window.WebSocket;
    window.WebSocket=class extends WebSocket{
      constructor(...args){super(...args);window.fixtureSocket=this;}
    };
  });
  const p=await tab('agent',ready());await connected(p);
  const channel=await p.locator('.ag-log').getAttribute('data-room');
  const id=require('node:crypto').randomUUID();
  await p.evaluate(({id,channel})=>AgentClient.request('/messages',{...AgentWorkflow.scope(),id,channel,
    text:'准备核对',impact:false,taskId:''}),{id,channel});
  const current=await crew(p),job={id:'job',messageId:id,member:channel,channel,model:'isolated',state:'running',preview:'已读取',startedAt:123};
  current.readiness[channel]={ready:true,code:'READY',message:''};
  current.jobs=[job];await p.route('**/api/agent/crew?*',r=>r.fulfill({json:current}));
  await refresh(p);
  const row=p.locator('.ag-post').filter({hasText:'准备核对'}),preview=row.locator('[data-crew-preview]');
  await preview.waitFor();assert.equal(await preview.innerText(),'已读取');
  const packet=(preview,overrides={})=>p.evaluate(data=>window.fixtureSocket.dispatchEvent(
    new MessageEvent('message',{data:JSON.stringify(data)})),{type:'crew-preview',...job,preview,...overrides});
  await input(p).fill('回答还在输入');
  await input(p).evaluate(el=>{
    window.editor=el;el.focus();el.setSelectionRange(2,4);
    el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  });
  await packet('另一个成员的预览',{member:'other'});
  await packet('另一个会话的预览',{channel:'team'});
  assert.equal(await preview.innerText(),'已读取');
  await packet('已读取 <img> 全文');
  assert.equal(await preview.innerText(),'已读取 <img> 全文');assert.equal(await preview.locator('img').count(),0);
  await input(p).evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
  await refresh(p);
  await p.waitForTimeout(150);
  assert.equal(await preview.innerText(),'已读取 <img> 全文');
  job.preview='已读取 <img> 全文及后续';await refresh(p);
  await preview.filter({hasText:'及后续'}).waitFor();
  const unchanged=()=>input(p).evaluate(el=>[el===window.editor,el===document.activeElement,el.selectionStart,el.selectionEnd,el.value]);
  assert.deepEqual(await unchanged(),[true,true,2,4,'回答还在输入']);
  job.state='failed';job.reason='测试节点已断开';await refresh(p);
  await row.locator('[data-job-state=failed]').waitFor();
  assert.match(await row.innerText(),/回复失败.*测试节点已断开/);
  await packet('迟到的预览文本');assert.equal(await preview.count(),0);
  assert.deepEqual(await unchanged(),[true,true,2,4,'回答还在输入']);
});
