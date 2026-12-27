'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {tmp,env,service}=require('./lab.cjs');
const {connect,transfer}=require('./coop.cjs');
const {issue}=require('../agent/engineering-permit.cjs');
const {hash}=require('../agent/database.cjs');
const gitExe=()=>{
  const candidates=process.env.PATH.split(path.delimiter).map(d=>path.join(d,process.platform==='win32'?'git.exe':'git'));
  return fs.realpathSync.native(candidates.find(f=>fs.existsSync(f)));
};
const codeName='src/retry.cjs',asset='图纸/样板.bin';
const makeCode=n=>"'use strict';\nmodule.exports = function maxAttempts() { return "+n+"; };\n";
const drawing=b=>Buffer.from([0,255,1,254,b,0,230,19]);
function git(root,...args){
  return execFileSync(gitExe(),['-c','user.name=Lab','-c','user.email=example@localhost.invalid','-c','core.autocrlf=false',
    '-c','core.hooksPath='+ (process.platform==='win32'?'NUL':'/dev/null'),...args],{
    cwd:root,windowsHide:true,encoding:'utf8',env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'}}).trim();
}
function fixture(t,opts={}){
  const base=tmp(t),kind=opts.kind||'git',root=opts.root||path.join(base,'demo'),permitPath=path.join(base,'eng.json');
  const code=kind==='snapshot'?[]:[codeName],assets=kind==='git'?[]:[asset];
  if(!opts.create&&!opts.root){
    fs.mkdirSync(path.join(root,'src'),{recursive:true});
    if(code.length)fs.writeFileSync(path.join(root,codeName),makeCode(1));
    fs.writeFileSync(path.join(root,'outside.md'),'独立内容');
    if(code.length){
      git(root,'init','--template=','--initial-branch=main','.');
      git(root,'add','--',codeName,'outside.md');git(root,'commit','-m','base');
    }
    if(assets.length){
      fs.mkdirSync(path.join(root,'图纸'));fs.writeFileSync(path.join(root,asset),drawing(1));
    }
  }
  const script=path.join(base,'known.cjs');
  fs.writeFileSync(script,"const assert=require('node:assert/strict'),fs=require('node:fs');const name='src/retry.cjs';"+
    "const value=fs.readFileSync(name,'utf8');assert.equal(value,"+JSON.stringify(makeCode(3))+");"+
    "const result=require(require('node:path').resolve(name))();assert.equal(result,3);console.log('example maxAttempts='+result);");
  const source={key:'main',label:'ZTransfer 示例工程',kind,root,code,assets,allow:['merge','restore','test','propose','review','reclaim'],
    create:!!opts.create,...opts.source};
  const config={sources:[source,...opts.more||[]],git:{path:gitExe()},tests:[{key:'retry',label:'复核示例重试上限',path:script}],
    ...opts.ocr?{ocr:{path:opts.ocr},reviewer:opts.reviewer||null}:{}};
  const {permit,code:pin}=issue(config,60);
  fs.writeFileSync(permitPath,JSON.stringify(permit),{flag:'wx',mode:0o600});
  return {base,permitPath,root,pin,source,permit,script,env:{...env,JIEPAI_ENGINE_CONFIG:permitPath}};
}
async function attach(app,f){
  const a=await connect(app,transfer());await a.sync();
  const {s,query,call}=a;
  const post=(path,body,status=200,seat)=>call(path,{...s,...body},status,seat);
  const get=(path,extra={},status=200,seat)=>call(path+query+'&'+new URLSearchParams(extra),undefined,status,seat);
  const activate=(code=f.pin,status=200)=>post('/sources/activate',{code},status);
  const preview=(key='main',status=200)=>post('/sources/preview',{key},status);
  const bind=async(p,extra={},status=200)=>post('/sources/bind',{key:p.key,confirmed:true,proof:p.proof,create:p.create,init:p.create&&p.kind!=='snapshot',...extra},status);
  const info=(id,status=200,seat)=>get('/changes',{id},status,seat);
  const proposal=async (id,task='b',paths=[...f.source.code,...f.source.assets])=>{
    const b=await a.freeze(task),p=await preview();
    return {requestId:randomUUID(),source:id,bindingId:b.bindingId,expectedRevision:b.revision,member:'gamma',baseline:p.base.digest,paths,confirmed:true};
  };
  const begin=async (source,task='b',adjust={},status=200)=>post('/changes',{...await proposal(source.id,task),...adjust},status);
  const op=(r,key,fields={},status=200)=>post('/changes/'+r.id+'/'+key,{version:r.version,...fields},status);
  async function edit(r,content,name=codeName,status=200){
    const data=Buffer.from(content);
    const receipt=await op(r,'upload',{name,upload:randomUUID(),offset:0,total:data.length,data:data.toString('base64')},status);
    if(receipt.done&&receipt.file.sha256!==hash(data))throw Error('bytes');
    return status===200?info(r.id):receipt;
  }
  const seal=(r,status=200)=>op(r,'seal',{summary:'示例作业提交',limitations:'仅合成用例'},status);
  return {...a,...f,activate,preview,bind,proposal,begin,edit,seal,info,op,get,post};
}
async function build(t,opts={}){
  const f=fixture(t,opts),app=await service(t,{env:{...f.env,...opts.real?{JIEPAI_REAL:'1'}:{}},manualClock:true});
  const a=await attach(app,f);
  await a.activate();
  const source=await a.bind(await a.preview());
  return {...a,bound:source};
}
module.exports={build,fixture,attach,git,gitExe,codeName,makeCode,asset,drawing};


async function jury(a,roles={tester:'delta',auditor:'sigma',director:'alpha'}){
  const tester=await a.seat(roles.tester),auditor=await a.seat(roles.auditor),director=await a.seat(roles.director);
  const record=(row,kind,fields,seat,status=200)=>a.post('/assurance/'+kind,{id:row.id,version:row.version,digest:row.proposal.digest,
    reason:'核对原始条件及原始证据',...fields},status,seat);
  async function check(row,criterion='AC-1',options={},status=200){
    return record(row,'test',{method:'script',test:'retry',expected:'example maxAttempts=3',criterion,...options},tester,status);
  }
  const audit=(row,fields={},status=200)=>record(row,'audit',{location:row.proposal.changed[0].name,coverage:'核验改动与未改动清单',decision:'clear',...fields},auditor,status);
  const sign=(row,fields={},status=200)=>record(row,'director',{decision:'approve',impact:'仅影响示例任务的重试',confirmed:true,...fields},director,status);
  async function pass(row){
    for(const ac of row.acceptance){
      const options=row.proposal.changed[0].after.type==='code'?{}:{method:'hash',name:row.proposal.changed[0].name,
        expected:row.proposal.changed[0].after.sha256};
      const test=await check(row,ac.id,options);
      if(test.decision!=='pass')throw Error(JSON.stringify(test.payload));
      row=await a.info(row.id);
    }
    await audit(row);row=await a.info(row.id);await sign(row);
    return a.info(row.id);
  }
  return {tester,auditor,director,record,check,audit,sign,pass};
}
module.exports.jury=jury;


function deliveries(a){
  const prepare=(row,options={},status=200)=>a.post('/delivery/preview',{id:row.id,action:'merge',version:row.version,...options},status);
  const request=(row,view,parameters={})=>({id:row.id,version:row.version,action:'merge',requestId:randomUUID(),proof:view.proof,
    confirmed:true,reason:'核实后提交示例',...parameters});
  const integrate=async(row)=>a.post('/delivery',request(row,await prepare(row)));
  const rollback=async(row,stable,side='base')=>{
    const params={action:'restore',stable:stable.id,side};
    return a.post('/delivery',request(row,await prepare(row,params),params));
  };
  return {prepare,request,integrate,rollback};
}
module.exports.deliveries=deliveries;
