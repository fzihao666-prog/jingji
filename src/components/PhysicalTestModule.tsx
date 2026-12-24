import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { Plus } from 'lucide-react';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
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
  metricTarget,
  metricValue,
} from './strength-test-samples';
import { ChartCard, ContentState } from './PageLayout';
import { PhysicalTestEntryDialog } from './PhysicalTestEntryDialog';
import {
  formSelectionDescription,
  resolvePhysicalFormSelection,
  selectionFromChoice,
  type PhysicalFormChoice,
} from './strength-form-selection';
import { TREND_CONNECTS_NULLS, sortTrendRows } from './trend-connection';
import {
  buildAllModeRows,
  buildDateColorMap,
  rgba,
  type AllModeRow,
} from './physical-all-mode';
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

type DateMode = 'global' | 'custom' | 'last6';
type TeamMode = 'average' | 'best' | 'worst' | 'all';

type BatchRow = { id: number; athleteId: number; name: string; value: number };
type Batch = { date: string; rows: BatchRow[] };
type TrendRow = {
  date: string;
  value: number | null;
  teamAverage: number | null;
  personal: number | null;
  count: number;
  names: string[];
};
type HoveredPoint = {
  kind: 'line' | 'all';
  dataKey: string;
  index: number;
  x: number;
  y: number;
  payload: TrendRow | AllModeRow;
  // 由自定义 dot 上报的 Recharts 实际渲染坐标，供绘图区最近点检测使用。
  series: string;
  color: string;
};
type Standard = {
  value: number;
  label: string;
  note: string;
};

const teamModeOptions: Array<[TeamMode, string, string]> = [
  ['average', '团队平均', '观察团队整体水平'],
  ['best', '团队最高', '观察团队最佳成绩'],
  ['worst', '团队最低', '观察团队相对薄弱成绩'],
  ['all', '全队成绩', '观察全部运动员成绩分布'],
];

// 折线、数据点与悬浮卡片共用同一组颜色，避免团队/个人提示混淆。
const TEAM_SERIES_COLOR = '#4338ca';
const PERSONAL_SERIES_COLOR = '#3b82f6';

// 命中半径：小于该距离才显示提示卡，空白绘图区不会误触发。
const POINTER_HIT_RADIUS = 14;
// 全队成绩横排姓名的最小列宽与 Y 轴预留宽度：列宽同时决定相邻数据点间距。
const ALL_MODE_MIN_COL_WIDTH = 48;
const ALL_MODE_AXIS_WIDTH = 60;

function formatTick(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return match ? `${match[2]}-${match[3]}` : '';
}

