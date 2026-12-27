// A plan remains a draft until the user reviews and applies it in one save.
window.showPlanner = (() => {
  const labels = {project: '规划新项目', tasks: '为项目添加任务', subtasks: '拆分为子任务', settings: 'AI 接口设置'};
  const roles = {general: '通用', student: '学生', cad: 'CAD 设计师', code: '代码工程师'};
  const preferenceKey = 'jiepai-planner-connection';
  // Keep the bearer token in this document only. Never put it in a template or a backup.
  let connection = {address: '', model: '', key: '', remember: false};
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    if (typeof saved?.address === 'string' && typeof saved?.model === 'string') {
      connection = {address: saved.address, model: saved.model, key: '', remember: true};
    }
  } catch { /* local preferences are optional */ }

  const secondary = (name, label) => '<button type="button" class="button ghost" data-plan="' + name + '">' + esc(label) + '</button>';
  const note = message => '<p class="planner-note">' + esc(message) + '</p>';
  const rowsIn = form => [...form.querySelectorAll('.planner-row')];

  // Keep Enter in text fields from sending a paid request or accepting a whole plan.
  function explicitAction(form) {
    form.addEventListener('keydown',event=>{
      if (event.key==='Enter' && !event.isComposing && event.keyCode!==229 &&
          event.target.matches('input:not([type=checkbox]):not([type=date])')) {
        event.preventDefault();
        form.querySelector('[type=submit]')?.focus();
      }
    });
  }

  function fail(form, message) {
    formError(form, message);
    form.querySelector('.form-error').scrollIntoView({block: 'nearest'});
  }

  function inspectAddress(value) {
    const message = '请填写 HTTPS 地址或本机接口，地址中不能包含账号、密钥、查询参数或片段。';
    if (!/^https?:\/\//i.test(value) || /[\s\\?#]/.test(value)) throw Error(message);
    let url;
    try { url = new URL(value); } catch { throw Error(message); }
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== 'https:' && !local)) throw Error(message);
    return {local, host: url.host};
  }

  function configFields(settings) {
    const {address, model, key, remember} = connection;
    let info;
    try { info = inspectAddress(address); } catch { /* unconfigured */ }
    const ready = model && info && (info.local || key);
    const fields = field('接口地址', input('address', address,
      'required maxlength="1024" placeholder="https://api.example.com/v1" autocomplete="off" spellcheck="false"', 'url'), true) +
      field('模型名称', input('model', model, 'required maxlength="160" placeholder="服务商提供的模型 ID" autocomplete="off"')) +
      field('API Key', input('credential', '', 'maxlength="4096" autocomplete="new-password" spellcheck="false" placeholder="' +
        (key ? '已设置，留空沿用' : '本机接口可留空') + '"', 'password')) +
      '<label class="field full check"><input type="checkbox" name="remember"' + (remember ? ' checked' : '') +
      '>在此浏览器记住地址和模型</label>' +
      note('支持 Chat Completions 基础地址或完整地址。密钥仅本页有效，刷新后需重新填写。') +
      (key || remember ? secondary('forget', '清除接口设置') : '');
    if (settings) return fields;
    return '<details class="planner-config"' + (ready ? '' : ' open') + '><summary>接口设置' +
      (ready ? ' · ' + esc(info.host) + ' / ' + esc(model) : '') + '</summary><div class="form-grid">' + fields + '</div></details>';
  }

  function bindConfig(form) {
    const {address, model, credential} = form.elements;
    const summary = form.querySelector('summary');
    const updateSummary = () => {
      if (!summary) return;
      let host;
      try { host = inspectAddress(address.value.trim()).host; } catch { /* display an unconfigured state */ }
      summary.textContent = '接口设置' + (host && model.value.trim() ? ' · ' + host + ' / ' + model.value.trim() : '');
    };
    model.addEventListener('input', updateSummary);
    address.addEventListener('input', () => {
      if (address.value.trim() !== connection.address) {
        credential.value = '';
        credential.placeholder = '本机接口可留空';
      } else if (connection.key) credential.placeholder = '已设置，留空沿用';
      updateSummary();
    });
    form.querySelector('[data-plan="forget"]')?.addEventListener('click', event => {
      connection = {address: '', model: '', key: '', remember: false};
      address.value = form.elements.model.value = credential.value = '';
      credential.placeholder = '本机接口可留空';
      form.elements.remember.checked = false;
      event.currentTarget.remove();
      updateSummary();
      try { localStorage.removeItem(preferenceKey); }
      catch { fail(form, '已清除本页密钥。浏览器无法移除记住的地址与模型。'); }
      address.focus();
    });
  }

  function readConnection(form) {
    const address = form.elements.address.value.trim();
    const model = form.elements.model.value.trim();
    const key = form.elements.credential.value.trim() || (connection.address === address ? connection.key : '');
    const remember = form.elements.remember.checked;
    const {local} = inspectAddress(address);
    if (!model) throw Error('请填写模型名称。');
    if ((!key && !local) || !/^[!-~]*$/.test(key)) throw Error('请检查 API Key。本机接口可留空。');
    if (key.length >= 8 && (address.includes(key) || model.includes(key))) throw Error('请勿将密钥填入地址或模型名称。');
    if (remember || connection.remember) {
      try {
        if (remember) localStorage.setItem(preferenceKey, JSON.stringify({address, model}));
        else localStorage.removeItem(preferenceKey);
      } catch { throw Error('浏览器无法更新接口偏好，请检查本地存储。'); }
    }
    connection = {address, model, key, remember};
    form.elements.credential.value = '';
    if (key) form.elements.credential.placeholder = '已设置，留空沿用';
    return {address, model, key};
  }

  function settings() {
    modal(labels.settings, formBody('planner-config-form', configFields(true),
      cancelButton() + submitButton('保存设置'), 'method="dialog" autocomplete="off"'));
    const form = dialog.querySelector('#planner-config-form');
    bindConfig(form);
    form.onsubmit = event => {
      event.preventDefault();
      try { readConnection(form); }
      catch (error) { return fail(form, error.message); }
      dialog.close();
      toast('已保存接口设置，未发送请求');
    };
  }

  function compose(ctx, previous = null) {
    const {mode, target, role, start, due, goal} = ctx;
    const suggestion = current => mode === 'subtasks' ? '需要完成哪些步骤？说明限制条件或验收标准。' :
      {student: '例如，为期末考试安排复习、练习和模拟测验', cad: '例如，规划装配图绘制、尺寸复核和出图',
        code: '例如，开发导入功能，覆盖校验、异常处理和测试', general: '写下目标、交付物和限制条件'}[current];
    const fields = (target ? '<strong class="planner-target">' + esc(target) + '</strong>' : '') +
      field('规划目标', textarea('goal', goal, suggestion(role), 'required autofocus'), true) +
      (mode === 'project' ? field('职业界面', select('role', roleOptions(role)), true) : '') +
      dateFields(start, due) + configFields(false) +
      note('生成时向所填接口发送目标、日期、职业' + (mode === 'project' ? '' : '（' + roles[role] + '）') +
        (target ? '和上方' + (mode === 'tasks' ? '项目' : '任务') + '名称' : '') + '。确认草稿后才会写入工作台。') +
      (previous?.plan ? note('上次草稿仍保留，成功生成后将替换它。') : '') +
      '<span class="planner-status" role="status" hidden>正在生成草稿…</span>';
    const buttons = (previous ? secondary('resume',previous.plan ? '返回上次草稿' : '返回手动创建') : '') +
      '<button type="button" class="button" data-plan="stop" hidden>停止等待</button>' + cancelButton() + submitButton('生成草稿');
    modal('AI · ' + labels[mode], formBody('planner-form', fields, buttons, 'method="dialog" autocomplete="off"'));
    const form = dialog.querySelector('#planner-form');
    explicitAction(form);
    if (previous) {
      if (previous.plan || previous.dirty) form.setAttribute('data-draft','');
      form.querySelector('[data-plan=resume]').onclick = () => {
        modal(previous.plan ? '检查规划草稿' : '新建项目', previous.form);
        dialog.scrollTop = previous.scroll;
      };
    }
    const stop = form.querySelector('[data-plan=stop]');
    form.elements.start.required = true;
    if (mode === 'project') form.elements.role.onchange = () => {
      form.elements.goal.placeholder = suggestion(form.elements.role.value);
    };
    bindConfig(form);
    form.onsubmit = async event => {
      event.preventDefault();
      if (pendingSync || form.getAttribute('aria-busy') === 'true') return;
      form.querySelector('.form-error').hidden = true;
      if (mode === 'project') ctx.role = form.elements.role.value;
      ctx.goal = form.elements.goal.value.trim();
      if (!ctx.goal) return fail(form, '请填写规划目标。');
      try { Object.assign(ctx, readDates(form)); }
      catch (error) { return fail(form, error.message); }
      let config;
      try { config = readConnection(form); }
      catch (error) {
        form.querySelector('details').open = true;
        return fail(form, error.message);
      }
      const controller = new AbortController();
      const abort = () => controller.abort();
      let stopped = false;
      stop.onclick = () => { stopped = true; abort(); };
      const timer = setTimeout(abort, 65000);
      dialog.addEventListener('close', abort, {once: true});
      const busy = active => {
        form.setAttribute('aria-busy', String(active));
        if (active) form.querySelector('.planner-status').textContent = '正在生成草稿…';
        form.querySelector('.planner-status').hidden = !active;
        form.querySelectorAll('input,select,textarea,button:not([data-plan=stop])').forEach(el => { el.disabled = active; });
        form.querySelector('[data-action=close]').hidden = active;
        form.querySelector('[type=submit]').hidden = active;
        stop.hidden = !active;
        if (active) stop.focus({preventScroll:true});
        if (pendingSync) showSyncWarning();
      };
      busy(true);
      try {
        const response = await fetch('/api/plan', {
          method: 'POST', signal: controller.signal, redirect: 'error',
          headers: {'Content-Type': 'application/json', 'X-Jiepai-Plan': '1'},
          body: JSON.stringify({...config, mode, role: ctx.role, target, goal: ctx.goal, start: ctx.start, due: ctx.due})
        });
        const data = await response.json();
        if (!form.isConnected || !dialog.open) return;
        if (pendingSync) return fail(form,syncNotice);
        if (controller.signal.aborted) throw controller.signal.reason;
        if (!response.ok || !data.plan) {
          form.querySelector('details').open = true;
          return fail(form, data.error || '无法生成草稿，请检查接口设置。');
        }
        preview(ctx, data.plan);
      } catch {
        if (form.isConnected && dialog.open) {
          if (stopped) {
            const status = form.querySelector('.planner-status');
            status.textContent = '已停止等待，目标和日期已保留。';
          } else fail(form, controller.signal.aborted ?
            '生成超时，请稍后重试。' : '工作台服务未响应，请检查本地服务后重试。');
        }
      } finally {
        clearTimeout(timer);
        dialog.removeEventListener('close', abort);
        stop.onclick = null;
        if (form.isConnected) {
          busy(false);
          if (stopped) {
            form.querySelector('.planner-status').hidden = false;
            form.elements.goal.focus({preventScroll:true});
          }
        }
      }
    };
  }

  function taskRow(t, index, {mode, role}) {
    const specs = ROLES[role].extra || [];
    const extras = specs.length ? '<details class="planner-children planner-meta"><summary>' + esc(specs.map(([key, label]) => t[key] || label).join(' · ')) +
      '</summary><div class="form-grid">' + specs.map(([key, label, hint]) => field(label, Array.isArray(hint)
        ? select(key, option('', '未指定') + hint.map(value => option(value, value, t[key])).join(''))
        : input(key, t[key], 'maxlength="80" placeholder="' + esc(hint) + '"'))).join('') + '</div></details>' : '';
    const children = mode === 'subtasks' ? '' :
      '<details class="planner-children"' + (t.subtasks.length ? ' open' : '') + '><summary>子任务</summary>' +
      field('每行一项，最多 8 项', textarea('children', t.subtasks.join('\n'), '输入子任务名称'), true) + '</details>';
    return '<fieldset class="planner-row" data-date-scope data-index="' + (index + 1) + '" data-after="' + t.after + '">' +
      '<details class="planner-task"' + (index ? '' : ' open') + '><summary><strong></strong><small></small><span class="planner-warning" hidden></span></summary><div class="planner-editor">' +
      field('任务名称', input('title', t.title, 'required maxlength="120"'), true) +
      field('阶段', input('phase', t.phase, 'maxlength="60"')) + field('前置任务', select('after', '')) +
      dateFields(t.start, t.due) + extras + children + '</div></details>' + secondary('remove', '移除') + '</fieldset>';
  }

  function childTitles(fields) {
    return fields.children?.value.split('\n').map(item=>item.trim()).filter(Boolean) || [];
  }

  // Do not silently clamp a schedule. Overlaps can be intentional and the user decides.
  function reviewDates(form, ctx) {
    const project = currentProject();
    const root = form.querySelector('.planner-dates')?.elements;
    const bounds = root ? {start:root.start.value,due:root.due.value} : project;
    const parent = ctx.taskId && project.tasks.find(t=>t.id===ctx.taskId);
    const linked = form.elements.predecessor?.value;
    const preceding = linked && project.tasks.find(t=>t.id===linked && t.status!=='done');
    const deadlines = new Map();
    const rows = rowsIn(form);
    const base = today();
    let warnings = 0, childCount = 0;
    for (const row of rows) {
      const fields = row.elements;
      const start = fields.start.value, due = fields.due.value;
      const predecessor = deadlines.get(fields.after.value) ?? preceding?.due;
      deadlines.set(row.dataset.index,due);
      const messages = [];
      const outside = limit => (start && limit.start && start<limit.start) ||
        (due && limit.due && due>limit.due) || (due && limit.start && due<limit.start) ||
        (start && limit.due && start>limit.due);
      if (start && due && start>due) messages.push('截止日期早于开始日期');
      else {
        if (outside(bounds)) messages.push('超出项目周期');
        if (parent && outside(parent)) messages.push('超出母任务周期');
        if (due && due<base) messages.push('截止日期已过');
        if (start && predecessor && start<predecessor) messages.push('开始早于前置任务截止日');
      }
      const warning = row.querySelector('.planner-warning');
      warning.hidden = !messages.length;
      warning.textContent = messages.join(' · ');
      if (messages.length) warnings++;
      const count = childTitles(fields).length;
      childCount += count;
      const parts = [due ? due + ' 截止' : '未设截止日期',
        fields.after.selectedIndex > 0 ? '前置任务 ' + fields.after.selectedIndex : '', count ? count + ' 项子任务' : ''];
      row.querySelector('small').textContent = parts.filter(Boolean).join(' · ');
    }
    const totals = ctx.mode==='subtasks' ? rows.length + ' 项子任务' :
      rows.length + ' 项任务' + (childCount ? ' · ' + childCount + ' 项子任务' : '');
    form.querySelector('.planner-count').textContent = totals;
    const jump = form.querySelector('[data-plan=inspect]');
    jump.hidden = warnings===0;
    jump.textContent = warnings + ' 项需核对 ↓';
  }
  function updateRows(form, ctx) {
    const rows = rowsIn(form);
    let previous = '';
    rows.forEach((row, index) => {
      const fields = row.elements;
      const after = fields.after;
      const current = after.value || row.dataset.after;
      row.querySelector('strong').textContent = (index + 1) + '. ' + (fields.title.value.trim() || '未命名任务');
      row.querySelector('[data-plan="remove"]').disabled = rows.length === 1;
      after.innerHTML = option('0', '无前置任务') + previous;
      if ([...after.options].some(item => item.value === current)) after.value = current;
      const summary = row.querySelector('.planner-meta summary');
      if (summary) summary.textContent = ROLES[ctx.role].extra.map(([key, label]) => fields[key].value || label).join(' · ');
      previous += option(row.dataset.index, '任务 ' + (index + 1) + ' · ' + row.elements.title.value);
    });
    reviewDates(form,ctx);
  }

  function bindReview(form,ctx) {
    const toggle = form.querySelector('[data-plan=toggle]');
    const syncToggle = () => {
      toggle.textContent = form.querySelector('.planner-task[open]') ? '全部收起' : '全部展开';
    };
    let previousWarning;
    form.querySelector('[data-plan=inspect]').onclick = () => {
      const issues = [...form.querySelectorAll('.planner-warning:not([hidden])')];
      if (!issues.length) return;
      previousWarning = issues[(issues.indexOf(previousWarning)+1)%issues.length];
      const task = previousWarning.closest('.planner-task');
      task.open = true;
      task.querySelector('summary').focus({preventScroll:true});
      task.scrollIntoView({block:'start'});
    };
    toggle.onclick = () => {
      const expand = !form.querySelector('.planner-task[open]');
      for (const details of form.querySelectorAll('.planner-task')) details.open = expand;
    };
    form.addEventListener('toggle',syncToggle,true);
    form.addEventListener('click', event => {
      if (event.target.dataset.plan !== 'remove') return;
      event.target.closest('.planner-row').remove();
      updateRows(form,ctx);
      syncToggle();
    });
    let scheduled = false;
    const afterDateSync = () => {
      if (scheduled) return;
      scheduled = true;
      // Date inputs synchronize at document level, after the form's own listener.
      requestAnimationFrame(()=>{
        scheduled = false;
        if (form.isConnected) reviewDates(form,ctx);
      });
    };
    form.addEventListener('change', event => {
      if (event.target.closest('.planner-row')) updateRows(form,ctx);
      afterDateSync();
    });
    form.addEventListener('input',event=>{
      if (!pendingSync) form.querySelector('.form-error').hidden = true;
      if (event.target.matches('[name=start],[name=due],[name=remaining],[name=children]')) {
        afterDateSync();
      }
    });
    updateRows(form,ctx);
    syncToggle();
  }

  function preview(ctx, plan) {
    const {mode, target, start, due} = ctx;
    const isNew = mode === 'project';
    const projectEnd = due || plan.tasks.reduce((last, t) => t.due > last ? t.due : last, '');
    const roots = mode === 'tasks' ? currentProject().tasks.filter(item => !item.parent) : [];
    const fields = (isNew ?
      field('项目名称', input('projectName', plan.name, 'required maxlength="80" autofocus'), true) +
      projectLocationField(ctx.saveLocation) +
      field('项目说明', textarea('description', plan.description, '目标与范围'), true) +
      '<fieldset class="planner-dates" data-date-scope>' + dateFields(start, projectEnd) + '</fieldset>' :
      '<strong class="planner-target">' + esc(target) + '</strong>') +
      (roots.length ? field('将没有前置的任务接在以下母任务之后（仅本机选择）',
        select('predecessor', option('', '独立开始') + roots.map(t => option(t.id, t.title)).join('')), true) : '') +
      note('展开任务可编辑。移除前置任务会解除对应的前置关系。' +
        (ctx.parentDone ? '原任务已完成，添加子任务后仍保留其完成状态。' : '')) +
      '<div class="planner-review"><strong class="planner-count" role="status"></strong>' +
      '<button type="button" data-plan="inspect" title="定位下一项排期提醒" hidden></button>' +
      secondary('toggle','全部收起') + '</div>' +
      plan.tasks.map((task, index) => taskRow(task, index, ctx)).join('');
    modal('检查规划草稿', formBody('planner-preview', fields,
      secondary('back', '返回修改目标') + cancelButton() + submitButton(isNew ? '确认创建项目' : '确认添加任务')));
    const form = dialog.querySelector('#planner-preview');
    explicitAction(form);
    bindReview(form,ctx);
    form.querySelector('[data-plan="back"]').onclick = () => {
      if (isNew) ctx.saveLocation = form.elements.saveLocation.value;
      compose({...ctx},{plan:true, form, scroll:dialog.scrollTop});
    };
    form.addEventListener('invalid', event => {
      const details = event.target.closest('.planner-task');
      if (details) details.open = true;
    }, true);
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.hasAttribute('data-creating')) return;
      if (pendingSync) return fail(form,syncNotice);
      try { await apply(form, ctx); }
      catch (error) {
        fail(form, error.message);
        if (error.field) {
          for (let detail=error.field.closest('details'); detail; detail=detail.parentElement.closest('details')) detail.open = true;
          error.field.focus();
          error.field.scrollIntoView({block:'center'});
        }
      }
    };
  }

  async function apply(form, ctx) {
    if (ctx.projectId !== state.selected) throw Error('当前项目已更改，请重新打开规划。');
    const next = structuredClone(state);
    const isNew = ctx.mode === 'project';
    let project = next.projects.find(item => item.id === ctx.projectId);
    if (isNew) {
      const name = form.elements.projectName.value.trim();
      if (!name) throw Error('请填写项目名称。');
      const dates = readDates(form.querySelector('.planner-dates'));
      project = makeProject(name, form.elements.description.value.trim(), false, {...dates, role: ctx.role});
      next.projects.push(project);
      next.selected = project.id;
    }
    if (ctx.taskId && !project.tasks.some(item => item.id === ctx.taskId)) throw Error('原任务已被删除。');
    let number = project.tasks.reduce((max, item) => Math.max(max, item.number), 0);
    const before = project.tasks.length;
    const ids = new Map();
    for (const row of rowsIn(form)) {
      const fields = row.elements;
      const title = fields.title.value.trim();
      if (!title) throw Object.assign(Error('请填写任务名称。'),{field:fields.title});
      let dates;
      try { dates = readDates(row); }
      catch (error) { throw Object.assign(error,{field:fields.due}); }
      const extras = {};
      for (const [key] of ROLES[ctx.role].extra || []) {
        if (fields[key].value.trim()) extras[key] = fields[key].value.trim();
      }
      const children = childTitles(fields);
      if (children.length > 8 || children.some(value => value.length > 120)) {
        throw Object.assign(Error('每项任务可生成 8 个子任务，每个名称最多 120 字。'),{field:fields.children});
      }
      const add = (title, parent, dependency) => {
        const item = {id: uid(), number: ++number, title, phase: fields.phase.value.trim(), parent, dependency,
          ...dates, ...extras, priority: 'P2', status: 'todo', completedOn: '', milestone: false, progressLog: [], description: ''};
        project.tasks.push(item);
        return item.id;
      };
      const id = add(title, ctx.taskId, ids.get(fields.after.value) || form.elements.predecessor?.value || '');
      ids.set(row.dataset.index, id);
      for (const child of children) add(child, id, '');
    }
    const count = project.tasks.length - before;
    if (!count) throw Error('至少保留一项任务。');
    if (isNew) {
      // A provider may echo a credential in a generated field. Never forward
      // that value to a different workspace, even if it looks like plain text.
      const target=form.elements.saveLocation;
      if (target.hasAttribute('data-paired') && (target.value==='server')!==AgentClient.hub &&
          connection.key.length>=8 && JSON.stringify(project).includes(connection.key))
        throw Error('草稿中包含本次接口的密钥，请移除后再交给另一工作区。');
      return createNewProject(form,validateWorkspace(next),count);
    }
    if (!await persist(validateWorkspace(next))) throw Error('保存失败，请检查本地存储。草稿已保留。');
    dialog.close();
    ganttOffset = 0;
    route(ctx.taskId || !VIEWS.tree ? 'tasks' : 'tree');
    toast('已添加 ' + count + ' 项任务');
  }

  return (mode = 'project', taskId = '') => {
    if (!Object.hasOwn(labels, mode)) return;
    if (mode === 'settings') return settings();
    const project = currentProject();
    const parent = mode === 'subtasks' ? project.tasks.find(t => t.id === taskId) : null;
    if (mode === 'subtasks' && !parent) return toast('原任务不存在，请重新选择。');
    const target = mode === 'project' ? '' : parent?.title || project.name;
    const limit = mode === 'project' ? '' : parent?.due || project.due;
    const original = mode === 'project' && dialog.open ? dialog.querySelector('#project-form[data-edit="false"]') : null;
    const draft = original?.elements;
    const goal = draft ? [draft.name.value.trim(), draft.description.value.trim()].filter(Boolean).join('\n').slice(0,6000) : '';
    const start = draft?.start.value || today();
    const due = draft?.due.value || limit;
    compose({mode, target, role: draft?.role.value || activeRole(), projectId: project.id, taskId: parent?.id || '', parentDone: parent?.status === 'done',
      goal, start, due: due && due >= start ? due : '', saveLocation:draft?.saveLocation.value},
      original ? {form:original,dirty:hasEdits(),scroll:dialog.scrollTop} : null);
  };
})();
