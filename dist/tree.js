// Subtasks determine progress. Only the separate predecessor links determine the drawing.
function taskStatsById(project) {
  const stats = new Map();
  const pending = new Map();
  const byId = new Map(project.tasks.map(t => [t.id, t]));
  for (const t of project.tasks) {
    stats.set(t.id, {total: 0, done: 0, percent: 0});
    if (t.parent) pending.set(t.parent, (pending.get(t.parent) || 0) + 1);
  }
  // Process from the leaves up. No recursion, even on deeply nested imports.
  const queue = project.tasks.filter(t => !pending.has(t.id));
  for (const t of queue) {
    const s = stats.get(t.id);
    const done = s.total ? s.done : Number(t.status === 'done');
    s.percent = Math.round(done / (s.total || 1) * 100);
    if (!t.parent || !byId.has(t.parent)) continue;
    const parent = stats.get(t.parent);
    parent.total += s.total || 1;
    parent.done += done;
    pending.set(t.parent, pending.get(t.parent) - 1);
    if (pending.get(t.parent) === 0) queue.push(byId.get(t.parent));
  }
  return stats;
}

function taskStats(project, task) {
  return taskStatsById(project).get(task.id) || {total: 0, done: 0, percent: 0};
}

function treeModel(project) {
  const all = new Map(project.tasks.map(t => [t.id, t]));
  const nodes = new Map(project.tasks.filter(t => !t.parent).map(task => [task.id, {task, next: []}]));
  const root = {next: []};
  let linkedSubtask = false, conflict = false;
  const owners = new Map();
  function ownerOf(id) {
    if (nodes.has(id)) return nodes.get(id);
    const path = [];
    while (all.has(id) && !nodes.has(id) && !owners.has(id)) {
      path.push(id);
      owners.set(id, null);
      id = all.get(id).parent;
    }
    const owner = nodes.get(id) || owners.get(id);
    for (const key of path) owners.set(key, owner);
    return owner;
  }
  for (const node of nodes.values()) {
    const dep = node.task.dependency;
    if (all.get(dep)?.parent) linkedSubtask = true;
    node.prev = ownerOf(dep) || root;
  }
  // Old workspaces may point at a subtask. Mapping those links to their owners
  // can introduce a cycle even if both original graphs were individually acyclic.
  const seen = new Set([root]);
  for (const node of nodes.values()) {
    const path = new Set();
    let cur = node;
    while (!seen.has(cur)) {
      if (path.has(cur)) {
        cur.prev = root;
        conflict = true;
        break;
      }
      path.add(cur);
      cur = cur.prev;
    }
    for (const item of path) seen.add(item);
  }
  for (const node of nodes.values()) node.prev.next.push(node);
  return {root, nodes, linkedSubtask, conflict, ownerOf};
}

function treeLayout(root, collapsed) {
  const stack = [{node: root, depth: 0}];
  const rows = [];
  let row = 0, maxDepth = 0;
  while (stack.length) {
    const {node, depth, first, last} = stack.pop();
    const folded = node.task && node.next.length > 0 && collapsed.has(node.task.id);
    const pos = {node, depth, row, first, last, folded, index: rows.length, down: 0, tail: 0};
    node.pos = pos;
    rows.push(pos);
    maxDepth = Math.max(maxDepth, depth);
    if (last) {
      node.prev.pos.down = row - node.prev.pos.row;
      node.prev.pos.tail = pos.index - node.prev.pos.index;
    }
    if (folded || !node.next.length) row++;
    else for (let i = node.next.length - 1; i >= 0; i--) {
      stack.push({node: node.next[i], depth: depth + 1, first: i === 0, last: i === node.next.length - 1});
    }
  }
  return {rows, height: row, width: maxDepth};
}

// View preferences live for this window only. Never write layout to the user's project.
const treeUI = {collapsed: new Set(), outline: false, zoom:100, target: '', focus: ''};
function treeLocate(taskId) {
  treeUI.target = taskId;
  treeUI.focus = 'edit-record';
}

