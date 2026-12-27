'use strict';
const AgentTerminals=(()=>{
  const digestText=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),
    b=>b.toString(16).padStart(2,'0')).join('');
  const phases={online:'已验证连接',offline:'等待重连',opening:'正在验证',closed:'已关闭',disabled:'已停用'};
  const states={waiting:'待批准',approved:'已批准',active:'执行中',revoked:'已撤销',expired:'已过期',used:'已使用',failed:'未通过',unknown:'结果不明'};
  const secret=(name='auth',label='独立终端密钥')=>'<label>'+esc(label)+'<input name="'+name+
    '" type="password" autocomplete="off" spellcheck="false" maxlength="64" pattern="[0-9a-f]{64}"></label>';
  const take=(form,name='auth')=>{
    const field=form.elements[name],token=field.value.trim();field.value='';return token;
  };
  async function render(c,name,key,h){
    const {title,note,btn,check,field,text,when,post,get,show,route,empty,raw,member}=c;
    const {row,pair,tag,device,save,checked,input}=h;
    const nodeId=typeof key==='string'?key:key.id;
    const [list,data]=await Promise.all([get('/nodes'),get('/terminals')]);
    const node=list.items.find(n=>n.id===nodeId),info=data.items.find(n=>n.id===nodeId);
    if(!node)throw Error('请重新读取设备。');
    const back=()=>route('nodeTerminal',nodeId),detail=()=>device(nodeId);
    const top=title(node.name+' · '+nodeId.slice(0,8),btn('detail','设备详情'));
    if(!info||!data.configured)return show('终端与文件',top+note('此设备尚未配置独立 SSH 通道。')+
      note('请在主控和设备分别设置限时低权限账号、密钥、回环转发和受限文件服务。服务无法核对强制命令时不会开放对应操作。')+
      note('配对本身不附带终端权限。若仅需核对工程文件，可使用普通受控派工。'),{detail});
    const t=info.active,online=t?.state==='online';
    if(name==='nodeTermEnable'){
      return show('启用反向 SSH',top+
        pair([['连接身份',info.account],['文件账号',info.fileAccount],['Agent 专用账号',info.agent||'未开放'],['最晚到期',when(info.expires)]])+
        note('仅在本次授权中开放终端。关闭时会停止隧道、所有关联会话和临时授权。可在执行端用 terminal-off 强制断开。')+
        secret()+field('seconds','持续时间',[['60','1 分钟'],['300','5 分钟'],['900','15 分钟'],['1800','30 分钟'],['3600','1 小时']],'300')+
        check('restore','在有效期内允许隧道断线重连。不会重放用户命令或恢复原终端。','1')+
        check('checked','已核对设备、账号和仅回环监听策略，确认启用。','1'),{detail},'启用隧道',async(fd,form)=>{
          checked(fd);
          await post('/terminals/open',{node:nodeId,revision:node.revision,fingerprint:node.fingerprint,confirmed:true,
            seconds:Number(fd.get('seconds')),reconnect:fd.has('restore'),secret:take(form)});
          return back();
        });
    }
    if(name==='nodeTermFiles'){
      if(!online||t.id!==key.tunnel)throw Error('文件通道已关闭。');
      const act=async(operation,form)=>post('/terminals/files',{operation,tunnel:t.id,confirmed:true,secret:take(form)||undefined});
      const data=key.list;
      return show('受限文件交换',top+note('只列出专用账号允许的 UTF-8 文本。创建文件不会覆盖已有内容。每份最多 96 KiB。')+
        secret('auth','终端密钥 · 认证超时后请重新输入')+title('可读取文件',btn('list','更新目录'))+
        (data.items.map(f=>row(f.name,f.size+' 字节 · '+f.sha256,btn('read','核对并下载',f.name))).join('')||empty('没有获准读取的文件。'))+
        (data.canCreate.length?title('新建文件')+field('target','允许的新文件名',data.canCreate.map(x=>[x,x]),data.canCreate[0])+
          '<label>从本机选择文本<input type="file" name="upload"></label>'+
          check('checked','已确认目标和内容，不含凭据。回执不明时先刷新目录，不重复发送。','1')+btn('send','上传并核对'):'')+btn('back','返回终端'),
        {detail,back,list:async(_,form)=>route('nodeTermFiles',{...key,list:(await act({action:'list'},form)).result}),
          read:async(file,form)=>{
            const f=(await act({action:'read',file},form)).result;
            const old=data.items.find(x=>x.name===file);
            if(!old||f.sha256!==old.sha256||await digestText(f.text)!==old.sha256)throw Error('文件已改变，请重新列目录。');
            save(f.text,f.name.split('/').at(-1),'text/plain;charset=utf-8');
          },
          send:async(_,form)=>{
            const fd=new FormData(form);checked(fd);
            const f=fd.get('upload'),file=fd.get('target');
            if(!f?.name||f.size>98304||!data.canCreate.includes(file))throw Error('请核对文件大小和目标。');
            const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await f.arrayBuffer());
            const digest=await digestText(text);
            if(!confirm('新建 '+file+'，共 '+f.size+' 字节？'))return;
            const reply=await act({action:'create',file,text,digest},form);
            if(reply.result.sha256!==digest)throw Error('摘要不符，请检查实际文件。');
            return show('文件已核对',title(file)+note(digest)+btn('back','返回终端'),{back});
          }});
    }
    if(name==='nodeTermRequest'){
      if(!online||!info.agent)throw Error('当前没有可用的受限账号。');
      return show('席位申请受限操作',top+note('席位仅能申请读取一个文件或核对一个文件的摘要。用户单独批准后，该席位可以在有效期内执行一次。')+
        pair([['专用账号',info.agent],['隧道到期',when(t.expires)]])+
        secret('seat','成员席位凭单 · 仅限本次申请')+input('file','指定相对文件名','','text','required maxlength="220"')+
        field('action','具体动作',[['inspect','核对摘要'],['read','读取文本']],'inspect')+
        field('seconds','有效时间',[['30','30 秒'],['60','1 分钟'],['300','5 分钟']],'30')+text('reason','申请原因','',true,600),
        {detail},'提交申请',async(fd,form)=>{
          await post('/terminals/request',{tunnel:t.id,action:fd.get('action'),account:info.agent,file:fd.get('file'),
            seconds:Number(fd.get('seconds')),reason:fd.get('reason')},{seat:take(form,'seat')});
          return back();
        });
    }
    const active=data.grants.filter(g=>g.device===node.id);
    const history=data.history.filter(x=>x.device===node.id);
    const act=(op,form)=>post('/terminals/files',{operation:op,tunnel:t.id,secret:take(form)||undefined});
    const items=active.map(g=>row(member(g.member)+' · '+g.account+' · '+(g.action==='read'?'读取':'摘要')+' · '+g.file,
      g.request+' · 到期 '+when(g.expires),
      (g.state==='waiting'?btn('allow','批准一次',g.id):'')+(g.state==='approved'?btn('once','按批准内容执行',g.id):'')+
      (['waiting','approved','active'].includes(g.state)?btn('revoke','撤销',g.id):''),tag(states[g.state]||g.state))).join('');
    return show('终端与文件',top+pair([['普通派工',node.access.active&&node.live&&list.dispatch?'已授权':'未就绪'],
      ['SSH',t?phases[t.state]:'未连接'],['登录账号',info.account],['到期',t?when(t.expires):'—']])+
      (t?title('仅主控回环 · '+t.port,btn('stop','关闭隧道','','ag-danger')):info.busy?note('此设备的隧道由另一个项目使用。'):
        node.live&&node.capabilities.terminal==='available'&&info.available?btn('enable','申请启用隧道','','ag-primary'):note('设备端已禁用、离线或许可到期。'))+
      (t&&!online?note('请等设备本机和受限服务都确认后刷新。'):'')+
      (online?title('用户操作','<a class="ag-btn ag-primary" target="_blank" rel="noopener noreferrer" href="/hub/console#'+t.id+'">打开终端</a>'+btn('files','文件交换'))+
        note('新终端需独立认证。临时离开时请主动断开。使用完成后关闭隧道。')+
        secret('auth','独立终端密钥 · 重新认证或审批时填写')+
        history.filter(x=>x.state==='started'&&x.purpose==='shell').map(x=>row('交互会话 · '+x.id.slice(0,8),when(x.started),btn('disconnect','断开会话',x.id))).join('')+
        (info.agent?title('成员操作',btn('request','用席位申请'))+secret('seat','席位凭单 · 仅在使用已批准操作时填写'):''):'')+
      (items||empty('没有成员申请。'))+raw('文件、授权与终端操作记录',history),
      {detail,enable:()=>route('nodeTermEnable',nodeId),request:()=>route('nodeTermRequest',nodeId),
        stop:async()=>{if(confirm('关闭该设备隧道、用户会话和关联授权？')){await post('/terminals/close',{id:t.id,confirmed:true});return back();}},
        disconnect:async id=>{await post('/terminals/disconnect',{id,confirmed:true});return back();},
        files:async(_,form)=>route('nodeTermFiles',{id:nodeId,tunnel:t.id,list:(await act({action:'list'},form)).result}),
        allow:async(id,form)=>{
          if(!confirm('仅批准这名成员的一次指定操作？'))return;
          await post('/terminals/decide',{id,decision:'approve',secret:take(form),confirmed:true});return back();
        },
        revoke:async id=>{await post('/terminals/decide',{id,decision:'revoke',confirmed:true});return back();},
        once:async(id,form)=>{
          const out=await post('/terminals/use',{id},{seat:take(form,'seat')});
          return show('已用完本次授权',raw('受限操作结果',out.result,true)+btn('back','返回终端'),{back});
        }});
  }
  return {render};
})();
