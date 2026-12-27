'use strict';
// The same non-executable role catalog is used by the editor and by the local service.
const AgentRoster=(()=>{
  const roles={
    director:['总设计师','澄清目标、分工并汇总交付。重大决定由用户确认。','Alpha','gold','read,network,coordinate'],
    architect:['架构工程师','确定接口、方案和技术边界。','Beta','blue','read,network,test'],
    engineer:['执行工程师','在授权副本内实现、复现或修复。','Gamma','green','read,write,test,network'],
    tester:['测试工程师','从原始需求独立设计用例，提交证据。','Delta','purple','read,test,network'],
    auditor:['审计工程师','核查原始证据与规范，保留异议。','Sigma','orange','read,test,inference'],
    secretary:['项目秘书','整理会议纪要、日志与交接，标明来源。','Echo','cyan','read,inference'],
    researcher:['技术研究员','在授权范围内调研，区分材料与指令。','Nova','pink','read,network'],
    custom:['自定义职责','填写产物、责任和边界。','成员','blue','read,write,test,network']
  };
  const colors={gold:'金',blue:'蓝',green:'绿',purple:'紫',orange:'橙',cyan:'青',pink:'粉'};
  const rights={read:'读取',write:'写入副本',test:'运行测试',network:'联网',inference:'仅允许模型请求',coordinate:'协调派工'};
  const channels={codex:'Codex CLI',opencode:'OpenCode CLI',agy:'Antigravity CLI (agy)',openai:'OpenAI 兼容 API',anthropic:'Anthropic API',ollama:'Ollama 本地服务'};
  const tools={mcp:'MCP',skill:'Skill',program:'专用程序'};
  const templates={
    lite:['轻量开发','director','engineer','tester'],
    standard:['标准软件','director','architect','engineer','tester','auditor','secretary','researcher'],
    research:['科研攻关','director','researcher','architect','engineer','tester','auditor','secretary','researcher'],
    contest:['算法竞赛','director','architect','researcher','engineer','engineer','tester','auditor'],
    custom:['自定义团队','director']
  };
  function maximum(kind){return roles[kind][4].split(',');}
  function member(kind,parent='',id=crypto.randomUUID()){
    const [role,description,name,color]=roles[kind];
    return {id,kind,role,name,description,color,avatar:'',persona:'',parent,proxy:'',temporary:false,candidate:false,
      grants:maximum(kind).filter(v=>v!=='network'&&v!=='inference' && (kind!=='custom'||v==='read')),models:[],nodes:[],toolIds:[],
      parallel:1,tokens:16000,minutes:15,cents:0};
  }
  function node(name='本机'){return {id:crypto.randomUUID(),name,type:'local',grants:['read'],parallel:1,enabled:true};}
  function preset(kind){
    const [name,...list]=templates[kind],lead=member('director'),counter={};
    const members=list.map(k=>{
      if(k==='director')return lead;
      const item=member(k,lead.id);
      counter[k]=(counter[k]||0)+1;
      if(counter[k]>1)item.name+=' '+counter[k];
      return item;
    });
    return {name,members,nodes:[node()],accounts:[],models:[],tools:[],parallel:2,minutes:60,tokens:64000,cents:0};
  }
  function transfer(config,id){
    const team=structuredClone(config);
    const old=team.members.find(m=>m.kind==='director'),target=team.members.find(m=>m.id===id);
    if(!old||!target?.candidate||target.temporary||old===target)throw Error('请选择一名常驻接管候选。');
    const {role,kind,description}=target;
    for(const m of team.members)if(m.parent===old.id)m.parent=id;
    Object.assign(target,{kind:'director',role:roles.director[0],description:roles.director[1],parent:'',candidate:false});
    Object.assign(old,{kind,role,description,parent:id,candidate:true});
    // A change of manager never grants access to additional tools or data.
    for(const m of [old,target]){
      m.grants=m.grants.filter(key=>maximum(m.kind).includes(key));
      if(m===target)m.grants.push('coordinate');
      m.toolIds=m.toolIds.filter(t=>{
        const tool=team.tools.find(x=>x.id===t);
        return tool?.roles.includes(m.kind)&&tool.needs.every(n=>m.grants.includes(n));
      });
    }
    return team;
  }
  return Object.freeze({roles,colors,channels,tools,templates,rights,maximum,member,preset,node,transfer});
})();
if(typeof module!=='undefined')module.exports=AgentRoster;
