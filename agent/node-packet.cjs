'use strict';
// A task may refer to a device-side adapter and relative UTF-8 files. It cannot carry a program, argv or environment.
const {choice,object,string,integer,ensure,uuid,reject}=require('./contracts.cts');
const W=require('./node-wire.cjs'),F=require('./workbox.cjs');
const {stable}=require('../dist/project-access.js');
const Roles=require('./role-models.cjs');
const seal=x=>W.digest(stable(x));
function unique(files){
  ensure(Array.isArray(files)&&files.length<=48);
  ensure(new Set(files.map(f=>F.pathName(f.name).toLowerCase())).size===files.length,'路径重复。');
  ensure(files.reduce((n,x)=>n+x.size,0)<=196608,'传输上限为 192 KiB。');
  return files;
}
function manifest(rows){
  ensure(Array.isArray(rows)&&rows.length<=48);
  const out=unique(rows.map(x=>{
    object(x,['name','size','sha256']);
    return {name:F.pathName(x.name),size:integer(x.size,0,98304),sha256:W.checksum(x.sha256)};
  }));
  ensure(out.every((f,i)=>!i||out[i-1].name<f.name));
  return out;
}
function upload(data){
  ensure(Array.isArray(data)&&data.length>0&&data.length<=48,'请选择允许同步的文件。');
  const files=unique(data.map(x=>{
    object(x,['name','text']);
    const text=F.safeText(string(x.text,98304,true));
    ensure(Buffer.from(text).toString('utf8')===text);
    return {name:F.pathName(x.name),text,size:integer(Buffer.byteLength(text),0,98304),sha256:W.digest(text)};
  }).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0));
  const manifest=files.map(({name,size,sha256})=>({name,size,sha256}));
  return {files,manifest,digest:seal(manifest)};
}
function pair(cap,root,action,mode,write,files){
  const r=cap.roots.find(x=>x.id===root),a=cap.adapters.find(x=>x.id===action);
  ensure(a&&r&&r.actions.includes(action)&&r.modes.includes(mode),'该设备未开放相匹配的目录与工具。');
  ensure(a.status!=='unavailable'&&a.status!=='configured','本机工具尚未通过能力检查。');
  const available=mode==='fixed'?r.manifest.map(x=>x.name):files.map(x=>x.name);
  ensure(available.length&&available.every(x=>r.files.includes(x)),'传输清单超出本机白名单。');
  ensure(Array.isArray(write)&&new Set(write).size===write.length&&write.every(n=>available.includes(n)&&r.write.includes(n))&&
    (!write.length||a.write),'目标目录、文件或工具没有写入副本的授权。');
  return {r,a};
}
function inspect(task,cap,device,at=Date.now()){
  object(task,['id','lease','target','policy','binding','root','adapter','mode','baseline','files','write','work','expires','timeout','access','identity','roleModel','roleTerms','upperCents']);
  uuid(task.id);uuid(task.lease);uuid(task.binding);integer(task.access,1);integer(task.identity,1);
  ensure(task.target===device&&task.policy===cap.policy,'设备身份或本机策略已变化。');
  integer(task.expires,at+1,cap.expires);W.checksum(task.baseline);
  const mode=choice(task.mode,['fixed','sync']);
  ensure(Array.isArray(task.files)&&(!task.files.length||mode==='sync'));
  const sync=mode==='sync'?upload(task.files):null;
  const {a,r}=pair(cap,task.root,task.adapter,mode,task.write,task.files);
  if(Roles.dynamic(a)){
    ensure(Roles.listed(a.catalog,Roles.identifier(task.roleModel)),'指定模型已不可用，请重新核对角色和设备。');
    choice(task.roleTerms,['free','included','paid']);
    if(task.roleTerms==='free')ensure(Roles.free(task.roleModel),'请核对模型的计费方式。');
    if(task.roleTerms==='paid'){
      // null is an explicit provider-billing confirmation. Missing and guessed amounts remain invalid.
      if(task.upperCents!==null)integer(task.upperCents,1,1000000000);
    }else ensure(task.upperCents===undefined);
  }else ensure(task.roleModel===undefined&&task.roleTerms===undefined&&task.upperCents===undefined,'固定工具不可覆盖模型。');
  if(task.baseline!==(sync||r).digest)reject(409,'CHANGED','工程基准已改变。');
  integer(task.timeout,1,a.timeout);
  ensure(at+task.timeout*1000<=task.expires,'授权剩余时间不足。');
  object(task.work,['goal','acceptance','context','cooperation']);
  F.safeText(stable(task.work));
  ensure(Buffer.byteLength(stable(task))<=1600000,'执行包过大。');
  return {sync,a,r};
}
function result(data){
  object(data,['summary','file','evidence','edits']);
  F.safeText(string(data.summary,3500));F.pathName(data.file);F.safeText(string(data.evidence,600));
  ensure(Array.isArray(data.edits)&&data.edits.length<=12);
  for(const e of data.edits){
    object(e,['file','before','after']);
    F.pathName(e.file);F.safeText(string(e.before,16000));F.safeText(string(e.after,24000,true));
  }
  return data;
}
function verify(receipt,plan){
  object(receipt,['output','diff','baseline','adapter','version','proof','code','stats','reportedModel','run','elapsed','reads','after','roleModel']);
  const {baseline,adapter,version,run,output,diff}=receipt;
  ensure(run===plan.id&&adapter===plan.adapter&&version===plan.version&&baseline===plan.baseline&&receipt.code===0);
  integer(receipt.elapsed);W.checksum(receipt.proof);result(output);
  const before=upload(receipt.reads),after=upload(receipt.after);
  ensure(before.digest===plan.baseline&&seal(before.manifest)===seal(plan.manifest),'节点读取的清单不匹配。');
  const rows=new Map(before.files.map(x=>[x.name,x.text]));
  const quote=rows.get(output.file);
  ensure(quote&&output.evidence.trim().length>=3&&quote.includes(output.evidence),'证据原文不在基准内。');
  ensure(!!output.edits.length===!!plan.write.length);
  const patches=[];
  for(const e of output.edits){
    const s=rows.get(e.file);
    ensure(s&&plan.write.includes(e.file)&&s.includes(e.before)&&s.indexOf(e.before)===s.lastIndexOf(e.before)&&e.before!==e.after);
    const offset=s.indexOf(e.before);
    patches.push({...e,line:s.slice(0,offset).split('\n').length});
    rows.set(e.file,s.slice(0,offset)+e.after+s.slice(offset+e.before.length));
  }
  for(const n of new Set(output.edits.map(x=>x.file)))ensure(rows.get(n)!==before.files.find(f=>f.name===n).text);
  ensure(after.files.length===rows.size&&after.files.every(f=>rows.get(f.name)===f.text),'副本与差异不一致。');
  const checked={before:before.manifest,after:after.manifest,digest:after.digest,patches,
    evidence:{name:output.file,quote:output.evidence,line:quote.slice(0,quote.indexOf(output.evidence)).split('\n').length}};
  ensure(plan.roleSelected?receipt.roleModel===plan.model:receipt.roleModel===undefined,'执行回执与角色所选模型不一致。');
  ensure(seal(diff)===seal(checked)&&receipt.proof===seal([run,adapter,version,baseline,output,diff,...plan.roleSelected?[plan.model]:[]]));
  const stats=receipt.stats;
  if(stats!==null){
    object(stats,['input','output','cached','reasoning']);
    for(const x of Object.values(stats))if(x!==null)integer(x,0,1e10);
  }
  ensure(receipt.reportedModel===null||receipt.reportedModel===plan.model);
  return checked;
}
module.exports={manifest,upload,inspect,pair,result,verify,seal};
