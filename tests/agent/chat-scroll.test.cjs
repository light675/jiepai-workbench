'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const {lab,ready,click}=require('../../qa/ui-agent.cjs');
const live=p=>p.locator('#ag-root [data-connection=live]').waitFor();
const latest=p=>p.locator('.ag-chat [data-ag=latest]');
const log=p=>p.locator('.ag-log');
const send=(p,channel,text)=>p.evaluate(({channel,text})=>AgentClient.request('/messages',{...AgentWorkflow.scope(),
  id:crypto.randomUUID(),channel,text,impact:false,taskId:''}),{channel,text});
const shown=(p,text)=>log(p).locator('[data-message]').filter({hasText:text}).waitFor();
async function bottom(p){
  await p.waitForFunction(()=>{
    const el=document.querySelector('.ag-log');
    return el?.scrollHeight>el?.clientHeight+40&&Math.abs(el.scrollHeight-el.clientHeight-el.scrollTop)<2;
  });
  assert.ok(await latest(p).isHidden());
}
const history=async p=>{
  await log(p).evaluate(el=>{el.scrollTop=el.scrollHeight-el.clientHeight-34;});
  await latest(p).waitFor();
  return log(p).evaluate(el=>el.scrollTop);
};

test('聊天定位 · 私聊和群聊首次载入、重新进入、切换布局，读历史时保持位置并可回到最新',async t=>{
  const {tab}=await lab(t);
  const p=await tab('agent',ready());
  await live(p);
  const director=await log(p).getAttribute('data-room');
  const long='项目进度\n'.repeat(75);
  await send(p,director,long+'私聊末条');
  await shown(p,'私聊末条');await bottom(p);
  await send(p,'team',long+'群聊末条');
  const y=await history(p);
  await send(p,director,'追加一条独立私聊');
  await shown(p,'追加一条独立私聊');
  assert.ok(Math.abs(await log(p).evaluate(el=>el.scrollTop)-y)<2);
  await latest(p).click();await bottom(p);
  await history(p);
  await click(p,'talk','team');
  await shown(p,'群聊末条');await bottom(p);
  await p.setViewportSize({width:1120,height:640});
  await bottom(p);
  await history(p);
  await click(p,'talk',director);
  await shown(p,'追加一条独立私聊');await bottom(p);
  await history(p);
  await click(p,'layout','org');await click(p,'layout','chat');await bottom(p);
  await history(p);
  await click(p,'back');await p.evaluate(()=>AgentSpace.enter());
  await shown(p,'追加一条独立私聊');await bottom(p);await live(p);
  await history(p);
  await p.reload();await live(p);
  await shown(p,'追加一条独立私聊');await bottom(p);
});

test('聊天定位 · 旧版分页超过 500 条时打开最后一页，快照滑窗丢弃第一条时保留阅读锚点',async t=>{
  const {tab,context,dir}=await lab(t);
  const p=await tab('agent',ready());await live(p);
  const lead=await log(p).getAttribute('data-room');
  const seed=await send(p,lead,'历史首条');await shown(p,'历史首条');
  await click(p,'back');
  // Give the isolated project a long existing transcript without issuing 500
  // browser calls. The service and browser still page through real messages.
  const db=new DatabaseSync(path.join(dir,'runtime.sqlite'));
  try{
    db.exec('BEGIN IMMEDIATE');
    const insert=db.prepare("INSERT INTO messages(id,scope,channel,speaker,body,task_id,impact,created_at) SELECT ?,scope,channel,speaker,?,task_id,impact,created_at FROM messages WHERE id=?");
    for(let i=1;i<=502;i++)assert.equal(insert.run(randomUUID(),'历史记录-'+i,seed.id).changes,1);
    db.exec('COMMIT');
  }finally{db.close();}
  await p.evaluate(()=>AgentSpace.enter());await live(p);
  await shown(p,'历史记录-502');await bottom(p);
  await log(p).evaluate(el=>{el.scrollTop=el.scrollHeight/2;});
  await latest(p).waitFor();
  const anchor=await log(p).evaluate(el=>{
    const top=el.getBoundingClientRect().top;
    const visible=[...el.children].find(row=>row.getBoundingClientRect().bottom>top);
    return {id:visible.dataset.message,y:visible.getBoundingClientRect().top};
  });
  await send(p,lead,'最新滑窗-503');await shown(p,'最新滑窗-503');
  const top=await p.locator('[data-message="'+anchor.id+'"]').evaluate(el=>el.getBoundingClientRect().top);
  assert.ok(Math.abs(top-anchor.y)<2);
  await context.route('**/api/agent/stream-ticket',async route=>{
    const response=await route.fetch(),json=await response.json();
    delete json.snapshot;await route.fulfill({response,json});
  });
  await p.reload();await live(p);
  await shown(p,'最新滑窗-503');await bottom(p);
  assert.equal(await log(p).locator('[data-message]').count(),500);
});
