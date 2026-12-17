import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { addDays, startOfWeek, toIsoDate } from '../utils';
import { strengthDayStatusLabel, type StrengthDayStatus } from '../../shared/strength-day-status';

type SpecialDates = { planned: Set<string>; recorded: Set<string> };
const periods = [
  ['day', '日'],
  ['week', '周'],
  ['month', '月'],
] as const;
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export type StrengthOverviewPeriod = (typeof periods)[number][0] | 'custom' | 'last6';
export const strengthOverviewPeriodLabel = {
  day: '当日',
  week: '本周',
  month: '本月',
  custom: '自定义期间',
  last6: '最近六次测试',
} as const;
const beijingDateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

function weekOffset(date: string) {
  return (new Date(`${date}T12:00:00`).getDay() + 6) % 7;
}

export function useStrengthOverviewCalendar(options?: {
  initialDate?: string;
  allowDate?: (next: string) => boolean;
  label?: string;
}) {
  const today = beijingDateFormat.format(new Date());
  const [date, setDate] = useState(options?.initialDate ?? today);
  const [period, setPeriod] = useState<StrengthOverviewPeriod>('day');
  const [monthPage, setMonthPage] = useState<number | null>(null);
  const [showMonth, setShowMonth] = useState(false);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const monthStart = `${date.slice(0, 7)}-01`;
  const monthEnd = toIsoDate(new Date(year, month, 0, 12));
  const monday = startOfWeek(date);
  const half = monthPage ?? (month <= 6 ? 0 : 1);
  // 全局日期只保留日/周/月；体能测试的自定义与最近六次是卡片局部模式，见 PhysicalTestModule。
  const from = period === 'month' ? monthStart : period === 'week' ? monday : date;
  const to = period === 'month' ? monthEnd : period === 'week' ? addDays(monday, 6) : date;

  function chooseDate(next: string) {
    if (!next || options?.allowDate?.(next) === false) return;
    if (next !== date) setDate(next);
    setMonthPage(null);
    setShowMonth(true);
  }

  function dayButton(
    day: string,
    label: string,
    statuses: Map<string, StrengthDayStatus> | null,
    special?: SpecialDates,
    weekday?: string
  ) {
    const entry = statuses?.get(day);
    const status = strengthDayStatusLabel(entry?.status);
    const planned = entry?.status === '在训' && entry.hasPlan;
    let marker = 'empty';
    if (planned) {
      if (day <= today && entry.actualComplete) marker = 'complete';
      else marker = day < today ? 'incomplete' : 'planned';
    }
    const planHint =
      marker === 'complete' ? '已完成' : marker === 'incomplete' ? '未完成' : '有计划';
    const recorded = special?.recorded.has(day);
    const scheduled = special?.planned.has(day);
    const hint = special
      ? [scheduled && '队伍有计划', recorded && '有实训记录'].filter(Boolean).join(' · ') || null
      : statuses
        ? planned
          ? `在训 · ${planHint}`
          : status === '在训'
            ? '在训 · 待添加计划'
            : `${status} · 无需添加训练计划`
        : null;
    return (
      <button
        type="button"
        key={day}
        aria-label={day}
        aria-description={hint ?? undefined}
        title={hint ?? undefined}
        aria-pressed={date === day}
        onClick={() => {
          chooseDate(day);
          if (period === 'month') setPeriod('day');
        }}
      >
        {weekday && <span>{weekday}</span>}
        <strong>{label}</strong>
        {special && hint && (
          <span
            className={'strength-calendar-status-dot ' + (recorded ? 'complete' : 'planned')}
            aria-hidden="true"
          />
        )}
        {!special && hint && (planned || status !== '在训') && (
          <span className={`strength-calendar-status-dot ${marker}`} aria-hidden="true" />
        )}
      </button>
    );
  }

  const toolbar = (
    <div className="strength-calendar-controls">
      <button
        type="button"
        className="primary-button strength-calendar-today"
        onClick={() => chooseDate(beijingDateFormat.format(new Date()))}
      >
        回到今日
      </button>
      <input
        type="date"
        aria-label="训练日期"
        value={date}
        onChange={(event) => chooseDate(event.target.value)}
      />
      <div className="range-presets" role="group" aria-label="日历视图">
        {periods.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={period === value}
            className={period === value ? 'active' : undefined}
            onClick={() => {
              setPeriod(value);
              setMonthPage(null);
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  const months = Array.from({ length: 6 }, (_, index) => half * 6 + index + 1);
  function renderCalendar(days: StrengthDayStatus[] | null, special?: SpecialDates) {
    const statuses = days && new Map(days.map((day) => [day.date, day]));
    return (
      <section className="strength-calendar" aria-label={options?.label ?? '体能训练日历'}>
        <div className="strength-calendar-scroll">
          <div className="strength-calendar-strip">
            <button
              type="button"
              className="secondary-button"
              aria-label={period === 'month' ? '上一屏月份' : '上一周'}
              onClick={() => (period === 'month' ? setMonthPage(0) : chooseDate(addDays(date, -7)))}
              disabled={period === 'month' && half === 0}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            {period === 'month' ? (
              <div className="strength-calendar-months" aria-label={`${year}年`}>
                {months.map((value) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={value === month}
                    onClick={() => {
                      if (value !== month)
                        chooseDate(`${year}-${String(value).padStart(2, '0')}-01`);
                      setShowMonth(true);
                    }}
                  >
                    {value}月
                  </button>
                ))}
              </div>
            ) : (
              <div className="strength-calendar-week">
                {weekdays.map((weekday, index) => {
                  const day = addDays(monday, index);
                  return dayButton(day, day.slice(5), statuses, special, weekday);
                })}
              </div>
            )}
            <button
              type="button"
              className="secondary-button"
              aria-label={period === 'month' ? '下一屏月份' : '下一周'}
              onClick={() => (period === 'month' ? setMonthPage(1) : chooseDate(addDays(date, 7)))}
              disabled={period === 'month' && half === 1}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
          {period === 'month' && showMonth && months.includes(month) && (
            <div
              className="strength-calendar-week strength-calendar-month-grid"
              role="group"
              aria-label={`${year}年${month}月日期`}
            >
              {weekdays.map((weekday) => (
                <span key={weekday}>{weekday}</span>
              ))}
              {Array.from({ length: weekOffset(monthStart) }, (_, index) => (
                <span key={index} aria-hidden="true" />
              ))}
              {Array.from({ length: Number(monthEnd.slice(8)) }, (_, index) =>
                dayButton(addDays(monthStart, index), String(index + 1), statuses, special)
              )}
            </div>
          )}
        </div>
        {special && (
          <ul className="strength-calendar-legend" aria-label="专项训练日历图例">
            <li>
              <span className="planned" />
              队伍有计划
            </li>
            <li>
              <span className="complete" />
              有实训记录
            </li>
          </ul>
        )}
        {days && (
          <ul className="strength-calendar-legend" aria-label="训练状态图例">
            <li>
              <span className="planned" />
              有计划
            </li>
            <li>
              <span className="complete" />
              已完成
            </li>
            <li>
              <span className="incomplete" />
              未完成
            </li>
            <li>
              <span className="empty" />
              未训练
            </li>
          </ul>
        )}
      </section>
    );
  }
  return {
    today,
    date,
    from,
    to,
    period,
    chooseDate,
    setDate,
    renderCalendar,
    toolbar,
    calendarFrom: period === 'month' ? monthStart : monday,
    calendarTo: period === 'month' ? monthEnd : addDays(monday, 6),
  };
}
