const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const api = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../dist/tree.js'), 'utf8'), api);
const task = (id, dependency = '', parent = '', status = 'todo') => ({id, dependency, parent, status});
const fields = stats => [stats.total, stats.done, stats.percent];

test('leaf completion is independent of notes, parent state and project order', () => {
  const project = {tasks: [
    task('d', '', 'b', 'done'), task('a', '', '', 'done'), task('b', '', 'a'),
    task('c', '', 'a', 'done'), task('e', '', 'b'), task('f', 'd')
  ]};
  const original = structuredClone(project);
  const stats = api.taskStatsById(project);
  assert.deepEqual(fields(stats.get('a')), [3, 2, 67]);
  assert.deepEqual(fields(stats.get('b')), [2, 1, 50]);
  assert.deepEqual(fields(stats.get('d')), [0, 0, 100]);
  assert.deepEqual(fields(stats.get('e')), [0, 0, 0]);
  const model = api.treeModel(project);
  assert.equal(model.nodes.size, 2);
  assert.equal(model.linkedSubtask, true);
  assert.equal(model.ownerOf('e').task.id, 'a');
  assert.equal(model.nodes.get('f').prev.task.id, 'a');
  assert.deepEqual(project, original);
  project.tasks[0].status = 'todo';
  project.tasks[4].progressLog = Array(150).fill({note: 'note'});
  assert.deepEqual(fields(api.taskStats(project, project.tasks[1])), [3, 1, 33]);
});

test('branch layout places one visible node per grid cell, including after collapse', () => {
  const {root} = api.treeModel({tasks: [
    task('a'), task('b', 'a'), task('c', 'a'), task('d', 'b'), task('e', 'b'), task('f')
  ]});
  const {rows, height, width} = api.treeLayout(root, new Set());
  assert.equal(height, 4);
  assert.equal(width, 3);
  const positions = Array.from(rows, p => [p.node.task?.id || '', p.row, p.depth, p.down, p.tail]);
  assert.deepEqual(positions, [
    ['', 0, 0, 3, 6], ['a', 0, 1, 2, 4], ['b', 0, 2, 1, 2], ['d', 0, 3, 0, 0],
    ['e', 1, 3, 0, 0], ['c', 2, 2, 0, 0], ['f', 3, 1, 0, 0]
  ]);
  const folded = api.treeLayout(root, new Set(['b']));
  assert.equal(folded.height, 3);
  assert.equal(folded.width, 2);
  assert.deepEqual(Array.from(folded.rows, p => p.node.task?.id || ''), ['', 'a', 'b', 'c', 'f']);
});

test('a projected cycle in old subtask links is displayed without editing the records', () => {
  const project = {tasks: [
    task('a', 'd'), task('b', 'c'), task('c', '', 'a'), task('d', '', 'b'), task('x', 'a')
  ]};
  const original = structuredClone(project);
  const {root, conflict} = api.treeModel(project);
  assert.equal(conflict, true);
  const {rows} = api.treeLayout(root, new Set());
  assert.deepEqual(Array.from(rows.slice(1), r => r.node.task.id).sort(), ['a', 'b', 'x']);
  assert.deepEqual(project, original);
});

test('long dependency and subdivision chains use iterative traversal', () => {
  const size = 12000;
  const project = {tasks: Array.from({length: size}, (_, i) => task('t' + i, i ? 't' + (i - 1) : ''))};
  const {root} = api.treeModel(project);
  assert.equal(api.treeLayout(root, new Set()).width, size);
  for (const t of project.tasks) { t.parent = t.dependency; t.dependency = ''; }
  project.tasks.at(-1).status = 'done';
  assert.deepEqual(fields(api.taskStats(project, project.tasks[0])), [1, 1, 100]);
});
