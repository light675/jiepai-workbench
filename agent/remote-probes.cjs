'use strict';
const {randomUUID}=require('node:crypto');
const {ensure,object,uuid,reject}=require('./contracts.cts');
const {names}=require('./records.cjs');
const N=()=>require('./nodes.cjs');
const {quotaId,providerAccount}=require('./resource-policy.cjs');
const {hash}=require('./database.cjs');
const W=require('./node-wire.cjs');
function sources(db,key,actor){
  const found=[];
  const nodes=db.prepare(`SELECT DISTINCT d.* FROM devices d JOIN node_access a ON a.device=d.id
    WHERE d.owner=? AND d.source=? AND a.scope=? AND d.status='paired' AND a.revoked IS NULL`).all(actor.owner,actor.source,key);
  for(const n of nodes){
    const access=N().access(db,key,n);
    if(!access.active||hash(n.capabilities)!==n.digest)continue;
    const caps=JSON.parse(n.capabilities);
    for(const a of caps.adapters){
      if(!a.quota||!access.policy.adapters.includes(a.id))continue;
      const vendors=a.terms==='role'?[...new Set(a.catalog.map(id=>id.split('/')[0]))]:[];
      const group=new Set();
      for(const account of [a.quota,...vendors.map(id=>providerAccount(a.quota,id+'/model'))]){
        const quota=quotaId(actor,account);
        if(group.has(quota))continue;
        group.add(quota);
        found.push({node:n.id,revision:n.revision,name:n.name,adapter:a.id,model:a.terms==='role'?'OpenCode 角色目录':a.model,grant:access.revision,
          quota,account:{...account,id:'device-'+quota.slice(0,12),quota},policy:caps.policy});
      }
    }
  }
  return found;
}
function create(store,network){
  const {db}=store,{admin,clients}=network;
  const proofs=new Map();
  const close=s=>{
    if(!s.probe)return;
    s.probe.resolve(false);clearTimeout(s.probe.timer);s.probe=null;
  };
  async function probe(req,key){
    const f=req.body;object(f,[...names,'node','revision','adapter','confirmed']);ensure(f.confirmed===true);
    const s=clients.get(uuid(f.node));
    if(!s||!s.metrics||s.at<=Date.now()-network.lifetime||s.probe||s.lastProbe>Date.now()-5000||
      db.prepare("SELECT 1 FROM node_jobs WHERE device=? AND step IN ('offered','committed')").get(s.id))
      reject(409,'CHECK_WAIT','请等待节点空闲。');
    network.assertCurrent(s);
    const source=sources(db,key,admin).find(x=>x.node===s.id&&x.revision===f.revision&&x.adapter===f.adapter);
    ensure(source,'需先授权此账号和工具。');
    ensure(!s.metrics.running.length,'节点正在工作，稍后再探测。');
    const id=randomUUID(),slot=Promise.withResolvers(),at=Date.now();
    s.probe={id,source,resolve:slot.resolve,timer:setTimeout(()=>close(s),62000).unref()};
    s.lastProbe=at;
    try{
      store.write(()=>N().audit(db,admin,key,s.id,'probe-start',{id,adapter:f.adapter}));
      ensure(network.send(s,'probe-adapter',{id,adapter:f.adapter,policy:source.policy}));
      const ok=await slot.promise;
      if(!db.isOpen||!ok||clients.get(s.id)!==s)reject(409,'PROBE_FAILED','未得到可用的设备探测结果。');
      network.assertCurrent(s);
      const current=sources(db,key,admin).find(x=>x.node===s.id&&x.adapter===source.adapter);
      ensure(current?.policy===source.policy&&current?.grant===source.grant&&current?.quota===source.quota);
      const value={id,at:Date.now(),name:source.name+' · '+source.model,device:s.id,fixture:false};
      proofs.set(s.id+'/'+source.adapter,{value,scope:key,source,epoch:s.epoch});
      store.write(()=>N().audit(db,admin,key,s.id,'probe-checked',{id,adapter:f.adapter,at:value.at}));
      return value;
    }finally{if(s.probe?.id===id)close(s);}
  }
  function message(s,m){
    object(m,['type','session','epoch','id','adapter','ok','catalogWarning','catalogDigest','reasoning','reasoningDigest']);
    const p=s.probe;
    if(!p||p.id!==m.id)return;
    ensure(p.source.adapter===m.adapter&&typeof m.ok==='boolean');
    const adapter=s.info.adapters.find(a=>a.id===m.adapter);
    if(p.levels&&m.ok){
      if(!adapter||m.reasoningDigest!==W.catalogDigest(adapter))return p.resolve(false);
      p.reasoningDigest=m.reasoningDigest;
      p.reasoning=require('./reasoning.cjs').verified(m.reasoning,adapter.catalog||[adapter.model],adapter.type);
    }else ensure(m.reasoning===undefined&&m.reasoningDigest===undefined);
    if(p.detail){
      ensure(m.catalogWarning===W.catalogWarning(m.catalogWarning)&&(m.ok||m.catalogDigest===undefined));
      p.catalogWarning=m.catalogWarning;
      // The worker pulses capabilities first. Never acknowledge a previous
      // connected snapshot if the updated heartbeat did not arrive.
      if(m.ok&&(!adapter||m.catalogDigest!==W.catalogDigest(adapter)))return p.resolve(false);
      p.catalogDigest=m.catalogDigest;
    }else ensure(m.catalogWarning===undefined&&m.catalogDigest===undefined);
    p.resolve(m.ok&&['connected','tested'].includes(adapter?.status)&&s.info.policy===p.source.policy);
  }
  function results(key,quota,available=sources(db,key,admin)){
    const list=[];
    for(const x of available){
      const p=proofs.get(x.node+'/'+x.adapter);
      const s=clients.get(x.node);
      if(p&&s&&s.at>Date.now()-network.lifetime&&p.scope===key&&p.epoch===s.epoch&&p.source.policy===x.policy&&p.source.grant===x.grant&&x.quota===quota&&
        p.value.at>Date.now()-600000)list.push(p.value);
    }
    return list;
  }
  // The operator can refresh a paired executor's advertised model IDs without
  // selecting a project, its folders, or any project-specific inference grant.
  // This path never creates a dispatch proof or a node_access row.
  async function catalog(actor,device,adapter){
    const s=clients.get(uuid(device));
    if(actor.member||actor.owner!==admin.owner||actor.source!==admin.source||!s||!s.metrics||
       s.at<=Date.now()-network.lifetime||s.probe||s.metrics.running.length||
       db.prepare("SELECT 1 FROM node_jobs WHERE device=? AND step IN ('offered','committed')").get(device))
      reject(409,'CHECK_WAIT','工作端正忙或尚未连接。');
    network.assertCurrent(s);
    const a=s.info.adapters.find(x=>x.id===adapter&&x.quota&&['codex','opencode','agy'].includes(x.type));
    ensure(a,'未找到已配对的 AI 工具。');
    const id=randomUUID(),slot=Promise.withResolvers(),source={adapter,policy:s.info.policy};
    // Opt in only with a compatible peer. Old workers, subscription tools and
    // ordinary project probes keep their original frame shape.
    const detail=s.catalogResult&&require('./role-models.cjs').dynamic(a);
    const levels=s.crewEffort===true;
    const pending=s.probe={id,source,detail,levels,resolve:slot.resolve,timer:setTimeout(()=>close(s),62000).unref()};
    try{
      ensure(network.send(s,'probe-adapter',{id,adapter,policy:source.policy,...(detail?{detail:true}:{}),...(levels?{reasoning:true}:{})}));
      const ok=await slot.promise;
      const warning=pending.catalogWarning?{catalogWarning:pending.catalogWarning}:undefined;
      const current=s.info.adapters.find(x=>x.id===adapter);
      if(!db.isOpen||!ok||clients.get(s.id)!==s||s.info.policy!==source.policy||s.info.expires<=Date.now()||
         !current||detail&&W.catalogDigest(current)!==pending.catalogDigest||levels&&W.catalogDigest(current)!==pending.reasoningDigest)
        reject(409,'PROBE_FAILED','工作端未返回有效目录。',warning);
      network.assertCurrent(s);
      return {...current,...warning,...(levels?{reasoning:pending.reasoning}:{})};
    }finally{if(s.probe?.id===id)close(s);}
  }
  return {probe,results,message,close,catalog};
}
module.exports={create,sources};
