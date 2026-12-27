'use strict';
const {randomUUID}=require('node:crypto');
function notebook(a){
  const {call,s,query}=a;
  const post=(path,body,status=200,seat)=>call(path,{...s,...body},status,seat||{});
  const get=(path,params={},status=200,seat)=>call(path+query+'&'+new URLSearchParams(params),undefined,status,seat||{});
  const draft=(doc={},scope={},seat,status=200)=>post('/knowledge',{layer:'project',...scope,
    doc:{title:'传输协议',category:'interface',content:'# 上传编号\n每次重试复用编号',source:'实例会议',automatic:true,...doc}},status,seat);
  const update=(k,doc={},seat,status=200)=>draft(doc,{id:k.id,expected:k.epoch},seat,status);
  const read=(k,seat,status=200,revision)=>get('/knowledge',{id:k.id,...revision?{revision}:{}},status,seat);
  const change=(k,action,extra={},status=200,seat)=>post('/knowledge/'+action,{id:k.id,expected:k.epoch,reason:'依据已复核',...extra},status,seat);
  const approve=(k,seat,status=200)=>change(k,'approve',{},status,seat);
  const settings=async(task='b')=>get('/context',{task});
  const configure=(options={},expected=0,status=200,task='b')=>post('/context',{task,expected,config:{mode:'auto',limit:16384,...options}},status);
  const preview=(extra={},status=200)=>post('/context/preview',{member:'gamma',task:'b',...extra},status);
  const plan=async (member='gamma',task='b',status=200,scenario='success')=>{
    const b=await a.freeze(task);
    return call('/runs',{bindingId:b.bindingId,expectedRevision:b.revision,executor:'mock',mode:'stage',scenario,member,requestId:randomUUID()},status);
  };
  const checkpoint=(id,status=200)=>post('/handover/check',{id},status);
  return {get,post,draft,read,approve,update,change,configure,settings,preview,plan,checkpoint};
}
const exampleSkill={title:'交付清点',source:'本项目自编',category:'skill',content:'审查 {{task}}，只列出证据，内容 {{input}}',
  automatic:true,skill:{version:'1.0.0',license:'MIT',rights:['text'],channels:['mock','opencode','codex'],models:[]}};
const sample={task:'样例 A',input:'版本 2',expected:'审查 样例 A'};
module.exports={notebook,exampleSkill,sample};
