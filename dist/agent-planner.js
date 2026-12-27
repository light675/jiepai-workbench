'use strict';
const AgentPlanner=(()=>{
  const events={project:'项目更新',completed:'确认完成',progress:'进度汇报',daily:'日总结',stage:'阶段完成',delivery:'最终交付',failure:'故障升级',
    recovery:'故障恢复',quota:'额度预警',decision:'待用户决策',artifact:'产物就绪',custom:'总设计师消息'};
  const states={queued:'排队',running:'执行中',waiting:'等待',unknown:'结果未知',done:'已执行',failed:'执行失败',skipped:'已跳过',merged:'已合并',
    cancelled:'已取消',enabled:'已生效',disabled:'已停用',revoked:'已撤销',finished:'已结束',invalid:'需要复核'};
  const input=(key,label,value,type='text',opts='required')=>'<label>'+esc(label)+'<input name="'+esc(key)+'" type="'+type+'" value="'+esc(String(value??''))+'" '+opts+'></label>';
  const num=(key,label,value,min=1,max=1440)=>input(key,label,value,'number','required min="'+min+'" max="'+max+'" step="1"');
  const zone=(n,tz)=>{
    const stamp=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
    const p=Object.fromEntries(stamp.formatToParts(n).map(x=>[x.type,x.value]));
    return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
  };
  const when=(n,tz)=>n?zone(n,tz).replace('T',' '):'—';
  const summary=rows=>'<div class="co-summary">'+rows.map(([label,n])=>'<span>'+esc(label)+'<b>'+esc(String(n))+'</b></span>').join('')+'</div>';
  const pair=html=>'<div class="co-pair">'+html+'</div>';
  const line=html=>'<div class="co-line">'+html+'</div>';
  const section=html=>'<section class="rp-group">'+html+'</section>';
  const group=(key,html,active=true)=>'<div class="rp-group" data-rp="'+esc(key)+'"'+(active?'':' hidden')+'>'+html+'</div>';
  const toggle=(form,key,show)=>{
    const box=form.querySelector('[data-rp="'+key+'"]');
    if(!box)return;
    box.hidden=!show;
    for(const el of box.querySelectorAll('input,select,textarea'))el.disabled=!show;
  };
  const checked=f=>{if(!f.has('checked'))throw Error('请先核对范围并勾选确认。');};
  const entries=o=>Object.entries(o);
  function hours(u,k,label,p){
    return section(u.check(k+'On',label,'1',!!p)+group(k,
      pair(input(k+'From','开始时分',p?.from||'09:00','time')+input(k+'To','结束时分',p?.to||'18:00','time'))+
      '<div class="rp-days">'+[1,2,3,4,5,6,0].map(i=>u.check(k+'D','周'+'日一二三四五六'[i],i,!p||p.days.includes(i))).join('')+'</div>',!!p));
  }
  function period(f,k){
    if(!f.has(k+'On'))return null;
    const days=f.getAll(k+'D').map(Number);
    if(!days.length)throw Error('启用时段后请至少选择一天。');
    return {days,from:f.get(k+'From'),to:f.get(k+'To')};
  }
  function connect(form,keys){
    if(!form)return;
    for(const k of keys){
      const el=form.elements.namedItem(k+'On');
      if(!el)continue;
      const apply=()=>toggle(form,k,el.checked);
      el.addEventListener('change',apply);apply();
    }
  }
  function download(name,contents){
    const type=name.endsWith('.csv')?'text/csv':name.endsWith('.md')?'text/markdown':'application/json';
    const url=URL.createObjectURL(new Blob([contents],{type:type+';charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  const list=(items,names)=>items.map(k=>names[k]||k).join('、')||'无';
  return {input,num,zone,when,pair,line,summary,section,group,toggle,checked,entries,hours,period,connect,download,list,events,states};
})();
