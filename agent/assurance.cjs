'use strict';
const {randomUUID}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {hash}=require('./database.cjs');
const {names,run,event,scope,scopeOf}=require('./records.cjs');
const {ensure,reject,choice,object,string,integer,uuid}=require('./contracts.cts');
const {role,canLead}=require('./actors.cjs');
const {roster}=require('./teams.cjs');
const {safeText}=require('./workbox.cjs');
const {stable}=require('../dist/project-access.js');
const {working}=require('./engineering.cjs');
const files=require('./engineering-files.cjs');
const edits=require('./changesets.cjs');
function independent(db,key,row,actor,kind){
  const team=roster(db,key);
  if(!actor.member||actor.member===row.member||role(db,key,actor.member).kind!==kind)
    reject(403,'INDEPENDENT','请使用与交付作者不同的对应职责席位。');
  const member=role(db,key,actor.member);
  if(team.team.enabled&&!member.grants.includes('read'))reject(403,'READ_PERMISSION','该席位没有读取交付材料的权限。');
  if(kind==='director'&&!canLead(db,key,actor))reject(403,'DIRECTOR','需要当前总设计师的有效协调权限。');
  if(kind==='tester'&&team.team.enabled&&!member.grants.includes('test'))reject(403,'TEST_PERMISSION','测试席位没有测试权限。');
  return team.team.revision;
}
function add(db,row,actor,kind,decision,payload,criterion=null){
  const id=randomUUID(),text=stable(payload),at=Date.now(),candidate=row.sealed.digest;
  const revision=roster(db,row.scope).team.revision;
  const by=actor.member||'user';
  const digest=hash(stable([id,by,kind,candidate,decision,criterion,text,revision,at]));
  db.prepare(`INSERT INTO assurance(id,change_id,kind,actor,seat,team_revision,candidate,decision,criterion,payload,digest,at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,row.id,kind,by,actor.seat||null,revision,candidate,decision,criterion,text,digest,at);
  event(db,row.id,'assurance',{id,by,kind,criterion,decision,digest});
  return {id,kind,criterion,decision,digest,payload};
}
function evidence(db,row){
  const current=roster(db,row.scope).team.revision;
  const list=db.prepare('SELECT * FROM assurance WHERE change_id=? AND candidate=? AND team_revision=? ORDER BY seq DESC')
    .all(row.id,row.sealed.digest,current);
  for(const x of list)if(x.digest!==hash(stable([x.id,x.actor,x.kind,x.candidate,x.decision,x.criterion,x.payload,x.team_revision,x.at])))
    reject(409,'AUDIT_CHANGED','审计记录校验失败。');
  return list;
}
function matrix(db,row,r){
  const all=evidence(db,row),criteria=JSON.parse(r.input).acceptance;
  const tests=criteria.map(item=>{
    const t=all.find(x=>x.kind==='test'&&x.criterion===item.id);
    return {...item,decision:t?.decision||'unverified',evidence:t?.id||null,digest:t?.digest||null,seq:t?.seq||0,actor:t?.actor||null};
  });
  const incomplete=tests.filter(x=>!['pass','na'].includes(x.decision));
  const audit=all.find(x=>x.kind==='audit'),sign=all.find(x=>x.kind==='director');
  const last=Math.max(...tests.map(x=>x.seq),0);
  const external=db.prepare("SELECT id,state,finished_at FROM external_reviews WHERE change_id=? AND digest=? AND state<>'preview' ORDER BY rowid DESC LIMIT 1")
    .get(row.id,row.sealed.digest);
  const inspected=!external||external.state!=='running'&&JSON.parse(audit?.payload||'{}').external===external.id;
  const clean=!!audit&&audit.decision==='clear'&&audit.seq>last&&audit.actor!==row.member&&inspected;
  const pass=tests.some(x=>x.decision==='pass')&&!incomplete.length;
  const approved=pass&&clean&&sign?.decision==='approve'&&sign.seq>audit.seq;
  return {tests,pass,incomplete,audit:audit?.id||null,external:external?.id||null,clean,approval:sign?.id||null,approved:!!approved,teamRevision:roster(db,row.scope).team.revision};
}
function runScript(program,dir,expected){
  const {SystemRoot,WINDIR,TEMP,TMP}=process.env;
  const result=spawnSync(process.execPath,['--permission','--allow-fs-read='+dir,'--allow-fs-read='+program.path,'--no-addons',program.path],{
    cwd:dir,env:{SystemRoot,WINDIR,TEMP,TMP,LANG:'C',CI:'1'},shell:false,windowsHide:true,timeout:8000,
    encoding:'utf8',maxBuffer:64000,stdio:['ignore','pipe','pipe']});
  const scrub=s=>String(s||'').replaceAll(dir,'[候选目录]').replaceAll(program.path,'[已授权测试]')
    .replaceAll(dir.replaceAll('\\','\\\\'),'[候选目录]').replaceAll(program.path.replaceAll('\\','\\\\'),'[已授权测试]').slice(0,7000);
  const stdout=scrub(result.stdout),stderr=scrub(result.stderr);
  const stage=result.error?'unverified':result.status!==0?'fail':!stdout.trim()?'unverified':stdout.includes(expected)?'pass':'fail';
  const info={program:program.key,programDigest:program.digest,expected,stage,node:process.version,os:process.platform,arch:process.arch,
    exit:result.status,signal:result.signal||null,error:result.error?.code||null,stdout,stderr,outputHash:hash(String(result.stdout)+String(result.stderr))};
  try{safeText(stdout);safeText(stderr);}
  catch{return {...info,stdout:'输出含敏感信息，已阻止留存。',stderr:'',stage:'unverified'};}
  return info;
}
function testResult(store,row,input,v,s,cfg){
  const method=choice(input.method,['script','hash','contains','manual','unverified','na']);
  const note=safeText(string(input.reason,1200));
  if(['unverified','na'].includes(method))return {decision:method,method,note};
  if(method==='script'){
    require('./engineering-permit.cjs').required(s,'test');
    const script=cfg.tests.find(x=>x.key===input.test);
    ensure(script,'请选择节点批准的固定测试。');
    const expected=safeText(string(input.expected,500));
    const info=runScript(script,v.sealed,expected);
    files.checkSame(row.sealed.manifest,files.manifest(v.sealed,s));
    return {decision:info.stage,method,note,...info};
  }
  if(method==='manual'){
    const output=safeText(string(input.transcript,24000));
    const actual=output.trim();
    ensure(actual.length>=20&&actual.includes('\n'),'请提供原始多行测试记录，不能只填写结论。');
    const decision=choice(input.outcome,['pass','fail']);
    return {decision,method,note,transcript:output,evidence:hash(output),manual:true};
  }
  const name=choice(input.name,s.files),item=row.sealed.manifest.items.find(d=>d.name===name);
  const expected=safeText(string(input.expected,2000));
  ensure(!item.missing);
  let ok;
  if(method==='hash'){
    ensure(/^[0-9a-f]{64}$/.test(expected));
    ok=item.sha256===expected;
  }else{
    ensure(item.type==='code');
    ok=files.plain(files.read(v.sealed,name,4*1024*1024)).includes(expected);
  }
  return {decision:ok?'pass':'fail',method,note,name,expected,actualHash:item.sha256};
}
function rejectChange(req,r,reason){
  const {db}=req.store,key=scope(req.actor,scopeOf(r)),row=edits.change(db,key,r.id);
  if(row.state==='merged')reject(409,'MERGED','已经完成工程交付，请走稳定版恢复和业务复核。');
  if(row.state==='rejected')return;
  ensure(['submitted','approved'].includes(row.state));
  const info=matrix(db,row,r),id=randomUUID();
  const items=info.incomplete.map(x=>x.id),kept=info.tests.filter(x=>x.decision==='pass').map(x=>x.id);
  const details={reason,items,kept,original:row.id,version:r.version,candidate:row.sealed.digest,audit:info.audit,
    title:'修复 · '+JSON.parse(r.input).context.task.title};
  db.prepare('INSERT INTO repair_requests VALUES(?,?,?,?,?,?,NULL)').run(id,row.id,key,r.task_id,stable(details),Date.now());
  add(db,row,req.actor,'repair','reject',{...details,request:id});
  edits.log(db,row.id,'rejected','已退回，保留原交付并建立关联修复单。',true);
}
function gate(store,row,r){
  if(!row.sealed||r.status!=='succeeded'||!r.artifact||r.decision!=='pending'||r.stale_reason||hash(r.artifact)!==r.artifact_digest)
    reject(409,'STALE_CANDIDATE','任务、证据或版本已改变。');
  const body=JSON.parse(r.artifact);
  if(body.engineering!==row.sealed.digest||body.revision!==r.revision||body.snapshot!==r.snapshot_id)
    reject(409,'WRONG_PROOF','候选版本和原始交付不一致。');
  if(r.plan){
    const path=require('node:path');
    require('./workbox.cjs').unchanged(path.join(store.folder,'jobs',row.id,'work'),body.files.map(x=>x.name),body.diff.digest);
  }
}
function route(req,key,path,f){
  const {store,actor,method}=req,{db}=store;
  const row=edits.change(db,key,f.id);
  const r=run(db,actor,row.id);
  if(path==='/assurance'&&method==='GET'){
    if(actor.member&&!['director','tester','auditor'].includes(role(db,key,actor.member).kind)&&row.member!==actor.member)
      reject(403,'AUDIT','需要对应职责。');
    return row.sealed?matrix(db,row,r):{tests:[],approved:false};
  }
  const action=path.match(/^\/assurance\/(test|audit|director)$/)?.[1];
  if(method!=='POST'||!action)reject(404,'ASSURANCE','没有此验收操作。');
  const actorKind={test:'tester',audit:'auditor',director:'director'}[action];
  independent(db,key,row,actor,actorKind);
  edits.current(row,f.version,['submitted','approved']);
  if(row.sealed.digest!==f.digest)reject(409,'VERSION','请读取本次确切送审版本。');
  working(db,key,actor);edits.activeRow(store,key,actor,row);gate(store,row,r);
  const {s,cfg,v}=edits.verify(store,key,row);
  const fields=[...names,'id','version','digest','reason'];
  const reason=safeText(string(f.reason,1200));
  const status=matrix(db,row,r);
  let payload,decision,criterion=null;
  if(action==='test'){
    object(f,[...fields,'criterion','method','test','expected','transcript','name','outcome']);
    criterion=choice(f.criterion,status.tests.map(x=>x.id));
    payload=testResult(store,row,f,v,s,cfg);decision=payload.decision;
  }else if(action==='audit'){
    object(f,[...fields,'decision','location','coverage','objection']);
    decision=choice(f.decision,['clear','object','unverified']);
    const location=choice(f.location,row.sealed.changed.map(x=>x.name));
    const coverage=safeText(string(f.coverage,3000)),objection=safeText(string(f.objection||'',2400,decision!=='object'));
    if(decision==='clear'&&!status.pass)reject(409,'TESTS_REQUIRED','不能用审计代替测试凭据。');
    if(decision==='clear'&&db.prepare("SELECT 1 FROM external_reviews WHERE change_id=? AND state='running'").get(row.id))
      reject(409,'PENDING_REVIEW','外部审查仍在运行，请等待或取消后检查结果。');
    payload={reason,location,coverage,objection,tests:status.tests,external:status.external,manual:true};
  }else{
    object(f,[...fields,'decision','impact','confirmed','publicChange']);
    decision=choice(f.decision,['approve','reject']);
    if(decision==='approve'){
      if(r.fixture)reject(409,'SIMULATED','替身结果不可提升为正式稳定版。');
      if(!status.pass||!status.clean)reject(409,'PROOF_REQUIRED','需要逐条有效测试和此后独立的无阻断审计。',status);
      ensure(f.confirmed===true);
      if(row.sealed.sensitive.length&&f.publicChange!==true)reject(409,'PUBLIC_REVIEW','接口、规范或依赖变化需单独复核。');
    }
    payload={reason,impact:safeText(string(f.impact,1800)),tests:status.tests,audit:status.audit,
      baseline:row.base.digest,proposed:row.sealed.digest,publicChange:f.publicChange===true,paths:row.sealed.sensitive};
  }
  return store.write(()=>{
    const item=add(db,row,actor,action,decision,payload,criterion);
    if(action==='director'&&decision==='reject'){
      rejectChange(req,r,reason);
      db.prepare("UPDATE reviews SET reviewer=?,decision='rejected',reason=?,at=? WHERE id=?").run(actor.member,reason,Date.now(),r.review_id);
      event(db,row.id,'review',{decision:'rejected',reason});
    }else if(action==='director')edits.log(db,row.id,'approved','独立复核通过，等待用户确认合并。');
    else edits.log(db,row.id,'submitted',action==='test'?'测试已登记，请按本次结果重新核对。':'已登记独立审计，保留原意见。');
    return {...item,version:row.version+1,status:matrix(db,row,r)};
  });
}
module.exports={route,add,gate,matrix,independent,runScript,rejectChange};
