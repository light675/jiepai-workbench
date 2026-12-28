'use strict';
// The global library is shared by projects of one signed-in workspace owner.
// Applying resolves a team of role references to project identities, never clones history.
const {randomUUID}=require('node:crypto'),{hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const {object,ensure,choice,integer,string,uuid,noCredentials,reject}=require('./contracts.cts');
const R=require('../dist/agent-roster.js'),T=require('./teams.cjs'),E=require('./resource-policy.cjs');
const Roles=require('./role-models.cjs'),Tools=require('./global-tools.cjs');
const {names,scope}=require('./records.cjs');
const kinds=['director','architect','engineer','tester','auditor','secretary','researcher'];
const copies=['architect','engineer','tester','researcher'];
const fs=require('node:fs'),path=require('node:path'),F=require('./workbox.cjs');
// All members can use the same helpers during authorized work. Keep the
// pre-work defaults and the original meaning of saved opt-outs separately.
const coordination={task:'建立任务',assign:'安排分工',hire:'增派成员'};
const shared={search:'公开资料检索',knowledge:'提交知识库草稿',release:'归档候选版本',
  test:'隔离版本检查','windows-test':'申请 Windows 验证'};
const originalTools={director:Object.keys(coordination),engineer:['release'],
  tester:['test','windows-test'],researcher:['search','knowledge']};
const actions=Object.fromEntries(kinds.map(kind=>[kind,kind==='director'?{...coordination,...shared}:shared]));
const permissions=kind=>Object.keys(actions[kind]||{});
function toolsFor(role){
  return role?.permissions??permissions(role?.kind);
}
// Store canonical Markdown alongside the SQLite snapshot. Each content-addressed
// file can be recovered from a DB backup. A changed file is never trusted as a
// source of execution instructions, nor overwritten by an automatic refresh.
function roleFile(db,library,role){
  ensure(kinds.includes(role.kind)&&/^[a-f0-9]{64}$/.test(library));
  const content=F.safeText(role.md);
  const file=db.location();
  if(!file)return content;
  let dir=F.folder(path.dirname(file));
  const key=hash(stable([library,role.kind,content]));
  for(const part of ['roles',role.kind,key]){
    dir=path.join(dir,part);
    if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700});
    F.folder(dir);
  }
  const target=path.join(dir,'ROLE.md');
  if(!fs.existsSync(target)){
    const tmp=path.join(dir,'.'+randomUUID().slice(0,12));
    fs.writeFileSync(tmp,content,{mode:0o600,flag:'wx'});
    try{fs.renameSync(tmp,target);}
    catch(e){try{fs.unlinkSync(tmp);}catch{}throw e;}
  }
  if(F.regular(target).size!==Buffer.byteLength(content))
    reject(409,'ROLE_FILE','职责文件与已保存版本不符，请在角色页核对后重新导入。');
  const saved=fs.readFileSync(target,'utf8');
  if(saved!==content)reject(409,'ROLE_FILE','角色文档校验失败，请在角色页核对后重新导入。');
  return saved;
}
function resolveRole(db,key,id){
  const m=T.state(db,key).config?.members.find(x=>x.id===id);
  const kind=m?.kind||kinds[T.fixedMembers.indexOf(id)];
  const bound=link(db,key);
  const active=bound&&read(db,bound.library).roles.find(r=>r.kind===kind);
  return {m,kind,bound,active};
}
function allows(db,key,id,action,active=false){
  const {kind,active:role}=resolveRole(db,key,id);
  if(!kinds.includes(kind)||!permissions(kind).includes(action))return false;
  if(active!==true&&!originalTools[kind]?.includes(action))return false;
  return !role||toolsFor(role).includes(action);
}
const labels={director:'总设计师',architect:'架构工程师',engineer:'执行者',tester:'测试工程师',
  auditor:'独立审核员',secretary:'项目秘书',researcher:'技术研究员'};
