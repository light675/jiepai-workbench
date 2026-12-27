'use strict';
const AgentNodes=(()=>{
  const status=n=>n.status==='pending'?n.canApprove?'待核对':'待处理':n.status==='revoked'?'已撤销':n.live?'在线':'离线';
  const tech=n=>({linux:'Linux',win32:'Windows',darwin:'macOS'})[n.os]+' · '+n.id.slice(0,8);
  const ways={fixed:'固定设备',prefer:'优先设备',candidates:'限定候选'};
  const jobs={queued:'等待',running:'运行中',stopping:'正在停止',interrupted:'待核对',failed:'未通过',cancelled:'已停止',succeeded:'已交付'};
  const tunnel={disabled:'未启用',opening:'正在连接',online:'已连接',stopping:'正在关闭',offline:'未连接',failed:'连接失败'};
  const tick=(v,u='')=>v==null?'未知':v.toLocaleString('zh-CN')+u;
  const input=(name,title,value,type='text',extra='')=>'<label>'+esc(title)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>';
  const tag=(v,live=false)=>'<span class="nd-label'+(live?' nd-active':'')+'">'+esc(v)+'</span>';
  const pair=fields=>'<dl class="nd-grid">'+fields.map(([title,value])=>'<div><dt>'+esc(title)+'</dt><dd>'+esc(String(value))+'</dd></div>').join('')+'</dl>';
  const row=(label,desc,actions,chip='')=>'<section class="nd-row"><div><div class="nd-line"><b>'+esc(label)+'</b>'+chip+'</div><small>'+esc(desc)+
    '</small></div><div class="co-line">'+actions+'</div></section>';
  function save(data,name,type='application/json'){
    const link=document.createElement('a');
    link.download=name;
    const url=URL.createObjectURL(new Blob([typeof data==='string'?data:JSON.stringify(data,null,2)],{type}));
    link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),15000);
  }
  async function hub(route,body){
    const r=await fetch('/hub/'+route,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json','X-Jiepai-Auth':'1'},body:body&&JSON.stringify(body)});
    const result=await r.json();if(!r.ok)throw Error(result.message||'会话操作未完成。');return result;
  }
  async function logout(){
    if(!confirm('退出当前登录并关闭此会话的终端？常规节点作业按原授权继续。'))return;
    try{await hub('logout',{});}finally{location.replace('/');location.reload();}
  }
  document.addEventListener('DOMContentLoaded',()=>{
    if(!AgentClient.hub)return;
    const parent=document.querySelector('.sidebar-footer');
    if(!parent)return;
    const action=document.createElement('button');
    action.className='nav-link';action.type='button';action.textContent='退出自托管主控';
    action.onclick=logout;parent.insertBefore(action,parent.querySelector('.local-state'));
  });
  function checked(fd){if(!fd.has('checked'))throw Error('请先核对授权和范围。');}
  async function render(c,name,key){
    const {title,btn,field,text,raw,when,note,empty,check,attr,get,post,api,show,route,member,people,tasks,m,exit}=c;
    const back=()=>route('nodes'),device=id=>route('nodeDetail',id),job=id=>route('nodeJob',id);
    if(!AgentClient.hub)return show('设备管理',title('单机工作区')+
      note('当前服务只接受本机访问。远程主控、设备配对与反向 SSH 均未开启。')+
      title('需要连接第二台电脑时')+note('按发布目录中的《部署与设备管理》配置独立 HTTPS 地址，在该地址登录后进入「协作 → 设备管理」。')+
      note('原浏览器项目不会自动传到其他地址。请先导出个人备份，明确选择要导入的内容。')+btn('access','查看本机控制'),{access:()=>route('access')});
    if(name.startsWith('nodeTerm'))return AgentTerminals.render(c,name,key,{row,pair,tag,save,checked,input,device});
    if(name==='nodeSessions'){
      const list=await hub('sessions');
      return show('主控登录',title(location.host,btn('back','设备列表'))+
        note('退出会关闭对应终端，浏览器中的个人项目和授权的普通作业会保留。')+
        list.items.map(s=>row(s.current?'当前登录':'其他会话 · '+s.id.slice(0,8),'登录 '+when(s.created)+' · 最近活动 '+when(s.seen)+' · 到期 '+when(s.expires),
        s.current?btn('out','退出登录'):btn('drop','撤销会话',s.id,'ag-danger'))).join(''),
        {back,out:logout,drop:async id=>{if(confirm('立即撤销该会话？')){await hub('revoke',{id});return route(name);}}});
    }
    if(name==='nodeInvite')return show('配对新设备',title('一次性配对码')+
      note('在执行端初始化独立设备，把配对码写入仅当前账号能读取的临时文件。启动配对后回到此项目，逐位核对公钥指纹。')+
      field('minutes','有效时间',[['2','2 分钟'],['5','5 分钟'],['10','10 分钟']],'5')+
      check('checked','只将配对码交给我控制的这台设备。配对不会开放工程或 SSH。','1'),{},'生成一次性配对码',async fd=>{
        checked(fd);
        const inv=await post('/nodes/invite',{minutes:Number(fd.get('minutes')),confirmed:true});
        show('等待设备申请',title('有效至 '+when(inv.expires),btn('back','检查申请'))+note('配对码只在此处展示一次。使用后请删去执行端的临时文件。')+
          '<label>一次性配对码<input type="password" readonly autocomplete="off" id="nd-code"></label>'+btn('see','显示或隐藏')+btn('cancelCode','撤回')+
          raw('执行端命令 · 路径替换为已准备的文件','node agent/node-worker.cjs pair "<node.json 的绝对路径>" "<配对文件的绝对路径>"',true),
          {back,see:(_,f)=>{const x=f.querySelector('#nd-code');x.type=x.type==='password'?'text':'password';x.select();},
            cancelCode:async()=>{await post('/nodes/cancel',{id:inv.id,confirmed:true});return back();}}).querySelector('#nd-code').value=inv.code;
      });
    if(name==='nodeJob'||name==='nodeRetry')return AgentRemoteTasks.detail(c,key,name,{row,pair,tag,save,checked,input,job,ways,jobs});
    if(name==='nodeOrder'||name==='nodePreview')return AgentRemoteTasks.order(c,key,name,{row,pair,tag,save,checked,input,job,ways,jobs});
    const display=await get('/nodes'),items=display.items;
    const controls={back,device,job,sessions:()=>route('nodeSessions'),invite:()=>route('nodeInvite'),new:id=>route('nodeOrder',id),
      terminal:id=>route('nodeTerminal',id),cancelCode:async id=>{if(confirm('撤回未使用的配对码？')){await post('/nodes/cancel',{id,confirmed:true});return back();}}};
    if(name==='nodes'){
      const recent=(await get('/nodes/jobs')).items;
      const online=items.filter(n=>n.live).length;
      const trust=items.filter(n=>n.live&&n.access.active).length;
      return show('设备管理',title('执行端',btn('sessions','登录会话')+btn('invite','配对设备','','ag-primary'))+
        pair([['设备在线',online+' / '+items.filter(n=>n.status==='paired').length],['当前项目可用',display.dispatch?trust:'已停发'],
          ['终端连接',items.filter(n=>n.live&&n.metrics?.terminal==='online').length],['待核对作业',recent.filter(r=>r.status==='interrupted').length]])+
        (display.dispatch?'':note('主控派工总开关已关闭。配对和撤销仍可用。'))+
        (items.map(n=>row(n.name,tech(n)+' · '+(n.access.active?'项目已授权':'无项目授权')+' · 终端'+(n.live?tunnel[n.metrics.terminal]:'离线'),
          btn('device','查看',n.id)+(n.live&&n.access.active&&display.dispatch?btn('new','派工',n.id):''),tag(status(n),n.live))).join('')||
          empty('尚未登记设备。先在执行端生成独立身份，再申请配对。'))+
        display.invites.map(i=>row('待使用 · '+i.id.slice(0,8),'有效至 '+when(i.expires)+' · 失败 '+i.attempts+' 次',btn('cancelCode','撤回',i.id))).join('')+
        title('节点作业',btn('all','全部作业'))+
        (recent.slice(0,8).map(r=>row(r.title,when(r.createdAt)+' · '+member(r.member)+' · '+ways[r.remote.strategy],
          btn('job','核对',r.id),tag(jobs[r.status],r.status==='running'))).join('')||empty('暂无节点作业。'))+
        raw('最近 100 条连接与授权记录',display.events),{...controls,all:()=>route('nodeJobs')});
    }
    if(name==='nodeJobs'){
      const recent=(await get('/nodes/jobs')).items;
      return show('节点作业',title('最近 120 条',btn('back','设备列表'))+
        (recent.map(r=>row(r.title,when(r.createdAt)+' · '+member(r.member)+' · '+r.reason,btn('job','核对',r.id),tag(jobs[r.status]))).join('')||empty('没有作业。')),controls);
    }
    const n=items.find(x=>x.id===key);
    if(!n)throw Error('设备已不存在，请重新读取列表。');
    const v=n.capabilities,meter=n.metrics,a=n.access;
    const base={node:n.id,revision:n.revision,confirmed:true};
    const review=async action=>{
      const words={approve:'已逐位核对本机与主控两处指纹，批准设备配对',rotate:'已核对新指纹并接受密钥轮换，原项目授权随即停止',
        'reject-key':'拒绝这次轮换申请',revoke:'撤销整台设备并切断远程访问。已开始的作业仍需核对退出证明'};
      if(!confirm(words[action]+'？'))return;
      await post('/nodes/decision',{...base,action,fingerprint:n.fingerprint,...['rotate','reject-key'].includes(action)?{next:n.rotation.fingerprint}:{}});
      return device(n.id);
    };
    if(name==='nodeGrant'){
      const validRoots=v.roots.filter(r=>r.modes.length);
      const allowed=validRoots.flatMap(r=>r.actions);
      return show('项目授权',title(n.name,btn('device','设备详情',n.id))+
        note('选择本项目需要的工程范围和工具。执行时仍需逐单确认任务内容、文件和目标设备。')+
        title('工作区')+validRoots.map(r=>check('roots',r.label+' · '+r.files.length+' 个文件',r.id,a.active&&a.policy.roots.includes(r.id))).join('')+
        title('工具')+v.adapters.filter(x=>allowed.includes(x.id)).map(x=>check('adapters',x.name+' · '+(x.write?'可修改副本':'只读')+' · '+(x.model||x.version),
          x.id,a.active&&a.policy.adapters.includes(x.id))).join('')+
        field('minutes','时长上限 · 以设备许可为限',[['5','5 分钟'],['60','1 小时'],['480','8 小时'],['1440','1 天'],['10080','7 天']],'60')+
        note('设备许可到期 '+when(v.expires))+check('checked','授权仅用于此项目。替换授权时会停止原授权下的在途作业。','yes'),controls,'确认授权',async fd=>{
          checked(fd);
          if(!fd.has('adapters')||!fd.has('roots'))throw Error('请选择工作区和工具。');
          await post('/nodes/decision',{...base,expected:a.revision,capabilities:n.digest,action:'link',
            expires:Math.min(v.expires,Date.now()+Number(fd.get('minutes'))*60000),roots:fd.getAll('roots'),adapters:fd.getAll('adapters')});
          return device(n.id);
        });
    }
    const admin=n.status==='paired',allow=n.live&&a.active&&display.dispatch;
    const actions=(n.canApprove?btn('approve','核对并批准','','ag-primary'):'')+(n.status!=='revoked'?btn('revoke','撤销设备','','ag-danger'):'');
    return show(n.name,title(tech(n)+' · '+status(n),btn('back','设备列表')+actions)+
      note('设备编号 '+n.id)+note('公钥指纹 SHA-256 · '+n.fingerprint)+
      (n.rotation?title('有新的密钥申请',btn('rotate','确认轮换')+btn('rejectKey','拒绝'))+note('新指纹 '+n.rotation.fingerprint):'')+
      (n.status==='pending'?note(n.canApprove?'请核对执行端显示的完整公钥指纹。':'此申请已过期或需要在发出配对码的项目中处理。'):'')+
      pair([['系统',v.os+' / '+v.arch],['Node.js',v.version],['连接代次',n.epoch],['心跳',when(n.pulse)||'尚未连接'],
        ['CPU',tick(meter?.load,'%')],['可用内存',tick(meter?.freeMB,' MB')],['可用磁盘',tick(meter?.diskMB,' MB')],['活动进程',tick(meter?.running.length)]])+
      (meter&&!n.live?note('资源读数来自断线前最后一次报告。'):'')+
      title('项目派工',admin?(allow?btn('new','派发作业',n.id,'ag-primary'):'')+(v.roots.length?btn('grant',a.active?'修改授权':'授权项目'):'')+
        (a.active?btn('unlink','停止授权','','ag-danger'):''):'')+
      note(a.active?'授权至 '+when(a.expires)+' · '+a.policy.roots.length+' 个目录，'+a.policy.adapters.length+' 项工具':'尚未开放本项目。配对完成后，仍须在设备端配置允许的目录和工具。')+
      v.roots.map(r=>row(r.label,r.modes.map(k=>k==='fixed'?'远端固定':'同步文件').join(' / ')+' · '+r.files.length+' 个允许路径',
        raw('清单',r))).join('')+
      v.adapters.map(x=>row(x.name,(x.terms==='role'?'按角色选择 · 目录中 '+x.catalog.length+' 个模型':x.model||x.type)+' · '+x.version+' · '+x.timeout+' 秒',
        (allow&&x.quota&&a.policy.adapters.includes(x.id)?btn('probe','重新探测',x.id):'')+raw('能力',x),
        tag(({tested:'已运行',connected:'已检查',configured:'待检查',unavailable:'不可用'})[x.status],x.status==='tested'))).join('')+
      title('远程终端 · '+(n.live?tunnel[meter.terminal]:'离线'),admin?btn('terminal','终端与文件',n.id):'')+
      note('终端独立授权，关闭后普通派工仍按项目授权运行。')+
      (meter?.running||[]).map(p=>row('进程 '+(p.pid||'待确认'),p.id+' · '+p.state,btn('job','本项目核对',p.id))).join('')+
      raw('连接与权限变更',display.events.filter(e=>e.device===n.id)),{...controls,approve:()=>review('approve'),revoke:()=>review('revoke'),
        rotate:()=>review('rotate'),rejectKey:()=>review('reject-key'),grant:()=>route('nodeGrant',n.id),
        probe:async adapter=>{
          if(!confirm('在这台设备上检查 CLI 和登录可用性？探测不会自动推算账号额度。'))return;
          const proof=await post('/nodes/probe',{...base,adapter});
          return show('设备探测完成',title(proof.name,btn('device','设备详情',n.id))+
            note('检查时间 '+when(proof.at)+'。十分钟内可到资源与预算核对并登记读数。'),controls);
        },
        unlink:async()=>{if(confirm('停止本项目对这台设备的授权并核对在途作业？')){
          await post('/nodes/decision',{...base,action:'unlink',expected:a.revision});return device(n.id);}}});
  }
  return {render,save};
})();
