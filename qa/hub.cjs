'use strict';
const fs=require('node:fs'),path=require('node:path'),https=require('node:https'),net=require('node:net');
const {once}=require('node:events');
const {execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
const {tmp,clean,env}=require('./lab.cjs');
const {initialize,createHub}=require('../agent/hub.cjs');
const N=require('../agent/node-worker.cjs'),W=require('../agent/node-wire.cjs');
const {WebSocket}=require('ws');
const pause=ms=>new Promise(done=>setTimeout(done,ms));
async function until(fn,timeout=9500,message='未达条件'){
  const until=Date.now()+timeout;
  do{const result=await fn();if(result)return result;await pause(70);}while(Date.now()<until);
  throw Error(message);
}
async function port(){
  const server=net.createServer();
  server.listen(0,'127.0.0.1');await once(server,'listening');const n=server.address().port;
  const closed=once(server,'close');server.close();await closed;assert.notEqual(n,17641);return n;
}
function certificate(dir){
  const cert=path.join(dir,'demo.pem'),key=path.join(dir,'demo.key');
  fs.writeFileSync(path.join(dir,'demo.cnf'),'[req]\ndistinguished_name=demo\n[demo]\n',{flag:'wx'});
  execFileSync('openssl',['req','-x509','-config','demo.cnf','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-noenc',
    '-keyout','demo.key','-out','demo.pem','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-days','2'],
    {cwd:dir,windowsHide:true,stdio:'pipe',timeout:10000});
  fs.chmodSync(key,0o600);
  return {cert,key,ca:fs.readFileSync(cert)};
}
function client(origin,ca,secret){
  let cookie='',nonce='';
  function raw(route,{method='GET',body,headers={},host,localAddress}={}){
    return new Promise((resolve,reject)=>{
      const req=https.request(origin+route,{ca,agent:false,method,localAddress,timeout:8000,
        headers:{origin,...(cookie?{cookie}:{}),...(host?{host}:{}),...headers}},res=>{
        const data=[];
        res.on('data',b=>data.push(b));
        res.once('error',reject);
        res.once('end',()=>{
          const text=Buffer.concat(data).toString('utf8'),json=res.headers['content-type']?.startsWith('application/json');
          resolve({text,body:json?JSON.parse(text):null,code:res.statusCode,headers:res.headers});
        });
      });
      req.on('timeout',()=>req.destroy(Error('test timeout')));req.on('error',reject);
      req.end(body===undefined?undefined:JSON.stringify(body));
    });
  }
  async function auth(route,b,expect=200,opt={}){
    const out=await raw('/hub/'+route,{method:b===undefined?'GET':'POST',body:b,headers:{'content-type':'application/json','x-jiepai-auth':'1',...opt}});
    assert.equal(out.code,expect,route+' '+out.code);
    return out;
  }
  async function login(){
    const data=await auth('login',{secret});
    cookie=data.headers['set-cookie'][0].split(';')[0];
    const page=await raw('/');
    assert.match(page.text,/jiepai-hub/);
    nonce=page.text.match(/name="jiepai-runtime" content="([^"]+)"/)[1];assert.ok(nonce.length===64);
    return data;
  }
  async function call(route,b,status=200,options={}){
    const resp=await raw('/api/agent'+route,{method:b===undefined?'GET':'POST',body:b,
      headers:{'x-jiepai-client':nonce,'content-type':'application/json','x-jiepai-owner':randomUUID(),...options.headers}});
    assert.ok([status].flat().includes(resp.code),route+' '+resp.code+' / '+status+' '+resp.body?.message);return resp.body;
  }
  return {raw,login,auth,call,cookie:()=>cookie};
}
async function labHub(t,options={}){
  const home=tmp(),links=new Set(),tls=certificate(home),origin='https://127.0.0.1:'+await port();
  const h=initialize(path.join(home,'admin'),origin,tls.cert,tls.key);
  const cfg=JSON.parse(fs.readFileSync(h.config)),secret=fs.readFileSync(h.access,'utf8').trim();
  if(options.dispatch)cfg.dispatch=true;
  const users=()=>client(origin,tls.ca,secret),api=users();
  const s={instance:randomUUID(),generation:randomUUID(),projectId:'p'},query='?'+new URLSearchParams(s);
  let hub,storage;
  async function start(){
    hub=createHub(cfg,{env,...options,onStore:s=>{storage=s;}});
    hub.listen();await once(hub.server,'listening');
    assert.ok(hub.runtime.health().ready,JSON.stringify(hub.runtime.health()));
  }
  async function stop(){
    if(!hub.server.listening)return;
    const end=once(hub.server,'close');hub.server.close();hub.server.closeAllConnections();await end;
  }
  const hold=resource=>{links.add(resource);return resource;};
  t.after(async()=>{for(const w of [...links].reverse())await w.close();try{await stop();}finally{clean(home);}});
  await start();
  const another=users;
  const post=(route,body={},...args)=>api.call(route,{...s,...body},...args);
  const get=(route='/nodes',fields={},...args)=>api.call(route+query+'&'+new URLSearchParams(fields),undefined,...args);
  const invite=()=>post('/nodes/invite',{minutes:2,confirmed:true});
  const node=async id=>(await get()).items.find(r=>r.id===id);
  const act=(n,action,more={},status=200)=>post('/nodes/decision',{node:n.id,action,revision:n.revision,fingerprint:n.fingerprint,confirmed:true,...more},status);
  function prepare(label='隔离终端',extra={}){
    const dir=path.join(home,'device-'+randomUUID());
    const setup=N.provision(dir,origin,tls.cert,label);
    const opt=N.readOptions(setup.config);
    Object.assign(opt.cfg,extra);
    fs.mkdirSync(opt.cfg.state,{mode:0o700});
    return {dir,...setup,...opt};
  }
  function attach(device,code='',extra={}){
    const link=N.connect({...device,code,...extra});
    links.add(link);return link;
  }
  async function add(device=prepare(),extra={}){
    const {code}=await invite();
    const link=attach(device,code,extra);
    await until(()=>node(device.id));
    const reg=await node(device.id);assert.ok(reg.canApprove);
    await act(reg,'approve');
    const current=await until(async()=>{const n=await node(device.id);return n?.live&&n;});
    return {device,reg,link,current};
  }
  return {home,hold,tls,cfg,origin,secret,another,post,get,act,invite,node,prepare,attach,add,start,stop,hub:()=>hub,store:()=>storage,...api,s,query};
}
async function rawNode(a,respond,options={}){
  const ws=new WebSocket(a.origin.replace('https:','wss:')+'/node/v1',{ca:a.tls.ca,handshakeTimeout:4000,...options});
  const [first]=await once(ws,'message');
  const hello=JSON.parse(first);
  ws.send(JSON.stringify(respond(hello)));
  const [second]=await once(ws,'message');
  return {hello,result:JSON.parse(second),ws};
}
module.exports={pause,until,port,certificate,client,labHub,rawNode};