// Follow the same preorder as the canvas, including folded branches.
function treeTaskOrder(root) {
  const tasks = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node.task) tasks.push(node.task);
    for (let i = node.next.length - 1; i >= 0; i--) stack.push(node.next[i]);
  }
  return tasks;
}

function treeNextPending(tasks, current) {
  const start = tasks.findIndex(task => task.id === current);
  for (let i = 1; i <= tasks.length; i++) {
    const task = tasks[(start + i) % tasks.length];
    if (task.status !== 'done') return task.id;
  }
  return '';
}

function treeMeter(percent, label) {
  return '<span class="jt-meter" role="meter" aria-label="' + esc(label) + '" aria-valuenow="' + percent +
    '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + percent + '%"></span></span>';
}

function treeCard(pos, project, stats, progress) {
  const {node, depth, first, last, row, down, tail, folded} = pos;
  const task = node.task;
  const style = '--depth:' + depth + ';--row:' + row + ';--down:' + down + ';--tail:' + tail;
  const stem = tail ? '<span aria-hidden="true" class="jt-stem"></span>' : '';
  if (!task) {
    return '<li class="jt-node jt-root" style="' + style + '">' + stem +
      '<span class="jt-label">项目进度</span><strong title="' + esc(project.name) + '">' + esc(project.name) + '</strong>' +
      '<span class="jt-root-meta">完成 ' + progress.done + ' / ' + progress.total + '<b>' + progress.percent + '%</b></span>' +
      treeMeter(progress.percent, '项目进度') + '</li>';
  }
  const s = stats.get(task.id);
  const id = esc(task.id), title = esc(task.title);
  const done = task.status === 'done';
  const late = isLate(task);
  const due = !task.due ? '无截止日期' : late ? '逾期 ' + -daysRemaining(task.due) + ' 天' :
    !done && task.due === today() ? '今天截止' : (task.due.slice(0, 4) === today().slice(0, 4) ? dateLabel(task.due) : task.due) + ' 截止';
  const previous = node.prev.task ? esc(recordNumber('tasks', node.prev.task)) : '';
  const progressText = s.total ? (!done && s.done === s.total ? '待确认' : s.percent + '%') : task.progressLog.length ? task.progressLog.length + ' 个进度点' : done ? '已完成' : '未完成';
  const foldButton = node.next.length ? '<button type="button" class="jt-fold" data-fold="' + id + '" aria-expanded="' + !folded +
    '" aria-label="' + (folded ? '展开' : '收起') + '后续任务 · ' + title + '" title="' + (folded ? '展开' : '收起') + '后续任务">' +
    node.next.length + icon(folded ? 'chevron-right' : 'chevron') + '</button>' : '';
  return '<li class="jt-node jt-task' + (first ? ' jt-first' : '') + (last ? ' jt-last' : '') +
    (done ? ' jt-done' : '') + (depth > 6 ? ' jt-deep' : depth === 6 ? ' jt-limit' : '') + '" style="' + style + '" data-node="' + id + '">' + stem +
    '<button type="button" class="jt-edit" data-action="edit-record" data-kind="tasks" data-id="' + id + '" title="' + title +
    '" aria-label="编辑任务 · ' + title + (previous ? '，前置 ' + previous : '') + '，' + esc(due) + '，' + progressText + '">' +
    '<span class="jt-head"><span class="jt-code">' + esc(recordNumber('tasks', task)) + '</span>' +
    (task.milestone ? '<span class="jt-milestone" title="里程碑">' + icon('diamond') + '</span>' : '') +
    '<span class="jt-due' + (late ? ' jt-late' : '') + '" title="' + esc(task.due) + '">' + esc(due) + '</span></span>' +
    '<strong>' + title + '</strong>' +
    '<span class="jt-detail">' + (depth > 6 ? '<span class="jt-prev">← ' + previous + '</span>' : '') +
    '<span>' + progressText + '</span></span>' + treeMeter(s.percent, s.total ? '子任务进度' : '任务进度') + '</button>' +
    completionControl('tasks', task, true) + foldButton +
    '<button type="button" class="jt-add" data-action="add-subtask" data-id="' + id + '" aria-label="添加子任务 · ' + title +
    '" title="添加子任务">' + icon('plus') + '子任务' + (s.total ? ' ' + s.done + '/' + s.total : '') + '</button>' +
    '<button type="button" class="jt-follow" data-action="follow-task" data-id="' + id + '" aria-label="添加后续任务 · ' + title +
    '" title="添加后续任务">' + icon('plus') + '</button></li>';
}

