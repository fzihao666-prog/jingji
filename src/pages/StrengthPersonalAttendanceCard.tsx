import type { StrengthPersonalAttendance } from '../../shared/strength-day-status';
import { AppCard } from '../components/PageLayout';
import { formatNumber } from '../utils';
import { strengthOverviewPeriodLabel, type StrengthOverviewPeriod } from './StrengthOverviewCalendar';

const statusTone = {
  已参训: 'attended',
  待完成: 'pending',
  未参训: 'missed',
} as const;

const categories = [
  { key: 'completed', label: '已完成', color: 'var(--teal)' },
  { key: 'incomplete', label: '未完成', color: 'var(--amber)' },
  { key: 'noTraining', label: '无训练', color: 'var(--line)' },
] as const;

function AttendancePie({ period }: { period: StrengthPersonalAttendance['period'] }) {
  const total = categories.reduce((sum, { key }) => sum + period[key], 0);
  if (total === 0) return <em>暂无可统计日期</em>;

  let start = 0;
  const segments = categories.map(({ key, label, color }) => {
    const count = period[key];
    const position = start;
    start += count;
    return {
      label,
      color,
      count,
      percentage: count / total * 100,
      stop: `${color} ${position / total * 100}% ${start / total * 100}%`,
    };
  });
  return (
    <div className="strength-personal-attendance-period">
      <div className="strength-personal-attendance-pie" aria-hidden="true"
        style={{ backgroundImage: `conic-gradient(${segments.map(segment => segment.stop).join(', ')})` }} />
      <ul aria-label="周期参训情况占比">
        {segments.map(({ label, color, count, percentage }) => (
          <li key={label}>
            <i aria-hidden="true" style={{ backgroundColor: color }} />
            {`${label} ${formatNumber(percentage, 1)}%（${formatNumber(count)} 天）`}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StrengthPersonalAttendanceCard({ athleteName, period, attendance, loadError }: {
  athleteName: string;
  period: StrengthOverviewPeriod;
  attendance: StrengthPersonalAttendance | null | undefined;
  loadError: string;
}) {
  return (
    <AppCard variant="compact" className="training-dashboard-metric strength-personal-attendance">
      <span className="strength-metric-heading">{`${athleteName} ${strengthOverviewPeriodLabel[period]}参训情况`}</span>
      {loadError ? <em role="alert">参训情况读取失败</em>
        : attendance === undefined ? <em role="status">正在读取参训情况…</em>
        : attendance === null ? <em>暂无个人参训数据</em>
        : period === 'day' ? (
          <div className="strength-personal-attendance-day">
            <strong className={`strength-personal-attendance-status ${statusTone[attendance.dayStatus]}`}>
              {attendance.dayStatus}
            </strong>
            {attendance.isRestDay && <em>休整日</em>}
          </div>
        ) : <AttendancePie period={attendance.period} />}
    </AppCard>
  );
}
