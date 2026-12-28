// Each project remembers its own view. Fields belonging to other views stay intact.
const ROLES = {
  general: { name:'通用', icon:'folder', title:'阶段进度', hint:'按阶段梳理交付，查看关键节点', template:'产品迭代', phase:'阶段',
    steps:[['明确目标和验收标准','准备'],['完成第一版','执行'],['验证并交付','验收']] },
  student: { name:'学生', icon:'book', title:'学习计划', hint:'按科目跟踪作业、复习和考试', template:'期末复习', phase:'学习阶段',
    extra:[['subject','科目','例如 高等数学'],['studyType','学习类型',['复习','作业','考试','课程设计','阅读']]],
    steps:[['整理考试范围和知识清单','梳理','复习'],['完成第一轮练习','练习','作业'],['整理错题并专项复习','巩固','复习'],['完成限时模拟卷','自测','考试']] },
  cad: { name:'CAD 设计师', icon:'cad', title:'图纸台账', hint:'按图号、版次和校审环节跟踪出图', template:'工程图交付', phase:'设计阶段',
    extra:[['drawing','图号','例如 A-101'],['revision','版次','例如 Rev.B'],['review','出图环节',['设计','校对','审核','出图','归档']]],
    steps:[['核对设计条件与底图','设计','设计'],['完成平面图及尺寸标注','制图','设计'],['校对图框与标注','校对','校对'],['审核修改与签字','审核','审核'],['导出 PDF 和 DWG 归档','交付','出图']] },
  code: { name:'代码工程师', icon:'code', title:'迭代看板', hint:'按模块和分支查找任务，优先处理阻塞项', template:'版本发布', phase:'迭代阶段',
    extra:[['moduleName','模块','例如 账户服务'],['branch','代码分支','例如 feat/login']],
    steps:[['确认本次迭代范围','需求'],['完成核心功能与单元测试','开发'],['代码评审与联调','评审'],['回归测试与缺陷修复','测试'],['发布版本并验证','发布']] }
};
// Desktop starts on the overview. Keep this window's initial selection separate from
// the stored workspace so a launch cannot write a project, history or hosting marker.
let localLanding = null;
let localStartHandled = false;
function localStartSelection(from, to) {
  return !!localLanding && localLanding.original === from && localLanding.selected === to &&
    from !== to && storedValue === localLanding.raw && !storageWarning && !pendingSync;
}
function localStartWorkspace(workspace, committed = false, syncedRaw = '') {
  if (committed) localStartHandled = true;
  if (!localLanding) return workspace;
  const {raw, original, selected} = localLanding;
  // A real save (even choosing the previously stored project) supersedes this view.
  // A hosting refresh may rebuild the same workspace without committing a change.
  if (committed || storageWarning || pendingSync || storedValue !== raw ||
      localStorage.getItem(STORAGE_KEY) !== (syncedRaw || raw)) {
    localLanding = null;
    return workspace;
  }
  if (syncedRaw) localLanding.raw = syncedRaw;
  if (selected === original || workspace?.selected !== original ||
      !workspace.projects.some(p => p.id === selected)) return workspace;
  return {...workspace, selected};
}
function temporaryRole() {
  if (!localLanding?.role) return '';
  const project = currentProject();
  if (project?.id === localLanding.selected && project.role === localLanding.role &&
      !storageWarning && !protectedExample) return project.role;
  localLanding = null;
  return '';
}
function localRoleNotice() {
  const role = temporaryRole();
  if (!role) return '';
  return '<span data-local-preview>临时通用视图</span> ' +
    button('返回' + ROLES[role].name + '界面','choose-role','left','ghost','data-role="' + role + '" data-return-role');
}
window.JiepaiLocalStart = function () {
  if (localStartHandled) return true;
  localStartHandled = true;
  if (window !== window.top || location.protocol !== 'http:' || location.hostname !== '127.0.0.1' ||
      AgentClient.hub || document.querySelector('meta[name="jiepai-hub"]') ||
      location.hash !== '#overview' || view !== 'overview' || storageWarning || protectedExample ||
      pendingSync || drag || document.querySelector('dialog[open],form[data-edited=true]')) return true;
  const project = currentProject();
  if (!project || project.role === 'general') return true;
  try {
    if (localStorage.getItem(STORAGE_KEY) !== storedValue) return true;
  } catch { return true; }
  const general = state.projects.filter(p => p.role === 'general');
  const target = general.find(p => p.name === '通用项目') || general[0];
  localLanding = {raw:storedValue, original:project.id, selected:target?.id ?? project.id, role:target ? '' : project.role};
  if (target) state = {...state, selected:target.id};
  render();
  if (target && typeof ProjectStudio!=='undefined') ProjectStudio.saved();
  return true;
};
function activeRole() {
  if (temporaryRole()) return 'general';
  const role = currentProject()?.role || state.role;
  return Object.hasOwn(ROLES, role) ? role : 'general';
}
function roleOptions(role) {
  return Object.entries(ROLES).map(([key, spec]) => option(key,spec.name,role)).join('');
}
function showRoles() {
  const original = temporaryRole();
  const selected = original || activeRole();
  const rows = Object.entries(ROLES).map(([key, spec]) =>
    '<button type="button" class="project-card' + (key === selected ? ' selected' : '') + '" data-action="choose-role" data-role="' + key + '"><span class="project-card-mark">' + icon(spec.icon) +
    '</span><span><strong>' + spec.name + '</strong><small>' + spec.hint + '</small></span>' + icon(key === selected ? 'check' : 'chevron-right') + '</button>').join('');
  const agent = '<button type="button" class="project-card" data-action="choose-role" data-role="agent">' +
    '<span class="project-card-mark">' + icon('agent') + '</span><span><strong>Agent 视图</strong>' +
    '<small>'+(typeof AgentClient!=='undefined' && AgentClient.enabled?'打开工作空间，保留当前职业':'功能规划中，保留当前职业')+'</small></span>' + icon('chevron-right') + '</button>';
  const hint = original ? '当前临时显示通用视图。选「' + ROLES[original].name + '」返回原职业，选择其他职业会保存到此项目。' :
    '每个项目单独记住选择。切换后，原有任务和专属字段都会保留。';
  modal('切换职业界面','<div class="dialog-body"><p>' + hint + '</p><div class="project-list">' + rows + agent + '</div></div>');
}
function agentView() {
  if (typeof AgentClient!=='undefined' && AgentClient.enabled) return AgentSpace.landing();
  return pageHeader(VIEWS.agent[0], '', '') +
    '<section class="agent-placeholder" aria-labelledby="agent-status">' + icon('agent') +
    '<h2 id="agent-status">功能规划中</h2>' +
    button('返回项目概览','goto','left','','data-view="overview"') + '</section>';
}
async function chooseRole(role) {
  // This entry is a view only. Leave the project's role and saved fields untouched.
  if (role === 'agent') {
    dialog.close();
    route('agent');
    return;
  }
  if (!Object.hasOwn(ROLES,role)) return;
  if (temporaryRole() === role) localLanding = null;
  else if (!await changeProject(p => { p.role = role; })) return;
  dialog.close();
  filters = {};
  if (view === 'role' || view === 'overview') render();
  else route('role');
  toast('已切换到' + ROLES[role].name + '界面');
}
function roleTaskFields(item) {
  // The preview changes navigation and summaries, never the editable field set.
  const spec = ROLES[currentProject()?.role] || ROLES[activeRole()];
  const options = spec.steps.map(([,name]) => '<option value="' + esc(name) + '"></option>').join('');
  const phase = field(spec.phase,input('phase',item.phase,'maxlength="60" list="phase-suggestions" placeholder="输入或选择"') + '<datalist id="phase-suggestions">' + options + '</datalist>');
  return phase + (spec.extra || []).map(([key,title,hint]) =>
    field(title,Array.isArray(hint) ? select(key, option('', '未指定', item[key]) + hint.map(v=>option(v,v,item[key])).join('')) :
      input(key,item[key],'maxlength="80" placeholder="' + esc(hint) + '"'))).join('');
}
function applyTemplate(project) {
  const spec = ROLES[project.role];
  const start = project.start || (project.due && project.due < today() ? project.due : today());
  const span = project.due ? Math.max(0,dayNumber(project.due) - dayNumber(start)) :
    Math.min(spec.steps.length * 2 - 1, dayNumber('9999-12-31') - dayNumber(start));
  if (!project.start) project.start = start;
  if (!project.due) project.due = shift(start, span);
  spec.steps.forEach(([title,phase,type],i,all) => {
    const last = i === all.length - 1;
    const from = Math.floor(i * (span+1) / all.length);
    const to = Math.max(from,Math.floor((i+1) * (span+1) / all.length) - 1);
    const task = {id:uid(),number:i+1,title,phase,priority:'P2',status:'todo',start:shift(start,last ? span : from),due:shift(start,to),
      progressLog:[],parent:'',dependency:project.tasks.at(-1)?.id || '',milestone:last,description:'',completedOn:''};
    if (project.role === 'student') task.studyType = type;
    if (project.role === 'cad') task.review = type;
    project.tasks.push(task);
  });
}
function leafTasks(project) {
  const parents = new Set(project.tasks.map(t=>t.parent).filter(Boolean));
  return project.tasks.filter(t=>!parents.has(t.id));
}
function progressTotals(rows) {
  const done = rows.filter(t=>t.status === 'done').length;
  return {total:rows.length, done, percent:ratio(done,rows.length)};
}
function meter(percent) {
  return '<span class="bar-meter" role="progressbar" aria-valuenow="' + percent + '" aria-valuemin="0" aria-valuemax="100" aria-label="完成率"><span style="width:' + percent + '%"></span></span>';
}
function dueText(due) {
  if (!due) return '未排期';
  const remaining = daysRemaining(due);
  return remaining < 0 ? '逾期 ' + -remaining + ' 天' : remaining === 0 ? '今天截止' : remaining === 1 ? '明天截止' : '剩 ' + remaining + ' 天';
}
function roleInfo(t) {
  const key = activeRole();
  const info = key === 'cad' ? [t.drawing,t.revision,t.review] : key === 'student' ? [t.subject,t.studyType] : key === 'code' ? [t.moduleName,t.branch] : [];
  return info.filter(Boolean).join(' · ') || t.phase || '';
}
function byDue(a,b) {
  return (a.due || '9999-12-31').localeCompare(b.due || '9999-12-31') || a.priority.localeCompare(b.priority) || a.number - b.number;
}
function groupRows(rows, getKey) {
  const groups = new Map();
  for (const task of rows) {
    const key = getKey(task);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(task);
  }
  return [...groups];
}
function roleSections(project) {
  const key = activeRole();
  // A CAD stage must lead to the same set of drawings in the ledger.
  if (key === 'cad') return groupRows([...project.tasks].sort(byDue),t=>cadText(t.review));
  const rows = leafTasks(project).sort(byDue);
  if (key === 'code') {
    const pending = new Set(project.tasks.filter(t=>t.status!=='done').map(t=>t.id));
    const blocked = t=>pending.has(t.dependency);
    return [['可执行',rows.filter(t=>pending.has(t.id) && !blocked(t))],['等待前置',rows.filter(t=>pending.has(t.id) && blocked(t))],['已完成',rows.filter(t=>!pending.has(t.id))]];
  }
  if (key === 'student') return groupRows(rows,t=>t.subject || t.studyType || '未分科目');
  return groupRows(rows,t=>t.phase || '未分阶段');
}
function rolePreview(project) {
  const role = activeRole();
  const title = {student:'科目进度',cad:'出图环节',code:'迭代队列',general:'阶段进度'}[role];
  const groups = roleSections(project);
  const taskCount = groups.reduce((n,[,items])=>n+items.length,0);
  return '<section class="panel breakdown">' + panelHeader(title,localRoleNotice(),button('查看全部','goto','arrow','ghost','data-view="role"')) +
    (project.tasks.length ? groups.slice(0,5).map(([name,rows],index) => {
      const {total,done,percent} = progressTotals(rows);
      const team = role === 'code';
      const label = name || '待指定';
      return '<button class="phase-line" data-action="role-section" data-index="' + index + '" title="' + esc(label) + '"><span>' + esc(label) + '</span>' +
        meter(team ? ratio(total,taskCount) : percent) + '<strong>' + (team ? total + ' 项' : done + ' / ' + total) + '</strong></button>';
    }).join('') : empty('添加任务后在这里查看进度。')) + '</section>';
}
function openRoleSection(index) {
  const group = roleSections(currentProject())[index];
  if (!group) return;
  const [name] = group, key = activeRole();
  if (key==='general') return route('role',{phaseName:name});
  if (key==='cad') return route('role',{stage:name || ' '});
  route('role');
  const section = content.querySelectorAll('.role-groups .role-group')[index];
  if (section) {
    section.focus({preventScroll:true});
    section.scrollIntoView({block:'nearest'});
  }
}
function phaseControls(groups) {
  if (!groups.some(([name])=>name===filters.phaseName)) filters.phaseName = '';
  const done = groups.filter(([,rows])=>rows.every(t=>t.status==='done')).length;
  const modes = [['','全部任务'],['todo','只看未完成'],['late','只看逾期'],['milestone','只看里程碑']];
  return '<div class="tools-row phase-controls"><select aria-label="选择阶段" data-change="phaseName">' + option('','全部阶段',filters.phaseName) +
    groups.map(([name])=>option(name,name,filters.phaseName)).join('') + '</select>' +
    '<select aria-label="阶段任务筛选" data-change="phaseFilter">' + modes.map(([key,name])=>option(key,name,filters.phaseFilter)).join('') + '</select>' +
    '<span class="tool-count">已完成 ' + done + ' / ' + groups.length + ' 个阶段</span></div>';
}
function studySelection() {
  const day = filters.studyDay;
  return day>=today() && day<=relative(6) ? day : '';
}
function studyAgenda(tasks) {
  // roleView supplies tasks in deadline order. An exam can itself be a parent.
  const start = today();
  const tomorrow = shift(start, 1);
  const end = shift(start, 6);
  const exams = tasks.filter(t => t.studyType === '考试' && t.status !== 'done' && t.due);
  const next = exams.find(t => t.due >= start);
  const overdue = exams.filter(t => t.due < start).reverse();
  const week = leafTasks({tasks}).filter(t => t.status !== 'done' && t.due >= start && t.due <= end);
  const chosen = studySelection();
  const shown = chosen ? week.filter(t=>t.due===chosen) : week;
  const weekDays = Array.from({length:7},(_,i)=>{
    const day = shift(start,i);
    const count = week.filter(t=>t.due===day).length;
    const name = i===0 ? '今天' : i===1 ? '明天' : '周'+'日一二三四五六'[new Date(dayNumber(day)*DAY).getUTCDay()];
    return '<button type="button" data-action="study-day" data-day="'+day+'" aria-label="'+day+' '+name+'，'+count+' 项待完成"' +
      ' aria-pressed="'+(chosen===day)+'"' + (i===0?' aria-current="date"':'') + '><span>' + name + '</span><strong>' +
      dateLabel(day) + '</strong><small>' + (count>99?'99+':count ? count+' 项':'—') + '</small></button>';
  }).join('');
  const controls = chosen ? '<div class="study-selected"><span>' + dateLabel(chosen) + ' · ' + shown.length + ' 项</span>' +
    button('全部 7 天','study-day','','ghost','data-day=""') + button('添加当天任务','day-task','plus','ghost','data-day="'+chosen+'"') + '</div>' : '';
  const row = (t, late) => {
    const when = late ? dueText(t.due) : t.due === start ? '今天' : t.due === tomorrow ? '明天' : dateLabel(t.due);
    return '<div class="role-row"><time datetime="' + esc(t.due) + '" class="' + (late ? 'late' : '') + '">' + when +
      '</time>' + completionControl('tasks',t,true) + '<div>' + recordLink('tasks',t) +
      '<small>' + esc([roleInfo(t), late ? dateLabel(t.due) : ''].filter(Boolean).join(' · ')) + '</small></div>' +
      (late ? '' : progressButton(t)) + '</div>';
  };
  let banner = '暂无即将到来的考试';
  if (next) {
    const days = dayNumber(next.due) - dayNumber(start);
    const countdown = days === 0 ? '今天考试' : days === 1 ? '明天考试' : '还有 ' + days + ' 天';
    banner = '最近考试 <span>' + (next.subject ? esc(next.subject) + ' · ' : '') + recordLink('tasks',next) +
      '</span><strong>' + dateLabel(next.due) + ' · ' + countdown + '</strong>';
  }
  const limit = 7;
  const schedule = shown.slice(0,limit).map(t=>row(t,false)).join('') + (shown.length>limit ?
    '<details class="study-more"' + (filters.studyMore?' open':'') + '><summary>其余 ' + (shown.length-limit) + ' 项</summary>' +
    shown.slice(limit).map(t=>row(t,false)).join('') + '</details>' : '');
  return '<section class="panel study-agenda"><div class="exam-strip">' + icon('book') + banner + '</div>' +
    (overdue.length ? '<details class="study-overdue"' + (filters.studyOverdue?' open':'') + '><summary class="late">逾期考试 · ' + overdue.length + ' 项待确认</summary>' +
      overdue.map(t => row(t,true)).join('') + '</details>' : '') +
    '<div class="role-group-title"><div class="help-heading"><h2>近 7 天截止</h2>' + helpButton('role-student','近 7 天截止') + '</div><span>' + dateLabel(start) + ' – ' + dateLabel(end) + ' · ' + week.length + ' 项</span></div>' +
    '<div class="study-days" role="group" aria-label="按截止日期查看学习任务">' + weekDays + '</div>' + controls +
    (shown.length ? schedule :
      '<p class="muted">'+(chosen?'当天没有待交付的学习任务。':'这 7 天没有到期的未完成任务。')+'</p>') + '</section>';
}
const cadCompare = new Intl.Collator('zh-CN', {numeric:true, sensitivity:'base'});
const cadStages = ROLES.cad.extra.find(([key]) => key === 'review')[2];
const cadText = value => (value || '').trim();

