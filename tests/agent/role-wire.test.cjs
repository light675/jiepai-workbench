'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {worker,hub}=require('../../agent/role-wire.cjs');
const {argsFor}=require('../../agent/role-process.cjs');
const {setImmediate:tick}=require('node:timers/promises');
const {randomUUID}=require('node:crypto');
const {labHub,until}=require('../../qa/hub.cjs');
test('终端执行端 · 只接受已配对工作端、已配置模型和定向消息，不重复启动或交叉投递',async t=>{
  let launch=0,api,finish,stops=0;
  const input=[],received=[],out=[];
  const cfg={expires:Date.now()+50000};
  const caps={policy:'fixed',adapters:[{quota:'configured',status:'tested',id:'tool'}]};
  const session={info:{expires:cfg.expires},crewTerminal:true,crewWork:true};
  const packet={adapter:'tool',model:'example',terms:'subscription',cents:null,policy:'fixed',expires:Date.now()+5000};
  const send=(fn,type,data)=>{const msg=JSON.parse(JSON.stringify({type,...data}));setImmediate(()=>fn(msg));return true;};
  const peer={send:(type,data)=>send(m=>h.message(session,m),type,data)};
  const w=worker({cfg,can:()=>true,connection:()=>peer,tools:{capabilities:()=>caps,chat:async(m,signal,_,opts)=>{
    assert.equal(m.adapter,'tool');launch++;
    api=opts.terminal;
    const done=new Promise(r=>{finish=r;});
    signal.addEventListener('abort',()=>{stops++;finish(130);},{once:true});
    return {done,write:b=>input.push(b.toString()),wake:b=>input.push(b),resize:(c,r)=>input.push([c,r])};
  }}});
  const network={assertCurrent:s=>assert.equal(s,session),send:(s,type,data)=>{
    if(data.op==='open')out.push({type,...data});
    return send(m=>w.message(m),type,data);
  }};
  const h=hub(network);
  t.after(()=>w.close());
  const options={cols:90,rows:23,initial:true,onData:b=>received.push(b.toString()),onGap:()=>{},
    request:async p=>{assert.equal(p.type,'read');return {items:['已签收']};}};
  const {child,ready}=h.open({s:session,packet},options);
  await ready;
  w.message(out[0]);assert.equal(launch,1);
  h.message({...session},{type:'role-reply',op:'data',id:out[0].id,data:'QQ=='});
  assert.deepEqual(received,[]);
  api.onData(Buffer.from('中文终端'));await until(()=>received.length);
  assert.deepEqual(received,['中文终端']);
  child.write(Buffer.from('第一轮'));child.resize(103,28);child.wake(false);
  await tick();assert.deepEqual(input,['第一轮',[103,28],false]);
  assert.deepEqual(await api.request({type:'read'}),{items:['已签收']});
  child.close();
  assert.equal(await child.done,130);
  assert.equal(stops,1);
  const invalid=h.open({s:session,packet:{...packet,policy:randomUUID()}},options);
  await assert.rejects(invalid.ready);
  assert.equal(launch,1);
});
test('终端执行端 · 高频小块合并，短暂背压不吞启动、信箱、尾帧和退出', {timeout:8000},async t=>{
  const cfg={expires:Date.now()+50000},id=randomUUID(),frames=[];
  const blocked=new Set(['started','data','mail','exit']);
  const peer={send:(type,m)=>{
    if(blocked.delete(m.op))return false;
    frames.push(m);return true;
  }};
  let api,finish;
  const w=worker({cfg,can:()=>true,connection:()=>peer,tools:{
    capabilities:()=>({policy:'test',adapters:[{id:'tool',quota:true,status:'tested'}]}),
    chat:async(p,signal,ms,opts)=>{
      api=opts.terminal;
      return {done:new Promise(r=>{finish=r;})};
    }
  }});
  t.after(w.close);
  const send=(op,m)=>w.message({type:'role-terminal',id,op,...m});
  send('open',{cols:88,rows:23,initial:true,packet:{adapter:'tool',policy:'test',expires:cfg.expires}});
  await until(()=>frames.length);
  const tiny=Buffer.from('终端中文测试\n'),body=Buffer.concat(Array(3000).fill(tiny));
  for(let i=0;i<3000;i++)api.onData(tiny);
  const mail=api.request({type:'read'});
  const ref=await until(()=>frames.find(m=>m.op==='mail')?.ref);
  send('result',{ref,value:{ok:true}});
  assert.deepEqual(await mail,{ok:true});
  const last=Buffer.from('最后一行');
  api.onData(last);finish(0);
  await until(()=>frames.at(-1)?.op==='exit');
  assert.deepEqual(frames.filter(m=>m.op!=='data').map(m=>m.op),['started','mail','exit']);
  assert.equal(frames[1].op,'mail');
  assert.equal(frames.at(-1).code,0);
  const data=frames.filter(m=>m.op==='data').map(m=>Buffer.from(m.data,'base64'));
  assert.ok(data.length<=5&&data.every(b=>b.length<=16384));
  assert.deepEqual(Buffer.concat(data),Buffer.concat([body,last]));
  assert.equal(blocked.size,0);
});
test('终端执行端 · 大输出溢出仅提示画面缺口，其他角色仍可输出，断线不转发旧队列', {timeout:8000},async t=>{
  const cfg={expires:Date.now()+50000},frames=[],apis=[],ids=[randomUUID(),randomUUID()];
  let congested=true,stopped=0;
  let peer={send:(type,m)=>{
    if(congested&&m.op==='data')return false;
    frames.push(m);return true;
  }};
  const w=worker({cfg,can:()=>true,connection:()=>peer,tools:{
    capabilities:()=>({policy:'test',adapters:[{id:'tool',quota:true,status:'tested'}]}),
    chat:async(p,signal,ms,opts)=>{
      apis.push(opts.terminal);
      return {done:new Promise(resolve=>signal.addEventListener('abort',()=>{stopped++;resolve(130);}))};
    }
  }});
  t.after(w.close);
  for(const id of ids)w.message({type:'role-terminal',id,op:'open',cols:80,rows:24,initial:true,
    packet:{adapter:'tool',policy:'test',expires:cfg.expires}});
  await tick();
  apis[0].onData(Buffer.alloc(5*1024*1024,0x78));
  apis[1].onData(Buffer.from('其他角色'));
  await until(()=>frames.some(m=>m.op==='gap'));
  assert.equal(frames.filter(m=>m.op==='data').length,0);
  congested=false;
  await until(()=>frames.some(m=>m.id===ids[1]&&m.op==='data'));
  const data=frames.filter(m=>m.op==='data');
  assert.equal(data[0].id,ids[0]);
  assert.equal(data[1].id,ids[1]);
  assert.equal(Buffer.from(data[1].data,'base64').toString(),'其他角色');
  assert.equal(stopped,0);
  // A new connection must never inherit queued output, input or old exits.
  const before=frames.length;
  apis[0].onData(Buffer.from('旧连接'));
  peer={send:(type,m)=>{frames.push(m);return true;}};
  await until(()=>stopped===2);
  assert.equal(frames.length,before);
});
test('角色终端 · 真实配对 WSS 多角色刷屏不挤占心跳和信箱，断线不重放，未知会话不能绕过限流', {timeout:25000},async t=>{
  const a=await labHub(t,{dispatch:true});
  await a.login();
  const d=a.prepare(),opened=[],results=[];
  let peer;
  const driver={
    capabilities:()=>require('../../agent/node-worker.cjs').inventory(d.cfg),
    online:p=>{peer=p;},
    message:m=>{
      if(m.type!=='role-terminal')return false;
      if(m.op==='open'){
        opened.push(m.id);
        peer.send('role-reply',{id:m.id,op:'started'});
      }else if(m.op==='result')results.push(m);
      return true;
    }
  };
  const {link}=await a.add(d,{driver});
  const net=a.store().network,s=net.clients.get(d.id),h=hub(net);
  t.mock.method(a.store().crew,'message',h.message);
  t.mock.method(a.store().crew,'lost',h.lost);
  const received=[[],[]];
  const terminals=received.map(list=>h.open({s,packet:{}},{
    cols:80,rows:24,initial:false,onData:b=>list.push(b.toString()),onGap:()=>assert.fail('unexpected gap'),
    request:async m=>({received:m.type})
  }));
  await Promise.all(terminals.map(c=>c.ready));
  let alive=false;
  link.once('alive',()=>{alive=true;});
  for(let i=0;i<600;i++){
    const index=i%2,data=Buffer.from('显示'+index).toString('base64');
    assert.ok(link.send('role-reply',{id:opened[index],op:'data',data}));
    if(i===300)link.pulse();
  }
  assert.ok(link.send('role-reply',{id:opened[0],op:'mail',ref:randomUUID(),packet:{type:'read'}}));
  await until(()=>link.blocked()||alive&&results.length);
  assert.equal(link.blocked(),false);
  assert.deepEqual(results[0].value,{received:'read'});
  for(const [i,list] of received.entries())assert.deepEqual(list,Array(300).fill('显示'+i));
  assert.equal(net.clients.get(d.id),s);
  link.reconnectFrom('127.0.0.1');
  assert.deepEqual(await Promise.all(terminals.map(c=>c.child.done)),[-1,-1]);
  await until(()=>link.online()&&net.clients.get(d.id)?.epoch>s.epoch);
  assert.equal(opened.length,2);
  const id=opened[0];
  for(let i=0;i<245;i++)link.send('role-reply',{id,op:'data',data:'QQ=='});
  await until(()=>link.blocked());
  assert.equal(opened.length,2);
});
test('角色终端 · 实际交互命令选择角色模型，工作内容不拼接成 shell',()=>{
  for(const channel of ['codex','opencode','agy']){
    const model='provider/role-id';
    const a=argsFor({channel,effort:'high'},model,true,'读信箱');
    assert.equal(a[a.indexOf('--model')+1],model);
    assert.ok(a.includes('读信箱'));
    assert.ok(!a.includes('--dangerously-skip-permissions'));
    assert.ok(!a.includes('--dangerously-bypass-approvals-and-sandbox'));
    assert.ok(!a.includes('exec')&&!a.includes('run')&&!a.includes('--print'));
    if(channel==='opencode')assert.deepEqual(a.slice(0,2),['mini','--standalone']);
  }
});
