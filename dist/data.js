const STORAGE_KEY = 'jiepai-workspace-v1';
// Resolve appearance before the first paint. Personal preferences stay outside workspace backups.
const APPEARANCE_KEY = 'jiepai-appearance-v1';
const COLOR_NAMES = {red:'红',orange:'橙',yellow:'黄',green:'绿',cyan:'青',blue:'蓝',purple:'紫'};
const MODE_NAMES = {light:'日间模式',dark:'夜间模式',system:'跟随系统'};
const systemTheme = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
function readAppearance() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(APPEARANCE_KEY)); } catch { /* Use defaults. */ }
  return {
    mode: typeof saved?.mode === 'string' && Object.hasOwn(MODE_NAMES,saved.mode) ? saved.mode : 'light',
    accent: typeof saved?.accent === 'string' && Object.hasOwn(COLOR_NAMES,saved.accent) ? saved.accent : 'green'
  };
}
let appearance = readAppearance();
function applyAppearance() {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  const {mode,accent} = appearance;
  root.dataset.theme = mode === 'system' ? (systemTheme?.matches ? 'dark' : 'light') : mode;
  root.dataset.accent = accent;
}
applyAppearance();
const DAY = 86400000;
const shanghaiCalendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
const today = () => shanghaiCalendar.format(new Date());
const dayNumber = date => Date.parse(`${date}T00:00:00Z`) / DAY;
const dateOf = day => new Date(day * DAY).toISOString().slice(0, 10);
const shift = (date, days) => dateOf(dayNumber(date) + days);
const relative = days => shift(today(), days);
const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const RECORD_STATUS = {
  todo: ['未完成', 'violet'], done: ['已完成', 'mint']
};
const PREVIOUS_STATUSES = {
  tasks: ['todo', 'active', 'review', 'done', 'paused'],
  requirements: ['pool', 'review', 'planned', 'active', 'done', 'rejected'],
  defects: ['open', 'active', 'verify', 'done', 'reopened']
};
const PRIORITIES = { P0: ['P0 · 紧急', 'rose'], P1: ['P1 · 高', 'amber'], P2: ['P2 · 普通', 'violet'], P3: ['P3 · 低', 'gray'] };
const SEVERITIES = { critical: ['致命', 'rose'], major: ['严重', 'amber'], normal: ['一般', 'violet'], minor: ['轻微', 'blue'] };
const KINDS = {
  tasks: { title: '计划管理', single: '任务', id: 'T', icon: 'tasks', statuses: RECORD_STATUS },
  requirements: { title: '需求管理', single: '需求', id: 'R', icon: 'layers', statuses: RECORD_STATUS },
  defects: { title: '缺陷管理', single: '缺陷', id: 'D', icon: 'bug', statuses: RECORD_STATUS }
};
const STARTER = [
  ['梳理需求与验收标准', '产品设计', 0, 3], ['搭建基础界面与数据模型', '开发实现', 4, 6], ['验证核心流程并整理发布说明', '测试发布', 10, 4]
];

function makeProject(name, description, useTemplate = false, {start = today(), due = '', role = 'general'} = {}) {
  const project = { id: uid(), name, description, start, due, role, tasks: [], requirements: [], defects: [] };
  if (useTemplate) {
    const first = start || (due && due < today() ? due : today());
    const last = due || '9999-12-31';
    const span = Math.min(14, Math.max(0, dayNumber(last) - dayNumber(first)));
    const schedule = offset => shift(first, Math.round(offset * span / 14));
    project.tasks = STARTER.map(([title, phase, offset, duration], index) => ({
      id: uid(), number: index + 1, title, phase, priority: 'P2', status: 'todo',
      start: schedule(offset), due: schedule(offset + duration), progressLog: [],
      parent: '', dependency: '', milestone: false, description: '', completedOn: ''
    }));
    project.tasks.slice(1).forEach((task, index) => { task.dependency = project.tasks[index].id; });
  }
  return project;
}

