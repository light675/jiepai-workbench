'use strict';
const fs=require('node:fs'),path=require('node:path');
const {sign,verify}=require('node:crypto');
const F=require('./workbox.cjs'),P=require('./node-packet.cjs'),W=require('./node-wire.cjs');
const {hash,checkedPath}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const {object,uuid,ensure,reject,integer,choice,string}=require('./contracts.cts');
const files=(data,row)=>{
  const home=F.folder(data),base=path.join(home,'node-results');
  if(!fs.existsSync(base))fs.mkdirSync(base,{mode:0o700});
  F.folder(base);
  return path.join(base,uuid(row.id)+'-'+W.checksum(row.receipt)+'.json');
};
function proof(store,row){
  if(!row?.receipt||row.step!=='done'||row.outcome!=='OK')reject(409,'NO_RECEIPT','没有已核实的交付。');
  try{
    const file=files(store.folder,row);
    ensure(F.regular(file).size<=3000000);
    const body=fs.readFileSync(file,'utf8');
    ensure(hash(body)===row.receipt);
    const data=JSON.parse(body);
    const plan=require('./node-plans.cjs').planOf(row),option=plan.options.find(x=>x.node===row.device);
    P.verify(data,{...plan,...option,id:row.id});
    return data;
  }catch{reject(409,'PROOF_MISSING','执行端回执或清单核对失败，不能采纳。');}
}
function capture(store,row,plan,data,now){
  const {db}=store,{id}=row,t=plan.options.find(x=>x.node===row.device);
  const diff=P.verify(data,{...plan,...t,id}),raw=stable(data),receipt=hash(raw);
  ensure(Buffer.byteLength(raw)<=3000000);
  const file=files(store.folder,{id,receipt});
  if(!fs.existsSync(file))fs.writeFileSync(file,raw,{flag:'wx',mode:0o600});
  ensure(F.regular(file).size===Buffer.byteLength(raw)&&hash(fs.readFileSync(file))===receipt);
  const input=JSON.parse(db.prepare('SELECT input FROM snapshots WHERE id=?').get(plan.snapshot).input);
  const artifact={title:input.context.task.title,summary:data.output.summary,snapshot:plan.snapshot,revision:plan.revision,
    model:t.model,reportedModel:data.reportedModel,executor:'node',adapter:t.type,programVersion:t.version,
    mode:plan.write.length?'patch':'read',workspace:'jobs/'+id+'/work',environment:{node:t.node,name:t.name,os:t.os,arch:t.arch},
    files:diff.after,diff,baseline:plan.baseline,receipt,verifiedCode:false,fixture:false,
    checks:input.acceptance.map(a=>({...a,result:'待独立核对'}))};
  const body=stable(artifact),digest=hash(body),version='device-'+digest.slice(0,16);
  db.prepare('INSERT INTO artifacts(run_id,version,digest,payload,author,simulated,created_at) VALUES(?,?,?,?,?,0,?)')
    .run(id,version,digest,body,plan.member,now);
  db.prepare("INSERT INTO reviews(id,run_id,artifact_version,reviewer,decision,reason,at) VALUES(?,?,?,'system','pending','',?)")
    .run(require('node:crypto').randomUUID(),id,version,now);
  return {receipt,version,digest};
}
function offboard(cfg,keys,id,file){
  const store=require('./worker-jobs.cjs').storage(cfg,keys.id);
  try{
    const r=store.db.prepare('SELECT * FROM jobs WHERE id=?').get(uuid(id));
    ensure(r&&['failed','refused','cancelled','success'].includes(r.state)&&r.pid===null,'执行端没有可核实的终止记录。');
    const data={purpose:'jiepai-job-stop-v1',id,device:keys.id,origin:cfg.origin,lease:r.lease,stamp:r.stamp,seq:r.seq,state:r.state,
      at:r.changed,reason:r.reason,receipt:r.digest};
    const signature=sign(null,Buffer.from(stable(data)),keys.secret).toString('base64');
    fs.writeFileSync(checkedPath(file),JSON.stringify({data,signature}),{flag:'wx',mode:0o600});
  }finally{store.close();}
}
function validateStop(input,device,row){
  object(input,['data','signature']);
  const {data,signature}=input;
  object(data,['purpose','id','device','origin','lease','stamp','seq','state','at','reason','receipt']);
  ensure(data.purpose==='jiepai-job-stop-v1'&&data.id===row.id&&data.device===device.id&&device.id===row.device&&
    data.origin===device.source&&data.lease===row.lease&&data.stamp===row.stamp&&integer(data.seq,1)>row.seq);
  ensure(integer(data.at)>0&&data.at<=Date.now()+300000);
  choice(data.state,['failed','refused','cancelled','success']);
  ensure(data.state==='success'?!!W.checksum(data.receipt):data.receipt===null);
  ensure(/^[A-Z_]{0,36}$/.test(string(data.reason,36,true)));
  ensure(verify(null,Buffer.from(stable(data)),W.publicKey(device.public_key),Buffer.from(string(signature,96),'base64')),'终止证明与设备不匹配。');
  return data;
}
module.exports={capture,proof,offboard,validateStop};