function round(value: number, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// 教练目标沿用现有测试聚合口径：仅统计大于 0 的目标值并取平均。
function coachTarget(tests: StrengthTest[], metric: StrengthCatalogMetric) {
  const targets = tests
    .map((test) => metricTarget(test, metric))
    .filter((value): value is number => typeof value === 'number' && value > 0);
  return targets.length ? targets.reduce((sum, value) => sum + value, 0) / targets.length : null;
}

/**
 * 团队最高/最低：读取指标方向，未配置方向时按数字大小排序（最高=最大，最低=最小）。
 * 返回并列的所有运动员姓名。
 */
function pickExtreme(rows: BatchRow[], direction: string, wantBest: boolean) {
  if (!rows.length) return null;
  const lowerBetter = direction === 'lower_better';
  // 最高：高优取最大、低优取最小、中性取最大；最低反之。
  const bestWins = wantBest ? !lowerBetter : lowerBetter;
  const ranked = [...rows].sort((a, b) => (bestWins ? b.value - a.value : a.value - b.value));
  const value = ranked[0].value;
  const names = ranked.filter((row) => row.value === value).map((row) => row.name);
  return { value, names };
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
  const [selectedProtocol, setSelectedProtocol] = useState('');
  const [entryOpen, setEntryOpen] = useState(false);
  const [entryNotice, setEntryNotice] = useState('');
  useEffect(() => {
    if (!entryNotice) return;
    const timer = setTimeout(() => setEntryNotice(''), 8000);
    return () => clearTimeout(timer);
  }, [entryNotice]);

  // 局部日期模式：默认跟随全局；自定义与最近六次只影响本卡片。
  const [dateMode, setDateMode] = useState<DateMode>('global');
  const [customFrom, setCustomFrom] = useState(from);
  const [customTo, setCustomTo] = useState(to);
  const [allTests, setAllTests] = useState<StrengthTest[]>([]);
  const [allTestsLoading, setAllTestsLoading] = useState(false);
  const athleteIdsKey = athletes.map((item) => item.id).join(',');
  const athleteIds = useMemo(() => athletes.map((item) => item.id), [athletes]);

  // 全历史成绩随页面加载一次，首次切到自定义/最近六次时无需再等网络请求。
  useEffect(() => {
    if (!athleteIdsKey) {
      setAllTests([]);
      setAllTestsLoading(false);
      return;
    }
    let ignored = false;
    setAllTestsLoading(true);
    api
      .strengthTestsAll(athleteIds)
      .then((result) => {
        if (!ignored) setAllTests(result);
      })
      .catch(() => {
        if (!ignored) setAllTests([]);
      })
      .finally(() => {
        if (!ignored) setAllTestsLoading(false);
      });
    return () => {
      ignored = true;
    };
    // athleteIds 由 athleteIdsKey 派生，避免数组引用变化导致重复请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [athleteIdsKey, catalogRevision]);

  // 最近六次与实际成绩共用同一份 allTests，日期和折线在同一次状态更新后生成。
  // 个人模式按本人日期取最近六次；团队模式按全队日期取最近六次。
  const lastSixDates = useMemo(() => {
    const dates = allTests
      .filter((test) => !athleteId || test.athleteId === athleteId)
      .map((test) => test.testDate);
    return [...new Set(dates)].sort().reverse().slice(0, 6);
  }, [allTests, athleteId]);

  const baseTests = dateMode === 'global' ? tests : allTests;
  const dateScopedTests = useMemo(() => {
    if (dateMode === 'custom')
      return baseTests.filter((test) => test.testDate >= customFrom && test.testDate <= customTo);
    if (dateMode === 'last6') {
      const allowed = new Set(lastSixDates);
      return baseTests.filter((test) => allowed.has(test.testDate));
    }
    return baseTests;
  }, [baseTests, dateMode, customFrom, customTo, lastSixDates]);

  const [teamMode, setTeamMode] = useState<TeamMode>('average');
  const [hoveredPoint, setHoveredPoint] = useState<HoveredPoint | null>(null);
  // 由每个真实数据点在渲染时登记的屏幕坐标（Recharts 提供的 cx/cy），不自行估算。
  const pointsRef = useRef<HoveredPoint[]>([]);
  const canvasRef = useRef<HTMLDivElement>(null);
  const hoveredKeyRef = useRef<string | null>(null);
  // 图表可视区宽度：由 ResizeObserver 实测，用于判断全队成绩是否需要横向滚动。
  const [canvasWidth, setCanvasWidth] = useState(0);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => setCanvasWidth(canvas.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  // 全队成绩日期图例：初次及筛选变化后全选，用户可逐项开关。
  const [selectedDates, setSelectedDates] = useState<string[]>([]);

  const currentTeamId = athletes.find((item) => item.id === athleteId)?.teamId ?? teamId ?? null;
  const isTeamView = !athleteId;

  // 统一规则：本队默认表单 > 历史指标动态表单 > 系统默认表单。
  // 成绩增删、切换小队或个人/团队模式后都重新计算，不修改已有表单与历史成绩。
  const autoFormSelection = useMemo(
    () =>
      resolvePhysicalFormSelection({
        teamId: currentTeamId,
        athleteId: isTeamView ? null : athleteId,
        tests: allTests,
        metrics: metricOptions,
        forms: entryForms,
        teamDefaults,
        teamAthletes: athletes,
      }),
    [currentTeamId, isTeamView, athleteId, allTests, metricOptions, entryForms, teamDefaults, athletes]
  );
  const [manualFormChoice, setManualFormChoice] = useState<PhysicalFormChoice | null>(null);
  const effectiveFormChoice =
    autoFormSelection.source === 'teamDefault' ? null : manualFormChoice;
  const formSelection = useMemo(
    () =>
      effectiveFormChoice === null
        ? autoFormSelection
        : selectionFromChoice(
            effectiveFormChoice,
            autoFormSelection.dynamicCodes,
            entryForms,
            metricOptions
          ),
    [autoFormSelection, effectiveFormChoice, entryForms, metricOptions]
  );
  const formContextKey = `${currentTeamId ?? ''}|${isTeamView ? 'team' : athleteId}|${autoFormSelection.source}|${autoFormSelection.metricCodes.join(',')}`;
  useEffect(() => {
    setManualFormChoice(null);
  }, [formContextKey]);
  const defaultFormId =
    formSelection.source === 'teamDefault' ? formSelection.form?.id ?? null : null;
  // 表单下拉：本队默认表单优先展示，动态表单置顶，其余按名称排序，末尾为系统默认。
  const orderedForms = useMemo(() => {
    const list = [...entryForms];
    return list.sort((a, b) => {
      if (a.id === defaultFormId) return -1;
      if (b.id === defaultFormId) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [entryForms, defaultFormId]);

  // 指标列表严格按当前生效表单的 code 顺序与分类生成。
  const formMetrics = useMemo(() => {
    const byCode = new Map(metricOptions.map((metric) => [metric.code, metric]));
    return formSelection.metricCodes
      .map((code) => byCode.get(code))
      .filter((metric): metric is StrengthCatalogMetric => Boolean(metric));
  }, [formSelection, metricOptions]);

  const hasValue = (metric: StrengthCatalogMetric) =>
    dateScopedTests.some(
      (test) =>
        (!athleteId || test.athleteId === athleteId) && typeof metricValue(test, metric) === 'number'
    );
  const measuredMetric = formMetrics.find(hasValue) ?? formMetrics[0];
  // 按 code 在表单中的原始顺序分组展示，不重排指标定义。
  const groupedOptions = useMemo(() => {
    const groups = new Map<string, StrengthCatalogMetric[]>();
    for (const metric of formMetrics) {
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
  }, [formMetrics]);
  // 切换表单/队伍后若当前 code 不在新表单内，回退到有值指标或第一个。
  const definition =
    (selectedCode && formMetrics.find((item) => item.code === selectedCode)) ||
    measuredMetric ||
    formMetrics[0] ||
    metricOptions[0];

  const protocolKey = (test: StrengthTest) =>
    JSON.stringify([test.protocol || '', test.protocolVersion || '', test.contextKey || '']);
  const protocolOptions = [
    ...new Map(
      dateScopedTests
        .filter(
          (test) =>
            (!athleteId || test.athleteId === athleteId) &&
            definition &&
            typeof metricValue(test, definition) === 'number'
        )
        .map((test) => [
          protocolKey(test),
          [
            test.protocol || '未知协议',
            test.protocolVersion && `版本 ${test.protocolVersion}`,
            test.contextKey && `条件 ${test.contextKey}`,
          ]
            .filter(Boolean)
            .join(' · '),
        ])
    ).entries(),
  ];
  const activeProtocol = protocolOptions.some(([key]) => key === selectedProtocol)
    ? selectedProtocol
    : protocolOptions[0]?.[0];
  const protocolScopedTests = dateScopedTests.filter(
    (test) => (!athleteId || test.athleteId === athleteId) && protocolKey(test) === activeProtocol
  );
  // 实际测试批次 = 同一测试日期 + 同一协议；同一运动员同批次多条记录取 id 最大者。
  const batches = useMemo<Batch[]>(() => {
    if (!definition) return [];
    const byKey = new Map<string, Batch>();
    for (const test of dateScopedTests) {
      if (protocolKey(test) !== activeProtocol) continue;
      const value = metricValue(test, definition);
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const key = `${test.testDate}|${protocolKey(test)}`;
      const batch = byKey.get(key) ?? { date: test.testDate, rows: [] };
      const name = athletes.find((item) => item.id === test.athleteId)?.name ?? `运动员${test.athleteId}`;
      const existing = batch.rows.findIndex((row) => row.athleteId === test.athleteId);
      if (existing < 0) batch.rows.push({ id: test.id, athleteId: test.athleteId, name, value });
      else if (test.id > batch.rows[existing].id) batch.rows[existing] = { id: test.id, athleteId: test.athleteId, name, value };
      byKey.set(key, batch);
    }
    return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [athletes, dateScopedTests, definition, activeProtocol]);

  const effectiveTeamMode: TeamMode = isTeamView ? teamMode : 'average';
  const trendRows = useMemo<TrendRow[]>(
    () =>
      sortTrendRows(
        batches.map((batch) => {
          const values = batch.rows.map((row) => row.value);
          const average = values.length
            ? round(values.reduce((sum, value) => sum + value, 0) / values.length)
            : null;
          const best = pickExtreme(batch.rows, definition?.direction ?? '', true);
          const worst = pickExtreme(batch.rows, definition?.direction ?? '', false);
          let value: number | null = null;
          let names: string[] = [];
          if (isTeamView) {
            if (effectiveTeamMode === 'average') value = average;
            else if (effectiveTeamMode === 'best') {
              value = best?.value ?? null;
              names = best?.names ?? [];
            } else if (effectiveTeamMode === 'worst') {
              value = worst?.value ?? null;
              names = worst?.names ?? [];
            }
          }
          const personal = athleteId
            ? batch.rows.find((row) => row.athleteId === athleteId)?.value ?? null
            : null;
          return {
            date: batch.date,
            value,
            teamAverage: average,
            personal,
            count: batch.rows.length,
            names,
          };
        }),
        (row) => row.date
      ),
    [batches, definition, athleteId, isTeamView, effectiveTeamMode]
  );

  // 全队成绩：日期按真实批次升序，每位有效运动员一行；缺失成绩保持 null，不补 0。
  const allModeDates = useMemo(() => batches.map((batch) => batch.date), [batches]);
  const dateColorMap = useMemo(() => buildDateColorMap(allModeDates), [allModeDates]);
  const allModeDatesKey = allModeDates.join(',');
  useEffect(() => {
    // 日期集合或测试数据变化后重新全选；内容未变时保留用户当前选择。
    setSelectedDates((current) =>
      current.length === allModeDates.length &&
      current.every((date, index) => date === allModeDates[index])
        ? current
        : [...allModeDates]
    );
    // allModeDates 由批次派生，用内容 key 避免引用变化导致重复重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allModeDatesKey]);
  // 只取当前仍存在的选中日期，切换指标/协议后残留的旧日期不参与名单判定。
  const visibleAllDates = useMemo(
    () => allModeDates.filter((date) => selectedDates.includes(date)),
    [allModeDates, selectedDates]
  );
  // 横轴数据只按选中日期组装：仅在至少一个选中日期有有效成绩的运动员才占一个横轴位置。
  const allModeData = useMemo<AllModeRow[]>(
    () => buildAllModeRows(athletes, batches, visibleAllDates),
    [athletes, batches, visibleAllDates]
  );

  const standard = useMemo<Standard | null>(() => {
    if (!definition) return null;
    const target = coachTarget(protocolScopedTests.length ? protocolScopedTests : dateScopedTests, definition);
    if (target !== null) {
      return {
        value: target,
        label: '教练目标',
        note: '按当前范围已有测试目标值平均',
      };
    }
    return null;
  }, [definition, protocolScopedTests, dateScopedTests]);

  const current = useMemo(() => {
    const latest = batches[batches.length - 1];
    if (!latest) return { value: null as number | null, sampleCount: 0 };
    if (athleteId) {
      const row = latest.rows.find((item) => item.athleteId === athleteId);
      return { value: row ? round(row.value) : null, sampleCount: row ? 1 : 0 };
    }
    const values = latest.rows.map((row) => row.value);
    if (!values.length) return { value: null as number | null, sampleCount: 0 };
    if (effectiveTeamMode === 'average')
      return {
        value: round(values.reduce((sum, value) => sum + value, 0) / values.length),
        sampleCount: values.length,
      };
    if (effectiveTeamMode === 'best') {
      const best = pickExtreme(latest.rows, definition?.direction ?? '', true);
      return { value: best ? round(best.value) : null, sampleCount: best?.names.length ?? 0 };
    }
    if (effectiveTeamMode === 'worst') {
      const worst = pickExtreme(latest.rows, definition?.direction ?? '', false);
      return { value: worst ? round(worst.value) : null, sampleCount: worst?.names.length ?? 0 };
    }
    return { value: null as number | null, sampleCount: values.length };
  }, [batches, athleteId, effectiveTeamMode, definition]);

  const comparison = useMemo(() => {
    if (current.value === null || !standard)
      return { difference: null as number | null, achieved: null as number | null };
    return {
      difference: round(current.value - standard.value),
      achieved: standard.value > 0 ? round((current.value / standard.value) * 100) : null,
    };
  }, [current.value, standard]);

  const isPlaceholder = batches.length === 0;
  const isAllMode = isTeamView && effectiveTeamMode === 'all';
  const chartData: Array<TrendRow | AllModeRow> = isAllMode
    ? allModeData
    : isPlaceholder
      ? []
      : trendRows;
  // 空状态：选中日期没有有效成绩，或这些日期下没有任何运动员有成绩。
  const allModeEmpty =
    isAllMode && !isPlaceholder && (visibleAllDates.length === 0 || allModeData.length === 0);
  // 全队成绩横排姓名需要最小列宽，内容超出可视区时才加宽图表并横向滚动。
  // 加载中/空状态保持可视宽度，保证遮罩与提示文字始终居中可见。
  const allModeScrollable = isAllMode && !isPlaceholder && !allModeEmpty && !allTestsLoading;
  const allModeContentWidth = allModeScrollable
    ? chartData.length * ALL_MODE_MIN_COL_WIDTH + ALL_MODE_AXIS_WIDTH
    : 0;
  const chartWidth = Math.max(allModeContentWidth, canvasWidth);
  const canvasScrollable = allModeScrollable && allModeContentWidth > canvasWidth;
  useEffect(() => {
    // 退出全队滚动模式时归零滚动位置，避免残留偏移影响其他模式。
    const canvas = canvasRef.current;
    if (canvas && !canvasScrollable && canvas.scrollLeft !== 0) canvas.scrollLeft = 0;
  }, [canvasScrollable]);
  useEffect(() => {
    // 数据、指标、日期或团队口径变化后，旧数据点的提示卡不再有效。
    hoveredKeyRef.current = null;
    setHoveredPoint(null);
  }, [isPlaceholder, isAllMode, isTeamView, trendRows, allModeData, selectedDates]);
  const unit = definition?.unit ?? '';
  const athleteName = athletes.find((item) => item.id === athleteId)?.name ?? '当前运动员';
  const scopeLabel = athleteId ? `${athleteName}个人与团队对比` : '团队成绩';
  const modeLabel = teamModeOptions.find(([value]) => value === effectiveTeamMode)?.[1] ?? '团队平均';

  // 每次重绘都由 Recharts 重新渲染数据点，先清空上一帧登记的实际坐标。
  pointsRef.current = [];

  // 数据点只负责视觉呈现（不接收鼠标事件），并把 Recharts 实际渲染的 cx/cy 登记下来。
  // 悬浮判定统一交给绘图区上的最近点距离检测，避免透明圆被后续图层覆盖或重绘后丢失事件。
  const renderDot =
    (kind: 'line' | 'all', series: string, dataKey: string, color: string, radius: number) =>
    (props: { cx?: number | null; cy?: number | null; index?: number; payload?: unknown }) => {
      const { cx, cy, index } = props;
      const row = props.payload;
      if (cx == null || cy == null || index == null || !row) return <g />;
      if (kind === 'line' && (row as TrendRow).date === '—') return <g />;
      if (kind === 'all' && typeof (row as AllModeRow)[dataKey] !== 'number') return <g />;
      pointsRef.current.push({
        kind,
        series,
        dataKey,
        index,
        x: cx,
        y: cy,
        color,
        payload: row as TrendRow | AllModeRow,
      });
      const active = hoveredKeyRef.current === `${series}:${index}`;
      return (
        <circle
          cx={cx}
          cy={cy}
          r={active ? radius + 2 : radius}
          fill="#fff"
          stroke={color}
          strokeWidth={2}
          pointerEvents="none"
        />
      );
    };

  // 距离相同（或极接近）时按稳定顺序：个人优先，再按系列名、索引，避免随机跳动。
  function compareHits(
    left: HoveredPoint,
    right: HoveredPoint,
    mouseX: number,
    mouseY: number
  ) {
    const leftDist = Math.hypot(left.x - mouseX, left.y - mouseY);
    const rightDist = Math.hypot(right.x - mouseX, right.y - mouseY);
    if (Math.abs(leftDist - rightDist) > 0.5) return leftDist - rightDist;
    const rank = (point: HoveredPoint) =>
      point.kind === 'line' && point.dataKey === 'personal' ? 0 : 1;
    if (rank(left) !== rank(right)) return rank(left) - rank(right);
    const bySeries = left.series.localeCompare(right.series);
    return bySeries !== 0 ? bySeries : left.index - right.index;
  }

  // 在绘图区内按鼠标位置找最近数据点；超出命中半径立即隐藏。
  function handleCanvasMouseMove(event: MouseEvent<HTMLDivElement>) {
    const canvas = canvasRef.current;
    if (!canvas || pointsRef.current.length === 0) {
      if (hoveredKeyRef.current !== null) {
        hoveredKeyRef.current = null;
        setHoveredPoint(null);
      }
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.offsetWidth > 0 ? rect.width / canvas.offsetWidth : 1;
    const scaleY = canvas.offsetHeight > 0 ? rect.height / canvas.offsetHeight : 1;
    // 横向滚动时登记点是内容坐标，需补回 scrollLeft 才能与鼠标落在同一坐标系。
    const mouseX = (event.clientX - rect.left) / scaleX + (canvasScrollable ? canvas.scrollLeft : 0);
    const mouseY = (event.clientY - rect.top) / scaleY;

    const xs = pointsRef.current.map((point) => point.x);
    const ys = pointsRef.current.map((point) => point.y);
    const outsidePlot =
      mouseX < Math.min(...xs) - POINTER_HIT_RADIUS ||
      mouseX > Math.max(...xs) + POINTER_HIT_RADIUS ||
      mouseY < Math.min(...ys) - POINTER_HIT_RADIUS ||
      mouseY > Math.max(...ys) + POINTER_HIT_RADIUS;

    let nearest: HoveredPoint | null = null;
    if (!outsidePlot) {
      for (const point of pointsRef.current) {
        if (Math.hypot(point.x - mouseX, point.y - mouseY) > POINTER_HIT_RADIUS) continue;
        if (!nearest || compareHits(point, nearest, mouseX, mouseY) < 0) nearest = point;
      }
    }
    const nextKey = nearest ? `${nearest.series}:${nearest.index}` : null;
    if (nextKey === hoveredKeyRef.current) return;
    hoveredKeyRef.current = nextKey;
    setHoveredPoint(nearest);
  }

  function handleCanvasMouseLeave() {
    if (hoveredKeyRef.current === null) return;
    hoveredKeyRef.current = null;
    setHoveredPoint(null);
  }

  const tooltipAccent = hoveredPoint?.color ?? TEAM_SERIES_COLOR;
  const tooltipContent = (hover: HoveredPoint) => {
    if (hover.kind === 'all') {
      const row = hover.payload as AllModeRow;
      const value = row[hover.dataKey];
      return (
        <>
          <strong>{row.name}</strong>
          <p>{hover.dataKey}</p>
          <p className="physical-tooltip-value">
            {definition?.label ?? '成绩'}：
            {typeof value === 'number' ? `${formatNumber(value, 1)} ${unit}` : '缺失'}
          </p>
        </>
      );
    }
    const row = hover.payload as TrendRow;
    const personalPoint = hover.dataKey === 'personal';
    const mainValue = isTeamView ? row.value : row.personal;
    const difference =
      standard && mainValue !== null ? round(mainValue - standard.value) : null;
    return (
      <>
        <strong>{row.date}</strong>
        {isTeamView ? (
          <>
            <p className="physical-tooltip-value">
              {modeLabel}：
              {mainValue === null ? '缺失' : `${formatNumber(mainValue, 1)} ${unit}`}
            </p>
            {(effectiveTeamMode === 'best' || effectiveTeamMode === 'worst') && (
              <p>{row.names.length ? `关联运动员：${row.names.join('、')}` : '无符合条件人员'}</p>
            )}
          </>
        ) : (
          <>
            <p className={personalPoint ? undefined : 'physical-tooltip-value'}>
              团队平均：
              {row.teamAverage === null ? '缺失' : `${formatNumber(row.teamAverage, 1)} ${unit}`}
            </p>
            <p className={personalPoint ? 'physical-tooltip-value' : undefined}>
              {athleteName}：
              {mainValue === null ? '缺失' : `${formatNumber(mainValue, 1)} ${unit}`}
            </p>
          </>
        )}
        <p>有效测试人数：{row.count} 人</p>
        <p>
          参考标准（{standard?.label ?? '待参考'}）：
          {standard ? `${formatNumber(standard.value, 1)} ${unit}` : '—'}
        </p>
        <p>
          差值：
          {difference === null ? '—' : `${formatNumber(difference, 1)} ${unit}`}
        </p>
      </>
    );
  };

  const dateRangeLabel =
    dateMode === 'custom'
      ? `${customFrom} — ${customTo}`
      : dateMode === 'last6'
        ? lastSixDates.length
          ? `${lastSixDates[lastSixDates.length - 1]} — ${lastSixDates[0]} · 最近 ${lastSixDates.length} 次`
          : '最近六次测试'
        : `${periodLabel ? `${periodLabel} · ` : ''}${from} — ${to}`;
  const currentLabel = athleteId
    ? `${athleteName}当前值`
    : effectiveTeamMode === 'all'
      ? '全队成绩分布'
      : `团队${modeLabel.slice(2)}当前值`;

  function selectDateMode(next: DateMode) {
    setDateMode(next);
    setSelectedProtocol('');
  }

  function toggleDate(date: string) {
    setSelectedDates((current) =>
      current.includes(date) ? current.filter((item) => item !== date) : [...current, date]
    );
    setHoveredPoint(null);
  }

  return (
    <ChartCard
      title="体能测试"
      description={`${scopeLabel} · ${dateRangeLabel}${isTeamView && !isPlaceholder ? ` · ${modeLabel}` : ''} · ${formSelectionDescription(formSelection)} · 同协议单指标趋势`}
      className="physical-test-module"
      actions={
        canEditEntry ? (
          <button data-action="edit"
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
              <div className="physical-test-control">
                <span className="physical-test-control-label">统计周期</span>
                <div className="physical-test-segment" role="group" aria-label="统计周期">
                  {(
                    [
                      ['global', '跟随全局'],
                      ['custom', '自定义日期'],
                      ['last6', '最近六次'],
                    ] as Array<[DateMode, string]>
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={dateMode === value}
                      className={dateMode === value ? 'active' : undefined}
                      title={value === 'last6' ? '不受全局日期限制，取最近六次实际测试' : undefined}
                      onClick={() => selectDateMode(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {dateMode === 'custom' && (
                <div className="physical-test-date-range">
                  <input
                    type="date"
                    aria-label="开始日期"
                    value={customFrom}
                    max={customTo}
                    onChange={(event) => setCustomFrom(event.target.value)}
                  />
                  <span>至</span>
                  <input
                    type="date"
                    aria-label="结束日期"
                    value={customTo}
                    min={customFrom}
                    onChange={(event) => setCustomTo(event.target.value)}
                  />
                </div>
              )}
              {dateMode === 'last6' && (
                <span className="physical-test-range-note">{dateRangeLabel}</span>
              )}
              <label>
                测试表单
                <select
                  aria-label="体能测试表单"
                  value={formSelection.choice}
                  disabled={isTeamView || formSelection.source === 'teamDefault'}
                  title={
                    formSelection.source === 'teamDefault'
                      ? `本队默认表单「${formSelection.form?.name ?? ''}」优先，指标列表固定`
                      : isTeamView
                        ? '团队统计使用统一动态指标口径'
                        : '可切换历史动态表单、专属表单或系统默认'
                  }
                  onChange={(event) => {
                    const raw = event.target.value;
                    const next: PhysicalFormChoice =
                      raw === 'dynamic' ? 'dynamic' : raw === '' ? '' : Number(raw);
                    setManualFormChoice(next);
                    setSelectedCode('');
                    setSelectedProtocol('');
                  }}
                >
                  {formSelection.dynamicCodes.length > 0 && (
                    <option value="dynamic">
                      历史指标动态表单（{formSelection.dynamicCodes.length} 项）
                    </option>
                  )}
                  {orderedForms.map((form) => (
                    <option key={form.id} value={form.id}>
                      {form.name}（{form.metricCodes.length} 项）{form.id === defaultFormId ? ' · 本队默认' : ''}
                    </option>
                  ))}
                  <option value="">系统默认（全部指标）</option>
                </select>
              </label>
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
              <label>
                测试协议
                <select
                  aria-label="体能测试协议"
                  value={activeProtocol || ''}
                  onChange={(event) => setSelectedProtocol(event.target.value)}
                >
                  {protocolOptions.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {isTeamView && (
                <div className="physical-test-control">
                  <span className="physical-test-control-label">团队模式</span>
                  <div className="physical-test-segment" role="group" aria-label="团队模式">
                    {teamModeOptions.map(([value, label, hint]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={teamMode === value}
                        className={teamMode === value ? 'active' : undefined}
                        title={hint}
                        onClick={() => setTeamMode(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {isAllMode && !isPlaceholder && (
              <div className="physical-date-legend" role="group" aria-label="测试日期图例">
                {allModeDates.map((date) => {
                  const selected = selectedDates.includes(date);
                  const color = dateColorMap.get(date) ?? TEAM_SERIES_COLOR;
                  return (
                    <button
                      key={date}
                      type="button"
                      aria-pressed={selected}
                      className={`physical-date-chip${selected ? ' selected' : ''}`}
                      style={
                        {
                          '--chip-color': color,
                          '--chip-bg': rgba(color, 0.14),
                          '--chip-border': rgba(color, 0.36),
                        } as CSSProperties
                      }
                      onClick={() => toggleDate(date)}
                    >
                      <span className="physical-date-chip-dot" aria-hidden="true" />
                      {date}
                    </button>
                  );
                })}
              </div>
            )}
            <div
              ref={canvasRef}
              className={`physical-test-canvas${canvasScrollable ? ' physical-test-canvas-scrollable' : ''}`}
              aria-busy={dateMode !== 'global' && allTestsLoading}
              onMouseMove={handleCanvasMouseMove}
              onMouseLeave={handleCanvasMouseLeave}
            >
              <div
                className="physical-chart-inner"
                style={canvasScrollable ? { width: `${chartWidth}px` } : undefined}
              >
              {allModeEmpty && (
                <div className="physical-test-empty physical-test-empty-stack" role="status">
                  <strong>当前选中日期内暂无有效测试成绩</strong>
                  <span>请调整测试日期或检查当前测试指标的数据记录。</span>
                </div>
              )}
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={chartData}
                  margin={{ top: 18, right: 18, left: -12, bottom: 0 }}
                >
                  <CartesianGrid stroke="#dce7e9" strokeDasharray="3 5" vertical={false} />
                  {isAllMode ? (
                    <XAxis
                      dataKey="name"
                      type="category"
                      interval={0}
                      angle={0}
                      textAnchor="middle"
                      height={28}
                      tickMargin={6}
                      tick={{ fontSize: 9, fill: '#62767d' }}
                      axisLine={false}
                      tickLine={false}
                    />
                  ) : (
                    <XAxis
                      dataKey="date"
                      type="category"
                      interval={0}
                      tickFormatter={formatTick}
                      tick={{ fontSize: 10, fill: '#62767d' }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={24}
                    />
                  )}
                  <YAxis
                    allowDataOverflow={isPlaceholder}
                    domain={isPlaceholder ? [0, 1] : undefined}
                    ticks={isPlaceholder ? [0, 0.25, 0.5, 0.75, 1] : undefined}
                    tick={{ fontSize: 10, fill: '#62767d' }}
                    axisLine={false}
                    tickLine={false}
                    unit={unit}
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
                  {isAllMode ? (
                    visibleAllDates.map((date) => {
                      const color = dateColorMap.get(date) ?? TEAM_SERIES_COLOR;
                      // 全队模式缺失日期留空，不跨缺失强行连线，避免把无成绩误读为有成绩。
                      return (
                        <Line
                          key={date}
                          type="monotone"
                          data={chartData}
                          dataKey={date}
                          name={date}
                          stroke={color}
                          strokeWidth={2.4}
                          isAnimationActive={false}
                          dot={renderDot('all', `all:${date}`, date, color, 3.5)}
                          connectNulls={false}
                        />
                      );
                    })
                  ) : (
                    <>
                      {!isTeamView && (
                        <Line
                          type="monotone"
                          data={chartData}
                          dataKey="teamAverage"
                          name="团队平均"
                          stroke={TEAM_SERIES_COLOR}
                          strokeWidth={2.2}
                          isAnimationActive={false}
                          dot={renderDot('line', 'teamAverage', 'teamAverage', TEAM_SERIES_COLOR, 3)}
                          connectNulls={TREND_CONNECTS_NULLS}
                        />
                      )}
                      <Line
                        type="monotone"
                        data={chartData}
                        dataKey={isTeamView ? 'value' : 'personal'}
                        name={isTeamView ? modeLabel : athleteName}
                        stroke={isTeamView ? TEAM_SERIES_COLOR : PERSONAL_SERIES_COLOR}
                        strokeWidth={isTeamView ? 2.6 : 2.2}
                        strokeDasharray={isTeamView ? undefined : '6 3'}
                        isAnimationActive={false}
                        dot={renderDot(
                          'line',
                          isTeamView ? 'value' : 'personal',
                          isTeamView ? 'value' : 'personal',
                          isTeamView ? TEAM_SERIES_COLOR : PERSONAL_SERIES_COLOR,
                          isTeamView ? 3.5 : 3
                        )}
                        connectNulls={TREND_CONNECTS_NULLS}
                      />
                    </>
                  )}
                </ComposedChart>
              </ResponsiveContainer>
              {dateMode !== 'global' && allTestsLoading && (
                <div className="physical-test-loading" role="status" aria-live="polite">
                  <span className="physical-test-loading-spinner" aria-hidden="true" />
                  数据加载中…
                </div>
              )}
              {hoveredPoint && (
                <div
                  className="training-volume-tooltip physical-tooltip physical-hover-tooltip"
                  style={
                    {
                      '--physical-tooltip-accent': tooltipAccent,
                      left: `clamp(104px, ${hoveredPoint.x}px, calc(100% - 104px))`,
                      top: hoveredPoint.y > 150 ? hoveredPoint.y - 10 : hoveredPoint.y + 12,
                      transform:
                        hoveredPoint.y > 150 ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
                    } as CSSProperties
                  }
                >
                  {tooltipContent(hoveredPoint)}
                </div>
              )}
              </div>
            </div>
            <p className="physical-test-note">
              {isPlaceholder
                ? dateMode === 'last6' && !lastSixDates.length
                  ? '当前队伍暂无测试记录。'
                  : '当前筛选条件下暂无测试数据。'
                : isAllMode
                  ? '每个日期一条折线，可在上方图例多选对比；悬停数据点查看运动员、日期与成绩。'
                  : '按真实测试日期间隔展示有效批次；团队最高/最低关联运动员见悬停提示。'}
            </p>
          </div>
          <aside className="physical-test-standard">
            <h3>标准对比</h3>
            <p className="physical-test-standard-source">
              {definition.label}（{unit}）· {standard ? standard.note : '待参考'}
            </p>
            <dl>
              <div>
                <dt>{currentLabel}</dt>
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
              {isAllMode
                ? '全队成绩模式按日期展示每名运动员的实际成绩，不以单一数值替代全队数据。'
                : current.value === null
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
            const savedName =
              athletes.find((item) => item.id === result.athleteId)?.name ?? '运动员';
            setEntryNotice(
              result.metricCodes.length
                ? `已保存 ${savedName} ${result.testDate} 的 ${result.metricCodes.length} 项成绩，卡片已联动更新。`
                : `已保存 ${savedName} ${result.testDate} 的教练目标与指标方向，卡片已联动更新。`
            );
            setCatalogRevision((value) => value + 1);
            onTestSaved?.();
          }}
        />
      )}
    </ChartCard>
  );
}