const duties={
  director:'与用户确定目标和验收标准。用户确认新方案后，立即通过秘书同步完整计划，保留沿用任务的编号和进度，归档失效任务。核对回执再按最新计划安排。开工后拆分任务、协调依赖、派工并核对成果。按用户选择执行当前阶段、连续推进或只做审查。需要时增派执行者、架构工程师、测试工程师和技术研究员。重大决策交给用户。',
  architect:'设计架构、接口和关键算法。说明取舍、依赖与待验证假设，交给执行者可落地的方案。技术路线有重大变动时联系总设计师。',
  engineer:'在分配的工程内实施、修复和自测。保留已有改动，报告改了哪些文件、怎样验证以及遗留风险，交给测试工程师独立验证。',
  tester:'按原始需求独立设计用例，运行功能、回归或性能测试。报告实际命令、结果、失败复现步骤和未验证项。日志很长时提炼关键证据。',
  auditor:'独立核对需求、变更、测试证据和版本。指出风险和遗漏，保留异议，重大问题直接报告用户。独立验证后交给作者落实修正。',
  secretary:'依据用户指令和实测证据同步通用项目面板的任务、进度、版本和 PROJECT.md。自动登记分析和计划中的新待办，无需用户逐项确认，登记不代表开工。用户确认改案后，主动对照完整清单同步调整阶段、沿用任务和新增项，将不再适用的任务归档。不要把旧方案继续列作待办。通知相关成员用户的变更，避免重复通知。通过已配置的进度接口汇报。',
  researcher:'按需检索公开论文、开源项目和文档。核实来源、日期和适用范围，区分证据和推测，将结论与出处写入知识库。'
};
function instructions(kind){
  const handoff=kind==='director'?
    '连续模式下持续调度。每次回报后对照原方案和工程现状，安排剩余工作、亲自接手或推进已确认的下一阶段。成员报错时先核对其实际改动和进程，再调整方案、改派或验证。不要重复已完成的工作。仍有可做事项就继续。目标达成时给出证据，需要用户决定或外部条件时说明缺口。':
    '遇到问题主动处理，必要时请其他成员协助。交接时说明实际成果、证据、剩余问题和下一步建议。无法独立解决时及时告知总设计师，由其调整分工。';
  return '# '+labels[kind]+'\n\n## 任务\n'+duties[kind]+
    '\n\n## 权限\n'+(['director','secretary'].includes(kind)?'讨论中可同步用户已定方案，不实施或验收。':'讨论时只交换意见。')+
    '明确开工后，在用户授权的项目和目标范围内按需选择工具。'+
    '\n\n## 协作\n'+handoff;
}
// Exact fingerprints of the prior built-in templates. A user edit,
// even a single character, always wins. Never rewrite old ROLE.md snapshots.
const shipped={
  director:['585ef51a76d283941102e052665b0d1970824f07e032feba8e3e5a7bdf1cb5d7',
    '663ecef92c5747e5ee8c45e5deada606a70a83fea5bb5269fed704d9bf457dfd',
    '8af26a4800fbf523a7e644690c2fefd10fc541529405b9224808557f6f2c0495'],
  architect:['6302abd9dfab217c4cb7aa98b794e1026fda0a86c0d0dab148dfa381694fe45c',
    'cafc0cf05ad5cb6e17d32ab8bc77f49cb5e56652f788e8ec520ccd6e05c61740'],
  engineer:['deb15a8103da3c3f073080407297428d1015d10c0580560cfa8492e3beb2e0d7',
    'c678d3fbf076c2bd99811391ada2606b13ffe62b6e032320c1a3541bd45da64f'],
  tester:['6c51c0682c95b857688d35b42af06404698d65b0a1088f0b452a68264f544e66',
    'a3f50b2f35d735d18aa4a9312c4abfceac3c988c2f5a22aa6af4d1e38a5f36c9'],
  auditor:['321e70072928faeab6d5ef6bdb4d7a017c9e954ffda3dd8f118da8c40b87744e',
    '4a5ce367e2bfb0975a45533f95096bcc32bb898d2544b9c1278bcd4511e30a7c'],
  secretary:['498382d10811fdd5d37d54392b48cb91d209a371f0eb7bec9b6a31fdd3880500',
    'bed26cca2702bc0665bbd68ceaac639515d000fbd23b8dbad967cca6542db1e2',
    '072bbecc5e923191d7e6c8ebdc8a0c66b2133fb257587dc0fed31b899b797e24',
    'c2cf3454d7b7cd6213cf5521fbc164b55b25c2611a817e847d87a9688ff5a00b'],
  researcher:['7d1e6dbd3dedf4ce32f359bed59657ec11e8f85fca1e9ad1e0f2c35eef823c7d',
    '8b8481180dbe3cfe5d7d2260a1cf53afea88b8d0c3e11de3bff98bc9a8c970e0']
};
function effectiveMd(kind,md){
  return Object.hasOwn(shipped,kind)&&typeof md==='string'&&shipped[kind].includes(hash(md))?instructions(kind):md;
}
const libraryId=actor=>hash(stable(['studio/v1',actor.owner,actor.source]));
const baseId='eb48205d-cdef-4b00-b355-cd35cc191c56';
function initial(){
  return {revision:0,toolVersion:2,scans:[],chat:false,defaultTeam:baseId,
    roles:kinds.map(kind=>({kind,name:R.roles[kind][2],md:instructions(kind),permissions:permissions(kind),models:[]})),
    teams:[{id:baseId,name:'标准团队',roles:[...kinds]}]};
}
function read(db,id){
  const row=db.prepare('SELECT revision,data,digest FROM global_team_libraries WHERE id=?').get(id);
  if(!row)return initial();
  if(hash(row.data)!==row.digest)reject(409,'LIBRARY_CORRUPT','全局配置校验失败，请核对备份。');
  const data=JSON.parse(row.data);
  data.scans=data.scans.map(Tools.confirmed);
  for(const role of data.roles){
    // Legacy lists could only opt out of the tools that were shown. Do not
    // re-enable a user's earlier choice or reset a new opt-out after a scan.
    if(data.toolVersion===undefined&&Array.isArray(role.permissions)){
      const prior=originalTools[role.kind]||[];
      role.permissions=permissions(role.kind).filter(k=>!prior.includes(k)||role.permissions.includes(k));
    }
    role.permissions??=permissions(role.kind);
    role.md=effectiveMd(role.kind,role.md);
  }
  return {...data,toolVersion:2,revision:row.revision};
}
function library(req){return read(req.store.db,libraryId(req.actor));}
function sameRevision(data,expected){
  if(data.revision!==integer(expected))reject(409,'TEAM_CHANGED','团队与资源已更新，请重新打开后再提交。');
}
function save(req,data){
  const {db}=req.store,id=libraryId(req.actor);
  return req.store.write(()=>{
    sameRevision(read(db,id),data.revision);
    const {revision,...payload}=data,text=stable(payload);
    noCredentials(payload);
    for(const role of payload.roles)roleFile(db,id,role);
    db.prepare('INSERT INTO global_team_libraries(id,revision,data,digest,saved_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data,digest=excluded.digest,saved_at=excluded.saved_at')
      .run(id,revision+1,text,hash(text),Date.now());
    return revision+1;
  });
}
function validatePlan(data,input,{retainMissing=false}={}){
  object(input,['roles','teams','chat','defaultTeam']);
  ensure(typeof input.chat==='boolean'&&Array.isArray(input.roles)&&input.roles.length===kinds.length);
  const missing=new Set(kinds);
  for(const role of input.roles){
    object(role,['kind','name','md','models','permissions']);
    ensure(missing.delete(role.kind),'每类角色只能有一个全局定义。');
    string(role.name,40);F.safeText(string(role.md,2000));
    const granted=toolsFor(role);
    ensure(Array.isArray(granted)&&new Set(granted).size===granted.length&&
      granted.every(k=>permissions(role.kind).includes(k)),'工具配置无效，请核对工具名称和团队分工。');
    ensure(Array.isArray(role.models)&&role.models.length<=48,'每个角色最多保留 48 个模型。');
    const seen=new Set();
    const prior=retainMissing&&data.roles.find(r=>r.kind===role.kind);
    for(const ref of role.models){
      object(ref,['tool','name','billing']);
      const source=data.scans.find(s=>s.id===ref.tool);
      const pair=stable([ref.tool,ref.name]);
      // A refresh must not promote a standby or erase billing decisions. Existing
      // unresolved references may be deleted or kept, but never newly assigned.
      const retained=prior&&prior.models.some(x=>x.tool===ref.tool&&x.name===ref.name&&x.billing===ref.billing);
      ensure(source&&(source.catalog.includes(ref.name)||retained)&&!seen.has(pair),'角色模型重复或未在已确认的工具目录中。');
      seen.add(pair);
      if(source.channel==='opencode'&&!source.localOnly&&!Roles.free(ref.name)){
        choice(ref.billing,source.adapter==='opencode-catalog'?['accepted']:['included','accepted']);
      }else ensure(!ref.billing,'该通道不需要计费声明。');
    }
  }
  ensure(Array.isArray(input.teams)&&input.teams.length&&input.teams.length<=64,'请保留 1 至 64 个团队。');
  const ids=new Set(),titles=new Set();
  for(const team of input.teams){
    object(team,['id','name','roles']);
    const normalized=E.normalize(string(team.name,80));
    ensure(!titles.has(normalized)&&!ids.has(uuid(team.id)),'团队名称不可重复。');
    ids.add(team.id);titles.add(normalized);
    ensure(Array.isArray(team.roles)&&team.roles.length<=48&&team.roles.filter(k=>k==='director').length===1,
      '每个团队必须有一位总设计师。');
    for(const kind of team.roles){
      choice(kind,kinds);
      if(!copies.includes(kind))ensure(team.roles.indexOf(kind)===team.roles.lastIndexOf(kind),'总设计师、项目秘书和独立审核员每个团队各限一位。');
    }
  }
  ensure(ids.has(input.defaultTeam),'请选择新项目的默认团队。');
  noCredentials(input);
}
function permitsFor(kind,online){
  const allowed=R.maximum(kind);
  return allowed.filter(k=>!['network','inference'].includes(k)||online||kind==='researcher');
}
function include(cfg,role,source,ref,m,old){
  const remote=source.remote;
  let node=cfg.nodes.find(n=>remote?n.id===source.nodeId:n.type==='local');
  if(!node){
    const prev=old?.nodes.find(n=>n.type==='local');
    node={...R.node(source.nodeName),id:remote?source.nodeId:prev?.id||randomUUID(),type:remote?'remote':'local',
      parallel:32,grants:['read','write','test','network','inference']};
    cfg.nodes.push(node);
  }
  const match=a=>E.normalize(a.provider)===E.normalize(source.provider)&&E.normalize(a.alias)===E.normalize(source.account);
  let account=cfg.accounts.find(match);
  if(!account){
    account={id:old?.accounts.find(match)?.id||randomUUID(),provider:source.provider,alias:source.account};
    cfg.accounts.push(account);
  }
  const equal=x=>x.name===ref.name&&x.node===node.id&&x.account===account.id&&x.channel===source.channel;
  let model=cfg.models.find(equal);
  if(!model){
    model={id:old?.models.find(equal)?.id||randomUUID(),name:ref.name,channel:source.channel,
      enabled:true,node:node.id,account:account.id,endpoint:'',parallel:32};
    if(ref.billing)model.billing={kind:ref.billing};
    else if(source.localOnly&&source.channel==='opencode')model.billing={kind:'included'};
    cfg.models.push(model);
  }else if(ref.billing&&model.billing?.kind!==ref.billing)reject(409,'BILLING_CONFLICT','同一模型的计费确认不一致。');
  if(!m.nodes.includes(node.id))m.nodes.push(node.id);
  if(!m.models.includes(model.id))m.models.push(model.id);
}
function member(cfg,kind,parent,data,existing,old,count=1){
  const role=data.roles.find(r=>r.kind===kind);
  const m=R.member(kind,parent,existing?.id||randomUUID());
  m.name=role.name+(count>1?' '+count:'');m.persona=role.md;m.description=duties[kind];
  m.tokens=1000000000;m.minutes=10080;m.parallel=1;
  let online=false;
  for(const ref of role.models){
    const source=data.scans.find(s=>s.id===ref.tool);
    if(!source||!source.catalog.includes(ref.name))reject(409,'TOOL_CHANGED','请为 '+labels[kind]+' 重新选择可用模型。');
    if(!source.localOnly)online=true;
    include(cfg,role,source,ref,m,old);
  }
  m.grants=permitsFor(kind,online);
  return m;
}
function compose(data,id,current){
  const template=data.teams.find(t=>t.id===(id||data.defaultTeam));
  if(!template)reject(404,'NO_TEAM','团队已移除，请重新选择。');
  const cfg={name:template.name,members:[],nodes:[],accounts:[],models:[],tools:[],
    parallel:48,minutes:10080,tokens:1000000000,cents:0};
  const old=current?.config,available=(old?.members||[]).filter(m=>!m.temporary);
  const counts={};
  const ordered=['director',...template.roles.filter(s=>s!=='director')];
  for(const kind of ordered){
    const i=available.findIndex(x=>x.kind===kind);
    const prior=i>=0?available.splice(i,1)[0]:null;
    counts[kind]=(counts[kind]||0)+1;
    cfg.members.push(member(cfg,kind,cfg.members[0]?.id||'',data,prior,old,counts[kind]));
  }
  // Updating a team's models must not remove a temporary participant or its history.
  for(const prior of old?.members||[])if(prior.temporary&&copies.includes(prior.kind)){
    counts[prior.kind]=(counts[prior.kind]||0)+1;
    const m=member(cfg,prior.kind,cfg.members[0].id,data,prior,old,counts[prior.kind]);
    m.temporary=true;m.name=prior.name;cfg.members.push(m);
  }
  E.validate(cfg);
  return {cfg,id:template.id};
}
function link(db,key){return db.prepare('SELECT * FROM global_team_links WHERE scope=?').get(key);}
function apply(req,key,id){
  const {db}=req.store;
  ensure(db.isTransaction&&scope(req.actor,req.body)===key);
  const data=library(req),current=T.state(db,key);
  const resolved=compose(data,id,current);
  for(const role of data.roles)roleFile(db,libraryId(req.actor),role);
  T.checkRelease(db,req,key,current,resolved.cfg,true);
  const prior=link(db,key);
  if(!current.enabled||!prior||stable(current.config)!==stable(resolved.cfg)){
    T.publish(db,req.actor,key,resolved.cfg,true,current.revision+1,'studio.apply');
  }
  db.prepare('INSERT INTO global_team_links(scope,library,team,revision,applied_at) VALUES(?,?,?,?,?) ON CONFLICT(scope) DO UPDATE SET library=excluded.library,team=excluded.team,revision=excluded.revision,applied_at=excluded.applied_at')
    .run(key,libraryId(req.actor),resolved.id,data.revision,Date.now());
  // Validate and load the role documents now. No CLI call, project job or task is created.
  require('./intake.cjs').prepare(db,key,roleMd);
  return T.summary(db,req.actor,key,T.state(db,key));
}
function roleMd(db,key,id){
  const {m,kind,bound,active}=resolveRole(db,key,id);
  if(!kinds.includes(kind))return m?.persona||m?.description||'';
  if(!active)return effectiveMd(kind,m?.persona)||instructions(kind);
  const saved=roleFile(db,bound.library,active);
  const disabled=permissions(kind).filter(k=>!toolsFor(active).includes(k));
  return disabled.length?saved+'\n\n## 用户设置\n已关闭 '+disabled.map(k=>actions[kind][k]+' ('+k+')').join('、')+'。':saved;
}
function expand(req,key,issuerId,kind,sourceId){
  const {db}=req.store;
  ensure(db.isTransaction&&scope(req.actor,req.body)===key);
  if(!copies.includes(kind))reject(403,'CANNOT_EXPAND','仅可增派执行者、架构工程师、测试工程师和技术研究员。');
  const {team,lead}=T.roster(db,key);
  if(!team.enabled||issuerId!==lead||req.actor.member&&req.actor.member!==lead)
    reject(403,'COORDINATE','只能由本项目当前总设计师增派成员。');
  if(!allows(db,key,issuerId,'hire'))reject(403,'CANNOT_EXPAND','增派成员工具已关闭。');
  const cfg=team.config;
  const source=cfg.members.find(x=>x.kind===kind&&(!sourceId||x.id===sourceId));
  if(sourceId&&!source)reject(409,'SOURCE_ROLE','来源成员职责不符。');
  const count=cfg.members.filter(x=>x.kind===kind).length+1;
  let m;
  if(source){
    m={...structuredClone(source),id:randomUUID(),parent:lead,proxy:'',candidate:false,
      name:source.name.replace(/ \d+$/,'').slice(0,40)+' '+count};
  }else{
    const bound=link(db,key);
    const data=bound&&bound.library===libraryId(req.actor)?read(db,bound.library):initial();
    m=member(cfg,kind,lead,data,null,cfg,count);
  }
  m.temporary=true;
  cfg.members.push(m);E.validate(cfg);
  T.publish(db,req.actor,key,cfg,true,team.revision+1,T.studio(db,key)?'studio.expand':'expand');
  return m;
}

