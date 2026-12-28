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

// Test the actual top-level layout buttons, including the first visible
// frame and later snapshots. A transient trip to the bottom isn't enough.
async function stableEnd(p,room,label){
  const positions=await p.evaluate(async()=>{
    const positions=[];
    for(let i=0;i<6;i++){
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const el=document.querySelector('.ag-log');
      positions.push(el&&{room:el.dataset.room,top:el.scrollTop,max:el.scrollHeight-el.clientHeight});
    }
    return positions;
  });
  for(const pos of positions)assert.ok(pos?.room===room&&pos.max>1500&&Math.abs(pos.max-pos.top)<=2,
    label+'，实际滚动位置 '+JSON.stringify(pos));
  assert.ok(await latest(p).isHidden());
}
for(const group of [false,true]){
  const title=group?'群聊':'私聊';
  test('运行图返回对话 · 长'+title+'从顶部、中部和底部返回都定位末条，后续推送和重绘保持跟随',async t=>{
    const {tab}=await lab(t,{},{deviceScaleFactor:1.25});
    const p=await tab('agent',ready());await live(p);
    const room=group?'team':await log(p).getAttribute('data-room');
    if(group)await click(p,'talk',room);
    const tail=title+'当前最末一条';
    await p.evaluate(async({channel,tail})=>{
      const scope=AgentWorkflow.scope();
      for(let i=1;i<=18;i++){
        const text=('阶段记录 '+i+'，核对项目进度与后续安排。\n').repeat(12)+(i===18?tail:'');
        await AgentClient.request('/messages',{...scope,id:crypto.randomUUID(),channel,text,impact:false,taskId:''});
      }
    },{channel:room,tail});
    await shown(p,tail);await bottom(p);
    for(const [i,ratio] of [1,0,.4].entries()){
      await log(p).evaluate((el,r)=>{el.scrollTop=r*(el.scrollHeight-el.clientHeight);},ratio);
      if(ratio<1)await latest(p).waitFor();
      await click(p,'layout','org');
      await p.locator('.ag-app[data-layout=org]').waitFor();
      assert.equal(await log(p).count(),0);
      const background=title+'在运行图期间到达的消息 '+i;
      if(i===1)await send(p,room,background);
      await click(p,'layout','chat');
      await stableEnd(p,room,title+'从运行图返回，原比例 '+ratio);
      if(i===1){await shown(p,background);await stableEnd(p,room,title+'运行图期间的新消息');}
      const pushed=title+'切回后的新消息 '+i;
      await send(p,room,pushed);
      await shown(p,pushed);
      await p.evaluate(()=>window.dispatchEvent(new CustomEvent('jiepai-team-changed')));
      // Cross the portrait/desktop breakpoint so a media-query redraw
      // races the resize observer on the same frame as the snapshot.
      await p.setViewportSize({width:i%2?1420:940,height:i%2?900:650});
      await stableEnd(p,room,title+'接收新消息并重排后');
      // Reproduce the previous programmatic scroll being delivered after the
      // viewport shrinks, before ResizeObserver has caught up.
      const stillFollowing=await log(p).evaluate(el=>{
        const height=el.getBoundingClientRect().height;
        el.style.maxHeight=Math.floor(height*.75)+'px';
        el.dispatchEvent(new Event('scroll'));
        const nearEnd=el.scrollHeight-el.clientHeight-el.scrollTop<2;
        el.style.maxHeight='';
        return nearEnd;
      });
      assert.ok(stillFollowing,title+'延迟滚动事件不应撤销跟随');
    }
    // After returning, a deliberate scroll to the top must still be honored.
    await log(p).evaluate(el=>{el.scrollTop=0;});await latest(p).waitFor();
    await send(p,room,'继续阅读旧记录');await shown(p,'继续阅读旧记录');
    await p.setViewportSize({width:1420,height:900});
    await latest(p).waitFor();
    assert.ok(await log(p).evaluate(el=>el.scrollTop<2));
    await latest(p).click();await bottom(p);
  });
}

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
