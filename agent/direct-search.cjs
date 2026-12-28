'use strict';
// The hub stays offline. Only an index name and short public query cross IPC.
// Revalidate both sides, do not follow redirects or relay upstream diagnostics.
const net=require('node:net'),path=require('node:path');
const {ensure,object,reject,string}=require('./contracts.cts');
const {safeText}=require('./workbox.cjs');
const {receive}=require('./project-import.cjs');
const indexes={
  papers:['https://api.openalex.org/works',['doi.org','openalex.org']],
  github:['https://api.github.com/search/repositories',['github.com']],
  docs:['https://learn.microsoft.com/api/search',['learn.microsoft.com']]
};
const failures={
  INPUT:'请选用已支持的公开资料源，并提供简短的公开技术关键词。',
  DNS:'公开资料检索无法解析域名，请检查检索服务的 DNS。',
  ACCESS:'公开资料源拒绝访问或限制了查询频率，请稍后再试。',
  TIMEOUT:'公开资料检索超时，请稍后再试。',
  NETWORK:'公开资料检索连接失败，请检查检索服务的外网连接。',
  SOURCE:'公开资料源暂不可用，请更换资料源或稍后再试。',
  RESPONSE:'公开资料源的返回格式或大小异常，未写入知识库。',
  IPC:'检索服务不可用，请检查服务器的资料检索服务。'
};
function fail(code){reject(409,'SEARCH_'+code,failures[code]);}
function request(action){
  object(action,['engine','query','type']);
  const {engine,query}=action;
  if(action.type!==undefined&&action.type!=='search'||typeof engine!=='string'||!Object.hasOwn(indexes,engine))fail('INPUT');
  const text=safeText(string(query,88).trim());
  if(!/^[\p{L}\p{N} +#.\-]{2,88}$/u.test(text)||/(?:https?|localhost|password|secret|^\d+|\d{7,}|[a-zA-Z\d]{27,})/i.test(text))fail('INPUT');
  return {engine,query:text};
}
function items(engine,list){
  if(!Array.isArray(list)||list.length>5)fail('RESPONSE');
  return list.filter(x=>{
    try{
      object(x,['title','url','description']);
      const u=new URL(string(x.url,300));
      if(u.protocol!=='https:'||u.port||u.username||u.password||!indexes[engine][1].includes(u.hostname))return false;
      safeText(string(x.title,180));safeText(x.url);safeText(string(x.description,480,true));
      return true;
    }catch{return false;}
  });
}
function reason(e){
  if(e?.expose&&e?.code?.startsWith('SEARCH_'))return e.code.slice(7);
  const code=e?.cause?.code||e?.code;
  if(e?.name==='TimeoutError'||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code))return 'TIMEOUT';
  if(['ENOTFOUND','EAI_AGAIN'].includes(code))return 'DNS';
  if(e instanceof SyntaxError)return 'RESPONSE';
  return 'NETWORK';
}
async function lookup({engine,query},signal,fetcher){
  const url=new URL(indexes[engine][0]);
  url.searchParams.set(engine==='github'?'q':'search',query);
  if(engine==='docs'){url.searchParams.set('locale','zh-cn');url.searchParams.set('$top','5');}
  else{url.searchParams.set('per_page','5');if(engine==='papers')url.searchParams.set('select','id,title,doi,publication_year,primary_location');}
  const timeout=AbortSignal.timeout(12000);
  const response=await fetcher(url,{method:'GET',headers:{Accept:'application/json','User-Agent':'Jiepai-Research'},redirect:'error',
    signal:signal?AbortSignal.any([signal,timeout]):timeout});
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    fail([401,403,429].includes(response.status)?'ACCESS':'SOURCE');
  }
  const chunks=[];let size=0;
  if(!response.body)fail('RESPONSE');
  for await(const item of response.body){
    size+=item.byteLength;if(size>512*1024)fail('RESPONSE');chunks.push(item);
  }
  const result=JSON.parse(Buffer.concat(chunks));
  const list=engine==='github'?result?.items:result?.results;
  if(!Array.isArray(list))fail('RESPONSE');
  return items(engine,list.slice(0,5).map(x=>({
    title:String(x?.title||x?.full_name||'').slice(0,180),
    url:String(x?.html_url||x?.url||x?.doi||x?.id||'').slice(0,300),
    description:String(x?.description||x?.publication_year||'').slice(0,480)
  })));
}
async function remote(address,data,signal){
  if(!path.isAbsolute(address))fail('IPC');
  const socket=net.createConnection({path:address,signal});
  try{
    const reply=receive(socket,32768,16000);
    socket.write(JSON.stringify(data)+'\n');
    const out=await reply;
    object(out,['error','rows']);
    if(Object.hasOwn(failures,out.error))fail(out.error);
    return items(data.engine,out.rows);
  }catch(e){
    if(e?.expose&&e.code?.startsWith('SEARCH_'))throw e;
    fail('IPC');
  }finally{socket.destroy();}
}
async function research(action,signal,fetcher){
  signal?.throwIfAborted();
  const data=request(action),address=process.env.JIEPAI_CREW_SEARCH;
  if(address&&!fetcher)return remote(address,data,signal);
  try{return await lookup(data,signal,fetcher||globalThis.fetch);}
  catch(e){fail(reason(e));}
}
async function serve(socket,fetcher=globalThis.fetch){
  let reply;
  const stop=new AbortController();
  socket.once('close',()=>stop.abort());
  try{
    const value=await receive(socket,768,5000);
    object(value,['engine','query']);
    const data=request(value);
    try{reply={rows:await lookup(data,stop.signal,fetcher)};}
    catch(e){reply={error:reason(e)};}
  }catch{reply={error:'INPUT'};}
  if(!socket.destroyed)socket.end(JSON.stringify(reply)+'\n',()=>socket.destroy());
}
module.exports={research,serve};
if(require.main===module&&process.platform==='linux'&&process.argv[2]==='--serve'){
  if(process.env.LISTEN_PID!==String(process.pid)||process.env.LISTEN_FDS!=='1')process.exitCode=1;
  else{
    const server=net.createServer({allowHalfOpen:true},socket=>serve(socket));
    server.maxConnections=4;
    server.on('error',()=>{process.exitCode=1;});
    server.listen({fd:3});
  }
}
