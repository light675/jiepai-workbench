'use strict';
const AgentCapacity=(()=>{
  const grades=[['C','C · 文档与重复操作'],['B','B · 常规实现'],['A','A · 复杂设计和审计'],['S','S · 核心攻关']];
  const precision={unknown:'未知',reported:'人工核验',estimate:'估计'};
  const categories={execution:'任务',meeting:'专题会',discussion:'讨论',audit:'独立审查',remote:'节点执行'};
  const metric={calls:'次数',parallel:'并发',seconds:'总秒数',tokens:'Token',cents:'费用（分）'};
  const kind={single:'每次执行',daily:'上海自然日',total:'全部历史',conference:'每场会议'};
  const disp=x=>x==null?'未知':String(x);
  const date=v=>v?new Date(v+28800000).toISOString().slice(0,16):'';
  const stamp=v=>v?new Date(v+':00+08:00').getTime():null;
  const number=(fd,key)=>fd.get(key)===''?null:Number(fd.get(key));
  const percent=n=>n===null?'—':(100*n).toFixed(1)+'%';
  const faults={quota:'额度',access:'权限与授权',network:'连接与租期',timeout:'超时',resource:'资源',changed:'基准变化',validation:'核验',process:'进程',other:'未分类'};
  const filter=fd=>{
    const query={};
    for(const [name,value] of fd)if(value)query[name]=['from','to'].includes(name)?String(stamp(value)):value;
    return query;
  };
  const input=(key,title,value='',min=0,max=1000000000000,required=false)=>'<label>'+esc(title)+
    '<input type="number" inputmode="numeric" step="1" name="'+key+'" value="'+esc(value??'')+'" min="'+min+'" max="'+max+'"'+(required?' required':'')+'></label>';
  const time=(key,title,value)=>'<label>'+esc(title)+'<input type="datetime-local" name="'+key+'" value="'+date(value)+'"></label>';
  const pair=(...items)=>'<div class="co-pair">'+items.join('')+'</div>';
  function dispatch(c){
    return pair(c.field('difficulty','难度',grades,'B'),input('weight','用户优先级 · 0 至 999',0,0,999,true))+
      pair(time('deadline','最晚完成时间 · 上海时间，可选'),c.check('critical','关键任务，等待原资源','1'));
  }
  function task(fd){
    return {difficulty:fd.get('difficulty')||'B',critical:!!fd.get('critical'),deadline:stamp(fd.get('deadline')),priority:Number(fd.get('weight')||0)};
  }
  async function render(c,name,id){
    const {post,get,btn,note,title,raw,check,field,show,route,empty,when,member,task:taskName}=c;
    const data=await get('/capacity');
    const refresh=()=>route('capacity');
    if(name==='capRead'){
      const a=data.pools.find(x=>x.quota===id);
      if(!a)throw Error('账号已变化。');
      const probe=a.probes[0];
      return show('核对额度',title(a.provider+' · '+a.alias)+
        note('同一供应方和账号别名的模型共用这份记录。单位为可执行的请求次数，请填未扣本机在途预留的读数。人工登记不会更改供应方余额。')+
        pair(field('kind','读数来源',Object.entries(precision),a.kind),'<label>证据说明<input name="origin" value="'+esc(a.origin||'')+'" maxlength="180" required placeholder="来源和采样依据，不填密钥"></label>')+
        pair(input('used','累计使用',a.used),input('remaining','当前剩余',a.remaining==null?null:a.remaining+a.active))+
        pair(time('until','有效至 · 上海时间',a.until),time('resetAt','预计重置 · 上海时间',a.resetAt))+
        pair(input('parallel','账号最大并发',a.parallel||1,1,10000,true),input('reserved','关键任务预留并发',a.reserved||0,0,10000,true))+
        note(a.id==='mock'?'模拟器仅用于隔离演练。':probe?'最近探测 · '+probe.name+' · '+when(probe.at)+(probe.fixture?' · 替身':''):'如需解除限额，请先到本机 CLI 或设备详情重新探测，再核实读数。')+
        note('到达重置时间会暂停使用旧读数。余额未知时不承诺恢复时间。')+
        check('checked','确认本次登记同步作用于该账号的所有项目','yes'),{},'保存本次核验',async fd=>{
          if(!fd.get('checked'))throw Error('请确认变更范围。');
          const kind=fd.get('kind');
          await post('/capacity/sample',{quota:a.quota,kind,expectedRevision:a.revision,parallel:number(fd,'parallel'),reserved:number(fd,'reserved'),
            used:kind==='unknown'?null:number(fd,'used'),remaining:kind==='unknown'?null:number(fd,'remaining'),origin:fd.get('origin'),
            resetAt:stamp(fd.get('resetAt')),until:stamp(fd.get('until')),probeId:probe?.id||null,confirmed:true});return refresh();
        });
    }
    if(name==='capRules'){
      const account=data.pools.find(x=>x.quota===id);
      const settings=account?account.budget:data[id],rules=settings.rules;
      const nodeList=account?[]:[{id:'local',name:'所有本机执行'},...(id==='project'?data.nodes:[])];
      const modelList=account?[]:[{id:'mock',name:'模拟器'},...(id==='project'?data.models:[])];
      const nodes=nodeList.map((node,index)=>{
        const current=rules.nodes.find(x=>x.node===node.id),key='n'+index;
        const r=current||{from:0,to:0,parallel:1,maxCpu:100,minFreeMB:0,minDiskMB:0};
        const clock=n=>(Math.floor(n/60)+'').padStart(2,'0')+':'+String(n%60).padStart(2,'0');
        const tm=(label,k)=>'<label>'+label+'<input type="time" name="'+key+k+'" value="'+clock(r[k])+'" required></label>';
        return '<details class="ag-evidence"><summary>'+esc(node.name)+(current?' · 已限制':'')+'</summary>'+
          check(key,'启用限制','yes',!!current)+pair(input(key+'parallel','并发',r.parallel,1,10000,true),input(key+'maxCpu','CPU 负载上限 %',r.maxCpu,1,100,true))+
          pair(input(key+'minFreeMB','可用内存至少 MiB',r.minFreeMB),input(key+'minDiskMB','数据盘可用至少 MiB',r.minDiskMB))+
          pair(tm('开始 · 上海时间','from'),tm('结束 · 相同表示全天','to'))+'</details>';
      }).join('');
      const models=modelList.map((v,i)=>{
        const r=rules.profiles.find(x=>x.model===v.id);
        return '<details class="ag-evidence"><summary>'+esc(v.name)+(r?' · '+(r.enabled?r.grade:'暂停'):'')+'</summary>'+
          field('m'+i,'匹配能力',[['','默认'],...grades,['disabled','停用候选']],r?r.enabled?r.grade:'disabled':'')+
          input('sec'+i,'预计时长（秒）',r?.seconds||60,1,86400,true)+'</details>';
      }).join('');
      const limits=Object.entries(kind).map(([k,label])=>'<fieldset class="cp-limits"><legend>'+label+'</legend>'+
        Object.entries(metric).map(([metric,title])=>input(k+'-'+metric,title,rules[k]?.[metric])).join('')+'</fieldset>').join('');
      return show((account?'账号 · '+account.alias+' · ':id==='project'?'项目':'全局')+'预算 · r'+settings.revision,
        note('留空表示该项不再加限。0 表示不允许消耗。全局、账号、项目和执行授权同时生效，按较严者执行。无法证明 Token 硬上限的 CLI 将等待核对。')+
        limits+(account?note('该上限由同一账号下的所有模型、节点及项目共享。','hs-warn'):
        title('节点工作时段与资源准入')+note('在派发时核实资源，CPU 与可用空间是准入条件。')+nodes+
        title('模型匹配')+note('默认真实候选按 B 级。模型能力为调度偏好，不能变更工具、账号和目录的授权。')+models)+
        check('checked','已确认这些限制将作用于新派发的工作','yes'),{},'保存预算',async fd=>{
          if(!fd.get('checked'))throw Error('请先确认变更范围。');
          const out={nodes:[],profiles:[]};
          for(const k of Object.keys(kind))out[k]=Object.fromEntries(Object.keys(metric).map(m=>[m,number(fd,k+'-'+m)]).filter(([,v])=>v!==null));
          const readTime=value=>{const [h,m]=value.split(':').map(Number);return h*60+m;};
          for(const [i,node] of nodeList.entries()){
            const key='n'+i;
            if(fd.get(key))out.nodes.push({node:node.id,from:readTime(fd.get(key+'from')),to:readTime(fd.get(key+'to')),parallel:number(fd,key+'parallel'),
              maxCpu:number(fd,key+'maxCpu'),minFreeMB:number(fd,key+'minFreeMB')||0,minDiskMB:number(fd,key+'minDiskMB')||0});
          }
          for(const [i,model] of modelList.entries()){
            const grade=fd.get('m'+i);
            if(grade)out.profiles.push({model:model.id,grade:grade==='disabled'?'C':grade,enabled:grade!=='disabled',seconds:number(fd,'sec'+i)});
          }
          await post('/capacity/rules',{...(account?{target:'account',quota:id}:{target:id}),rules:out,expectedRevision:settings.revision,confirmed:true});return refresh();
        });
    }

    if(name==='capExport'){
      const opts=JSON.parse(id),result=await get('/capacity/export-preview',opts);
      const csv=result.format==='csv';
      return show('脱敏评测导出',title('本地文件 · '+result.rows+' 组',btn('format',csv?'切换 JSON':'切换 CSV'))+
        note('使用当前筛选范围，仅包含匿名组号、汇总计数、比率、毫秒、Token 与费用分。未知值在 CSV 中留空，在 JSON 中写为 null。')+
        note('可作为 Future AGI 数据集的输入。节拍不主动上传。小样本仍可能被间接识别，分享前请复核。','hs-warn')+
        raw('本机组号对照 · 不随文件导出',result.local)+raw('将要导出的全部内容',result.text,true)+note('SHA-256 · '+result.digest)+
        check('checked','我已核对分组和文件内容。',1),{
          format:()=>route('capExport',JSON.stringify({...result.query,format:csv?'json':'csv'}))
        },'保存 '+result.format.toUpperCase(),async f=>{
          AgentPlanner.checked(f);
          const data=await post('/capacity/export',{query:result.query,proof:result.proof,confirmed:true});
          if(data.digest!==result.digest||data.text!==result.text)throw Error('数据发生变化，请重新核对。');
          AgentPlanner.download('jiepai-evaluation-'+data.digest.slice(0,10)+'.'+data.format,data.text);
        });
    }
    if(name==='capStats'){
      const opts=id?JSON.parse(id):{group:'model',all:'0'};
      const summary=await get('/capacity/stats',opts);
      const group=[['model','模型'],['role','职责'],['node','节点'],['scope','项目'],['kind','任务类型'],['difficulty','难度']];
      const scope=field('all','范围',[['0','当前项目'],['1','所有本人项目']],opts.all);
      const kinds=field('kind','任务类型',[['','全部'],...Object.entries(categories)],opts.kind||'');
      const rows=summary.items.map(v=>{
        const name=opts.group==='scope'?'项目 '+v.name.slice(0,8):opts.group==='kind'?categories[v.name]||v.name:opts.group==='role'?AgentRoster.roles[v.name]?.[0]||v.name:
          opts.group==='node'?data.nodes.find(n=>n.id===v.name)?.name||v.name:v.name;
        return '<section class="co-entry">'+title(name+' · '+(v.simulated?'模拟或替身':'执行端'))+
          note('结算 '+v.samples+' · 在途 '+v.held+' · 成功率 '+percent(v.rate)+' · 首验通过 '+percent(v.firstRate)+'（'+v.firstPass+' / '+v.firstReview+'） · 返工 '+v.rework)+
          note('平均耗时 '+(v.averageMs===null?'—':(v.averageMs/1000).toFixed(1)+' 秒')+' · Token '+disp(v.tokens)+' · 费用 '+(v.cents===null?'未知':v.cents+' 分'))+
          note('只采纳进度 '+v.progressOnly+' · 已回写完成 '+v.completed+' · 待验收 '+v.pendingReview+' · 待复核 '+v.recheck+' · 回写冲突或失败 '+v.writeConflict)+
          (v.failed?note('失败 '+v.failed+' 次　'+Object.entries(v.faults).map(([k,n])=>(faults[k]||k)+' '+n).join(' · '),'hs-warn'):'')+
          raw('计数与未知项目',v)+'</section>';
      }).join('');
      return show('执行统计',pair(field('group','分组',group,opts.group),scope)+pair(kinds,field('difficulty','任务难度',[['','全部'],...grades],opts.difficulty||''))+
        pair(time('from','起点 · 上海时间',Number(opts.from)),time('to','终点 · 不含',Number(opts.to)))+
        pair(field('origin','执行来源',[['','全部'],['real','仅执行端'],['simulated','仅模拟或替身']],opts.origin||''),
          '<div class="co-line">'+btn('exportStats','预览脱敏导出')+'</div>')+
        note('成功率按已结算执行计算。首验只计初次完成验收和驳回，只采纳进度另列。返工按有关联的后续执行计数。用量或费用缺少实测值时，总量显示未知。')+
        (rows||empty('此范围还没有资源记录。')),{exportStats:(_,form)=>route('capExport',JSON.stringify({...filter(new FormData(form)),format:'csv'}))},
        '应用筛选',async fd=>route('capStats',JSON.stringify(filter(fd))));
    }
    const pools=data.pools.map(a=>'<section class="co-entry">'+title(a.provider+' · '+a.alias,btn('account','账号预算 · r'+a.budget.revision,a.quota)+btn('read','登记读数',a.quota))+
      note(precision[a.kind]+' · 已用 '+disp(a.used)+' · 可用 '+disp(a.remaining)+' · 在途 '+a.active+' / '+disp(a.parallel)+
        (a.reserved?' · 预留 '+a.reserved:'')+(a.resetAt?' · 预计重置 '+when(a.resetAt):''))+
      (a.reason?note(a.reason,a.blocked?'hs-warn':''):'')+raw('采样与探测',a)+'</section>').join('');
    const history=data.history.map(r=>'<details class="ag-evidence"><summary>'+esc(when(r.requested_at)+' · '+r.model+' · '+
      (r.simulated?'模拟或替身 · ':'')+({held:'已预留',settled:'已结算',released:'已释放'})[r.state])+'</summary>'+
      note((r.task?taskName(r.task)+' · ':'')+member(r.member)+' · '+r.difficulty+' · '+(r.info.reason||'指定资源'))+
      note('上限 '+r.seconds+' 秒 · 消耗 Token '+disp(r.actual_tokens)+' · 费用 '+disp(r.actual_cents)+'（分）')+
      raw('预留依据、排序与候选',r.info)+'</details>').join('');
    const metrics=data.metrics;
    return show('额度与预算',title('账号额度',btn('stats','查看统计'))+
      note('同名账号跨项目、节点和模型共用。额度按可发起的请求次数计，在途预留已扣除。模拟器与真实账号分开。')+
      pools+title('派工限制')+note('本机 CPU '+(metrics.cpu==null?'采样中':metrics.cpu+'%')+' · 可用内存 '+metrics.memory+' MiB · 可用磁盘 '+disp(metrics.disk)+' MiB')+
      '<div class="co-line">'+btn('rules','全局预算 · r'+data.global.revision,'global')+btn('rules','项目预算 · r'+data.project.revision,'project')+'</div>'+
      title('项目流水 · 最近 60 次')+(history||empty('还没有预留或结算。')),
      {account:key=>route('capRules',key),read:key=>route('capRead',key),stats:()=>route('capStats'),rules:key=>route('capRules',key)});
  }
  return Object.freeze({render,grades,dispatch,task});
})();
