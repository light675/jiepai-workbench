'use strict';
// Tool discovery is scoped to the current workstation identity. A scan is not a
// grant to read project files. Neither a program path nor an endpoint is accepted
// from a browser. CLI responses are projected to model identifiers only.
const fs=require('node:fs'),path=require('node:path');
const {hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const {ensure,reject,noCredentials}=require('./contracts.cts');
const {messages}=require('./cli.cjs');
const Roles=require('./role-models.cjs'),P=require('./permit.cjs');
const {directory}=require('./opencode-profile.cjs');
const busy=new WeakSet(),checks=new WeakMap();
const title={codex:'Codex CLI',opencode:'OpenCode CLI',ollama:'Ollama',agy:'Antigravity CLI (agy)'};
function programs(){
  const win=process.platform==='win32';
  const dirs=(process.env.PATH||'').split(path.delimiter).map(s=>s.trim().replace(/^"|"$/g,'')).filter(s=>path.isAbsolute(s)&&!s.startsWith('\\\\'));
  if(win&&path.isAbsolute(process.env.LOCALAPPDATA||''))dirs.push(path.join(process.env.LOCALAPPDATA,'agy','bin'));
  return Object.keys(title).filter(name=>dirs.some(dir=>{
    const bin=name+(win?'.exe':'');
    const options=[path.join(dir,bin)];
    if(win&&name==='opencode')options.push(path.join(dir,'node_modules','@opencode','cli','bin',bin));
    return options.some(file=>{try{return fs.lstatSync(file).isFile();}catch{return false;}});
  }));
}
function clean(list,channel,publicList=false){
  const out=[];
  for(const v of list||[]){
    try{
      if(channel==='agy'){if(!Roles.agyId(v))continue;}
      else if(channel==='codex'){if(!Roles.codexId(v))continue;}
      else Roles.identifier(v);
      noCredentials(v);out.push(v);
    }catch{/* ignore malformed entries and CLI diagnostics */}
  }
  const names=Array.from(new Set(out));
  ensure(names.length<=(publicList?32768:8192)&&Buffer.byteLength(JSON.stringify(names))<=(publicList?2*1024:512)*1024,'模型列表过大。');
  return names;
}
// This opt-in metadata endpoint is the catalog documented by OpenCode.
// Never project API URLs, credentials or suggested commands from its response.
async function publicCatalog(request=globalThis.fetch){
  const max=16*1024*1024;
  const response=await request('https://models.dev/api.json',{
    method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000),
    headers:{Accept:'application/json'}
  });
  ensure(response.ok&&response.body&&Number(response.headers.get('content-length')||0)<=max);
  let length=0;const buffers=[];
  for await(const chunk of response.body){
    length+=chunk.length;ensure(length<=max);buffers.push(chunk);
  }
  const data=JSON.parse(Buffer.concat(buffers).toString('utf8'));
  const ids=[];
  for(const [p,provider] of Object.entries(data)){
    if(!/^[a-zA-Z0-9][a-zA-Z0-9_.+-]{0,79}$/.test(p)||!provider?.models||Array.isArray(provider.models))continue;
    for(const [id,model] of Object.entries(provider.models)){
      if(!model||typeof model!=='object'||model.status==='deprecated')continue;
      const output=model.modalities?.output;
      if(Array.isArray(output)&&!output.includes('text'))continue;
      ids.push(p+'/'+id);ensure(ids.length<=32768);
    }
  }
  const names=clean(ids,'opencode',true);
  ensure(names.length>0);return names.sort();
}
async function enrich(row,check,previous,fetchCatalog=publicCatalog){
  const available=clean(row.fixed?[row.fixed]:check.catalog,row.channel);
  if(!available.length)throw Object.assign(Error(),{reason:'NO_MODEL'});
  const version=String(check.version||'').slice(0,48);
  noCredentials([available,version]);
  const result={...row,catalog:available,version,at:Date.now(),reason:''};
  if(!row.publicCatalog||row.remote&&!row.canPublic)return result;
  result.available=available;
  try{
    const upstream=await fetchCatalog();
    result.catalog=clean([...available,...upstream],row.channel,true);
    result.publicAt=result.at;
  }catch{
    result.reason='公开目录暂不可用，已保留工作端 CLI 的可用模型。';
    if(previous?.publicAt){
      result.catalog=clean([...available,...previous.catalog],row.channel,true);
      result.publicAt=previous.publicAt;
      result.reason='公开目录刷新失败，已更新工作端 CLI 并保留上次公开目录。';
    }
  }
  return result;
}
function tools(req){
  const {store,actor,local}=req,result=[];
  if(store.network){
    const network=store.network;
    const rows=store.db.prepare("SELECT * FROM devices WHERE owner=? AND source=? AND status='paired' ORDER BY created_at,id LIMIT 200").all(actor.owner,actor.source);
    for(const d of rows){
      if(hash(d.capabilities)!==d.digest)continue;
      const cap=JSON.parse(d.capabilities),client=network.clients.get(d.id);
      const live=!!(client?.metrics&&client.session===d.session&&client.at>Date.now()-network.lifetime&&cap.expires>Date.now());
      for(const a of cap.adapters){
        if(!['codex','opencode','agy'].includes(a.type)||!a.quota)continue;
        const id=hash(stable(['remote',d.id,d.revision,cap.policy,a.id,a.quota]));
        result.push({id,nodeId:d.id,nodeName:d.name,remote:true,adapter:a.id,channel:a.type,
          provider:a.quota.provider,account:a.quota.alias,label:title[a.type],mode:a.write?'patch':'read',
          localOnly:a.terms==='local',dynamic:Roles.catalogRole(a),canPublic:Roles.dynamic(a),live,ready:live,
          reason:!live?'工作端离线或许可到期':'',fixed:a.model!=='@role'?a.model:''});
      }
    }
    return result;
  }
  const installed=new Set(programs());
  let cfg,reason='程序已安装，尚无工作端许可。';
  try{cfg=local.policy.inventory();}
  catch(e){if(e.expose)reason=e.message;}
  for(const r of cfg?.resources||[]){
    let localOnly=r.terms==='local',ready=true,why='';
    try{
      localOnly=localOnly||!!directory(r).localOnly;
      if(!local.driver.fixture&&!fs.lstatSync(r.exe).isFile())throw Error();
    }catch{ready=false;why='程序或专用账号配置不可用。';}
    installed.delete(r.channel);
    if(localOnly)installed.delete('ollama');
    const id=toolId(cfg,r);
    result.push({id,nodeId:'local',nodeName:'本机',remote:false,adapter:r.id,channel:r.channel,
      provider:r.provider,account:r.alias,label:localOnly?'Ollama · OpenCode':title[r.channel],
      localOnly,mode:r.mode,dynamic:Roles.dynamic(r)||Roles.codexRole(r)||Roles.agyRole(r),ready,live:ready,reason:why,
      publicCatalog:r.id==='opencode-catalog'&&Roles.dynamic(r)&&!localOnly,
      fixed:r.model!=='@role'?r.model:''});
  }
  if(cfg?.agyUnavailable)installed.add('agy');
  for(const name of installed)result.push({id:hash('unregistered/'+name),nodeId:'local',nodeName:'本机',
    remote:false,channel:name,label:title[name],ready:false,live:false,account:'',
    reason:name==='agy'&&cfg?'请在本机重新核对 agy 安装位置和程序许可。':reason});
  return result;
}
function merged(req,data){
  const sources=tools(req);
  const list=sources.map(s=>{
    const old=data.scans.find(x=>x.id===s.id);
    return {...s,selected:!!old,at:old?.at||0,version:old?.version||'',catalog:old?.catalog||[],reason:s.reason||old?.reason||'',
      ...(s.publicCatalog||s.canPublic&&old?.publicCatalog?{publicCatalog:true,available:old?.available||[],publicAt:old?.publicAt||0}:{})};
  });
  // Do not silently drop a previous assignment when a laptop is disconnected.
  for(const old of data.scans)if(!list.some(s=>s.id===old.id))list.push({...old,available:[],selected:true,live:false,ready:false,reason:'工作端已移除或许可有变，请重新扫描。'});
  return list;
}
// The optional agy pin has its own lifetime. Its presence must not change any
// of the existing source IDs or grant access to existing project directories.
function toolId(cfg,r){
  const key=['local',cfg.policyHash,r.id];
  if(Roles.agyRole(r))key.push(r.exe,r.binaryHash);
  return hash(stable(key));
}
const configured=(cfg,s)=>cfg?.resources?.find(r=>r.id===s.adapter&&toolId(cfg,r)===s.id);
function details(req,source,fresh=false){
  const {local,store}=req;
  let pool=checks.get(store);
  if(!pool){pool=new Map();checks.set(store,pool);}
  const x=pool.get(source.id);
  if(x?.loading)return x.loading;
  if(!fresh&&x&&x.at>Date.now()-540000&&(!x.hostId||local.policy.liveHost(x.hostId)))return Promise.resolve(x);
  const cfg=local.policy.inventory(),item=configured(cfg,source);
  if(!item)reject(403,'TOOL_CHANGED','允许的工具已变化，请重新扫描。');
  const pending=local.policy.inspectTool(item.id,cfg.policyHash).then(result=>{
    pool.set(source.id,result);return result;
  },err=>{pool.delete(source.id);throw err;});
  pool.set(source.id,{loading:pending});return pending;
}
async function scan(req,data,selected,includeUpstream=false){
  const {store}=req,sources=tools(req);
  ensure(typeof includeUpstream==='boolean');
  let publicRequest;
  const upstream=()=>publicRequest??=(store.network&&process.platform==='linux'&&
    process.env.JIEPAI_INTAKE_SOCKET==='/run/jiepai-intake.sock'?
    require('./project-import.cjs').publicModels('/run/jiepai-intake.sock'):publicCatalog());
  ensure(Array.isArray(selected)&&selected.length<=64&&new Set(selected).size===selected.length&&
    selected.every(id=>sources.some(s=>s.id===id&&s.ready)||data.scans.some(s=>s.id===id)),'请重新核对 AI 工具。');
  if(busy.has(store))reject(409,'SCANNING','正在读取上游模型目录。');
  busy.add(store);
  try{
    const groups=new Map(),outputs=new Map();
    for(const id of selected){
      const row=sources.find(x=>x.id===id);
      if(!row?.ready){
        outputs.set(id,{...data.scans.find(x=>x.id===id),reason:'工作端不可用，保留上次目录。'});continue;
      }
      if(row.canPublic)row.publicCatalog=includeUpstream;
      const queue=row.remote?row.nodeId:id;
      if(!groups.has(queue))groups.set(queue,[]);
      groups.get(queue).push(row);
    }
    const queues=Array.from(groups.values());
    async function next(){
      while(queues.length){
        for(const row of queues.shift()){
          try{
            const check=row.remote?await store.remoteProbes.catalog(req.actor,row.nodeId,row.adapter):await details(req,row,true);
            outputs.set(row.id,await enrich(row,check,data.scans.find(x=>x.id===row.id),upstream));
          }catch(e){
            const prev=data.scans.find(x=>x.id===row.id);
            const reason=row.channel==='agy'&&e.reason==='CHANGE'?'agy 已更新，请在本机重新登记程序指纹后刷新目录。':
              e.code==='CHECK_WAIT'?'工作端正忙，请稍后刷新。':messages[e.reason]||'目录获取失败，检查程序和登录状态后重试。';
            const retained=row.canPublic&&!row.publicCatalog?prev?.available||prev?.catalog:prev?.catalog;
            outputs.set(row.id,{...prev,...row,catalog:retained||[],at:prev?.at||0,version:prev?.version||'',reason});
          }
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(3,queues.length)},next));
    const rows=selected.map(id=>outputs.get(id));
    ensure(Buffer.byteLength(JSON.stringify(rows))<=4*1024*1024,'目录超过全局容量，请减少同时启用的工具。');
    return rows;
  }finally{busy.delete(store);}
}
// Read-only, text-only invocation for an explicitly approved role. This never
// constructs an execution_grant or touches a project directory, even in preview.
async function chat(req,key,memberId,source,team,modelId){
  const {actor,local}=req,cfg=local.policy.inventory(),r=configured(cfg,source);
  if(!r||r.mode!=='read'||!cfg.spaces)reject(403,'TEXT_ONLY','纯文本对话需要已确认的本机只读通道。');
  const E=require('./resource-policy.cjs'),refs=E.validate(team.config);
  const member=refs.members.get(memberId),model=refs.models.get(modelId);
  const node=refs.nodes.get(model?.node),account=refs.accounts.get(model?.account);
  if(!member||!model||!member.models.includes(modelId)||!P.match(r,model,node,account))
    reject(403,'TOOL_CHANGED','角色与所选的工作端配置不符。');
  const rights=E.inspect(team.config,member,refs,actor);
  const perms=rights.nodes.find(n=>n.id===node.id)?.grants||[];
  if(!perms.includes('read')||(!source.localOnly&&!perms.some(x=>['network','inference'].includes(x))))
    reject(403,'NO_ROLE_ACCESS','该角色没有使用所选模型的权限。');
  const check=await details(req,source);
  if(check.fixture!==local.driver.fixture||check.stage!=='connected'||check.at<Date.now()-600000)
    reject(409,'PROBE_REQUIRED','请重新核对工具。');
  let resource=r;
  if(Roles.dynamic(r)||Roles.codexRole(r)||Roles.agyRole(r)){
    const pick=Roles.ordered({db:req.store.db,actor,member,account,candidates:[model],
      catalog:check.catalog,limits:rights.limits,localOnly:check.localOnly===true});
    resource=Roles.resolve(r,pick.selected);
    if(check.hostId)resource.installedLocal=check.installedLocal;
    rights.models.find(x=>x.id===model.id).quota=pick.quota;
  }
  return {resource,check,model,node,account,m:member,team,rights,textOnly:true,tool:source.id,
    cfg:{files:[],write:[],expiresAt:cfg.expiresAt,policyHash:cfg.policyHash},
    g:{id:source.id,expires_at:cfg.expiresAt}};
}
module.exports={tools,merged,scan,configured,chat,clean,publicCatalog,enrich};