function treeView(project) {
  const model = treeModel(project);
  if (treeUI.project !== project.id) {
    treeUI.project = project.id;
    treeUI.cursor = '';
    treeUI.zoom = 100;
    treeUI.collapsed.clear();
    treeUI.known = null;
    treeUI.left = treeUI.top = 0;
  }
  if (treeUI.known && !treeUI.target) {
    const added = [...model.nodes.keys()].find(id => !treeUI.known.has(id));
    if (added) treeLocate(added);
  }
  treeUI.known = new Set(model.nodes.keys());
  for (const id of treeUI.collapsed) if (!model.nodes.get(id)?.next.length) treeUI.collapsed.delete(id);
  let target = model.ownerOf(treeUI.target);
  if (target) treeUI.target = target.task.id;
  while (target?.prev?.task) {
    target = target.prev;
    treeUI.collapsed.delete(target.task.id);
  }
  const header = pageHeader('进度树', '母任务按先后顺序连线，子任务进度汇总在母任务内。',
    button('新建母任务', 'new-record', 'plus', 'primary', 'data-kind="tasks"'));
  if (!model.nodes.size) return header + '<div class="panel">' +
    empty('从第一个母任务开始，用节点右侧的 ＋ 接上后续任务。', button('添加首个任务', 'new-record', 'plus', '', 'data-kind="tasks"')) + '</div>';

  const {rows, height, width} = treeLayout(model.root, treeUI.collapsed);
  const stats = taskStatsById(project);
  const progress = progressTotals(project.tasks.filter(t => !stats.get(t.id).total));
  const order = treeTaskOrder(model.root);
  treeUI.order = order;
  const pending = order.filter(task => task.status !== 'done').length;
  const options = order.map(task =>
    '<option value="' + esc(task.id) + '">' + esc(recordNumber('tasks', task)) + ' · ' + esc(task.title) + '</option>').join('');
  const note = model.conflict ? '前置关系汇总后形成循环，冲突分支已独立显示。' :
    model.linkedSubtask ? '指向子任务的前置关系已连接至所属母任务。' : '';
  return header + '<section class="jt-board" aria-label="项目进度树">' +
    '<div class="jt-tools"><span class="jt-summary"><b>' + model.nodes.size + '</b> 个母任务 · <b>' + (project.tasks.length - model.nodes.size) +
    '</b> 个子任务</span><button type="button" class="jt-next" title="按树的顺序循环定位未完成的母任务，含折叠分支和待确认任务"' +
    (pending ? '>下一个未完成 (' + pending + ')' : ' disabled>母任务已完成') +
    '</button><div class="jt-controls"><select aria-label="定位母任务" class="jt-jump"><option value="">定位母任务</option>' +
    options + '</select><button type="button" class="jt-expand"' + (treeUI.collapsed.size ? '' : ' disabled') + '>全部展开</button>' +
    '<button type="button" class="jt-switch" aria-pressed="' + treeUI.outline + '">' + (treeUI.outline ? '横向树' : '纵向树') + '</button></div></div>' +
    '<div class="jt-viewport" tabindex="0" aria-label="进度树画布" aria-description="拖动空白处移动画布，聚焦任务后用方向键切换节点。"><ol class="jt-canvas' + (treeUI.outline ? ' jt-outline' : '') +
    '" style="--rows:' + height + ';--cols:' + width + ';--zoom:' + treeUI.zoom/100 + '">' + rows.map(pos => treeCard(pos, project, stats, progress)).join('') +
    '</ol></div><div class="jt-help"><span>' + (note || '点击节点编辑 · 右侧 ＋ 添加后续任务') + '</span>' +
    '<div class="jt-view-controls"><button type="button" class="jt-origin">回到起点</button>' +
    '<div class="jt-zoom" role="group" aria-label="画布缩放"' + (treeUI.outline?' hidden':'') + '>' +
    '<button type="button" data-zoom="out" aria-label="缩小进度树" title="缩小">−</button>' +
    '<button type="button" data-zoom="reset" aria-label="恢复原始大小" title="恢复 100%">' + treeUI.zoom + '%</button>' +
    '<button type="button" data-zoom="in" aria-label="放大进度树" title="放大">＋</button>' +
    '<button type="button" data-zoom="fit" title="适应宽度，最小 50%">适宽</button>' +
    '</div></div></div></section>';
}