function demoWorkspace() {
  const project = { id: 'atlas', name: 'Atlas 产品迭代', description: 'Web 端 v1.2 · 工作台首页与核心流程优化', tasks: [], requirements: [], defects: [] };
  const taskRows = [
    ['核对权限与空状态', 'review', 'P1', -6, -2, '测试发布'],
    ['完成登录与注册联调', 'active', 'P1', -4, 0, '开发实现'],
    ['首页数据看板交互', 'active', 'P1', -3, 2, '开发实现'],
    ['迭代发布前冒烟测试', 'todo', 'P1', 4, 7, '测试发布'],
    ['移动端导航适配', 'active', 'P2', -1, 5, '开发实现'],
    ['编写部署与回滚说明', 'todo', 'P2', 3, 8, '测试发布'],
    ['设定首屏加载性能基线', 'paused', 'P2', -3, 10, '开发实现'],
    ['v1.2 正式发布', 'todo', 'P0', 10, 10, '测试发布'],
    ['完成首页线框图', 'done', 'P1', -16, -13, '产品设计'],
    ['确认迭代范围', 'done', 'P0', -15, -14, '产品设计'],
    ['整理用户反馈', 'done', 'P2', -13, -11, '产品设计'],
    ['建立页面组件库', 'done', 'P1', -11, -9, '产品设计'],
    ['补齐导航跳转规则', 'done', 'P2', -10, -8, '开发实现'],
    ['定义仪表盘指标口径', 'done', 'P1', -8, -6, '产品设计'],
    ['准备接口数据契约', 'done', 'P1', -8, -5, '开发实现'],
    ['建立测试数据集', 'done', 'P2', -7, -5, '测试发布'],
    ['接入错误状态提示', 'done', 'P2', -6, -3, '开发实现'],
    ['校验导出数据格式', 'done', 'P2', -3, -1, '测试发布']
  ];
  project.tasks = taskRows.map(([title, status, priority, start, due, phase], i) => ({
    id: `atlas-t${i + 1}`, number: i + 1, title, status, priority, start: relative(start), due: relative(due),
    progressLog: [], phase, description: '', parent: '', dependency: '', milestone: i === 7,
    completedOn: status === 'done' ? relative(due) : ''
  }));
  project.tasks[3].dependency = 'atlas-t3';
  project.tasks[7].dependency = 'atlas-t4';
  project.tasks[4].parent = 'atlas-t3';
  project.requirements = [
    ['统一首页的任务视图', 'active', 'P1', 'v1.2', 'atlas-t3'], ['新增关键节点提醒', 'review', 'P1', 'v1.3', ''],
    ['表格支持快速筛选', 'planned', 'P2', 'v1.2', ''], ['工作台移动端体验', 'active', 'P2', 'v1.2', 'atlas-t5'],
    ['导出项目数据备份', 'done', 'P1', 'v1.2', 'atlas-t18'], ['统一状态提示文案', 'done', 'P2', 'v1.2', 'atlas-t17'],
    ['支持任务批量操作', 'pool', 'P2', '', ''], ['支持自定义标签', 'pool', 'P3', '', '']
  ].map(([title, status, priority, version, task], i) => ({id: `atlas-r${i+1}`, number:i+1,title,status,priority,version,task,due:'',description:''}));
  project.defects = [
    ['会话失效后无法重新登录', 'active', 'critical', -1, 'atlas-t2'], ['任务状态切换后列表未刷新', 'open', 'major', 3, 'atlas-t3'],
    ['小屏幕筛选面板超出视口', 'verify', 'normal', 2, 'atlas-t5'], ['历史记录排序偶尔异常', 'reopened', 'normal', 5, ''],
    ['空看板占位提示缺失', 'done', 'minor', -4, ''], ['导出按钮加载状态缺失', 'done', 'minor', -2, 'atlas-t18']
  ].map(([title, status, severity, due, task], i) => ({id:`atlas-d${i+1}`,number:i+1,title,status,severity,due:relative(due),task,description:''}));
  return validateWorkspace({ version: 2, selected: project.id, projects: [project] });
}

const isDate = value => value === '' || (typeof value === 'string' && value>='0001-01-01' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(dayNumber(value)) && dateOf(dayNumber(value)) === value);

const isWorkspaceRole = value => ['general', 'student', 'cad', 'code'].includes(value);

// Only infer absent bounds on old projects. An explicit empty string means "unscheduled".
function withProjectDefaults(project) {
  let {start, due, role = 'general'} = project;
  if (start === undefined || due === undefined) {
    let first = '', last = '';
    for (const task of project.tasks) {
      if (task.start && (!first || task.start < first)) first = task.start;
      if (task.due && task.due > last) last = task.due;
    }
    start ??= first;
    due ??= last;
    // Old data may have disjoint start-only and due-only tasks.
    if (start && due && start > due) {
      start = project.start ?? '';
      due = project.due ?? '';
    }
  }
  return {...project, start, due, role};
}

