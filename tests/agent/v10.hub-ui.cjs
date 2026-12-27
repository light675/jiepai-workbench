'use strict';
// The controller, TLS credentials, personal copy and browser profile are all disposable.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {labHub}=require('../../qa/hub.cjs');
const {browser,screen,co,sign}=require('../../qa/node-ui.cjs');
const {mixed}=require('../../qa/host-ui.cjs');
const {lab,click,closed}=require('../../qa/ui-agent.cjs');

const context=p=>p.evaluate(()=>window.JiepaiDesktop.getTestContext());
const place=(p,name)=>p.locator('[data-hub-location="'+name+'"]').waitFor();
const control=(p,name)=>p.locator('#content [data-action="'+name+'"]');
const noContext=async p=>assert.deepEqual(Object.keys(await context(p)),['error']);
const row=p=>p.locator('#dialog .hs-results');
async function enter(t){
  const a=await labHub(t);
  const {p}=a.hold(await browser(a.origin,a.tls.ca));
  await p.goto(a.origin+'/');
  assert.equal(await p.locator('[data-hub-location]').count(),0);
  await p.locator('[name=secret]').fill(a.secret);
  await p.getByRole('button',{name:'登录'}).click();
  await place(p,'example');
  await noContext(p);
  await p.evaluate(value=>localStorage.setItem(STORAGE_KEY,JSON.stringify(value)),mixed());
  await p.reload();
  await place(p,'personal');
  return p;
}

test('项目概览 · 个人版无主控引导或测试上下文',async t=>{
  const {tab}=await lab(t),p=await tab('overview',mixed());
  assert.equal(await p.locator('[data-hub-location]').count(),0);
  await noContext(p);
});

test('本机副本 · 核对期间不读取成员工作，关闭后恢复会话且不迁移项目',async t=>{
  const p=await enter(t),posts=[];
  const calls=[];
  p.on('request',req=>{
    const path=new URL(req.url()).pathname;
    if(req.method()==='POST'&&!path.endsWith('/stream-ticket'))posts.push(path);
    if(path.endsWith('/crew'))calls.push(path);
  });
  await control(p,'hub-hosting').click();await screen(p,'hosting');
  await co(p,'inspect');await screen(p,'hostInspect');
  assert.deepEqual(calls,[]);
  const pull=p.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/crew'));
  await p.keyboard.press('Escape');await closed(p);
  assert.ok((await pull).ok());assert.deepEqual(posts,['/api/agent/hosting/inspect']);
  await click(p,'back');await place(p,'personal');
});

