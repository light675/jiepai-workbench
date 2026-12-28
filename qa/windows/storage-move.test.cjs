'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {hash,migrations,openDatabase,restore}=require('../../agent/database.cjs');
const fence=require('../../agent/recovery-fence.cjs');
const notices=require('../../agent/notifications.cjs');
const {moveOffline}=require('../../ops/local/relocate.cjs');

const main=path.join('Desktop','Main','Service');
const profile=path.join('Desktop','Main','WebView','模拟数据');
function sandbox(t){
  const parent=fs.realpathSync.native(os.tmpdir());
  const base=fs.mkdtempSync(path.join(parent,'jiepai-move-'));
  t.after(()=>{
    assert.equal(path.dirname(base),parent);
    assert.match(path.basename(base),/^jiepai-move-[\w-]{6}$/);
    assert.equal(fs.realpathSync.native(base),base);
    fs.rmSync(base,{recursive:true,maxRetries:5});
  });
  const home=path.join(base,'本地 测试'),source=path.join(home,'Jiepai');
  const retired=source+'.retired-'+randomUUID().replaceAll('-','');
  const target=path.join(base,'迁移 测试');
  fs.mkdirSync(target);
  fs.mkdirSync(path.join(source,path.dirname(profile)),{recursive:true});
  fs.writeFileSync(path.join(source,profile),'模拟普通项目');
  return {home,source,retired,target,base};
}
function usingStore(dir,version,fn){
  const store=openDatabase({dir,list:migrations.slice(0,version)});
  try{
    store.notices=notices.create(store,{JIEPAI_NOTICES:'0'});
    const restored=fence.apply(store);
    assert.equal(store.verify(),version);
    return fn(store,restored);
  }finally{store.notices?.close();store.close();}
}
function initialize(dir,version,state='paused'){
  usingStore(dir,version,({db},restored)=>{
    assert.equal(restored,false);
    db.prepare("INSERT INTO execution_grants VALUES('grant','scope','owner',?,?,1,?,NULL)")
      .run(hash('fixture'),hash('policy'),Date.now()+60000);
    if(version>=11){
      db.exec("INSERT INTO crew_projects VALUES('scope','owner','origin','{}','continuous',1,0,1)");
      db.exec("INSERT INTO crew_receipts VALUES('scope','work/grant/fixture',1)");
      db.prepare('INSERT INTO crew_jobs(id,scope,root,message,channel,member,task_id,depth,fingerprint,directive,revision,state,created) '+
        "VALUES('job','scope','root','message','group','lead','task',0,'unique','continuous',1,?,1)").run(state);
    }
  });
  return fs.readFileSync(path.join(dir,'service.identity'),'utf8');
}
function retire(paths){
  fs.renameSync(paths.source,paths.retired);
}
const grant=db=>db.prepare("SELECT disabled_at FROM execution_grants WHERE id='grant'").get().disabled_at;
const fingerprint=db=>db.prepare('SELECT fingerprint FROM service_identity WHERE single=1').get().fingerprint;

