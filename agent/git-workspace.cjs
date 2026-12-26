'use strict';
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {reject,ensure,uuid}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {folder,inside,regular}=require('./workbox.cjs');
const {check,entry,read,plain,place,writeExclusive,dir}=require('./engineering-files.cjs');

const nullFile=process.platform==='win32'?'NUL':'/dev/null';
const objectId=v=>{check(/^(?:[\da-f]{40}|[\da-f]{64})$/.test(v),'未取得有效的 Git 对象编号。');return v;};
function environment(cfg,home){
  const env={};
  for(const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT','TEMP','TMP','TMPDIR','SystemDrive'])
    if(process.env[key])env[key]=process.env[key];
  env.PATH=[path.dirname(cfg.git.path),...(process.platform==='win32'?[path.join(env.SystemRoot,'System32')]:['/usr/bin','/bin'])].join(path.delimiter);
  return {...env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:nullFile,GIT_ATTR_NOSYSTEM:'1',GIT_OPTIONAL_LOCKS:'0',
    GIT_TERMINAL_PROMPT:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1',GIT_LFS_SKIP_SMUDGE:'1',
    GIT_AUTHOR_NAME:'Jiepai',GIT_AUTHOR_EMAIL:'workbench@localhost.invalid',GIT_COMMITTER_NAME:'Jiepai',GIT_COMMITTER_EMAIL:'workbench@localhost.invalid',
    LC_ALL:'C',LANG:'C',CI:'1',NO_COLOR:'1',NO_UPDATE_NOTIFIER:'1',
    ...home?{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home}:{}};
}
function git(cfg,root,args,opts={}){
  const argv=['--no-pager','--no-optional-locks','--literal-pathspecs','-c','core.hooksPath='+nullFile,
    '-c','core.fsmonitor=false','-c','core.untrackedcache=false','-c','core.autocrlf=false','-c','core.safecrlf=false',
    '-c','core.attributesFile='+nullFile,'-c','maintenance.auto=false','-c','gc.auto=0','-c','commit.gpgSign=false',
    '-c','core.quotePath=false','-c','diff.external=','-c','submodule.recurse=false','-c','protocol.allow=never',...args];
  const result=spawnSync(cfg.git.path,argv,{cwd:folder(root),windowsHide:true,shell:false,timeout:20000,
    maxBuffer:12*1024*1024,input:opts.input||undefined,env:environment(cfg,opts.home),encoding:'buffer'});
  if(result.error||result.status!==0){
    if(opts.allowExit1&&!result.error&&result.status===1)return '';
    reject(409,'GIT_FAILED','Git 操作未完成，请核对分支、工作区、工具版本和占用。',{operation:args[0],status:result.status});
  }
  if(opts.bytes)return result.stdout;
  const output=result.stdout.toString('utf8');
  return opts.raw?output:output.trim();
}
function inspectRepo(cfg,root){
  const dot=path.join(root,'.git');
  const stat=entry(dot);
  if(!stat||!stat.isDirectory()||stat.isSymbolicLink())
    reject(409,'REPOSITORY','需绑定普通 Git 仓库的顶层，不允许链接或嵌套指向其他仓库。');
  folder(dot);
  for(const part of ['objects','refs'])folder(path.join(dot,part));
  for(const part of ['config','HEAD','index','packed-refs']){
    const file=path.join(dot,part);if(entry(file))regular(file);
  }
  for(const name of ['index.lock','HEAD.lock','MERGE_HEAD','REVERT_HEAD','CHERRY_PICK_HEAD','rebase-merge','rebase-apply',
    'BISECT_START','objects/info/alternates','commondir'])if(entry(path.join(dot,name)))
    reject(409,'GIT_BUSY','仓库存在锁、正在进行的 Git 操作或共享对象库，请先核对。');
  const settings=git(cfg,root,['config','--no-includes','--local','--name-only','--list']).split('\n');
  if(settings.some(x=>/^(?:include(?:if)?\.|filter\.|core\.(?:worktree|alternateRefsCommand)|extensions\.(?:partialclone|worktreeconfig)|remote\..*\.promisor|diff\..*\.(?:command|textconv))/i.test(x)))
    reject(409,'GIT_SETTINGS','此仓库存在外部过滤器、外置工作区或需额外审查的 Git 配置。');
  if(path.relative(root,git(cfg,root,['rev-parse','--show-toplevel']))!=='')reject(409,'GIT_ROOT','未处于仓库根目录。');
}
function head(cfg,root){
  const branch=git(cfg,root,['symbolic-ref','--quiet','HEAD'],{allowExit1:true});
  ensure(branch.startsWith('refs/heads/'),'当前仓库处于分离状态，需先切回分支。');
  return {branch,commit:objectId(git(cfg,root,['rev-parse','--verify','HEAD^{commit}']))};
}
function probe(cfg,s){
  if(s.kind==='snapshot')return null;
  inspectRepo(cfg,s.root);
  const ref=head(cfg,s.root),dirty=[],ignored=[];
  const changes=git(cfg,s.root,['status','--porcelain=v1','--no-renames','--ignored=matching','--untracked-files=all','--ignore-submodules=all','-z'],{raw:true});
  for(const line of changes.split('\0').filter(Boolean)){
    if(line.startsWith('!! '))ignored.push(line.slice(3));
    else dirty.push({name:line.slice(3),status:line.slice(0,2)});
  }
  const tracked=git(cfg,s.root,['ls-files','-s','-z','--',...s.files],{raw:true}).split('\0').filter(Boolean).map(line=>{
    const match=line.match(/^(\d+) ([0-9a-f]+) 0\t(.+)$/);
    check(match&&s.files.includes(match[3])&&['100644','100755'].includes(match[1]),'不支持冲突索引、子模块或链接文件。');
    return {mode:match[1],id:match[2],name:match[3]};
  });
  check(!tracked.some(x=>s.assets.includes(x.name)),'混合工程的资料应在 Git 跟踪范围外，请先明确文件归属。');
  check(!s.code.some(name=>ignored.some(x=>name===x||x.endsWith('/')&&name.startsWith(x))),'代码清单含 Git 忽略项，不会强制加入。');
  const allowed=dirty.filter(x=>s.files.includes(x.name));
  return {...ref,tracked,dirty:allowed,dirtyCount:dirty.length,ignoredCount:ignored.length,
    // Never expose arbitrary file names or uncommitted content to a member or model.
    outsideCount:dirty.length-allowed.length,ignored:ignored.filter(n=>s.files.includes(n))};
}
function assertBase(cfg,s,base){
  if(!base.git)return;
  const cur=probe(cfg,s);
  if(cur.branch!==base.git.branch||cur.commit!==base.git.commit)
    reject(409,'HEAD_CHANGED','目标分支或提交已前移，请保留副本并在新基准重新核验。');
  check(stable(cur.tracked)===stable(base.git.tracked),'索引中的授权文件已变化。');
}
// Git can prune unreferenced staged blobs after an index update. Keep independent bytes,
// even when the on-disk file, the index and HEAD each have different content.
function protectIndex(cfg,s,row,box,create=false){
  const ref=row.base.git;
  if(!ref)return [];
  const staged=ref.tracked.filter(f=>row.paths.includes(f.name)&&ref.dirty.some(d=>d.name===f.name&&/^[AMT]/.test(d.status)));
  if(!staged.length)return [];
  const base=dir(box,'staged',create);
  for(const f of staged){
    if(create){
      const value=git(cfg,s.root,['cat-file','blob',objectId(f.id)],{bytes:true});
      check(value.length<=4*1024*1024,'暂存版本过大，请先手工保护。');
      plain(value);
      writeExclusive(place(base,f.name,true),put=>put(value));
    }
    const saved=read(base,f.name,4*1024*1024);
    check(saved!==null&&git(cfg,s.root,['hash-object','--stdin'],{input:saved})===f.id,'用户暂存版本保护副本丢失或已更改。');
  }
  return staged;
}
function init(cfg,s){
  ensure(!entry(path.join(s.root,'.git')));
  git(cfg,s.root,['init','--template=','--initial-branch=main','.']);
  const tree=objectId(git(cfg,s.root,['mktree'],{input:Buffer.alloc(0)}));
  const first=objectId(git(cfg,s.root,['commit-tree',tree,'-m','建立空工程基线']));
  git(cfg,s.root,['update-ref','refs/heads/main',first,'0'.repeat(first.length)]);
  git(cfg,s.root,['read-tree',first]);
}
function verifyWorktree(cfg,s,dir,branch){
  folder(dir);
  regular(path.join(dir,'.git'));
  const info=git(cfg,dir,['rev-parse','--path-format=absolute','--git-common-dir']);
  check(path.relative(path.join(s.root,'.git'),path.resolve(info))===''&&head(cfg,dir).branch==='refs/heads/'+branch,'工作区归属或分支不匹配。');
}
function create(cfg,s,work,id,base){
  const branch='jiepai/'+uuid(id);
  check(!entry(work));assertBase(cfg,s,base);
  git(cfg,s.root,['worktree','add','--no-checkout','-b',branch,work,objectId(base.git.commit)]);
  verifyWorktree(cfg,s,work,branch);
  git(cfg,work,['read-tree',base.git.commit]);
  const omitted=git(cfg,work,['ls-files','-z'],{raw:true}).split('\0').filter(x=>x&&!s.code.includes(x));
  if(omitted.length)git(cfg,work,['update-index','--skip-worktree','-z','--stdin'],{input:Buffer.from(omitted.join('\0')+'\0')});
  return branch;
}
function writeIndex(cfg,root,items){
  if(!items.length)return;
  const data=items.map(x=>x.mode+' '+x.id+'\t'+x.name+'\0').join('');
  git(cfg,root,['update-index','-z','--index-info'],{input:Buffer.from(data)});
}
function indexEntries(cfg,s,dir,changed,base){
  return changed.filter(n=>s.code.includes(n)).map(name=>{
    const content=read(dir,name,4*1024*1024);
    const prior=base.git.tracked.find(x=>x.name===name);
    if(content===null)return {name,mode:'0',id:'0'.repeat(base.git.commit.length)};
    const id=objectId(git(cfg,s.root,['hash-object','-w','--stdin'],{input:content}));
    return {name,mode:prior?.mode||'100644',id};
  });
}
function commit(cfg,s,work,branch,base,names,from=work){
  verifyWorktree(cfg,s,work,branch);
  const parent=objectId(base.git.commit);
  check(head(cfg,work).commit===parent,'隔离分支已被其他操作更改。');
  git(cfg,work,['read-tree',parent]);
  const entries=indexEntries(cfg,s,from,names,base);
  writeIndex(cfg,work,entries);
  const tree=objectId(git(cfg,work,['write-tree']));
  let revision=parent;
  if(tree!==git(cfg,work,['rev-parse',parent+'^{tree}'])){
    revision=objectId(git(cfg,work,['commit-tree',tree,'-p',parent,'-m','节拍审查候选 '+branch]));
    git(cfg,work,['update-ref','refs/heads/'+branch,revision,parent]);
    const diff=git(cfg,s.root,['diff-tree','--no-commit-id','--name-only','-r','-z',parent,revision],{raw:true}).split('\0').filter(Boolean);
    check(diff.every(name=>names.includes(name)&&s.code.includes(name)),'提交包含清单外改动。');
  }
  return {revision,entries,tree};
}
function assertCandidate(cfg,s,branch,expected){
  inspectRepo(cfg,s.root);
  const actual=git(cfg,s.root,['rev-parse','--verify','refs/heads/'+branch+'^{commit}']);
  check(actual===expected.revision,'隔离分支已更改或丢失。');
  check(git(cfg,s.root,['rev-parse',actual+'^{tree}'])===expected.tree,'候选树不一致。');
}
function fastForward(cfg,s,base,change){
  assertBase(cfg,s,base);
  const ref=head(cfg,s.root);
  check(ref.branch===base.git.branch&&ref.commit===base.git.commit,'分支在写入过程中前移，停止提交。');
  if(change.revision!==ref.commit){
    check(git(cfg,s.root,['rev-parse',change.revision+'^'])===ref.commit,'不能直接并入该提交。');
    git(cfg,s.root,['update-ref',ref.branch,objectId(change.revision),ref.commit]);
  }
  writeIndex(cfg,s.root,change.entries);
  check(head(cfg,s.root).commit===change.revision,'交付后分支验证失败。');
}
module.exports={environment,git,init,head,probe,assertBase,create,verifyWorktree,commit,assertCandidate,fastForward,writeIndex,objectId,protectIndex};