test('项目概览 · 登录后只读核对，迁移本机副本，隔离样例记录按请求去重且不显示原始凭据',async t=>{
  const p=await enter(t);
  const posts=[],requests=[];
  p.on('request',r=>{
    const route=new URL(r.url()).pathname;
    // Reload may finish issuing its read-only live subscription after the page is visible.
    // Keep every business POST observable, including unexpected writes during inspection.
    if(r.method()==='POST'&&route!=='/api/agent/stream-ticket')posts.push(route);
    if(route.endsWith('/windows-test'))requests.push(r.method());
  });
  const raw=()=>p.evaluate(()=>localStorage.getItem(STORAGE_KEY)),before=await raw();
  await noContext(p);
  assert.match(await p.locator('.hs-location').innerText(),/本机副本.*\n.*甲骨文/);
  assert.equal(await control(p,'windows-history').count(),0);
  await p.locator('[data-help=hub-project]').click();
  await p.locator('#section-help[open]').waitFor();
  await p.keyboard.press('Escape');
  await control(p,'hub-hosting').click();
  await screen(p,'hosting');
  assert.deepEqual(posts,[]);
  assert.equal(await raw(),before);
  await co(p,'inspect');await screen(p,'hostInspect');
  await sign(p);
  await p.locator('[data-co=abort]').waitFor();
  await noContext(p);
  await sign(p);await closed(p);
  await click(p,'back');
  await place(p,'active');
  assert.equal(await control(p,'hub-hosting').count(),0);
  const data=await context(p);
  assert.deepEqual(Object.keys(data).sort(),['instance','generation','projectId','hostId','expectedRevision','digest','name','tasks'].sort());
  assert.equal(data.expectedRevision,1);
  assert.equal(data.projectId,'p');
  assert.ok(data.tasks.length&&data.tasks.every(r=>Object.keys(r).sort().join()==='id,title'));
  assert.deepEqual(requests,[]);
  await control(p,'windows-history').click();
  await row(p).getByText(/暂无 Windows/).waitFor();
  await p.keyboard.press('Escape');await closed(p);
  const path='**/api/agent/nodes/windows-test?*';
  const at=Date.now(),record={at,revision:1,taskId:'b',program:'hidden-field',proof:'hidden-field',requestId:'same'};
  const payload={enabled:true,expires:at+60000,device:'hidden-field',history:[
    {...record,kind:'windows-result',elapsed:251,passed:true,checks:6},
    {...record,kind:'windows-request'},
    {...record,kind:'windows-failed',requestId:'err'},
    {...record,kind:'windows-request',requestId:'wait'}
  ]};
  await p.route(path,r=>r.fulfill({json:payload}));
  await control(p,'windows-history').click();
  await row(p).getByText('样例通过').waitFor();
  assert.equal(await row(p).locator('li').count(),3);
  assert.match(await row(p).innerText(),/251 毫秒/);
  assert.doesNotMatch(await p.locator('#dialog').innerHTML(),/hidden-field/);
  assert.match(await p.locator('#dialog').innerText(),/隔离样例.*不代表业务验收/);
  await p.locator('#dialog [data-help=windows-history]').click();
  await p.locator('#section-help[open]').waitFor();
  await p.keyboard.press('Escape');
  for(const width of [320,390,768,1440]){
    await p.setViewportSize({width,height:720});
    const bad=await p.evaluate(()=>[...document.querySelectorAll('#dialog,.hs-results,.hs-location,.hs-links')].some(el=>el.scrollWidth>el.clientWidth+2));
    assert.equal(bad,false,'width '+width);
  }
  await p.unroute(path);
  await p.route(path,r=>r.fulfill({status:404,json:{message:'hidden-field'}}));
  await p.locator('#dialog [data-action=windows-history]').click();
  await row(p).getByText(/不支持/).waitFor();
  await p.keyboard.press('Escape');await closed(p);
  assert.deepEqual(requests,['GET','GET','GET']);
  assert.equal(await raw(),before);
  assert.deepEqual(await context(p),data);
  await p.locator('#sidebar [data-action=switch-project][data-id=second]').click();
  await place(p,'personal');await noContext(p);
  await p.locator('#sidebar [data-action=switch-project][data-id=p]').click();
  await place(p,'active');
  await p.route('**/api/agent/host-snapshot',r=>r.abort());
  await p.evaluate(()=>AgentHosting.refresh(true));
  await place(p,'pending');await noContext(p);
  assert.equal(await control(p,'windows-history').count(),0);
  await p.unroute('**/api/agent/host-snapshot');
  await p.evaluate(()=>AgentHosting.refresh(true));
  await place(p,'active');
  assert.deepEqual(await context(p),data);
  await p.route('**/api/agent/health',r=>r.fulfill({status:401,json:{error:'LOGIN'}}));
  await p.evaluate(()=>AgentClient.request('/health').catch(()=>{}));
  await place(p,'pending');await noContext(p);
  await p.unroute('**/api/agent/health');
  await p.evaluate(()=>AgentHosting.refresh(true));
  await place(p,'pending');await noContext(p);
  // The simulated 401 must inhibit all further verification in the expired
  // document. Reload to re-authenticate with this lab's still-valid session.
  await p.reload();
  await place(p,'active');
  assert.deepEqual(await context(p),data);
  await p.evaluate(()=>localStorage.removeItem(ProjectAccess.sourceKey));
  await noContext(p);
});