for(const version of [12,10])test('v'+version+' 离线迁移保留原始身份文件、授权和桌面资料，普通恢复仍隔离',t=>{
  const p=sandbox(t);
  const old=path.join(p.source,main),dest=path.join(p.target,main);
  const identity=initialize(old,version);
  const before=hash(fs.readFileSync(path.join(old,'runtime.sqlite')));
  retire(p);
  const result=moveOffline(p);
  assert.equal(result.integrity,true);
  assert.equal(result.stores,1);
  assert.equal(fs.existsSync(p.source),false);
  assert.equal(hash(fs.readFileSync(path.join(p.retired,main,'runtime.sqlite'))),before);
  assert.equal(fs.readFileSync(path.join(p.target,'.jiepai-root'),'utf8'),hash(p.home.toUpperCase()).slice(0,24).toUpperCase());
  assert.equal(fs.readFileSync(path.join(p.target,profile),'utf8'),'模拟普通项目');
  assert.equal(fs.readFileSync(path.join(dest,'service.identity'),'utf8'),identity);
  const backup=usingStore(dest,version,(store,restored)=>{
    assert.equal(restored,false);
    assert.equal(fingerprint(store.db),hash(dest+'\n'+identity));
    assert.equal(grant(store.db),null);
    if(version>=11){
      assert.equal(store.db.prepare('SELECT state FROM crew_jobs').get().state,'paused');
      assert.equal(store.db.prepare('SELECT id FROM crew_receipts').get().id,'work/grant/fixture');
    }
    return store.backup();
  });
  const copy=path.join(p.base,'原样副本'),recovered=path.join(p.base,'备份恢复');
  fs.cpSync(dest,copy,{recursive:true});
  restore(backup.file,recovered);
  for(const dir of [copy,recovered]){
    usingStore(dir,version,({db},restored)=>{
      assert.equal(restored,true);
      assert.ok(grant(db)>0);
    });
  }
  usingStore(dest,version,({db},restored)=>{
    assert.equal(restored,false);
    assert.equal(grant(db),null);
  });
});

test('四个入口同迁，任一旧库被占用均不复制，释放后可重试',t=>{
  const p=sandbox(t);
  const locations=[main,path.join('Desktop','Demo','Service'),'Agent-17642','Demo-17643'];
  for(const rel of locations)initialize(path.join(p.source,rel),rel.startsWith('Desktop')?12:10);
  retire(p);
  const lock=new DatabaseSync(path.join(p.retired,'Demo-17643','owner.sqlite'));
  try{
    lock.exec('BEGIN IMMEDIATE');
    assert.throws(()=>moveOffline(p),/locked|IN_USE|占用|使用中/i);
    assert.deepEqual(fs.readdirSync(p.target),[]);
  }finally{lock.close();}
  assert.equal(moveOffline(p).stores,4);
  for(const rel of locations)usingStore(path.join(p.target,rel),rel.startsWith('Desktop')?12:10,({db},restored)=>{
    assert.equal(restored,false);
    assert.equal(grant(db),null);
  });
});

test('旧数据目录仍在使用或已被重建时拒绝迁移',t=>{
  const p=sandbox(t);
  initialize(path.join(p.source,main),12);
  fs.mkdirSync(p.retired);
  assert.throws(()=>moveOffline(p),/退役/);
  assert.deepEqual(fs.readdirSync(p.target),[]);
});
test('主控身份文件与数据库不符时拒绝迁移',t=>{
  const p=sandbox(t);
  initialize(path.join(p.source,main),12);
  retire(p);
  fs.writeFileSync(path.join(p.retired,main,'service.identity'),randomUUID());
  assert.throws(()=>moveOffline(p),/身份/);
  assert.deepEqual(fs.readdirSync(p.target),[]);
});
test('退役副本不能派生第二个可执行的主控',t=>{
  const p=sandbox(t);
  initialize(path.join(p.source,main),12);
  retire(p);
  moveOffline(p);
  const other=path.join(p.base,'second');
  fs.mkdirSync(other);
  assert.throws(()=>moveOffline({...p,target:other}),/已迁出/);
  assert.deepEqual(fs.readdirSync(other),[]);
});
test('目标有原文件时拒绝迁移，不覆盖已有数据',t=>{
  const p=sandbox(t);
  initialize(path.join(p.source,main),12);
  retire(p);
  fs.writeFileSync(path.join(p.target,'保留'),'原内容');
  assert.throws(()=>moveOffline(p),/目标/);
  assert.deepEqual(fs.readdirSync(p.target),['保留']);
  assert.equal(fs.readFileSync(path.join(p.target,'保留'),'utf8'),'原内容');
});
for(const state of ['queued','running','waiting','stopping'])test('团队任务 '+state+' 时拒绝离线迁移',t=>{
  const p=sandbox(t);
  initialize(path.join(p.source,main),12,state);
  retire(p);
  assert.throws(()=>moveOffline(p),/工作|任务/);
  assert.deepEqual(fs.readdirSync(p.target),[]);
});
