// node layout.cjs [dev-folder] [comma-separated widths]
// Loads the local code under a disposable origin. Synthetic data lives in RAM only.
require('./isolated.cjs');
const path = require('node:path');
const {chromium} = require('playwright-core');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const widths = (process.argv[3] || '320,375,768,1024,1366').split(',').map(Number);
const server = require(path.join(root, 'edge-server.cjs'));

function runMatrix({variant, snapshot}) {
  const failures = [], details = [];
  let screens = 0, checked = 0;
  const text = variant === 'short' ? '复核剖面图' : variant === 'zh'
    ? '完成期末课程设计图的剖面尺寸复核及标注检查并整理交付说明'.repeat(5)
    : 'ProjectPerformanceRegressionReportWithoutWhitespace'.repeat(3);
  const data = demoWorkspace(), project = data.projects[0];
  project.name = text.slice(0,80);
  project.description = text.repeat(4);
  const sample = project.tasks[2];
  for (const [i,t] of project.tasks.entries()) {
    if ([0,2,4,5,8].includes(i)) {
      Object.assign(t, {title: text.slice(0,120), phase: text.slice(0,60), description: text.repeat(4),
        subject: text.slice(0,80), studyType: '考试', drawing: text.slice(0,80), revision: text.slice(0,80),
        review: '校对', moduleName: text.slice(0,80), branch: text.slice(0,80),
        progressLog:[{note:text.repeat(8), recordedAt:new Date().toISOString()}]});
    }
  }
  sample.due = today();
  project.requirements[0].title = project.defects[0].title = text.slice(0,120);
  project.requirements[0].version = text.slice(0,45);
  state = validateWorkspace(data);
  const desc = el => el.localName + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).split(' ').join('.') : '') +
    (el.name ? '[' + el.name + ']' : '') + (el.dataset.action ? '[' + el.dataset.action + ']' : '');
  function scan(name, fn) {
    if (dialog.open) dialog.close();
    fn();
    screens++;
    if (dialog.open) dialog.querySelectorAll('details').forEach(d => d.open=true);
    if (snapshot && name === snapshot) return true;
    const root = dialog.open ? dialog : document.documentElement;
    const issue = (problem, el, value) => failures.push({name, problem, element:desc(el), value});
    const width = root.clientWidth;
    const delta = root.scrollWidth - width;
    if (delta > 1) {
      issue('overflow', root, delta);
      const offset = root.getBoundingClientRect().left;
      const offending = [...root.querySelectorAll('h1,h2,h3,button,span,strong,select,input,textarea,summary,p,small')].filter(el =>
        !el.closest('.jt-viewport,.gantt-scroll,.table-wrap') && el.getBoundingClientRect().right - offset > width + 2);
      details.push({name, offenders:offending.slice(0,5).map(desc)});
    }
    if (name === 'gantt') {
      const label = root.querySelector('.gantt-header .gantt-label');
      if (!label) issue('no scheduled tasks', root, 0);
      else {
        const offset = Math.max(0, ...[...root.querySelectorAll('.gantt-row .gantt-label')].map(el => Math.abs(el.offsetWidth - label.offsetWidth)));
        if (offset > 1) issue('date axis shifted', label, offset);
      }
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.namespaceURI.includes('svg') || !el.clientWidth || el.matches('input,textarea,select,option,script,style')) continue;
      if (el.scrollWidth - el.clientWidth > 2 && !el.matches('.jt-viewport,.gantt-scroll,.table-wrap,.list-summary,.progress-history')) {
        const style = getComputedStyle(el);
        if (style.overflowX === 'auto' || style.overflowX === 'scroll') issue('nested scroll', el, el.scrollWidth - el.clientWidth);
        if (el.matches('button,.button,a,summary') && !el.matches('.text-button,.gantt-bar,.jt-edit') && style.overflowX === 'hidden')
          issue('clipped control', el, el.scrollWidth - el.clientWidth);
      }
    }
    const checks = dialog.open ? 'button,input,textarea,summary,select' :
      '.page-actions button,.top-actions button,.tools-row button,.tools-row select,.jt-controls select,.jt-controls button,.role-group button,.quick-note,.month-heading button,' +
      '.table-wrap tbody tr:first-child button,.table-wrap tbody tr:first-child input,.jt-task button,.gantt-label button,.phase-line,.project-deadline,.focus-name button';
    const visited = new Set();
    for (const el of root.querySelectorAll(checks)) {
      const row = el.closest('.gantt-row');
      const id = desc(el) + (el.matches('button,summary') ? el.innerText.slice(0,20) : '') + (row ? row.querySelector('.text-button')?.innerText.slice(0,20) : '');
      if (visited.has(id) || !el.getClientRects().length || !el.checkVisibility() || el.disabled) continue;
      visited.add(id);
      checked++;
      const frame = root.getBoundingClientRect();
      el.scrollIntoView({block:'center',inline:'nearest'});
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) issue('tiny', el, [r.width,r.height]);
      if (r.right > frame.right + 1 || r.left < frame.left - 1) issue('outside', el, [Math.round(r.left),Math.round(r.right)]);
      const usable = [.5,.25,.75].some(portion => {
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * portion);
        return top && (el === top || el.contains(top));
      });
      if (!usable) issue('obstructed', el, desc(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2) || document.body));
    }
    return false;
  }
  for (const key of ['general','student','cad','code']) {
    currentProject().role = key;
    for (const view of ['overview','role','tasks']) if (scan(key + '-' + view, () => route(view))) return;
    if (scan(key + '-edit', () => {
      showRecord('tasks', sample.id);
      dialog.querySelectorAll('details').forEach(d=>d.open = true);
    })) return;
  }
  const cases = {
    tree:()=>route('tree'), gantt:()=>route('gantt'), agent:()=>route('agent'), requirements:()=>route('requirements'), defects:()=>route('defects'),
    projects:()=>showProjects(), roles:()=>showRoles(), settings:()=>showSettings(), alerts:()=>actions.alerts(),
    day:()=>showDay(today()), progress:()=>showProgress(sample.id), search:()=>{showSearch();refreshSearch(text.slice(0,4));},
    projectNew:()=>showProjectForm(false), projectEdit:()=>showProjectForm(true),
    taskNew:()=>showRecord('tasks'), requirement:()=>showRecord('requirements',currentProject().requirements[0].id),
    defect:()=>showRecord('defects',currentProject().defects[0].id),
    ...Object.fromEntries(['settings','tasks','project','subtasks'].map(mode=>['ai-' + mode,()=>{
      showPlanner(mode, sample.id);
      dialog.querySelectorAll('details').forEach(d=>d.open = true);
    }]))
  };
  for (const [name, fn] of Object.entries(cases)) if (scan(name, fn)) return;
  return {screens, checked, failures, details};
}
(async () => {
  let browser;
  const errors = [], failures = [];
  let screens = 0, checked = 0;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1', resolve));
    browser = await chromium.launch({channel:'msedge',headless:true});
    const base = 'http://127.0.0.1:' + server.address().port;
    const page = await browser.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
    await page.route('**/*',r=>r.request().url().startsWith(base+'/') && r.request().method()==='GET' ? r.continue() : r.abort());
    for (const width of widths) {
      const height = width <= 375 ? 720 : 800;
      await page.setViewportSize({width,height});
      for (const variant of process.env.VARIANT ? [process.env.VARIANT] : ['short','zh','en']) {
        await page.goto(base);
        const result = await page.evaluate(runMatrix,{variant,snapshot:process.env.SNAPSHOT});
        if (!result) {
          if (process.env.FOCUS) await page.locator(process.env.FOCUS).last().evaluate(el=>el.scrollIntoView({block:'center'}));
          process.stdout.write((await page.screenshot()).toString('base64'));
          return;
        }
        screens += result.screens;
        checked += result.checked;
        for (const f of result.failures) failures.push({width,variant,...f});
        if (process.env.DETAIL && result.details.length) console.log(width,variant,result.details);
      }
    }
    console.log({screens,checked,errors,issues:failures.length});
    const groups = new Map();
    for (const f of failures) {
      const key = [f.problem, f.name, f.element].join(' ');
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(f.width + '/' + f.variant + '=' + f.value);
    }
    for (const [key,entries] of groups) console.log(key,entries.join(' '));
    if (failures.length || errors.length) process.exitCode=1;
  } finally {
    if (browser) await browser.close();
    server.close();
    server.closeAllConnections();
  }
})().catch(e=>{console.error(e); process.exitCode = 1;});
