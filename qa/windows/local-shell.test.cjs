'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),https=require('node:https');
const {X509Certificate,createHash}=require('node:crypto');
const {execFile,execFileSync}=require('node:child_process');
const {promisify}=require('node:util');
const {tmp,env}=require('../lab.cjs'),{labHub}=require('../hub.cjs');
const {client,ORIGIN}=require('../../ops/oracle/client.cjs');
const root=path.resolve(__dirname,'../..');
const headless=t=>labHub(t,{env:{...env,JIEPAI_HUB_API_ONLY:'1'}});
function connect(t,a,older=false){
  const requests=[],request=https.request;
  t.mock.method(https,'request',function(url,options,respond){
    if(!url.startsWith(ORIGIN+'/'))return request(url,options,respond);
    assert.equal(options.rejectUnauthorized,true);
    assert.equal(options.minVersion,'TLSv1.2');
    assert.equal(typeof options.checkServerIdentity,'function');
    const route=url.slice(ORIGIN.length),headers={...options.headers,origin:a.origin};
    if(route==='/hub/login')assert.equal(headers['x-jiepai-bootstrap'],'2');
    if(older)delete headers['x-jiepai-bootstrap'];
    requests.push(route);
    return request(a.origin+route,{...options,headers},respond);
  });
  return {c:client(a.tls.ca),requests};
}
test('桌面本地界面 · 纯接口主控无页面依赖，普通管理和桌面只需一次登录，仍验证会话和运行凭据',async t=>{
  const forbidden=t.mock.method(require('../../agent/hub-assets.cjs'),'prepare',()=>assert.fail('must not load a page'));
  const a=await headless(t),{c,requests}=connect(t,a);
  assert.equal(forbidden.mock.callCount(),0);
  for(const path of ['/','/hub/access.js']){
    const res=await a.raw(path);assert.equal(res.code,426);assert.equal(res.body.error,'UPGRADE');
    assert.doesNotMatch(res.text,/html|nonce|desktop/);
  }
  const v2={'x-jiepai-bootstrap':'2'};
  for(const response of [await a.auth('login',{secret:a.secret},426,{'x-jiepai-bootstrap':'1'}),
    await a.auth('login',{secret:'0'.repeat(64)},401,v2),
    await a.auth('login',{secret:a.secret},403,{...v2,origin:'https://wrong.invalid'})]){
    assert.equal(response.headers['set-cookie'],undefined);assert.equal(response.body.desktop,undefined);
  }
  const native=await c.loginLocal(a.secret);
  assert.deepEqual(requests,['/hub/login']);
  assert.match(native.nonce,/^[0-9a-f]{64}$/);
  assert.equal(native.health.hub,true);assert.equal(native.health.ready,true);
  assert.deepEqual(await c.api('/health'),native.health);
  assert.equal((await c.request('/hub/sessions')).parsed.items.length,1);
  const missing=await a.raw('/api/agent/health',{headers:{cookie:c.sessionCookie()}});
  assert.equal(missing.code,401);assert.equal(missing.body.error,'RELOAD');
  for(const asset of ['/hub/workspace.js','/hub/workspace.css','/data.js','/hub/console','/hub/terminal.js','/index.html','/style.css'])
    await assert.rejects(c.request(asset),{code:'ASSET'});
  await c.logout();await assert.rejects(c.api('/health'),{code:'LOGIN'});
  requests.length=0;
  const management=await c.login(a.secret);
  assert.deepEqual(requests,['/hub/login']);assert.equal(management.nonce,undefined);
  assert.deepEqual(await c.api('/health'),native.health);await c.logout();
});
test('桌面本地界面 · 旧主控缺少握手时清理会话，禁止退回网络页面或重复登录',async t=>{
  const a=await labHub(t),{c,requests}=connect(t,a,true);
  await assert.rejects(c.loginLocal(a.secret),{code:'UPGRADE'});
  assert.deepEqual(requests,['/hub/login','/hub/logout']);assert.equal(c.sessionCookie(),'');
});
test('桌面本地界面 · 损坏握手拒绝启动，不接受远端脚本提示',async t=>{
  const a=await headless(t),{c,requests}=connect(t,a);
  t.mock.method(a.hub().runtime,'desktopBootstrap',()=>({nonce:'broken',health:{ready:true,hub:true,version:12},assets:['x']}));
  await assert.rejects(c.loginLocal(a.secret),{code:'BAD_BOOTSTRAP'});
  assert.deepEqual(requests,['/hub/login','/hub/logout']);assert.equal(c.sessionCookie(),'');
});
test('桌面隧道 · 等待 OpenSSH 自身监听，无诊断时仅做回环 TCP 检测，未请求任何网页',
  {skip:process.platform!=='win32',timeout:6000},async t=>{
  const {EventEmitter}=require('node:events'),net=require('node:net');
  let quiet=false,probes=0,started=0;
  t.mock.method(net,'createServer',()=>Object.assign(new EventEmitter(),{
    listen({host,port,exclusive},ready){assert.equal(host,'127.0.0.1');assert.equal(port,17646);assert.ok(exclusive);ready();},
    close(cb){cb();}
  }));
  t.mock.method(net,'connect',opts=>{
    assert.deepEqual(opts,{host:'127.0.0.1',port:17646});probes++;
    const link=Object.assign(new EventEmitter(),{destroy(){},setTimeout(){}});
    queueMicrotask(()=>link.emit('connect'));return link;
  });
  t.mock.method(require('node:child_process'),'spawn',(exe,args,options)=>{
    assert.ok(options.windowsHide&&!options.shell);started++;
    for(const arg of ['StrictHostKeyChecking=yes','BatchMode=yes','ExitOnForwardFailure=yes','ForwardAgent=no',
      '127.0.0.1:17646:127.0.0.1:17646'])assert.ok(args.includes(arg));
    const proc=Object.assign(new EventEmitter(),{stderr:new EventEmitter(),kill(){this.emit('exit');}});
    if(!quiet)queueMicrotask(()=>{
      proc.stderr.emit('data',Buffer.from('debug1: Local forwarding listen'));
      proc.stderr.emit('data',Buffer.from('ing on 127.0.0.1 port 17646.\r\n'));
    });
    return proc;
  });
  const http=t.mock.method(https,'request',()=>assert.fail('unexpected network probe'));
  const id=require.resolve('../../ops/oracle/tunnel.cjs');
  const old=require.cache[id];delete require.cache[id];
  t.after(()=>{if(old)require.cache[id]=old;else delete require.cache[id];});
  const {open}=require(id);
  for(const silent of [false,true]){
    quiet=silent;
    const link=await open({alias:'fixture-only'});assert.ok(link.alive());await link.close();
    assert.equal(probes,Number(quiet));
  }
  assert.equal(started,2);assert.equal(http.mock.callCount(),0);
});

