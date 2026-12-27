'use strict';
const {randomUUID}=require('node:crypto');
const {demo}=require('./cycles.cjs');
const A=require('../agent/automation-policy.cjs'),S=require('../agent/schedule.cjs');
const tz='Asia/Shanghai',wall=ms=>S.wall(ms,tz);
function ruleClient(a,base=Date.now()){
  const time=Math.floor(base/S.minute)*S.minute,now=base;
  const grant=(extra={},revision=0,status=200,seat)=>a.post('/rules/policy',{hostId:a.h.id,expectedRevision:revision,confirmed:true,
    spec:extra.enabled===false?{enabled:false}:{...A.draft(),enabled:true,allow:A.actions,expires:time+8*S.day,...extra}},status,seat);
  function draft(extra={}){
    return {name:'示例巡检',template:'custom',action:{type:'inspect'},schedule:{kind:'interval',tz,from:wall(time+60000),until:wall(time+7*S.day),
      missed:'merge',window:null,every:1,unit:'minute'},filters:[],combine:'all',dependencies:[],stableSeconds:0,maxRuns:30,parallel:1,
      overlap:'merge',stop:{kind:'limit'},event:null,...extra};
  }
  function trigger(kind,at=time,extra={}){return {kind,tz,from:wall(at),until:wall(time+7*S.day),missed:'merge',window:null,...extra};}
  const input=(spec=draft(),extras={})=>({spec,expectedRevision:0,id:null,policyRevision:1,...extras});
  const previewRule=(body=input(),status=200,seat)=>a.post('/rules/preview',body,status,seat);
  const saveRule=async(body=input(),seat,changes={},status=200)=>{
    const proof=changes.proof||(await previewRule(body,200,seat)).proof;
    const request={...body,confirmed:true,requestId:randomUUID(),proof,...changes};
    return {...await a.post('/rules/save',request,status,seat),request};
  };
  const decide=(op,r,seat,status=200)=>a.post('/rules/'+op,{id:r.id,expectedRevision:r.revision,requestId:randomUUID(),confirmed:true},status,seat);
  const rules=(seat,status=200)=>a.get('/rules',{},status,seat);
  const tick=(ms=0)=>a.server.runtime.advance(time+ms);
  const parse=(input,status=200,seat)=>a.post('/rules/parse',{input,tz},status,seat);
  return {...a,time,now,draft,grant,trigger,input,previewRule,saveRule,decide,rules,tick,parse};
}
async function setup(t,extra={},options={}){
  const a=ruleClient(await demo(t,options));
  if(extra)await a.grant(extra);
  return a;
}
module.exports={ruleClient,setup,tz,wall};
