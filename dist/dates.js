// The calendar date is persisted. Remaining days are always relative to today in Shanghai.
function scheduleHint(start,due,milestone) {
  if (!due) return milestone ? '里程碑需要截止日期' : '';
  if (!isDate(due) || (start && !isDate(start))) return '';
  if (start && start>due) return '截止日期早于开始日期';
  const weekday = '周'+'日一二三四五六'[new Date(dayNumber(due)*DAY).getUTCDay()];
  return weekday + '截止' + (start && !milestone ? ' · 含首尾共 '+(dayNumber(due)-dayNumber(start)+1)+' 天' : '');
}
function dateFields(start = today(), due = '', {hideStart = false, milestone = false} = {}) {
  const limits = 'min="0001-01-01" max="9999-12-31"';
  const remaining = due ? dayNumber(due) - dayNumber(today()) : '';
  const shortcuts = [['0','今天'],['1','明天'],['7','7 天后'],['','清除']];
  return '<div class="date-fields' + (hideStart ? ' no-start' : '') + '">' +
    (hideStart ? '' : field('开始日期', input('start', milestone ? due : start, limits + (milestone ? ' readonly' : ''), 'date'))) +
    field('截止日期', input('due', due, limits, 'date')) +
    field('剩余天数', input('remaining', remaining,
      'step="1" placeholder="0 为今天" title="从今天起算，负数表示逾期天数" autocomplete="off"', 'number')) +
    '<div class="due-presets"><div role="group" aria-label="快捷设置截止日期"><span>截止</span>' +
    shortcuts.map(([offset,label])=>'<button type="button" data-quick-due="' + offset + '" aria-label="' +
      (offset ? label+'截止' : '清除截止日期') + '">' + label + '</button>').join('') +
    '</div><span role="status">' + scheduleHint(hideStart?'':milestone?due:start,due,milestone) + '</span></div></div>';
}

function dueFromRemaining(value) {
  if (value === '') return '';
  const days = Number(value);
  if (!Number.isSafeInteger(days)) throw new Error('剩余天数需填写整数。');
  const target = dayNumber(today()) + days;
  if (target < dayNumber('0001-01-01') || target > dayNumber('9999-12-31')) {
    throw new Error('剩余天数超出可用的日期范围。');
  }
  return dateOf(target);
}

function readDates(form) {
  const {start, due, remaining, milestone} = form.elements;
  if (remaining.validity.badInput) throw new Error('剩余天数需填写整数。');
  if (start?.validity.badInput || due.validity.badInput || !isDate(due.value) || !isDate(start?.value ?? '')) {
    throw new Error('请填写有效的日期。');
  }
  // Keep an absolute date fixed when a dialog stays open across midnight.
  const calculated = dueFromRemaining(remaining.value);
  const end = due.value || calculated;
  if (milestone?.checked && !end) throw new Error('里程碑需要设置截止日期。');
  const first = milestone?.checked ? end : start?.value ?? '';
  if (first && end && first > end) throw new Error('截止日期需在开始日期当天或之后。');
  return {start: first, due: end};
}

function syncDateFields(event) {
  const control = event.target;
  const form = control.closest?.('fieldset[data-date-scope]') || control.form;
  if (!form || !['start','due', 'remaining', 'milestone'].includes(control.name) || !form.querySelector('.date-fields')) return;
  const {start, due, remaining, milestone} = form.elements;
  const hint = form.querySelector('.due-presets [role=status]');
  function updateHint(error) {
    if (!hint) return;
    hint.textContent = error || scheduleHint(start?.value,due.value,milestone?.checked);
    hint.classList.toggle('late',Boolean(error || (milestone?.checked && !due.value) || (start?.value && due.value && start.value>due.value)));
  }
  if (control===start) return updateHint(remaining.validationMessage);
  remaining.setCustomValidity('');
  if (control === remaining) {
    if (remaining.validity.badInput) return updateHint('剩余天数需填写整数');
    try {
      due.value = dueFromRemaining(remaining.value);
    } catch (error) {
      remaining.setCustomValidity(error.message);
      return updateHint(error.message);
    }
  } else {
    if (control === milestone && milestone.checked && !due.value) due.value = start.value || today();
    remaining.value = due.value ? dayNumber(due.value) - dayNumber(today()) : '';
  }
  if (start && milestone?.checked) {
    if (!start.readOnly) start.dataset.beforeMilestone = start.value;
    start.readOnly = true;
    start.value = due.value;
  } else if (start?.readOnly && milestone) {
    start.readOnly = false;
    start.value = start.dataset.beforeMilestone ?? start.value;
    delete start.dataset.beforeMilestone;
  }
  updateHint();
}

document.addEventListener('input', syncDateFields);
document.addEventListener('change', syncDateFields);
document.addEventListener('click',event=>{
  const preset = event.target.closest('[data-quick-due]');
  if (!preset) return;
  const due = preset.closest('.date-fields').querySelector('[name=due]');
  due.value = dueFromRemaining(preset.dataset.quickDue);
  due.dispatchEvent(new Event('input',{bubbles:true}));
  due.dispatchEvent(new Event('change',{bubbles:true}));
});

// Offsets count days in both scales, so changing granularity keeps the chosen date.
function timelineRange(scale, offset, base = dayNumber(today())) {
  const week = scale === 'week';
  const unit = week ? 7 : 1;
  const tick = week ? 88 : 45;
  const columns = week ? 12 : 22;
  const min = dayNumber('0001-01-01');
  const max = dayNumber('9999-12-31');
  const anchor = Math.min(max,Math.max(min,base+offset));
  const monday = anchor - (new Date(anchor*DAY).getUTCDay()+6)%7;
  const first = week ? monday - 14 : anchor - 7;
  const start = Math.max(min,Math.min(first,max+1-columns*unit));
  return {unit,tick,columns,base,anchor,start,end:start+columns*unit,min,max,step:week ? 49 : 14};
}