function validateWorkspace(data) {
  if (!data || ![1, 2, 3].includes(data.version) || !Array.isArray(data.projects) || !data.projects.length) throw new Error('备份格式有误，需使用本系统导出的 JSON 文件。');
  if (data.role !== undefined && !isWorkspaceRole(data.role)) throw new Error('备份包含无效的工作区职业。');
  const legacy = data.version === 1;
  const validText = (item, keys) => keys.every(key => typeof item[key] === 'string');
  const unique = items => new Set(items).size === items.length;
  for (const p of data.projects) {
    if (!p || !validText(p, ['id', 'name', 'description']) || !p.id || !p.name.trim()) throw new Error('备份包含无效的项目名称或编号。');
    if (p.role !== undefined && !isWorkspaceRole(p.role)) throw new Error('备份包含无效的项目职业。');
    if ((p.start !== undefined && !isDate(p.start)) || (p.due !== undefined && !isDate(p.due))
      || (p.start && p.due && p.start > p.due)) throw new Error('备份包含无效的项目日期。');
    for (const kind of Object.keys(KINDS)) {
      const records = p[kind];
      if (!Array.isArray(records)) throw new Error('备份缺少项目记录。');
      for (const item of records) {
        if (!item || !validText(item, ['id', 'title', 'due', 'description']) || !item.id || !item.title.trim()
          || !Number.isSafeInteger(item.number) || item.number < 1 || !isDate(item.due)) throw new Error('备份包含无效的记录或日期。');
        if (typeof item.status !== 'string' || (!Object.hasOwn(RECORD_STATUS, item.status) && !(data.version < 3 && PREVIOUS_STATUSES[kind].includes(item.status)))) throw new Error('备份包含无效的记录状态。');
        if (kind !== 'defects' && (typeof item.priority !== 'string' || !Object.hasOwn(PRIORITIES, item.priority))) throw new Error('备份包含无效的优先级。');
        if (kind === 'defects' && (!validText(item, ['task','severity']) || !Object.hasOwn(SEVERITIES, item.severity))) throw new Error('备份包含无效的缺陷。');
        if (kind === 'requirements' && !validText(item, ['task', 'version'])) throw new Error('备份包含无效的需求。');
        if (kind === 'tasks') {
          const extraKeys = ['subject','studyType','drawing','revision','review','moduleName','branch'];
          if (extraKeys.some(key=>item[key] !== undefined && typeof item[key] !== 'string')) throw new Error('备份包含无效的职业字段。');
          if (!validText(item, ['start', 'phase', 'parent', 'dependency', 'completedOn']) || !isDate(item.start)
            || !isDate(item.completedOn) || (item.start && item.due && item.start > item.due) || typeof item.milestone !== 'boolean') throw new Error('备份包含无效的任务周期。');
          if (!legacy && (!Array.isArray(item.progressLog) || !item.progressLog.every(validProgressEntry))) throw new Error('备份包含无效的进度记录。');
        }
      }
      if (!unique(records.map(x => x.id)) || !unique(records.map(x => x.number))) throw new Error('备份包含重复的记录编号。');
    }
    const tasksById = new Map(p.tasks.map(t => [t.id, t]));
    if (hasInvalidTaskLinks(tasksById, 'parent') || hasInvalidTaskLinks(tasksById, 'dependency')
      || [...p.defects, ...p.requirements].some(t => t.task && !tasksById.has(t.task))) throw new Error('备份包含无效或循环的任务关联。');
  }
  if (!unique(data.projects.map(p => p.id)) || !data.projects.some(p => p.id === data.selected)) throw new Error('备份的项目索引无效。');
  const projects = data.projects.map(p => {
    const project = withProjectDefaults(p);
    if (data.version < 3) {
      for (const kind of Object.keys(KINDS)) {
        project[kind] = p[kind].map(({owner, hours, progress, ...record}) => {
          const status = record.status === 'done' ? 'done' : 'todo';
          const migrated = {...record, status};
          if (kind === 'tasks' && legacy) migrated.progressLog = [];
          return migrated;
        });
      }
    }
    return project;
  });
  return {...data, version: 3, role: data.role ?? 'general', projects};
}

function validProgressEntry(entry) {
  if (!entry || typeof entry.note !== 'string' || !entry.note.trim() || typeof entry.recordedAt !== 'string') return false;
  const timestamp = Date.parse(entry.recordedAt);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === entry.recordedAt;
}

function workspaceCounts(projects) {
  const counts = {tasks:0,requirements:0,defects:0,notes:0};
  for (const p of projects) {
    for (const kind of Object.keys(KINDS)) counts[kind] += p[kind].length;
    for (const t of p.tasks) counts.notes += t.progressLog.length;
  }
  return counts;
}

// Record IDs are scoped to their project. A fresh project ID isolates all links.
function appendProjectCopy(workspace, source) {
  const names = new Set(workspace.projects.map(p=>p.name));
  let number = 1, name;
  do {
    const suffix = number===1 ? '（副本）' : '（副本 ' + number + '）';
    name = source.name.slice(0,80-suffix.length).replace(/[\uD800-\uDBFF]$/,'').trimEnd() + suffix;
    number++;
  } while (names.has(name));
  const project = {...source,id:uid(),name};
  return {...workspace,projects:[...workspace.projects,project],selected:project.id};
}

// Each link is walked once. A repeated ID in this walk is a cycle. A prior walk is already valid.
function hasInvalidTaskLinks(tasksById, field) {
  const visitedFrom = new Map();
  for (const id of tasksById.keys()) {
    let next = id;
    while (next && !visitedFrom.has(next)) {
      const task = tasksById.get(next);
      if (!task) return true;
      visitedFrom.set(next, id);
      next = task[field];
    }
    if (next && visitedFrom.get(next) === id) return true;
  }
  return false;
}

function hasCycle(tasks, id, next, field) {
  if (!next) return false;
  const tasksById = new Map(tasks.map(task => [task.id, task]));
  const seen = new Set([id]);
  while (next) {
    if (seen.has(next)) return true;
    seen.add(next);
    next = tasksById.get(next)?.[field];
  }
  return false;
}


if(typeof module!=='undefined'&&module.exports)module.exports={validateWorkspace,workspaceCounts,today,withProjectDefaults};
