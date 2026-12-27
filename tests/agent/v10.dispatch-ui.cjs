'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lab,ready,click,history,dispatch}=require('../../qa/ui-agent.cjs');
const {until,env}=require('../../qa/lab.cjs');
const {screen}=require('../../qa/host-ui.cjs');

test('V10-07 · 普通启动不标模拟，切换到样例长期标注回放，未启用的执行不冒充可用',async t=>{
  const {tab}=await lab(t,{env:{...env,JIEPAI_SIMULATE:'0'}});
  const p=await tab('agent',ready());
  await p.locator('.ag-link-status:text("本机执行关闭")').waitFor();
  assert.equal(await p.locator('.ag-sim').textContent(),'本机');
  await click(p,'sample');
  assert.equal(await p.locator('.ag-sim').textContent(),'模拟回放');
  await p.reload();
  await p.locator('.ag-sim:text("模拟回放")').waitFor();
  await click(p,'sample');
  await p.locator('.ag-link-status:text("本机执行关闭")').waitFor();
  assert.equal(await p.locator('.ag-sim').textContent(),'本机');
});

test('AT-15 · 两窗口，全部停止与单个项目恢复不能越序，停派提示和控制入口在窄屏保留',async t=>{
  const {tab}=await lab(t,{manualClock:true}),p=await tab('tasks',ready());
  const r=await dispatch(p,'delay');
  assert.equal(r.simulated,true);
  const q=await tab('agent');
  const post=(page,path,mode)=>page.evaluate(async ([path,mode])=>{
    const body=path==='/controls'?{...AgentWorkflow.scope(),mode}:{mode};
    try{return await AgentClient.request(path,body);}
    catch(e){return {error:e.code,status:e.status};}
  },[path,mode]);
  await q.locator('[data-ag=pause]:enabled').waitFor();
  assert.equal((await post(p,'/controls/all','stopped')).mode,'stopped');
  assert.deepEqual(await post(q,'/controls','open'),{error:'EMERGENCY',status:409});
  await q.reload();
  await q.locator('.ag-link-status:text("全局已停派")').waitFor();
  assert.equal(await q.locator('[data-ag=pause]').isDisabled(),true);
  const list=await history(q);
  assert.equal(list.control,'stopped');
  assert.equal(list.records.find(x=>x.id===r.id).status,'cancelled');
  await q.setViewportSize({width:390,height:740});
  const state=q.locator('.ag-dispatch-state');
  assert.match(await state.innerText(),/全局派发已停止/);
  await state.locator('[data-ag=coop]').click();await screen(q,'access');
  assert.equal(await q.locator('[data-co=switch]').count(),0);
  assert.equal(await q.locator('[data-co=global]').textContent(),'解除全部项目的总开关');
  assert.equal((await post(p,'/controls/all','open')).mode,'open');
  await q.reload();await state.getByText(/本项目已停止新派发/).waitFor();
  assert.equal((await history(q)).control,'stopped');
  await click(q,'pause');
  await until(q,()=>!document.querySelector('.ag-dispatch-state'));
  assert.equal((await history(q)).control,'open');
  await click(q,'pause');
  await state.waitFor();assert.match(await state.innerText(),/暂停新派发/);
  await click(q,'stop');
  await state.getByText(/本项目已停止新派发/).waitFor();
  assert.equal((await history(q)).control,'stopped');
});

test('AT-14/15 · 顶栏根据原代次显示待核对项，远端停止请求不等于已经退出',async t=>{
  const {tab}=await lab(t),p=await tab('agent',ready());
  const state=await p.evaluate(()=>{
    const status=(active,control='stopped')=>AgentViews.dispatchStatus({active,control,scope:{generation:'g2'},
      health:{ready:true,hub:true,capabilities:{simulate:false}},cooperation:{global:'open'}});
    const remote={executor:'node',status:'interrupted',generation:'g2'};
    const pending=[remote,{...remote,status:'stopping'},{...remote,generation:'g1'}];
    return [status(pending),status([], 'open'),status([remote],'open'),status([])];
  });
  assert.equal(state[0].waiting,2);assert.match(state[0].message,/2 项运行待核对/);
  assert.equal(state[0].status,'项目已停派');assert.doesNotMatch(state[0].status,/已停止/);
  assert.equal(state[1].badge,'主控');assert.equal(state[1].message,'');
  assert.equal(state[2].status,'待核对');assert.equal(state[2].waiting,1);
  assert.equal(state[3].waiting,0);assert.match(state[3].message,/恢复前请核对/);
});
