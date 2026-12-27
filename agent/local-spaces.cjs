'use strict';
// Desktop-only project directories. Only a signed local profile may opt into this mode.
// The client sends a scoped confirmation, never a directory, executable, URL or saved key.
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {ensure,reject}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const F=require('./workbox.cjs');
const {directory}=require('./opencode-profile.cjs');
const R=require('../dist/agent-roster.js');
const week=7*24*60*60*1000;
function scope(cfg,key,store){
  if(!cfg.spaces)return cfg;
  if(store.network||!/^[a-f0-9]{64}$/.test(key))reject(403,'SPACE_SCOPE','本机独立工作区需要有效的本机项目。');
  const root=path.join(F.folder(cfg.root),'project-'+key);
  const challenge=hash('desktop/v1/'+key+'/'+cfg.policyHash);
  return {...cfg,root,challenge};
}
function view(cfg){
  const resources=cfg.resources.map(r=>({id:r.id,channel:r.channel,provider:r.provider,account:r.alias,mode:r.mode,
    model:r.model,terms:r.terms,endpoint:'',timeoutSec:r.timeoutSec,matches:[],...directory(r)}));
  return {spaces:true,label:cfg.label,location:cfg.root,challenge:cfg.challenge,resources};
}
function activate(db,key,cfg,actor,body,now){
  ensure(body.confirmed===true&&body.space===cfg.challenge&&!body.code,'请重新核对本机工作区和项目授权。');
  if(!fs.existsSync(cfg.root)){
    fs.mkdirSync(cfg.root,{mode:0o700});
    F.folder(cfg.root);
    fs.writeFileSync(path.join(cfg.root,'README.md'),
      '# 本机项目资料\n\n请在此处填写本项目的说明，或在同一目录放入供本项目使用的文本文件。\n',
      {mode:0o600,flag:'wx'});
  }
  F.folder(cfg.root);
  F.fileAt(cfg.root,'README.md');
  const prev=db.prepare('SELECT id,expires_at FROM execution_grants WHERE scope=? AND policy_hash=? AND disabled_at IS NULL AND expires_at>?')
    .get(key,cfg.policyHash,now);
  if(prev)return {authorized:true,expiresAt:prev.expires_at};
  const expiresAt=Math.min(cfg.expiresAt,now+week);
  ensure(expiresAt>now,'本机执行许可已经到期。');
  db.prepare('UPDATE execution_grants SET disabled_at=? WHERE scope=? AND disabled_at IS NULL').run(now,key);
  db.prepare('INSERT INTO execution_grants(id,scope,owner,code_hash,policy_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?)')
    .run(randomUUID(),key,actor.owner,hash(randomUUID()),cfg.policyHash,now,expiresAt);
  return {authorized:true,expiresAt};
}
const text=/\.(?:txt|md|rst|json|csv|tsv|py|c|cpp|h|hpp|cs|java|go|rs|js|ts|jsx|tsx|mjs|cjs|html|css|vue|sql|xml|yml|yaml|rb|swift|kt|r)$/i;
function files(cfg){
  F.folder(cfg.root);
  F.fileAt(cfg.root,'README.md');
  const extra=[];
  for(const e of fs.readdirSync(cfg.root,{withFileTypes:true})){
    if(!e.isFile()||e.name.toLowerCase()==='readme.md'||!text.test(e.name))continue;
    try{
      const {s}=F.fileAt(cfg.root,e.name);
      if(s.size<=98304)extra.push(e.name);
    }catch{/* Do not expose credential files, links, directories or unsupported names. */}
  }
  return ['README.md',...extra.sort().slice(0,47)];
}
function starter(cfg){
  if(!cfg?.spaces)return null;
  const t=R.preset('standard'),node=t.nodes[0];
  t.name='本机团队';node.name='本机工作端';
  for(const r of cfg.resources){
    const meta=directory(r);
    const a={id:randomUUID(),provider:r.provider,alias:r.alias};
    const account=t.accounts.find(x=>x.provider===a.provider&&x.alias===a.alias)||a;
    if(account===a)t.accounts.push(a);
    const names=meta.localOnly?meta.catalog:r.channel==='codex'&&r.model!=='@role'?[r.model]:[];
    for(const name of names){
      const m={id:randomUUID(),name,channel:r.channel,enabled:true,endpoint:'',parallel:1,node:node.id,account:account.id};
      if(meta.localOnly)m.billing={kind:'included'};
      t.models.push(m);
      // Register remote-capable tools, but no role can send local data out by default.
      if(meta.localOnly)for(const member of t.members){
        member.nodes=[node.id];member.models.push(m.id);
      }
    }
  }
  return t.models.length?t:null;
}
module.exports={scope,view,activate,files,starter};
