'use strict';
// The owner grants access to one previously selected directory. No browser- or
// model-supplied paths, shell strings or executable settings are accepted here.
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs'),{stable}=require('../dist/project-access.js');
const {ensure,object,reject}=require('./contracts.cts');
const {names}=require('./records.cjs'),F=require('./workbox.cjs');
const Import=require('./project-import.cjs'),T=require('./teams.cjs');
const managed='jiepai-managed',keyPattern=/^[0-9a-f]{64}$/;
const tag='work/grant/', jobTag='work/job/';
const denied=(why='工程授权已失效，请重新核对工程目录和当前工作端。')=>reject(409,'WORKSPACE',why);
const active=directive=>directive==='step'||directive==='continuous';
const validPart=s=>typeof s==='string'&&Import.label(s)&&!/[<>:"|?*]/.test(s)&&!/[.\s]$/.test(s);
function validateWork(w){
  object(w,['base','parts','identity','scope']);
  ensure(validPart(w.base)&&Array.isArray(w.parts)&&w.parts.length<=36&&w.parts.every(validPart));
  ensure(typeof w.identity==='string'&&/^\d{1,24}\/\d{1,24}$/.test(w.identity)&&typeof w.scope==='string'&&keyPattern.test(w.scope));
  if(w.base===managed)ensure(w.parts.length===1&&w.parts[0]===w.scope);
  return w;
}
function identity(dir){
  const st=fs.statSync(F.folder(dir),{bigint:true});
  return String(st.dev)+'/'+String(st.ino);
}
function root(){return F.folder(process.env.JIEPAI_CREW_ROOT||'/run/jiepai-work');}
function resolveWorker(work){
  try{
    ensure(process.env.JIEPAI_CREW_WORK==='1');
    const w=validateWork(work);
    const base=root();
    let dir=base;
    for(const component of [w.base,...w.parts])dir=F.folder(path.join(dir,component));
    ensure(F.inside(base,dir)&&identity(dir)===w.identity);
    fs.accessSync(dir,fs.constants.R_OK|fs.constants.W_OK|fs.constants.X_OK);
    return dir;
  }catch{throw Object.assign(Error('工程目录未挂载、不可写或身份已变化。'),{reason:'WORKSPACE'});}
}
const lastGrant=(db,key)=>db.prepare("SELECT id FROM crew_receipts WHERE scope=? AND id GLOB 'work/grant/*' LIMIT 1").get(key)?.id||'';
const jobStamp=(db,key,id)=>db.prepare("SELECT id FROM crew_receipts WHERE scope=? AND id GLOB ? LIMIT 1").get(key,jobTag+id+'/*')?.id.slice((jobTag+id+'/').length)||'';
function bind(db,key,id,directive,parent,grant){
  if(!active(directive))return;
  const stamp=parent?jobStamp(db,key,parent):grant?hash(grant):'';
  if(stamp)db.prepare('INSERT INTO crew_receipts VALUES(?,?,?)').run(key,jobTag+id+'/'+stamp,Date.now());
}
const created=(scope,identity)=>'work/created/'+scope+'/'+hash(identity);
function snapshot(req,key,preparingIdentity=''){
  const {store}=req,{db}=store;
  if(store.version<12)return {available:false,enabled:false,reason:'工作区需要升级。'};
  const row=Import.fetchRow(db,key),kind=row?.kind||'new';
  const remote=!!store.network;
  const scope=hash(stable(['crew-work-v1',key,row?.ticket||'',kind,remote]));
  const ref=hash(stable([scope,row?.revision||0,row?.locator||'']));
  const grant=lastGrant(db,key);
  const result={kind,available:false,enabled:false,granted:!!grant,reason:'',name:'项目工作目录',
    challenge:hash(stable([ref,grant])),scope,ref,grant};
  try{
    ensure(db.prepare('SELECT 1 FROM studio_projects WHERE scope=?').get(key)&&T.studio(db,key),'请先为项目应用角色团队。');
    if(remote){
      ensure(process.env.JIEPAI_CREW_WORK==='1','主控尚未启用工程执行，请升级工作端。');
      ensure(require('./hosted.cjs').current(db,key)?.status==='active','请检查服务器项目是否可用。');
    }else{
      ensure(req.local?.policy?.inventory()?.spaces,'请先启用本机独立工作区并核对工具。');
    }
    const loc=row?JSON.parse(row.locator):null;
    let dir;
    if(kind==='local'||kind==='server'){
      dir=Import.directory(req,loc,Import.roots);
      ensure(!F.inside(dir,path.resolve(__dirname,'..'))&&!F.inside(path.resolve(__dirname,'..'),dir),'不能选用运行中的节拍程序目录。');
      if(remote){
        ensure(loc.base!==managed);
        result.name=[loc.base,...loc.parts].join('/');
        // Require the same bind mount on the trusted execution nodes.
        result.work=validateWork({base:loc.base,parts:loc.parts,identity:loc.identity,scope});
      }else{
        result.name=path.basename(dir);
        fs.accessSync(dir,fs.constants.R_OK|fs.constants.W_OK);
      }
    }else{
      const area=remote?F.folder(path.join(root(),managed)):F.folder(req.local.policy.inventory().root);
      dir=path.join(area,remote?scope:'crew-'+scope);
      result.name=kind==='github'?path.basename(Import.github(loc.url),'.git')+' · 独立副本':'新工程 · '+scope.slice(0,8);
      result.checkout=kind==='github'?{url:Import.github(loc.url),head:JSON.parse(row.report).git?.head||''}:null;
      result.area=area;
      if(!fs.existsSync(dir)){
        ensure(!grant,'工作目录已被移除，请先撤销旧授权。');
        result.available=true;result.dir=dir;
        return result;
      }
      F.folder(dir);
      const id=identity(dir);
      ensure(preparingIdentity===id||db.prepare('SELECT 1 FROM crew_receipts WHERE scope=? AND id=?').get(key,created(scope,id)),
        '工作目录已存在但与创建记录不符，请检查工程。');
      if(remote)result.work=validateWork({base:managed,parts:[scope],identity:identity(dir),scope});
    }
    result.dir=dir;
    result.identity=identity(dir);
    const seal=hash(stable([ref,result.identity,dir]));
    result.seal=seal;
    result.available=true;
    if(grant){
      ensure(grant.startsWith(tag+seal+'/'),'工程目录或来源已变更，请撤销旧授权后重新确认。');
      result.enabled=true;
    }
  }catch(e){
    result.available=false;
    result.reason=e.expose&&e.message!=='请求参数无效。'?e.message:'无法核对工程位置或写入权限，请检查工程来源。';
  }
  return result;
}
function view(req,key){
  const s=snapshot(req,key);
  return {available:s.available,enabled:s.enabled,granted:s.granted,challenge:s.challenge||'',kind:s.kind||'new',
    name:s.name||'',reason:s.reason||''};
}
function pending(db,key){
  return db.prepare("SELECT 1 FROM crew_jobs WHERE scope=? AND state IN ('running','queued','waiting','paused','stopping') LIMIT 1").get(key);
}
const preparing=new WeakMap();
async function change(req,key){
  const {body:b,store}=req,{db}=store;
  object(b,[...names,'enabled','confirmed','challenge']);
  ensure(b.confirmed===true&&typeof b.enabled==='boolean'&&typeof b.challenge==='string','请确认本项目的工程访问范围。');
  let locks=preparing.get(store);
  if(!locks){locks=new Set();preparing.set(store,locks);}
  ensure(!locks.has(key),'正在准备本项目目录。');
  const check=(prepared='')=>{
    if(pending(db,key))denied('请先等待本轮结束或停止团队，再更改工程权限。');
    const state=snapshot(req,key,prepared);
    if(!state.challenge||state.challenge!==b.challenge)denied('项目或权限已变化，请刷新后重新核对。');
    if(b.enabled&&(!state.available||state.grant))denied(state.reason||'请先撤销旧授权。');
    return state;
  };
  const state=check();
  locks.add(key);
  try{
    let prepared='';
    if(b.enabled&&state.area&&!state.identity){
      if(state.checkout){
        await require('./direct-checkout.cjs').prepare(state,!!store.network);
      }else fs.mkdirSync(state.dir,{mode:store.network?0o770:0o700});
      prepared=identity(state.dir);
    }
    store.write(()=>{
      const s=check(prepared);
      if(b.enabled&&(!s.seal||s.dir!==state.dir||state.identity&&s.identity!==state.identity))denied();
      if(prepared)db.prepare('INSERT INTO crew_receipts VALUES(?,?,?)').run(key,created(s.scope,prepared),Date.now());
      db.prepare("DELETE FROM crew_receipts WHERE scope=? AND id GLOB 'work/grant/*'").run(key);
      if(b.enabled)db.prepare('INSERT INTO crew_receipts VALUES(?,?,?)').run(key,tag+s.seal+'/'+randomUUID(),Date.now());
      require('./stream.cjs').push(db,key,'crew','work', {state:b.enabled?'enabled':'disabled'});
    });
  }finally{locks.delete(key);}
}
function authorize(req,key,challenge){
  const s=snapshot(req,key);
  if(challenge!==undefined&&(typeof challenge!=='string'||!s.enabled||s.challenge!==challenge))denied();
  if(s.grant&&!s.enabled)denied(s.reason);
  return s.grant||'';
}
function forJob(req,j){
  if(!active(j.directive))return;
  const stamp=jobStamp(req.store.db,j.scope,j.id);
  if(!stamp)return;
  const s=snapshot(req,j.scope);
  if(!s.enabled||stamp!==hash(s.grant))denied(s.reason||undefined);
  return s;
}
module.exports={validateWork,resolveWorker,identity,active,view,change,bind,authorize,forJob,jobStamp,managed};
