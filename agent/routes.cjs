'use strict';
const {reject}=require('./contracts.cts');
const {bind}=require('./bindings.cjs');
const {dispatch,command,control}=require('./simulation.cjs');
const {record,run,events,list,scope}=require('./records.cjs');
const {teamRoute}=require('./teams.cjs');
const {review,application}=require('./reviews.cjs');
function route(req) {
  const {method,url,store,actor}=req,path=url.pathname.slice('/api/agent'.length);
  if(/^\/breakdowns(?:\/|$)/.test(path))return require('./breakdowns.cjs').route(req,path);
  if(/^\/rules(?:\/|$)/.test(path))return require('./rule-model.cjs').route(req,path);
  if(/^\/notifications(?:\/|$)/.test(path))return store.notices.route(req,path);
  if(/^\/terminals(?:\/|$)/.test(path)){
    if(!store.terminals){
      if(method==='GET'&&path==='/terminals')return {configured:false,items:[],grants:[],history:[]};
      reject(403,'TERMINAL_OFF','本机服务未开放终端。');
    }
    return store.terminals.route(req,path);
  }
  if(/^\/nodes(?:\/|$)/.test(path)){
    require('./actors.cjs').owner(actor);
    if(!store.network){
      if(method==='GET'&&path==='/nodes')return {enabled:false};
      reject(403,'HUB_DISABLED','只允许在独立的已认证主控上进行设备操作。');
    }
    return store.network.route(req,path);
  }
  if(path==='/host-snapshot'||/^\/hosting(?:\/|$)/.test(path))return require('./hosted.cjs').route(req,path);
  if(/^\/capacity(?:\/|$)/.test(path))return require('./capacity.cjs').route(req,path);
  if(/^\/supervision(?:\/|$)/.test(path))return require('./supervision.cjs').route(req,path);
  if(/^\/cycles(?:\/|$)/.test(path))return require('./cycles.cjs').route(req,path);
  if(/^\/api-shapes(?:\/|$)/.test(path))return store.apiShapes.route(req,path);
  if(/^\/(?:sources|changes|assurance|delivery|versions|restorations|external-review)(?:\/|$)/.test(path))return store.engine.route(req,path);
  if(/^\/(?:knowledge|context|handover)(?:\/|$)/.test(path))return require('./knowledge.cjs').knowledge(req,path);
  if(/^\/(?:messages|topics|orders|queue|meetings|seats|attachments|bulletins|directives|calls|stream-ticket|controls\/(?:project|all))(?:\/|$)/.test(path))
    return require('./cooperation.cjs').cooperate(req,path);
  require('./actors.cjs').owner(actor);
  if(path==='/snapshot'&&method==='GET')return req.stream.snapshot(req);
  if(/^\/project-import(?:\/|$)/.test(path))return require('./project-import.cjs').route(req,path);
  if(/^\/global-team(?:\/|$)/.test(path))return require('./global-team.cjs').route(req,path);
  if(/^\/studio(?:\/|$)/.test(path))return require('./studio.cjs').route(req,path);
  if(/^\/crew(?:\/|$)/.test(path)&&store.crew)return store.crew.route(req,path);
  if(path==='/execution/revoke'&&method==='POST'){
    const result=req.local.route(req,path);req.calls.stopChannel(scope(actor,req.body));return result;
  }
  if(path==='/execution'||path.startsWith('/execution/'))return req.local.route(req,path);
  const teams=path.match(/^\/teams(?:\/(roster|export|preview|import|probe|defaults))?$/);
  if(teams&&(!teams[1]||method==='GET'&&['roster','export'].includes(teams[1])||method==='POST'&&['preview','import','probe','defaults'].includes(teams[1])))
    return teamRoute(req,scope(actor,method==='GET'?Object.fromEntries(url.searchParams):req.body),teams[1]);
  if(method==='GET'){
    if(path==='/events')return events(req);
    if(path==='/runs')return list(req);
    const id=path.match(/^\/runs\/([a-f0-9-]+)$/);
    if(id)return record(run(store.db,actor,id[1]));
  } else if(method==='POST') {
    if(path==='/bindings')return bind(req);
    if(path==='/runs')return ['codex','opencode'].includes(req.body.executor)?req.local.dispatch(req):dispatch(req);
    if(path==='/controls'){
      const result=control(req);
      req.local.control(scope(actor,req.body),result.mode);
      store.crew?.control(scope(actor,req.body),result.mode);
      store.remoteJobs?.control(scope(actor,req.body),result.mode);
      if(result.mode==='stopped')store.terminals?.stopAgents(scope(actor,req.body));
      if(result.mode==='stopped')req.calls.stopChannel(scope(actor,req.body));
      return result;
    }
    const runRoute=path.match(/^\/runs\/([a-f0-9-]+)\/(actions|reviews)$/);
    if(runRoute){
      if(runRoute[2]==='reviews')return review(req,runRoute[1]);
      const row=run(store.db,actor,runRoute[1]);
      if(row.executor==='node'){
        if(!store.remoteJobs)reject(409,'HUB_DISABLED','请在原主控核对执行端。');
        return store.remoteJobs.command(req,row);
      }
      if(row.executor==='workspace')reject(409,'WORKSPACE','请到工程交付页核对、撤回或建立修复单。');
      return row.plan?req.local.command(req,row):command(req,row.id);
    }
    const app=path.match(/^\/applications\/([a-f0-9-]+)\/(prepare|ack)$/);
    if(app)return application(req,app[1],app[2]);
  }
  reject(404,'NOT_FOUND','操作不存在或当前版本尚未提供。');
}
module.exports={route};
