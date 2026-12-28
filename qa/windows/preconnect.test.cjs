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
function harness(t,{loginGate,deviceGate,version=12,linkErrors=[],healthError,loginError}={}){
  const calls=[],output=[],stdin=new PassThrough(),stdout=new PassThrough();
  let done,opens=0;
  const origin='https://127.0.0.1:17646',waits=[],delays=[];
  const fixture={dir:path.resolve('fixture'),ca:Buffer.from(require('node:tls').rootCertificates[0])};
  async function open(_,notify){
    const err=linkErrors[opens++];
    if(err)throw Object.assign(Error(err),{code:err});
    const gate=done=Promise.withResolvers();
    const live={done:gate.promise,alive:()=>true,close:async()=>{calls.push('close');gate.resolve();}};
    notify(live);return live;
  }
  const c={
    async loginLocal(){calls.push('login');await loginGate;if(loginError)throw loginError;return {health:{ready:true,hub:true,version},nonce:token()};},
    sessionCookie:()=>token(),async logout(){calls.push('logout');},
    async api(route,body){
      calls.push(route);
      if(route==='/health'){
        assert.equal(body,undefined);
        if(healthError)throw healthError;
        return {ready:true,hub:true,version};
      }
      return {idle:true};
    }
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
    if(name==='./tunnel.cjs')return {read:()=>fixture,open};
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
    setTimeout(fn,ms){
      if(ms===48000)return setTimeout(fn,ms);
      delays.push(ms);waits.push(fn);
    },clearTimeout,setInterval,clearInterval});
  const send=line=>stdin.write(line+'\n');
  t.after(()=>{stdin.end();stdout.end();});
  send('LOGIN '+token());
  return {calls,output,send,drop:()=>done.resolve(),disconnect:()=>stdin.end(),delays,opens:()=>opens,
    tick:async()=>{assert.ok(waits.length);waits.shift()();await turn();}};
}
test('网络重连 · 只恢复原会话，断开 Windows 测试，不重复登录、派发或回放指令',async t=>{
  const a=harness(t,{linkErrors:[null,'NETWORK',null]});await turn();
  a.send('ACTIVATE');await turn();a.send('WINLINK '+spec);await turn();
  assert.ok(a.output.includes('TEST ON'));
  a.drop();await turn();assert.ok(a.output.includes('TEST OFF'));assert.ok(a.output.includes('LINK WAIT'));
  a.send('WINAPP '+spec);await a.tick();await a.tick();a.send('ACTIVATE');await turn();
  assert.deepEqual(a.delays,[1000,3000]);
  assert.deepEqual(a.calls,['login','relay','device','/studio/windows','/health']);
  assert.equal(a.opens(),3);assert.ok(a.output.includes('LINK OK'));
  a.send('EXIT');await turn();
});
test('网络重连 · 预连接断线后只读校验，退出立即取消等待，不激活其他服务',async t=>{
  const a=harness(t);await turn();a.drop();await turn();await a.tick();
  assert.deepEqual(a.calls,['login','/health']);
  a.drop();await turn();a.send('EXIT');await turn();await a.tick();
  assert.equal(a.opens(),2);assert.equal(a.calls.includes('device'),false);
});
test('网络重连 · 端口占用、主机指纹和身份失败停止，保留原先的错误分类',async t=>{
  for(const err of ['PORT','SSH_AUTH','SSH_TRUST']){
    const a=harness(t,{linkErrors:[null,err]});await turn();a.drop();await turn();await a.tick();
    assert.deepEqual(a.delays,[1000]);assert.ok(a.output.includes('ERROR '+err));
    assert.equal(a.output.includes('LINK OK'),false);
  }
  for(const healthError of [{code:'NETWORK',status:401},{code:'CERTIFICATE_MISMATCH'}]){
    const a=harness(t,{healthError});await turn();a.drop();await turn();await a.tick();
    assert.deepEqual(a.delays,[1000]);assert.ok(a.output.includes('ERROR '+(healthError.status?'SESSION':healthError.code)));
    assert.equal(a.output.includes('LINK OK'),false);
  }
  for(const loginError of [{code:'ETIMEDOUT'},{code:'NETWORK',status:401},{code:'BAD_SESSION'}]){
    const a=harness(t,{loginError});await turn();
    assert.ok(a.output.includes('ERROR '+(loginError.status?'SESSION':loginError.code==='ETIMEDOUT'?'NETWORK':loginError.code)));
    assert.equal(a.calls.filter(x=>x==='login').length,1);
  }
});
test('网络重连 · 持续超时有限退避，耗尽后停止并等待手动重新连接',async t=>{
  const a=harness(t,{healthError:{code:'DEADLINE'}});await turn();a.drop();await turn();
  for(let i=0;i<5;i++)await a.tick();
  assert.deepEqual(a.delays,[1000,3000,7000,15000,30000]);
  assert.equal(a.opens(),6);assert.ok(a.output.includes('ERROR RETRY_LIMIT'));
  assert.equal(a.output.includes('LINK OK'),false);
});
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
