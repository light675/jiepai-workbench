'use strict';
// Package consistency check. Verify the separate ZIP hash with the publisher before trusting local files.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
function failed(){throw Error('发布目录缺少文件、存在链接或文件摘要变化。请保留数据，在空目录重新解压可信的完整包。');}
function inventory(root){
  const files=[],seen=new Set();
  const walk=folder=>{
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      const absolute=path.join(folder,entry.name);
      const rel=path.relative(root,absolute).replaceAll('\\','/');
      if(!/^[\p{L}\p{N}._@()/ -]+$/u.test(rel)||seen.has(rel.toLowerCase())||entry.isSymbolicLink())failed();
      seen.add(rel.toLowerCase());
      if(entry.isDirectory())walk(absolute);
      else{
        const st=fs.lstatSync(absolute);
        if(!entry.isFile()||!st.isFile()||st.nlink!==1||st.size>128*1024*1024)failed();
        if(rel!=='release-manifest.json')files.push({name:rel,size:st.size,sha256:createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')});
      }
    }
  };
  walk(root);
  return files.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
}
function check(root=path.resolve(__dirname,'..')){
  try{
    const files=inventory(root);
    const data=JSON.parse(fs.readFileSync(path.join(root,'release-manifest.json'),'utf8'));
    if(data.format!==1||data.system!=='win32-x64'||!/^[a-f0-9]{40}$/.test(data.commit)||!files.length||
       JSON.stringify(files)!==JSON.stringify(data.files))failed();
    for(const required of ['runtime/LICENSE','runtime/node.exe','agent/desktop.cjs','agent/integrity.cjs','edge-server.cjs','dist/index.html','LICENSE'])
      if(!files.some(x=>x.name===required))failed();
    return {commit:data.commit,version:data.version,system:data.system,files:files.length};
  }catch{failed();}
}
if(require.main===module){
  try{console.log(JSON.stringify(check()));}catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={inventory,check};
