'use strict';
const {reject,choice,object}=require('./contracts.cts');
const {project,owner,seats}=require('./actors.cjs');
const {names,scopeOf,scope,run,joined}=require('./records.cjs');
const {saveGraph}=require('./dependencies.cjs');
const queue=require('./queue.cjs');
const chat=require('./conversations.cjs');
const meeting=require('./meetings.cjs');
const {command,liveStatus,control}=require('./simulation.cjs');
function stopAll(req){
  const {body,store,actor}=req,db=store.db;
  owner(actor);object(body,['mode']);
  const mode=choice(body.mode,['open','stopped']);
  store.write(()=>db.prepare(`INSERT INTO project_guards VALUES(?,?,?,?) ON CONFLICT(owner,source)
    DO UPDATE SET mode=excluded.mode,changed_at=excluded.changed_at`).run(actor.owner,actor.source,mode,Date.now()));
  const keys=new Set();
  if(mode==='stopped'){
    store.write(()=>{
      if(store.notices)for(const row of db.prepare('SELECT DISTINCT scope FROM notice_targets WHERE owner=? AND source=? AND enabled=1').all(actor.owner,actor.source))
        store.notices.freeze(row.scope,'全局已紧急停止。');
      const rows=db.prepare("SELECT scope FROM hosted_projects WHERE owner=? AND source=? AND status='active'").all(actor.owner,actor.source);
      for(const {scope:key} of rows){
        if(store.automation)require('./automation-policy.cjs').freeze(store,key,'全局已紧急停止。',actor);
        require('./cycles.cjs').interrupt(store,key,'全局紧急停止，保留全部轮次，不自动恢复。');
      }
    });
    const rows=db.prepare('SELECT DISTINCT owner,source,instance,generation,project_id FROM bindings WHERE owner=? AND source=?').all(actor.owner,actor.source);
    for(const x of rows){
      const fields=scopeOf(x);keys.add(scope(actor,fields));
      control({...req,body:{...fields,mode}});
    }
    for(const r of db.prepare('SELECT DISTINCT scope FROM execution_grants WHERE owner=?').all(actor.owner))keys.add(r.scope);
    for(const key of keys){req.local.control(key,mode);req.calls.stopChannel(key);store.remoteJobs?.control(key,mode);}
    store.terminals?.stopAgents();
  }
  return {mode,projects:keys.size};
}
function suspend(req,key){
  const {body,actor,store}=req,db=store.db;
  owner(actor);object(body,names);
  control({...req,body:{...body,mode:'paused'}});
  store.remoteJobs?.control(key,'paused',true);
  store.terminals?.stopAgents(key);
  const rows=db.prepare(joined+' WHERE r.owner=? AND b.source=? AND b.instance=? AND b.generation=? AND b.project_id=? AND r.status IN '+liveStatus)
    .all(actor.owner,actor.source,body.instance,body.generation,body.projectId);
  let paused=0,pending=0;
  for(const r of rows){
    if(r.executor==='node'){pending++;continue;}
    if(['paused','interrupted','stopping'].includes(r.status)){pending+=Number(r.status!=='paused');continue;}
    if(r.plan){
      req.local.command({...req,body:{action:'cancel'}},r);pending++;
    }else{command({...req,body:{action:'pause'}},r.id);paused++;}
  }
  req.calls.stopChannel(key);return {mode:'paused',paused,pending};
}
function cooperate(req,path){
  const {actor,method}=req,post=method==='POST';
  if(path==='/controls/all'&&post)return stopAll(req);
  if(path==='/stream-ticket'&&post){owner(actor);return req.stream.issue(req);}
  const {key,fields}=project(req);
  if(path==='/seats')return seats(req,key);
  if(path==='/messages')return chat.messages(req);
  if(path==='/topics')return chat.topics(req,key);
  if(path==='/attachments')return chat.attachment(req,key,fields);
  if(path==='/bulletins')return chat.bulletin(req,key);
  if(path==='/directives'&&post)return chat.resolve(req,key);
  if(path==='/meetings')return meeting.meetings(req,key,fields);
  const match=path.match(/^\/(meetings|orders)\/([a-f\d-]+)$/);
  if(post&&match)return match[1]==='orders'?queue.action(req,key,match[2]):meeting.action(req,key,match[2]);
  if(path==='/orders')return post?queue.enqueue(req,key):queue.list(req,key);
  if(path==='/calls'&&!post)return req.calls.list(req,key);
  if(path==='/calls'&&post)return req.calls.start(req,key);
  if(path==='/calls/stop'&&post)return req.calls.stop(req,key);
  if(path==='/calls/preview'&&post)return req.calls.preview(req,key);
  owner(actor);
  if(path==='/controls/project'&&post)return suspend(req,key);
  if(path==='/queue/context'&&post)return saveGraph(req,key);
  if(path==='/queue/advance'&&post){object(req.body,names);queue.pulse(req,Date.now(),key);return queue.list(req,key);}
  reject(404,'NOT_FOUND','没有该协作操作。');
}
module.exports={cooperate};