test('工作区快照 · 等待网络不持有写锁，修订推送追赶旧响应，未修改的主本不重传',async t=>{
  const p=await enter(t),tags=[];
  p.on('websocket',ws=>ws.on('framereceived',({payload})=>{
    const packet=JSON.parse(String(payload));
    if(packet.type==='hosting-revisions')tags.push(packet.tag);
  }));
  await control(p,'hub-hosting').click();await screen(p,'hosting');
  await co(p,'inspect');await screen(p,'hostInspect');
  await sign(p);await p.locator('[data-co=abort]').waitFor();
  await sign(p);await closed(p);await click(p,'back');await place(p,'active');
  const before=await context(p),raw=await p.evaluate(()=>localStorage.getItem(STORAGE_KEY));
  assert.equal(before.expectedRevision,1);
  // Let Edge verify the pinned TLS certificate and receive the real packet.
  // Hold its delivery to AgentClient only, without simulating any response.
  await p.evaluate(()=>{
    const fetch=window.fetch,gate=new Promise(resolve=>{window.releaseSnapshot=resolve;});
    window.snapshots=[];
    window.fetch=async(url,options)=>{
      const response=await fetch(url,options);
      if(url==='/api/agent/host-snapshot'){
        const json=await response.clone().json();
        window.snapshots.push({body:JSON.parse(options.body),json});
        if(window.snapshots.length===1)await gate;
      }
      return response;
    };
  });
  const refresh=p.evaluate(()=>AgentHosting.refresh(true));
  try{
    await p.waitForFunction(()=>window.snapshots.length>0);
    assert.ok(await p.evaluate(()=>navigator.locks.request('jiepai-workspace-v1:write',
      {mode:'exclusive',ifAvailable:true},lock=>!!lock)),'等待远程快照时应允许本地写入');
    const first=await p.evaluate(()=>window.snapshots[0]);
    assert.equal(first.body.items[0].known.revision,1);
    assert.deepEqual(first.json.items,[{id:before.hostId,same:true}]);
    assert.ok(!JSON.stringify(first.body).includes(before.name));
    const start=tags.length;
    // Make an external authoritative edit through the real lab service. It
    // does not update the browser's in-memory project or emit a storage event.
    const revision=await p.evaluate(async()=>{
      const {hostId,expectedRevision,digest}=window.JiepaiDesktop.getTestContext();
      const h=await AgentClient.request('/hosting/save',{...AgentWorkflow.scope(),hostId,expectedRevision,digest,
        requestId:crypto.randomUUID(),project:{...currentProject(),name:'等待中的服务器修订'},reason:'隔离推送核对'});
      return h.revision;
    });
    assert.equal(revision,2);
    const deadline=Date.now()+5000;
    while(Date.now()<deadline&&!tags.slice(start).some(tag=>tag!==first.json.tag))await p.waitForTimeout(25);
    assert.ok(tags.slice(start).some(tag=>tag!==first.json.tag),'旧响应尚未返回时，独立连接应已收到新修订');
    assert.equal((await context(p)).expectedRevision,1);
  }finally{await p.evaluate(()=>window.releaseSnapshot());await refresh;}
  await p.waitForFunction(()=>window.JiepaiDesktop.getTestContext().expectedRevision===2);
  assert.equal((await context(p)).name,'等待中的服务器修订');
  const requests=await p.evaluate(()=>window.snapshots);
  const latest=requests.find(r=>r.json.items[0]?.revision===2);
  assert.ok(latest);assert.ok(tags.includes(latest.json.tag));
  assert.notEqual(latest.json.tag,requests[0].json.tag);
  assert.equal(await p.evaluate(()=>localStorage.getItem(STORAGE_KEY)),raw);
});
