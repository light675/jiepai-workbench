'use strict';
// Only project actions. This protocol cannot start jobs, choose a workspace,
// run arbitrary commands, publish to GitHub or attest to Windows test results.
const {ensure,object,choice,integer,uuid}=require('./contracts.cts');
const {hash}=require('./database.cjs'),{stable}=require('../dist/project-access.js');
const T=require('./teams.cjs'),{canLead}=require('./actors.cjs');
const types=['knowledge','release','hire','windows-test'];
const kinds=['engineer','architect','tester','researcher'];
function parse(packet){
  const type=choice(packet.type,types);
  if(packet.id!==undefined)uuid(packet.id);
  const shape=(...fields)=>object(packet,['id','type',...fields]);
  const {clean,releaseFiles}=require('./crew-brain.cjs');
  if(type==='hire'){
    shape('kind','slot');
    return {type,kind:choice(packet.kind,kinds),slot:packet.slot===undefined?1:integer(packet.slot,1)};
  }
  if(type==='windows-test'){
    shape('text');
    return {type,text:clean(packet.text,500)};
  }
  if(type==='knowledge'){
    shape('title','text');
    return {type,title:clean(packet.title,120),text:clean(packet.text,8000)};
  }
  shape('title','text','phase','files');
  return {type,title:clean(packet.title,120),text:clean(packet.text,4000),
    phase:packet.phase===undefined?'执行':clean(packet.phase,80),files:releaseFiles(packet.files)};
}
function allowed(store,j,permits,type){
  if(!permits(j,type))return false;
  if(type==='windows-test')return !!store.network&&!!j.task_id;
  if(type==='hire')return canLead(store.db,j.scope,{member:j.member});
  return true;
}
function available(store,j,permits){
  const examples={
    knowledge:{type:'knowledge',title:'标题',text:'结论、依据与来源，仅登记为草稿'},
    release:{type:'release',title:'版本标题',phase:'阶段',text:'成果和验证情况，每轮一份候选版本',
      files:[{name:'src/example.js',text:'文件正文，合计最多 12 份、48 KiB UTF-8'}]},
    hire:{type:'hire',kind:'engineer',slot:1},
    'windows-test':{type:'windows-test',text:'当前任务申请 WindowsSmoke 的原因，仅验证环境，等待测试端回执'}
  };
  const tools=types.filter(t=>allowed(store,j,permits,t)).map(t=>examples[t]);
  if(!tools.length)return;
  const data={usage:'通过节拍消息命令提交以下 JSON。回执只表示登记结果，不能作为验收通过的依据。',examples:tools};
  if(tools.includes(examples.hire))data.hire='kind 可选 '+kinds.join('、')+'。同一任务同类同 slot 只增派一次，确需多名才递增。返回 memberId 后单独 dispatch，优先复用现有成员。';
  return data;
}
// A PTY may retry with a fresh packet UUID or get a new job for the same task.
// Keep content receipts in the same transaction as the original crew action.
function receiptKey(j,a){
  const task=j.task_id?['task',j.task_id]:['root',j.root||j.id];
  let identity;
  if(a.type==='hire')identity=[task,a.kind,a.slot];
  else if(a.type==='release')identity=[task,a.files.map(f=>[f.name.normalize('NFC'),f.text]).sort(([a],[b])=>a<b?-1:a>b?1:0)];
  else if(a.type==='knowledge')identity=[task,j.member,a.title,a.text];
  else identity=[j.id]; // A later job can request a fresh Windows check.
  return 'role-action/'+hash(stable([a.type,identity]))+'/';
}
function execute(req,j,e,permits,actions){
  const {store}=req,{db}=store;
  ensure(db.isTransaction&&j&&j.member===e.member&&j.id===e.roundId&&require('./direct-work.cjs').forJob(req,j),
    '请先为本轮任务开工并授权工程目录。');
  const key=j.scope,a=e.action;
  ensure(allowed(store,j,permits,a.type),'当前任务未启用此工具，请核对角色权限和任务所属工作区。');
  const prefix=receiptKey(j,a);
  const prior=db.prepare('SELECT id FROM crew_receipts WHERE scope=? AND id>=? AND id<?').get(key,prefix,prefix+'\uffff');
  if(prior)return {...JSON.parse(prior.id.slice(prefix.length)),duplicate:true};
  if(a.type==='release')ensure(!db.prepare('SELECT 1 FROM studio_versions WHERE scope=? AND id=?').get(key,j.id),
    '本轮已归档其他候选版本。');
  const before=a.type==='hire'&&T.roster(db,key).ids;
  const eventId='tty/'+e.id;
  const receipts=actions(req,j,{actions:[a],summary:a.text||''},[],null,eventId);
  ensure(receipts.length===1,'本次操作未登记。');
  const result={receipt:receipts[0]};
  if(a.type==='hire'){
    const added=T.roster(db,key).ids.filter(id=>!before.includes(id));
    ensure(added.length===1,'未能核对增派成员。');
    result.memberId=added[0];
  }else if(a.type==='release')result.versionId=j.id;
  else result.eventId=eventId;
  db.prepare('INSERT INTO crew_receipts(scope,id,at) VALUES(?,?,?)').run(key,prefix+JSON.stringify(result),Date.now());
  return result;
}
module.exports={types,parse,available,execute};
