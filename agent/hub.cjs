'use strict';
// The public-facing service is opt-in. The legacy HTTP handler never receives these requests.
const fs=require('node:fs'),path=require('node:path'),https=require('node:https');
const {X509Certificate,randomUUID,randomBytes}=require('node:crypto');
const {isIP}=require('node:net');
const {createRuntime,respond}=require('./runtime.cjs');
const {authenticate}=require('./hub-auth.cjs');
const {checkedPath,hash}=require('./database.cjs');
const {uuid,ensure,reject,object}=require('./contracts.cts');
const {webAssets}=require('../edge-server.cjs');
const mime='application/json; charset=utf-8';
const loginPage=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>登录 · 节拍自托管主控</title>
<style>
*{box-sizing:border-box}body{font:15px/1.7 system-ui,"Microsoft YaHei",sans-serif;margin:0;background:#f3f5f4;color:#192528}
main{width:min(92vw,410px);margin:13vh auto;padding:30px;border:1px solid #dfe4e4;border-radius:14px;background:#fff}
small{color:#087963;font-weight:600}h1{font-size:24px;margin:12px 0}p{font-size:14px;color:#657276}
input,button{display:block;width:100%;font:inherit;border:1px solid #b2bdbc;border-radius:7px;padding:9px;margin:6px 0 16px}
button{border:0;background:#ffcf52;color:#222;font-weight:650;cursor:pointer}button:disabled{opacity:.65}#error{color:#bb3838}
@media(prefers-color-scheme:dark){body{background:#15181b;color:#eef2f1}main,input{background:#20262a;color:#edf1ef;border-color:#414c52}small{color:#6fdcb6}p{color:#c1c9cd}#error{color:#ffa8a8}}
</style><script defer src="/hub/access.js"></script></head>
<body><main><small>节拍 · 自托管主控</small><h1>登录工作台</h1>
<p>使用主控管理员提供的访问密钥。设备配对、工程授权和终端权限分别管理。</p>
<form><label>访问密钥<input name="secret" type="password" maxlength="64" autocomplete="current-password" required autofocus></label>
<p role="alert" id="error" hidden></p><button>登录</button></form><p>个人项目仍保存在这个浏览器中。请核对地址，勿在共用浏览器保存密钥。</p></main></body></html>`;
const loginScript=`'use strict';
const form=document.querySelector('form'),input=form.elements.secret,button=form.querySelector('button'),error=document.getElementById('error');
form.addEventListener('submit',async e=>{
  e.preventDefault();button.disabled=true;error.hidden=true;
  try{
    const body=JSON.stringify({secret:input.value.trim()});input.value='';
    const res=await fetch('/hub/login',{method:'POST',redirect:'error',cache:'no-store',headers:{'content-type':'application/json','x-jiepai-auth':'1'},body});
    if(res.ok){location.replace('/'+location.hash);if(location.pathname==='/')location.reload();return;}
    const data=await res.json();error.textContent=data.message||'未能确认访问权限。';
  }catch{error.textContent='无法连接主控，请稍后重试。';}
  error.hidden=false;button.disabled=false;input.focus();
});`;
function privateFile(name,secret=false,max=131072){
  const resolved=checkedPath(name),stat=fs.lstatSync(resolved);
  ensure(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<=max,'请使用独立目录中的普通授权文件。');
  if(secret&&process.platform!=='win32')ensure(!(stat.mode&0o077),'私有配置与密钥只能由当前账号访问。');
  return fs.readFileSync(resolved);
}
function address(origin,bind='127.0.0.1',allowLAN=false){
  const u=new URL(origin);
  ensure(u.protocol==='https:'&&origin===u.origin&&!u.username&&!u.password,'请指定完整 HTTPS 来源，不带路径和凭据。');
  ensure(isIP(bind)===4&&(bind==='127.0.0.1'||allowLAN===true&&/^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(bind)),
    '默认只允许回环监听。明确启用局域网时只可绑定具体私网地址。');
  return {port:Number(u.port||443),host:u.host,name:u.hostname,bind};
}
function validate(input){
  object(input,['origin','bind','allowLAN','ownerId','accessHash','cert','key','data','terminalConfig','dispatch']);
  ensure(input.dispatch===undefined||typeof input.dispatch==='boolean');
  uuid(input.ownerId);require('./node-wire.cjs').checksum(input.accessHash);
  const a=address(input.origin,input.bind,input.allowLAN);
  const cert=privateFile(input.cert),key=privateFile(input.key,true);
  const parsed=new X509Certificate(cert);
  ensure((isIP(a.name)?parsed.checkIP(a.name):parsed.checkHost(a.name))&&Date.parse(parsed.validFrom)<=Date.now()&&Date.parse(parsed.validTo)>Date.now(),
    '证书与主控名称或有效期不匹配。');
  return {...input,...a,cert,key,data:checkedPath(input.data)};
}
function initialize(dir,origin,cert,key){
  const home=checkedPath(dir);
  const ownerId=randomUUID(),token=randomBytes(32).toString('hex');
  const config={ownerId,accessHash:hash(token),origin,cert:path.resolve(cert),key:path.resolve(key),
    data:path.join(home,'runtime'),bind:'127.0.0.1',allowLAN:false,dispatch:false};
  validate(config);
  fs.mkdirSync(home,{mode:0o700});
  fs.writeFileSync(path.join(home,'controller.json'),JSON.stringify(config,null,2),{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(home,'owner.secret'),token+'\n',{flag:'wx',mode:0o600});
  return {config:path.join(home,'controller.json'),access:path.join(home,'owner.secret'),origin};
}
async function payload(req){
  if(req.method!=='POST'||req.headers['x-jiepai-auth']!=='1'||!/^application\/json(; *charset=utf-8)?$/i.test(req.headers['content-type']||''))
    reject(403,'AUTH','页面请求无效。');
  const buffers=[];let size=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    size+=chunk.length;if(size>4096){req.resume();reject(413,'LIMIT','请求过大。');}
    buffers.push(chunk);
  }
  try{return JSON.parse(Buffer.concat(buffers).toString('utf8'));}catch{reject(400,'JSON','请求内容无效。');}
}
function createHub(input,options={}){
  const cfg=validate(input),active=new WeakMap();
  const assets=require('./hub-assets.cjs').prepare(webAssets);
  let store;
  function audit(kind,entry){
    if(store?.db.isOpen)store.write(()=>require('./nodes.cjs').audit(store.db,store.network.admin,null,null,kind,entry,'session'));
      if(kind.startsWith('session-')&&entry.session)store?.terminals?.drop(entry.session);
  }
  const auth=authenticate(cfg,audit);
  const hub={origin:cfg.origin,ownerId:cfg.ownerId,dispatch:cfg.dispatch===true,attach(s){store=s;options.onStore?.(s);},
    accessHash:cfg.accessHash,terminalConfig:cfg.terminalConfig,active:auth.active,
    windowsPolicy:options.windowsPolicy||(options.env||process.env).JIEPAI_WINDOWS_POLICY,
    verify:req=>auth.assertSession(active.get(req)),session:req=>active.get(req)?.id};
  const env={...(options.env||process.env),JIEPAI_AGENT:'1'};
  const runtime=createRuntime({...options,dir:cfg.data,env,hub});
  const server=https.createServer({minVersion:'TLSv1.2',cert:cfg.cert,key:cfg.key,requestTimeout:25000,headersTimeout:12000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'; connect-src 'self' wss://"+cfg.host);
    try{
      auth.check(req);
      if(!runtime.health().ready)reject(503,'HUB','主控未就绪。');
      const url=req.url,read=req.method==='GET'||req.method==='HEAD';
      if(url==='/hub/login'){
        // Optional desktop protocol. Only successful same-origin logins can
        // receive the runtime bootstrap. Old browser and CLI responses stay unchanged.
        const result=auth.login(req,res,await payload(req));
        if(req.headers['x-jiepai-bootstrap']==='1')result.desktop={...runtime.desktopBootstrap(),assets:assets.digests};
        return respond(res,200,result);
      }
      if(url==='/hub/access.js'&&read)return res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(loginScript);
      const user=auth.get(req);
      if(!user&&read&&url==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(loginPage);
      if(!user)reject(401,'LOGIN','登录已过期，刷新后重新登录。');
      active.set(req,user);
      if(url==='/hub/logout'){
        object(await payload(req),[]);
        return respond(res,200,auth.logout(req,res));
      }
      if(url==='/hub/sessions'&&read)return respond(res,200,{items:auth.sessionList(user)});
      if(url==='/hub/revoke'){
        const body=await payload(req);object(body,['id']);
        return respond(res,200,auth.revoke(user,body.id));
      }
      if(url.startsWith('/api/agent/'))return await runtime.handle(req,res,cfg.origin);
      if(!read)reject(405,'METHOD','该接口未在远程主控开放。');
      if(url==='/health')return respond(res,200,runtime.health());
      if(assets.serve(req,res))return;
      if(url==='/hub/console'||url==='/hub/console.js'||url==='/hub/terminal.js'||url==='/hub/terminal.css'){
        const js=require.resolve('@xterm/xterm');
        const [file,type]={
          '/hub/console':[path.join(__dirname,'console.html'),'text/html'],
          '/hub/console.js':[path.join(__dirname,'console.js'),'text/javascript'],
          '/hub/terminal.js':[js,'text/javascript'],
          '/hub/terminal.css':[path.join(path.dirname(js),'..','css','xterm.css'),'text/css']
        }[url];
        res.setHeader('Cross-Origin-Opener-Policy','same-origin');
        res.setHeader('Permissions-Policy','camera=(),microphone=(),geolocation=(),clipboard-read=(),clipboard-write=()');
        const bytes=await fs.promises.readFile(file);
        auth.assertSession(user);
        return res.writeHead(200,{'Content-Type':type+'; charset=utf-8'}).end(req.method==='HEAD'?undefined:bytes);
      }
      const name=url.split('?')[0];
      const asset=webAssets.get(name);
      if(!asset)reject(404,'ASSET','未找到页面。');
      let bytes=name==='/'?assets.html:await fs.promises.readFile(path.join(__dirname,'..','dist',asset[0]));
      if(name==='/')bytes=Buffer.from(runtime.html(bytes).toString('utf8').replace('<head>','<head><meta name="jiepai-hub" content="authenticated">'));
      res.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8','Content-Length':bytes.length}).end(req.method==='HEAD'?undefined:bytes);
    }catch(e){respond(res,e.expose?e.status:500,{error:e.expose?e.code:'HUB',message:e.expose?e.message:'主控处理失败。'});}
  });
  server.maxConnections=160;
  server.on('upgrade',(req,socket,head)=>{
    try{
      auth.check(req);
      if(req.url!=='/node/v1'){
        const s=auth.get(req);
        auth.attach(s,socket);
        active.set(req,s);
      }
      runtime.upgrade(req,socket,head);
    }catch{socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');}
  });
  server.on('listening',runtime.start);
  const close=server.close.bind(server);
  server.close=fn=>{auth.close();runtime.disconnect();store?.network?.close();return close(fn);};
  server.on('close',runtime.close);
  return {server,runtime,listen:()=>server.listen(cfg.port,cfg.bind)};
}
if(require.main===module){
  const [action,file,...args]=process.argv.slice(2);
  try{
    if(action==='init'){
      const created=initialize(path.resolve(file),...args);
      console.log('已生成配置与私有访问文件。请按部署说明核对访问权限。',created);
    }else if(action==='start'){
      const cfg=JSON.parse(privateFile(path.resolve(file),true));
      const controller=createHub(cfg);
      controller.server.on('error',()=>{console.error('无法在指定地址启动主控。');controller.server.close();process.exitCode=1;});
      controller.listen().once('listening',()=>{
        if(!controller.runtime.health().ready){console.error('打开主控失败。',controller.runtime.health().code);controller.server.close();process.exitCode=1;}
        else console.log('自托管主控已启动',cfg.origin);
      });
      const stop=()=>{controller.server.close();controller.server.closeIdleConnections();};
      process.once('SIGINT',stop);process.once('SIGTERM',stop);
    }else throw Error('需要 init 或 start');
  }catch(e){console.error(e.expose?e.message:'主控配置无效或无法读取。请核对独立目录、证书与密钥权限。');process.exitCode=1;}
}
module.exports={createHub,initialize,validate,address,privateFile};
