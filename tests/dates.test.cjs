const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const source = ['data.js', 'dates.js'].map(file =>
  readFileSync(join(__dirname, '..', 'dist', file), 'utf8')
).join('\n');

function setup(time = '2026-12-26T16:05:00Z') {
  const events = {};
  let now = time;
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return Date.parse(now); }
  }
  const api = vm.runInNewContext(source + `
    ;({STORAGE_KEY, makeProject, demoWorkspace, validateWorkspace, dateFields, readDates, today})
  `, {
    Date: FixedDate,
    document: {addEventListener(name, callback) { events[name] = callback; }},
    field: (label, control) => '<label>' + label + control + '</label>',
    input: (name, value, attrs, type) => '<input name="' + name + '" value="' + value + '" type="' + type + '" ' + attrs + '>'
  });
  return {...api, events, setTime(value) { now = value; }};
}

function makeForm(api, {start = api.today(), due = '', noStart = false} = {}) {
  const form = {elements: {}, querySelector: selector => selector === '.date-fields'};
  const add = (name, value) => {
    form.elements[name] = {
      name, form, value, dataset: {}, validity: {badInput: false},
      setCustomValidity(message) { this.message = message; }
    };
  };
  if (!noStart) {
    add('start', start);
    add('milestone', '');
  }
  add('due', due);
  add('remaining', '');
  form.change = (name, value, event = 'input') => {
    const target = form.elements[name];
    if (name === 'milestone') target.checked = value;
    else target.value = String(value);
    api.events[event]({target});
  };
  form.change('due', due);
  return form;
}

test('new projects and date editors use the Shanghai calendar even when UTC still shows yesterday', () => {
  const api = setup();
  assert.equal(api.today(), '2026-12-27');
  const project = api.makeProject('新项目', '');
  assert.equal(project.start, '2026-12-27');
  assert.equal(project.due, '');
  assert.equal(project.role, 'general');
  assert.match(api.dateFields(), /name="start" value="2026-12-27"/);
  assert.match(api.dateFields('', '2026-12-27'), /name="remaining" value="0"/);
  assert.match(api.dateFields('', '2026-12-25'), /name="remaining" value="-2"/);
  assert.doesNotMatch(api.dateFields('', '', {hideStart: true}), /name="start"/);
});

test('template dates respect a custom start date, short deadline, and single-day windows', () => {
  const api = setup();
  for (const due of ['2027-01-07', '2027-01-01', '']) {
    const project = api.makeProject('设计', '', true, {start: '2027-01-01', due, role: 'cad'});
    assert.equal(project.role, 'cad');
    assert.equal(project.tasks[0].start, project.start);
    assert.equal(project.tasks.at(-1).due, due || '2027-01-15');
    assert.equal(project.tasks[1].dependency, project.tasks[0].id);
    assert.ok(project.tasks.every(t => t.start <= t.due && (!due || t.due <= due)));
  }
});

test('dates and remaining days synchronize in both directions across years, zero and clearing', () => {
  const api = setup();
  const form = makeForm(api, {start: '2026-12-24'});
  const {remaining, due} = form.elements;
  form.change('due', '2027-01-01');
  assert.equal(Number(remaining.value), 5);
  form.change('remaining', '0');
  assert.equal(due.value, '2026-12-27');
  form.change('remaining', '-2', 'change');
  assert.equal(api.readDates(form).due, '2026-12-25');
  form.change('remaining', '');
  assert.equal(due.value, '');
  form.change('remaining', '8');
  assert.equal(due.value, '2027-01-04');
  form.change('due', '');
  assert.equal(remaining.value, '');
  assert.equal(api.readDates(form).due, '');
});

test('leap day, no-start editors and saving across midnight keep the selected calendar date', () => {
  const api = setup('2028-02-28T01:00:00Z');
  const form = makeForm(api, {noStart: true});
  form.change('remaining', '1');
  assert.equal(form.elements.due.value, '2028-02-29');
  form.change('due', '2028-03-01');
  assert.equal(Number(form.elements.remaining.value), 2);
  api.setTime('2028-02-28T16:10:00Z');
  assert.equal(api.readDates(form).due, '2028-03-01');
  assert.equal(api.readDates(form).start, '');
  form.change('remaining', '2');
  assert.equal(form.elements.due.value, '2028-03-02');
});

test('invalid dates, inverted intervals, invalid days and browser partial input cannot be saved', () => {
  const api = setup();
  const form = makeForm(api, {due: '2026-12-26'});
  assert.throws(() => api.readDates(form), /开始日期/);
  form.change('due', '2027-02-29');
  assert.throws(() => api.readDates(form), /有效的日期/);
  form.change('due', '');
  for (const value of ['1.2', 'abc', '999999999', '-999999999']) {
    form.change('remaining', value);
    assert.match(form.elements.remaining.message, /剩余天数/);
    assert.throws(() => api.readDates(form), /剩余天数/);
  }
  form.change('remaining', '2');
  assert.equal(form.elements.remaining.message, '');
  form.elements.remaining.validity.badInput = true;
  assert.throws(() => api.readDates(form), /整数/);
});

