'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{parse}=require('../../agent/rule-language.cjs');
const now=Date.parse('2026-12-27T03:00:00Z');
const draft=s=>parse(s,'Asia/Shanghai',now).spec;
test('V10-01 · 星期紧跟中文或数字时刻，日期与时间分开解读，不漂移到机器时区',()=>{
  for(const [s,from,kind='interval',limit=30] of [
    ['每周三九点零五分巡检','2026-12-30T09:05'],['每周三9:30巡检','2026-12-30T09:30'],
    ['每隔两周星期五下午3点巡检','2027-01-01T15:00'],['每个工作日早上九点巡检','2026-12-28T09:00'],
    ['每周五晚上六点汇报进度，最多三次','2027-01-01T18:00','interval',3],
    ['明天中午十一点备份','2026-12-28T11:00','once',1],['2026-12-30 09:30 测试审查','2026-12-30T09:30','once',1],
    ['明天下午两点半备份','2026-12-28T14:30','once',1],['每天凌晨十二点备份','2026-12-28T00:00'],
    ['每两小时备份，错过补跑一次','2026-12-27T13:00']
  ]){
    const d=draft(s);
    assert.equal(d.schedule.from,from,s);assert.equal(d.schedule.kind,kind);assert.equal(d.maxRuns,limit);
  }
  const d=draft('每隔两周星期五下午3点巡检');assert.equal(d.schedule.unit,'week');assert.equal(d.schedule.every,2);
  assert.equal(draft('每两小时备份，错过补跑一次').schedule.missed,'merge');
  const w=draft('每个工作日九点巡检');w.schedule.window.days.pop();
  assert.deepEqual(draft('每个工作日九点巡检').schedule.window.days,[1,2,3,4,5]);
});
test('V10-01 · 保留多个指标的顺序、操作符及且或关系，不把条件“时”识别成整点',()=>{
  const a=draft('当完成率>=80%且未解决缺陷小于1时提醒我');
  assert.equal(a.schedule.kind,'condition');assert.equal(a.combine,'all');assert.equal(a.stableSeconds,30);
  assert.deepEqual(a.filters,[{field:'progress',op:'ge',value:80},{field:'defects',op:'lt',value:1}]);
  const b=draft('每个工作日九点进度≥八十%或失败数>2时提醒我');
  assert.equal(b.schedule.kind,'interval');assert.equal(b.combine,'any');assert.equal(b.stableSeconds,0);
  assert.deepEqual(b.filters,[{field:'progress',op:'ge',value:80},{field:'failures',op:'gt',value:2}]);
  const c=draft('当进度达到了80%且在途运行等于零且待验收运行小于等于五时巡检');
  assert.deepEqual(c.filters,[{field:'progress',op:'ge',value:80},{field:'active',op:'eq',value:0},{field:'pending',op:'le',value:5}]);
});
test('V10-01 · 否定、双事件、超范围数值、混合逻辑和未识别的时间限制不得降级成更宽松的动作',()=>{
  for(const text of [
    '每周二、周五九点巡检','每周一至五九点巡检','明天早上9点和下午3点巡检','每小时和每天巡检','每月15号9点备份',
    '明天或后天九点巡检','每天晚上十二点巡检','当进度达到91.2%时提醒我','当进度达到101%时提醒我','当失败数等于3%时通知我',
    '每天九点吞吐率达到50%时提醒我','每天九点失败数>0或进度<50且在途运行=2时巡检','每周三九点巡检，最多零次',
    '每隔30分钟汇报进度，不用提醒我','故障恢复或额度预警时提醒我','每天 9 点 <script> 备份','早上九点停止巡检',
    '每两小时执行备份，节假日除外','明天九点备份，最多两次','每半小时汇报进度','工作日九点不要备份'
  ])assert.throws(()=>draft(text),{code:'INVALID'},text);
});
