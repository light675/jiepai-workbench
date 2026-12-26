'use strict';
const AgentClient = (() => {
  const nonce=document.querySelector('meta[name="jiepai-runtime"]')?.content || '';
  const enabled=location.protocol==='http:' && location.hostname==='127.0.0.1' && /^[\da-f]{64}$/.test(nonce);
  async function request(path,body,{signal}={}) {
    if(!enabled || !/^\/[a-zA-Z0-9_/?&=%.-]+$/.test(path) || path.includes('..')) throw Error('Agent 运行服务未开启。');
    const headers={'X-Jiepai-Client':nonce};
    if(path!=='/health'){
      const source=ProjectAccess.identity();
      if(!source) throw Error('请先确认当前项目的绑定。');
      headers['X-Jiepai-Owner']=source.owner;
    }
    if(body!==undefined) headers['Content-Type']='application/json';
    let response;
    try {
      response=await fetch('/api/agent'+path,{method:body===undefined?'GET':'POST',headers,body:JSON.stringify(body),
        signal:signal||AbortSignal.timeout(12000),redirect:'error',cache:'no-store',credentials:'omit'});
    } catch { throw Error('与本机服务的连接已中断，请检查服务并重新核对。'); }
    const out=await response.json();
    if (!response.ok) throw Object.assign(Error(out.message||'操作未完成。'),{code:out.error,details:out.details,status:response.status});
    return out;
  }
  function landing(){
    queueMicrotask(async ()=>{
      const label=document.getElementById('agent-status');
      if(!label)return;
      try {
        const status=await request('/health');
        label.textContent=status.ready?'本机运行库已连接 · 版本 '+status.version:status.reason;
      } catch(error) { label.textContent=error.message; }
    });
    return pageHeader('Agent 工作空间','个人项目仍然保存在此浏览器。','')+
      '<section class="agent-placeholder" aria-labelledby="agent-status">'+icon('agent')+
      '<h2 id="agent-status" role="status">正在检查本机运行库…</h2>'+
      button('返回项目概览','goto','left','','data-view="overview"')+'</section>';
  }
  return Object.freeze({enabled,request,landing});
})();
