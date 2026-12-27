'use strict';
// Dedicated low privilege forced command. No shell, command text or program name is accepted here.
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {object,ensure,integer,uuid,choice,string}=require('./contracts.cts');
const S=require('./ssh-access.cjs'),F=require('./workbox.cjs'),W=require('./node-wire.cjs');
const {stable}=require('../dist/project-access.js');
const {checkedPath}=require('./database.cjs');
const protocol='jiepai-files-v1';
function authorize(input){
  object(input,['gate','user','role','root','read','create','expires']);
  const role=choice(input.role,['agent','files']),gate=uuid(input.gate),user=S.user(input.user);
  const root=F.folder(checkedPath(input.root)),read=W.list(input.read,F.pathName,48),create=W.list(input.create,F.pathName,48);
  ensure(role==='files'||!create.length,'受限席位禁止写入或覆盖。');
  ensure(!F.inside(root,path.resolve(__dirname,'..'))&&!(process.platform!=='win32'&&(fs.statSync(root).mode&0o002)));
  const names=[...read,...create].map(x=>x.toLowerCase());
  ensure(new Set(names).size===names.length&&!create.some(x=>x.includes('/')),'只允许在交换目录根部新建文件。');
  return {gate,user,role,root,read,create,expires:integer(input.expires,1)};
}
function operation(body,role){
  object(body,['action','file','text','digest']);
  const action=choice(body.action,role==='agent'?['inspect','read','hello']:['list','inspect','read','create','hello']);
  if(action==='hello'||action==='list'){object(body,['action']);return {action};}
  const file=F.pathName(body.file);
  if(action==='create'){
    const text=F.safeText(string(body.text,98304,true)),bytes=Buffer.from(text);
    ensure(bytes.length<=98304&&bytes.toString('utf8')===text&&W.digest(bytes)===W.checksum(body.digest));
    return {action,file,text,digest:body.digest};
  }
  object(body,['file','action']);return {action,file};
}
function execute(cfg,request){
  const {gate,user,role,root,expires,read,create}=cfg;
  ensure(expires>Date.now());
  const op=operation(request,role);
  if(op.action==='hello')return {gate,user,role,expires,read,create};
  F.folder(root);
  const inspect=file=>{
    ensure(read.includes(file)||create.includes(file));
    const {name,size,sha256}=F.readText(root,file);
    return {name,size,sha256};
  };
  if(op.action==='list'){
    const items=[];
    for(const n of [...read,...create]){
      try{items.push(inspect(n));}catch{/* Absent or protected files are not listed as readable. */}
    }
    return {items,canCreate:create.filter(n=>!fs.existsSync(path.join(root,n)))};
  }
  if(op.action==='create'){
    ensure(role==='files'&&create.includes(op.file));
    const dst=path.join(root,op.file);
    ensure(path.dirname(dst)===root&&!fs.existsSync(dst));
    fs.writeFileSync(dst,op.text,{flag:'wx',mode:0o600,flush:true});
    const saved=inspect(op.file);
    ensure(saved.sha256===op.digest);
    return saved;
  }
  if(op.action==='inspect')return inspect(op.file);
  ensure(read.includes(op.file)||role==='files'&&create.includes(op.file));
  return F.readText(root,op.file);
}
async function serve(file){
  ensure(process.env.SSH_ORIGINAL_COMMAND===protocol&&process.env.SSH_CONNECTION?.startsWith('127.0.0.1 ')&&
    !process.env.SSH_TTY&&process.getuid?.()!==0,'仅接受指定的低权 OpenSSH 强制命令。');
  const cfg=authorize(S.read(file).data);
  ensure(os.userInfo().username===cfg.user&&cfg.expires>Date.now()&&!F.inside(cfg.root,file));
  process.stdout.write([protocol,cfg.gate,cfg.role,cfg.user].join(' ')+'\n');
  const chunks=[];let total=0;
  for await(const data of process.stdin){
    total+=data.length;ensure(total<=420000);chunks.push(data);
  }
  const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  object(x,['id','body','until']);
  ensure(integer(x.until)>Date.now()&&x.until<=cfg.expires);
  const id=uuid(x.id),result=execute(cfg,x.body);
  process.stdout.write(stable({id,result})+'\n');
}
if(require.main===module){
  const timer=setTimeout(()=>process.exit(3),13000).unref();
  serve(process.argv[2]).then(()=>clearTimeout(timer)).catch(()=>{console.error('受限操作未完成。');process.exitCode=2;});
}
module.exports={authorize,operation,execute,protocol};
