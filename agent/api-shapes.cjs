'use strict';
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {stable}=require('../dist/project-access.js');
const {object,ensure,choice,integer,uuid,string,reject,noCredentials}=require('./contracts.cts');
const {owner,project,role}=require('./actors.cjs');
const {state}=require('./teams.cjs');
const {hash}=require('./database.cjs');
const {names}=require('./records.cjs');
const {journal}=require('./journal.cjs');
const methods=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'];
const tool=Object.freeze({name:'Reverse API Engineer',version:'0.19.0',method:'reverse_api.traffic.observe',license:'MIT',
  source:'https://pypi.org/project/reverse-api-engineer/0.19.0/',network:false,write:false});
const restricted=/token|auth|passw|bearer|secret|key|cookie|session|credential|private|email|phone|address|avatar|password|signature|^ip$|^constructor$|^prototype$/i;
const broken=()=>reject(409,'RAE_SCOPE','授权已变化、过期或撤回，请重新核对。');
const offline=()=>reject(503,'RAE_UNAVAILABLE','离线分析不可用。请核对 Python、两个指定版本的安装包、摘要与执行权限。');
function rules(db,key,input){
  object(input,['origin','routes','fields','people']);noCredentials(input);
  const {origin,routes,fields,people}=input;
  let site;
  try{site=new URL(string(origin,190));}catch{reject(400,'ORIGIN','请输入自有或获准的单一来源。');}
  ensure(site.origin===origin&&['https:','http:'].includes(site.protocol)&&
    (site.protocol==='https:'||['127.0.0.1','localhost','[::1]'].includes(site.hostname)),'仅接受准确的 HTTPS 来源或本机回环地址，不带路径和查询。');
  ensure(Array.isArray(routes)&&routes.length>0&&routes.length<=24,'请列出 1 至 24 个授权端点。');
  const seen=new Set();
  for(const r of routes){
    object(r,['verb','path']);choice(r.verb,methods);
    ensure(/^(?:\/[a-zA-Z][a-zA-Z0-9_-]{0,35}){1,8}$/.test(string(r.path,140))&&!restricted.test(r.path),
      '路径仅限静态英文名称。请去掉标识、参数、账号信息与通配符。');
    ensure(!seen.has(r.verb+' '+r.path),'请去掉重复端点。');seen.add(r.verb+' '+r.path);
  }
  ensure(Array.isArray(fields)&&fields.length<=24&&new Set(fields).size===fields.length,'最多允许 24 个不重复的字段。');
  for(const name of fields)ensure(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(string(name,32))&&!restricted.test(name),'只允许非敏感的业务字段名。');
  ensure(Array.isArray(people)&&people.length<=64&&new Set(people).size===people.length);
  for(const id of people)role(db,key,id);
  return {origin,routes,fields,people};
}
function config(db,key){
  const row=db.prepare('SELECT * FROM api_observation_grants WHERE scope=?').get(key),team=state(db,key);
  if(!row)return {revision:0,active:false,enabled:false,teamRevision:team.revision};
  if(hash(row.rules)!==row.digest)broken();
  return {revision:row.revision,active:!!row.enabled&&row.expires>Date.now()&&row.team_revision===team.revision,enabled:!!row.enabled,
    expires:row.expires,teamRevision:row.team_revision,rules:JSON.parse(row.rules),digest:row.digest};
}
function authorize(req,key,revoke){
  const {store,actor,body:b}=req,{db}=store;
  owner(actor);object(b,[...names,'revision','confirmed',...(revoke?[]:['rules','expires'])]);
  ensure(b.confirmed===true);
  return store.write(()=>{
    const previous=config(db,key);
    if(previous.revision!==b.revision)broken();
    const now=Date.now(),r=previous.revision+1;
    if(revoke&&!previous.enabled)broken();
    const raw=stable(revoke?{}:rules(db,key,b.rules)),until=revoke?now:integer(b.expires,now+1000,now+86400000);
    db.prepare('INSERT OR REPLACE INTO api_observation_grants VALUES(?,?,?,?,?,?,?,?)')
      .run(key,r,state(db,key).revision,now,until,Number(!revoke),raw,hash(raw));
    journal(db,key,revoke?'api.revoked':'api.granted',String(r),actor,{revision:r,until,digest:hash(raw)});
    return config(db,key);
  });
}
function checkAccess(req,key,rev){
  const {actor,store:{db}}=req,a=config(db,key);
  if(!a.active||rev!==a.revision)broken();
  if(actor.member&&!a.rules.people.includes(actor.member))reject(403,'RAE_SEAT','该成员不在本次离线分析授权范围内。');
  return a;
}
function report(db,key,c,actor){
  const histories=db.prepare('SELECT * FROM api_observations WHERE scope=? ORDER BY rowid DESC LIMIT 12').all(key);
  return histories.filter(x=>!actor.member||x.revision===c.revision).map(x=>{
    if(hash(x.report)!==x.digest)reject(409,'REPORT','接口记录校验失败。');
    return {id:x.id,revision:x.revision,author:x.author,at:x.at,digest:x.digest,report:JSON.parse(x.report)};
  });
}
function inspect(req,key,final=false){
  const {body:b,actor}=req;
  object(b,[...names,'revision','rows',...(final?['requestId','confirmed','proof']:[])]);
  const a=checkAccess(req,key,b.revision),allow=a.rules;
  const pairs=v=>{
    ensure(Array.isArray(v)&&v.length<=allow.fields.length);
    const set=new Set();
    for(const entry of v){
      ensure(Array.isArray(entry)&&entry.length===2);
      const id=integer(entry[0],0,allow.fields.length-1);
      ensure(!set.has(id));set.add(id);integer(entry[1],0,6);
    }
  };
  ensure(Array.isArray(b.rows)&&b.rows.length>0&&b.rows.length<=200,'每次只接收 1 至 200 条已过滤的样本。');
  for(const row of b.rows){
    ensure(Array.isArray(row)&&row.length===5);
    const r=allow.routes[integer(row[0],0,allow.routes.length-1)];
    ensure(row[1]===r.verb,'样本方法不在许可内。');
    integer(row[2],100,599);pairs(row[3]);pairs(row[4]);
  }
  const bytes=stable(b.rows);ensure(bytes.length<220000);
  const proof=hash(stable([key,actor.member||'user',a.revision,a.digest,bytes,tool.version]));
  return {a,bytes,proof};
}
function decode(a,result,rows){
  ensure(result?.version===tool.version&&/^\d+\.\d+\.\d+$/.test(result.python)&&Array.isArray(result.observations));
  const totals=new Map();
  for(const [i,,status] of rows)totals.set(i+':'+status,(totals.get(i+':'+status)||0)+1);
  const simplify=shape=>{
    if(!shape)return [];
    const out=[];
    for(const [alias,type] of Object.entries(shape.schema||{})){
      ensure(/^value_[a-x]$/.test(alias));
      const name=a.rules.fields[alias.charCodeAt(6)-97];ensure(name);
      const value=Array.isArray(type)?'array':typeof type==='object'?'object':type;
      ensure(typeof value==='string'&&value.split('|').every(x=>['null','boolean','integer','number','string','array','object'].includes(x)));
      out.push({name,type:value});
    }
    return out;
  };
  const observations=result.observations.map(r=>{
    ensure(/^https:\/\/sample\.invalid\/channel-[a-x]$/.test(r.url));
    const i=r.url.at(-1).charCodeAt(0)-97,route=a.rules.routes[i],id=i+':'+r.status;
    ensure(route?.verb===r.method&&totals.has(id)&&r.count===totals.get(id));totals.delete(id);
    return {...route,status:r.status,count:r.count,request:simplify(r.request_body),response:simplify(r.response_body)};
  });
  ensure(!totals.size&&!Object.keys(result.left_out||{}).length,'工具过滤了部分样本，本次不登记为完整结果。');
  return {tool,python:result.python,observations};
}

