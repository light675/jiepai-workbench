'use strict';
const AgentReceipt=(()=>{
  const entry=(c,id)=>c.gates.find(g=>g.id===id&&g.report.verified===true&&Array.isArray(g.report.items));
  const sign=(c,g)=>c.gates.find(x=>x.report.verified===g.id&&x.report.proof===g.digest&&['user-confirmed','user-signed'].includes(x.kind));
  const gateName=g=>g.report.scope==='final'?'最终交付':'阶段交付';
  function signature(c,g){
    const s=sign(c,g);
    if(s)return s.kind==='user-signed'?'用户已签收':'用户已确认本阶段';
    if(g.id===c.activeGate&&['gate','final'].includes(c.status))return '待用户确认';
    return g.report.mode==='project'&&g.report.scope==='phase'?'已通过内部核验':'历史核验，未记录用户签收';
  }
  const taskName=(c,id)=>c.spec.items.find(x=>x.id===id)?.title||id;
  const metrics=b=>['tasks','requirements','defects'].map((k,i)=>({key:k,name:['项目任务','需求','缺陷'][i],...b[k]}));
  function buttons(u,g){
    return u.btn('summaryMD','交付摘要',g.id)+u.btn('proofJSON','证据清单',g.id);
  }
  function render(u,c){
    const g=entry(c,c.activeGate);
    if(!g)return '';
    const r=g.report,by=new Map((r.details||[]).map(d=>[d.task,d]));
    const b=r.business;
    const summary=b?'<dl class="cy-rollup">'+metrics(b).map(t=>'<div><dt>'+t.name+'</dt><dd>'+t.done+
      '<small> / '+t.total+' 已完成</small></dd></div>').join('')+'</dl>'+
      (b.requirements.remaining.length+b.defects.remaining.length?u.note('仍有 '+b.requirements.remaining.length+' 条需求、'+
        b.defects.remaining.length+' 条缺陷未完成。签收不会替你关闭这些记录。','hs-warn'):''):
      u.note('旧版核验未记录当时的需求和缺陷数量，可重新核验当前状态。');
    const source=(r.sources||[]).map((s,i)=>u.title('工程 '+(i+1)+' · '+s.kind+' · '+(s.branch||'快照'))+
      s.versions.map(v=>'<div class="co-row"><span>稳定版 '+v.seq+' · '+esc(v.revision?.slice(0,12)||v.manifest.slice(0,12))+
        (v.inPlan?'':' · 其他已合并任务')+'</span>'+u.btn('stable','查看版本',v.id)+'</div>'+u.note(v.changes.join('、'))).join('')).join('');
    const tasks=r.items.map(x=>{
      const d=by.get(x.task);
      return '<section class="co-entry">'+u.title(taskName(c,x.task),u.btn('run','运行证据',x.run))+
        u.note('第 '+x.phase+' 阶段 · '+(d?'第 '+d.round+' 轮 · ':'')+x.tests.length+' 条检查 · 回写 r'+x.revision)+
        (d?.files.length?u.note('改动位置 · '+d.files.map(([file,n])=>file+' 第 '+n+' 行').join('、')):'')+
        (d?.citation?u.note('引文 · '+d.citation.file+' 第 '+d.citation.line+' 行'):'')+
        (d?.rule?u.note('预授权规则 · 固定测试在原版失败、候选版通过 · 脚本 '+d.rule.script.slice(0,12)):'')+
        (d?.rule?.rechecked?u.note('中断后已核对实际交付，沿用原规则判定。'):'')+
        (d?.approval?u.note('独立复核 '+d.test.length+' 项 · 审计 '+d.audit.slice(0,10)+(d.rule?' · 规则判定 ':' · 签署 ')+d.approval.slice(0,10)):'')+
        '<ul class="cy-checks">'+x.tests.map(k=>'<li>'+esc((k.pass?'通过':'未通过')+' · '+k.id+' · '+k.label)+'</li>').join('')+'</ul></section>';
    }).join('');
    return '<section class="cy-delivery">'+u.title((r.simulated?'演练 · ':'')+gateName(g)+' · '+signature(c,g),buttons(u,g))+
      u.note(r.items.length+' 项纳入核对 · 主本 r'+r.hostRevision+' · '+g.digest.slice(0,16))+
      u.note(r.simulated?'仅代表演练结果，不作为正式交付。':'核对目标和验收依据后再确认。')+
      summary+source+tasks+u.raw('全部验收依据、变更与业务回执',r)+
      u.note('可下载 Markdown 摘要或 JSON 证据清单，均包含项目内容。转发前请检查。')+'</section>';
  }
  // Quote all uncontrolled text, including filenames, without introducing links or raw HTML into Markdown.
  const clean=value=>String(value??'').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/[\\`*_{}\[\]()|#+!~-]/g,'\\$&')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll(':','&#58;');
  function markdown(c,g){
    const r=g.report,s=sign(c,g),lines=[
      '# 节拍 · '+(r.simulated?'演练 · ':'')+gateName(g)+'摘要','',
      '**'+signature(c,g)+'** · '+(r.mode==='stage'?'阶段模式':'全项目模式')+' · 第 '+r.phase+' 阶段 · 主本 r'+r.hostRevision,'',
      '核验于 '+new Date(g.at).toISOString()+'，依据计划 r'+r.revision+'。','',
      r.simulated?'本次仅为隔离演练，不代表真实工程交付。':'记录以核验时的主本为准，后续修改须重新核实。','',
      '## 本轮目标','',clean(r.goal),'','- 范围限制 · '+clean(r.limits),'- 验收依据 · '+clean(r.criteria),''
    ];
    if(s)lines.push('用户意见 · '+clean(s.report.reason),'','确认于 '+new Date(s.at).toISOString()+'。','');
    if(r.business){
      lines.push('## 业务记录','');
      for(const x of metrics(r.business))lines.push('- '+x.name+' · 已完成 '+x.done+' / '+x.total+
        (x.remaining.length?'，待处理编号 '+x.remaining.map(x=>'#'+x.number).join('、'):''));
      lines.push('','业务记录各自维护。迭代验收不自动关闭需求和缺陷。','');
    }
    lines.push('## 任务及验收依据','');
    for(const x of r.items){
      const d=r.details?.find(z=>z.task===x.task);
      lines.push('### 第 '+x.phase+' 阶段 · '+clean(taskName(c,x.task)),'',
        '- 运行 '+x.run+'，回写主本 r'+x.revision,'- 证据摘要 '+x.report);
      for(const k of x.tests)lines.push('- '+(k.pass?'通过':'未通过')+' · '+clean(k.id)+' · '+clean(k.label));
      for(const [file,n] of d?.files||[])lines.push('- 改动 · '+clean(file)+' 第 '+n+' 行');
      if(d?.citation)lines.push('- 引文 · '+clean(d.citation.file)+' 第 '+d.citation.line+' 行');
      if(d?.rule)lines.push('- 预授权规则执行 · 原版失败、候选版通过 · 固定脚本 SHA-256 '+clean(d.rule.script));
      if(d?.rule?.rechecked)lines.push('- 中断后已核对实际交付，沿用原规则判定。');
      if(d?.approval)lines.push('- 审计 '+d.audit,(d.rule?'- 规则判定 ':'- 签署 ')+d.approval);
      lines.push('');
    }
    if(r.sources?.length){
      lines.push('## 已复核的工程版本','');
      for(const src of r.sources){
        lines.push('### '+clean(src.kind)+' · '+clean(src.branch||'文件夹快照'),'');
        for(const v of src.versions)lines.push('- 稳定版 '+v.seq+' · '+(v.inPlan?'本次任务':'其他已合并任务')+' · '+v.id,
          '  - '+(v.revision?'提交 '+v.revision+'，':'')+'清单 '+v.manifest,
          '  - 文件 · '+v.changes.map(clean).join('、'));
        lines.push('');
      }
    }
    lines.push('## 复核标识','','- 迭代 '+c.id,'- 核验 '+g.id,'- 核验摘要 '+g.digest,
      '- 主本摘要 '+r.projectDigest,'','摘要以 SHA-256 计算。与同一编号的 JSON 证据清单配套查看。','');
    return lines.join('\n');
  }
  async function verify(x){
    const bytes=new TextEncoder().encode(ProjectAccess.stable(x.report));
    const sum=await crypto.subtle.digest('SHA-256',bytes);
    if([...new Uint8Array(sum)].map(b=>b.toString(16).padStart(2,'0')).join('')!==x.digest)
      throw Error('核验记录的内容与摘要不一致，请检查主控。');
  }
  function actions(u,c){
    const send=fmt=>async id=>{
      const before=entry(c,id);
      const fresh=(await u.get('/cycles',{id:c.id})).current,g=entry(fresh,id);
      if(!g||before?.digest!==g.digest||fresh.version!==c.version)throw Error('核验记录已更新，请先刷新核对。');
      const approval=sign(fresh,g);
      await verify(g);if(approval)await verify(approval);
      const body=fmt==='md'?markdown(fresh,g):JSON.stringify({
        format:'jiepai-delivery-1',cycle:c.id,simulation:g.report.simulated,status:signature(fresh,g),
        gate:g,confirmation:approval||null,hash:'SHA-256 of UTF-8 canonical report (sorted object keys, no whitespace)'
      },null,2);
      if(!u.valid())throw Error('项目已切换，已停止导出。');
      AgentPlanner.download('jiepai-'+(g.report.simulated?'demo-':'')+'delivery-'+g.digest.slice(0,12)+'.'+fmt,body);
    };
    return {summaryMD:send('md'),proofJSON:send('json'),stable:id=>u.route('stable',id)};
  }
  return Object.freeze({render,actions,buttons});
})();
