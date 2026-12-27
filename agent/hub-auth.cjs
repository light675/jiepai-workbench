'use strict';
const {randomUUID,randomBytes,timingSafeEqual}=require('node:crypto');
const {hash}=require('./database.cjs');
const {object,ensure,integer,string,uuid,reject}=require('./contracts.cts');
function authenticate(config,onAudit){
  const {origin,ownerId,accessHash}=config,host=new URL(origin).host;
  const cookie='__Host-jp-'+hash(origin).slice(0,12);
  const valid=new Map(),attempts=new Map();
  const idle=45*60000,life=8*3600000,period=60000;
  const now=()=>Date.now();
  const denied=()=>reject(401,'LOGIN','请在自托管主控重新登录。');
  function drop(session,reason){
    if(!session||!valid.delete(session.key))return;
    for(const socket of session.sockets)socket.destroy();
    session.sockets.clear();
    onAudit('session-'+reason,{session:session.id});
  }
  function get(req,touch=true){
    const records=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(x=>x.startsWith(cookie+'='));
    if(records.length!==1)return null;
    const raw=records[0].slice(cookie.length+1);
    if(!/^[0-9a-f]{64}$/.test(raw))return null;
    const item=valid.get(hash(raw));
    if(item&&(item.expires<=now()||item.seen+idle<=now())){drop(item,'expired');return null;}
    if(item&&touch)item.seen=now();
    return item||null;
  }
  function assertSession(s){
    if(!s||valid.get(s.key)!==s||s.expires<=now()||s.seen+idle<=now())denied();
  }
  function correct(req,secret){
    const address=req.socket.remoteAddress,at=now();
    const track=attempts.get(address);
    if(track&&track.left===0&&track.until>at)reject(429,'WAIT','失败次数过多，请稍后重试。');
    if(typeof secret!=='string'||!/^[0-9a-f]{64}$/.test(secret)||!timingSafeEqual(Buffer.from(hash(secret)),Buffer.from(accessHash))){
      const left=track&&track.until>at?track.left-1:4;
      if(attempts.size>=512&&!track)attempts.delete(attempts.keys().next().value);
      attempts.set(address,{left,until:track?.until>at?track.until:at+period});
      onAudit('login-failed',{remaining:left});denied();
    }
    attempts.delete(address);
    return true;
  }
  function check(req){
    if(!req.socket.encrypted||req.headers.host!==host)reject(400,'HOST','主控地址不符。');
    if(req.method==='POST'||req.headers.origin){
      if(req.headers.origin!==origin||!['same-origin',undefined].includes(req.headers['sec-fetch-site']))
        reject(403,'ORIGIN','只允许同源访问。');
    }
  }
  const set=(res,token,seconds)=>res.setHeader('Set-Cookie',cookie+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+seconds);
  function login(req,res,b){
    object(b,['secret']);correct(req,b.secret);
    const prior=get(req,false);
    if(prior)drop(prior,'replaced');
    if(valid.size>=20)reject(429,'SESSION_LIMIT','请先关闭其他会话或重新启动主控。');
    const token=randomBytes(32).toString('hex'),key=hash(token),at=now();
    const s={id:randomUUID(),key,created:at,seen:at,expires:at+life,sockets:new Set()};
    valid.set(key,s);onAudit('login',{id:s.id});set(res,token,life/1000);
    return {ok:true,expires:s.expires};
  }
  function sessionList(current){
    assertSession(current);
    return Array.from(valid.values(),s=>({id:s.id,created:s.created,seen:s.seen,expires:s.expires,current:s===current}));
  }
  function revoke(current,id){
    assertSession(current);
    const target=Array.from(valid.values()).find(x=>x.id===uuid(id));
    ensure(target,'会话已结束。');drop(target,'revoked');return {ok:true};
  }
  function logout(req,res){
    drop(get(req,false),'ended');set(res,'',0);return {ok:true};
  }
  function attach(session,socket){
    assertSession(session);session.sockets.add(socket);
    socket.once('close',()=>session.sockets.delete(socket));
  }
  const timer=setInterval(()=>{
    const at=now();
    for(const s of valid.values())if(s.expires<=at||s.seen+idle<=at)drop(s,'expired');
    for(const [ip,r] of attempts)if(r.until<=at)attempts.delete(ip);
  },1500).unref();
  function close(){clearInterval(timer);for(const s of [...valid.values()])drop(s,'shutdown');}
  const active=id=>Array.from(valid.values()).some(s=>s.id===id&&s.expires>now()&&s.seen+idle>now());
  return {login,logout,get,sessionList,revoke,assertSession,attach,check,correct,close,active};
}
module.exports={authenticate};
