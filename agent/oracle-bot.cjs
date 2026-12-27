'use strict';
// Only this allowlisted adapter can call the previously deployed DSH sender. No credentials or recipient IDs leave that profile.
const fs=require('node:fs'),path=require('node:path');
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {ensure,integer,choice,object,reject}=require('./contracts.cts');
const {hash}=require('./database.cjs'),{folder,inside,regular}=require('./workbox.cjs');
const C=require('./notice-content.cjs'),S=require('./oracle-ssh.cjs');
const app=path.resolve(__dirname,'..');
const profile='existing-bot',vaultAlias='dsh-ssh',contract='oracle-existing-bot';
const aliases={test:'private-test',project:'private-owner'};
const retry=(reason='refused',after=0)=>({state:'not-accepted',retryable:reason==='rate',reason,after});
function safe(file,storage){
  ensure(typeof file==='string'&&path.isAbsolute(file)&&!inside(app,file)&&(!storage||!inside(storage,file)));
  folder(path.dirname(file));
  ensure(!/[. ]$/.test(file)&&!/[\0-\x1f:]/.test(path.basename(file)));
  const st=regular(file);
  ensure(st.size>0&&st.size<8192);
  if(process.platform!=='win32')ensure((st.mode&0o077)===0&&st.uid===process.getuid());
}
function validate(cfg,file){
  object(cfg,['format','alias','purpose','issued','expires','maximum','challenge','binding','contract','codeHash','location']);
  S.args(cfg.alias);choice(cfg.purpose,['test','project']);
  integer(cfg.maximum,1,cfg.purpose==='test'?1:200);
  integer(cfg.issued,1,Date.now()+1000);integer(cfg.expires,cfg.issued+1000,cfg.issued+7*86400000);
  ensure(cfg.format===1&&cfg.contract===S.digest&&S.hex(cfg.challenge)&&S.hex(cfg.binding)&&S.hex(cfg.codeHash)&&cfg.location===hash(path.resolve(file)));
  if(cfg.expires<=Date.now())reject(403,'EXPIRED','甲骨文通知许可已过期。');
  return cfg;
}
async function issue(alias,file,purpose,minutes,maximum){
  S.args(alias);choice(purpose,['test','project']);
  integer(minutes,1,10080);integer(maximum,1,purpose==='test'?1:200);
  ensure(path.isAbsolute(file)&&!inside(app,file)&&!fs.existsSync(file),'授权文件需位于工作台外，使用新的本机绝对路径。');
  folder(path.dirname(file));
  ensure(!/[. ]$/.test(file)&&!/[\0-\x1f:]/.test(path.basename(file)));
  const pin=await S.inspect(alias);
  if(!pin)reject(409,'CONTRACT','未核实当前脚本、程序版本、SSH 连接与唯一的私聊目标。未投递。');
  const code=randomBytes(24).toString('hex'),issued=Date.now(),expires=issued+minutes*60000;
  const value=validate({format:1,alias,purpose,issued,expires,maximum,codeHash:hash(code),location:hash(path.resolve(file)),...pin},file);
  fs.writeFileSync(file,JSON.stringify(value),{flag:'wx',mode:0o600});
  return {profile,credentialRef:'vault:'+vaultAlias,purpose,target:aliases[purpose],expires,maximum,code};
}
function read(file,storage){
  safe(file,storage);
  const raw=fs.readFileSync(file);
  return {cfg:validate(JSON.parse(raw.toString('utf8')),file),hash:hash(raw)};
}
function usage(file,cfg){
  let count=0,last=0;
  for(let i=1;i<=cfg.maximum;i++){
    const marker=file+'.used-'+i;
    const meta=fs.lstatSync(marker,{throwIfNoEntry:false});
    if(!meta)return {count,next:marker,last};
    ensure(meta.isFile()&&meta.nlink===1&&meta.size>0&&meta.size<512);
    count++;last=Math.max(last,meta.mtimeMs);
  }
  return {count,last};
}
function claim(file,cfg,requestId,digest){
  const before=usage(file,cfg),when=Date.now();
  if(!before.next||cfg.expires<=when)return retry();
  // One rate limit per permit across all projects and hosts sharing the exact same path.
  if(before.last&&before.last+60000>when)return retry('rate',Math.ceil(before.last+60000-when));
  const fd=fs.openSync(before.next,'wx',0o600);
  try{
    fs.writeFileSync(fd,JSON.stringify({requestId,digest,when}));
    fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
  return null;
}
function render(message,purpose){
  ensure(message.targetRef===aliases[purpose]);
  if(purpose==='test'){
    const sample=C.message(null,'',{config:{}},'custom','',true);
    ensure(message.kind==='custom'&&message.title===sample.title&&message.summary===sample.summary);
  }
  const text='【节拍】'+message.title+'\n'+message.summary;
  ensure(text.length<=3500&&!/[\r\x00-\x09\x0b-\x1f]/.test(text)&&text.split('\n').length===2);
  return text;
}
function open(file,storage){
  if(!file)return;
  try{
    const {cfg,hash:authorityDigest}=read(file,storage);
    const validate=()=>{
      try{return read(file,storage).hash===authorityDigest;}catch{return false;}
    };
    function status(){
      if(!validate())return null;
      try{
        const {count}=usage(file,cfg);
        return {profile,credentialRef:'vault:'+vaultAlias,purpose:cfg.purpose,target:aliases[cfg.purpose],validUntil:cfg.expires,
          maximum:cfg.maximum,remaining:cfg.maximum-count};
      }catch{return null;}
    }
    async function check(){
      if(!status())return false;
      const answer=await S.inspect(cfg.alias,cfg.challenge);
      return answer?.binding===cfg.binding&&answer?.contract===cfg.contract&&validate();
    }
    function activate(value){
      ensure(typeof value==='string'&&/^[0-9a-f]{48}$/.test(value),'需要本机通知授权码。');
      if(!timingSafeEqual(Buffer.from(hash(value)),Buffer.from(cfg.codeHash))||!status()?.remaining)
        reject(403,'ORACLE_CODE','授权码无效、许可已改变或本次授权次数已用完。');
      return authorityDigest;
    }
    async function deliver(input,signal){
      const {requestId,digest,message}=input;
      let body;
      try{
        if(signal.aborted||!validate()||!S.hex(requestId)||C.digest(message)!==digest)return retry();
        const text=render(message,cfg.purpose);
        body={op:'send',challenge:cfg.challenge,binding:cfg.binding,contract:cfg.contract,expires:cfg.expires,requestId,digest,
          textHash:hash(text),text};
        const denied=claim(file,cfg,requestId,digest);
        if(denied)return denied;
        if(!validate()||signal.aborted)return retry();
      }catch{return retry();}
      try{return S.receipt(await S.exchange(cfg.alias,body,signal),body);}
      catch{return {state:'unknown'};}
    }
    return {contract,profile,vaultAlias,authorityDigest,validUntil:cfg.expires,validate,activate,check,status,deliver,
      targets:new Map([[aliases[cfg.purpose],cfg.purpose]]),contractDigest:cfg.contract,maximumCharacters:3500};
  }catch{return;}
}
module.exports={open,issue,render};
if(require.main===module){
  (async()=>{
    const [operation,alias,pathArg,purpose,duration,quota,...rest]=process.argv.slice(2);
    if(operation==='check'&&alias&&!pathArg){
      if(!await S.inspect(alias))throw Error('check');
      console.log('已核对甲骨文 DSH QQBot 协议和唯一的私聊白名单。未发送消息。');
      return;
    }
    if(operation!=='issue'||!pathArg||!purpose||!duration||!quota||rest.length)
      reject(400,'USAGE','用法 node agent/oracle-bot.cjs check 主机别名，或 issue 主机别名 独立授权文件 test或project 有效分钟 总条数。');
    const data=await issue(alias,pathArg,purpose,Number(duration),Number(quota));
    console.log('未投递。'+(data.purpose==='test'?'单次连接测试':'项目私聊通知')+' · 最多 '+data.maximum+' 条 · '+new Date(data.expires).toLocaleString('zh-CN')+' 截止');
    console.log('仅在本机节拍界面输入本次通知授权码，切勿存入项目、日志或聊天记录。');
    console.log(data.code);
  })().catch(e=>{console.error(e.expose?e.message:'无法确认已有连接、授权路径或私聊配置。未投递。');process.exitCode=1;});
}