test('桌面隧道 · 只把明确的网络超时判为可重连，身份和端口错误优先且不输出原始诊断',
  {skip:process.platform!=='win32'},async t=>{
  const {EventEmitter}=require('node:events'),net=require('node:net');
  t.mock.method(net,'createServer',()=>Object.assign(new EventEmitter(),{
    listen(_,ready){ready();},close(cb){cb();}
  }));
  let lines;
  t.mock.method(require('node:child_process'),'spawn',()=>{
    const proc=Object.assign(new EventEmitter(),{stderr:new EventEmitter()});
    queueMicrotask(()=>{
      for(const msg of lines)proc.stderr.emit('data',Buffer.from(msg));
      proc.emit('exit',255);
    });
    return proc;
  });
  const id=require.resolve('../../ops/oracle/tunnel.cjs'),old=require.cache[id];
  delete require.cache[id];
  t.after(()=>{if(old)require.cache[id]=old;else delete require.cache[id];});
  const {open}=require(id);
  for(const [code,...messages] of [
    ['NETWORK','Connection to example.invalid port 22 timed ','out'],
    ['NETWORK','connect: Connection reset by peer'],
    ['SSH_AUTH','connection refused\n','Permission denied (publickey).'],
    ['SSH_TRUST','Host key verification failed.'],
    ['PORT','bind: Address already in use'],
    ['CONNECT','unknown diagnostic']
  ]){
    lines=messages;
    await assert.rejects(open({alias:'fixture-only'}),{code,message:code});
  }
});