function bindTreeZoom(board,viewport) {
  const canvas = viewport.querySelector('.jt-canvas');
  const tools = board.querySelector('.jt-zoom');
  function syncControls() {
    tools.querySelector('[data-zoom=reset]').textContent = treeUI.zoom+'%';
    tools.querySelector('[data-zoom=out]').disabled = treeUI.zoom<=50;
    tools.querySelector('[data-zoom=in]').disabled = treeUI.zoom>=150;
  }
  syncControls();
  board.querySelector('.jt-origin').onclick = () => {
    treeUI.cursor = '';
    viewport.scrollTo(0,0);
    treeUI.left = treeUI.top = 0;
    viewport.focus({preventScroll:true});
  };
  tools.onclick = e=>{
    const action = e.target.closest('[data-zoom]')?.dataset.zoom;
    if (!action) return;
    const rect = canvas.getBoundingClientRect();
    const x = viewport.scrollLeft ? viewport.clientWidth/2 : 0;
    const y = viewport.scrollTop ? viewport.clientHeight/2 : 0;
    const centerX = (viewport.scrollLeft+x)/rect.width;
    const centerY = (viewport.scrollTop+y)/rect.height;
    const fit = action==='fit';
    const next = fit ? Math.min(100,Math.floor(treeUI.zoom*(viewport.clientWidth-2)/rect.width)) :
      action==='reset' ? 100 : treeUI.zoom + (action==='in'?10:-10);
    treeUI.zoom = Math.max(50,Math.min(150,next));
    canvas.style.setProperty('--zoom',treeUI.zoom/100);
    const after = canvas.getBoundingClientRect();
    viewport.scrollTo(fit ? 0 : centerX*after.width-x,centerY*after.height-y);
    treeUI.left = viewport.scrollLeft;
    treeUI.top = viewport.scrollTop;
    syncControls();
    if (fit && viewport.scrollWidth>viewport.clientWidth+1) toast('分支较长，可拖动画布或切换为纵向树。');
  };
}

