'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PassThrough}=require('node:stream');
const {setImmediate:turn}=require('node:timers/promises');
const {randomUUID,randomBytes}=require('node:crypto');
const script=new vm.Script(fs.readFileSync(require.resolve('../../ops/oracle/desktop-main.cjs'),'utf8'));
const token=()=>randomBytes(32).toString('hex');
const spec=Buffer.from(JSON.stringify({instance:randomUUID(),generation:randomUUID(),hostId:randomUUID(),
  expectedRevision:1,projectId:'temporary',taskId:'WindowsSmoke',digest:token()})).toString('base64');

// Exercise the real desktop pipe and lifecycle with in-memory SSH, node and GitHub boundaries.
// No live process, connection profile, session or filesystem-backed worker is available.
function harness(t,{loginGate,deviceGate,version=12}={}){
  const calls=[],output=[],stdin=new PassThrough(),stdout=new PassThrough();
  const done=Promise.withResolvers(),origin='https://127.0.0.1:17646';
  const fixture={dir:path.resolve('fixture'),ca:Buffer.from(require('node:tls').rootCertificates[0])};
  const live={done:done.promise,alive:()=>true,close:async()=>{calls.push('close');done.resolve();}};
  const c={
    async loginLocal(){calls.push('login');await loginGate;return {health:{ready:true,hub:true,version},nonce:token()};},
    sessionCookie:()=>token(),async logout(){calls.push('logout');},
    async api(route){calls.push(route);return {idle:true};}
  };
  const worker={
    readOptions(file){
      const base=path.dirname(file);
      return {keys:{},ca:fixture.ca,cfg:{origin,keys:path.join(base,'device.json'),ca:path.join(base,'trust.pem'),
        state:path.join(base,'state'),terminal:null,roots:[],adapters:[],expires:Date.now()+60000}};
    },
    async start(){calls.push('device');await deviceGate;return {online:()=>true,close:()=>calls.push('device-stop')};}
  };
  const mod={exports:{}};
  const inject=name=>{
    if(['node:path','node:crypto','node:readline'].includes(name))return require(name);
    if(name==='./client.cjs')return {ORIGIN:origin,client:()=>c};
    if(name==='./tunnel.cjs')return {read:()=>fixture,open:async(_,notify)=>{notify(live);return live;}};
    if(name==='./windows-test.cjs')return {smoke:async()=>{calls.push('smoke');return {passed:true};}};
    if(name==='../host.cjs')return {verifyEngine(){}};
    if(path.basename(name)==='studio-git.cjs')return {relay(){calls.push('relay');return ()=>calls.push('relay-stop');}};
    if(path.basename(name)==='node-worker.cjs')return worker;
    throw Error('unexpected dependency '+name);
  };
  inject.main=mod;
  stdout.on('data',buf=>output.push(buf.toString().trim().split(' ').slice(1,3).join(' ')));
  script.runInNewContext({module:mod,require:inject,__dirname:fixture.dir,AbortController,Buffer,
    process:{stdin,stdout,argv:['node','desktop-main','fixture'],env:{},platform:'win32'},
    setTimeout,clearTimeout,setInterval,clearInterval});
  const send=line=>stdin.write(line+'\n');
  t.after(()=>{stdin.end();stdout.end();});
  send('LOGIN '+token());
  return {calls,output,send,drop:()=>done.resolve(),disconnect:()=>stdin.end()};
}
test('后台预连接 · 登录只建会话，未选中时不触发归档、节点及测试，退出清理连接',async t=>{
  const {calls,output,send}=harness(t);
  await turn();
  assert.ok(output.some(s=>s.startsWith('READY ')));
  send('STATUS');send('WINLINK '+spec);send('WINAPP '+spec);await turn();
  assert.ok(output.includes('STATE IDLE'));assert.deepEqual(calls,['login']);
  send('EXIT');await turn();assert.deepEqual(calls,['login','logout','close']);
});
test('后台预连接 · 提前命令不生效，首次选中激活一次，重复切换不重复注册',async t=>{
  const gate=Promise.withResolvers();
  const {calls,send}=harness(t,{loginGate:gate.promise});
  await turn();send('ACTIVATE');gate.resolve();await turn();
  assert.deepEqual(calls,['login']);
  send('ACTIVATE');send('ACTIVATE');await turn();send('ACTIVATE');await turn();
  assert.deepEqual(calls,['login','relay','device']);
  send('EXIT');await turn();
  assert.deepEqual(calls,['login','relay','device','relay-stop','device-stop','logout','close']);
});
test('后台预连接 · 辅助节点初始化中退出，迟到的节点关闭，不认领测试',async t=>{
  const gate=Promise.withResolvers();
  const {calls,send,output}=harness(t,{deviceGate:gate.promise});
  await turn();send('ACTIVATE');send('WINLINK '+spec);send('EXIT');await turn();
  gate.resolve();await turn();
  assert.deepEqual(calls,['login','relay','device','relay-stop','logout','close','device-stop']);
  assert.equal(output.includes('TEST ON'),false);
});
test('后台预连接 · 选中后立即开关 Windows 测试，未就绪先等，取消后不补发',async t=>{
  const gate=Promise.withResolvers();
  const {calls,send,output}=harness(t,{deviceGate:gate.promise});
  await turn();send('ACTIVATE');send('WINLINK '+spec);send('CANCELTEST');await turn();
  gate.resolve();await turn();assert.equal(output.includes('TEST ON'),false);
  assert.deepEqual(calls,['login','relay','device']);
  send('WINLINK '+spec);await turn();
  assert.ok(output.includes('TEST ON'));assert.equal(calls.at(-1),'/studio/windows');
  send('CANCELTEST');send('EXIT');await turn();
});
test('后台预连接 · 断线或管道关闭不会在登录回执抵达后启动额外工作',async t=>{
  for(const event of ['drop','disconnect']){
    const gate=Promise.withResolvers(),api=harness(t,{loginGate:gate.promise});
    await turn();api[event]();await turn();gate.resolve();await turn();
    assert.equal(api.output.some(s=>s.startsWith('READY ')),false);
    assert.equal(api.calls.includes('device')||api.calls.includes('relay'),false);
    assert.equal(api.calls.filter(x=>x==='close').length,1);
  }
});
test('后台预连接 · 旧协议禁用归档，激活时的手动测试可等到节点就绪',async t=>{
  const gate=Promise.withResolvers();
  const {calls,send,output}=harness(t,{deviceGate:gate.promise,version:10});
  await turn();send('ACTIVATE');send('WINAPP '+spec);await turn();
  assert.deepEqual(calls,['login','device']);gate.resolve();await turn();
  assert.equal(calls.at(-1),'smoke');assert.ok(output.includes('TEST PASS'));
  send('EXIT');await turn();
});
