'use strict';
// Stored schedules carry the IANA zone and the wall-clock intent, never the machine's current offset.
const {choice,ensure,object,integer,string}=require('./contracts.cts');
const minute=60000,day=86400000;
const formatters=new Map();
function formatter(tz){
  if(formatters.has(tz))return formatters.get(tz);
  ensure(/^[a-zA-Z][a-zA-Z0-9_+/-]{0,71}$/.test(string(tz,72)),'请使用业务时区名称。');
  let fmt;
  try{fmt=new Intl.DateTimeFormat('en-US-u-ca-iso8601-nu-latn',{timeZone:tz,hourCycle:'h23',
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}
  catch{ensure(false,'无法识别业务时区。');}
  if(formatters.size>=96)formatters.delete(formatters.keys().next().value);
  formatters.set(tz,fmt);
  return fmt;
}
function wall(at,tz){
  const p={};
  for(const part of formatter(tz).formatToParts(at))p[part.type]=part.value;
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
}
function parse(s){
  ensure(/^(?:19[7-9]\d|20\d\d|21\d\d)-\d\d-\d\dT\d\d:\d\d$/.test(string(s,16)),'本地日期时间需要精确到分钟。');
  const at=Date.parse(s+':00.000Z');
  ensure(Number.isFinite(at)&&new Date(at).toISOString().slice(0,16)===s,'日期或时间无效。');
  return at;
}
// Round trip both offsets. A skipped local minute has no instant. An ambiguous wall time fires only once.
function epoch(s,tz){
  const t=parse(s);
  const offsets=new Set([-36,0,36].map(h=>{
    const at=t+h*3600000;
    return Date.parse(wall(at,tz)+':00Z')-at;
  }));
  const choices=Array.from(offsets,offset=>t-offset).filter(v=>wall(v,tz)===s);
  return choices.length?Math.min(...choices):null;
}
function clock(text){
  ensure(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(string(text,5)),'请按 24 小时制填写时分。');
  return Number(text.slice(0,2))*60+Number(text.slice(-2));
}
function dayOf(s){return new Date(s.slice(0,10)+'T00:00:00Z').getUTCDay();}
function period(p){
  object(p,['from','to','days']);
  const d=p.days??[0,1,2,3,4,5,6];
  ensure(Array.isArray(d)&&d.length>0&&d.length<=7&&new Set(d).size===d.length,'至少选择一个有效工作日。');
  clock(p.from);clock(p.to);
  return {days:d.map(x=>integer(x,0,6)).sort(),from:p.from,to:p.to};
}
function inside(s,p){
  if(!p)return true;
  const here=clock(s.slice(-5)),from=clock(p.from),to=clock(p.to),dow=dayOf(s);
  if(from===to)return p.days.includes(dow);
  if(from<to)return p.days.includes(dow)&&here>=from&&here<to;
  return here>=from?p.days.includes(dow):here<to&&p.days.includes((dow+6)%7);
}
function normalize(block){
  object(block,['tz','from','until','kind','every','unit','missed','window']);
  const {tz,from,until}=block;
  const kind=choice(block.kind,['once','interval','event','condition','dependency']);
  const start=epoch(from,tz),end=epoch(until,tz);
  ensure(start!==null&&end!==null,'该本地时刻不存在，请核对夏令时。');
  ensure(start>=0&&end>start,'结束时间应晚于开始时间。');
  const out={tz,from,until,start,end,kind,missed:choice(block.missed,['skip','merge']),window:block.window?period(block.window):null};
  if(kind==='interval'){
    out.unit=choice(block.unit,['minute','hour','day','week']);
    out.every=integer(block.every,1,{minute:525600,hour:8784,day:3660,week:520}[out.unit]);
  }else ensure(block.unit===undefined&&block.every===undefined,'只有固定周期能指定间隔。');
  return out;
}
function stepMs(s){return ({minute:minute,hour:60*minute,day,week:7*day})[s.unit]*s.every;}
const calendar=s=>s.unit==='day'||s.unit==='week';
function occurrence(s,n){
  if(n<0||n>100000000)return null;
  if(!n)return s.start;
  if(s.kind!=='interval')return null;
  const span=n*stepMs(s);
  if(s.start+span>s.end+2*day)return null;
  if(!calendar(s))return s.start+span;
  const text=new Date(parse(s.from)+span).toISOString().slice(0,16);
  if(text>'2199-12-31T23:59')return null;
  return epoch(text,s.tz);
}
function position(s,t){
  if(t<=s.start||s.kind!=='interval')return 0;
  if(!calendar(s))return Math.max(0,Math.floor((t-s.start)/stepMs(s)));
  const delta=Date.parse(wall(t,s.tz)+':00Z')-parse(s.from);
  return Math.max(0,Math.floor(delta/stepMs(s)));
}
function next(s,from){
  if(from>=s.end||!['once','interval'].includes(s.kind))return null;
  const n=position(s,from);
  if(s.kind==='once')return s.start>=from?s.start:null;
  for(let i=Math.max(0,n-1);i<=n+5;i++){
    const t=occurrence(s,i);
    if(t!==null&&t>=from)return t<s.end?t:null;
  }
  return null;
}
function prev(s,through){
  if(through<s.start||!['once','interval'].includes(s.kind))return null;
  if(s.kind==='once')return s.start;
  const t=Math.min(through,s.end-1),n=position(s,t);
  for(let i=n+1;i>=Math.max(0,n-5);i--){
    const x=occurrence(s,i);
    if(x!==null&&x<=t)return x;
  }
  return null;
}
function due(s,first,now){
  if(first==null||now<first)return null;
  const planned=prev(s,now);
  if(planned==null||planned<first)return null;
  const missed=planned-first>0||now-planned>=minute,late=now-planned>=minute;
  return {first,planned,missed,late,skip:now>=s.end||late&&s.missed==='skip',next:next(s,planned+1)};
}
function upcoming(s,at,count=5){
  const result=[];let from=at;
  for(let i=0;i<count;i++){
    const t=next(s,from);if(t===null)break;
    const time=wall(t,s.tz);
    result.push({at:t,time,inside:inside(time,s.window),offset:(Date.parse(time+':00Z')-t)/minute});from=t+1;
  }
  return result;
}
module.exports={minute,day,wall,parse,epoch,clock,period,inside,normalize,next,prev,due,upcoming};