function treeMounted() {
  const board = document.querySelector('.jt-board');
  if (!board) {
    treeUI.target = treeUI.focus = '';
    return;
  }
  const viewport = board.querySelector('.jt-viewport');
  const nodes = [...board.querySelectorAll('[data-node]')];
  bindTreeZoom(board,viewport);
  viewport.addEventListener('focusin', e => {
    const node = e.target.closest('[data-node]');
    if (node) treeUI.cursor = node.dataset.node;
  });
  const focusTask = (node, control) => {
    if (!node) return;
    control?.focus({preventScroll: true});
    const rect = node.getBoundingClientRect(), frame = viewport.getBoundingClientRect();
    if (rect.top < frame.top + 8 || rect.bottom > frame.bottom - 8) viewport.scrollTop += rect.top - frame.top - (frame.height - rect.height) / 2;
    if (rect.left < frame.left + 16 || rect.right > frame.right - 16) viewport.scrollLeft += rect.left - frame.left - (frame.width - rect.width) / 2;
  };
  viewport.scrollTo(treeUI.left, treeUI.top);
  viewport.addEventListener('scroll', () => {
    if (!viewport.isConnected) return;
    treeUI.left = viewport.scrollLeft;
    treeUI.top = viewport.scrollTop;
  });
  // Touchpads and touch screens scroll natively. Mouse users can drag blank space.
  let pan;
  viewport.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('.jt-node')) return;
    if (e.offsetX >= viewport.clientWidth && e.target === viewport) return;
    if (e.offsetY >= viewport.clientHeight && e.target === viewport) return;
    pan = {x: e.clientX + viewport.scrollLeft, y: e.clientY + viewport.scrollTop};
    viewport.setPointerCapture(e.pointerId);
    viewport.classList.add('jt-panning');
  });
  viewport.addEventListener('pointermove', e => {
    if (pan && viewport.hasPointerCapture(e.pointerId)) viewport.scrollTo(pan.x - e.clientX, pan.y - e.clientY);
  });
  viewport.addEventListener('lostpointercapture', () => {
    pan = undefined;
    viewport.classList.remove('jt-panning');
  });
  if (treeUI.target) {
    const node = nodes.find(el => el.dataset.node === treeUI.target);
    const selector = treeUI.focus === 'fold' ? '.jt-fold' : treeUI.focus === 'check' ? 'input[type="checkbox"]' : '.jt-edit';
    focusTask(node, node?.querySelector(selector));
  } else if (treeUI.focus === 'switch') board.querySelector('.jt-switch').focus({preventScroll: true});
  else if (treeUI.focus === 'expand') viewport.focus({preventScroll: true});
  treeUI.target = treeUI.focus = '';
  board.querySelector('.jt-jump').addEventListener('change', e => {
    if (!e.target.value) return;
    treeLocate(e.target.value);
    render();
  });
  board.addEventListener('change', e => {
    if (e.target.dataset.change === 'completion') {
      treeUI.target = e.target.dataset.id;
      treeUI.focus = 'check';
    }
  });
  board.addEventListener('click', e => {
    const fold = e.target.closest('[data-fold]');
    if (fold) {
      const id = fold.dataset.fold;
      if (treeUI.collapsed.has(id)) treeUI.collapsed.delete(id);
      else treeUI.collapsed.add(id);
      treeUI.target = id;
      treeUI.focus = 'fold';
    } else if (e.target.closest('.jt-next')) {
      const id = treeNextPending(treeUI.order, treeUI.cursor);
      if (!id) return;
      const visible = nodes.find(node => node.dataset.node === id);
      if (visible) return focusTask(visible, visible.querySelector('.jt-edit'));
      treeLocate(id);
    } else if (e.target.closest('.jt-expand')) {
      treeUI.collapsed.clear();
      treeUI.focus = 'expand';
    } else if (e.target.closest('.jt-switch')) {
      treeUI.outline = !treeUI.outline;
      treeUI.left = treeUI.top = 0;
      const current = nodes.find(node=>node.dataset.node===treeUI.cursor);
      if (current) treeLocate(treeUI.cursor);
      else treeUI.focus = 'switch';
    } else return;
    render();
  });
  viewport.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !e.target.closest('.jt-edit')) return;
    const current = e.target.closest('[data-node]');
    const index = nodes.indexOf(current);
    const depth = node => Number(node.style.getPropertyValue('--depth'));
    let next;
    if (e.key === 'Home') next = nodes[0];
    else if (e.key === 'End') next = nodes.at(-1);
    else if (e.key === 'ArrowDown') next = nodes[index + 1];
    else if (e.key === 'ArrowUp') next = nodes[index - 1];
    else if (e.key === 'ArrowLeft') next = nodes.slice(0, index).findLast(node => depth(node) < depth(current));
    else if (e.key === 'ArrowRight') {
      const folded = current.querySelector('[aria-expanded="false"]');
      if (folded) folded.click();
      else if (nodes[index + 1] && depth(nodes[index + 1]) > depth(current)) next = nodes[index + 1];
    } else return;
    e.preventDefault();
    focusTask(next, next?.querySelector('.jt-edit'));
  });
}
