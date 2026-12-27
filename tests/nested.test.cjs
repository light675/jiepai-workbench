const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function setup() {
  const read = name => fs.readFileSync(path.join(__dirname,'../dist',name+'.js'),'utf8');
  const stub = {addEventListener(){}, querySelectorAll:()=>[], focus(){}};
  const ctx = vm.createContext({
    window:stub, document:{querySelector:()=>stub}, CSS:{escape:String},
    localStorage:{getItem:()=>null}
  });
  for (const file of ['data','project-access','roles','tree']) vm.runInContext(read(file),ctx);
  const app = read('app');
  vm.runInContext(app.slice(0,app.indexOf("document.addEventListener('click'")),ctx);
  const tasks = [['root','',1],['branch','root',4],['leaf','branch',8],
    ['sibling','root',3],['other','',2]].map(([id,parent,number])=>({
    id,parent,number,title:id,status:id==='leaf'?'done':'todo',
    priority:id==='sibling'?'P0':'P2',progressLog:[],due:''
  }));
  ctx.project = {id:'p',role:'general',tasks};
  vm.runInContext("state={selected:'p',projects:[project]}; view='tasks'; filters.order='recent'",ctx);
  const run = code=>vm.runInContext(code,ctx);
  return {run,ids:()=>run("listModel(project,view).rows.map(t=>t.id).join(',')"),
    html:()=>run('listTable(project,view)')};
}

test('flat numbering and sibling sorting',()=>{
  const {run,ids,html}=setup();
  assert.equal(ids(),'leaf,branch,sibling,other,root');
  run("filters.layout='nested'");
  assert.equal(ids(),'other,root,branch,leaf,sibling');
  assert.match(html(),/T-08/);
  run("filters.order='priority'");
  assert.equal(ids(),'other,root,sibling,branch,leaf');
});

test('nested folds survive searches and matching children remain visible',()=>{
  const {run,ids,html}=setup();
  run("filters.layout='nested'; actions['fold-task']({id:'branch'}); actions['fold-task']({id:'root'})");
  assert.equal(ids(),'other,root');
  assert.match(html(),/aria-expanded="false"/);
  run("filters.query='T-08'");
  assert.equal(ids(),'leaf');
  assert.match(html(),/属于 branch/);
  run("filters.query=''; filters.taskFilter='child'");
  assert.equal(ids(),'branch,leaf,sibling');
  run("filters.status='done'");
  assert.equal(ids(),'leaf');
  run("filters.status=filters.taskFilter=''; actions['fold-task']({id:'root'})");
  assert.equal(ids(),'other,root,branch,sibling');
});
