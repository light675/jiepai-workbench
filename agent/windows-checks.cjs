'use strict';
// One signed result for one revision of one hosted task. This API accepts no application,
// arguments, destination, paths, forwarded ports, project text or operating-system commands.
const http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {object,ensure,string,integer,uuid,reject}=require('./contracts.cts');
const {names}=require('./records.cjs'),W=require('./node-wire.cjs'),H=require('./hosted.cjs');
const used=new WeakSet();
const protocol='jiepai/windows-smoke/1';
function policy(file){
  if(!file)return null;
  try{
    const stat=fs.lstatSync(file);
    if(!path.isAbsolute(file)||!stat.isFile()||stat.nlink!==1||stat.size>4096||
        (process.platform!=='win32'&&(stat.mode&0o022)!==0))return null;
    const p=JSON.parse(fs.readFileSync(file,'utf8'));
    object(p,['device','fingerprint','program','expires']);
    uuid(p.device);W.checksum(p.fingerprint);W.checksum(p.program);
    return integer(p.expires)>Date.now()?p:null;
  }catch{return null;}
}
function context(f){
  return W.digest(JSON.stringify([protocol,f.instance,f.generation,f.projectId,f.hostId,f.expectedRevision,f.digest,
    f.taskId,f.device,f.program,f.requestId]));
}
function mac(secret,binding,challenge){
  return crypto.createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify([protocol,binding,challenge])).digest('hex');
}
function transcript(binding,challenge,r){
  return Buffer.from(JSON.stringify([protocol,binding,challenge,r.passed,r.checks,r.elapsed]));
}
function verify(publicKey,binding,challenge,r){
  object(r,['passed','checks','elapsed','signature']);
  ensure(typeof r.passed==='boolean'&&r.checks===(r.passed?6:0));
  integer(r.elapsed,0,15000);
  ensure(/^[A-Za-z0-9+/]{86}==$/.test(string(r.signature,88)));
  const statement=transcript(binding,challenge,r);
  ensure(crypto.verify(null,statement,W.publicKey(publicKey),Buffer.from(r.signature,'base64')));
  return {passed:r.passed,checks:r.checks,elapsed:r.elapsed,signature:r.signature,binding,challenge,proof:W.digest(statement)};
}
function requestTest(data){
  return new Promise((resolve,reject)=>{
    const request=http.request({host:'127.0.0.1',port:17648,path:'/v1/smoke',method:'POST',agent:false,
      maxHeaderSize:2048,headers:{'Content-Type':'application/json','Connection':'close'}},async response=>{
      try{
        if(response.statusCode!==200||response.headers['content-type']!=='application/json')throw Error('DENIED');
        const parts=[];let size=0;
        for await(const b of response){if((size+=b.length)>2048)throw Error('REPLY');parts.push(b);}
        resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));
      }catch{response.destroy();reject(Error('REPLY'));}
    });
    const timer=setTimeout(()=>request.destroy(Error('TIMEOUT')),17000).unref();
    request.on('error',reject);request.on('close',()=>clearTimeout(timer));
    request.end(JSON.stringify(data));
  });
}
function inspect(req,key,settings,network,session){
  const f=req.body,p=policy(settings.windowsPolicy);
  if(!p||settings.dispatch!==true||!settings.active(req.session)||p.device!==f.device||p.program!==f.program)
    reject(403,'WINDOWS_POLICY','当前设备或样例未获授权，或授权已过期。');
  if(!session||session.at<Date.now()-network.lifetime||session.ws.readyState!==1)
    reject(409,'WINDOWS_OFFLINE','Windows 测试端离线。');
  const node=network.assertCurrent(session);
  if(node.os!=='win32'||node.fingerprint!==p.fingerprint||W.fingerprint(node.public_key)!==p.fingerprint||
    W.digest(node.capabilities)!==node.digest||JSON.parse(node.capabilities).expires<=Date.now())
    reject(403,'WINDOWS_ID','Windows 设备身份或许可已变化。');
  const h=H.match(req.store.db,key,f);
  if(!H.revision(req.store.db,h).project.tasks.some(t=>t.id===f.taskId))
    reject(409,'WINDOWS_TASK','请重新选择当前托管项目的任务。');
  return node;
}
async function route(req,key,settings,network){
  const {store,actor,body:f}=req,{db}=store;
  if(req.method==='GET'){
    const p=policy(settings.windowsPolicy);
    const rows=db.prepare("SELECT ts,kind,entry FROM node_audit WHERE scope=? AND kind IN ('windows-request','windows-result','windows-failed') ORDER BY seq DESC LIMIT 100").all(key);
    return {enabled:!!p&&settings.dispatch===true,device:p?.device,program:p?.program,expires:p?.expires,
      history:rows.map(r=>({at:r.ts,kind:r.kind,...JSON.parse(r.entry)}))};
  }
  object(f,[...names,'hostId','expectedRevision','digest','taskId','device','requestId','program','confirmed','permit']);
  ensure(req.method==='POST'&&f.confirmed===true);
  uuid(f.device);uuid(f.requestId);W.checksum(f.permit);W.checksum(f.program);string(f.taskId);
  const session=network.clients.get(f.device);
  const node=inspect(req,key,settings,network,session);
  if(used.has(store))reject(409,'WINDOWS_BUSY','已有一次 Windows 测试正在核对。');
  const record={requestId:f.requestId,device:f.device,hostId:f.hostId,revision:f.expectedRevision,digest:f.digest,
    taskId:f.taskId,program:f.program,fingerprint:node.fingerprint};
  const audit=(kind,detail={})=>network.audit(db,actor,key,f.device,'windows-'+kind,{...record,...detail},'device');
  store.write(()=>{
    if(db.prepare("SELECT 1 FROM node_audit WHERE kind='windows-request' AND json_extract(entry,'$.requestId')=?").get(f.requestId))
      reject(409,'WINDOWS_REPLAY','该次测试已有记录，请核对后再决定是否重新测试。');
    audit('request');
  });
  used.add(store);
  try{
    const binding=context(f),challenge=W.random();
    const response=await requestTest({binding,challenge,mac:mac(f.permit,binding,challenge)});
    const result=verify(node.public_key,binding,challenge,response);
    return store.write(()=>{
      inspect(req,key,settings,network,session);
      audit('result',result);
      return {...record,...result};
    });
  }catch{
    if(db.isOpen)store.write(()=>audit('failed'));
    reject(409,'WINDOWS_UNVERIFIED','无法验证本次测试或项目已变化。没有修改任务状态，请核对设备记录。');
  }finally{used.delete(store);}
}
module.exports={route,policy,context,mac,transcript,verify};