test('milestones lock both dates to the deadline and restore the previous start on cancellation', () => {
  const api = setup();
  const form = makeForm(api);
  form.change('milestone', true);
  assert.equal(form.elements.start.readOnly, true);
  assert.equal(form.elements.due.value, '2026-12-27');
  form.change('remaining', '3');
  assert.equal(api.readDates(form).start, '2026-12-30');
  form.change('milestone', false, 'change');
  assert.equal(form.elements.start.readOnly, false);
  assert.equal(form.elements.start.value, '2026-12-27');
  form.change('milestone', true);
  form.change('due', '');
  assert.throws(() => api.readDates(form), /里程碑/);
});

test('v1-v3 migrations preserve projects, links, dates, progress notes, and round-trip cleanly', () => {
  const api = setup();
  assert.equal(api.STORAGE_KEY, 'jiepai-workspace-v1');
  for (const version of [1, 2, 3]) {
    const input = structuredClone(api.demoWorkspace());
    input.version = version;
    delete input.role;
    const project = input.projects[0];
    for (const key of ['start', 'due', 'role']) delete project[key];
    if (version === 1) project.tasks.forEach(t => { delete t.progressLog; });
    else project.tasks[0].progressLog = Array.from({length: 125}, (_, i) => ({
      note: '进度 ' + i, recordedAt: '2026-02-03T00:00:00.000Z'
    }));
    if (version !== 3) Object.assign(project.tasks[0], {owner: '旧字段', hours: 2, progress: 72, status: 'active'});
    const before = structuredClone(input);
    const migrated = api.validateWorkspace(input);
    assert.deepEqual(input, before);
    assert.equal(migrated.version, 3);
    const restored = migrated.projects[0];
    assert.equal(migrated.role, 'general');
    assert.equal(restored.role, 'general');
    assert.equal(restored.start, '2026-12-11');
    assert.equal(restored.due, '2027-01-06');
    assert.equal(restored.tasks[0].status, 'todo');
    assert.equal(restored.tasks[0].progressLog.length, version === 1 ? 0 : 125);
    assert.equal(restored.tasks[4].parent, project.tasks[4].parent);
    assert.equal(restored.tasks[7].dependency, project.tasks[7].dependency);
    assert.equal(restored.requirements[0].task, project.requirements[0].task);
    assert.equal(restored.defects[0].task, project.defects[0].task);
    const roundTrip = api.validateWorkspace(JSON.parse(JSON.stringify(migrated)));
    assert.deepEqual(structuredClone(roundTrip), structuredClone(migrated));
  }
});

test('explicit empty dates stay empty, mixed old bounds never create an invalid interval', () => {
  const api = setup();
  const state = api.demoWorkspace();
  const project = state.projects[0];
  project.start = '';
  project.due = '';
  for (const role of ['student', 'cad', 'code', 'general']) {
    project.role = state.role = role;
    assert.deepEqual(structuredClone(api.validateWorkspace(state)), structuredClone(state));
  }
  delete project.start;
  delete project.due;
  for (const task of project.tasks) task.start = task.due = '';
  project.tasks[0].start = '2027-02-03';
  project.tasks[1].due = '2027-01-02';
  const result = api.validateWorkspace(state);
  assert.equal(result.projects[0].start, '');
  assert.equal(result.projects[0].due, '');
  assert.doesNotThrow(() => api.validateWorkspace(result));
});

test('bad roles, dates, duplicate IDs, cycles and corrupt progress notes are rejected', () => {
  const api = setup();
  const valid = api.demoWorkspace();
  for (const mutate of [
    (p, state) => { state.role = 'hacker'; },
    p => { p.role = null; },
    p => { p.start = '2026-02-29'; },
    p => { p.start = '0000-12-31'; },
    p => { p.tasks[0].status = ['done']; },
    p => { p.requirements[0].priority = ['P1']; },
    p => { p.defects[0].severity = ['major']; },
    p => { p.due = '2020-12-24'; },
    p => { p.due = null; },
    p => { p.tasks[0].id = p.tasks[1].id; },
    p => { p.tasks[2].parent = p.tasks[4].id; },
    p => { p.tasks[2].dependency = p.tasks[7].id; },
    p => { p.tasks[1].progressLog.push({note: 'x', recordedAt: '2026-12-26'}); }
  ]) {
    const state = structuredClone(valid);
    mutate(state.projects[0], state);
    assert.throws(() => api.validateWorkspace(state), /备份/);
  }
});