function cadRows(tasks) {
  const terms = cadText(filters.cadQuery).toLowerCase().split(/\s+/);
  const rows = tasks.filter(t => {
    if (!matchesStatus('tasks',t,filters.status)) return false;
    if (filters.stage && cadText(t.review) !== filters.stage.trim()) return false;
    const text = [t.drawing,t.revision,t.title].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const order = filters.cadOrder || '';
  if (!order) return rows.sort(byDue);
  const field = order.startsWith('drawing') ? 'drawing' : 'revision';
  const direction = order.endsWith('Desc') ? -1 : 1;
  return rows.sort((a,b) => {
    const x = cadText(a[field]), y = cadText(b[field]);
    return Number(!x) - Number(!y) || direction * cadCompare.compare(x,y) || byDue(a,b);
  });
}

function cadReview(t) {
  const stage = cadText(t.review);
  const stages = stage && !cadStages.includes(stage) ? [stage,...cadStages] : cadStages;
  return '<select class="cad-review" data-change="cadReview" data-id="' + esc(t.id) +
    '" aria-label="出图环节 · ' + esc(t.title) + '">' + option('','待指定',stage) +
    stages.map(s => option(s,s,stage)).join('') + '</select>';
}

function cadTable(rows) {
  if (!rows.length) return empty('没有符合条件的图纸。',button('清除筛选','clear-filters'));
  const headers = ['图号','版次','图纸 / 任务','出图环节','截止','状态'];
  return '<div class="table-wrap"><table class="record-table"><thead><tr>' +
    headers.map(name=>'<th scope="col">'+name+'</th>').join('') + '</tr></thead><tbody>' +
    rows.map(t => '<tr data-status="' + t.status + '"><td class="mono cad-drawing">' + esc(cadText(t.drawing) || '—') + '</td><td class="mono cad-revision">' +
      esc(cadText(t.revision) || '—') + '</td><td class="name-cell">' + recordLink('tasks',t) + '</td><td class="cad-stage">' +
      cadReview(t) + '</td><td class="date-cell ' + (isLate(t) ? 'late' : '') + '" title="' + (t.status==='done'?'已完成':dueText(t.due)) + '">' +
      (t.due ? t.due.replaceAll('-','/') : '未设截止') + '</td><td class="cad-state">' +
      completionControl('tasks',t) + '</td></tr>').join('') + '</tbody></table></div>';
}

function cadLedger(tasks) {
  const rows = cadRows(tasks);
  const stages = new Set([...cadStages,...tasks.map(t => cadText(t.review)).filter(Boolean)]);
  if (filters.stage?.trim()) stages.add(filters.stage);
  const orders = {'':'截止日期优先',drawing:'图号升序',drawingDesc:'图号降序',revision:'版次升序',revisionDesc:'版次降序'};
  const stats = statusButtons(tasks,'tasks',[['','全部'],['todo','未完成'],['late','已逾期'],['done','已完成']]);
  return '<div class="list-summary cad-summary" role="group" aria-label="交付筛选">' + stats + '</div>' +
    '<section class="panel cad-ledger"><div class="tools-row">' +
    '<input type="search" id="cad-search" aria-label="搜索图号、版次或任务" placeholder="搜索图号、版次或任务" value="' + esc(filters.cadQuery) + '">' +
    '<select aria-label="按出图环节筛选" data-change="stage">' + option('','全部环节',filters.stage || '') +
    option(' ','待指定',filters.stage) + [...stages].map(s => option(s,s,filters.stage)).join('') + '</select>' +
    '<select aria-label="图纸排序" data-change="cadOrder">' + Object.entries(orders).map(([key,label]) =>
      option(key,label,filters.cadOrder || '')).join('') + '</select>' +
    '<span class="tool-count" aria-live="polite"><span id="cad-count">' + rows.length + '</span> / ' + tasks.length +
    ' 项</span></div><div id="cad-results">' + cadTable(rows) + '</div></section>';
}

function refreshCad() {
  const rows = cadRows(currentProject().tasks);
  $('#cad-count').textContent = rows.length;
  $('#cad-results').innerHTML = cadTable(rows);
}

async function changeCadReview(select) {
  const task = currentProject().tasks.find(t => t.id === select.dataset.id);
  if (!task) return;
  const stage = select.value;
  if (!await quickEdit('tasks',task.id,{review:stage},'出图环节已更新为' + (stage || '待指定'))) {
    select.value = cadText(task.review);
    return;
  }
  if (filters.stage) {
    refreshCad();
    $('#cad-search').focus({preventScroll:true});
  }
}

function codeBoard(project) {
  const byId = new Map(project.tasks.map(t => [t.id,t]));
  const stats = taskStatsById(project);
  const defects = new Map(groupRows(project.defects || [], d => d.task));
  const requests = new Map(groupRows(project.requirements || [], r => r.task));
  const query = filters.codeQuery?.trim().toLocaleLowerCase();
  const terms = query ? query.split(/\s+/) : [];
  const filtered = !!(query || filters.codeModule || filters.codeRelated);
  // Narrow only the rows. Their blockers and progress still come from the whole project.
  function matches(t) {
    if (filters.codeModule && (t.moduleName||'').trim()!==filters.codeModule.trim()) return false;
    const bugs = defects.get(t.id) || [];
    const items = requests.get(t.id) || [];
    if (filters.codeRelated==='bugs' && !bugs.some(d=>d.status!=='done')) return false;
    if (filters.codeRelated==='requirements' && !items.some(r=>r.status!=='done')) return false;
    if (filters.codeRelated==='version' && !items.some(r=>r.version.trim())) return false;
    if (!terms.length) return true;
    const text = [recordNumber('tasks',t),t.title,t.moduleName,t.branch,t.phase,
      ...bugs.map(d=>recordNumber('defects',d)+' '+d.title),
      ...items.map(r=>recordNumber('requirements',r)+' '+r.title+' '+r.version)].join(' ').toLocaleLowerCase();
    return terms.every(term=>text.includes(term));
  }
  const visible = new Set(project.tasks.filter(matches).map(t=>t.id));
  function blocker(t) {
    const before = byId.get(t.dependency);
    return t.status !== 'done' && before?.status !== 'done' ? before : null;
  }
  const parents = project.tasks.filter(t => visible.has(t.id) && stats.get(t.id).total).sort(byDue);

  function progress(t) {
    const {done,total} = stats.get(t.id);
    if (!total) return '';
    const state = t.status === 'done' ? ' · 已确认' : done === total ? ' · 待手动确认' : '';
    return '<small>子任务 ' + done + '/' + total + state + '</small>';
  }

  function links(t) {
    const bugs = defects.get(t.id) || [];
    const requirements = requests.get(t.id) || [];
    if (!bugs.length && !requirements.length) return '';
    const versions = [...new Set(requirements.map(r => r.version.trim()).filter(Boolean))];
    const open = bugs.filter(d => d.status !== 'done').length;
    const summary = [bugs.length ? '未解决缺陷 ' + open + '/' + bugs.length : '',
      requirements.length ? '需求 '+requirements.length : '',versions.length ? '目标版本 ' + versions.join('、') : ''].filter(Boolean).join(' · ');
    const expanded = filters.codeRelated || query || filters.codeExpanded?.has(t.id);
    return '<details class="code-links" data-id="' + esc(t.id) + '"' + (expanded?' open':'') + '><summary>' + esc(summary) + '</summary>' +
      bugs.map(d => '<div>' + (d.status === 'done' ? '已解决' : SEVERITIES[d.severity][0]) + ' · ' + recordLink('defects',d) + '</div>').join('') +
      requirements.map(r => '<div>' + (r.status==='done'?'已验收':'未验收') + ' · ' + esc(r.version.trim() || '未定版本') +
        ' · ' + recordLink('requirements',r) + '</div>').join('') + '</details>';
  }

  function context(t) {
    const before = blocker(t);
    return progress(t) + (before ? '<div class="code-blocker">等待 ' + recordNumber('tasks',before) + ' · ' +
      recordLink('tasks',before) + progress(before) + '</div>' : '') + links(t);
  }
  return {parents,context,visible,filtered,waiting:parents.filter(blocker).length};
}
function codeFilters(project,board) {
  const modules = [...new Set(project.tasks.map(t=>(t.moduleName||'').trim()).filter(Boolean))];
  if (filters.codeModule?.trim() && !modules.includes(filters.codeModule)) modules.push(filters.codeModule);
  modules.sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
  const links = [['','全部关联情况'],['bugs','有未解决缺陷'],['requirements','有未完成需求'],['version','有目标版本']];
  return '<div class="tools-row code-filters">' +
    '<input type="search" id="code-search" maxlength="120" value="' + esc(filters.codeQuery) +
    '" aria-label="搜索任务、分支、版本、需求或缺陷" placeholder="搜索任务、分支或版本">' +
    '<select data-change="codeModule" aria-label="按模块筛选">' + option('','全部模块',filters.codeModule) + option(' ','未填模块',filters.codeModule) +
    modules.map(name=>option(name,name,filters.codeModule)).join('') + '</select>' +
    '<select data-change="codeRelated" aria-label="按关联事项筛选">' + links.map(([id,name])=>option(id,name,filters.codeRelated)).join('') +
    '</select><span class="tool-count" aria-live="polite"><span id="code-count">' + board.visible.size + '</span> / ' +
    project.tasks.length + ' 项</span><button type="button" class="button ghost" data-action="clear-filters"' +
    (board.filtered?'':' hidden') + '>清除筛选</button></div>';
}
function refreshCode() {
  const project = currentProject(), board = codeBoard(project);
  $('#code-count').textContent = board.visible.size;
  $('.code-filters [data-action=clear-filters]').hidden = !board.filtered;
  const results = $('#code-results');
  results.innerHTML = roleContent(project,'code',board);
  hydrate(results);
}

function roleView(project) {
  const key = activeRole();
  const spec = ROLES[key];
  const tasks = project.tasks;
  const hint = {general:'按阶段汇总最末级任务的完成情况',student:'按科目安排学习，优先查看近期考试和作业',cad:'用空格组合搜索图号和版次，直接在表中更新出图环节',code:'点击前置任务查看阻塞项。三列只统计末级任务，母任务需手动确认。'}[key];
  const header = pageHeader(spec.title,localRoleNotice() || hint,button('切换职业','roles',spec.icon) + button('新建任务','record','plus','primary','data-kind="tasks"'));
  if (!tasks.length) return header + '<section class="panel">' + empty('这个项目还没有任务。',button('按职业模板添加任务','use-template','plus')) + '</section>';
  if (key === 'cad') return header + cadLedger(tasks);
  if (key==='code') {
    const board = codeBoard(project);
    return header + codeFilters(project,board) + '<div id="code-results">' + roleContent(project,key,board) + '</div>';
  }
  return header + roleContent(project,key);
}
function roleContent(project,key,board) {
  const tasks = project.tasks;
  if (board && !board.visible.size) return empty('没有符合条件的任务。');
  function row(t) {
    const caption = key==='general' ? '' : roleInfo(t);
    const marker = key==='general' && t.milestone ? '<span class="phase-milestone" aria-label="里程碑" title="里程碑">' + icon('diamond') + '</span>' : '';
    return '<div class="role-row" data-status="' + t.status + '">' + completionControl('tasks',t,true) + '<div>' + marker + recordLink('tasks',t) +
      (caption ? '<small>' + esc(caption) + '</small>' : '') + (board ? board.context(t) : '') +
      (board && typeof AgentSpace!=='undefined' ? AgentSpace.link(t) : '') +
      '</div><span class="date-cell ' + (isLate(t)?'late':'') + '">' + dateLabel(t.due) + '</span></div>';
  }
  const parents = board?.parents.length ? '<details class="panel code-parents"' + (board.filtered || filters.codeParents?' open':'') + '><summary>母任务 · ' +
    board.parents.length + ' 项' + (board.waiting ? ' · ' + board.waiting + ' 项等待前置' : '') +
    '</summary>' + board.parents.map(row).join('') + '</details>' : '';
  const groups = roleSections(project);
  const controls = key==='general' ? phaseControls(groups) : '';
  const sections = groups.map(([name,rows]) => {
    if (board) rows = rows.filter(t=>board.visible.has(t.id));
    const {done,total,percent} = progressTotals(rows);
    if (key==='general') {
      if (filters.phaseName && filters.phaseName!==name) return '';
      const matching = rows.filter(t=>filters.phaseFilter==='milestone' ? t.milestone : matchesStatus('tasks',t,filters.phaseFilter));
      if (!matching.length) return '';
      rows = matching.sort((a,b)=>Number(a.status==='done')-Number(b.status==='done'));
    }
    const body = rows.map(row).join('');
    let add = '';
    if (key==='student' && rows.some(t=>t.subject===name)) {
      add = button('','subject-task','plus','ghost','data-subject="'+esc(name)+'" data-day="'+studySelection()+'" aria-label="为'+esc(name)+'添加任务" title="为本科目添加任务"');
    } else if (key==='general') {
      add = button('','phase-task','plus','ghost','data-phase="'+esc(rows[0].phase)+'" aria-label="为'+esc(name)+'添加任务" title="添加同阶段任务"');
    }
    return '<section class="panel role-group" tabindex="-1"><div class="role-group-title"><div class="help-heading"><h2>' + esc(name) + '</h2>' + helpButton('role',name) + '</div><span>' + (key === 'code' ? total + ' 项' : done + ' / ' + total) + '</span>' + add + '</div>' +
      (key === 'code' ? '' : meter(percent)) + (body || empty('暂无任务')) + '</section>';
  }).join('');
  const agenda = key === 'student' ? studyAgenda([...tasks].sort(byDue)) : '';
  return controls + agenda + parents + '<div class="role-groups role-' + key + '">' +
    (sections || empty('没有符合条件的阶段任务。',button('清除筛选','clear-filters'))) + '</div>';
}
