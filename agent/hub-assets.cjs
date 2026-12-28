'use strict';
// Only immutable, allowlisted scripts and styles are compressed. Never include the
// authenticated HTML, runtime nonce, API result, session data or console traffic.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const {createHash}=require('node:crypto');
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
function prepare(list){
  const root=path.join(__dirname,'../dist');
  const read=name=>{
    const entry=list.get('/'+name);
    if(!entry||entry[0]!==name||!/^[\w-]+\.(?:js|css)$/.test(name))throw Error('Not a public script or style');
    const asset=name==='xterm.js'||name==='xterm.css'?
      path.join(__dirname,'../node_modules/@xterm/xterm',name==='xterm.js'?'lib':'css',name):path.join(root,name);
    return fs.readFileSync(asset,'utf8');
  };
  const assets=new Map();
  function add(route,type,source){
    const bytes=Buffer.from(source);
    assets.set(route,{type,bytes,gzip:zlib.gzipSync(bytes)});
  }
  let html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const scripts=[],styles=[];
  html=html.replace(/<script defer src="([\w-]+\.js)"><\/script>/g,(_,name)=>{
    scripts.push(read(name));
    return scripts.length===1?'<script defer src="/hub/workspace.js"></script>':'';
  }).replace(/<link rel="stylesheet" href="([\w-]+\.css)">/g,(_,name)=>{
    styles.push(read(name));
    return styles.length===1?'<link rel="stylesheet" href="/hub/workspace.css">':'';
  });
  add('/hub/workspace.js','text/javascript',scripts.join('\n;\n'));
  add('/hub/workspace.css','text/css',styles.join('\n'));
  add('/data.js','text/javascript',read('data.js'));
  // The desktop compares the exact decoded response bodies, in protocol order.
  // Do not include the session-dependent HTML or the transport's gzip bytes.
  const digests=['/hub/workspace.js','/hub/workspace.css','/data.js'].map(route=>
    createHash('sha256').update(assets.get(route).bytes).digest('hex'));
  return {html:Buffer.from(html),digests,serve(req,res){
    const item=assets.get(req.url);
    if(!item)return false;
    const gzip=(req.headers['accept-encoding']||'').split(',').some(v=>/^\s*gzip\s*(?:;\s*q=(?:1(?:\.0{1,3})?|0\.(?:[1-9]\d{0,2}|0[1-9]\d?|00[1-9])))?\s*$/i.test(v));
    const data=gzip?item.gzip:item.bytes;
    res.setHeader('Vary','Accept-Encoding');
    if(gzip)res.setHeader('Content-Encoding','gzip');
    res.writeHead(200,{'Content-Type':item.type+'; charset=utf-8','Content-Length':data.length}).end(req.method==='HEAD'?undefined:data);
    return true;
  }};
}
module.exports={prepare,loginPage,loginScript};
