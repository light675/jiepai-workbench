'use strict';
// Only allow explicitly named UTF-8 files for local model input. The CLI receives inline data and no file tools.
const fs=require('node:fs'),path=require('node:path');
const {reject,ensure,object,string,noCredentials}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const inside=(root,file)=>{
  const rel=path.relative(root,file);
  return !rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));
};
function boundary(condition){
  if(!condition)reject(403,'PATH_BOUNDARY','引用超出授权目录、包含链接或属于敏感文件。');
}
function regular(target,dir=false){
  const s=fs.lstatSync(target);
  boundary(!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1));
  return s;
}
function folder(value){
  boundary(typeof value==='string'&&path.isAbsolute(value)&&!/^\\\\|^\/\//.test(value));
  const absolute=path.resolve(value);
  boundary(path.parse(absolute).root!==absolute);
  const real=fs.realpathSync.native(absolute);
  boundary(path.relative(real,absolute)==='');
  regular(absolute,true);
  return absolute;
}
function pathName(name){
  string(name,220);
  const parts=name.split('/');
  for(const part of parts){
    boundary(/^[\p{L}\p{N}_@()-][\p{L}\p{N}_ .@()-]*$/u.test(part)&&!/[. ]$/.test(part));
    boundary(!/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
    boundary(!/(^|[. _-])(?:node_modules|opencode|agents\.md|id_rsa|id_ed25519|auth|passwords?|credentials?|tokens?|secrets?|private|api[_-]?keys?|keys?|settings|cookies?|session|env)([. _-]|$)/i.test(part));
  }
  boundary(!/\.(?:key|pfx|p12|crt|cer|kdbx|sqlite\d*|db|pem|der|ppk|lnk|exe|dll|sys|cmd|bat|ps1|lock|ini|toml|log|npmrc|bak)$/i.test(name));
  return name;
}
function fileAt(root,name){
  const parts=pathName(name).split('/');
  let loc=root;
  for(const part of parts.slice(0,-1)){
    loc=path.join(loc,part);regular(loc,true);
  }
  const file=path.join(root,...parts);
  const s=regular(file);
  boundary(inside(root,file)&&path.relative(fs.realpathSync.native(file),file)==='');
  return {file,s};
}
function safeText(text){
  noCredentials(text);
  if(/(?:\b(?:secret|passwd|token|client_secret|access_token|api[_-]?key|password|cookie|credential)\b["']?\s*[:=]\s*["']?[^\s"'\]}]{4,}|https?:\/\/[^\/\s]+:[^\/\s]+@|\beyJ[A-Za-z0-9_-]{9,}\.[A-Za-z0-9_-]{8,}\.|\bAKIA[A-Z0-9]{16}\b|-----BEGIN [^-\n]*KEY|[a-z]:\\(?:Users|Documents and Settings)\\|\/(?:Users|home)\/[^/\s]+\/)/i.test(text))
    reject(422,'SENSITIVE','内容可能包含凭据或私人路径，禁止交给执行器。');
  ensure(!text.includes('\0'),'不能将二进制内容交给文本执行器。');
  return text;
}
function readText(root,name){
  const {file,s}=fileAt(root,name);
  if(s.size>98304)reject(413,'FILE_LIMIT','单个模型输入文件超过 96 KiB。');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  let bytes;
  try{
    const current=fs.fstatSync(fd);
    boundary(current.dev===s.dev&&current.ino===s.ino&&current.nlink===1&&current.size===s.size);
    bytes=Buffer.alloc(s.size);
    if(fs.readSync(fd,bytes,0,s.size,0)!==s.size||fs.fstatSync(fd).size!==s.size)
      reject(409,'CHANGED_FILE','读取期间文件发生变化，请重新核对。');
  }finally{fs.closeSync(fd);}
  let text;
  try{text=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(bytes);}
  catch{reject(422,'ENCODING','仅支持有效的 UTF-8 文本，未传递原始文件。');}
  return {name,text:safeText(text),size:bytes.length,sha256:hash(bytes)};
}
function inspect(root,names){
  const base=folder(root);
  ensure(Array.isArray(names)&&names.length&&names.length<=48,'请指定 1 至 48 个文件。');
  const sorted=[...names].map(pathName).sort();
  boundary(new Set(sorted.map(x=>x.toLowerCase())).size===sorted.length);
  let files;
  try{files=sorted.map(n=>readText(base,n));}
  catch(error){if(error.expose)throw error;reject(409,'MISSING_FILE','无法读取全部授权文件，请检查文件名和访问权限。');}
  if(files.reduce((n,x)=>n+x.size,0)>196608)reject(413,'FILE_LIMIT','本次模型输入文件总量超过 192 KiB。');
  const manifest=files.map(({name,size,sha256})=>({name,size,sha256}));
  return {files,manifest,digest:hash(stable(manifest))};
}
function makeCopy(storage,id,snapshot){
  const root=folder(storage);
  const jobs=path.join(root,'jobs');
  if(!fs.existsSync(jobs))fs.mkdirSync(jobs,{mode:0o700});
  regular(jobs,true);
  boundary(/^[\da-f-]{36}$/.test(id));
  const dir=path.join(jobs,id),work=path.join(dir,'work'),privateDir=path.join(dir,'cli');
  fs.mkdirSync(dir,{mode:0o700});fs.mkdirSync(work,{mode:0o700});fs.mkdirSync(privateDir,{mode:0o700});
  for(const f of snapshot.files){
    const dest=path.join(work,...pathName(f.name).split('/'));
    fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
    fs.writeFileSync(dest,f.text,{flag:'wx',mode:0o600});
  }
  fs.writeFileSync(path.join(dir,'baseline.json'),JSON.stringify(snapshot.manifest,null,2),{flag:'wx',mode:0o600});
  const copy=inspect(work,snapshot.manifest.map(x=>x.name));
  boundary(copy.digest===snapshot.digest);
  return {dir,work,privateDir};
}
function unchanged(root,names,digest){
  const snapshot=inspect(root,names);
  if(snapshot.digest!==digest)reject(409,'BASE_CHANGED','获准文件已变化，请在新基准上重新预览。');
  return snapshot;
}
function collect(box,snapshot,output,allowed){
  object(output,['summary','file','evidence','edits']);
  safeText(string(output.summary,3500));safeText(string(output.evidence,600));
  const proof=snapshot.files.find(x=>x.name===output.file);
  if(!proof)reject(422,'PROOF_FILE','证据中的相对文件名不在本次读取清单。未应用修改。');
  if(output.evidence.trim().length<3)reject(422,'PROOF_LENGTH','证据引文不足三个字符。未应用修改。');
  if(!proof.text.includes(output.evidence)){
    const amended=Array.isArray(output.edits)&&output.edits.some(x=>typeof x?.after==='string'&&x.after.length>=3&&
      (output.evidence.includes(x.after)||x.after.includes(output.evidence)));
    reject(422,amended?'PROOF_AFTER':'PROOF_QUOTE',amended?'引文使用了修改后的内容，请引用原文件。未应用修改。':
      '引文无法在原文件中逐字定位，请检查空白、换行或额外说明。未应用修改。');
  }
  const names=snapshot.files.map(f=>f.name);
  unchanged(box.work,names,snapshot.digest);
  ensure(Array.isArray(output.edits)&&output.edits.length<=12,'输出必须含有明确的修改列表。');
  if(!allowed.length&&output.edits.length)reject(403,'READ_ONLY','只读任务返回了写入请求，已拒绝。');
  if(allowed.length&&!output.edits.length)reject(422,'EMPTY_PATCH','没有可应用的真实改动。');
  const prepared=new Map(),patches=[];
  for(const edit of output.edits){
    object(edit,['file','before','after']);
    const file=pathName(edit.file);
    if(!allowed.includes(file)||!names.includes(file))reject(403,'WRITE_DENIED','请求修改的文件未获授权。');
    const before=string(edit.before,16000),after=safeText(string(edit.after,24000,true));
    const source=prepared.get(file)??snapshot.files.find(f=>f.name===file).text;
    if(before===after||source.indexOf(before)===-1||source.indexOf(before)!==source.lastIndexOf(before))
      reject(422,'PATCH_CONTEXT','改动位置不存在、不唯一或没有变化。');
    const at=source.indexOf(before),text=source.slice(0,at)+after+source.slice(at+before.length);
    safeText(text);
    ensure(Buffer.byteLength(text)<=98304,'改动后的单文件超出限制。');
    prepared.set(file,text);
    patches.push({file,line:source.slice(0,at).split('\n').length,before,after});
  }
  for(const [file,content] of prepared){
    const loc=fileAt(box.work,file).file;
    if(hash(content)===snapshot.files.find(x=>x.name===file).sha256)reject(422,'EMPTY_PATCH','变更互相抵消，未形成有效差异。');
    const next=loc+'.jiepai-new';
    fs.writeFileSync(next,content,{flag:'wx',mode:0o600});
    fs.renameSync(next,loc);
  }
  const result=inspect(box.work,names);
  for(const f of result.files){
    const expected=prepared.get(f.name)??snapshot.files.find(x=>x.name===f.name).text;
    if(f.text!==expected)reject(409,'DIFF_CHANGED','副本校验未通过。');
  }
  const diff={evidence:{name:proof.name,line:proof.text.slice(0,proof.text.indexOf(output.evidence)).split('\n').length,quote:output.evidence},
    patches,before:snapshot.manifest,after:result.manifest,digest:result.digest};
  fs.writeFileSync(path.join(box.dir,'changes.json'),JSON.stringify(diff,null,2),{flag:'wx',mode:0o600});
  return diff;
}
module.exports={inside,regular,folder,pathName,fileAt,safeText,readText,inspect,makeCopy,unchanged,collect};
