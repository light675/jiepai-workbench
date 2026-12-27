'use strict';
// A single authenticated session over a pinned, explicitly trusted HTTPS origin.
// Neither login material nor HTTP bodies are part of diagnostic strings.
const https=require('node:https'),crypto=require('node:crypto');
const ORIGIN='https://127.0.0.1:17646';
const bad=(code,status)=>Object.assign(Error(code),{code,status});
function client(ca){
  const leaf=new crypto.X509Certificate(ca);
  if(!leaf.checkIP('127.0.0.1'))throw bad('INVALID_TARGET');
  // TLS sockets never cross clients, profiles or certificate changes.
  const agent=new https.Agent({keepAlive:true,maxSockets:4,maxFreeSockets:2,timeout:15000});
  let cookie='',nonce='';
  function request(path,body,auth=false,deadline=15000,bootstrap=false){
    if(!path.startsWith('/')||path.startsWith('//')||/[\\\r\n]/.test(path)||new URL(ORIGIN+path).origin!==ORIGIN)throw bad('BAD_ROUTE');
    const data=body===undefined?null:Buffer.from(JSON.stringify(body));
    const headers={origin:ORIGIN,'content-type':'application/json',...(auth?{'x-jiepai-auth':'1'}:{}),
      ...(bootstrap&&path==='/hub/login'?{'x-jiepai-bootstrap':bootstrap===2?'2':'1'}:{}),
      ...cookie?{cookie}:{},...nonce?{'x-jiepai-client':nonce}:{}};
    return new Promise((resolve,reject)=>{
      const req=https.request(ORIGIN+path,{ca,agent,rejectUnauthorized:true,minVersion:'TLSv1.2',headers,
        method:data?'POST':'GET',checkServerIdentity(host,peer){
          if(host!=='127.0.0.1'||!Buffer.from(peer.raw).equals(leaf.raw))return bad('CERTIFICATE_MISMATCH');
          return require('node:tls').checkServerIdentity(host,peer);
        }},res=>{
        const buffers=[];let size=0;
        res.on('error',reject);
        res.on('data',b=>{size+=b.length;if(size>8*1024*1024)res.destroy(bad('LARGE_RESPONSE'));else buffers.push(b);});
        res.once('end',()=>{
          try{
            const s=Buffer.concat(buffers).toString('utf8');
            const parsed=res.headers['content-type']?.startsWith('application/json')?JSON.parse(s):null;
            if(res.statusCode!==200)return reject(bad(/^[A-Z_0-9]{1,48}$/.test(parsed?.error)?parsed.error:'HTTP_ERROR',res.statusCode));
            resolve({parsed,text:s,headers:res.headers});
          }catch{reject(bad('INVALID_REPLY'));}
        });
      });
      const timer=setTimeout(()=>req.destroy(bad('DEADLINE')),deadline);timer.unref();
      req.on('close',()=>clearTimeout(timer));req.on('error',reject);req.end(data||undefined);
    });
  }
  async function authenticate(secret,protocol){
    if(!/^[a-f0-9]{64}$/.test(secret))throw bad('BAD_CREDENTIAL');
    const response=await request('/hub/login',{secret},true,15000,protocol);
    const session=response.headers['set-cookie']?.[0]?.split(';')[0];
    if(!/^__Host-jp-[a-f0-9]{12}=[a-f0-9]{64}$/.test(session)||response.parsed?.ok!==true||
       !Number.isSafeInteger(response.parsed.expires))throw bad('BAD_SESSION');
    cookie=session;nonce='';
    if(protocol===2||Object.hasOwn(response.parsed,'desktop')){
      const boot=response.parsed.desktop;
      if(protocol===2&&boot?.protocol!==2)throw bad('UPGRADE');
      if(typeof boot?.nonce!=='string'||!/^[a-f0-9]{64}$/.test(boot.nonce)||
          boot.health?.ready!==true||boot.health.hub!==true||!Number.isSafeInteger(boot.health.version))
        throw bad('BAD_BOOTSTRAP');
      nonce=boot.nonce;
      const result={expires:response.parsed.expires,health:boot.health};
      if(protocol===2)return result;
      // Version 1 is retained only for older clients and browser deployments.
      if(Array.isArray(boot.assets)&&boot.assets.length===3&&
          boot.assets.every(d=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d)))result.assets=boot.assets;
      return result;
    }
    // Earlier servers ignore the header. Keep the original, authenticated page
    // and health checks for those servers only, without retrying a failed login.
    const page=await request('/');
    nonce=page.text.match(/name="jiepai-runtime" content="([a-f0-9]{64})"/)?.[1]||'';
    if(!page.text.includes('name="jiepai-hub"')||!nonce)throw bad('BAD_PAGE');
    return {expires:response.parsed.expires};
  }
  // Never fall back to downloading HTML in a native or management session.
  async function loginLocal(secret){
    try{
      const result=await authenticate(secret,2);
      return {...result,nonce};
    }catch(e){
      if(cookie)try{await logout();}catch{/* Preserve the original handshake failure. */}
      throw e;
    }
  }
  async function login(secret,legacy=false){
    if(legacy)return authenticate(secret,1);
    const {expires,health}=await loginLocal(secret);
    return {expires,health};
  }
  async function logout(){
    try{if(cookie)await request('/hub/logout',{},true,4500);}finally{nonce='';cookie='';agent.destroy();}
  }
  const api=async(route,body,ms)=>(await request('/api/agent'+route,body,false,ms)).parsed;
  return {login,loginLocal,logout,api,request,sessionCookie:()=>cookie};
}
module.exports={client,ORIGIN};
