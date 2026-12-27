'use strict';
// https://antigravity.google/docs/cli/headless/
// https://antigravity.google/docs/permissions/
// One request on stdin, one terminal result. The CLI manages its own account.
const Roles=require('./role-models.cjs');
const {noCredentials}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const features=['--model','--input-format','--output-format','--settings','--no-server','--disable-slash-commands','--sandbox','stream-json'];
const settings=JSON.stringify({
  agentMode:'',toolPermission:'strict',allowNonWorkspaceAccess:false,useG1Credits:false,
  permissions:{allow:[],ask:[],deny:['command(*)','unsandboxed(*)','read_file(*)','write_file(*)','read_url(*)','execute_url(*)','mcp(*)']}
});
function argsFor(model){
  return ['--no-server','--disable-slash-commands','--sandbox','--model',model,
    '--input-format','stream-json','--output-format','stream-json','--settings',settings];
}
function stdin(input){
  return JSON.stringify({event:'user',message:{content:input}})+'\n';
}
function models(stdout){
  const names=new Set();
  // agy models prints an ID and a human-readable name separated by a tab.
  for(const row of stdout.split(/\r?\n/)){
    const parts=row.split('\t');
    if(parts.length!==2||!parts[1].trim()||!Roles.agyId(parts[0]))continue;
    try{noCredentials(parts[0]);names.add(parts[0]);}catch{/* Never expose diagnostics. */}
  }
  return [...names];
}
function observer({emit,parse,metrics,failure,classify,expectedModel}){
  let session,observedModel=null,stats=null,output,reason='',progress=false;
  function stop(code='INVALID_OUTPUT'){
    reason=code;
    throw failure(code);
  }
  function observe(line){
    if(reason)return;
    let e;
    try{e=JSON.parse(line);}catch{stop();}
    if(!e||typeof e!=='object'||output)stop();
    if(e.event==='init'){
      if(session||typeof e.conversation_id!=='string'||!e.conversation_id||e.conversation_id.length>256||
          e.init?.permission_mode!=='strict')stop();
      if(!Roles.agyId(e.init.model)||expectedModel&&expectedModel!==e.init.model)stop('MODEL_MISMATCH');
      session=e.conversation_id;observedModel=e.init.model;
      emit({name:'start',note:'Antigravity 已建立只读会话'});
      return;
    }
    if(e.event==='error')stop(classify(line.slice(0,4000)));
    if(!session)stop();
    if(e.event==='step_update'){
      const step=e.step_update;
      if(step?.conversation_id!==session||step.tool_name||step.tool_info||step.subagent_info||
          !['user_input','agent_response','checkpoint'].includes(step.step_type))stop();
      if(step.step_type==='agent_response'&&!progress){
        progress=true;
        emit({name:'response',note:'已收到回答片段'});
      }
      return;
    }
    const result=e.result;
    if(e.event!=='result'||result?.conversation_id!==session)stop();
    if(result.status!=='SUCCESS')stop(classify(line.slice(0,4000)));
    if(result.model!==undefined&&result.model!==observedModel)stop('MODEL_MISMATCH');
    if(typeof result.response!=='string'||(result.num_turns!==undefined&&result.num_turns!==1))stop();
    try{output=parse(result.response);}catch(err){stop(err.reason);}
    const u=result.usage;
    if(u)stats=metrics({...u,cached_input_tokens:u.cache_read_tokens,reasoning:u.thinking_tokens});
    emit({name:'finish',note:'收到回合结束事件'});
  }
  function result(exit){
    const receipt={code:exit.code,signal:exit.signal,stats,observedModel,sessionRef:session?hash(session):null};
    // The managed process labels an early stop requested by onLine as INVALID_OUTPUT.
    const error=!exit.confirmed?'UNCONFIRMED':
      (exit.stopReason==='INVALID_OUTPUT'&&reason)||exit.stopReason||exit.error||reason||
      (exit.code!==0?classify(exit.stderr):!output?'INVALID_OUTPUT':'');
    return error?{...receipt,error}:{...receipt,output};
  }
  return {observe,result};
}
module.exports={argsFor,stdin,models,features,observer};
