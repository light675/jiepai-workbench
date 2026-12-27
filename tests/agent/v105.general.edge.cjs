'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {sample,edge,service,read}=require('../../qa/lab.cjs');
const {mixed,active}=require('../../qa/host-ui.cjs');

function project(id,role,name=id){
  const p=sample().projects[0];
  Object.assign(p,{id,name,role});
  Object.assign(p.tasks.find(x=>x.id==='b'),{subject:'力学',studyType:'复习',drawing:'A-12',revision:'B',review:'审核',moduleName:'输入',branch:'feature/entry',
    progressLog:[{note:'保留原始进度',recordedAt:'2026-02-01T12:00:00.000Z'}]});
  return p;
}
const workspace=(...projects)=>({version:3,role:'student',selected:projects[0].id,projects});
const harness=async t=>edge(t,await service(t));
const launch=p=>p.evaluate(()=>{
  const before=JSON.stringify([location.href,history.length,{...localStorage}]);
  const result=window.JiepaiLocalStart();
  const after=JSON.stringify([location.href,history.length,{...localStorage}]);
  return {sync:result===true,untouched:before===after,id:state.selected,role:activeRole(),view};
});
const overview=id=>({sync:true,untouched:true,id,role:'general',view:'overview'});
const switchTo=async(p,id)=>{
  await p.locator('#project-control [data-action="switch-project"][data-id="'+id+'"]').click();
  await p.waitForFunction(id=>state.selected===id&&document.querySelector('#project-control .current').dataset.id===id,id);
};
const choose=async(p,role)=>{
  await p.locator('#role-control [data-action="roles"]').click();
  await p.locator('#dialog [data-action="choose-role"][data-role="'+role+'"]').click();
  await p.locator('#dialog').waitFor({state:'hidden'});
};

test('10.5 本机概览 · 优先已选通用项目，其次同名通用项，再按原顺序选择，兼容旧备份',async t=>{
  const {tab}=await harness(t);
  const selected=project('current','general','手工选择'),named=project('named','general','通用项目');
  const first=project('first','general','日常'),other=project('code','code','通用项目');
  const old=workspace(other,project('old',undefined,'旧版项目'));
  old.version=2;
  for(const [ws,id] of [[workspace(selected,named),'current'],[workspace(other,first,named),'named'],
    [workspace(other,first,selected),'first'],[old,'old']]){
    const p=await tab('overview',ws);
    const before=await p.evaluate(()=>JSON.stringify(state.projects));
    assert.deepEqual(await launch(p),overview(id));
    assert.equal(await p.locator('#role-control .role-control').innerText(),'通用视图');
    assert.equal(await p.locator('#project-control .current').getAttribute('data-id'),id);
    assert.equal(await p.locator('#content .project-head h1').textContent(),ws.projects.find(x=>x.id===id).name);
    assert.equal(await p.locator('[data-local-preview]').count(),0);
    assert.equal(await p.evaluate(()=>JSON.stringify(state.projects)),before);
    assert.equal(await p.evaluate(()=>ProjectAccess.read().workspace.selected),id);
    assert.equal(await p.evaluate(()=>AgentHosting.project(validateWorkspace(JSON.parse(storedValue))).selected),id);
    assert.equal(await p.evaluate(()=>localStorage.getItem(STORAGE_KEY)),JSON.stringify(ws));
    await p.close();
  }
});

test('10.5 本机概览 · 选回原项目、保存职业、另一个标签页同步后均不重复启动',async t=>{
  const {tab}=await harness(t);
  const ws=workspace(project('cad','cad'),project('work','general'));
  const p=await tab('overview',ws),other=await tab('overview');
  assert.deepEqual(await launch(p),overview('work'));
  assert.equal(await other.evaluate(()=>state.selected),'cad');
  await switchTo(p,'cad');
  assert.deepEqual(await launch(p),{...overview('cad'),role:'cad'});
  await choose(p,'code');
  assert.equal((await read(p)).projects[0].role,'code');
  assert.deepEqual(await launch(p),{...overview('cad'),role:'code'});
  await other.waitForFunction(()=>activeRole()==='code');
  await p.reload();
  assert.deepEqual(await launch(p),overview('work'));
  await choose(other,'student');
  await p.waitForFunction(()=>state.selected==='cad'&&activeRole()==='student');
  assert.deepEqual(await launch(p),{...overview('cad'),role:'student'});
  assert.equal(await p.evaluate(()=>ProjectAccess.read().workspace.selected),'cad');
});

