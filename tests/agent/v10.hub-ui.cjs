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
  await p.route('**/api/agent/hosting?*',r=>r.abort());
  await p.evaluate(()=>AgentHosting.refresh(true));
  await place(p,'pending');await noContext(p);
  assert.equal(await control(p,'windows-history').count(),0);
  await p.unroute('**/api/agent/hosting?*');
  await p.evaluate(()=>AgentHosting.refresh(true));
  await place(p,'active');
  assert.deepEqual(await context(p),data);
  await p.route('**/api/agent/health',r=>r.fulfill({status:401,json:{error:'LOGIN'}}));
  await p.evaluate(()=>AgentClient.request('/health').catch(()=>{}));
  await place(p,'pending');await noContext(p);
  await p.unroute('**/api/agent/health');
  await p.evaluate(()=>AgentHosting.refresh(true));
  await place(p,'active');
  assert.deepEqual(await context(p),data);
  await p.evaluate(()=>localStorage.removeItem(ProjectAccess.sourceKey));
  await noContext(p);
});
