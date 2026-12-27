'use strict';
const AgentApiShapes=(()=>{
  const codes=['空值','布尔','整数','数值','文本','数组','对象'];
  function shape(data,fields){
    if(!data||data.encoding||!/^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(data.mimeType)||typeof data.text!=='string'||data.text.length>512000)return [];
    let raw;
    try{raw=JSON.parse(data.text);}catch{return [];}
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return [];
    const pairs=[];
    fields.forEach((field,i)=>{
      if(!Object.hasOwn(raw,field))return;
      const v=raw[field];
      pairs.push([i,v===null?0:typeof v==='boolean'?1:Number.isInteger(v)?2:typeof v==='number'?3:typeof v==='string'?4:Array.isArray(v)?5:6]);
    });
    return pairs;
  }
  function projectHar(raw,policy){
    const entries=raw?.log?.entries;
    if(!Array.isArray(entries)||entries.length>4000)throw Error('需要有效的 HAR 文件，最多 4000 条记录。');
    const skipped={outside:0,path:0,invalid:0},rows=[];
    for(const x of entries){
      if(x?._webSocketMessages){skipped.invalid++;continue;}
      const req=x?.request,res=x?.response;
      if(typeof req?.url!=='string'||typeof req.method!=='string'||!Number.isInteger(res?.status)||res.status<100||res.status>599){
        skipped.invalid++;continue;
      }
      let address;
      try{address=new URL(req.url);}catch{skipped.invalid++;continue;}
      if(address.origin!==policy.origin||address.username||address.password){skipped.outside++;continue;}
      // Match the raw absolute URL up to the query too. Never normalize traversal or escapes into a permitted endpoint.
      if(req.url.split(/[?#]/,1)[0]!==policy.origin+address.pathname){skipped.path++;continue;}
      const i=policy.routes.findIndex(a=>a.verb===req.method&&a.path===address.pathname);
      if(i<0){skipped.path++;continue;}
      rows.push([i,req.method,res.status,shape(req.postData,policy.fields),shape(res.content,policy.fields)]);
    }
    if(rows.length>200)throw Error('符合范围的样本超过 200 条，请缩小范围或拆分文件。');
    if(!rows.length)throw Error('没有符合当前来源、方法和静态路径的样本。未提交原文件。');
    return {rows,skipped};
  }
  function policy(u,x){
    const {m,show,text,check,post,note,route,people}=u,c=x.config,a=c.rules||{};
    const form='<label>授权来源<input name="origin" required type="url" maxlength="190" placeholder="https://example.test" value="'+esc(a.origin||'')+'"></label>'+
      text('routes','静态端点 · 每行一项，如 GET /v1/tasks',(a.routes||[]).map(r=>r.verb+' '+r.path).join('\n'),true,3600)+
      text('fields','允许的顶层 JSON 字段 · 逗号分隔，可留空',(a.fields||[]).join(', '),false,800)+
      '<label>有效分钟数 · 最长一天<input type="number" name="window" required min="1" max="1440" value="60"></label>'+
      note('默认仅你可用。可授权以下项目成员通过席位提交同一范围的脱敏结构并查看本次结果。')+
      '<div class="co-picker">'+people.map(([id,name])=>check('person',name,id,a.people?.includes(id))).join('')+'</div>'+
      check('checked','我拥有或已获准使用这些端点和字段。仅在本机处理，重新配置会替换当前授权。',1);
    return show('授权范围',form,{},'保存限时授权',async f=>{
      if(!f.has('checked'))throw Error('请确认来源和授权范围。');
      const routes=f.get('routes').trim().split(/\r?\n/).filter(t=>t.trim()).map(t=>{
        const [verb,path,...extra]=t.trim().split(/\s+/);
        if(!path||extra.length)throw Error('每行应为一个方法和一个静态路径。');
        return {verb:verb.toUpperCase(),path};
      });
      const rules={origin:f.get('origin').trim(),routes,fields:f.get('fields').split(/[\s,，]+/).filter(Boolean),people:f.getAll('person')};
      await post('/api-shapes/grant',{rules,expires:Date.now()+Number(f.get('window'))*60000,revision:c.revision,confirmed:true});
      m.shapeDraft=null;return route('shapes');
    });
  }
  async function render(u,name){
    const {m,get,show,route,member,post,title,btn,when,check,note,empty,raw}=u,x=await get('/api-shapes'),a=x.config;
    const actions={grant:()=>route('shapeGrant'),revoke:()=>route('shapeRevoke'),probe:async()=>{
      const r=await post('/api-shapes/probe');
      if(!r.verified)throw Error('探测没有通过。');
      m.shapeProbe={at:Date.now(),python:r.python};return route('shapes');
    }};
    const draft=m.shapeDraft;
    if(name==='shapeGrant')return policy(u,x);
    if(name==='shapeRevoke'&&a.enabled)return show('撤回本次授权',
      note('停止本次范围内的新请求和正在进行的分析。已归档的脱敏结论按原版本保留。')+check('checked','确认撤回 r'+a.revision,1),{},
      '撤回授权',async f=>{
        if(!f.has('checked'))throw Error('请先确认撤回。');
        await post('/api-shapes/revoke',{revision:a.revision,confirmed:true});m.shapeDraft=null;return route('shapes');
      });
    if(name==='shapePreview'&&draft){
      if(!a.active||a.revision!==draft.revision)throw Error('授权有变化，请重新选择文件。');
      const {rows,skipped}=draft;
      const describe=list=>list.map(([i,t])=>a.rules.fields[i]+' · '+codes[t]).join('，')||'无已选字段';
      const summary=rows.slice(0,6).map(([i,method,status,req,res])=>'<div class="co-entry"><b>'+esc(method+' '+a.rules.routes[i].path+' · '+status)+
        '</b>'+note('请求 · '+describe(req))+note('响应 · '+describe(res))+'</div>').join('');
      return show('确认离线分析',title('符合 '+rows.length+' 条 · 显示前 6 条')+
        note('已排除其他来源 '+skipped.outside+' 条、路径或方法不符 '+skipped.path+' 条、格式不符 '+skipped.invalid+' 条。')+
        summary+raw('核对送入工具的全部编号与类型',rows)+
        check('checked','仅处理上述脱敏结构，结果留在本机运行库。',1),{},'运行离线分析',async f=>{
          if(!f.has('checked'))throw Error('请先确认脱敏结构。');
          await post('/api-shapes/analyze',{revision:a.revision,requestId:draft.requestId,proof:draft.proof,rows,confirmed:true});
          m.shapeDraft=null;return route('shapes');
        });
    }
    const probed=x.configured&&m.shapeProbe;
    const status=!x.configured?'执行端未配置 · 可设置范围，无法开始分析':probed?'Python '+probed.python+' · '+when(probed.at)+' 本机探测通过':'已配置 · 尚未探测';
    const body=title('Reverse API Engineer · '+x.tool.version,(x.configured?btn('probe','本机探测'):'')+btn('grant',a.active?'修改范围':'设置范围'))+
      note(status)+note('离线核对 HAR 文件中的接口结构。无需登录目标服务，不采集浏览器历史，不调用模型或生成客户端。')+
      (a.enabled?title(a.active?'已授权至 '+when(a.expires):'授权已失效',btn('revoke','撤回授权'))+
        note(a.rules.origin+' · 仅限你'+(a.rules.people.length?'与 '+a.rules.people.map(member).join('、'):''))+
        raw('核对具体方法、端点和字段',a.rules):note('默认关闭。仅可授权自有或已获许可的静态端点。','hs-warn'));
    const ready=x.configured&&a.active;
    const input=ready?'<label>本地 HAR 文件 · 最多 8 MiB<input name="har" type="file" accept=".har,.json" required></label>'+
      note('文件在标签页内过滤。忽略所有头部、查询、凭据、原始值和未授权内容。最多 200 条符合范围的记录。'):'';
    const result=x.items.map(v=>'<section class="co-entry">'+title(when(v.at)+' · '+member(v.author)+' · r'+v.revision)+
      v.report.observations.map(r=>raw(r.verb+' '+r.path+' · '+r.status+' / '+r.count+' 次',{请求:r.request,响应:r.response})).join('')+
      raw('来源与核验信息',{id:v.id,digest:v.digest,tool:v.report.tool,python:v.report.python})+'</section>').join('');
    return show('接口分析',body+input+title('最近的脱敏结论')+(result||empty('还没有分析记录。')),actions,ready?'预览过滤结果':'',async f=>{
      const file=f.get('har');
      if(!file?.size||file.size>8388608)throw Error('请选择 8 MiB 以内的 HAR 文件。');
      let data;
      try{data=JSON.parse(await file.text());}catch{throw Error('无法读取为 HAR，不会上送原始内容。');}
      const sanitized=projectHar(data,a.rules);
      const result=await post('/api-shapes/preview',{revision:a.revision,rows:sanitized.rows});
      m.shapeDraft={...sanitized,revision:a.revision,proof:result.proof,requestId:crypto.randomUUID()};
      return route('shapePreview');
    });
  }
  return Object.freeze({render,projectHar});
})();
if(typeof module==='object'&&module.exports)module.exports=AgentApiShapes;
