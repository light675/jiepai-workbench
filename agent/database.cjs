'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomUUID,createHash} = require('node:crypto');

const APP_ID = 0x4a505254; // JPRT
const root = fs.realpathSync(path.join(__dirname,'..'));
const migrations = ['001-runtime.sql','002-simulation.sql','003-teams.sql','004-execution.sql','005-cooperation.sql','006-memory.sql','007-engineering.sql','008-hosted.sql','009-nodes.sql','010-automation.sql','011-studio.sql','012-project-import.sql'];
const hash = data=>createHash('sha256').update(data).digest('hex');
const defaultDir = () => process.env.JIEPAI_DATA_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), 'Jiepai','runtime');
const failure = code => Object.assign(Error(code), {runtimeCode:code});
function sqlite() {
  try { return require('node:sqlite').DatabaseSync; }
  catch { throw failure('NO_SQLITE'); }
}
function checkedPath(location) {
  if (!location || !path.isAbsolute(location) || /^\\\\/.test(location)) throw failure('INVALID_DIR');
  const value=path.resolve(location);
  let parent=value;
  while (!fs.existsSync(parent)) {
    if (path.dirname(parent)===parent) throw failure('INVALID_DIR');
    parent=path.dirname(parent);
  }
  const actual = path.resolve(fs.realpathSync(parent),path.relative(parent,value));
  const relative=path.relative(root,actual);
  if (path.relative(value,actual)!=='' || actual===path.parse(actual).root ||
      (!path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep))) throw failure('INVALID_DIR');
  return actual;
}
function noLink(file) {
  const st=fs.lstatSync(file,{throwIfNoEntry:false});
  if (st && (!st.isFile() || st.isSymbolicLink() || st.nlink!==1)) throw failure('INVALID_DIR');
}
function transaction(db,operation) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out=operation();
    if (out && typeof out.then==='function') throw failure('ASYNC_TRANSACTION');
    db.exec('COMMIT');
    return out;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
