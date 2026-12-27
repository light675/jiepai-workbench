'use strict';
const {stable}=require('../dist/project-access.js');
const {reject}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const changes=require('./changesets.cjs'),assurance=require('./assurance.cjs'),files=require('./engineering-files.cjs');
const delivery=require('./delivery.cjs'),git=require('./git-workspace.cjs');
function check(value,message){
  if(!value)reject(409,'STABLE_CHANGED',message||'工程稳定版或签署已经变化，请逐项复核。');
}
// Multiple accepted tasks can share one source. Check the whole suffix from the first
// accepted merge through the current tip, then compare the tip to the actual source.
function confirm(store,key,receipts){
  const {db}=store,groups=new Map();
  for(const {run:r,proof:original} of receipts){
    const row=changes.change(db,key,r.id);
    check(row.state==='merged'&&row.sealed&&r.change_state==='merged'&&r.change_id===r.id&&row.sealed.digest===original?.baseline);
    const matrix=assurance.matrix(db,row,r);
    check(matrix.approved&&matrix.approval===original.approval&&matrix.audit===original.audit&&stable(matrix.tests)===stable(original.tests),
      '候选或独立测试、审计与总设计师签署不一致。');
    const found=db.prepare("SELECT seq FROM stable_versions WHERE scope=? AND source_id=? AND change_id=? AND operation='merge'")
      .all(key,row.source_id,row.id);
    check(found.length===1,'缺少唯一的交付记录。');
    if(!groups.has(row.source_id))groups.set(row.source_id,new Map());
    const group=groups.get(row.source_id);check(!group.has(row.id));
    group.set(row.id,{row,seq:found[0].seq,matrix});
  }
  const verified=[];
  for(const [source,group] of groups){
    const {cfg,s}=store.engine.authorized(key,source);
    const first=Math.min(...[...group.values()].map(x=>x.seq));
    const records=db.prepare('SELECT id FROM stable_versions WHERE scope=? AND source_id=? AND seq>=? ORDER BY seq').all(key,source,first);
    const kept=new Set(),versions=[];
    let last=null;
    check(!db.prepare("SELECT id FROM delivery_intents WHERE scope=? AND source_id=? AND status IN ('pending','uncertain')").get(key,source),
      '存在未核实的工程交付，请先核对原件。');
    for(const item of records){
      const v=delivery.version(db,key,item.id),expected=group.get(v.change_id);
      check(v.operation==='merge'&&v.source_id===source&&v.evidence.source===source&&v.evidence.prior===v.parent&&v.change_id===v.evidence.frozen,
        '本轮工程已回退或交付链发生变化，须重新验收。');
      const row=expected?.row||changes.change(db,key,v.change_id);
      const {digest,...body}=row.sealed||{};
      check(row.state==='merged'&&row.source_id===source&&v.evidence.candidate===digest&&hash(stable(body))===digest&&
        v.manifest.digest===body.manifest.digest&&v.evidence.baseline===row.base.digest&&body.base===row.base.digest&&
        v.revision===(body.git?.revision||null)&&v.evidence.branch===(row.base.git?.branch||null));
      const changed=files.differences(row.base.manifest,v.manifest).map(x=>x.name);
      check(changed.length>0&&stable(changed)===stable(v.evidence.changes));
      if(last){
        check(v.parent===last.id&&last.manifest.digest===row.base.manifest.digest&&last.revision===(row.base.git?.commit||null)&&
          last.evidence.branch===v.evidence.branch,'两个稳定版之间出现未验收的基准改动。');
        check(changed.every(n=>!kept.has(n)),'后续交付再次修改了已验收文件，请复核前一任务的条件。');
      }
      if(expected){
        check(stable(expected.matrix)===stable(v.evidence.criteria));
        changes.verify(store,key,row,{work:false});
        for(const name of changed)kept.add(name);
        group.delete(row.id);
      }
      versions.push({id:v.id,seq:v.seq,run:row.id,revision:v.revision,digest:v.digest,manifest:v.manifest.digest,
        changes:changed,approval:v.evidence.criteria.approval,inPlan:!!expected});
      last=v;
    }
    check(last&&group.size===0);
    const current=git.probe(cfg,s);
    check((current?.commit||null)===last.revision&&(current?.branch||null)===last.evidence.branch&&
      !current?.dirty.some(x=>kept.has(x.name)&&s.code.includes(x.name)),'目标分支、提交或已验收文件索引已改变，请核实原工程。');
    files.checkSame(last.manifest,files.manifest(s.root,s),'工程文件已在交付后改变，旧证据不能直接签收。');
    verified.push({source,kind:s.kind,branch:last.evidence.branch,latest:last.id,versions});
  }
  return verified;
}
module.exports={confirm};
