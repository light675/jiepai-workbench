'use strict';
// A local, deliberately bounded Chinese grammar. Parsing never grants any capability or evaluates the input.
const S=require('./schedule.cjs'),{ensure,string,noCredentials}=require('./contracts.cts');
const templates=[
  {id:'software',name:'软件持续开发',type:'cycle',help:'在指定时间启动已核对的阶段或全项目计划。'},
  {id:'algorithm',name:'算法持续优化',type:'cycle',help:'按迭代计划的轮次、最佳结果和无进展上限持续核验。'},
  {id:'research',name:'科研实验',type:'device',help:'在计划时刻向已经核对的设备提交授权实验。'},
  {id:'inspection',name:'每日巡检',type:'inspect',help:'核对主本、任务、阻塞与风险，保留报告。'},
  {id:'review',name:'测试审查',type:'review',help:'复核已有运行、测试与签署证据，不自动改成已通过。'},
  {id:'backup',name:'定期备份',type:'backup',help:'生成可下载的个人版 JSON 备份并复验摘要。'},
  {id:'custom',name:'自定义流程',type:'inspect',help:'组合一项触发器、多个约束与一个已获准的动作。'}
];
const numbers=s=>{
  if(/^\d+$/.test(s))return Number(s);
  const n=x=>({零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9})[x];
  if(/^[零〇][一二两三四五六七八九]$/.test(s))return n(s[1]);
  if(!/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/.test(s))return n(s);
  const [a,b]=s.split('十');
  return (a?n(a):1)*10+(b?n(b):0);
};
const pad=n=>String(n).padStart(2,'0');
const datePlus=(s,n)=>new Date(Date.parse(s.slice(0,10)+'T00:00Z')+n*S.day).toISOString().slice(0,10);
const workday=[1,2,3,4,5];
const condition=/(进度|完成率|未完成任务|未解决缺陷|失败数|在途运行|待验收运行|受阻任务)(达到|不低于|至少|不少于|超过|大于等于|小于等于|大于|小于|低于|不超过|等于|>=|<=|>|<|=|≥|≤)了?([零〇一二两三四五六七八九十\d]+)(%?)/g;
function comparisons(line){
  const matches=[...line.matchAll(condition)],connector=[];
  ensure(matches.length<=12,'组合条件最多十二项。');
  const filters=matches.map((m,i)=>{
    if(i){
      const prev=matches[i-1];
      const between=line.slice(prev.index+prev[0].length,m.index);
      ensure(/^(?:且|和|并且|同时|或|或者|,|、)$/.test(between),'请明确条件之间是“且”还是“或”。');
      connector.push(between.startsWith('或')?'any':'all');
    }
    const field=({进度:'progress',完成率:'progress',未完成任务:'open',未解决缺陷:'defects',失败数:'failures',
      在途运行:'active',待验收运行:'pending',受阻任务:'blocked'})[m[1]];
    const op=['>','超过','大于'].includes(m[2])?'gt':['<','低于','小于'].includes(m[2])?'lt':
      ['小于等于','不超过','<=','≤'].includes(m[2])?'le':['等于','='].includes(m[2])?'eq':'ge';
    const value=numbers(m[3]);
    ensure(Number.isInteger(value)&&value>=0&&value<=(field==='progress'?100:10000000)&&(!m[4]||field==='progress')&&
      !/^\.\d/.test(line.slice(m.index+m[0].length)),'请核对条件数值，完成率用 0 到 100 的整数，其他指标用数量。');
    return {field,op,value};
  });
  ensure(new Set(connector).size<=1,'同一条规则只用一种条件组合，请用表单核对。');
  return {filters,combine:connector[0]||'all',rest:line.replace(condition,'指标条件')};
}
function parse(text,tz,now,policyEnd){
  const input=string(text,400).trim().normalize('NFKC');
  noCredentials(input);
  const {filters,combine,rest}=comparisons(input.replace(/\s+/g,''));
  ensure(!/(?:达到|至少|超过|低于|大于|小于|等于|不少于|不低于|[≥≤=])|(?:提前|延后|延迟|每月|每年|每隔半|每半|周末|节假日)/.test(rest),
    '还有未识别的条件或日期，请在表单中核对，不会自动省略。');
  ensure(!/[<>`$\\{};]|https?:|(?:执行|运行).*(?:脚本|shell|命令|程序)|(?:删库|删除|付款|打款|转账|发布|强制|卸载|绕过|授权|新建用户|停用|取消|禁止|不要|无需|别发|不发|不备份|不执行|关闭|不用|不必|不再|不想|不许|暂停|不巡检|不提交|不运行|不提醒|不通知|停止)/i.test(rest),
    '这条指令需要人工处理。自然语言只能生成受限规则草稿。');
  const line=rest;
  const candidates=[];
  for(const [id,re] of [
    ['backup',/备份|存档主本/],['inspection',/巡检|检查项目|项目体检/],['review',/测试审查|审查测试|复核证据|审计报告/],
    ['software',/开发计划|持续开发|启动迭代|推进项目/],['algorithm',/算法优化|持续优化/],['research',/提交实验|科研实验|运行实验/],
    ['custom',/日报|日总结|进度汇报|汇报进[度展]|汇报项目|通知我|提醒我/]
  ])if(re.test(line))candidates.push(id);
  ensure(candidates.length===1,'请写一项明确动作，例如“每个工作日九点巡检”或“每两小时备份”。每条规则配置一个动作。');
  const template=templates.find(t=>t.id===candidates[0]);
  const action=template.id==='custom'?{type:'notice',kind:/日报|日总结/.test(line)?'daily':'progress'}:{type:template.type};
  const at=S.wall(now,tz),fixed=/今天|明天|后天/.test(line);
  const current=S.parse(at),dates=[...line.matchAll(/(20\d\d|21\d\d)[年/-](\d{1,2})[月/-](\d{1,2})日?/g)],ymd=dates[0];
  ensure(dates.length+(line.match(/今天|明天|后天/g)||[]).length<=1,'出现多个日期，请用表单填写起止日期。');
  const cycles=[...line.matchAll(/每(?:隔)?([一二两三四五六七八九十\d]*)(?:个)?(分钟|小时|天|日|周|星期|工作日)/g)],cycle=cycles[0];
  const weekdays=[...line.matchAll(/(?:周|星期)([日天一二三四五六])/g)],weekday=weekdays[0];
  ensure(cycles.length<=1&&weekdays.length<=1&&!/(?:周|星期)[日天一二三四五六](?:和|或|、|,|至|到)[日天一二三四五六]/.test(line),
    '一次仅支持一个周期。多个工作日请在允许时段中选择。');
  if(weekday)ensure(cycle&&['周','星期'].includes(cycle[2]),'请写明完整周期，例如“每周二九点巡检”。');
  const timeline=line.replace(ymd?.[0]||'','').replace(weekday?.[0]||'','');
  const time=[...timeline.matchAll(/(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上)?([零〇一二两三四五六七八九十\d]{1,3})(?:点|时(?![段长])|:)(半|[零〇一二两三四五六七八九十\d]{1,3})?分?/g)];
  ensure(time.length<=1,'识别到多个时刻，请在表单分别设置开始、结束和工作时段。');
  let wallTime;
  if(time.length){
    let hr=numbers(time[0][2]);
    const portion=time[0][1],min=time[0][3]==='半'?30:numbers(time[0][3]||'0');
    ensure(!portion||hr<=12,'带上下午的时刻请使用十二小时制。');
    ensure(portion!=='晚上'||hr!==12,'请明确午夜对应的日期，使用 00:00 表示。');
    if((['晚上','傍晚','下午'].includes(portion)&&hr<12)||(portion==='中午'&&hr<6))hr+=12;
    if(portion==='凌晨'&&hr===12)hr=0;
    wallTime=pad(hr)+':'+pad(min);S.clock(wallTime);
  }
  const eventsInText=[...line.matchAll(/(阶段完成|阶段通过|交付就绪|项目更新|任务变化|任务失败|运行失败|产物就绪|需要决策|额度预警|额度不足|故障恢复|项目签收)/g)],contact=eventsInText[0];
  ensure(eventsInText.length<=1,'请为每一种项目事件单独设置规则。');
  const need=/前置(?:任务)?(?:完成|通过)|任务完成后/.test(line);
  const cond=filters.length>0;
  const kinds=[!!cycle,!!contact,need].filter(Boolean).length;
  ensure(kinds<=1,'触发来源不止一种。请选择一个来源，其他要求可以加入条件。');
  ensure(!cycle||!fixed&&!ymd,'指定日期和循环请在表单分别设置。');
  const scheduled=!!(cycle||contact||need||cond||fixed||ymd||wallTime);
  ensure(scheduled,'请附上时间或事件，例如“明天上午九点备份”或“阶段完成后汇报进度”。');
  ensure(!(ymd||fixed)||wallTime,'指定日期时请同时说明时刻。');
  const kind=cycle?'interval':contact?'event':need?'dependency':cond&&!wallTime?'condition':'once';
  ensure(!['dependency','event'].includes(kind)||!wallTime,'事件和时刻请分开配置。');
  const span=cycle?numbers(cycle[1]||'1'):0;
  if(cycle)ensure(span>=1&&span<=520,'请使用清楚的正整数周期。');
  const unit=cycle&&({'周':'week',星期:'week',日:'day',天:'day',工作日:'day',分钟:'minute',小时:'hour'})[cycle[2]];
  if(weekday)ensure(wallTime,'每周按星期触发需要指定时刻。');
  let date=ymd?ymd[1]+'-'+pad(ymd[2])+'-'+pad(ymd[3]):datePlus(at,line.includes('后天')?2:line.includes('明天')?1:0);
  if(weekday){
    const dow=new Date(current).getUTCDay(),target=weekday[1]==='天'?0:'日一二三四五六'.indexOf(weekday[1]);
    date=datePlus(at,(target-dow+7)%7);
  }
  let from=at;
  if(wallTime){
    from=date+'T'+wallTime;
    const point=S.epoch(from,tz);
    ensure(point!=null,'该时刻因夏令时切换不存在。');
    if(point<=now&&!fixed&&!ymd)from=datePlus(from,weekday?7:1)+'T'+wallTime;
    ensure(S.epoch(from,tz)>now,'指定的时刻已经过去。');
  }else if(cycle){
    from=S.wall(Math.ceil(now/S.minute+1)*S.minute,tz);
    if(unit==='minute'||unit==='hour')from=S.wall(Math.ceil(now/S.minute+span*(unit==='hour'?60:1))*S.minute,tz);
  }
  const days=line.includes('工作日')?workday.slice():null;
  if(days&&cycle)for(let i=0;i<2&&!days.includes(new Date(S.parse(from)).getUTCDay());i++)from=datePlus(from,1)+from.slice(10);
  const until=S.wall(Math.min(policyEnd||now+30*S.day,now+30*S.day),tz);
  const schedule={kind,tz,from,until,missed:/补跑|补一次/.test(line)?'merge':'skip',
    window:days?{from:'00:00',to:'00:00',days}:null,...(cycle?{unit,every:span}:{})};
  S.normalize(schedule);
  const events={阶段完成:'stage',阶段通过:'stage',交付就绪:'delivery',项目更新:'project',任务变化:'project',任务失败:'failure',
    运行失败:'failure',产物就绪:'artifact',需要决策:'decision',额度不足:'quota',额度预警:'quota',故障恢复:'recovery',项目签收:'completed'};
  const count=line.match(/(?:最多(?:运行|执行)?|限|执行|运行)([零〇一二两三四五六七八九十\d]+)次/);
  const once=kind==='once'||['cycle','device'].includes(action.type),limit=count?numbers(count[1]):once?1:30;
  ensure(Number.isInteger(limit)&&limit>=1&&limit<=(once?1:100000),'请核对次数。一次性规则、设备作业和迭代计划只允许提交一次。');
  const spec={name:template.name,template:template.id,action,schedule,filters,combine,dependencies:[],stableSeconds:kind==='condition'?30:0,
    maxRuns:limit,parallel:1,overlap:'merge',stop:{kind:'limit'},
    event:contact?events[contact[1]]:null};
  return {spec,requires:need?'选择前置任务':action.type==='cycle'?'附上已核对的迭代计划':action.type==='device'?'附上已核对的设备作业':null,
    preview:S.upcoming(S.normalize(schedule),now),note:'已按识别到的动作和触发来源生成草稿。请在表单核对时区、日期、次数和未识别要求。'};
}
module.exports={parse,templates};
