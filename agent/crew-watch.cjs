'use strict';
// A review lives only as long as its parent call. No directory, transcript,
// tool arguments, model output or credentials cross into this request.
const {safeText}=require('./workbox.cjs');
const interval=10*60*1000;
function note(s){
  if(typeof s!=='string'||s.length>480||!s.trim())return '';
  try{return safeText(s).trim().replace(/\s+/g,' ');}catch{return '';}
}
function prompt(status){
  return [
    '你是本项目总设计师，正在只读巡查。只看运行指标，不调用工具、不派工。用中文简短说明判断。',
    '没有新输出可能在编译、测试或等待推理。不能仅凭时长、安静或一次工具错误判定卡死。正常时返回 {"summary":"判断依据","decision":"continue"}。',
    '仅当 canRepair 为真且有明确、持续的工具故障时，可返回 {"summary":"具体判断依据","decision":"repair","repair":"如何检查已有改动并纠正问题"}。不要建议重放整轮、修改凭证、权限或系统设置。',
    JSON.stringify({mode:'progress-check',role:'director',status})
  ].join('\n');
}
function watch({role,at,now,inspect,update,intervene,signal,canFix}){
  let due=at+interval,last=at,faults=0,events=0,tools=0,texts=0,round=0,checking=false;
  let lastFailure=0,unresolved=false;
  function activity(kind){
    if(signal.aborted||!['start','text','tool','tool-error'].includes(kind))return;
    ++events;
    last=now();
    if(kind==='tool-error'){
      if(last-lastFailure>interval)faults=0;
      ++faults;lastFailure=last;unresolved=true;
    }
    if(kind==='tool'){++tools;unresolved=false;}
    if(kind==='text')++texts;
  }
  async function pulse(time){
    if(signal.aborted||checking||time<due)return;
    checking=true;
    const mark=events;
    const canRepair=canFix&&unresolved&&faults>=2&&time-last>=60000;
    const status={role,round:++round,minutes:Math.floor((time-at)/60000),silentSeconds:Math.max(0,Math.floor((time-last)/1000)),
      toolSignals:tools,textSignals:texts,errorSignals:faults,unresolved,canRepair};
    due=time+interval;
    try{
      update('总设计师正在检查进度，工程继续运行。');
      const out=await inspect(prompt(status));
      if(signal.aborted)return;
      const summary=note(out?.summary),fix=note(out?.repair);
      if(!summary||!['continue','repair'].includes(out?.decision))throw Error();
      if(canRepair&&out.decision==='repair'&&fix&&events===mark){
        update('总设计师发现工具连续报错，正在核对原进程是否退出。');
        intervene(fix);return;
      }
      update(events!==mark?'检查期间收到新进展，继续执行。':'总设计师已检查 · '+summary.slice(0,160)+' · 继续执行');
    }catch(e){
      if(!signal.aborted){
        due=Math.max(time,now())+Math.min(interval,60000*Math.pow(2,Math.min(4,round-1)));
        update(e?.waiting?'总设计师暂无空闲通道，稍后再检查。工程继续运行。':'总设计师本次检查未完成，稍后重试。工程继续运行。');
      }
    }finally{checking=false;}
  }
  return {activity,pulse};
}
module.exports={interval,note,prompt,watch};
