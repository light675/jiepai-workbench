'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../../agent/schedule.cjs');
const local=(from='2028-02-28T23:50',until='2028-03-03T07:00',extra={})=>({kind:'interval',tz:'Asia/Shanghai',from,until,every:10,unit:'minute',missed:'merge',...extra});
const iso=t=>new Date(t).toISOString().slice(0,16);
test('V10-02 · 业务时区与主机无关，跨月、闰日、跨午夜工作日归入起始日',()=>{
  const p=S.period({days:[1],from:'22:00',to:'06:15'}),s=S.normalize(local(undefined,undefined,{window:p}));
  assert.equal(iso(s.start),'2028-02-28T15:50');
  assert.ok(S.inside('2028-02-28T22:00',p));assert.ok(!S.inside('2028-02-28T21:59',p));
  assert.ok(S.inside('2028-02-29T06:14',p));assert.ok(!S.inside('2028-02-29T06:15',p));
  assert.ok(!S.inside('2028-02-28T06:14',p));
  assert.deepEqual(S.upcoming(s,s.start-1,3).map(d=>d.time),['2028-02-28T23:50','2028-02-29T00:00','2028-02-29T00:10']);
  assert.equal(S.next(s,s.start+1),s.start+10*S.minute);
  assert.equal(S.prev(s,s.start-1),null);
  assert.equal(S.next(s,s.end),null);
  assert.equal(S.prev(s,s.end),s.end-10*S.minute);
  assert.equal(S.epoch('2028-02-29T00:00','Asia/Kathmandu'),Date.parse('2028-02-28T18:15:00Z'));
});
test('AT-17 · 离线跨一年不逐项补发，合并最新一次，跳过晚到项，当前计划恰好到点仍执行',()=>{
  const s=S.normalize(local('2026-01-01T00:00','2029-01-01T00:00'));
  const through=S.epoch('2028-02-29T23:59',s.tz);
  const due=S.due(s,s.start,through);
  assert.equal(due.skip,false);assert.equal(due.missed,true);
  assert.equal(S.wall(due.planned,s.tz),'2028-02-29T23:50');
  assert.equal(S.wall(due.next,s.tz),'2028-03-01T00:00');
  assert.equal(S.due({...s,missed:'skip'},s.start,through).skip,true);
  assert.equal(S.due({...s,missed:'skip'},s.start,due.next+59999).skip,false);
  assert.equal(S.due(s,s.start,s.end).skip,true);
  assert.equal(S.due(s,due.next,through),null);
  const once=S.normalize({kind:'once',from:s.from,until:s.until,tz:'UTC',missed:'merge'});
  assert.equal(S.due(once,once.start,through).next,null);
  assert.equal(S.next(once,once.start+1),null);
});
test('V10-02 · 夏令时跳过不存在的日期分钟，重复时刻只取首次，绝对小时与当地每日分别验算',()=>{
  const tz='America/New_York';
  assert.equal(S.epoch('2027-03-14T02:30',tz),null);
  assert.equal(iso(S.epoch('2027-11-07T01:30',tz)),'2027-11-07T05:30');
  const daily=S.normalize(local('2027-03-13T02:30','2027-03-20T00:00',{every:1,unit:'day',tz}));
  assert.deepEqual(S.upcoming(daily,daily.start,3).map(x=>iso(x.at)),['2027-03-13T07:30','2027-03-15T06:30','2027-03-16T06:30']);
  const later=S.normalize(local('2027-11-06T01:30','2027-11-10T00:00',{every:1,unit:'day',tz}));
  assert.deepEqual(S.upcoming(later,later.start,3).map(x=>iso(x.at)),['2027-11-06T05:30','2027-11-07T05:30','2027-11-08T06:30']);
  assert.equal(iso(S.prev(later,Date.parse('2027-11-07T06:15Z'))),'2027-11-07T05:30');
  const hourly=S.normalize(local('2027-11-07T00:30','2027-11-07T03:20',{every:1,unit:'hour',tz}));
  assert.deepEqual(S.upcoming(hourly,hourly.start,6).map(x=>x.offset),[-240,-240,-300,-300]);
});
test('V10-01 · 严格校验时区日期与结构，零周期、伪日期、不存在的小时、重复工作日、脚本字段均不能保存',()=>{
  for(const x of [{from:'2027-02-29T12:00'},{tz:'not/a_zone'},{tz:'UTC+4'},{every:0},{unit:'month'},{missed:'replay'},
    {kind:'once'},{script:'anything'},{window:{from:'12:30',to:'25:15'}},{window:{days:[1,1],from:'00:00',to:'23:59'}},
    {from:'2027-03-14T02:30',tz:'America/New_York'}])assert.throws(()=>S.normalize({...local(),...x}));
});
