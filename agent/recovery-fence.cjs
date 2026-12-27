'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {hash,checkedPath,failure}=require('./database.cjs');
const A=require('./automation-policy.cjs');
// The file is deliberately outside runtime.sqlite. A restored or moved copy is not a continuing sender.
function identity(store){
  const file=checkedPath(path.join(store.folder,'service.identity'));
  if(!fs.existsSync(file))fs.writeFileSync(file,randomUUID(),{flag:'wx',mode:0o600});
  const info=fs.lstatSync(file);
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size!==36)throw failure('INVALID_DIR');
  const key=fs.readFileSync(file,'utf8');
  if(!/^[a-f0-9-]{36}$/.test(key))throw failure('INVALID_DIR');
  return hash(store.folder+'\n'+key);
}
function stopPending(db,reason,now){
  const {openStates}=require('./dependencies.cjs');
  const pending=db.prepare(`SELECT scope FROM project_cycles WHERE state='running'
    UNION SELECT scope FROM node_jobs WHERE step<>'done'
    UNION SELECT scope FROM rules WHERE id IN (SELECT rule_id FROM rule_fires WHERE state='running')
    UNION SELECT scope FROM work_orders WHERE state IN `+openStates).all();
  const actors=new Set(pending.map(x=>x.scope));
  const R=require('./records.cjs');
  for(const row of db.prepare(`SELECT b.* FROM bindings b JOIN runs r ON r.binding_id=b.id
      WHERE r.status IN ('running','queued','interrupted','pausing','paused','stopping')`).all())
    actors.add(R.scope(row,R.scopeOf(row)));
  for(const key of actors){
    db.prepare(`INSERT INTO controls(scope,mode,changed_at,actor) VALUES(?,'stopped',?,'system')
      ON CONFLICT(scope) DO UPDATE SET mode='stopped',changed_at=excluded.changed_at,actor='system'`).run(key,now);
    A.audit(db,key,'quarantined',null,'system',{reason},now);
  }
  require('./queue.cjs').freezeUnsent(db,reason);
}
function retireAccess(db,now){
  const rows=db.prepare(`SELECT scope FROM seat_grants WHERE revoked_at IS NULL
    UNION SELECT scope FROM execution_grants WHERE disabled_at IS NULL
    UNION SELECT scope FROM engineering_grants WHERE revoked IS NULL
    UNION SELECT scope FROM api_observation_grants WHERE enabled=1
    UNION SELECT scope FROM node_access WHERE revoked IS NULL
    UNION SELECT scope FROM node_invitations WHERE state IN ('waiting','used')
    UNION SELECT scope FROM terminal_tunnels WHERE ended IS NULL`).all();
  db.prepare('UPDATE seat_grants SET revoked_at=? WHERE revoked_at IS NULL').run(now);
  db.prepare('UPDATE execution_grants SET disabled_at=? WHERE disabled_at IS NULL').run(now);
  db.prepare('UPDATE engineering_grants SET revoked=? WHERE revoked IS NULL').run(now);
  db.prepare('UPDATE api_observation_grants SET enabled=0,revision=revision+1,expires=? WHERE enabled=1').run(now);
  db.prepare('UPDATE node_access SET revoked=? WHERE revoked IS NULL').run(now);
  db.prepare("UPDATE node_invitations SET state='revoked' WHERE state='waiting'").run();
  db.prepare("UPDATE devices SET status='revoked',revoked=?,offline=?,revision=revision+1,epoch=epoch+1,session=NULL,rotation=NULL WHERE status IN ('paired','pending')").run(now,now);
  db.prepare('UPDATE device_keys SET retired=? WHERE retired IS NULL').run(now);
  db.prepare("UPDATE terminal_grants SET state='revoked',reason='RESTORED' WHERE state IN ('waiting','approved','active')").run();
  db.prepare("UPDATE terminal_tunnels SET state='closed',ended=?,reason='RESTORED',pid=NULL WHERE ended IS NULL").run(now);
  db.prepare("UPDATE terminal_operations SET finished=?,state='unknown' WHERE state='started'").run(now);
  for(const {scope} of rows)A.audit(db,scope,'access_retired',null,'system',{reason:'主控身份变化，旧会话及执行权限已失效。'},now);
}
function apply(store){
  const {db}=store,fingerprint=identity(store),now=Date.now();
  const prior=db.prepare('SELECT * FROM service_identity WHERE single=1').get();
  if(prior?.fingerprint===fingerprint)return false;
  return store.write(()=>{
    const legacy=!prior&&!!db.prepare(`SELECT 1 FROM bindings UNION ALL SELECT 1 FROM seat_grants
      UNION ALL SELECT 1 FROM node_invitations UNION ALL SELECT 1 FROM execution_grants
      UNION ALL SELECT 1 FROM engineering_grants UNION ALL SELECT 1 FROM api_observation_grants
      UNION ALL SELECT 1 FROM rules UNION ALL SELECT 1 FROM notice_connections LIMIT 1`).get();
    if(prior||legacy){
      const reason=prior?'检测到已恢复或已移动的数据库，请先核实旧执行已经停止，再重新授权。':
        '首次启用主控身份隔离，旧库缺少可比对的主控身份。请核对旧任务，重新授权后再恢复。';
      stopPending(db,reason,now);
      retireAccess(db,now);
      store.notices.freezeAll(reason);
      for(const {scope} of db.prepare('SELECT DISTINCT scope FROM rules').all())A.freeze(store,scope,reason,'system',now);
      for(const p of db.prepare('SELECT * FROM automation_policies a WHERE revision=(SELECT max(revision) FROM automation_policies WHERE scope=a.scope) AND enabled=1').all()){
        const spec={...JSON.parse(p.policy),enabled:false};
        const raw=require('../dist/project-access.js').stable(spec);
        db.prepare('INSERT INTO automation_policies VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(p.scope,p.revision+1,p.owner,p.source,p.instance,p.generation,p.project_id,p.host_id,'system',now,0,p.expires,raw,hash(raw));
        A.audit(db,p.scope,'restored',null,'system',{reason},now);
      }
    }
    db.prepare('INSERT OR REPLACE INTO service_identity VALUES(1,?,?)').run(fingerprint,now);
    return !!prior||legacy;
  });
}
module.exports={apply};
