'use strict';
const {randomBytes,randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {ensure,integer,reject,choice,object,uuid}=require('./contracts.cts');
const {names,scope}=require('./records.cjs');
const {roster}=require('./teams.cjs');
const {push}=require('./stream.cjs');
function role(db,key,member){
  const {team,ids}=roster(db,key);
  choice(member,ids);
  if(team.enabled)return team.config.members.find(m=>m.id===member);
  return {id:member,name:member,kind:['director','architect','engineer','tester','auditor','secretary','researcher'][ids.indexOf(member)],
    grants:member==='alpha'?['coordinate']:[],parallel:1};
}
function canLead(db,key,actor){
  return !actor.member||actor.member===roster(db,key).lead&&role(db,key,actor.member).grants.includes('coordinate');
}
function requireLead(db,key,actor){
  if(!canLead(db,key,actor))reject(403,'COORDINATE','此操作需要当前总设计师的协调权限或用户确认。');
}
function owner(actor){if(actor.member)reject(403,'OWNER','仅用户可以操作。');}
function principal(db,source,token){
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))reject(401,'SEAT','席位无效。');
  const s=db.prepare('SELECT * FROM seat_grants WHERE source=? AND key_hash=? AND revoked_at IS NULL AND deadline>?')
    .get(source,hash(token),Date.now());
  if(!s||roster(db,s.scope).team.revision!==s.revision)reject(401,'SEAT','席位到期、撤回或团队已更新，请重新授权。');
  return {owner:s.owner,source,member:s.member,scope:s.scope,seat:s.id};
}
function project(req){
  const fields=req.method==='POST'?req.body:Object.fromEntries(req.url.searchParams);
  const key=scope(req.actor,fields);
  if(req.actor.member&&req.actor.scope!==key)reject(403,'SEAT_SCOPE','席位未获此项目授权。');
  return {fields,key};
}
function seats(req,key){
  const {store,actor,body}=req,{db}=store;owner(actor);
  if(req.method==='GET')return {items:db.prepare(`SELECT id,member,revision,deadline,revoked_at AS revoked,created_at AS at
    FROM seat_grants WHERE scope=? ORDER BY rowid DESC LIMIT 100`).all(key)};
  return store.write(()=>{
    const now=Date.now();
    if(body.revoke){
      object(body,[...names,'revoke']);
      const res=db.prepare('UPDATE seat_grants SET revoked_at=? WHERE id=? AND scope=? AND revoked_at IS NULL').run(now,uuid(body.revoke),key);
      ensure(res.changes===1);push(db,key,'seat',body.revoke,{revoked:true});return {revoked:true};
    }
    object(body,[...names,'member','minutes','confirmed']);
    const {team,ids}=roster(db,key);
    ensure(body.confirmed===true);
    const id=randomUUID(),member=choice(body.member,ids),deadline=now+integer(body.minutes,1,180)*60000;
    const secret=randomBytes(32).toString('hex');
    db.prepare('INSERT INTO seat_grants(id,scope,owner,source,member,revision,key_hash,deadline,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id,key,actor.owner,actor.source,member,team.revision,hash(secret),deadline,now);
    push(db,key,'seat',id,{granted:member,deadline});
    return {id,secret,member,deadline,revision:team.revision};
  });
}
module.exports={role,canLead,requireLead,owner,principal,project,seats};