test('10.5 本机概览 · 临时通用视图可直接返回原职业，编辑保留各职业字段和历史进度',async t=>{
  const {tab}=await harness(t);
  const ws=workspace(project('source','cad','图册'),project('study','student'));
  const p=await tab('overview',ws);
  assert.deepEqual(await launch(p),overview('source'));
  assert.equal(await p.locator('[data-local-preview]').innerText(),'临时通用视图');
  assert.match(await p.locator('[data-return-role]').innerText(),/CAD 设计师/);
  assert.deepEqual(await read(p),ws);
  await p.locator('[data-return-role]').click();
  assert.deepEqual(await launch(p),{...overview('source'),role:'cad'});
  assert.deepEqual(await read(p),ws);
  await p.reload();
  assert.deepEqual(await launch(p),overview('source'));
  await p.locator('#content [data-action="edit-project"]').first().click();
  assert.equal(await p.locator('#project-form [name="role"]').inputValue(),'cad');
  await p.keyboard.press('Escape');
  await p.locator('#dialog').waitFor({state:'hidden'});
  await p.locator('#navigation a[href="#tasks"]').click();
  await p.locator('#content [data-action="record"][data-kind="tasks"][data-id="b"]').first().click();
  assert.equal(await p.locator('#record-form [name="drawing"]').inputValue(),'A-12');
  await p.fill('#record-form [name="title"]','保留所有字段');
  await p.locator('#record-form summary').filter({hasText:'批量添加子任务'}).click();
  await p.fill('#record-form [name="childLines"]','关联校审任务');
  await p.locator('#record-form [type=submit]').click();
  await p.locator('#dialog').waitFor({state:'hidden'});
  const next=await read(p);
  assert.equal(next.projects.length,2);
  assert.equal(next.projects[0].role,'cad');
  const target=s=>s.projects[0].tasks.find(x=>x.id==='b');
  assert.deepEqual(target(next),{...target(ws),title:'保留所有字段'});
  const child=next.projects[0].tasks.at(-1);
  assert.deepEqual([child.parent,child.drawing,child.revision,child.review],['b','A-12','B','审核']);
  assert.deepEqual(next.projects[1],ws.projects[1]);
  assert.equal(await p.evaluate(()=>activeRole()),'cad');
  await p.goto(p.url().split('#')[0]+'#overview');
  await p.reload();
  assert.deepEqual(await launch(p),overview('source'));
  await choose(p,'student');
  assert.equal((await read(p)).projects[0].role,'student');
  assert.deepEqual(await launch(p),{...overview('source'),role:'student'});
  await p.reload();
  assert.deepEqual(await launch(p),overview('source'));
  await switchTo(p,'study');
  assert.deepEqual(await launch(p),{...overview('study'),role:'student'});
  await switchTo(p,'source');
  assert.deepEqual(await launch(p),{...overview('source'),role:'student'});
});

test('10.5 本机概览 · 托管核对进行中切到通用项目，读取最新主本且保留原始个人数据',async t=>{
  const {tab,context}=await harness(t),ws=mixed();
  ws.projects[0].role='general';
  const first=await tab('agent',ws);
  await active(first);
  assert.equal(await first.evaluate(()=>changeProject(p=>{p.name='最新托管名称';})),true);
  assert.equal(await first.evaluate(()=>selectProject('second')),true);
  const original=await first.evaluate(()=>localStorage.getItem(STORAGE_KEY));
  const url=first.url().split('#')[0]+'#overview';
  await first.close();
  const p=await context.newPage(),resume=Promise.withResolvers();
  const request=/\/api\/agent\/host-snapshot$/;
  await p.route(request,async route=>{
    await resume.promise;
    await route.continue();
  },{times:1});
  try{
    await Promise.all([p.waitForRequest(request),p.goto(url)]);
    assert.deepEqual(await launch(p),overview('p'));
  }finally{resume.resolve();}
  await p.waitForFunction(()=>currentProject().name==='最新托管名称');
  assert.equal(await p.locator('#current-name').textContent(),'最新托管名称');
  assert.equal(await p.evaluate(()=>localStorage.getItem(STORAGE_KEY)),original);
  assert.equal(JSON.parse(original).selected,'second');
});

test('10.5 本机概览 · 忽略其他路由、服务端标记、待同步快照、编辑中的表单及损坏的原件',async t=>{
  const {tab}=await harness(t);
  const ws=workspace(project('source','student'),project('work','general'));
  const p=await tab('tasks',ws);
  const unchanged={...overview('source'),role:'student'};
  assert.deepEqual(await launch(p),{...unchanged,view:'tasks'});
  await p.locator('#navigation a[href="#overview"]').click();
  await p.reload();
  await p.evaluate(()=>{
    const tag=document.createElement('meta');
    tag.name='jiepai-hub';tag.content='authenticated';document.head.append(tag);
  });
  assert.deepEqual(await launch(p),unchanged);
  await p.reload();
  await p.locator('#content [data-action=edit-project]').first().click();
  await p.fill('#project-form [name="name"]','还没有保存的输入');
  assert.deepEqual(await launch(p),unchanged);
  assert.equal(await p.inputValue('#project-form [name="name"]'),'还没有保存的输入');
  await p.close();
  const stale=await tab('overview',ws);
  await stale.evaluate(()=>localStorage.setItem(STORAGE_KEY,JSON.stringify({...state,role:'cad'})));
  assert.deepEqual(await launch(stale),unchanged);
  await stale.close();
  const damaged=await tab('overview','{"version":');
  const before=await damaged.evaluate(()=>JSON.stringify(state));
  assert.equal((await launch(damaged)).untouched,true);
  assert.equal(await damaged.evaluate(()=>protectedExample&&!!storageWarning),true);
  assert.equal(await damaged.evaluate(()=>JSON.stringify(state)),before);
  assert.equal(await damaged.evaluate(()=>localStorage.getItem(STORAGE_KEY)),'{"version":');
});