function create(store,env){
  const python=env.JIEPAI_RAE_PYTHON,folder=env.JIEPAI_RAE_WHEELS,db=store.db;
  const setup=!!(python&&folder&&path.isAbsolute(python)&&path.isAbsolute(folder));
  let live=true;
  const running=new Map();
  async function invoke(key,bytes){
    if(!setup||!live)offline();
    if(running.has(key)||running.size>=2)reject(409,'RAE_BUSY','正在分析，请稍后核对。');
    const env={};
    for(const name of ['SystemRoot','WINDIR','LANG'])if(process.env[name])env[name]=process.env[name];
    const child=spawn(python,['-I','-S','-B','-X','utf8',path.join(__dirname,'rae-bridge.py'),folder],{
      stdio:['pipe','pipe','ignore'],windowsHide:true,shell:false,cwd:__dirname,env,timeout:12000});
    running.set(key,child);
    try{
      return await new Promise((resolve,fail)=>{
        let text='';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data',s=>{text+=s;if(text.length>200000)child.kill();});
        child.once('error',fail);
        child.once('close',code=>{
          if(code||!live||code===null||text.length>200000)return fail(Error('adapter'));
          try{resolve(JSON.parse(text));}catch{fail(Error('malformed'));}
        });
        child.stdin.on('error',()=>{});
        child.stdin.end(bytes);
      });
    }catch{offline();}
    finally{running.delete(key);}
  }
  async function route(req,url){
    const {actor,body:b}=req,{key}=project(req);
    if(req.method==='GET'&&url==='/api-shapes'){
      const c=config(db,key);
      if(actor.member)checkAccess(req,key,c.revision);
      return {tool,configured:setup,config:c,items:report(db,key,c,actor)};
    }
    if(req.method==='POST'){
      if(['/api-shapes/grant','/api-shapes/revoke'].includes(url)){
        const c=authorize(req,key,url.endsWith('/revoke'));running.get(key)?.kill();return c;
      }
      if(url==='/api-shapes/probe'){
        owner(actor);object(b,names);
        const rows=[[0,'GET',200,[],[[0,1]]]],spec={rules:{routes:[{verb:'GET',path:'/sample'}],fields:['ok']}};
        const result=decode(spec,await invoke(key,JSON.stringify(rows)),rows);
        ensure(result.observations[0]?.response[0]?.type==='boolean');
        return {tool,python:result.python,verified:true};
      }
      if(url==='/api-shapes/preview'){
        const {proof}=inspect(req,key);return {proof,count:b.rows.length,tool};
      }
      if(url==='/api-shapes/analyze'){
        const {a,bytes,proof}=inspect(req,key,true);
        if(b.confirmed!==true||proof!==b.proof)broken();
        const requestId=uuid(b.requestId);
        const find=()=>{
          const r=db.prepare('SELECT id,proof FROM api_observations WHERE scope=? AND request_id=?').get(key,requestId);
          if(!r)return null;
          if(r.proof!==proof)broken();
          return {id:r.id,replayed:true};
        };
        const before=find();if(before)return before;
        const result=await invoke(key,bytes);
        if(!live)offline();
        return store.write(()=>{
          req.verifySeat?.();
          checkAccess(req,key,a.revision);
          const previous=find();if(previous)return previous;
          const payload=stable(decode(a,result,b.rows)),id=randomUUID(),at=Date.now();
          db.prepare('INSERT INTO api_observations VALUES(?,?,?,?,?,?,?,?,?)').run(id,key,requestId,proof,a.revision,
            actor.member||'user',at,payload,hash(payload));
          journal(db,key,'api.observed',id,actor,{revision:a.revision,count:b.rows.length,digest:hash(payload)});
          return {id,replayed:false};
        });
      }
    }
    reject(404,'NOT_FOUND','不存在此接口分析操作。');
  }
  return {route,close(){live=false;for(const child of running.values())child.kill();}};
}
module.exports={create};
