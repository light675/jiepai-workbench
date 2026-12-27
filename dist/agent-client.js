'use strict';
const AgentClient = (() => {
  const nonce=document.querySelector('meta[name="jiepai-runtime"]')?.content || '';
  const hub=location.protocol==='https:'&&document.querySelector('meta[name="jiepai-hub"]')?.content==='authenticated';
  const enabled=(hub||location.protocol==='http:'&&location.hostname==='127.0.0.1')&&/^[\da-f]{64}$/.test(nonce);
  async function request(path,body,{signal,seat}={}) {
    if(!enabled || !/^\/[a-zA-Z0-9_/-]+(?:\?[a-zA-Z0-9_&=%.*+-]*)?$/.test(path) || path.startsWith('//')) throw Error('Agent 运行服务未开启。');
    const headers={'X-Jiepai-Client':nonce};
    if(path!=='/health'){
      const source=ProjectAccess.identity();
      if(!source) throw Error('请先确认当前项目的绑定。');
      if(seat)headers['X-Jiepai-Seat']=seat;
      else headers['X-Jiepai-Owner']=source.owner;
    }
    if(body!==undefined) headers['Content-Type']='application/json';
    let response;
    try {
      response=await fetch('/api/agent'+path,{method:body===undefined?'GET':'POST',headers,body:JSON.stringify(body),
        signal:signal||AbortSignal.timeout(/^\/(?:nodes\/probe|changes|sources|delivery|assurance|external-review|versions|restorations)\b/.test(path)?90000:12000),redirect:'error',cache:'no-store',credentials:hub?'same-origin':'omit'});
    } catch { throw Error(hub?'与远程主控的连接已中断，请核对登录和网络。':'与本机服务的连接已中断，请检查服务并重新核对。'); }
    if(hub&&response.status===401)window.dispatchEvent(new Event('jiepai-session-expired'));
    const out=await response.json();
    if (!response.ok) throw Object.assign(Error(out.message||'操作未完成。'),{code:out.error,details:out.details,status:response.status});
    return out;
  }
  return Object.freeze({enabled,request,hub});
})();
