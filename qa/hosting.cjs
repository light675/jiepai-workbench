'use strict';
const {randomUUID}=require('node:crypto');
const {service}=require('./lab.cjs');
const {connect,transfer}=require('./coop.cjs');
const {hash}=require('../agent/database.cjs');
function refs(h){return {hostId:h.id,digest:h.digest,expectedRevision:h.revision};}
function client(a){
  const post=(path,fields={},status=200,seat)=>a.call(path,{...a.s,...fields},status,seat);
  const get=(path='/hosting',data={},status=200,seat)=>a.call(path+a.query+'&'+new URLSearchParams(data),undefined,status,seat);
  const body=(p=a.w.projects[0])=>({project:p,rawDigest:hash(JSON.stringify(p)),version:3});
  const inspect=(data=body(),status=200)=>post('/hosting/inspect',data,status);
  const prepare=async (info={},status=200)=>{
    const spec={...body(),...info},proof=spec.proof||(await inspect(spec)).proof;
    return post('/hosting/prepare',{requestId:randomUUID(),...spec,proof,confirmed:true},status);
  };
  const transition=(op,v,data={},status=200)=>post('/hosting/'+op,{...refs(v),confirmed:true,...data},status);
  const activate=async (v,status=200)=>{const snap=await get();return transition('activate',v,{proof:snap.proof,rawDigest:snap.rawDigest},status);};
  const save=(h,project,changes={},status=200)=>post('/hosting/save',{...refs(h),project,reason:'示例业务编辑',requestId:randomUUID(),...changes},status);
  const apply=(h,id,status=200)=>post('/hosting/apply',{...refs(h),runId:id},status);
  return {...a,body,inspect,activate,prepare,transition,save,apply,get,post};
}
async function setup(t,workspace=transfer(),options={}){
  return client(await connect(await service(t,{manualClock:true,...options}),workspace));
}
module.exports={setup,client,refs};
