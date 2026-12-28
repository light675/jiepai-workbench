'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {openDatabase}=require('../../agent/database.cjs');
const Studio=require('../../agent/studio.cjs');
const {lab,ready,click}=require('../../qa/ui-agent.cjs');
const {labHub}=require('../../qa/hub.cjs'),{browser}=require('../../qa/node-ui.cjs');

async function desktop(t){
  let store;
  const {tab}=await lab(t,{manualClock:true,open:opts=>store=openDatabase(opts)});
  const data=ready();
  data.projects[0].role='general';
  const p=await tab('overview',data);
  await p.evaluate(async()=>{
    const s=await AgentWorkflow.ensure(state.selected);
    await ProjectStudio.attach(currentProject(),s);
  });
  return {p,store};
}
const row=store=>store.db.prepare('SELECT * FROM studio_projects').get();
function add(store,phase){
  return Studio.record(store,row(store).scope,{id:randomUUID(),type:'task',title:'秘书新增任务',
    member:'secretary',text:'同步到通用项目',phase});
}

test('通用项目 · 另一窗口已接收秘书新版本，旧页面在 storage 事件到达前不得回写',async t=>{
  const {p,store}=await desktop(t);
  const {taskId}=add(store,'已同步阶段');
  const latest=row(store);
  // The local key and linked digest can already be visible before the
  // browser delivers its storage event to another renderer.
  await p.evaluate(async({project,digest})=>{
    const next=JSON.parse(storedValue),s=AgentWorkflow.scope();
    next.projects[0]=JSON.parse(project);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(next));
    localStorage.setItem('jiepai-studio-v1:'+JSON.stringify([s.instance,s.generation,s.projectId]),digest);
    await ProjectStudio.attach(currentProject(),s);
  },{project:latest.project,digest:latest.digest});
  assert.equal(row(store).revision,latest.revision);
  assert.equal(row(store).digest,latest.digest);
  await p.evaluate(()=>window.dispatchEvent(new StorageEvent('storage',{key:STORAGE_KEY})));
  await p.locator('.phase-line').filter({hasText:'已同步阶段'}).waitFor();
  assert.ok(await p.evaluate(id=>currentProject().tasks.some(t=>t.id===id),taskId));
});

test('通用项目 · Agent 项目有秘书变更立即同步，返回概览无需等待轮询',async t=>{
  const {p,store}=await desktop(t);
  await p.evaluate(()=>AgentSpace.enter());
  await p.locator('#ag-root [data-connection=live]').waitFor();
  await p.waitForTimeout(300);
  const {taskId}=add(store,'复核阶段');
  await p.waitForFunction(id=>currentProject().tasks.some(t=>t.id===id),taskId,{timeout:2400});
  await click(p,'back');
  await p.locator('.phase-line').filter({hasText:'复核阶段'}).waitFor();
  assert.ok(await p.evaluate(id=>JSON.parse(localStorage.getItem(STORAGE_KEY)).projects[0].tasks.some(t=>t.id===id),taskId));
});

test('通用项目 · 服务器秘书更新不重建当前工作台，保留输入焦点和草稿，概览显示最新阶段',async t=>{
  const a=await labHub(t),{p}=a.hold(await browser(a.origin,a.tls.ca));
  await p.goto(a.origin+'/');await p.locator('[name=secret]').fill(a.secret);
  await p.getByRole('button',{name:'登录'}).click();
  await p.locator('[data-hub-location=example]').waitFor();
  await p.locator('#sidebar [data-action=new-project]').first().click();
  const form=p.locator('#project-form');
  await form.locator('[name=name]').fill('隔离秘书面板');
  await form.locator('[name=studioTeam]').selectOption({index:1});
  await form.locator('[name=studioPrivate]').uncheck();
  await form.locator('[type=submit]').click();
  await p.locator('#ag-root [data-connection=live]').waitFor();
  const draft=p.locator('#ag-compose textarea');
  await draft.fill('尚未发出的讨论草稿');
  const root=await p.locator('#ag-root').elementHandle();
  const {taskId}=add(a.store(),'服务端验收');
  await p.waitForFunction(id=>currentProject().tasks.some(t=>t.id===id),taskId);
  assert.ok(await root.evaluate(el=>el.isConnected),'仅项目修订变化时不得重建工作台');
  assert.ok(await draft.evaluate(el=>document.activeElement===el));
  assert.equal(await draft.inputValue(),'尚未发出的讨论草稿');
  await click(p,'back');
  await p.locator('.phase-line').filter({hasText:'服务端验收'}).waitFor();
  assert.equal(await p.evaluate(id=>JSON.parse(localStorage.getItem(STORAGE_KEY)).projects.some(
    p=>p.tasks.some(t=>t.id===id)),taskId),false,'甲骨文修订不覆盖本机原件');
});

test('通用项目 · 启动时临时选择的通用项目读取秘书最新任务，不改动用户之前的选择',async t=>{
  const {p,store}=await desktop(t);
  await p.evaluate(async()=>{
    const next=structuredClone(state);
    next.projects.push({...structuredClone(next.projects[0]),id:'other',role:'cad',name:'原有 CAD 项目'});
    next.selected='other';
    if(!await persist(next))throw Error('测试工作区未保存');
  });
  const {taskId}=add(store,'启动读取');
  await p.reload();
  assert.ok(await p.evaluate(()=>window.JiepaiLocalStart()));
  await p.waitForFunction(id=>currentProject().tasks.some(t=>t.id===id),taskId,{timeout:2400});
  assert.deepEqual(await p.evaluate(()=>[state.selected,activeRole(),JSON.parse(storedValue).selected,
    ProjectAccess.read().workspace.selected]),['p','general','other','p']);
  assert.equal(await p.locator('.phase-line').filter({hasText:'启动读取'}).count(),1);
});