// Optional Windows-only integration with the same .NET dependencies as Build.ps1.
// SHELL_QA_SDK points to an isolated extract of the three WebView2 runtime DLLs.
const sdk=process.env.SHELL_QA_SDK;
test('桌面本地界面 · 真 WebView2 加载本地包，远端仅认证和 API，篡改后拒绝渲染',
  {skip:process.platform!=='win32'||!sdk,timeout:52000},async t=>{
  const a=await headless(t),{c}=connect(t,a),dir=tmp(t),bin=path.join(dir,'support'),app=path.join(bin,'app');
  const calls=[];a.hub().server.on('request',req=>calls.push(req.url));
  const upgrades=[];
  a.hub().server.prependListener('upgrade',req=>upgrades.push(req.headers.origin===a.origin&&
    !!req.headers.cookie&&req.url==='/api/agent/stream'));
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const port=new URL(a.origin).port;
  for(const p of ['profile','support/app/dist'])fs.mkdirSync(path.join(dir,p),{recursive:true});
  const files=[];
  for(const filename of fs.readdirSync(path.join(root,'dist'))){
    if(!/^[\w-]+\.(?:html|js|css)$/.test(filename))continue;
    const name='dist/'+filename,content=fs.readFileSync(path.join(root,name));
    fs.writeFileSync(path.join(app,name),content,{flag:'wx'});
    files.push({name,size:content.length,sha256:hash(content)});
  }
  for(const name of ['node_modules/@xterm/xterm/lib/xterm.js','node_modules/@xterm/xterm/css/xterm.css']){
    const content=fs.readFileSync(path.join(root,name));
    fs.mkdirSync(path.dirname(path.join(app,name)),{recursive:true});
    fs.writeFileSync(path.join(app,name),content,{flag:'wx'});
    files.push({name,size:content.length,sha256:hash(content)});
  }
  const manifest=JSON.stringify({files});
  fs.writeFileSync(path.join(app,'release-manifest.json'),manifest);
  fs.writeFileSync(path.join(dir,'components.sha256'),hash(manifest)+'  app/release-manifest.json\n');
  const refs=['/r:System.Security.dll','/r:System.Web.Extensions.dll'];
  for(const dll of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll']){
    fs.copyFileSync(path.join(sdk,dll),path.join(bin,dll));
    if(dll.startsWith('Microsoft.')){
      fs.copyFileSync(path.join(sdk,dll),path.join(dir,dll));
      refs.push('/r:'+dll);
    }
  }
  const sources=fs.readdirSync(path.join(root,'windows')).filter(x=>x.endsWith('.cs'));
  for(const file of sources){
    // Use only a random loopback endpoint from this lab, never the installed tunnel.
    const source=fs.readFileSync(path.join(root,'windows',file),'utf8').replaceAll('17646',port);
    fs.writeFileSync(path.join(dir,file),source);
  }
  const compiler=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const exe=path.join(dir,'ShellProbe.exe');
  try{
    execFileSync(compiler,['/nologo','/utf8output','/codepage:65001','/platform:x64','/target:exe','/main:Jiepai.ShellProbe',
      '/warnaserror+','/resource:components.sha256,components.sha256','/out:'+exe,...refs,...sources,path.join(__dirname,'CloudLocal.cs')],
      {cwd:dir,windowsHide:true,stdio:'pipe'});
  }catch(e){throw Error(e.stdout.toString());}
  const pin=new X509Certificate(a.tls.ca).fingerprint256.replaceAll(':','');
  fs.writeFileSync(path.join(dir,'profile','connection.json'),JSON.stringify({version:1,origin:a.origin,certificate:pin}));
  const login=await c.loginLocal(a.secret);
  const child=promisify(execFile)(exe,[],{cwd:dir,timeout:34000,windowsHide:true,env:{...process.env,
    LOCALAPPDATA:dir,APPDATA:dir,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--disable-background-networking --disable-component-update --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"'}});
  child.child.stdin.end([pin,c.sessionCookie(),login.nonce,''].join('\n'));
  try{
    const {stdout}=await child;
    assert.match(stdout,/LOCAL_UI_AND_PINNED_API_OK/);
    assert.ok(!calls.includes('/api/agent/never-send'));
    assert.equal(calls.filter(x=>x==='/hub/login').length,1);
    assert.ok(calls.includes('/hub/sessions'));assert.ok(calls.includes('/api/agent/health'));
    assert.ok(upgrades.length>0&&upgrades.every(Boolean));
    assert.ok(calls.every(route=>route==='/hub/login'||route==='/hub/sessions'||route.startsWith('/api/agent/')),calls.join(', '));
  }finally{await c.logout();await new Promise(done=>setTimeout(done,1700));}
});
