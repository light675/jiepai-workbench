'use strict';
const path=require('node:path'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {names,controlMode}=require('./records.cjs');
const {ensure,integer,object,reject,uuid,choice,string}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {project,owner}=require('./actors.cjs');
const {push}=require('./stream.cjs');
const files=require('./engineering-files.cjs'),git=require('./git-workspace.cjs'),permits=require('./engineering-permit.cjs');
const {folder}=require('./workbox.cjs');
const working=(db,key,actor)=>{
  if(controlMode(db,key)!=='open'||db.prepare("SELECT 1 FROM project_guards WHERE owner=? AND source=? AND mode='stopped'").get(actor.owner,actor.source))
    reject(409,'PAUSED','停止或暂停期间不可开启工程作业。');
};
const identity=s=>hash(stable([s.identity,s.key,s.kind,s.code,s.assets]));
function baseline(cfg,s){
  folder(s.root);
  const manifest=files.manifest(s.root,s);
  const g=git.probe(cfg,s);
  const digest=hash(stable([identity(s),manifest.digest,g?.commit||'',g?.branch||'',g?.tracked||[]]));
  return {manifest,git:g,digest,topology:identity(s)};
}
function createEngineering(store,file){
  const {db}=store;
  function config(){return permits.read(file,store.folder);}
  function grant(key){
    const cfg=config();
    const g=db.prepare('SELECT id FROM engineering_grants WHERE scope=? AND digest=? AND revoked IS NULL AND deadline>?').get(key,cfg.digest,Date.now());
    if(!g)reject(403,'ENGINE_GRANT','请在本项目确认节点签发的当前工程授权。');
    return cfg;
  }
  function sources(key){
    return db.prepare('SELECT id,source_key AS key,identity,label,kind,is_primary AS main,created_at AS created FROM engineering_sources WHERE scope=? ORDER BY is_primary DESC,created_at').all(key);
  }
  function lookup(key,id){
    const row=sources(key).find(x=>x.id===uuid(id));
    if(!row)reject(404,'SOURCE','工程不在本项目的授权范围内。');
    return row;
  }
  function authorized(key,id,right){
    const row=lookup(key,id),cfg=grant(key),s=cfg.sources.find(s=>identity(s)===row.identity);
    if(!s)reject(403,'SOURCE_CHANGED','该来源已不在授权清单，操作已停止。');
    if(right)permits.required(s,right);
    return {cfg,s,row};
  }
  function list(actor,key){
    owner(actor);
    const rows=sources(key);
    const result={configured:!!file,authorized:false,items:rows.map(({identity,...item})=>item),choices:[]};
    if(!file)return result;
    try{
      const cfg=grant(key);
      const choices=cfg.sources.map(s=>{
        const row=rows.find(x=>x.identity===identity(s));
        return {id:row?.id||'',key:s.key,label:s.label,root:s.root,kind:s.kind,allow:s.allow,files:s.files,code:s.code,assets:s.assets};
      });
      return {...result,authorized:true,expiresAt:cfg.expiresAt,ocr:!!cfg.ocr,reviewer:cfg.reviewer?.model||null,tests:cfg.tests.map(x=>({key:x.key,label:x.label})),choices};
    }catch(e){return {...result,reason:e.expose?e.message:'授权暂不可用。'};}
  }
  function activate(req,key){
    const {body,actor}=req;owner(actor);object(body,[...names,'code']);
    const cfg=config(),proof=hash(string(body.code,48));
    if(proof!==cfg.codeHash)reject(403,'ENGINE_GRANT','工程授权码无效。');
    store.write(()=>{
      const prior=db.prepare('SELECT * FROM engineering_grants WHERE proof=?').get(proof);
      if(prior){
        if(prior.scope!==key||prior.digest!==cfg.digest||prior.revoked)reject(403,'CONSUMED','该授权码已使用或撤销。');
        return;
      }
      const id=randomUUID();
      db.prepare('INSERT INTO engineering_grants VALUES(?,?,?,?,?,NULL,?)').run(id,key,cfg.digest,proof,cfg.expiresAt,Date.now());
      push(db,key,'engineering',id,{action:'grant'});
    });
    return list(actor,key);
  }
  function preview(key,source){
    const cfg=grant(key),s=cfg.sources.find(x=>x.key===string(source));
    if(!s)reject(403,'SOURCE','未授权该工程。');
    const create=!files.entry(s.root);
    if(create)ensure(s.create,'目录已不存在，未允许重建。');
    if(create&&sources(key).some(x=>x.identity===identity(s)))reject(409,'SOURCE_MISSING','已绑定目录丢失，禁止自动重建。');
    const base=create?null:baseline(cfg,s),inventory=create?null:files.inventory(s.root);
    const info={key:s.key,root:s.root,kind:s.kind,label:s.label,rights:s.allow,code:s.code,assets:s.assets,create,base,inventory,
      locks:s.files.filter(n=>db.prepare('SELECT 1 FROM engineering_locks WHERE location=?').get(location(s,n)))};
    const proof=hash(stable([key,cfg.digest,info]));
    return {cfg,s,view:{...info,proof}};
  }
  function bind(req,key){
    const {body,actor}=req;owner(actor);working(db,key,actor);
    object(body,[...names,'key','proof','confirmed','create','init','primary']);
    const {cfg,s,view}=preview(key,body.key);
    ensure(body.confirmed===true);
    if(view.proof!==body.proof||!!body.create!==view.create)reject(409,'BASE_CHANGED','目录或授权发生变化，请重新检查。');
    if(view.create){
      if(s.kind!=='snapshot')ensure(body.init===true,'新建 Git 工程必须单独确认初始化。');
      folder(path.dirname(s.root));fs.mkdirSync(s.root,{mode:0o700});
      if(s.kind!=='snapshot')git.init(cfg,s);
    }else ensure(!body.init,'现有目录不会初始化。');
    const initial=baseline(cfg,s);
    return store.write(()=>{
      const list=sources(key),row=list.find(x=>x.identity===identity(s));
      const id=row?.id||randomUUID(),primary=!!body.primary||!list.length;
      if(primary)db.prepare('UPDATE engineering_sources SET is_primary=0 WHERE scope=?').run(key);
      if(!row)db.prepare('INSERT INTO engineering_sources VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id,key,s.key,identity(s),s.label,s.kind,Number(primary),stable(initial),Date.now());
      else if(primary)db.prepare('UPDATE engineering_sources SET is_primary=1 WHERE id=?').run(id);
      push(db,key,'source',id,{primary});return {id,primary:primary||!!row?.main,base:initial};
    });
  }
  function selectLocal(key,root,files,write){
    if(!write.length||!sources(key).length)return null;
    const cfg=grant(key),s=cfg.sources.find(s=>s.identity===permits.identity(root));
    const row=s&&sources(key).find(x=>x.identity===identity(s));
    if(!row)reject(403,'NO_ENGINE_SOURCE','该项目已启用工程交付，本机修改必须关联已绑定来源。');
    permits.required(s,'propose');
    if(!files.every(n=>s.files.includes(n))||!write.every(n=>s.files.includes(n)))
      reject(403,'OUTSIDE_SOURCE','本机输入或写入越出工程授权范围。');
    const base=baseline(cfg,s);
    if(base.git?.dirty.some(x=>write.includes(x.name)&&s.code.includes(x.name)))
      reject(409,'DIRTY','目标文件有未提交内容，请先保护并通过工程面板确认是否纳入。');
    return {source:row.id,kind:s.kind,baseline:base.digest,branch:base.git?.branch||'',commit:base.git?.commit||''};
  }
  function route(req,path){
    const {key,fields}=project(req),actor=req.actor;
    if(path==='/sources'&&req.method==='GET')return list(actor,key);
    if(path.startsWith('/sources/')&&req.method==='POST'){
      owner(actor);
      if(path==='/sources/activate')return activate(req,key);
      if(path==='/sources/revoke'){
        object(fields,names);
        store.reviewer?.cancel(key);
        return store.write(()=>{
          db.prepare('UPDATE engineering_grants SET revoked=? WHERE scope=? AND revoked IS NULL').run(Date.now(),key);
          push(db,key,'engineering','',{action:'revoke'});return {revoked:true};
        });
      }
      if(path==='/sources/preview'){
        object(fields,[...names,'key']);return preview(key,fields.key).view;
      }
      if(path==='/sources/bind')return bind(req,key);
      if(path==='/sources/primary'){
        object(fields,[...names,'id']);authorized(key,fields.id);
        return store.write(()=>{
          db.prepare('UPDATE engineering_sources SET is_primary=0 WHERE scope=?').run(key);
          db.prepare('UPDATE engineering_sources SET is_primary=1 WHERE id=?').run(fields.id);
          push(db,key,'source',fields.id,{primary:true});return {primary:fields.id};
        });
      }
    }
    if(/^\/(?:delivery|versions|restorations)(\/|$)/.test(path))return require('./delivery.cjs').route(req,key,path,fields);
    if(path.startsWith('/external-review'))return require('./code-review.cjs').route(req,key,path,fields);
    if(path.startsWith('/assurance'))return require('./assurance.cjs').route(req,key,path,fields);
    if(path.startsWith('/changes'))return require('./changesets.cjs').route(req,key,path,fields);
    reject(404,'ENGINEERING','无此工程操作。');
  }
  return {route,authorized,selectLocal,lookup,grant,sources};
}
function location(s,name){return hash(stable([s.identity,name.toLowerCase()]));}
module.exports={createEngineering,baseline,identity,location,working};
