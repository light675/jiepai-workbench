'use strict';
const {safeText}=require('./workbox.cjs');
const T=require('./teams.cjs');

// Only a leading top-level summary may be displayed before final validation.
// No actions, candidate files, provider diagnostics or thought events belong in a preview.
function summaryPrefix(raw){
  if(typeof raw!=='string'||!raw||raw.length>98304)return '';
  const start=/^\s*(?:\x60\x60\x60(?:json)?\s*)?\{\s*"summary"\s*:\s*"/i.exec(raw);
  if(!start)return '';
  let cursor=start[0].length,stop=cursor;
  while(cursor<raw.length&&cursor-start[0].length<=24000){
    const c=raw[cursor++];
    if(c==='"')break;
    if(c==='\\'){
      if(cursor===raw.length)break;
      if(raw[cursor++]==='u'){
        if(cursor+4>raw.length)break;
        cursor+=4;
      }
    }
    stop=cursor;
  }
  try{
    const text=JSON.parse('"'+raw.slice(start[0].length,stop)+'"').trimStart().replace(/[\uD800-\uDBFF]$/,'');
    if(text.length>4000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))return '';
    // Also guard obvious partial credentials before safeText can recognize a complete one.
    if(/(?:\b(?:sk-|gh[pousr]_|github_pat_|AKIA|Bearer\s+)|-----BEGIN |\b(?:token|secret|cookie|passwd|api[_ -]?key|password|authorization|access[_ -]?token|密钥|密码)\s*["']?\s*[:=]|https?:\/\/[^/\s]+:[^/\s]|(?:[a-z]:\\Users\\|\/(?:home|Users)\/))/i.test(text))return '';
    return safeText(text);
  }catch{return '';}
}
const issue=(code,message)=>({ready:false,code,message});
function readiness(req,key,{gt,flags,allowed,memberMode,mode,remote}){
  const {store}=req,{db}=store;
  const projectMode=mode(key),{team,ids}=T.roster(db,key);
  const library=team.enabled&&gt.library?.(req);
  const isStudio=team.enabled&&T.studio(db,key);
  const efforts=require('./crew-effort.cjs').list(req,key,gt,team,library);
  const ready=library&&isStudio&&gt===require('./global-team.cjs')?gt.readyMembers(req,key,library,team):null;
  const byId=new Map(team.config?.members.map(m=>[m.id,m])||[]);
  function check(id){
    const member=byId.get(id),status=memberMode(key,id);
    if(!member||!isStudio)return issue('TEAM','请在「团队与资源」中给本项目应用团队。');
    if(projectMode==='stopped'||status==='stopped')return issue('STOPPED',status==='stopped'?'该成员已停止，请重新启用。':'项目已停止，请先恢复项目。');
    if(flags.simulate||(!remote&&!flags.real))return issue('DISABLED','这个工作区未开启真实模型调用，消息只会保存。');
    if(!(ready?ready.has(id):allowed(req,key,id))){
      const assigned=library?.roles.find(r=>r.kind===member.kind)?.models;
      if(!assigned?.length){
        const suffix=library&&!library.chat?'，并在「AI 工具」开启角色对话':'';
        return issue('NO_MODEL','请为'+member.name+'选择模型'+suffix+'，再应用团队。');
      }
      if(!library.chat)return issue('CHAT_OFF','请在「AI 工具」打开「允许角色使用所选模型对话」并保存。');
      if(!member.models?.length)return issue('APPLY_TEAM','角色已选模型，请将所选团队应用到本项目。');
      const model=team.config.models.find(m=>m.id===member.models[0]);
      const tool=gt.sourceForMember?.(library,team,id)?.source;
      if(!tool)
        return issue('APPLY_TEAM','项目仍在使用旧模型，请重新应用团队。');
      if(!tool.catalog.includes(model?.name)&&tool.reason)
        return issue('MODEL_UNAVAILABLE',tool.reason+' 请刷新 AI 工具目录，或为该角色重新选模。');
      return issue('MODEL_UNAVAILABLE','当前账号不能使用该模型，请刷新 AI 工具目录，重新选模并应用团队。');
    }
    const effort=efforts[id];
    if(effort&&effort.value!=='default'&&!effort.levels.includes(effort.value))
      return issue('EFFORT','推理档位已不可用，请重新选择或恢复「跟随模型」。');
    if(projectMode==='paused'||status==='paused')return issue('PAUSED','对话已暂停。发送后会排队，恢复后才会回复。');
    if(remote){
      if(store.remoteJobs?.enabled?.()===false)return issue('DISABLED','工作端当前停止派发，消息只会保存。');
      const model=team.config.models.find(m=>m.id===member.models[0]);
      if(model){
        const s=store.network.clients.get(model.node);
        if(!s?.metrics||s.at<=Date.now()-store.network.lifetime||s.info?.expires<=Date.now())
          return issue('OFFLINE','执行端离线或授权过期，发送后将等待工作端。');
        const source=library&&gt.sourceForMember?.(library,team,id)?.source;
        if(source&&s.info?.adapters){
          const adapter=s.info.adapters.find(a=>a.id===source.adapter);
          if(!adapter||adapter.status==='unavailable'||adapter.model==='@role'&&
              ['connected','tested'].includes(adapter.status)&&!adapter.catalog?.includes(model.name))
            return issue('MODEL_UNAVAILABLE','已选工具或模型不可用，请在「AI 工具」刷新目录并核对登录。');
        }
      }
    }
    return {ready:true,code:'READY',message:''};
  }
  return {efforts,readiness:Object.fromEntries(ids.map(id=>[id,check(id)]))};
}
module.exports={readiness,summaryPrefix};
