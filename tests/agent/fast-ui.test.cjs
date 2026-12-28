'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lab,ready,click}=require('../../qa/ui-agent.cjs');
const {merge}=require('../../dist/agent-stream.js');
const live=p=>p.locator('#ag-root [data-connection=live]').waitFor();
const editor=p=>p.locator('#ag-compose textarea');
const pathFor=r=>new URL(r.url()).pathname;
const redundant=paths=>paths.filter(x=>/^\/api\/agent\/(?:teams\/roster|topics|orders|runs|crew|messages|snapshot)$/.test(x));
async function workspace(t,disconnect=false,project=ready()){
  const {tab,context}=await lab(t);
  await context.addInitScript(drop=>{
    const WS=window.WebSocket;
    window.probe={snapshots:[],sent:[],tags:[],live:[],drop};
    window.addEventListener('jiepai-hosting-tag',e=>probe.tags.push(e.detail));
    window.addEventListener('jiepai-agent-live',e=>probe.live.push(e.detail));
    window.WebSocket=class extends WS{
      constructor(...args){
        super(...args);
        this.addEventListener('message',e=>{
          const packet=JSON.parse(e.data);
          if(packet.type==='snapshot')probe.snapshots.push(packet);
        });
      }
      send(data){
        const command=JSON.parse(data);
        if(command.type){
          probe.sent.push(command.type);
          if(command.type==='snapshot'){
            probe.socket=this;
            if(probe.drop){probe.drop=false;this.close();return;}
          }
        }
        super.send(data);
      }
    };
  },disconnect);
  const p=await tab('overview',project),reads=[];
  p.on('request',r=>{if(r.method()==='GET')reads.push(pathFor(r));});
  await p.evaluate(()=>AgentSpace.enter());
  return {p,reads};
}
const send=(p,text,room)=>p.evaluate(({text,room})=>AgentClient.request('/messages',{...AgentWorkflow.scope(),
  id:crypto.randomUUID(),channel:room||document.querySelector('.ag-log').dataset.room,text,impact:false,taskId:''}),{text,room});
