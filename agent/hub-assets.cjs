'use strict';
// Only immutable, allowlisted scripts and styles are compressed. Never include the
// authenticated HTML, runtime nonce, API result, session data or console traffic.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const {createHash}=require('node:crypto');
function prepare(list){
  const root=path.join(__dirname,'../dist');
  const read=name=>{
    const entry=list.get('/'+name);
    if(!entry||entry[0]!==name||!/^[\w-]+\.(?:js|css)$/.test(name))throw Error('Not a public script or style');
    return fs.readFileSync(path.join(root,name),'utf8');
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
module.exports={prepare};
