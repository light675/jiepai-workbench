'use strict';
// Only the authenticated ticket chooses the workspace, scope and principal.
// The client selects a current conversation and a bounded history window.
const {ensure,integer,string}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const R=require('./records.cjs'),T=require('./teams.cjs'),Chat=require('./conversations.cjs');
const {owner}=require('./actors.cjs');
const {stable}=require('../dist/project-access.js');
const messageLimit=500;

function hostingTag(db,actor){
  owner(actor);
  const rows=db.prepare('SELECT id,status,revision,changed_at FROM hosted_projects WHERE owner=? AND source=? ORDER BY id')
    .all(actor.owner,actor.source);
  return hash(JSON.stringify(rows));
}
function latest(db,key,actor,channel,lead,after=0){
  Chat.room(db,key,channel,actor);
  const rows=db.prepare(Chat.selectMessages+
    ' AND (m.channel=? OR (?=1 AND m.impact=1)) AND m.seq>? ORDER BY m.seq DESC LIMIT ?')
    .all(key,channel,Number(channel===lead),after,messageLimit+1);
  const items=rows.slice(0,messageLimit).reverse().map(row=>Chat.view(db,key,row,channel));
  return {items,after:items.at(-1)?.seq||0,more:rows.length>messageLimit};
}
function messageDiff(previous,next){
  if(!previous.length)return {drop:0,append:next.items,after:next.after,more:next.more};
  const drop=previous.findIndex(seq=>seq===next.items[0]?.seq);
  if(drop<0||previous.length-drop>next.items.length)return next;
  for(let i=drop;i<previous.length;i++)if(previous[i]!==next.items[i-drop].seq)return next;
  return {drop,append:next.items.slice(previous.length-drop),after:next.after,more:next.more};
}
function open(store,health,{actor,key,fields},{id,channel='',limit=30}){
  owner(actor);
  ensure(key===R.scope(actor,fields)&&typeof health==='function'&&store.crew);
  string(channel,240,true);integer(limit,1,200);
  const {db}=store;
  const query=new URLSearchParams(fields);
  const request=extra=>({store,actor,method:'GET',url:new URL('http://localhost/?'+query+(extra||''))});
  const changes=db.prepare('SELECT max(seq) AS seq FROM activity WHERE scope=?');
  const kinds=db.prepare('SELECT DISTINCT kind FROM activity WHERE scope=? AND seq>? LIMIT 2');
  const meta=db.prepare('SELECT (SELECT max(revision) FROM team_versions WHERE scope=?) AS team,'+
    '(SELECT revision FROM global_team_libraries WHERE id=?) AS library,'+
    '(SELECT mode FROM project_guards WHERE owner=? AND source=?) AS guard,'+
    '(SELECT revision FROM studio_projects WHERE scope=?) AS studio');
  const library=hash(stable(['studio/v1',actor.owner,actor.source]));
  let revision,seen,tag,lead,seqs=[],more=false,digests={},nextCheck=0;
  function marker(now){
    const status=[];
    // Liveness and catalog availability can change without a project event.
    for(const s of store.network?.clients.values()||[]){
      status.push([s.id,!!s.metrics&&s.at>now-store.network.lifetime&&s.info.expires>now,
        s.info.adapters.map(a=>[a.id,a.status])]);
    }
    return JSON.stringify([meta.get(key,library,actor.owner,actor.source,key),status]);
  }
  function poll(hosting,force=false){
    const now=Date.now(),first=revision===undefined;
    const seq=changes.get(key).seq||0;
    if(!first&&!force&&seq===seen&&now<nextCheck&&hosting===tag)return;
    const version=marker(now);
    nextCheck=now+700;
    if(!first&&!force&&seq===seen&&version===revision){
      if(hosting===tag)return;
      tag=hosting;
      return {type:'snapshot',id,channel,reset:false,parts:{},hostingTag:tag};
    }
    // Messages and their linked metadata are append-only. A normal chat event
    // needn't reconstruct older quotes, scan the role library or read all jobs.
    if(!first&&!force&&seq>seen&&version===revision){
      const types=kinds.all(key,seen);
      if(types.length===1&&types[0].kind==='message'){
        const next=latest(db,key,actor,channel,lead,seqs.at(-1)||0);
        const parts={},result={type:'snapshot',id,reset:false,channel,parts};
        if(next.items.length){
          const drop=Math.max(0,seqs.length+next.items.length-messageLimit);
          seqs=seqs.slice(drop).concat(next.items.map(x=>x.seq));
          more=more||next.more||drop>0;
          parts.messages={drop,append:next.items,after:next.after,more};
          digests.messages=hash(JSON.stringify([seqs,more]));
        }
        if(hosting!==tag)result.hostingTag=hosting;
        seen=seq;tag=hosting;
        if(parts.messages||result.hostingTag)return result;
        return;
      }
    }
    const team=T.state(db,key),roster=T.summary(db,actor,key,team),topics=Chat.topics(request(),key);
    lead=roster.lead;
    const ids=team.enabled?roster.members.map(m=>m.id):T.fixedMembers;
    const selected=channel==='team'||ids.includes(channel)||topics.items.some(x=>x.id===channel)?channel:roster.lead;
    const reset=first||selected!==channel;
    channel=selected;
    const data={health:health(),roster,topics,orders:require('./queue.cjs').list(request(),key),
      crew:store.crew.route(request(),'/crew'),runs:R.list(request('&limit='+limit)),
      messages:latest(db,key,actor,channel,roster.lead),archives:Chat.messages(request('&archive=direct'))};
    const parts={},digestsNext={},nextSeqs=data.messages.items.map(row=>row.seq);
    for(const [name,value] of Object.entries(data)){
      const digest=digestsNext[name]=hash(JSON.stringify(name==='messages'?[nextSeqs,value.more]:value));
      if(!reset&&digest===digests[name])continue;
      parts[name]=name==='messages'&&!reset?messageDiff(seqs,value):value;
    }
    const result={type:'snapshot',id,reset,channel,parts};
    if(reset||hosting!==tag)result.hostingTag=hosting;
    seqs=nextSeqs;more=data.messages.more;
    revision=version;seen=seq;tag=hosting;digests=digestsNext;
    if(force||reset||result.hostingTag||Object.keys(parts).length)return result;
  }
  return {id,poll};
}
module.exports={open,hostingTag};