function schema(db) {
  return JSON.stringify(db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all());
}
function migrationSQL(name) {
  const read=file=>fs.readFileSync(path.join(__dirname,'migrations',file),'utf8');
  return read(name)+(name==='011-studio.sql'?'\n'+read('011-crew.sql'):'');
}
function check(db,list=migrations,allowNew=false) {
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;');
  const version=db.prepare('PRAGMA user_version').get().user_version;
  const appId=db.prepare('PRAGMA application_id').get().application_id;
  if (version>list.length) throw failure('NEWER_SCHEMA');
  if (!(version===0 && appId===0 && allowNew) && (version<1 || appId!==APP_ID)) throw failure('FOREIGN_DB');
  if (db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok' || db.prepare('PRAGMA foreign_key_check').get()) throw failure('CORRUPT');
  const Database=sqlite(), ref=new Database(':memory:');
  try {
    for(const name of list.slice(0,version)) ref.exec(migrationSQL(name));
    if(schema(ref)!==schema(db)) throw failure('SCHEMA_MISMATCH');
  } finally { ref.close(); }
  return version;
}
function inspect(file,list=migrations) {
  noLink(file);
  const Database=sqlite(), db=new Database(file,{readOnly:true});
  try { return check(db,list); } finally { db.close(); }
}
function backup(db,dir,label='manual',list=migrations) {
  const folder=checkedPath(path.join(dir,'backups'));
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const file=path.join(folder,label+'-'+Date.now()+'-'+randomUUID()+'.sqlite');
  db.prepare('VACUUM INTO ?').run(file);
  inspect(file,list);
  const sha256=hash(fs.readFileSync(file));
  fs.writeFileSync(file+'.sha256',sha256+'\n',{flag:'wx',mode:0o600});
  return {file,sha256};
}
function verifyBackup(file) {
  noLink(file);
  noLink(file+'.sha256');
  if (hash(fs.readFileSync(file))!==fs.readFileSync(file+'.sha256','utf8').trim()) throw failure('BAD_BACKUP');
  return inspect(file);
}
function restore(file,newDirectory) {
  const version=verifyBackup(file);
  const target=checkedPath(newDirectory);
  if (fs.existsSync(target)) throw failure('EXISTING_DIR');
  fs.mkdirSync(target,{mode:0o700});
  const dest=path.join(target,'runtime.sqlite');
  fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);
  if (hash(fs.readFileSync(dest))!==fs.readFileSync(file+'.sha256','utf8').trim() || inspect(dest)!==version) throw failure('BAD_BACKUP');
  return {file:dest,version};
}
function recoverFirstInstall(file,Database,list) {
  const info=fs.lstatSync(file,{throwIfNoEntry:false,bigint:true});
  if(!info || !info.isFile() || info.nlink!==2n)return;
  // Between the exclusive link and unlink a power loss can leave these two names for the same inode.
  // Only complete the operation for an exact staging name and a verified Jiepai database.
  const folder=path.dirname(file);
  for(const name of fs.readdirSync(folder)) {
    if(!/^initial-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.sqlite$/.test(name))continue;
    const staged=path.join(folder,name);
    const other=fs.lstatSync(staged,{bigint:true});
    if(!other.isFile() || !info.ino || other.dev!==info.dev || other.ino!==info.ino)continue;
    const ref=new Database(file,{readOnly:true});
    try {check(ref,list);} finally {ref.close();}
    fs.unlinkSync(staged);
    break;
  }
}
function openDatabase({dir=defaultDir(),list=migrations,driver=sqlite,beforeCommit,afterLink,upgrade=true}={}) {
  const Database=driver();
  const folder=checkedPath(dir);
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const file=path.join(folder,'runtime.sqlite');
  const lockfile=path.join(folder,'owner.sqlite');
  for (const base of [file,lockfile]) for (const suffix of ['-wal','-shm','-journal']) noLink(base+suffix);
  noLink(lockfile);
  let db,guard,preMigration,version;
  function close() {
    try { db?.close(); } finally { db=null; guard?.close(); guard=null; }
  }
  try {
    // Separate local owner lock, automatically released by the OS on abnormal termination.
    guard=new Database(lockfile);
    try { guard.exec('BEGIN IMMEDIATE'); } catch { throw failure('IN_USE'); }
    recoverFirstInstall(file,Database,list);
    noLink(file);
    const fresh=!fs.existsSync(file);
    if(fresh && !upgrade) throw failure('MISSING_DB');
    if (!fresh && fs.statSync(file).size===0) throw failure('CORRUPT');
    const staging=fresh?path.join(folder,'initial-'+randomUUID()+'.sqlite'):file;
    db=new Database(staging);
    version=check(db,list,fresh);
    if (version<list.length && upgrade) {
      if (!fresh) preMigration=backup(db,folder,'before-v'+(version+1),list);
      transaction(db,()=>{
        for (let n=version;n<list.length;n++) {
          db.exec(migrationSQL(list[n]));
          db.exec('PRAGMA application_id='+APP_ID+'; PRAGMA user_version='+(n+1));
          beforeCommit?.(n+1);
        }
        version=check(db,list);
      });
    }
    if (fresh) {
      db.close();
      db=null;
      fs.linkSync(staging,file);
      afterLink?.();
      fs.unlinkSync(staging);
      db=new Database(file);
      check(db,list);
    }
    db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL;');
    return {db,folder,file,version,preMigration,close,verify:()=>check(db,list),
      backup:()=>backup(db,folder,'manual',list),write:fn=>transaction(db,fn)};
  } catch (error) {
    close();
    if (error.runtimeCode) throw error;
    if ([11,26].includes(error.errcode)) throw failure('CORRUPT');
    throw error;
  }
}
module.exports={openDatabase,defaultDir,restore,inspect,verifyBackup,hash,failure,migrations,checkedPath};
