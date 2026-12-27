'use strict';
const AgentSupervision=(()=>{
  const statuses={active:'调度中',held:'等待人工接管',cooling:'故障冷却',online:'监控中',degraded:'需要核对',
    stopping:'正在停止',stopped:'已停止',new:'准备启动',starting:'启动中',uncertain:'心跳延迟'};
  async function render(c){
    const {get,post,show,title,note,raw,btn,empty,member,route,when}=c;
    const data=await get('/supervision'),w=data.watch,leader=data.lease;
    const copy=v=>v?'第 '+v.epoch+' 代 · '+(v.line==='backup'?'备用实例':'原实例')+' · '+member(v.holder):'尚未启用自主调度';
    const pulse=x=>x?when(x)+' · '+Math.max(0,Math.round((data.at-x)/1000))+' 秒前':'等待心跳';
    const active=leader?.state==='active'&&leader.expires>data.at;
    const lead=leader?title(copy(leader),active?btn('lead','暂停调度权','hold'):
      btn('lead','恢复原实例','primary')+btn('lead','切换至备用','backup'))+
      note((active?'有效至 '+when(leader.expires):leader.state==='active'?'已到期':statuses[leader.state])+' · '+leader.note)+
      note('最近续期 '+pulse(leader.heartbeat)+' · 连续异常 '+leader.failures+' 次'):'';
    const status=w.configured?note((statuses[w.phase]||w.phase)+' · '+w.note)+note('本窗口期重开 '+w.restarts+' 次 · 监控心跳 '+pulse(w.pulse))+
      raw('独立监控历史',w.history):note(w.note||'当前服务由普通入口启动。需要自动恢复时，请按运行手册单独启动本机看门狗。');
    const jobs=data.processes.map(p=>'<section class="co-entry">'+title(p.model+' · '+member(p.member),
      p.kind==='execution'?btn('run','查看运行',p.work):p.kind==='audit'&&p.status==='interrupted'?btn('audit','登记停止',p.id):'')+
      note((p.managed?'本服务受管 · ':'')+(p.pid?'进程 '+p.pid+(p.alive?' 仍存在':' 已不在运行'):'未登记进程号')+' · '+p.action)+
      note('最近活动 '+pulse(p.last||p.requested_at)+(p.evidence?p.evidence.matches?' · 副本摘要一致':' · 副本待核对':''))+
      raw('进程与产物依据',p)+'</section>').join('');
    const events=data.events.map(e=>'<details class="ag-evidence"><summary>'+esc(copy(e)+' · '+when(e.at))+'</summary>'+
      note(e.note)+raw('交接与在途作业',e.context)+'</details>').join('');
    const refresh=()=>route('supervision');
    const reason=()=>{const v=prompt('请输入核对结论与原因。已有作业不会因接管被重新派发。');return v?.trim();};
    show('运行监控',title('本机服务')+note('调度心跳 '+pulse(data.pulse)+' · 关闭标签页不会关闭服务。')+status+
      title('调度权')+note('原实例异常时优先恢复，再按冷却规则启用备用。切换沿用原职责与已授权限，不会跳过验收。')+
      (lead||empty(copy()))+title('在途与待核对 · '+data.processes.length)+
      (jobs||empty('当前项目没有占用中的受管执行。'))+title('调度交接记录')+(events||empty('尚无交接记录。')),
      {lead:async action=>{
        const detail=reason();if(!detail)return;
        await post('/supervision/leader',{expected:leader.epoch,reason:detail,action,confirmed:true});return refresh();
      },audit:async ref=>{
        if(!confirm('是否已在本机确认审查结束且没有继续占用？未确认时请保留现场。'))return;
        const detail=reason();if(!detail)return;
        await post('/supervision/audit',{ref,reason:detail,confirmed:true});return refresh();
      }});
  }
  return Object.freeze({render});
})();