// A project must be explicitly linked. Disabling a global tool/consent takes
// effect even if the project is open on a stale version of a team.
function selected(req,key,memberId){
  const bound=link(req.store.db,key);
  if(!bound||bound.library!==libraryId(req.actor))return null;
  const data=library(req),team=T.state(req.store.db,key);
  if(!data.chat||!team.enabled||!T.studio(req.store.db,key))return null;
  return pickMember(data,team,memberId);
}
// Dashboard only. Reuse this read's verified library and roster for all rows.
// Dispatch and rechecks still call selected() with current, uncached records.
function readyMembers(req,key,data,team){
  const bound=link(req.store.db,key);
  if(!data.chat||!team.enabled||bound?.library!==libraryId(req.actor)||!T.studio(req.store.db,key))return new Set();
  return new Set(team.config.members.filter(m=>pickMember(data,team,m.id)).map(m=>m.id));
}
function sourceForMember(data,team,memberId){
  const m=team.config.members.find(x=>x.id===memberId);
  const model=team.config.models.find(x=>x.id===m?.models[0]);
  if(!model?.enabled)return null;
  const node=team.config.nodes.find(x=>x.id===model.node&&x.enabled);
  const account=team.config.accounts.find(x=>x.id===model.account);
  if(!node||!account)return null;
  const role=data.roles.find(x=>x.kind===m.kind);
  const source=data.scans.find(s=>s.channel===model.channel&&s.nodeId===(node.type==='remote'?node.id:'local')&&
    s.account===account.alias&&s.provider===account.provider&&
    role?.models.some(ref=>ref.tool===s.id&&ref.name===model.name&&(!ref.billing||ref.billing===model.billing?.kind)));
  return source?{source,team,model,node,m}:null;
}
function pickMember(data,team,memberId){
  const pick=sourceForMember(data,team,memberId);
  if(!pick||!pick.source.catalog.includes(pick.model.name))return null;
  return pick;
}
function chatAllowed(req,key,id){return !!selected(req,key,id);}
async function chatAuth(req,key,id){
  const pick=selected(req,key,id);
  if(!pick||pick.source.remote)reject(403,'CHAT_DENIED','请先在「团队与资源」中确认工具、为角色选模并允许文本对话，再应用团队。');
  const auth=await Tools.chat(req,key,id,pick.source,pick.team,pick.model.id);
  recheckChat(req,key,auth);return auth;
}
function recheckChat(req,key,auth){
  const pick=selected(req,key,auth.m.id);
  const cfg=req.local.policy.inventory();
  if(!pick||pick.source.id!==auth.tool||stable(pick.model)!==stable(auth.model)||
    stable(auth.m)!==stable(pick.m)||auth.cfg.policyHash!==cfg.policyHash||
    pick.source.channel==='agy'&&!Tools.configured(cfg,pick.source)||
    auth.check.hostId&&!req.local.policy.liveHost(auth.check.hostId))
    reject(409,'CHAT_CHANGED','团队模型或文本对话权限已更新，请重新发送。');
  return true;
}
async function localChoice(req,key,id){
  const {actor,store,local}=req;
  ensure(scope(actor,req.body)===key);
  const p=local.policy,team=T.state(store.db,key);
  if(!team.enabled)reject(409,'NO_TEAM','请先应用一个团队。');
  const cfg=p.policy(key),g=p.grant(key,cfg),refs=E.validate(team.config);
  const m=refs.members.get(id),model=refs.models.get(m?.models[0]);
  if(!model)reject(409,'NO_MODEL','请在全局角色库中为此成员选择模型。');
  const pick=pickMember(library(req),team,id);
  if(!pick||pick.source.remote)reject(409,'NO_MODEL','角色首选模型已不可用，请重新扫描并核对模型。');
  const resource=Tools.configured(cfg,pick.source);
  if(!resource||!require('./permit.cjs').match(resource,model,refs.nodes.get(model.node),refs.accounts.get(model.account)))
    reject(409,'NO_MODEL','本工作端找不到所选工具。');
  let result=p.latest(g.id,resource);
  if(!result||result.stage!=='connected'||result.at<Date.now()-540000){
    const body={...Object.fromEntries(names.map(k=>[k,req.body[k]])),resource:resource.id};
    result=await p.probe({...req,body});
  }
  if(result?.stage!=='connected')reject(409,'CHECK_FAILED',result?.reason||'请核对模型和登录状态。');
  p.authorize(actor,key,resource.id,id,model.id,team.revision,result.id);
  return {resource:resource.id,member:id,model:model.id,teamRevision:team.revision,checkId:result.id};
}
function present(req,fields){
  const data=library(req),out={...data,scans:Tools.merged(req,data),kinds,labels,copies,actions,
    defaults:Object.fromEntries(kinds.map(k=>[k,instructions(k)]))};
  if(fields?.projectId){
    const key=scope(req.actor,fields),current=T.state(req.store.db,key),bound=link(req.store.db,key);
    out.project={revision:current.revision,enabled:current.enabled,name:current.config?.name||'',
      team:bound?.team||'',libraryRevision:bound?.revision||0,
      roster:(current.config?.members||[]).map(m=>({id:m.id,kind:m.kind,name:m.name,temporary:m.temporary}))};
    if(req.local?.enabled()&&!req.store.network){
      try{
        const x=req.local.policy.describe({...req,url:new URL('/?'+new URLSearchParams(fields),'http://localhost')});
        if(x.spaces)out.project.workspace={location:x.location,authorized:x.authorized,challenge:x.challenge,expiresAt:x.expiresAt};
      }catch{/* a missing grant must not prevent configuring the team */}
    }
  }
  return out;
}
async function route(req,path){
  const {method,body,actor,store}=req;
  require('./actors.cjs').owner(actor);
  if(method==='GET'&&path==='/global-team/list'){
    const {teams,revision,defaultTeam}=library(req);
    return {teams,revision,defaultTeam};
  }
  if(method==='GET'&&path==='/global-team')return present(req,Object.fromEntries(req.url.searchParams));
  if(method!=='POST')reject(404,'NOT_FOUND','团队操作不存在。');
  if(path==='/global-team/initialize'){
    object(body,names);
    const {db}=store,key=scope(actor,body);
    return store.write(()=>{
      const prior=T.state(db,key);
      if(prior.revision)return {initialized:false,revision:prior.revision};
      // Don't remap legacy alpha/beta/etc. channels or outstanding work in the
      // background. These projects can still choose to adopt a studio team.
      const old=db.prepare(`SELECT 1 FROM messages WHERE scope=?
        UNION ALL SELECT 1 FROM conversation_topics WHERE scope=?
        UNION ALL SELECT 1 FROM bindings WHERE owner=? AND source=? AND instance=? AND generation=? AND project_id=? LIMIT 1`)
        .get(key,key,actor.owner,actor.source,body.instance,body.generation,body.projectId);
      if(old)return {initialized:false,revision:0,legacy:true};
      return {initialized:true,revision:apply(req,key).revision};
    });
  }
  const data=library(req);
  sameRevision(data,body.expectedRevision);
  if(path==='/global-team/scan'){
    object(body,['expectedRevision','selected','confirmed','includeUpstream','levelsOnly']);ensure(body.confirmed===true,'请先确认允许读取的 CLI 模型目录。');
    // Upgrade an existing installation without replacing a single assignment,
    // model ID, permission or scan timestamp. Failed probes keep prior metadata.
    if(body.levelsOnly!==undefined){
      ensure(body.levelsOnly===true&&Array.isArray(body.selected)&&body.selected.every(id=>data.scans.some(s=>s.id===id)));
      const refreshed=await Tools.scan(req,data,body.selected);
      let changed=false;
      for(const old of data.scans){
        const fresh=refreshed.find(s=>s.id===old.id&&s.at&&s.channel===old.channel);
        if(!fresh||!fresh.reasoning)continue;
        const clean=require('./reasoning.cjs').verified(fresh.reasoning,old.catalog,old.channel);
        if(!old.reasoning||stable(clean)!==stable(old.reasoning)){old.reasoning=clean;changed=true;}
      }
      ensure(Buffer.byteLength(JSON.stringify(data.scans))<=4*1024*1024,'目录超过全局容量。');
      if(changed)save(req,data);
      return present(req);
    }
    const rows=await Tools.scan(req,data,body.selected,body.includeUpstream);
    const next={...data,scans:rows};
    // Only explicitly deselecting a tool removes its assignments. An incomplete
    // scan must not silently change the first model, account or supplier.
    const enabled=new Set(rows.map(row=>row.id));
    for(const r of next.roles)r.models=r.models.filter(ref=>enabled.has(ref.tool));
    save(req,next);
    return present(req);
  }
  if(path==='/global-team'){
    object(body,['expectedRevision','config']);
    validatePlan(data,body.config,{retainMissing:true});
    for(const role of body.config.roles)role.permissions??=data.roles.find(r=>r.kind===role.kind)?.permissions??permissions(role.kind);
    save(req,{...data,...body.config});
    return present(req);
  }
  if(path==='/global-team/apply'){
    object(body,[...names,'expectedRevision','expectedTeam','team']);
    const key=scope(actor,body);
    return store.write(()=>{
      if(T.state(store.db,key).revision!==integer(body.expectedTeam))reject(409,'TEAM_CHANGED','项目团队已变化，请重新打开核对。');
      return apply(req,key,body.team?uuid(body.team):undefined);
    });
  }
  reject(404,'NOT_FOUND','团队操作不存在。');
}
module.exports={route,library,initial,roleMd,expand,apply,allows,selected,sourceForMember,readyMembers,chatAllowed,chatAuth,recheckChat,localChoice,compose,validatePlan};
