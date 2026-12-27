'use strict';
const {randomUUID}=require('node:crypto');
const {ensure,object,integer,reject}=require('./contracts.cts');
const S=require('./ssh-access.cjs'),G=require('./ssh-gate.cjs'),W=require('./node-wire.cjs'),F=require('./workbox.cjs');
function response(cfg,role,item,result){
  if(item.action==='hello'){
    object(result,['gate','user','role','expires','read','create']);
    ensure(result.gate===cfg.gate&&result.role===role&&result.user===cfg[role].user);
    integer(result.expires,Date.now()+1);
    W.list(result.read,F.pathName,48);W.list(result.create,F.pathName,48);
    ensure(role!=='agent'||!result.create.length);
  }else if(item.action==='list'){
    object(result,['items','canCreate']);
    ensure(Array.isArray(result.items)&&result.items.length<=96);
    W.list(result.canCreate,F.pathName,48);
    for(const row of result.items){
      object(row,['name','size','sha256']);F.pathName(row.name);W.checksum(row.sha256);integer(row.size,0,98304);
    }
  }else{
    object(result,['name','size','sha256',...(item.action==='read'?['text']:[])]);
    ensure(result.name===item.file);integer(result.size,0,98304);W.checksum(result.sha256);
    if(item.action==='create')ensure(result.sha256===item.digest);
    if(item.action==='read')ensure(Buffer.byteLength(F.safeText(result.text))===result.size&&W.digest(result.text)===result.sha256);
  }
  return result;
}
function request(cfg,role,item,until,guard,register=()=>{}){
  const auth=cfg[role],id=randomUUID();
  guard();S.listening(cfg.listen);G.operation(item,role);
  const cp=S.open(auth,'files');
  const expected=[G.protocol,cfg.gate,role,auth.user].join(' ');
  let sent=false,failed=false;
  const promise=new Promise((resolve,rejectPromise)=>{
    let data='',length=0;
    const cancel=()=>{failed=true;S.stop(cp);};
    const timer=setTimeout(cancel,Math.max(1,Math.min(until-Date.now(),12000)));
    cp.stdout.setEncoding('utf8');
    cp.stdout.on('data',part=>{
      try{
        data+=part;length+=Buffer.byteLength(part);
        ensure(length<=655360);
        const newline=data.indexOf('\n');
        if(sent||newline<0||failed)return;
        ensure(data.slice(0,newline).trimEnd()===expected&&Date.now()<until);
        guard();sent=true;data=data.slice(newline+1);
        cp.stdin.end(JSON.stringify({id,body:item,until}),'utf8');
      }catch{cancel();}
    });
    cp.once('close',code=>{
      clearTimeout(timer);
      try{
        guard();ensure(!failed&&sent&&code===0&&Date.now()<until);
        const obj=JSON.parse(data);
        object(obj,['id','result']);ensure(obj.id===id);
        resolve(response(cfg,role,item,obj.result));
      }catch{
        const uncertain=sent&&item.action==='create';
        rejectPromise(Object.assign(Error(uncertain?'文件回执不明，请重新列目录并比对摘要，切勿重发。':'受限操作未获有效回执，请核对密钥、账号、范围或时限。'),
          {status:409,code:uncertain?'RECEIPT_UNKNOWN':'GATE',expose:true}));
      }
    });
    register(cp);
  });
  return promise;
}
module.exports={request,response};
