'use strict';
const {randomUUID,randomBytes,createPrivateKey,createPublicKey,generateKeyPairSync,sign,verify,createHash}=require('node:crypto');
const {stable}=require('../dist/project-access.js');
const {ensure,object,choice,string,integer,uuid,noCredentials}=require('./contracts.cts');
const protocol='jiepai-node-v1';
const digest=x=>createHash('sha256').update(x).digest('hex');
// Only these public codes may cross the link. Raw CLI or upstream errors can
// contain headers, paths or credentials and stay on the executor.
const catalogWarning=value=>['UPSTREAM_UNAVAILABLE','UPSTREAM_AUTH','UPSTREAM_EMPTY','UPSTREAM_PARTIAL','UPSTREAM_FORMAT'].includes(value)?value:undefined;
const catalogDigest=adapter=>digest(stable(adapter));
const random=()=>randomBytes(32).toString('hex');
const fingerprint=s=>digest(Buffer.from(s,'base64'));
function publicKey(s){
  ensure(typeof s==='string'&&/^[a-zA-Z0-9+/]{59}=$/.test(s),'无法识别设备公钥。');
  const key=createPublicKey({key:Buffer.from(s,'base64'),format:'der',type:'spki'});
  ensure(key.asymmetricKeyType==='ed25519'&&key.export({type:'spki',format:'der'}).toString('base64')===s);
  return key;
}
function identity(id=randomUUID()){
  const pair=generateKeyPairSync('ed25519');
  return {id:uuid(id),publicKey:pair.publicKey.export({type:'spki',format:'der'}).toString('base64'),
    secret:pair.privateKey.export({type:'pkcs8',format:'pem'})};
}
function challenge(origin){
  return {type:'challenge',nonce:random(),session:randomUUID(),protocol,origin};
}
const content=(purpose,hello,body)=>Buffer.from(stable({purpose,hello,body}));
const signature=(key,data)=>sign(null,data,createPrivateKey(key)).toString('base64');
function signatureValid(key,data,value){
  ensure(/^[A-Za-z0-9+/]{86}==$/.test(string(value,90)));
  return verify(null,data,publicKey(key),Buffer.from(value,'base64'));
}
function authentication(keys,hello,info,code='',rotation=null){
  const body={node:keys.id,publicKey:keys.publicKey,info,rotation:rotation?.publicKey||null,pair:code?digest(code):null};
  const data=content('device-session',hello,body);
  return {type:'authenticate',body,code,signature:signature(keys.secret,data),next:rotation?signature(rotation.secret,data):null};
}
function readAuth(msg,hello){
  object(msg,['type','code','body','signature','next']);
  ensure(msg.type==='authenticate');string(msg.code,90,true);
  const b=msg.body;
  object(b,['node','publicKey','info','rotation','pair']);
  uuid(b.node);ensure(b.pair===(msg.code?digest(msg.code):null));
  const data=content('device-session',hello,b);
  ensure(signatureValid(b.publicKey,data,msg.signature));
  if(b.rotation)ensure(!msg.code&&b.rotation!==b.publicKey&&signatureValid(b.rotation,data,msg.next));
  else ensure(b.rotation===null&&msg.next===null);
  return b;
}
function identifier(v){
  ensure(/^[a-zA-Z][\w.-]{0,46}$/.test(string(v,48))&&!['constructor','prototype'].includes(v),'标识须为英文、数字、点或连字符。');return v;
}
function label(v,max=72){
  const s=string(v,max).trim();
  ensure(/^[\p{L}\p{N}_ .·()+-]+$/u.test(s),'只填写名称，不填写凭据或路径。');return s;
}
function checksum(v){ensure(typeof v==='string'&&/^[a-f0-9]{64}$/.test(v));return v;}
function list(items,fn,limit=32){
  ensure(Array.isArray(items)&&items.length<=limit);
  const result=items.map(fn);
  ensure(new Set(result.map(v=>typeof v==='string'?v:v.id)).size===items.length,'标识重复。');
  return result;
}
function capabilities(input){
  const roles=require('./role-models.cjs');
  object(input,['name','os','arch','version','roots','adapters','policy','parallel','terminal','expires']);
  noCredentials(input);
  const roots=list(input.roots,x=>{
    object(x,['id','label','modes','entries','bytes','digest','actions','files','write','manifest']);
    const {pathName}=require('./workbox.cjs');
    const files=list(x.files,pathName,48),write=list(x.write,v=>choice(v,files),48);
    ensure(files.length&&new Set(files.map(n=>n.toLowerCase())).size===files.length);
    const manifest=require('./node-packet.cjs').manifest(x.manifest);
    ensure(!manifest.length||manifest.length===files.length&&manifest.every(f=>files.includes(f.name))&&digest(stable(manifest))===x.digest);
    return {id:identifier(x.id),label:label(x.label),modes:list(x.modes,v=>choice(v,['sync','fixed'])),
      entries:integer(x.entries,0,5000),bytes:integer(x.bytes,0,536870912),digest:checksum(x.digest),actions:list(x.actions,identifier),
      files,write,manifest};
  });
  const adapters=list(input.adapters,x=>{
    object(x,['id','name','type','version','status','model','terms','quota','timeout','write','grade','catalog']);
    const type=choice(x.type,['check','opencode','codex','agy','inventory']);
    const out={id:identifier(x.id),name:label(x.name),type,
      version:label(x.version,40),status:choice(x.status,['connected','unavailable','tested','configured']),
      timeout:integer(x.timeout,1,3600),write:x.write,grade:choice(x.grade,['C','B','A','S'])};
    ensure(typeof x.write==='boolean');
    if(!roles.catalogRole(x))ensure(x.catalog===undefined);
    if(type==='agy')ensure(roles.subscription(x));
    if(['opencode','codex','agy'].includes(type)){
      if(roles.catalogRole(x)){
        if(roles.subscription(x))ensure(!x.write);
        out.catalog=list(x.catalog,roles.dynamic(x)?roles.identifier:v=>roles.subscriptionId(x,v),8192);
        ensure(Buffer.byteLength(JSON.stringify(out.catalog))<=512*1024);
        ensure(!['connected','tested'].includes(out.status)||out.catalog.length);
        out.model=roles.marker;out.terms=x.terms;
      }else{
        ensure(/^[a-zA-Z0-9._:/+-]{1,110}$/.test(string(x.model,110)));
        out.model=x.model;out.terms=choice(x.terms,['subscription','local','free']);
      }
      object(x.quota,['provider','alias']);out.quota={provider:label(x.quota.provider,60),alias:label(x.quota.alias,60)};
    }
    return out;
  });
  ensure(roots.every(r=>r.actions.every(id=>adapters.some(a=>a.id===id&&!roles.subscription(a)))),
    '订阅选模只供角色对话，不能加入工程文件操作。');
  return {name:label(input.name),os:choice(input.os,['win32','linux','darwin']),arch:label(input.arch,28),version:label(input.version,40),
    policy:checksum(input.policy),roots,adapters,expires:integer(input.expires),parallel:integer(input.parallel,1,12),
    terminal:choice(input.terminal,['disabled','available'])};
}
function snapshot(x){
  object(x,['load','freeMB','diskMB','running','terminal','since','power']);
  const meter=(n,m)=>n===null?null:integer(n,0,m);
  const running=list(x.running,v=>{
    object(v,['id','state','pid','seq']);
    return {id:uuid(v.id),state:choice(v.state,['preparing','running','stopping','uncertain','paused']),pid:meter(v.pid,2147483647),seq:integer(v.seq)};
  },96);
  return {load:meter(x.load,100),freeMB:meter(x.freeMB,1e11),diskMB:meter(x.diskMB,1e11),running,
    power:require('./device-power.cjs').parse(x.power),
    terminal:choice(x.terminal,['disabled','offline','opening','online','stopping','failed']),since:integer(x.since)};
}
module.exports={protocol,digest,catalogWarning,catalogDigest,random,fingerprint,publicKey,identity,challenge,authentication,readAuth,identifier,label,checksum,list,capabilities,snapshot};
