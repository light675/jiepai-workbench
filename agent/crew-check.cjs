'use strict';
// Only agent-submitted versions enter the text model context. Neither the hosted source
// directory nor manually uploaded versions are read, imported, required or executed.
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {ensure,string,object}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const Git=require('./studio-git.cjs');
const {releaseFiles,clean}=require('./crew-brain.cjs');
const {execute}=require('./candidate-check.cjs');
function version(store,panel,j,kind){
  if(!['step','continuous'].includes(j.directive)&&
     !(j.directive==='review'&&['tester','auditor','engineer','architect'].includes(kind)))return null;
  const row=store.db.prepare("SELECT v.id,v.digest,v.title,e.task_id AS sourceTask FROM studio_events e INNER JOIN studio_versions v ON v.scope=e.scope AND e.id=v.id INNER JOIN crew_jobs j ON j.scope=e.scope AND j.id=v.id AND j.member=e.author AND j.state='done' WHERE e.scope=? AND e.kind='release' ORDER BY (e.task_id=? AND e.task_id<>'') DESC,e.seq DESC LIMIT 1")
    .get(j.scope,j.task_id);
  if(!row)return null;
  const files=releaseFiles(panel.files(store,j.scope,row.id));
  const checks=store.db.prepare("SELECT body FROM studio_events WHERE scope=? AND kind='report' AND id LIKE ? ORDER BY seq DESC LIMIT 3")
    .all(j.scope,row.id+'/checks/%').map(x=>x.body);
  return {...row,files,checks};
}
// --check parses the stdin as source without evaluating it. Never pass candidate paths,
// an installed workspace, an inherited NODE_OPTIONS or a CLI supplied by a model.
function parseJs(file,signal){
  return new Promise(resolve=>{
    const {SystemRoot,WINDIR}=process.env;
    const mode=/\.mjs$/i.test(file.name)?['--input-type=module']:/\.cjs$/i.test(file.name)?['--input-type=commonjs']:[];
    const child=execFile(process.execPath,['--no-addons','--check',...mode,'-'],
      {env:{SystemRoot,WINDIR},shell:false,windowsHide:true,timeout:5000,maxBuffer:65536,signal},
      error=>resolve(!error?'语法通过':error.code===1?'语法失败':'未完成语法检查'));
    child.stdin?.on('error',()=>{});child.stdin?.end(file.text);
  });
}
async function inspect(v,signal){
  const lines=[];
  for(const file of v.files){
    if(signal.aborted)break;
    let status;
    if(/\.json$/i.test(file.name)){
      try{JSON.parse(file.text);status='格式通过';}catch{status='格式失败';}
    }else if(/\.[cm]?js$/i.test(file.name))status=await parseJs(file,signal);
    if(status)lines.push(file.name+' '+status);
  }
  return lines.length?'仅静态检查，未运行候选代码。'+lines.join('；'):'没有可用的 JS / JSON 静态检查项，功能尚未验证。';
}
function approved(store,key,files){
  if(!store.engine)return null;
  try{
    const src=store.engine.sources(key).find(s=>s.main);
    if(!src)return null;
    const {cfg,s}=store.engine.authorized(key,src.id,'test');
    if(!files.every(file=>s.files.includes(file.name))||!cfg.tests.length)return null;
    return {source:src.id,digest:cfg.digest,programs:cfg.tests};
  }catch{return null;}
}
async function test(store,j,v,action,signal){
  object(action,['type','program','expected']);
  const program=string(action.program,48),expected=clean(action.expected,500);
  const permissions=approved(store,j.scope,v.files);
  const script=permissions?.programs.find(x=>x.key===program);
  ensure(script,'当前项目的节点未授权该固定测试。');
  const dir=fs.mkdtempSync(path.join(store.folder,'test-'));
  try{
    for(const file of Git.validateFiles(v.files)){
      const parts=file.name.split('/'),name=parts.pop();
      fs.writeFileSync(path.join(Git.folder(dir,...parts),name),file.text,{mode:0o600,flag:'wx'});
    }
    const r=await execute(script,dir,expected,signal);
    const current=approved(store,j.scope,v.files);
    ensure(current?.source===permissions.source&&current?.digest===permissions.digest,'工程许可已更新，旧结果未采用。');
    const status=({pass:'输出与预期相符',fail:'不相符',unverified:'无法确认'})[r.stage];
    return ['固定测试 '+program,status,'退出码 '+(r.exit??'未知'),'耗时 '+r.elapsed+' ms',
      '程序摘要 '+r.programDigest,'输出摘要 '+r.outputHash,'预期末行摘要 '+hash(expected),
      '候选文件摘要 '+hash(stable(v.files))].join(' · ');
  }finally{
    if(path.dirname(dir)===store.folder&&/^test-[a-z0-9]{6}$/i.test(path.basename(dir))&&!fs.lstatSync(dir).isSymbolicLink())
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
}
module.exports={version,inspect,approved,test};
