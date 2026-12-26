'use strict';
// The replay never becomes a personal project or a dispatchable binding.
const AgentDemo=(()=>{
  const roster=[
    ['alpha','Alpha','总设计师','统筹需求、技术方向和交付验收','gold'],
    ['beta','Beta','架构工程师','设计接口和工程边界','blue'],
    ['gamma','Gamma','执行工程师','负责实现、复现和修复','green'],
    ['delta','Delta','测试工程师','独立验证功能与边界','purple'],
    ['sigma','Sigma','审计工程师','检查证据与权限，保留异议','orange'],
    ['echo','Echo','项目秘书','整理决策、日志与交接','cyan'],
    ['nova','Nova','技术研究员','研究可行性并标明依据','pink']
  ].map(([id,name,role,description,color])=>Object.freeze({id,name,role,description,color}));
  const phase='V1.2 断点续传';
  const rows=[
    ['protocol','确定续传协议','beta','done','','固定上传编号与分片索引的含义。','协议字段已完成交叉核对。'],
    ['parts','查询已接收分片','gamma','done','protocol','按上传编号查询已确认的分片。','能列出全部已确认分片。'],
    ['reconnect','修复断线重连','gamma','todo','parts','重连时保留上传编号，跳过已确认分片。','正在检查断线时的上传编号和最后一次确认。'],
    ['expiry','研究分片过期策略','nova','todo','protocol','比较保留窗口和存储开销。','正在比较临时文件的回收条件。'],
    ['offline','断网复测','delta','todo','reconnect','在传输不同阶段主动断网并比较文件。','等待重连修复和过期策略研究。'],
    ['audit','交付审计','sigma','todo','offline','核对复测记录与最终交付清单。','等待断网复测。']
  ];
  const tasks=rows.map(([id,title,member,status,dependency,description,reason],i)=>({
    id,title,member,status,dependency,description,reason,phase,number:i+1,parent:'',progressLog:[],
    start:'',due:'',completedOn:'',priority:i===2?'P0':'P1',milestone:i===5
  }));
  const project=Object.freeze({id:'sample-ztransfer',name:'ZTransfer',role:'code',description:'网络恢复后继续传输未完成的分片，已确认的内容不重复上传。',
    start:'',due:'',tasks,requirements:[],defects:[]});
  const statuses=['succeeded','succeeded','running','running','waiting','waiting'];
  const demoRuns=tasks.map((task,i)=>({id:'replay-'+i,simulated:true,taskId:task.id,title:task.title,member:task.member,
    decision:i<2?'accepted':null,status:statuses[i],reason:task.reason,revision:1,version:i<2?'样例 r1':null}));
  const conversations={
    alpha:[['alpha','09:12','协议和分片查询已验收。现在先确保重连沿用同一上传编号，再交给测试工程师复测。'],
      ['gamma','09:18','我在追踪断线前最后一次成功确认。重连时只需重新发送缺失的分片。','reconnect'],
      ['nova','09:24','并行核对过期策略。若临时文件已清理，客户端需要给出明确的恢复提示。','expiry']],
    gamma:[['gamma','09:18','重连后先查询已接收分片，再续传缺失数据。以下是当前模拟步骤。','reconnect']],
    delta:[['delta','09:21','我会在开始、中途和最后一个分片确认前分别断网。需要先等重连修复和过期策略就绪。','offline']],
    team:[['alpha','09:12','本阶段只验证断点续传。测试同事在两个前置条件满足后开始复测。','offline']]
  };
  return Object.freeze({roster,project,demoRuns,conversations,phase});
})();
