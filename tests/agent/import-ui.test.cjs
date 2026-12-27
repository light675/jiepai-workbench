'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {service,edge,tmp}=require('../../qa/lab.cjs');
const fs=require('node:fs'),path=require('node:path'),imports=require('../../agent/project-import.cjs');
const {labHub}=require('../../qa/hub.cjs'),{browser}=require('../../qa/node-ui.cjs');
async function local(t){
  const app=await service(t,{manualClock:true});
  return (await edge(t,app)).tab();
}
async function hub(t){
  const a=await labHub(t),{p}=a.hold(await browser(a.origin,a.tls.ca));
  await p.goto(a.origin+'/');await p.locator('[name=secret]').fill(a.secret);
  await p.getByRole('button',{name:'登录'}).click();
  await p.locator('[data-hub-location=example]').waitFor();return p;
}
// Only replace the file picker + source service. The actual team, project, storage,
// TLS hub and save path run in disposable fixtures. No local files or git network.
async function source(p,{failFirst=false}={}){
  const calls=[],posts=[];
  let bound,at=1;
  p.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  const report={name:'试验工程',files:17,stack:['Node.js'],summary:'已提交 <img src=bad> & 2 个 TODO',
    truncated:false,git:{branch:'main',head:'a'.repeat(40),dirty:2,commits:[]}};
  await p.route('**/api/agent/project-import/**',r=>{
    const request=r.request(),method=new URL(request.url()).pathname.split('/').at(-1),body=request.postDataJSON();
    calls.push([method,body]);
    switch(method){
      case 'preview':return r.fulfill({json:{ticket:'single-opaque-ticket',report,kind:body.kind}});
      case 'bind':
        if(failFirst){failFirst=false;return r.fulfill({status:409,json:{error:'EXPIRED',message:'预览已到期'}});}
        bound={kind:'local',report,at};return r.fulfill({json:bound});
      case 'state':return r.fulfill({json:bound||{absent:true}});
      case 'refresh':return r.fulfill({json:bound={...bound,at:++at,report:{...report,files:18}}});
      default:return r.abort();
    }
  });
  return {calls,posts};
}
async function open(p){
  await p.locator('#sidebar [data-action=new-project]').first().click();
  return p.locator('#project-form');
}
async function enter(p){
  await p.locator('#project-form [type=submit]').click();
  await p.locator('[data-ag=coop][data-id=releases]').waitFor();
  await p.waitForFunction(()=>document.querySelector('.ag-link-status')?.textContent!=='连接中');
}
async function showSource(p){
  await p.locator('[data-ag=coop][data-id=releases]').first().click();
  await p.locator('[data-co=projectSource]').click();
}
const count=p=>p.evaluate(()=>state.projects.length);
test('已有工程 · 只读预览、保留模板偏好和原输入，创建后无自动推理或推送，交付中刷新',async t=>{
  const p=await local(t),{calls,posts}=await source(p),before=await count(p),form=await open(p);
  const mode=name=>form.locator('[data-source-kind='+name+']').click();
  assert.equal(await form.locator('[name=studioTeam]').inputValue(),'');
  await form.locator('[name=template]').selectOption('starter');
  await mode('directory');
  assert.ok(await form.locator('[name=studioTeam]').inputValue());
  assert.equal(await form.locator('[name=template]').inputValue(),'empty');
  assert.equal(await form.locator('[name=studioPrivate]').isChecked(),false);
  await mode('new');
  assert.equal(await form.locator('[name=template]').inputValue(),'starter');
  assert.equal(await form.locator('[name=studioTeam]').inputValue(),'');
  assert.equal(await form.locator('[name=studioPrivate]').isChecked(),true);
  await mode('directory');
  await form.locator('[data-pick=directory]').click();
  await form.locator('.ps-snapshot').waitFor();
  assert.equal(await form.locator('[name=name]').inputValue(),'试验工程');
  assert.deepEqual(calls,[['preview',{kind:'local',gitOnly:false}]]);
  assert.equal(await count(p),before);
  await form.locator('.ps-snapshot summary').click();
  assert.equal(await form.locator('.ps-snapshot img').count(),0);
  assert.match(await form.locator('.ps-snapshot').innerText(),/<img/);
  await form.locator('[name=name]').fill('自定义名称');
  await form.locator('[data-pick=directory]').click();await form.locator('.ps-snapshot').waitFor();
  assert.equal(await form.locator('[name=name]').inputValue(),'自定义名称');
  await enter(p);
  assert.equal(await count(p),before+1);
  const project=await p.evaluate(()=>currentProject());
  assert.equal(project.name,'自定义名称');assert.equal(project.tasks.length,0);
  assert.equal(JSON.stringify(project).includes('single-opaque-ticket'),false);
  assert.ok(posts.indexOf('/api/agent/studio/open')<posts.indexOf('/api/agent/project-import/bind'));
  const bind=calls.find(([op])=>op==='bind')[1];
  assert.equal(bind.projectId,project.id);assert.equal(bind.ticket,'single-opaque-ticket');
  assert.ok(!posts.some(url=>/\/(studio\/github|runs|calls|messages|crew\/send)$/.test(url)));
  await showSource(p);
  const sourceView=p.locator('#ag-coop');
  assert.match(await sourceView.locator('.ps-snapshot').innerText(),/17 个文件/);
  assert.equal(await sourceView.locator('[data-co=bindSource]').count(),0);
  await p.locator('[data-co=syncSource]').click();
  await p.locator('.ps-snapshot').filter({hasText:'18 个文件'}).waitFor();
});
test('已有工程 · GitHub URL 校验与预览失效，绑定失败可重新接入，不重复创建',async t=>{
  const p=await local(t),{calls}=await source(p,{failFirst:true}),before=await count(p);
  await p.evaluate(()=>JiepaiPeer.enable());
  const f=await open(p);
  await f.locator('[name=saveLocation]').selectOption('server');
  assert.equal(await f.locator('[data-source-kind=git]').isDisabled(),true);
  await f.locator('[name=saveLocation]').selectOption('local');
  await f.locator('[data-source-kind=git]').click();
  const url=f.locator('[data-git-url]');
  assert.equal(await f.locator('[name=saveLocation]').isDisabled(),true);
  await url.fill('https://demo:demo@github.com/demo/repo');
  await f.locator('[data-pick=url]').click();
  await f.locator('.ps-alert').waitFor();assert.equal(calls.length,0);
  await url.fill('https://github.com/demo/repo.git');await url.press('Enter');
  await f.locator('.ps-snapshot').waitFor();
  assert.deepEqual(calls[0],['preview',{kind:'github',url:'https://github.com/demo/repo.git'}]);
  await url.fill('https://github.com/demo/repo2');
  assert.equal(await f.locator('.ps-snapshot').count(),0);
  await f.locator('[name=name]').fill('保留草稿');await f.locator('[type=submit]').click();
  await f.locator('.form-error').waitFor();
  assert.equal(await count(p),before);
  await f.locator('[data-pick=url]').click();await f.locator('.ps-snapshot').waitFor();
  await enter(p);await showSource(p);
  const panel=p.locator('#ag-coop');
  await panel.locator('[data-source-kind=git]').click();
  await panel.locator('[data-pick=directory]').click();await panel.locator('.ps-snapshot').waitFor();
  assert.ok(calls.some(([op,data])=>op==='preview'&&data.kind==='local'&&data.gitOnly));
  await panel.locator('[data-co=bindSource]').click();
  await panel.locator('[data-co=syncSource]').waitFor();assert.equal(await count(p),before+1);
  assert.equal(calls.filter(([op])=>op==='bind').length,2);
});
test('已有工程 · 甲骨文原地浏览服务器目录，返回上级并选择，不跨端或复制文件',async t=>{
  const dir=tmp(t),base=path.join(dir,'我的服务'),calls=[];
  fs.mkdirSync(base);fs.writeFileSync(path.join(base,'index.js'),'console.log("isolated")');
  // Only replace the mounted root. Browse, scan and persistence use the real server.
  t.mock.method(imports,'route',imports.create({allowed:()=>[{name:'小项目',dir}]}));
  const p=await hub(t),f=await open(p);
  p.on('request',r=>{
    if(r.url().includes('/api/agent/project-import/'))calls.push([new URL(r.url()).pathname.split('/').at(-1),r.postDataJSON()]);
  });
  await f.locator('[data-source-kind=directory]').click();
  await f.locator('[data-pick=folder]').click();
  await f.locator('[data-pick=folder]').filter({hasText:'我的服务'}).click();
  await f.locator('[data-source-list] strong').filter({hasText:'我的服务'}).waitFor();
  await f.locator('[data-pick=up]').click();await f.locator('[data-pick=folder]').filter({hasText:'我的服务'}).click();
  await f.locator('[data-source-list] strong').filter({hasText:'我的服务'}).waitFor();
  await f.locator('[data-pick=use]').click();await f.locator('.ps-snapshot').waitFor();
  assert.deepEqual(calls.slice(0,6).map(([op])=>op),['browse','browse','browse','browse','browse','preview']);
  assert.equal(calls[5][1].kind,'server');
  assert.equal(await f.locator('[name=name]').inputValue(),'我的服务');
  assert.equal(await f.locator('[name=saveLocation]').inputValue(),'server');
  for(const width of [320,900]){
    await p.setViewportSize({width,height:720});
    assert.equal(await p.evaluate(()=>[...document.querySelectorAll('#dialog,.ps-source')].some(el=>el.scrollWidth>el.clientWidth+2)),false);
  }
  await enter(p);
  assert.ok(await p.evaluate(()=>AgentHosting.here(state.selected)?.id));
  assert.ok(calls.some(([op])=>op==='bind'));
  await showSource(p);
  await p.locator('#ag-coop .ps-snapshot').filter({hasText:'1 个文件'}).waitFor();
  assert.equal(JSON.stringify(calls).includes('我的服务'),false);
  assert.deepEqual(fs.readdirSync(base),['index.js']);
});
test('已有工程 · 真实绑定仅载入职责，分析可取消，秘书自动登记无需二次确认',async t=>{
  const base=path.join(tmp(t),'临时工程');
  fs.mkdirSync(base);fs.writeFileSync(path.join(base,'index.js'),'// TODO: finish tests');
  t.mock.method(imports,'route',imports.create({picker:async()=>base}));
  const p=await local(t),form=await open(p),actions=[];
  // Exercise a completed analysis on the pre-snapshot GET /crew endpoint.
  await p.route('**/api/agent/stream-ticket',async r=>{
    const response=await r.fetch(),json=await response.json();
    delete json.snapshot;await r.fulfill({response,json});
  });
  p.on('request',r=>{
    if(r.method()==='POST'&&r.url().includes('/api/agent/crew/'))actions.push(new URL(r.url()).pathname);
  });
  await form.locator('[data-source-kind=directory]').click();
  await form.locator('[data-pick=directory]').click();await form.locator('.ps-snapshot').waitFor();
  await enter(p);
  const button=p.locator('button[data-intake]:visible').first(),dialog=p.locator('dialog.intake-dialog');
  await button.waitFor();assert.match(await button.innerText(),/分析工程/);
  const crew=await p.evaluate(()=>AgentClient.request('/crew?'+new URLSearchParams(AgentWorkflow.scope())));
  assert.equal(crew.intake.name,'临时工程');assert.equal(crew.loaded,7);
  assert.equal(crew.directive,'discuss');assert.deepEqual(crew.jobs,[]);
  assert.equal(crew.intake.accepted,false);
  await button.click();await dialog.waitFor();
  assert.match(await dialog.innerText(),/架构工程师.*消耗账号额度/);
  assert.match(await dialog.innerText(),/项目秘书.*自动记入任务清单.*不派工/);
  await dialog.locator('[data-cancel]').click();await dialog.waitFor({state:'detached'});
  assert.deepEqual(actions,[]);
  // Keep model calls out of this UI test. Only explicit analysis sends a POST.
  const scope=await p.evaluate(()=>AgentWorkflow.scope()),submitted=[];
  const root=require('node:crypto').randomUUID();
  const pending={...crew,intake:{...crew.intake,root,busy:true}};
  await p.route('**/api/agent/crew/analyze',r=>{
    submitted.push(r.request().postDataJSON());
    return r.fulfill({json:pending});
  });
  await button.click();await dialog.waitFor();
  await dialog.locator('button[type=submit]').click();await dialog.waitFor({state:'detached'});
  assert.deepEqual(submitted,[{...scope,confirmed:true,revision:crew.intake.revision}]);
  await p.locator('button[data-intake]:disabled').filter({hasText:'正在分析工程'}).first().waitFor();
  // A stale response from a prior version must not reopen the task picker.
  const done={...crew,intake:{...crew.intake,root,accepted:true,proposals:[{title:'既有待办'}]}};
  await p.route('**/api/agent/crew?*',r=>r.fulfill({json:done}));
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('jiepai-team-changed')));
  await p.locator('button[data-intake]:enabled').filter({hasText:'分析工程'}).first().waitFor();
  assert.equal(await dialog.count(),0);
  assert.equal(await p.locator('[data-intake]').filter({hasText:'核对待办'}).count(),0);
  await button.click();await dialog.waitFor();
  assert.equal(await dialog.locator('input[name=task],[data-repeat]').count(),0);
  assert.equal(await dialog.locator('button[type=submit]').innerText(),'确认分析');
  await dialog.locator('[data-cancel]').click();
  assert.deepEqual(actions,['/api/agent/crew/analyze']);
});
