import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartCard } from '../components/PageLayout';
import type { StrengthTrainingSession } from '../types';
import { addDays, formatNumber } from '../utils';

type PlanLoad = { date: string; plannedLoad: number };
type ActualLoad = { date: string; load: number };
type SessionLoad = Pick<StrengthTrainingSession, 'trainingDate' | 'srpe'>;

export function strengthPlanTrendData(from: string, to: string, days: readonly PlanLoad[], actualLoads: readonly ActualLoad[], sessions: readonly SessionLoad[]) {
  const daily = new Map<string, { date: string; planned: number | null; actual: number | null; srpe: number | null }>();
  for (let date = from; date <= to; date = addDays(date, 1)) {
    daily.set(date, { date, planned: null, actual: null, srpe: null });
  }
  for (const day of days) {
    const item = daily.get(day.date);
    if (!item) continue;
    item.planned = (item.planned ?? 0) + day.plannedLoad;
  }
  for (const { date, load } of actualLoads) {
    const item = daily.get(date);
    if (item) item.actual = load;
  }
  for (const { trainingDate, srpe } of sessions) {
    const item = daily.get(trainingDate);
    if (item && srpe !== null) item.srpe = (item.srpe ?? 0) + srpe;
  }
  return [...daily.values()];
}

const axisTick = { fontSize: 11, fill: 'var(--muted)' };
const axisNumber = (value: number) => formatNumber(value, 2);
const display = (value: number | null) => value === null ? '—' : axisNumber(value);

export function StrengthPlanTrend({ from, to, days, actualLoads, sessions, planError, sessionsError }: {
  from: string;
  to: string;
  days?: readonly PlanLoad[];
  actualLoads?: readonly ActualLoad[];
  sessions?: readonly SessionLoad[];
  planError: boolean;
  sessionsError: boolean;
}) {
  const data = strengthPlanTrendData(from, to, days ?? [], actualLoads ?? [], sessions ?? []);
  const hasLoad = data.some(({ planned, actual }) => planned !== null || actual !== null);
  const hasSrpe = data.some(({ srpe }) => srpe !== null);
  const loading = ((!days || !actualLoads) && !planError) || (!sessions && !sessionsError);

  return (
    <ChartCard title="计划与实际负荷趋势" description="每日计划与实际负荷（kg）及整体 SRPE 负荷（AU）"
      className="strength-plan-trend">
      {planError && <p role="alert">计划与实际负荷读取失败。</p>}
      {sessionsError && <p role="alert">整体 SRPE 负荷读取失败。</p>}
      {loading && <p role="status">正在读取训练负荷…</p>}
      {!loading && !planError && !sessionsError && !hasLoad && !hasSrpe && <p role="status">当前范围暂无训练负荷数据。</p>}
      <div className="physical-chart-canvas">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} aria-label="每日计划负荷、实际负荷与整体 SRPE"
            margin={{ top: 8, right: 0, left: 0, bottom: 0 }}>
            <CartesianGrid yAxisId="kg" stroke="var(--line)" strokeDasharray="3 6" vertical={false} />
            <XAxis dataKey="date" tick={axisTick} axisLine={false} tickLine={false}
              tickFormatter={(date: string) => date.slice(5)} minTickGap={12} />
            <YAxis yAxisId="kg" width={60} tick={axisTick} axisLine={false} tickLine={false}
            unit=" kg" tickFormatter={axisNumber} domain={hasLoad ? [0, 'auto'] : [0, 1]} />
            <YAxis yAxisId="srpe" width={60} orientation="right" tick={axisTick} axisLine={false}
              tickLine={false} unit=" AU" tickFormatter={axisNumber} domain={hasSrpe ? [0, 'auto'] : [0, 1]} />
            <Legend verticalAlign="top" iconSize={10} wrapperStyle={{ fontSize: 12, paddingBottom: 12 }} />
            <Tooltip cursor={{ fill: 'var(--line)', fillOpacity: 0.25 }}
              contentStyle={{ borderRadius: 12, border: '1px solid var(--line)', fontSize: 12 }}
              formatter={(value, name) => [typeof value === 'number' ? axisNumber(value) : '—', name]} />
            <Bar yAxisId="kg" dataKey="planned" name="计划负荷（kg）" fill="var(--river)"
              fillOpacity={0.28} stroke="var(--river)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            <Bar yAxisId="kg" dataKey="actual" name="实际负荷（kg）" fill="var(--teal)"
              radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            <Line yAxisId="srpe" dataKey="srpe" name="整体 SRPE（AU）" stroke="var(--amber)"
              strokeWidth={3} connectNulls={false} dot={{ r: 3 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {(hasLoad || hasSrpe) && (
        <details>
          <summary>查看每日数据</summary>
          <div className="table-scroll" role="region" aria-label="每日负荷数据表" tabIndex={0}>
            <table className="data-table" aria-label="每日体能训练负荷">
              <thead>
                <tr><th scope="col">日期</th><th scope="col">计划负荷（kg）</th>
                  <th scope="col">实际负荷（kg）</th><th scope="col">整体 SRPE（AU）</th></tr>
              </thead>
              <tbody>
                {data.map(({ date, planned, actual, srpe }) => (
                  <tr key={date}><th scope="row">{date}</th><td>{display(planned)}</td>
                    <td>{display(actual)}</td><td>{display(srpe)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </ChartCard>
  );
}
