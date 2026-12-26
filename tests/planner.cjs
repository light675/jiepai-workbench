'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {once} = require('node:events');
const service = require('../edge-server.cjs');

const sample = {
  name: '制图练习', description: '按时交付', 
  tasks: [
    {title: '整理需求', phase: '准备', start: '2027-01-01', due: '2027-01-02', subtasks: ['列出尺寸', '核对约束']},
    {title: '绘制零件', after: 1, status: 'done', parent: 'outside', id: 'discard', progressLog: [{note: 'discard'}]}
  ],
  key: 'ignored', projects: [{id: 'discard'}]
};
const choices = text => JSON.stringify({choices: [{message: {content: text}}]});

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

test('planner local service with synthetic upstream', async t => {
  const calls = [];
  let upstreamResponse;
  let upstreamStatus = 200;
  const upstream = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    calls.push({url: req.url, authorization: req.headers.authorization, json: JSON.parse(raw)});
    if (upstreamStatus === 307) res.setHeader('Location', '/redirect-target');
    res.writeHead(upstreamStatus, {'Content-Type': 'application/json'}).end(upstreamResponse);
  });
  const address = await listen(upstream);
  const origin = await listen(service);
  t.after(() => {
    service.close();
    upstream.close();
    service.closeAllConnections();
    upstream.closeAllConnections();
  });
  const input = {address, key: 'example-planner-key', model: 'unit-test', role: 'cad', mode: 'project',
    goal: '零件装配图', target: '', start: '2027-01-01', due: '2027-01-03', unrelated: 'private-field'};
  async function send(overrides = {}, expected = 200, custom = {}) {
    const data = typeof overrides === 'string' ? overrides : JSON.stringify({...input, ...overrides});
    const response = await fetch(origin + '/api/plan', {method: 'POST', headers: {Origin: origin,
      'Content-Type': 'application/json', 'X-Jiepai-Plan': '1', ...custom}, body: data});
    const text = await response.text();
    assert.equal(response.status, expected, text);
    assert(!text.includes(input.key));
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    return JSON.parse(text);
  }

  await t.test('preserves health and serves only whitelisted assets', async () => {
    assert.equal(await (await fetch(origin + '/health')).text(), 'jiepai-edge-workspace');
    for (const file of ['/planner.js', '/planner.css']) assert.equal((await fetch(origin + file)).status, 200);
    assert.equal((await fetch(origin + '/ai-service.cjs')).status, 404);
    assert.equal((await fetch(origin + '/api/plan')).status, 405);
  });

  await t.test('invalid or cross-origin payloads never reach the model', async () => {
    await send({}, 403, {Origin: 'https://example.org'});
    await send({}, 403, {'X-Jiepai-Plan': ''});
    await send({}, 415, {'Content-Type': 'text/plain'});
    await send('x'.repeat(66000), 413);
    await send('{', 400);
    for (const bad of ['http://example.org/v1','http://127.0.0.2/v1', 'http://localhost.example.org',
      'https://a:b@example.org', 'https://example.org/?key=abc', 'ftp://example.org', 'https://example.org/#fragment']) {
      await send({address: bad}, 400);
    }
    await send({address: 'https://example.org/v1', key: ''}, 400);
    for (const invalid of [{key: 'no\r\nheaders'}, {model: ''}, {start: '2026-02-29'}, {due: '1999-01-01'},
      {goal: ' '}, {goal: 'a'.repeat(6001)}, {mode: 'delete'}, {role: 'toString'}]) await send(invalid, 400);
    assert.equal(calls.length, 0);
  });

  await t.test('only permitted fields enter the prompt and leave the service', async () => {
    upstreamResponse = choices('\x60\x60\x60json\n' + JSON.stringify(sample) + '\n\x60\x60\x60');
    const {plan} = await send();
    assert.equal(plan.name, sample.name);
    assert.equal(plan.tasks[1].after, 1);
    assert.equal(plan.tasks[0].start, input.start);
    assert.equal(plan.tasks[1].due, input.due);
    assert.deepEqual(plan.tasks[0].subtasks, sample.tasks[0].subtasks);
    assert.deepEqual(Object.keys(plan.tasks[1]).sort(), ['after', 'due', 'phase', 'start', 'subtasks', 'title']);
    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call.url, '/v1/chat/completions');
    assert.equal(call.authorization, 'Bearer ' + input.key);
    assert.equal(call.json.model, input.model);
    assert.equal(call.json.stream, false);
    assert(!JSON.stringify(call.json).includes(input.key));
    assert(!JSON.stringify(call.json).includes(input.unrelated));
    assert(call.json.messages[1].content.includes('CAD'));
    assert(call.json.messages[1].content.includes(input.goal));
  });

  await t.test('local service can run without a key and accepts a complete endpoint', async () => {
    upstreamResponse = choices(JSON.stringify({tasks:[{title:'复习'}]}));
    const {plan} = await send({mode:'subtasks', target:'数学', role:'student', key:'',
      address:address.replace('127.0.0.1','localhost') + '/v2/chat/completions/'});
    assert.equal(plan.tasks[0].title, '复习');
    assert.equal(calls.at(-1).url, '/v2/chat/completions');
    assert.equal(calls.at(-1).authorization, undefined);
    assert(calls.at(-1).json.messages[1].content.includes('数学'));
  });

  await t.test('role fields are restricted to the requested profession and its enums', async () => {
    upstreamResponse = choices(JSON.stringify({tasks: [{title:'示例', subject:'数学', studyType:'考试',
      drawing:'A-01', revision:'A', review:'校对', moduleName:'登录', branch:'feature/auth'},
      {title:'错误选项', studyType:'other', review:'other', branch:42}]}));
    for (const [role, fields] of Object.entries({general:[], student:['subject','studyType'],
      cad:['drawing','revision','review'], code:['moduleName','branch']})) {
      const {plan} = await send({mode:'tasks', role});
      for (const name of ['subject','studyType','drawing','revision','review','moduleName','branch']) {
        assert.equal(Object.hasOwn(plan.tasks[0], name), fields.includes(name));
        assert(!Object.hasOwn(plan.tasks[1], name));
      }
    }
  });

  await t.test('rejects invalid plans, malformed responses and oversized bodies', async () => {
    for (const task of [{title:''},{title:'循环', after:1},{title:'逆序', start:'2027-01-05', due:'2027-01-03'},
      {title:'无效', due:'2027-02-31'}, {title:'无效', subtasks:[{}]}, {title:input.key}]) {
      upstreamResponse = choices(JSON.stringify({name:'练习', tasks:[task]}));
      await send({}, 502);
    }
    upstreamResponse = choices(JSON.stringify(sample));
    await send({mode:'subtasks'}, 502);
    for (const body of ['not json', choices('explanation'), choices('{}'), 'x'.repeat(270000)]) {
      upstreamResponse = body;
      await send({}, 502);
    }
  });

  await t.test('does not mirror upstream errors or follow a redirect', async () => {
    upstreamResponse = 'Do not display ' + input.key;
    for (const status of [401, 403, 429, 500, 307]) {
      upstreamStatus = status;
      const before = calls.length;
      const {error} = await send({}, 502);
      assert(!error.includes('Do not display'));
      assert.equal(calls.length, before + 1);
    }
  });
});
