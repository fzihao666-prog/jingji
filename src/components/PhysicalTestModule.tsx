import { useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Athlete, Project, StrengthTest } from '../types';
import { api } from '../api';
import { formatNumber } from '../utils';
import {
  STRENGTH_GROUPS,
  type StrengthCatalogMetric,
  type StrengthEntryForm,
} from '../../shared/strength-model';
import {
  legacyCatalog,
  latestMetricTests,
  metricTarget,
  metricValue,
} from './strength-test-samples';
import { ChartCard, ContentState } from './PageLayout';
import { PhysicalTestEntryDialog } from './PhysicalTestEntryDialog';
import { TREND_CONNECTS_NULLS } from './trend-connection';
import './PhysicalTestModule.css';

type Props = {
  tests: StrengthTest[];
  project: Project;
  teamName?: string;
  periodLabel?: string;
  from: string;
  to: string;
  athleteId: number | null;
  teamId?: number | null;
  athletes: Athlete[];
  canEditEntry?: boolean;
  onTestSaved?: () => void;
};

type TrendRow = {
  date: string;
  team: number | null;
  personal: number | null;
  count: number;
};

type Standard = {
  value: number;
  label: string;
  note: string;
};

// 教练目标沿用现有测试聚合口径：仅统计大于 0 的目标值并取平均。
function coachTarget(tests: StrengthTest[], metric: StrengthCatalogMetric) {
  const targets = tests
    .map((test) => metricTarget(test, metric))
    .filter((value): value is number => typeof value === 'number' && value > 0);
  return targets.length ? targets.reduce((sum, value) => sum + value, 0) / targets.length : null;
}

