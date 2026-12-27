'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const {labHub,until,pause,rawNode}=require('../../qa/hub.cjs');
const {address}=require('../../agent/hub.cjs');
const W=require('../../agent/node-wire.cjs'),N=require('../../agent/node-worker.cjs');
test('V9-01 · 独立 TLS 入口只信任指定来源，未登录不能读页面数据或取得浏览器随机数',async t=>{
  const a=await labHub(t);
  assert.throws(()=>address(a.origin,'0.0.0.0',true));
  assert.throws(()=>address(a.origin,'192.168.1.2'));
  assert.throws(()=>address('http://127.0.0.1:12345'));
  const page=await a.raw('/');
  assert.match(page.text,/登录工作台/);assert.doesNotMatch(page.text,/jiepai-runtime/);
  assert.equal((await a.raw('/api/agent/health')).code,401);
  assert.equal((await a.raw('/agent-client.js')).code,401);
  await assert.rejects(a.raw('/',{host:'not-the-hub.invalid'}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
  assert.equal((await a.raw('/',{host:'localhost'})).code,400);
  await a.auth('login',{secret:a.secret},403,{origin:'https://different.invalid'});
  await a.auth('login',{secret:a.secret},403,{'x-jiepai-auth':'2'});
  const logged=await a.login();
  assert.match(logged.headers['set-cookie'][0],/Secure; HttpOnly; SameSite=Strict/);
  assert.ok((await a.call('/health')).hub);
  const others=a.another();await others.login();
  const list=(await a.auth('sessions')).body.items;
  assert.equal(list.length,2);
  await a.auth('revoke',{id:list.find(s=>!s.current).id});
  await others.call('/health',undefined,401);
  await a.auth('logout',{});
  await a.call('/health',undefined,401);
  for(let i=0;i<5;i++)await a.auth('login',{secret:'0'.repeat(64)},401);
  await a.auth('login',{secret:a.secret},429);
});
test('V9-01 · 两台同名设备各持不同密钥，需人工确认，IP 变化保留身份，撤销后不能重新认证',async t=>{
  const a=await labHub(t);await a.login();
  const first=await a.add(a.prepare('示例工程节点'));
  const second=await a.add(a.prepare('示例工程节点'));
  const x=first.current,y=second.current;
  assert.notEqual(x.id,y.id);assert.notEqual(x.fingerprint,y.fingerprint);
  assert.equal(x.access.active,false);assert.equal(x.metrics.terminal,'disabled');
  assert.equal(y.capabilities.terminal,'disabled');
  assert.ok(x.metrics.diskMB>0);
  first.link.reconnectFrom('127.0.0.2');
  const n=await until(async()=>{const item=await a.node(x.id);return item.live&&item.epoch>x.epoch&&item;});
  assert.equal(n.fingerprint,x.fingerprint);
  const sessions=a.store().network.clients;
  assert.equal(sessions.get(n.id).ws._socket.remoteAddress,'127.0.0.2');
  await a.act(n,'revoke');await until(()=>first.link.blocked());
  assert.equal((await a.node(n.id)).status,'revoked');
  const stale=a.attach(first.device);await until(()=>stale.blocked());
  assert.equal((await a.node(y.id)).live,true);
  assert.equal((await a.get()).items.length,2);
});
test('V9-01 · 五次失败锁定、码过期、一次消费、核对指纹和挑战防重放，浏览器不得走设备握手',async t=>{
  const a=await labHub(t);await a.login();
  const d=a.prepare(),auth=(hello,code='')=>W.authentication(d.keys,hello,N.inventory(d.cfg),code);
  async function send(fn){
    const {result,ws}=await rawNode(a,fn);ws.terminate();return result.type;
  }
  const first=await a.invite(),wrong=first.code.slice(0,-1)+(first.code.endsWith('a')?'b':'a');
  for(let i=0;i<5;i++)assert.equal(await send(h=>auth(h,wrong)),'denied');
  assert.equal(await send(h=>auth(h,first.code)),'denied');
  const old=await a.invite();
  a.store().db.prepare('UPDATE node_invitations SET expires=0 WHERE id=?').run(old.id);
  assert.equal(await send(h=>auth(h,old.code)),'denied');
  const live=await a.invite();
  assert.equal(await send(h=>auth(h,live.code)),'pending');
  assert.equal(await send(h=>auth(h,live.code)),'denied');
  const pending=await a.node(d.id);assert.equal(pending.live,false);
  await a.act(pending,'approve',{fingerprint:'a'.repeat(64)},400);
  await a.act(pending,'approve');
  let used;
  assert.equal(await send(h=>{used=auth(h);return used;}),'connected');
  assert.equal(await send(()=>used),'denied');
  const imposter=W.identity(d.id);
  assert.equal(await send(h=>W.authentication(imposter,h,N.inventory(d.cfg))),'denied');
  assert.equal((await a.node(d.id)).fingerprint,d.fingerprint);
  await assert.rejects(rawNode(a,h=>auth(h),{origin:a.origin}),/403/);
  await assert.rejects(rawNode(a,h=>auth(h),{headers:{cookie:a.cookie()}}),/403/);
  const exposed=JSON.stringify(await a.get());
  assert.ok(!exposed.includes(live.code)&&!exposed.includes(d.keys.secret)&&!exposed.includes(a.secret));
});
test('V9-01 · 设备双签轮换须主控另行确认，旧密钥失效，重开后仍用原 nodeId',async t=>{
  const a=await labHub(t);await a.login();
  const {device,link}=await a.add();link.close();
  await until(async()=>!(await a.node(device.id)).live);
  const next=W.identity(device.id),before=structuredClone(device.keys);
  device.keys.next=next;
  const peer=a.attach(device);
  const row=await until(async()=>{const x=await a.node(device.id);return x.live&&x.rotation&&x;});
  await a.act(row,'rotate',{next:W.fingerprint(next.publicKey)});
  const changed=await until(async()=>{const x=await a.node(device.id);return x.live&&x.revision===3&&x;});
  assert.notEqual(changed.fingerprint,device.fingerprint);
  assert.equal(changed.access.active,false);
  assert.equal(N.readOptions(device.config).keys.publicKey,next.publicKey);
  const bad=a.attach({...device,keys:before});await until(()=>bad.blocked());
  assert.ok(peer.online());assert.ok((await a.node(device.id)).live);
  assert.ok((await a.get()).events.some(e=>e.kind==='rotate'));
});


test('V9-01 · 主控 WSS 在会话空闲过期、八小时绝对时限和退出时清理',t=>{
  const {hash}=require('../../agent/database.cjs');
  const {authenticate}=require('../../agent/hub-auth.cjs');
  const events=[],secret='e'.repeat(64),now=1717200000000;
  t.mock.timers.enable({apis:['Date','setInterval'],now});
  const check=authenticate({origin:'https://127.0.0.1',accessHash:hash(secret)},type=>events.push(type));
  function attach(){
    const req={headers:{},socket:{remoteAddress:'127.0.0.1'}},socket=new (require('node:events').EventEmitter)();
    socket.destroy=()=>{socket.destroyed=true;socket.emit('close');};
    check.login(req,{setHeader:(_,cookie)=>{req.headers.cookie=cookie.split(';')[0];}},{secret});
    const session=check.get(req);check.attach(session,socket);
    return {req,session,socket};
  }
  try{
    const a=attach();
    t.mock.timers.tick(45*60000+2000);
    assert.equal(a.socket.destroyed,true);assert.equal(check.get(a.req),null);
    assert.throws(()=>check.assertSession(a.session));
    const b=attach();
    for(let n=0;n<23;n++){t.mock.timers.tick(20*60000);assert.equal(check.get(b.req),b.session);}
    t.mock.timers.tick(20*60000+2000);
    assert.equal(b.socket.destroyed,true);assert.equal(check.get(b.req),null);
    const c=attach();
    check.logout(c.req,{setHeader(){}});
    assert.equal(c.socket.destroyed,true);
    assert.deepEqual(events,['login','session-expired','login','session-expired','login','session-ended']);
  }finally{check.close();}
});
