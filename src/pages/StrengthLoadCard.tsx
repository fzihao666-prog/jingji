import { Dumbbell } from 'lucide-react';
import { AppCard } from '../components/PageLayout';
import { formatNumber } from '../utils';

type DailyLoad = { plannedLoad: number; actualLoad: number | null };

export function summarizeStrengthLoad(days: readonly DailyLoad[]) {
  let planned = 0;
  let actual: number | null = null;
  for (const day of days) {
    planned += day.plannedLoad;
    if (day.actualLoad !== null) actual = (actual ?? 0) + day.actualLoad;
  }
  return {
    planned,
    actual,
    scale: Math.max(planned, actual ?? 0),
    completion: planned === 0 || actual === null ? null : actual / planned * 100,
  };
}

function LoadRow({ label, value, scale, tone }: {
  label: string;
  value: number | null;
  scale: number;
  tone: 'planned' | 'actual';
}) {
  return (
    <div className={`strength-load-row strength-load-row-${tone}`}>
      <div className="strength-load-line">
        <span>{label}</span>
        <span className="strength-load-value">
          {value === null ? '—' : <>{formatNumber(value, 2)} <small>kg</small></>}
        </span>
      </div>
      <div className="strength-load-track" aria-hidden="true">
        <div style={{ width: `${value === null || scale === 0 ? 0 : value / scale * 100}%` }} />
      </div>
    </div>
  );
}

export function StrengthLoadCard({ days, loadError }: { days?: readonly DailyLoad[]; loadError: string }) {
  const { planned, actual, scale, completion } = summarizeStrengthLoad(days ?? []);

  return (
    <AppCard variant="compact" data-tone="amber" className="training-dashboard-metric strength-load-card">
      <span className="strength-metric-heading"><Dumbbell size={16} aria-hidden="true" />训练负荷完成情况</span>
      {loadError ? <em role="alert">训练负荷读取失败</em> : days === undefined ? (
        <em role="status">正在读取训练负荷…</em>
      ) : (
        <div className="strength-load-details">
          <LoadRow label="计划总负荷" value={planned} scale={scale} tone="planned" />
          <LoadRow label="实际总负荷" value={actual} scale={scale} tone="actual" />
          <div className="strength-load-line strength-load-completion">
            <span>负荷完成率</span>
            <span>{planned === 0 ? <em>暂无计划负荷</em>
              : completion === null ? '—'
              : <strong>{formatNumber(completion, 1)}%</strong>}</span>
          </div>
        </div>
      )}
    </AppCard>
  );
}
