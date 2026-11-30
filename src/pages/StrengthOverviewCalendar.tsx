import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { addDays, startOfWeek, toIsoDate } from '../utils';
import type { StrengthDayStatus } from '../../shared/strength-day-status';

const periods = [['day', '日'], ['week', '周'], ['month', '月']] as const;
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
type Period = typeof periods[number][0];
const beijingDateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

function weekOffset(date: string) {
  return (new Date(`${date}T12:00:00`).getDay() + 6) % 7;
}

export function useStrengthOverviewCalendar() {
  const today = beijingDateFormat.format(new Date());
  const [date, setDate] = useState(today);
  const [period, setPeriod] = useState<Period>('day');
  const [monthPage, setMonthPage] = useState<number | null>(null);
  const [showMonth, setShowMonth] = useState(false);
  const [statusHint, setStatusHint] = useState<string | null>(null);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const monthStart = `${date.slice(0, 7)}-01`;
  const monthEnd = toIsoDate(new Date(year, month, 0, 12));
  const monday = startOfWeek(date);
  const half = monthPage ?? (month <= 6 ? 0 : 1);
  const from = period === 'month' ? monthStart : period === 'week' ? monday : date;
  const to = period === 'month' ? monthEnd : period === 'week' ? addDays(monday, 6) : date;

  function chooseDate(next: string) {
    if (!next) return;
    setDate(next);
    setMonthPage(null);
    setShowMonth(true);
  }

  function dayButton(day: string, label: string, statuses: Map<string, StrengthDayStatus> | null, weekday?: string) {
    const entry = statuses?.get(day);
    const status = entry?.status;
    const planned = entry?.status === '在训' && entry.hasPlan;
    const marker = planned ? day >= today ? 'planned' : entry?.actualComplete ? 'complete' : 'incomplete' : 'empty';
    const planHint = marker === 'complete' ? '已完成' : marker === 'incomplete' ? '未完成' : '有计划';
    const hint = statuses
      ? planned ? `在训 · ${planHint}` : status === '在训' ? '在训 · 待添加计划'
        : status ? `${status} · 无训练` : '未记录 · 无训练'
      : '无训练';
    return (
      <button
        type="button"
        key={day}
        aria-label={day}
        aria-description={hint}
        aria-pressed={date === day}
        onMouseEnter={() => setStatusHint(hint)}
        onFocus={() => setStatusHint(hint)}
        onBlur={() => setStatusHint(null)}
        onClick={() => {
          chooseDate(day);
          if (period === 'month') setPeriod('day');
          setStatusHint(hint);
        }}
      >
        {weekday && <span>{weekday}</span>}
        <strong>{label}</strong>
        <span className={`strength-calendar-status-dot ${marker}`} aria-hidden="true" />
      </button>
    );
  }

  const toolbar = (
    <div className="strength-calendar-controls">
      <input type="date" aria-label="训练日期" value={date} onChange={(event) => chooseDate(event.target.value)} />
      <div className="range-presets" role="group" aria-label="日历视图">
        {periods.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={period === value}
            className={period === value ? 'active' : undefined} onClick={() => {
              setPeriod(value);
              setMonthPage(null);
            }}>{label}</button>
        ))}
      </div>
    </div>
  );

  const months = Array.from({ length: 6 }, (_, index) => half * 6 + index + 1);
  function renderCalendar(days: StrengthDayStatus[] | null) {
    const statuses = days && new Map(days.map((day) => [day.date, day]));
    return (
    <section className="strength-calendar" aria-label="体能训练日历"
      onMouseLeave={() => setStatusHint(null)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setStatusHint(null);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setStatusHint(null);
      }}>
      <div className="strength-calendar-scroll">
        <div className="strength-calendar-strip">
          <button type="button" className="secondary-button" aria-label={period === 'month' ? '上一屏月份' : '上一周'}
            onClick={() => period === 'month' ? setMonthPage(0) : chooseDate(addDays(date, -7))}
            disabled={period === 'month' && half === 0}><ChevronLeft size={16} aria-hidden="true" /></button>
          {period === 'month' ? (
            <div className="strength-calendar-months" aria-label={`${year}年`}>
              {months.map((value) => (
                <button type="button" key={value} aria-pressed={value === month} onClick={() => {
                  if (value !== month) chooseDate(`${year}-${String(value).padStart(2, '0')}-01`);
                  setShowMonth(true);
                }}>{value}月</button>
              ))}
            </div>
          ) : (
            <div className="strength-calendar-week">
              {weekdays.map((weekday, index) => {
                const day = addDays(monday, index);
                return dayButton(day, day.slice(5), statuses, weekday);
              })}
            </div>
          )}
          <button type="button" className="secondary-button" aria-label={period === 'month' ? '下一屏月份' : '下一周'}
            onClick={() => period === 'month' ? setMonthPage(1) : chooseDate(addDays(date, 7))}
            disabled={period === 'month' && half === 1}><ChevronRight size={16} aria-hidden="true" /></button>
        </div>
        {period === 'month' && showMonth && months.includes(month) && (
          <div className="strength-calendar-week strength-calendar-month-grid" role="group" aria-label={`${year}年${month}月日期`}>
            {weekdays.map((weekday) => <span key={weekday}>{weekday}</span>)}
            {Array.from({ length: weekOffset(monthStart) }, (_, index) => <span key={index} aria-hidden="true" />)}
            {Array.from({ length: Number(monthEnd.slice(8)) }, (_, index) => dayButton(addDays(monthStart, index), String(index + 1), statuses))}
          </div>
        )}
      </div>
      {statusHint && <span className="strength-calendar-status-hint" aria-hidden="true">{statusHint}</span>}
    </section>
    );
  }
  return {
    date, from, to, period, chooseDate, renderCalendar, toolbar,
    calendarFrom: period === 'month' ? monthStart : monday,
    calendarTo: period === 'month' ? monthEnd : addDays(monday, 6),
  };
}
