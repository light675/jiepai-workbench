'use strict';
// Only normalized event categories and internal identifiers pass this boundary. No CLI text or project body is forwarded.
const {randomUUID}=require('node:crypto');
const {ensure}=require('./contracts.cts');
const observers=new WeakMap();
const kinds=['project','progress','daily','stage','delivery','failure','recovery','quota','decision','artifact','custom','completed'];
const map=new Map(Object.entries({
  'hosting.saved':'project','hosting.active':'project','cycle.phase-verified':'stage','cycle.final-review':'delivery',
  'cycle.user-signed':'completed','cycle.conference':'decision','cycle.emergency':'failure','cycle.takeover':'decision',
  'cycle.resume':'recovery','audit.reconciled':'recovery','run.artifact':'artifact','run.failed':'failure',
  'run.interrupted':'failure','run.recheck':'decision','run.node-reconciled':'recovery','run.applied':'completed',
  'node.terminal-disconnected':'failure','node.terminal-reconnect':'recovery','node.job-stop':'decision',
  'automation.failed':'failure','automation.backup':'artifact','automation.review':'artifact'
}));
function attach(store){
  const s={store,depth:0};observers.set(store.db,s);
  return ()=>observers.delete(store.db);
}
function nested(db,depth,fn){
  const s=observers.get(db);if(!s)return fn();
  const prior=s.depth;s.depth=depth;
  try{return fn();}finally{s.depth=prior;}
}
function signal(db,key,kind,ref,source,at,id=randomUUID(),options={}){
  const env=observers.get(db);
  if(!env)return;
  ensure(db.isTransaction&&kinds.includes(kind));
  const cause=ref&&db.prepare("SELECT depth FROM rule_fires WHERE scope=? AND work=?").get(key,ref);
  const depth=Math.max(options.depth||0,env.depth,cause?.depth||0);
  const value=db.prepare('INSERT INTO automation_signals(id,scope,kind,source,ref,depth,at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(scope,id) DO NOTHING')
    .run(id,key,kind,source,ref||'',depth,at);
  if(!value.changes)return {duplicate:true,id};
  const row={id,scope:key,kind,ref:ref||'',source,seq:value.lastInsertRowid,depth,at};
  const pending=env.store.notices?.capture(row,options);
  return {row,pending};
}
function observe(db,key,code,ref,event,at,data={}){
  const env=observers.get(db);
  if(!env)return;
  let kind=map.get(code);
  if(code==='capacity.sample'){
    const sample=require('./capacity.cjs').balance(db,ref,at);
    if(sample.blocked||sample.remaining!=null&&sample.remaining<=1)kind='quota';
    else if(sample.revision>1&&sample.remaining>0)kind='recovery';
  }
  if(code==='capacity.settled'){
    const r=db.prepare('SELECT quota FROM capacity_holds WHERE id=? AND scope=?').get(ref,key);
    if(r&&require('./capacity.cjs').balance(db,r.quota,at).blocked)kind='quota';
  }
  if(code==='cycle.progress'&&data.status==='held')kind='decision';
  if(!kind||!db.isTransaction)return;
  return signal(db,key,kind,ref,code,at,event);
}
module.exports={attach,nested,signal,observe,kinds};