test('快照 · 窗口差量只丢弃前序消息，拒绝跨会话或错误游标',()=>{
  const original={channel:'a',parts:{health:{},roster:{},runs:{},messages:{items:[1,2]}}};
  const packet={channel:'a',reset:false,parts:{messages:{append:[3],drop:1,after:3,more:true}}};
  const next=merge(original,packet);
  assert.deepEqual(next.parts.messages.items,[2,3]);assert.deepEqual(original.parts.messages.items,[1,2]);
  assert.equal(merge(next,{channel:'a',parts:{}}),next);
  assert.throws(()=>merge(next,{...packet,channel:'b'}),/快照/);
  assert.throws(()=>merge(next,{...packet,parts:{messages:{append:[4],drop:7}}}),/过期/);
});
test('快照 · 实时授权连接只取一份首屏，推送增量保留原节点、草稿和光标，空闲不轮询',async t=>{
  const {p,reads}=await workspace(t);await live(p);
  const first=await p.evaluate(()=>({count:probe.snapshots.length,reset:probe.snapshots[0].reset,
    parts:Object.keys(probe.snapshots[0].parts).sort(),live:probe.live,tags:probe.tags.length}));
  assert.equal(first.count,1);assert.ok(first.reset);assert.deepEqual(first.live,[true]);assert.ok(first.tags);
  assert.deepEqual(first.parts,['archives','crew','health','messages','orders','roster','runs','topics']);
  assert.deepEqual(redundant(reads),[]);
  await send(p,'第一个片段');await p.locator('.ag-post').filter({hasText:'第一个片段'}).waitFor();
  await editor(p).fill('输入中，请保持');
  await editor(p).evaluate(el=>{
    el.focus();el.setSelectionRange(1,3);
    probe.editor=el;probe.article=document.querySelector('.ag-post');
  });
  await send(p,'第二个片段 <img>');
  await p.locator('.ag-post').filter({hasText:'第二个片段'}).waitFor();
  const checks=await p.evaluate(()=>{
    const packet=probe.snapshots.at(-1),el=probe.editor;
    return {delta:packet.parts.messages?.append?.length,reset:packet.reset,
      focus:el===document.activeElement,article:probe.article===document.querySelector('.ag-post'),draft:el.value,
      range:[el.selectionStart,el.selectionEnd],images:document.querySelectorAll('.ag-post img').length};
  });
  assert.deepEqual(checks,{delta:1,reset:false,focus:true,article:true,draft:'输入中，请保持',range:[1,3],images:0});
  const before=await p.evaluate(()=>probe.sent.length),offset=reads.length;
  await p.waitForTimeout(3850);
  assert.equal(await p.evaluate(()=>probe.sent.length),before);
  assert.deepEqual(redundant(reads.slice(offset)),[]);
  assert.ok(!reads.slice(offset).includes('/api/agent/health'));
  await click(p,'back');assert.deepEqual(await p.evaluate(()=>probe.live),[true,false]);
});
test('快照 · 切换私聊和群聊即时呈现缓存，过期订阅包不串线，离开项目再进仍有草稿',async t=>{
  const {p}=await workspace(t);await live(p);
  const director=await p.locator('.ag-log').getAttribute('data-room');
  await send(p,'总设计师会话');await p.locator('.ag-post').filter({hasText:'总设计师会话'}).waitFor();
  await editor(p).fill('单独保留的草稿');await click(p,'talk','team');
  await p.waitForFunction(()=>probe.snapshots.at(-1)?.channel==='team');
  await send(p,'项目组会话');await p.locator('.ag-post').filter({hasText:'项目组会话'}).waitFor();
  const immediate=await p.evaluate(id=>{
    const last=probe.snapshots.at(-1);
    document.querySelector('.ag-peers [data-id="'+id+'"]').click();
    probe.socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(last)}));
    return [document.querySelector('.ag-log').innerText,document.querySelector('#ag-compose textarea').value];
  },director);
  assert.match(immediate[0],/总设计师会话/);assert.doesNotMatch(immediate[0],/项目组会话/);
  assert.equal(immediate[1],'单独保留的草稿');
  await p.waitForFunction(id=>probe.snapshots.at(-1)?.channel===id,director);
  await click(p,'back');
  // Until the first snapshot confirms rehearsal mode the private room must
  // render the terminal view, with a draft indicator but no message editor.
  const restored=await p.evaluate(async()=>{
    AgentSpace.enter();await Promise.resolve();
    return {history:document.querySelector('.ag-log')?.textContent,
      badge:document.querySelector('[data-ag=tty-history] small')?.textContent,
      compose:!!document.querySelector('#ag-compose')};
  });
  assert.match(restored.history,/总设计师会话/);assert.equal(restored.badge,'草稿');assert.equal(restored.compose,false);
  await live(p);assert.equal(await p.locator('.ag-post').count(),1);
  assert.equal(await editor(p).inputValue(),immediate[1]);
});
test('快照 · 首次 WS 断线用 HTTP 单包回退，恢复后重订阅，保活只转发标签',async t=>{
  const {p,reads}=await workspace(t,true);
  await p.waitForFunction(()=>probe.live.includes(true));
  await live(p);assert.deepEqual(redundant(reads),['/api/agent/snapshot']);
  const before=await p.evaluate(()=>probe.sent.length);
  await p.evaluate(()=>probe.socket.dispatchEvent(new MessageEvent('message',{
    data:JSON.stringify({type:'hosting-revisions',tag:'test-heartbeat'})})));
  assert.equal(await p.evaluate(()=>probe.tags.at(-1)),'test-heartbeat');
  assert.equal(await p.evaluate(()=>probe.sent.length),before);
  await editor(p).fill('重连草稿');
  await p.evaluate(()=>probe.socket.close());
  await p.waitForFunction(()=>probe.live.at(-1)===false);
  await send(p,'断线期间');
  await p.waitForFunction(()=>probe.live.filter(Boolean).length>=2);
  await p.locator('.ag-post').filter({hasText:'断线期间'}).waitFor();
  assert.equal(await p.locator('.ag-post').count(),1);
  assert.equal(await editor(p).inputValue(),'重连草稿');
  assert.equal(await p.evaluate(()=>probe.snapshots.at(-1).reset),true);
});
test('快照 · 同一工作区两项目消息与草稿不串线，失效后不再复用旧会话',async t=>{
  const {mixed}=require('../../qa/host-ui.cjs');
  const {p}=await workspace(t,false,mixed());await live(p);
  const tickets=[];
  p.on('request',r=>{
    if(pathFor(r)==='/api/agent/stream-ticket'&&r.method()==='POST')tickets.push(r.postDataJSON().projectId);
  });
  const switchTo=async id=>{
    await click(p,'back');
    const selected='#sidebar [data-action=switch-project][data-id="'+id+'"]';
    await p.locator(selected).click();
    // state.selected changes before the lock and IndexedDB commit finish.
    // Observe the completed navigation so its final overview render cannot
    // replace the just-opened Agent route while awaiting the live handshake.
    await p.locator(selected+'[aria-current=true]').waitFor();
    const cached=await p.evaluate(async()=>{
      const start=probe.snapshots.length;
      AgentSpace.enter();await Promise.resolve();
      return {history:document.querySelector('.ag-log')?.textContent,
        badge:document.querySelector('[data-ag=tty-history] small')?.textContent,
        compose:!!document.querySelector('#ag-compose'),start};
    });
    assert.equal(cached.compose,false,'连接确认前私聊不显示发送框');
    await live(p);
    await p.waitForFunction(({id,start})=>state.selected===id&&view==='agent'&&probe.live.at(-1)===true&&
      probe.socket.readyState===WebSocket.OPEN&&probe.snapshots.slice(start).some(s=>s.reset&&s.parts.roster),{id,start:cached.start});
    assert.equal(tickets.at(-1),id);
    return {...cached,draft:await editor(p).inputValue()};
  };
  await send(p,'第一项专有记录');await p.locator('.ag-post').filter({hasText:'第一项专有记录'}).waitFor();
  await editor(p).fill('第一项草稿');
  const other=await switchTo('second');assert.doesNotMatch(other.history,/第一项专有记录/);
  assert.equal(other.badge,undefined);assert.equal(other.draft,'');
  await live(p);assert.equal(await p.locator('.ag-post').count(),0);
  await send(p,'第二项专有记录');await p.locator('.ag-post').filter({hasText:'第二项专有记录'}).waitFor();
  const back=await switchTo('p');assert.match(back.history,/第一项专有记录/);
  assert.doesNotMatch(back.history,/第二项专有记录/);
  assert.equal(back.badge,'草稿');assert.equal(back.draft,'第一项草稿');
  await live(p);await p.evaluate(()=>window.dispatchEvent(new Event('jiepai-session-expired')));
  await p.locator('[data-ag=refresh]').waitFor();
  assert.equal(await p.locator('.ag-post').count(),0);
});
test('快照 · 切换项目后立刻打开 Agent，延迟完成的保存不会关闭新连接',async t=>{
  const {mixed}=require('../../qa/host-ui.cjs');
  const {p}=await workspace(t,false,mixed());await live(p);await click(p,'back');
  const tickets=[];
  p.on('request',r=>{
    if(pathFor(r)==='/api/agent/stream-ticket'&&r.method()==='POST')tickets.push(r.postDataJSON().projectId);
  });
  // Hold only the delivery of the genuine write result. Edge must establish
  // the real authorized subscription before the older click handler resumes.
  await p.evaluate(()=>{
    const request=navigator.locks.request.bind(navigator.locks);
    navigator.locks.request=async(...args)=>{
      const original=state.selected,result=await request(...args);
      if(original!==state.selected){
        navigator.locks.request=request;
        await new Promise(resolve=>probe.release=resolve);
      }
      return result;
    };
  });
  await p.locator('#sidebar [data-action=switch-project][data-id=second]').click();
  await p.waitForFunction(()=>state.selected==='second'&&!!probe.release);
  assert.equal(await p.locator('#project-control .current').getAttribute('data-id'),'p');
  await p.locator('#navigation a[href="#agent"]').click();await live(p);
  assert.deepEqual(tickets,['second']);
  const liveAfter=await p.evaluate(async()=>{
    const ws=probe.socket,count=probe.snapshots.filter(x=>x.reset).length;
    probe.release();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return [view,state.selected,probe.socket===ws,ws.readyState===WebSocket.OPEN,count,probe.live.at(-1)];
  });
  assert.deepEqual(liveAfter,['agent','second',true,true,2,true]);
  await send(p,'切换后的真实增量');
  await p.locator('.ag-post').filter({hasText:'切换后的真实增量'}).waitFor();
  assert.deepEqual(tickets,['second']);
  assert.equal(await p.evaluate(()=>probe.snapshots.at(-1).reset),false);
});
