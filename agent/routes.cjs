'use strict';
const {reject}=require('./contracts.cts');
const {bind}=require('./bindings.cjs');
const {dispatch,command,control}=require('./simulation.cjs');
const {record,run,events,list,messages,scope}=require('./records.cjs');
const {teamRoute}=require('./teams.cjs');
const {review,application}=require('./reviews.cjs');
function route(req) {
  const {method,url,store,actor}=req,path=url.pathname.slice('/api/agent'.length);
  const teams=path.match(/^\/teams(?:\/(roster|export|preview|import|probe))?$/);
  if(teams&&(!teams[1]||method==='GET'&&['roster','export'].includes(teams[1])||method==='POST'&&['preview','import','probe'].includes(teams[1])))
    return teamRoute(req,scope(actor,method==='GET'?Object.fromEntries(url.searchParams):req.body),teams[1]);
  if(method==='GET'){
    if(path==='/events')return events(req);
    if(path==='/runs')return list(req);
    if(path==='/messages')return messages(req);
    const id=path.match(/^\/runs\/([a-f0-9-]+)$/);
    if(id)return record(run(store.db,actor,id[1]));
  } else if(method==='POST') {
    if(path==='/bindings')return bind(req);
    if(path==='/runs')return dispatch(req);
    if(path==='/controls')return control(req);
    if(path==='/messages')return messages(req);
    const runRoute=path.match(/^\/runs\/([a-f0-9-]+)\/(actions|reviews)$/);
    if(runRoute)return runRoute[2]==='actions'?command(req,runRoute[1]):review(req,runRoute[1]);
    const app=path.match(/^\/applications\/([a-f0-9-]+)\/(prepare|ack)$/);
    if(app)return application(req,app[1],app[2]);
  }
  reject(404,'NOT_FOUND','操作不存在或当前版本尚未提供。');
}
module.exports={route};
