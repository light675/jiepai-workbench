'use strict';
const {openDatabase,restore,verifyBackup,inspect}=require('./database.cjs');
const [command,from,to]=process.argv.slice(2);
let store;
try {
  let result;
  switch(command) {
    case 'backup':
      if (!from || !require('node:fs').existsSync(require('node:path').join(from,'runtime.sqlite'))) throw Error('源运行库不存在');
      store=openDatabase({dir:from,upgrade:false});
      result=store.backup();
      break;
    case 'verify': result={version:verifyBackup(from),checked:true}; break;
    case 'check': result={version:inspect(from),checked:true}; break;
    case 'restore': result=restore(from,to); break;
    default: throw Error('需要 backup <数据目录>、check <数据库文件>、verify <备份文件> 或 restore <备份文件> <不存在的新目录>。');
  }
  console.log(JSON.stringify(result));
} catch(error) {
  console.error(error.runtimeCode || error.code || error.message);
  process.exitCode=1;
} finally { store?.close(); }