function round(value: number, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function PhysicalTestModule({
  tests,
  project,
  teamName,
  periodLabel,
  from,
  to,
  athleteId,
  teamId = null,
  athletes,
  canEditEntry = false,
  onTestSaved,
}: Props) {
  const [metricOptions, setMetricOptions] = useState<StrengthCatalogMetric[]>(() =>
    legacyCatalog(project)
  );
  const [catalogRevision, setCatalogRevision] = useState(0);
  useEffect(() => {
    let ignored = false;
    setMetricOptions(legacyCatalog(project));
    api
      .strengthTestMetrics(project)
      .then((result) => {
        if (!ignored && result.metrics.length) setMetricOptions(result.metrics);
      })
      .catch(() => {
        // 保留固定清单兜底。
      });
    return () => {
      ignored = true;
    };
  }, [project, catalogRevision]);
  // 默认录入表单：卡片优先展示它的指标成绩，并与录入弹窗自动选中的表单保持一致。
  const [entryForms, setEntryForms] = useState<StrengthEntryForm[]>([]);
  const [teamDefaults, setTeamDefaults] = useState<Array<{ teamId: number; formId: number }>>([]);
  useEffect(() => {
    let ignored = false;
    api
      .strengthEntryForms(project)
      .then((result) => {
        if (!ignored) {
          setEntryForms(result.forms);
          setTeamDefaults(result.teamDefaults);
        }
      })
      .catch(() => {
        // 表单配置不可用时按指标目录原顺序展示。
      });
    return () => {
      ignored = true;
    };
  }, [project, catalogRevision]);
  const [selectedCode, setSelectedCode] = useState('');
  const [entryOpen, setEntryOpen] = useState(false);
  const [entryNotice, setEntryNotice] = useState('');
  useEffect(() => {
    if (!entryNotice) return;
    const timer = setTimeout(() => setEntryNotice(''), 8000);
    return () => clearTimeout(timer);
  }, [entryNotice]);
  const currentTeamId = athletes.find((item) => item.id === athleteId)?.teamId ?? teamId ?? null;
  const defaultFormId = currentTeamId
    ? teamDefaults.find((item) => item.teamId === currentTeamId)?.formId ?? null
    : null;
  const defaultForm = entryForms.find((form) => form.id === defaultFormId) ?? null;
  const defaultCodes = useMemo(() => new Set(defaultForm?.metricCodes ?? []), [defaultForm]);
  const hasValue = (metric: StrengthCatalogMetric) =>
    tests.some(
      (test) =>
        (!athleteId || test.athleteId === athleteId) && typeof metricValue(test, metric) === 'number'
    );
  // 默认表单中的指标优先，其次才是目录里的其他指标。
  const measuredMetric =
    metricOptions.find((metric) => defaultCodes.has(metric.code) && hasValue(metric)) ??
    metricOptions.find(hasValue);
  const groupedOptions = useMemo(() => {
    const groups = new Map<string, StrengthCatalogMetric[]>();
    if (defaultForm) {
      const ordered = defaultForm.metricCodes
        .map((code) => metricOptions.find((metric) => metric.code === code))
        .filter((metric): metric is StrengthCatalogMetric => Boolean(metric));
      if (ordered.length) groups.set(`默认表单 · ${defaultForm.name}`, ordered);
    }
    for (const metric of metricOptions) {
      if (defaultCodes.has(metric.code)) continue;
      const label =
        metric.source === 'legacy'
          ? metric.group === 'morphology'
            ? '基本信息'
            : (STRENGTH_GROUPS[metric.group as keyof typeof STRENGTH_GROUPS]?.label ?? metric.group)
          : `指标字典 · ${metric.group}`;
      const list = groups.get(label) ?? [];
      list.push(metric);
      groups.set(label, list);
    }
    return [...groups.entries()];
  }, [metricOptions, defaultForm, defaultCodes]);
  const definition =
    (selectedCode && metricOptions.find((item) => item.code === selectedCode)) ||
    measuredMetric ||
    metricOptions[0];
  const [selectedProtocol, setSelectedProtocol] = useState('');
  const protocolKey = (test: StrengthTest) => JSON.stringify([test.protocol || '', test.protocolVersion || '', test.contextKey || '']);
  const protocolOptions = [...new Map(tests.filter(test => (!athleteId || test.athleteId === athleteId) && definition && typeof metricValue(test, definition) === 'number')
    .map(test => [protocolKey(test), [test.protocol || '未知协议', test.protocolVersion && `版本 ${test.protocolVersion}`, test.contextKey && `条件 ${test.contextKey}`].filter(Boolean).join(' · ')])).entries()];
  const activeProtocol = protocolOptions.some(([key]) => key === selectedProtocol) ? selectedProtocol : protocolOptions[0]?.[0];
  const scopedTests = tests.filter(test => (!athleteId || test.athleteId === athleteId) && protocolKey(test) === activeProtocol);
  const hasKnownProtocol = scopedTests.some((test) => Boolean(test.protocol));

  const trendRows = useMemo<TrendRow[]>(() => {
    if (!definition) return [];
    const teamByDate = new Map<string, Map<number, number>>();
    const personalByDate = new Map<string, number>();
    for (const test of tests.filter(test => protocolKey(test) === activeProtocol)) {
      const value = metricValue(test, definition);
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const perAthlete = teamByDate.get(test.testDate) ?? new Map<number, number>();
      perAthlete.set(test.athleteId, value);
      teamByDate.set(test.testDate, perAthlete);
      if (test.athleteId === athleteId) personalByDate.set(test.testDate, value);
    }
    return [...teamByDate.keys()].sort().map((date) => {
      const values = [...(teamByDate.get(date)?.values() ?? [])];
      return {
        date,
        team: values.length
          ? round(values.reduce((sum, value) => sum + value, 0) / values.length)
          : null,
        personal: athleteId ? (personalByDate.get(date) ?? null) : null,
        count: values.length,
      };
    });
  }, [athleteId, definition, tests, activeProtocol]);

  const standard = useMemo<Standard | null>(() => {
    if (!definition) return null;
    const target = coachTarget(scopedTests, definition);
    if (target !== null) {
      return {
        value: target,
        label: '教练目标',
        note: '按当前范围已有测试目标值平均',
      };
    }
    return null;
  }, [definition, scopedTests]);

  const current = useMemo(() => {
    if (!definition) return { value: null as number | null, sampleCount: 0 };
    const sources = latestMetricTests(scopedTests, definition);
    const values = sources
      .map((test) => metricValue(test, definition))
      .filter((value): value is number => typeof value === 'number');
    return {
      value: values.length
        ? round(values.reduce((sum, value) => sum + value, 0) / values.length)
        : null,
      sampleCount: values.length,
    };
  }, [definition, scopedTests]);

  const comparison = useMemo(() => {
    if (current.value === null || !standard)
      return { difference: null as number | null, achieved: null as number | null };
    return {
      difference: round(current.value - standard.value),
      achieved: standard.value > 0 ? round((current.value / standard.value) * 100) : null,
    };
  }, [current.value, standard]);

  const isPlaceholder = trendRows.length === 0;
  const chartData = [...(trendRows.length ? trendRows : [{ date: '—', team: null, personal: null, count: 0 }])];
  const unit = definition?.unit ?? '';
  const athleteName = athletes.find((item) => item.id === athleteId)?.name ?? '当前运动员';
  const scopeLabel = athleteId ? `${athleteName}个人与团队对比` : '团队平均';

  return (
    <ChartCard
      title="体能测试"
      description={`${scopeLabel} · ${periodLabel ? `${periodLabel} · ` : ''}${from} — ${to}${defaultForm ? ` · 默认表单「${defaultForm.name}」优先` : ''} · 同协议单指标趋势`}
      className="physical-test-module"
      actions={
        canEditEntry ? (
          <button
            type="button"
            className="secondary-button physical-test-entry-button"
            onClick={() => setEntryOpen(true)}
          >
            <Plus size={15} />
            在线录入测试成绩
          </button>
        ) : undefined
      }
    >
      {entryNotice && (
        <p className="physical-test-entry-notice" role="status">
          {entryNotice}
        </p>
      )}
      {definition && metricOptions.length ? (
        <div className="physical-test-body">
          <div className="physical-test-chart">
            <div className="physical-test-toolbar">
              <label>
                测试指标
                <select
                  aria-label="体能测试指标"
                  value={definition?.code ?? ''}
                  onChange={(event) => setSelectedCode(event.target.value)}
                >
                  {groupedOptions.map(([groupLabel, metrics]) => (
                    <optgroup key={groupLabel} label={groupLabel}>
                      {metrics.map((metric) => (
                        <option key={metric.code} value={metric.code}>
                          {metric.label}（{metric.unit}）
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <label>测试协议<select aria-label="体能测试协议" value={activeProtocol || ''} onChange={event => setSelectedProtocol(event.target.value)}>
                {protocolOptions.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>

            </div>
            <div className="physical-test-canvas">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={chartData}
                  margin={{ top: 18, right: 18, left: -12, bottom: 0 }}
                >
                  <CartesianGrid stroke="#dce7e9" strokeDasharray="3 5" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: '#62767d' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis allowDataOverflow={isPlaceholder} domain={isPlaceholder ? [0, 1] : undefined} ticks={isPlaceholder ? [0, 0.25, 0.5, 0.75, 1] : undefined}
                    tick={{ fontSize: 10, fill: '#62767d' }}
                    axisLine={false}
                    tickLine={false}
                    unit={unit}
                  />
                  <Tooltip
                    content={({ active, label }) => {
                      const row = chartData.find((item) => item.date === String(label));
                      if (!active || !row) return null;
                      const mainValue = athleteId ? row.personal : row.team;
                      const difference =
                        standard && mainValue !== null && !isPlaceholder
                          ? round(mainValue - standard.value)
                          : null;
                      return (
                        <div className="training-volume-tooltip">
                          <strong>

                            {row.date}
                          </strong>
                          <p>
                            团队平均：
                            {row.team === null ? '缺失' : `${formatNumber(row.team, 1)} ${unit}`}
                          </p>
                          {athleteId && (
                            <p>
                              {athleteName}：
                              {row.personal === null
                                ? '缺失'
                                : `${formatNumber(row.personal, 1)} ${unit}`}
                            </p>
                          )}
                          <p>有效测试人数：{isPlaceholder ? '—' : `${row.count} 人`}</p>
                          <p>
                            参考标准（{standard?.label ?? '待参考'}）：
                            {standard ? `${formatNumber(standard.value, 1)} ${unit}` : '—'}
                          </p>
                          <p>
                            差值：
                            {difference === null ? '—' : `${formatNumber(difference, 1)} ${unit}`}
                          </p>
                        </div>
                      );
                    }}
                  />
                  {standard && (
                    <ReferenceLine
                      y={standard.value}
                      stroke="#f59e0b"
                      strokeDasharray="4 3"
                      label={{
                        value: `${standard.label} ${formatNumber(standard.value, 1)}${unit}`,
                        position: 'right',
                        fontSize: 10,
                        fill: '#b7791f',
                      }}
                    />
                  )}
                  <Line
                    type="monotone"
                    dataKey="team"
                    name="团队平均"
                    stroke="#0d9488"
                    strokeWidth={hasKnownProtocol ? 2.6 : 0}
                    dot={{ r: 3, fill: '#fff', strokeWidth: 2 }}
                    connectNulls={TREND_CONNECTS_NULLS}
                  />
                  {athleteId && (
                    <Line
                      type="monotone"
                      dataKey="personal"
                      name={athleteName}
                      stroke="#3b82f6"
                      strokeWidth={hasKnownProtocol ? 2.2 : 0}
                      strokeDasharray="6 3"
                      dot={{ r: 3, fill: '#fff', strokeWidth: 2 }}
                      connectNulls={TREND_CONNECTS_NULLS}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="physical-test-note">
              {isPlaceholder
                ? '当前周期暂无真实体能测试数据。'
                : hasKnownProtocol
                  ? '按测试日期汇总有效记录，查看数据点可见测试人数。'
                  : '历史记录缺少测试协议，以独立数据点展示。'}
            </p>
          </div>
          <aside className="physical-test-standard">
            <h3>标准对比</h3>
            <p className="physical-test-standard-source">
              {definition.label}（{unit}）· {standard ? standard.note : '待参考'}
            </p>
            <dl>
              <div>
                <dt>{athleteId ? `${athleteName}当前值` : '团队当前平均值'}</dt>
                <dd>
                  {current.value === null ? '—' : formatNumber(current.value, 1)}
                  <small>{current.value === null ? '' : unit}</small>
                </dd>
              </div>
              <div>
                <dt>标准参考值（{standard?.label ?? '—'}）</dt>
                <dd>
                  {standard ? formatNumber(standard.value, 1) : '—'}
                  <small>{standard ? unit : ''}</small>
                </dd>
              </div>
              <div>
                <dt>绝对差值</dt>
                <dd>
                  {comparison.difference === null ? '—' : formatNumber(comparison.difference, 1)}
                </dd>
              </div>
              <div>
                <dt>达成度</dt>
                <dd>
                  {comparison.achieved === null ? '—' : `${formatNumber(comparison.achieved, 1)}%`}
                </dd>
              </div>
            </dl>
            <small className="physical-test-standard-foot">
              {current.value === null
                ? '当前范围没有有效测试结果，不展示达标判断。'
                : `基于 ${current.sampleCount} 条最近有效测试；标准优先取与项目、性别、小项和适用人群匹配的冠军模型参考值，单位不一致时回退教练目标，均缺失则不画参考线。`}
            </small>
          </aside>
        </div>
      ) : (
        <ContentState kind="empty" title="当前项目没有可用的体能测试指标" />
      )}
      {entryOpen && (
        <PhysicalTestEntryDialog
          athletes={athletes}
          metrics={metricOptions}
          project={project}
          teamName={teamName}
          defaultAthleteId={athleteId}
          from={from}
          to={to}
          testType="体能测试"
          onClose={() => setEntryOpen(false)}
          onSaved={(result) => {
            setSelectedProtocol(result.protocolKey);
            const firstCode = result.metricCodes.find((code) =>
              metricOptions.some((metric) => metric.code === code)
            );
            if (firstCode) setSelectedCode(firstCode);
            const athleteName =
              athletes.find((item) => item.id === result.athleteId)?.name ?? '运动员';
            setEntryNotice(
              result.metricCodes.length
                ? `已保存 ${athleteName} ${result.testDate} 的 ${result.metricCodes.length} 项成绩，卡片已联动更新。`
                : `已保存 ${athleteName} ${result.testDate} 的教练目标与指标方向，卡片已联动更新。`
            );
            setCatalogRevision((value) => value + 1);
            onTestSaved?.();
          }}
        />
      )}
    </ChartCard>
  );
}
