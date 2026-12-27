'use strict';
const assert=require('node:assert/strict');
const {panel,co,screen,apply,confirm}=require('./host-ui.cjs');
const {transfer}=require('./coop.cjs');
const input=(p,k)=>p.locator('#ag-coop [name="'+k+'"]');
const act=(p,key)=>p.locator('#ag-coop [data-co="'+key+'"][data-key=oracle]').click();
const read=p=>p.evaluate(()=>AgentClient.request('/notifications?'+new URLSearchParams(AgentWorkflow.scope())));
const testText='【节拍】连接测试\n这是一条获准的连通性测试。无需回复。';
async function preview(p,permit){
  await panel(p,'notifications');
  await act(p,'check');await screen(p,'notificationCheck');
  assert.match(await p.locator('#ag-coop .co-body').innerText(),/已只读核实/);
  await co(p,'back');await act(p,'configure');await screen(p,'notificationConnection');
  assert.equal(await input(p,'profile').inputValue(),permit.profile);
  assert.equal(await input(p,'credentialRef').inputValue(),permit.credentialRef);
  await input(p,'enabled').check();await input(p,'code').fill(permit.code,{timeout:5000});
  await confirm(p);await screen(p,'notifications');
  const before=await read(p);
  assert.ok(before.connections.find(x=>x.transport==='oracle')?.connected);
  assert.equal(before.items.length,0);assert.equal(before.outbox.length,0);
  await co(p,'addTarget');await screen(p,'notificationAdd');
  assert.equal(await input(p,'transport').inputValue(),'oracle');
  assert.equal(await input(p,'purpose').inputValue(),'test');
  assert.equal(await input(p,'purpose').locator('option[value=project]').isDisabled(),true);
  await apply(p);await screen(p,'notificationTarget');
  assert.equal(await input(p,'destination').inputValue(),permit.target);
  assert.equal(await input(p,'destination').isEditable(),false);
  assert.equal(await input(p,'limit').inputValue(),'1');
  await confirm(p);await screen(p,'notifications');
  const list=await read(p);
  assert.equal(list.items.length,1);
  const t=list.items[0];assert.ok(t.active);
  assert.equal(t.spec.purpose,'test');assert.equal(t.spec.transport,'oracle');
  assert.ok(!t.spec.delegate&&!t.spec.events.length&&t.spec.limit===1&&t.spec.expires<=permit.expires);
  await co(p,'write');await screen(p,'notificationPreview');
  const note=p.locator('#ag-coop .rp-notice');
  assert.equal((await note.locator('b').textContent())+'\n'+(await note.locator('p').textContent()),testText);
  const final=await read(p);
  assert.equal(final.outbox.length,0);
  assert.ok(!JSON.stringify(final).includes(permit.code));
  return t;
}
function workspace(){
  const w=transfer();
  w.projects[0].name='节拍 · 独立连通性示例';
  return w;
}
module.exports={read,preview,testText,workspace};
