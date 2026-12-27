'use strict';
const {randomUUID}=require('node:crypto');
const {stable}=require('../dist/project-access.js');
const {push}=require('./stream.cjs');
function journal(db,key,kind,ref,actor,data={},at=Date.now()){
  if(!db.isTransaction)throw Error('事务外不可登记业务事件。');
  const id=randomUUID(),by=typeof actor==='string'?actor:actor?.member||'user';
  const seq=db.prepare('INSERT INTO project_journal(id,scope,kind,ref,actor,data,at) VALUES(?,?,?,?,?,?,?)')
    .run(id,key,kind,ref,by,stable(data),at).lastInsertRowid;
  push(db,key,'journal',id,{seq,kind,ref},at);
  require('./project-signals.cjs').observe(db,key,kind,ref,id,at,data);
  return {id,seq,kind,ref,at};
}
function sub(req,body){
  if(!req.store.db.isTransaction)throw Error('需要外层事务。');
  return {...req,body,store:{...req.store,write:fn=>fn()}};
}
module.exports={journal,sub};
