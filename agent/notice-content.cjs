'use strict';
const {ensure,string,choice,noCredentials}=require('./contracts.cts');
const {hash}=require('./database.cjs'),{stable}=require('../dist/project-access.js');
const H=require('./hosted.cjs'),S=require('./schedule.cjs');
const labels={progress:'进度汇报',daily:'日总结',stage:'阶段完成',delivery:'最终交付',failure:'故障升级',
  recovery:'故障恢复',quota:'额度预警',decision:'待用户决策',artifact:'产物就绪',custom:'总设计师消息'};
const kinds=Object.keys(labels);
const templates=['brief','metrics','reminder'];
const notes={
  progress:'可在节拍查看当前进度。',daily:'当日进度已汇总，请查看项目记录。',stage:'阶段证据已归档，请核对验收记录。',
  delivery:'最终成果已整理，请在节拍核对后决定是否签收。',failure:'执行出现异常，请核对原始记录和在途作业。',
  recovery:'已收到恢复记录，请在节拍确认当前状态。',quota:'资源额度需要关注，请核对预算和剩余额度。',
  decision:'有待确认事项，请打开项目核对。',artifact:'新的产物记录已生成，请在节拍核对内容与验证状态。',
  custom:'请在节拍查看总设计师的消息。'
};
const digest=x=>hash(stable(x));
function alias(v){
  const s=string(v,30);
  ensure(/^[a-z][a-z0-9-]{1,29}$/.test(s)&&!/\d{5}|(?:key|token|cookie|auth|passwd|secret|passw|^sk-|^gh[pousr]-)/i.test(s),
    '请使用 2 至 30 位小写英文、数字或连字符的本地代号。不要填入号码、地址或密钥。');
  return s;
}
// Only a short summary typed explicitly for this channel is eligible. Project text, logs, CLI output and paths never enter here.
function phrase(v,max=160){
  const s=string(v,max).normalize('NFKC').trim();
  noCredentials(s);
  ensure(s.length<=max&&/^[\p{Script=Han}a-zA-Z0-9 ，。！、（）？；!?,()%·+-]+$/u.test(s)&&
    !/(?:[a-zA-Z0-9+-]{22}|[0-9](?:[ -]*[0-9]){5}|(?:token|密钥|密码|钥匙|私钥|口令|电话|身份证|手机号|住址|地址|家庭|姓名|人员名单|邮件|邮箱|账号|帐号|微信|群号|QQ号|passwd|password|authorization|bearer|credentials?|authkey|cookie|session|secret|privatekey|apikey|githubpat|curl|https?|cmdexe|powershell|localhost|ssh|rdp|consolelog|systemout|function|return|import|require|class|const|export|selectfrom|print|echo|BEGIN.*KEY|sk[a-z0-9]{8,}))/i.test(s.replace(/[\s\p{P}]/gu,'')),
    '消息只允许简短的项目说明。请移除私人信息、地址、凭据、代码、链接、日志或长编号。');
  return s;
}
function facts(db,key){
  const h=H.current(db,key);
  if(!h||h.status!=='active')return null;
  const p=H.revision(db,h).project,parents=new Set(p.tasks.map(t=>t.parent).filter(Boolean));
  const leaves=p.tasks.filter(t=>!parents.has(t.id));
  return {total:leaves.length,done:leaves.filter(t=>t.status==='done').length,
    parentPending:p.tasks.filter(t=>t.status!=='done'&&parents.has(t.id)).length,defects:p.defects.filter(t=>t.status!=='done').length,
    revision:h.revision};
}
function message(db,key,target,kind,text='',test=false){
  const {config:p}=target;
  choice(kind,kinds);
  const title=test?'连接测试':'项目 '+hash(key).slice(0,8)+' · '+labels[kind];
  const stats=p.template==='metrics'&&!test?facts(db,key):null;
  const summary=test?'这是一条获准的连通性测试。无需回复。':(text?phrase(text)+'。':notes[kind])+
    (stats?' 末级完成 '+stats.done+'/'+stats.total+'，待确认母任务 '+stats.parentPending+'，未解决缺陷 '+stats.defects+'。':
      p.template==='reminder'?' 请仅在节拍内处理，无需回复。':'');
  return {title,summary};
}
function envelope(event,t,content){
  return {eventId:hash(event.scope+'/'+event.id),projectId:hash(event.scope).slice(0,16),
    targetRef:t.destination,kind:event.kind,title:content.title,summary:content.summary,occurredAt:new Date(event.at).toISOString()};
}
function validate(e,t){
  ensure(e.targetRef===alias(t.destination)&&e.projectId===hash(t.scope).slice(0,16)&&kinds.includes(e.kind));
  ensure(typeof e.title==='string'&&typeof e.summary==='string'&&e.title.length<=80&&e.summary.length<=300);
  noCredentials(e);
  return e;
}
function nextDaily(now,tz,clock){
  S.clock(clock);
  const date=S.wall(now,tz).slice(0,10);
  for(let i=0;i<3;i++){
    const text=new Date(Date.parse(date+'T00:00Z')+S.day*i).toISOString().slice(0,10)+'T'+clock;
    const t=S.epoch(text,tz);
    if(t!==null&&t>now)return t;
  }
  ensure(false,'无法计算下次汇报日期，请核对业务时区。');
}
function quiet(p,now){
  if(!p.quiet||!S.inside(S.wall(now,p.tz),p.quiet))return 0;
  const {from,to}=p.quiet;
  const date=S.wall(now,p.tz);
  // A DST transition can remove a boundary. Move to the first minute actually outside the window.
  const base=Date.parse(date.slice(0,10)+'T00:00:00Z');
  for(let i=0;i<=8;i++){
    const label=new Date(base+i*S.day).toISOString().slice(0,10);
    const text=label+'T'+(from===to?'00:00':to);
    if(text<=date)continue;
    let t=S.epoch(text,p.tz);
    if(t===null){
      for(let j=1;j<=180;j++){
        t=S.epoch(new Date(Date.parse(text+':00Z')+j*S.minute).toISOString().slice(0,16),p.tz);
        if(t!==null)break;
      }
    }
    if(t>now&&!S.inside(S.wall(t,p.tz),p.quiet))return t;
  }
  return p.expires;
}
module.exports={labels,kinds,templates,digest,alias,phrase,facts,message,envelope,validate,nextDaily,quiet};
