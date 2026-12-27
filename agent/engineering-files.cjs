'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {uuid,reject,ensure}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {hash}=require('./database.cjs');
const {inside,regular,folder,safeText}=require('./workbox.cjs');
const {allowed}=require('./engineering-permit.cjs');
function check(ok,reason='文件版本、目录或链接发生变化，请核对原件。'){
  if(!ok)reject(409,'FILE_CONFLICT',reason);
}
function dir(parent,name,create=false){
  const base=folder(parent),dest=path.join(base,name);
  check(inside(base,dest)&&base!==dest);
  if(create&&!fs.existsSync(dest))fs.mkdirSync(dest,{mode:0o700});
  return folder(dest);
}
function place(base,name,create=false){
  const parts=allowed(name).split('/');
  let parent=folder(base);
  for(const item of parts.slice(0,-1)){
    if(!create&&!fs.existsSync(path.join(parent,item)))return null;
    parent=dir(parent,item,create);
  }
  const dest=path.join(parent,parts.at(-1));
  check(inside(base,dest));
  return dest;
}
function entry(file){
  try{return fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function bytes(base,name,write,limit=1024*1024*1024){
  const file=place(base,name),st=file&&entry(file);
  if(!st)return {name,missing:true,size:0,sha256:null};
  regular(file);
  check(path.relative(fs.realpathSync.native(file),file)==='');
  if(st.size>limit)reject(413,'SIZE','超出单文件处理上限，请缩小授权范围或另行管理。');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  const sha=createHash('sha256');
  try{
    const actual=fs.fstatSync(fd);
    check(actual.isFile()&&actual.nlink===1&&actual.ino===st.ino&&actual.dev===st.dev&&actual.size===st.size);
    const chunk=Buffer.allocUnsafe(Math.min(256*1024,Math.max(1,actual.size)));
    let offset=0;
    while(offset<actual.size){
      const size=fs.readSync(fd,chunk,0,Math.min(chunk.length,actual.size-offset),offset);
      check(size>0);
      const part=chunk.subarray(0,size);
      sha.update(part);write?.(part);offset+=size;
    }
    const after=fs.fstatSync(fd),now=regular(file);
    check(after.size===actual.size&&after.mtimeMs===actual.mtimeMs&&actual.ino===now.ino&&now.dev===actual.dev&&now.nlink===1);
  }finally{fs.closeSync(fd);}
  return {name,missing:false,size:st.size,sha256:sha.digest('hex'),mode:st.mode&0o777};
}
function read(base,name,limit=2*1024*1024){
  const parts=[];
  const item=bytes(base,name,p=>parts.push(Buffer.from(p)),limit);
  return item.missing?null:Buffer.concat(parts);
}
function plain(value){
  if(value===null)return '';
  let text;
  try{text=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(value);}
  catch{reject(422,'BINARY','文本工程文件须为 UTF-8 格式。');}
  return safeText(text);
}
// Check across buffer boundaries. Binary attachments never enter prompts. Only recognized
// credential forms can be detected; directory authorization is still an explicit allow-list.
function screen(part,previous=Buffer.alloc(0)){
  const data=Buffer.concat([previous,part]);
  const text=data.toString('utf8').replaceAll('\0',' ');
  if(/credential|password|passwd|cookie|token|secret|authorization|bearer|api[_ -]?key|密钥|密码|access[_ -]?key|eyJ|AKIA|-----BEGIN|sk-|gh[pousr]_|github_pat_|https?:\/\/|[A-Za-z]:\\Users\\|\/(?:Users|home)\//i.test(text))safeText(text);
  return data.subarray(-4096);
}
function manifest(base,s){
  const rows=s.files.map(name=>{
    const isCode=s.code.includes(name);
    const chunks=[];let tail;
    const meta=bytes(base,name,b=>{if(isCode)chunks.push(Buffer.from(b));else tail=screen(b,tail);},isCode?4*1024*1024:undefined);
    if(isCode)plain(Buffer.concat(chunks));
    return {...meta,type:isCode?'code':'asset'};
  });
  return {items:rows,digest:hash(stable(rows)),bytes:rows.reduce((v,x)=>v+x.size,0)};
}
function differences(a,b){
  const map=new Map(a.items.map(x=>[x.name,x]));
  return b.items.filter(x=>!map.has(x.name)||map.get(x.name).sha256!==x.sha256||map.get(x.name).mode!==x.mode)
    .map(x=>({name:x.name,before:map.get(x.name)||null,after:x}));
}
function checkSame(a,b,what){
  if(a.digest!==b.digest)reject(409,'FILES_CHANGED',what||'文件清单不一致。',{changed:differences(a,b).map(d=>d.name)});
}
function writeExclusive(file,write,mode=0o600){
  const fd=fs.openSync(file,'wx',mode);
  try{
    write(chunk=>{let n=0;while(n<chunk.length){const written=fs.writeSync(fd,chunk,n,chunk.length-n);check(written>0);n+=written;}});
    fs.fchmodSync(fd,mode);
    fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
}
function clone(base,to,manifest){
  check(!inside(base,to)&&!inside(to,base));
  for(const item of manifest.items){
    if(item.missing)continue;
    const target=place(to,item.name,true);
    writeExclusive(target,put=>check(bytes(base,item.name,put).sha256===item.sha256),item.mode);
  }
}
function stage(base,name,content){
  const file=place(base,name,true),old=entry(file);if(old)regular(file);
  const tmp=path.join(path.dirname(file),'.jiepai-'+randomUUID());
  writeExclusive(tmp,put=>put(content),old?old.mode&0o777:0o644);
  check(place(base,name)===file);
  if(old){const actual=regular(file);check(actual.ino===old.ino&&actual.dev===old.dev&&actual.mtimeMs===old.mtimeMs);}
  else check(!entry(file));
  fs.renameSync(tmp,file);
}
function inventory(root,limit=18000){
  const stack=[folder(root)];
  let files=0,size=0,ignored=0,count=0,links=0,truncated=false;
  while(stack.length){
    const current=stack.pop();
    const entries=fs.opendirSync(current);
    try{
      let child;
      while((child=entries.readSync())){
        if(++count>limit){truncated=true;break;}
        if(child.isSymbolicLink()){links++;continue;}
        if(child.name.startsWith('.')||['node_modules','vendor','__pycache__'].includes(child.name)){ignored++;continue;}
        const file=path.join(current,child.name);
        if(child.isDirectory()){stack.push(folder(file));continue;}
        if(child.isFile()){const st=fs.lstatSync(file);if(st.nlink>1){links++;continue;}files++;size+=st.size;}
      }
    }finally{entries.closeSync();}
    if(truncated)break;
  }
  return {files,bytes:size,ignored,links,truncated};
}
function vault(store,id,create=false){
  const root=dir(store.folder,'engineering',create);
  return dir(root,uuid(id),create);
}
function paths(store,id,create=false){
  const box=vault(store,id,create);
  return {box,base:path.join(box,'base'),work:path.join(box,'work'),sealed:path.join(box,'sealed'),out:path.join(box,'evidence')};
}
function cleanTree(root,allowedNames,git=false){
  const known=new Set(allowedNames.concat(git?['.git']:[]));
  function visit(here,relative){
    for(const file of fs.readdirSync(here,{withFileTypes:true})){
      const name=relative+file.name;
      check(!file.isSymbolicLink(),'存在链接，已停止。');
      if(file.isDirectory()){
        check(allowedNames.some(n=>n.startsWith(name+'/')),'存在清单外的目录，请手工核对。');
        visit(dir(here,file.name),name+'/');
      }else{
        check(known.has(name)&&file.isFile(),'存在清单外的文件，请手工核对。');
        regular(path.join(here,file.name));
      }
    }
  }
  visit(folder(root),'');
}

// Only publish bytes from a previously verified vault. Never replace a destination that appeared
// between the last comparison and installation. A backup of the old inode is held until verification.
function replace(s,origin,from,to,id){
  const delta=differences(from,to),steps=[];
  for(const change of delta){
    const {name,before,after}=change;
    const current=bytes(s.root,name);
    check(current.sha256===before.sha256&&current.mode===before.mode,'原文件发生变化，请保留两份内容。');
    const file=place(s.root,name,true),prefix=path.join(path.dirname(file),'.jiepai-'+uuid(id)+'-'+steps.length);
    const tmp=prefix+'.part',old=prefix+'.previous';
    check(!entry(tmp)&&!entry(old),'检测到上次交付的中间文件。');
    if(!after.missing)writeExclusive(tmp,put=>check(bytes(origin,name,put).sha256===after.sha256),after.mode);
    check(bytes(s.root,name).sha256===before.sha256&&place(s.root,name)===file);
    const position={file,old,tmp,before,after};steps.push(position);
    try{
      if(!before.missing){
        fs.renameSync(file,old);
        regular(old);
        check(digestTemp(old)===before.sha256,'移动前原文件已改变，停止交付。');
      }
      if(!after.missing){
        fs.linkSync(tmp,file);
        fs.unlinkSync(tmp);
      }
      check(bytes(s.root,name).sha256===after.sha256);
    }catch(e){
      if(!entry(file)&&entry(old))try{fs.linkSync(old,file);fs.unlinkSync(old);}catch{}
      if(e.expose)throw e;
      reject(409,'WRITE_CONFLICT','文件被占用或出现并发写入，请保全现场并核对。');
    }
  }
  return steps;
}
function digestTemp(file){
  const st=regular(file),data=Buffer.allocUnsafe(256*1024),fd=fs.openSync(file,'r'),sha=createHash('sha256');
  try{
    const same=fs.fstatSync(fd);
    check(st.dev===same.dev&&st.ino===same.ino);
    let n;
    while((n=fs.readSync(fd,data,0,data.length,null)))sha.update(data.subarray(0,n));
  }finally{fs.closeSync(fd);}
  return sha.digest('hex');
}
function finish(steps){
  for(const {old,before} of steps){
    if(before.missing)continue;
    check(digestTemp(old)===before.sha256);
    fs.unlinkSync(old);
  }
}
function removeCopy(root,files){
  cleanTree(root,files);
  const directories=new Set();
  for(const name of files){
    const file=place(root,name);
    if(!file)continue;
    if(entry(file)){regular(file);fs.unlinkSync(file);}
    let d=path.dirname(file);
    while(d!==root&&inside(root,d)){directories.add(d);d=path.dirname(d);}
  }
  for(const d of [...directories].sort((a,b)=>b.length-a.length))fs.rmdirSync(folder(d));
  fs.rmdirSync(folder(root));
}
module.exports={check,dir,place,entry,bytes,read,plain,screen,manifest,differences,checkSame,writeExclusive,clone,stage,inventory,vault,paths,
  cleanTree,replace,finish,removeCopy};
