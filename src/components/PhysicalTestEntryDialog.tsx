import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  LoaderCircle,
  Plus,
  Save,
  Settings2,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { projectLabel } from '../../shared/projects';
import {
  STRENGTH_GROUPS,
  type StrengthCatalogMetric,
  type StrengthEntryForm,
  type StrengthMetricValues,
} from '../../shared/strength-model';
import { api } from '../api';
import type { Athlete, Project, StrengthTest } from '../types';
import { toIsoDate } from '../utils';
import './PhysicalTestEntryDialog.css';
import {
  resolvePhysicalFormSelection,
  selectionFromChoice,
  type PhysicalFormChoice,
} from './strength-form-selection';

type Props = {
  athletes: Athlete[];
  metrics: StrengthCatalogMetric[];
  project: Project;
  teamName?: string;
  defaultAthleteId: number | null;
  from: string;
  to: string;
  testType?: '体能测试' | '专项测试';
  onClose: () => void;
  onSaved: (result: {
    athleteId: number;
    testDate: string;
    metricCodes: string[];
    protocolKey: string;
  }) => void;
};

type FormValues = Record<string, string>;

// 回填提示沿用现有 backfillNotice 文本，只展示「已按 X 回填 N 项 日期 历史值」部分；
// 覆盖 / 新增规则已并入常驻的保存说明，避免两处重复。
function BackfillPrefix({ text }: { text: string }) {
  const parts = text.match(/^(.*?回填 )(\d+)( 项)(\d{4}-\d{2}-\d{2})历史值/);
  if (!parts) return null;
  return (
    <>
      {parts[1]}
      <strong className="entry-tip-key">{parts[2]}</strong>
      {parts[3]}
      <strong className="entry-tip-key">{parts[4]}</strong>
      历史值
    </>
  );
}
function defaultDate(from: string, to: string) {
  const today = toIsoDate(new Date());
  if (today >= from && today <= to) return today;
  return to || today;
}

// 弹窗默认运动员：优先调用方选中的人（且必须在当前名单内），否则取名单第一位。
function preferredAthleteId(defaultAthleteId: number | null, athletes: Athlete[]) {
  if (defaultAthleteId && athletes.some((athlete) => athlete.id === defaultAthleteId)) {
    return defaultAthleteId;
  }
  return athletes[0]?.id ?? null;
}

function groupLabel(metric: StrengthCatalogMetric) {
  if (metric.source !== 'legacy') return `指标字典 · ${metric.group}`;
  if (metric.group === 'morphology') return '基本信息';
  return STRENGTH_GROUPS[metric.group as keyof typeof STRENGTH_GROUPS]?.label ?? metric.group;
}

function groupMetrics(metrics: StrengthCatalogMetric[]) {
  const groups = new Map<string, StrengthCatalogMetric[]>();
  for (const metric of metrics) {
    const label = groupLabel(metric);
    const list = groups.get(label) ?? [];
    list.push(metric);
    groups.set(label, list);
  }
  return [...groups.entries()];
}

// 分类标题：左侧可点击折叠展开，右侧保留分组三态勾选（全选 / 部分 / 未选）。
function GroupToggle({
  checked,
  indeterminate,
  label,
  count,
  collapsed,
  onCollapse,
  onToggle,
}: {
  checked: boolean;
  indeterminate: boolean;
  label: string;
  count: number;
  collapsed: boolean;
  onCollapse: () => void;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <div className="physical-entry-config-group-head">
      <button
        type="button"
        className="physical-entry-config-group-title"
        onClick={onCollapse}
        aria-expanded={!collapsed}
        aria-label={`${collapsed ? '展开' : '折叠'}分组：${label}`}
      >
        {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        <strong>{label}</strong>
        <span>（{count}项）</span>
      </button>
      <label className="physical-entry-config-group-toggle">
        <input
          ref={ref}
          type="checkbox"
          checked={checked}
          aria-label={`全选分组：${label}`}
          onChange={onToggle}
        />
        <span>{checked ? '全选' : indeterminate ? '部分' : '未选'}</span>
      </label>
    </div>
  );
}

export function PhysicalTestEntryDialog({
  athletes,
  metrics,
  project,
  teamName,
  defaultAthleteId,
  from,
  to,
  testType = '体能测试',
  onClose,
  onSaved,
}: Props) {
  // 在线录入弹窗经常在“全部运动员”视图打开，调用方此时传来的 athleteId 为空。
  // 与训练看板保持一致：优先用传入的选中运动员，否则落到名单第一位，避免空着手录入。
  const initialAthleteId = preferredAthleteId(defaultAthleteId, athletes);
  const [athleteId, setAthleteId] = useState<string>(
    initialAthleteId ? String(initialAthleteId) : ''
  );
  const athleteSeededRef = useRef(Boolean(initialAthleteId));
  const [testDate, setTestDate] = useState(() => defaultDate(from, to));
  const [protocol, setProtocol] = useState('');
  const [notes, setNotes] = useState('');
  const [formMetrics, setFormMetrics] = useState<FormValues>({});
  const [formTargets, setFormTargets] = useState<FormValues>({});
  // 用户手工改过的指标 code：回填时跳过，避免覆盖手动输入/手动清空。
  const dirtyRef = useRef<Set<string>>(new Set());
  const lastAthleteRef = useRef(athleteId);
  // 测试日期：打开/换人自动跟随最近一次测试；用户手改后才锁定指定日期。
  const manualDateRef = useRef(false);
  const [formDirections, setFormDirections] = useState<Record<string, 'higher_better' | 'lower_better' | 'neutral'>>({});
  const [backfillNotice, setBackfillNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // 表单配置：本队默认 > 历史动态 > 系统默认；动态指标从本类型全部历史成绩计算。
  const [forms, setForms] = useState<StrengthEntryForm[]>([]);
  const [teamDefaults, setTeamDefaults] = useState<Array<{ teamId: number; formId: number }>>([]);
  const [historyTests, setHistoryTests] = useState<StrengthTest[]>([]);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [manualFormChoice, setManualFormChoice] = useState<PhysicalFormChoice | null>(null);
  // 视图开关：false=成绩录入页，true=独立配置表单页。切换视图不卸载录入状态。
  const [configOpen, setConfigOpen] = useState(false);
  // 配置页表单列表默认折叠；仅控制展示，不影响表单管理与编辑状态。
  const [formListOpen, setFormListOpen] = useState(false);
  // 配置页内正在编辑的表单；null 表示新建。
  const [editingFormId, setEditingFormId] = useState<number | null>(null);
  // 有未保存修改时关闭配置页的二次确认。
  const [configConfirmCancel, setConfigConfirmCancel] = useState(false);
  // 分类折叠仅影响展示，不改变已勾选指标、录入顺序与保存逻辑。
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [draftName, setDraftName] = useState('');
  const [draftCodes, setDraftCodes] = useState<string[]>([]);
  const [draftQuery, setDraftQuery] = useState('');
  const [draftTargets, setDraftTargets] = useState(true);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');

  // 进入配置页时记录草稿快照；取消时按快照回滚，保证录入页状态与进入前一致。
  const configSnapshotRef = useRef<{
    name: string;
    codes: string[];
    targets: boolean;
    editingFormId: number | null;
    choice: PhysicalFormChoice | null;
    metrics: FormValues;
    targetsValues: FormValues;
  } | null>(null);

  // 配置页是否有未保存修改：草稿字段或录入表单选择发生变化时提示二次确认。
  const configDirty = useMemo(() => {
    const snapshot = configSnapshotRef.current;
    if (!snapshot || !configOpen) return false;
    const sameValues = (left: FormValues, right: FormValues) =>
      JSON.stringify(left) === JSON.stringify(right);
    return (
      snapshot.name !== draftName ||
      snapshot.targets !== draftTargets ||
      snapshot.editingFormId !== editingFormId ||
      snapshot.choice !== manualFormChoice ||
      !sameValues(snapshot.metrics, formMetrics) ||
      !sameValues(snapshot.targetsValues, formTargets) ||
      snapshot.codes.join('|') !== draftCodes.join('|')
    );
  }, [
    configOpen,
    draftName,
    draftTargets,
    draftCodes,
    editingFormId,
    manualFormChoice,
    formMetrics,
    formTargets,
  ]);

  // 名单异步到位时补一次默认运动员；用户主动清空后不再重新塞回。
  useEffect(() => {
    if (athleteSeededRef.current || athleteId) return;
    const preferred = preferredAthleteId(defaultAthleteId, athletes);
    if (!preferred) return;
    athleteSeededRef.current = true;
    setAthleteId(String(preferred));
  }, [athleteId, athletes, defaultAthleteId]);

  useEffect(() => {
    let ignored = false;
    api
      .strengthEntryForms(project)
      .then((result) => {
        if (ignored) return;
        setForms(result.forms);
        setTeamDefaults(result.teamDefaults);
      })
      .catch(() => {
        // 表单配置不可用时退回系统默认表单。
      });
    return () => {
      ignored = true;
    };
  }, [project]);

  // 动态指标只读当前测试类型的全部历史成绩；新增/删除成绩后通过 historyRevision 重新计算。
  useEffect(() => {
    const numericId = Number(athleteId);
    if (!numericId) {
      setHistoryTests([]);
      return;
    }
    let ignored = false;
    api
      .strengthTestsAll([numericId], [testType])
      .then((result) => {
        if (!ignored) setHistoryTests(result);
      })
      .catch(() => {
        if (!ignored) setHistoryTests([]);
      });
    return () => {
      ignored = true;
    };
  }, [athleteId, testType, historyRevision]);

  const autoFormSelection = useMemo(() => {
    const numericId = Number(athleteId);
    const currentAthlete = athletes.find((athlete) => athlete.id === numericId);
    return resolvePhysicalFormSelection({
      teamId: currentAthlete?.teamId ?? null,
      athleteId: numericId || null,
      tests: historyTests,
      metrics,
      forms,
      teamDefaults,
      teamAthletes: athletes,
    });
  }, [athleteId, athletes, historyTests, metrics, forms, teamDefaults]);
  // 本队默认只是初始选中项；用户手动切换后必须按手动选择渲染，不能被自动选择覆盖。
  const formSelection = useMemo(
    () =>
      manualFormChoice === null
        ? autoFormSelection
        : selectionFromChoice(manualFormChoice, autoFormSelection.dynamicCodes, forms, metrics),
    [autoFormSelection, manualFormChoice, forms, metrics]
  );
  // 仅在换运动员时清除手动选择；同一运动员的历史刷新/默认表单变化不应抢走用户的选择。
  const formContextKey = athleteId;
  useEffect(() => {
    setManualFormChoice(null);
  }, [formContextKey]);
  const activeForm = formSelection.form;
  const visibleMetrics = useMemo(() => {
    const byCode = new Map(metrics.map((metric) => [metric.code, metric]));
    return formSelection.metricCodes
      .map((code) => byCode.get(code))
      .filter((metric): metric is StrengthCatalogMetric => Boolean(metric));
  }, [formSelection, metrics]);
  const grouped = useMemo(() => groupMetrics(visibleMetrics), [visibleMetrics]);
  const showTargets = activeForm ? activeForm.showTargets : true;
  // 指标目录（含数据库保存的方向）变化后同步到草稿，未改过的方向跟随目录。
  useEffect(() => {
    setFormDirections((current) => {
      const next = { ...current };
      for (const metric of visibleMetrics) {
        if (!(metric.code in next)) next[metric.code] = metric.direction;
      }
      return next;
    });
  }, [visibleMetrics]);

  // 打开弹窗 / 切换运动员 / 改测试日期 / 换表单 时回填。
  // 切换运动员重置 dirty 白名单并自动跟随该运动员最近一次测试日期；
  // 仅改日期或换表单则保留手工修改。
  useEffect(() => {
    const numericId = Number(athleteId);
    if (lastAthleteRef.current !== athleteId) {
      lastAthleteRef.current = athleteId;
      dirtyRef.current.clear();
      manualDateRef.current = false;
    }
    if (!numericId) {
      setBackfillNotice('');
      return;
    }
    let ignored = false;
    api
      .strengthTestHistory(numericId, manualDateRef.current ? testDate : null, testType)
      .then(({ testDate: historyDate, values, targets }) => {
        if (ignored) return;
        if (!manualDateRef.current && historyDate && historyDate !== testDate) setTestDate(historyDate);
        setFormMetrics((current) => {
          const next = { ...current };
          for (const metric of visibleMetrics) {
            if (dirtyRef.current.has(metric.code)) continue;
            const value = values[metric.code];
            next[metric.code] = typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
          }
          return next;
        });
        setFormTargets((current) => {
          const next = { ...current };
          for (const metric of visibleMetrics) {
            if (dirtyRef.current.has(metric.code)) continue;
            const target = targets[metric.code];
            next[metric.code] = typeof target === 'number' && Number.isFinite(target) ? String(target) : '';
          }
          return next;
        });
        const filled = visibleMetrics.filter((metric) => {
          if (dirtyRef.current.has(metric.code)) return false;
          const value = values[metric.code];
          return typeof value === 'number' && Number.isFinite(value);
        }).length;
        setBackfillNotice(
          filled
            ? `已按${testType}回填 ${filled} 项${historyDate}历史值，保存将覆盖原记录；无原记录的指标填写后会新增。`
            : ''
        );
      })
      .catch(() => {
        if (!ignored) setBackfillNotice('');
      });
    return () => {
      ignored = true;
    };
  }, [athleteId, testDate, testType, visibleMetrics]);

  const currentAthlete = athletes.find((athlete) => athlete.id === Number(athleteId)) ?? null;
  const athleteIndex = athletes.findIndex((athlete) => athlete.id === Number(athleteId));
  const hasPrev = athleteIndex > 0;
  const hasNext = athleteIndex >= 0 && athleteIndex < athletes.length - 1;
  const athleteTeamId = currentAthlete?.teamId ?? null;
  const athleteTeamName = currentAthlete?.team || teamName || '';
  // 默认标记来自小队实际配置，而不是当前选中项：手动切走后仍保留「本队默认」与恢复入口。
  const teamDefaultFormId =
    autoFormSelection.source === 'teamDefault' ? autoFormSelection.form?.id ?? null : null;
  // 表单下拉：历史动态表单优先展示，本队默认排前，其余按名称排序。
  const orderedForms = useMemo(() => {
    const list = [...forms];
    if (autoFormSelection.dynamicCodes.length) {
      list.unshift({
        id: -1,
        project,
        name: '历史指标动态表单',
        metricCodes: autoFormSelection.dynamicCodes,
        showTargets: true,
        updatedAt: '',
      });
    }
    return list.sort((a, b) => {
      if (a.id === -1) return -1;
      if (b.id === -1) return 1;
      if (a.id === teamDefaultFormId) return -1;
      if (b.id === teamDefaultFormId) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [autoFormSelection.dynamicCodes, forms, project, teamDefaultFormId]);
  // 名称过长时 select 内省略，悬停仍可看到完整名称与指标数。
  const formOptionLabel = (form: StrengthEntryForm) =>
    `${form.name}（${form.metricCodes.length} 项）${form.id === teamDefaultFormId ? ' · 本队默认' : ''}`;
  const selectedFormTitle =
    formSelection.choice === 'dynamic'
      ? `历史指标动态表单（${formSelection.dynamicCodes.length} 项）`
      : formSelection.form
        ? formOptionLabel(formSelection.form)
        : '系统默认表单（全部指标）';

  // 统一载入配置草稿三件套：表单名、指标 code、目标列开关，并清空搜索词。
  const resetDraftFromForm = useCallback(
    (form: StrengthEntryForm | null, codes?: string[]) => {
      const available = new Set(
        metrics.filter((metric) => metric.key !== 'trainingYears').map((metric) => metric.code)
      );
      const source = codes ?? form?.metricCodes ?? [...available];
      const nextCodes = source.filter((code) => available.has(code));
      setDraftName(form?.name ?? '');
      setDraftCodes(nextCodes);
      setDraftTargets(form ? form.showTargets : true);
      setDraftQuery('');
      setFormError('');
      return nextCodes;
    },
    [metrics]
  );

  const chooseForm = useCallback(
    (choice: PhysicalFormChoice) => {
      setManualFormChoice(choice);
      const next = selectionFromChoice(choice, autoFormSelection.dynamicCodes, forms, metrics);
      // 只切换当前展示的指标：已填成绩与目标按 code 原样保留，切回原表单即可恢复；
      // 保存仍只写入当前表单的可见指标，不会影响其他历史记录。
      resetDraftFromForm(next.form, next.metricCodes);
    },
    [autoFormSelection.dynamicCodes, forms, metrics, resetDraftFromForm]
  );

  function go(delta: number) {
    const next = athletes[athleteIndex + delta];
    if (!next) return;
    setAthleteId(String(next.id));
    setFormMetrics({});
    setFormTargets({});
    setFormDirections({});
    setError('');
    setNotice('');
  }

  const filledCodes = visibleMetrics
    .filter((metric) => (formMetrics[metric.code] ?? '') !== '')
    .map((metric) => metric.code);
  const outOfPeriod = Boolean(testDate) && (testDate < from || testDate > to);

  async function submit(mode: 'close' | 'next') {
    setError('');
    setNotice('');
    const targetAthleteId = Number(athleteId);
    if (!targetAthleteId) {
      setError('请先选择要录入成绩的运动员。');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(testDate)) {
      setError('请选择有效的测试日期。');
      return;
    }
    const values: StrengthMetricValues = {};
    const targets: StrengthMetricValues = {};
    const customMetrics: Array<{ code: string; value: number; target?: number | null }> = [];
    const rangeErrors: string[] = [];
    for (const metric of visibleMetrics) {
      const raw = formMetrics[metric.code] ?? '';
      if (raw === '') continue;
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        rangeErrors.push(`${metric.label}请填写数字`);
        continue;
      }
      if ((metric.min !== null && value < metric.min) || (metric.max !== null && value > metric.max)) {
        rangeErrors.push(
          `${metric.label}应在${metric.min ?? '-∞'}至${metric.max ?? '+∞'}${metric.unit}之间`
        );
        continue;
      }
      const rawTarget = showTargets ? formTargets[metric.code] ?? '' : '';
      const targetValue = rawTarget === '' ? null : Number(rawTarget);
      if (metric.key) {
        values[metric.key] = value;
        if (metric.targetEnabled && targetValue !== null && Number.isFinite(targetValue))
          targets[metric.key] = targetValue;
      } else {
        customMetrics.push({
          code: metric.code,
          value,
          target:
            metric.targetEnabled && targetValue !== null && Number.isFinite(targetValue)
              ? targetValue
              : null,
        });
      }
    }
    if (rangeErrors.length) {
      setError(rangeErrors.join('；'));
      return;
    }
    if (!Object.keys(values).length && !customMetrics.length) {
      setError('请至少填写一项实测成绩。');
      return;
    }
    setBusy(true);
    try {
      const saved = await api.overwriteStrengthTest({
        athleteId: targetAthleteId,
        testDate,
        testType,
        metrics: values,
        targets,
        notes,
        protocol: protocol.trim() || undefined,
        customMetrics,
      });
      setHistoryRevision((value) => value + 1);
      onSaved({
        athleteId: targetAthleteId,
        testDate,
        metricCodes: filledCodes,
        protocolKey: JSON.stringify([protocol.trim() || notes.trim(), '', '']),
      });
      const savedName = currentAthlete?.name ?? '运动员';
      const resultHint = `覆盖 ${saved.updated} 项、新增 ${saved.created} 项`;
      if (mode === 'next' && hasNext) {
        const nextAthlete = athletes[athleteIndex + 1];
        go(1);
        setNotice(
          `已保存 ${savedName} 的 ${filledCodes.length} 项成绩（${resultHint}），已切换到下一位：${nextAthlete.name}。`
        );
      } else if (mode === 'next') {
        setFormMetrics({});
        setFormTargets({});
        setNotice(`已保存 ${savedName} 的 ${filledCodes.length} 项成绩（${resultHint}），已是本队最后一位。`);
      } else {
        onClose();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '测试成绩保存失败。');
    } finally {
      setBusy(false);
    }
  }

  async function saveConfigOnly() {
    setError('');
    setNotice('');
    const targetAthleteId = Number(athleteId);
    if (!targetAthleteId) {
      setError('请先选择要配置的运动员。');
      return;
    }
    setBusy(true);
    try {
      const result = await api.saveStrengthTestConfig({
        project,
        athleteId: targetAthleteId,
        testDate,
        testType,
        targets: visibleMetrics.map((metric) => ({
          code: metric.code,
          value:
            showTargets && formTargets[metric.code] !== undefined && formTargets[metric.code] !== ''
              ? Number(formTargets[metric.code])
              : null,
        })),
        directions: visibleMetrics.map((metric) => ({
          code: metric.code,
          direction: formDirections[metric.code] ?? metric.direction,
        })),
      });
      onSaved({ athleteId: targetAthleteId, testDate, metricCodes: [], protocolKey: '' });
      setNotice(`教练目标与指标方向已保存（更新 ${result.updated} 项历史目标），无需填写实测成绩。`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '目标/方向保存失败。');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void submit('close');
  }

  function openConfig() {
    // 进入配置页前记录录入页状态；取消时按此快照原样恢复。
    configSnapshotRef.current = {
      name: draftName,
      codes: [...draftCodes],
      targets: draftTargets,
      editingFormId,
      choice: manualFormChoice,
      metrics: { ...formMetrics },
      targetsValues: { ...formTargets },
    };
    resetDraftFromForm(activeForm, formSelection.metricCodes);
    setEditingFormId(activeForm?.id ?? null);
    // 每次进入配置页都从折叠状态开始。
    setFormListOpen(false);
    setConfigOpen(true);
  }

  function startNewForm() {
    resetDraftFromForm(null);
    setEditingFormId(null);
    setFormError('');
  }

  function startEditForm(form: StrengthEntryForm) {
    if (form.id === -1) {
      resetDraftFromForm(null, form.metricCodes);
      setDraftName('');
      setEditingFormId(null);
    } else {
      resetDraftFromForm(form);
      setEditingFormId(form.id);
    }
    setFormError('');
  }

  function useForm(form: StrengthEntryForm) {
    chooseForm(form.id === -1 ? 'dynamic' : form.id);
    setConfigOpen(false);
    setNotice(`已选用表单「${form.name}」。`);
  }

  function requestCloseConfig() {
    if (configDirty) {
      setConfigConfirmCancel(true);
      return;
    }
    cancelConfig();
  }

  function cancelConfig() {
    const snapshot = configSnapshotRef.current;
    if (snapshot) {
      setDraftName(snapshot.name);
      setDraftCodes(snapshot.codes);
      setDraftTargets(snapshot.targets);
      setEditingFormId(snapshot.editingFormId);
      setManualFormChoice(snapshot.choice);
      setFormMetrics(snapshot.metrics);
      setFormTargets(snapshot.targetsValues);
    }
    setConfigConfirmCancel(false);
    setFormError('');
    setConfigOpen(false);
  }

  function toggleDraftCode(code: string) {
    setDraftCodes((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code]
    );
  }

  function moveDraftCode(code: string, delta: number) {
    setDraftCodes((current) => {
      const index = current.indexOf(code);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  // 保存配置：新建（editingFormId 为 null）或覆盖指定表单；保存后刷新列表并返回录入页。
  // 录入成绩相关状态（athleteId/testDate/formMetrics 等）全程不重置。
  async function saveConfig() {
    setFormError('');
    const name = draftName.trim();
    if (!name) {
      setFormError('请填写表单名称。');
      return;
    }
    if (!draftCodes.length) {
      setFormError('请至少勾选一项指标。');
      return;
    }
    setFormBusy(true);
    try {
      const result = await api.saveStrengthEntryForm({
        id: editingFormId ?? undefined,
        project,
        name,
        metricCodes: draftCodes,
        showTargets: draftTargets,
      });
      const refreshed = await api.strengthEntryForms(project);
      setForms(refreshed.forms);
      setTeamDefaults(refreshed.teamDefaults);
      // 不切换当前录入表单：保存配置只刷新列表，录入页的指标选择与已填成绩保持原样。
      setEditingFormId(result.form.id);
      configSnapshotRef.current = null;
      setConfigOpen(false);
      setNotice(`表单「${result.form.name}」已保存。`);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : '表单保存失败。');
    } finally {
      setFormBusy(false);
    }
  }

  // 删除表单：作用于列表指定行；删除当前录入表单时退回系统默认，其余录入状态保留。
  async function removeForm(form: StrengthEntryForm) {
    if (form.id === -1) return;
    setFormBusy(true);
    setFormError('');
    try {
      await api.deleteStrengthEntryForm(form.id);
      const refreshed = await api.strengthEntryForms(project);
      setForms(refreshed.forms);
      setTeamDefaults(refreshed.teamDefaults);
      if (formSelection.form?.id === form.id) setManualFormChoice('');
      if (editingFormId === form.id) {
        resetDraftFromForm(null);
        setEditingFormId(null);
      }
      setNotice(`表单「${form.name}」已删除。`);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : '表单删除失败。');
    } finally {
      setFormBusy(false);
    }
  }

  async function setTeamDefault(formId: number | null) {
    if (!athleteTeamId) return;
    if (formId === -1) {
      const dynamic = orderedForms.find((form) => form.id === -1);
      if (dynamic) {
        resetDraftFromForm(null, dynamic.metricCodes);
        setDraftName('');
        setEditingFormId(null);
        setFormError('历史指标表单需要先另存为正式表单，保存后即可设为小队默认。');
      }
      return;
    }
    setFormBusy(true);
    setFormError('');
    try {
      const result = await api.setTeamDefaultEntryForm({
        project,
        teamId: athleteTeamId,
        formId,
      });
      setTeamDefaults(result.teamDefaults);
      // 默认表单变更后回到自动选择，让新默认立即生效；已填成绩不清除。
      setManualFormChoice(null);
      setNotice(
        formId === null
          ? `「${athleteTeamName}」已恢复系统默认表单。`
          : `「${athleteTeamName}」的默认录入表单已更新。`
      );
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : '默认表单设置失败。');
    } finally {
      setFormBusy(false);
    }
  }

  // 可勾选指标：排除 trainingYears，再按搜索词过滤名称/单位/分组名。
  const pickableMetrics = useMemo(
    () => metrics.filter((metric) => metric.key !== 'trainingYears'),
    [metrics]
  );
  const filteredPickMetrics = useMemo(() => {
    const keyword = draftQuery.trim().toLocaleLowerCase();
    if (!keyword) return pickableMetrics;
    return pickableMetrics.filter((metric) =>
      `${metric.label} ${metric.unit} ${groupLabel(metric)}`
        .toLocaleLowerCase()
        .includes(keyword)
    );
  }, [draftQuery, pickableMetrics]);
  const filteredPickGroups = useMemo(
    () => groupMetrics(filteredPickMetrics),
    [filteredPickMetrics]
  );

  const draftMetrics = useMemo(() => {
    const byCode = new Map(metrics.map((metric) => [metric.code, metric]));
    return draftCodes
      .map((code) => byCode.get(code))
      .filter((metric): metric is StrengthCatalogMetric => Boolean(metric));
  }, [draftCodes, metrics]);

  // 批量勾选/取消只对当前搜索可见的指标生效，保留其余已勾选项。
  function setDraftCodesFor(visible: StrengthCatalogMetric[], selected: boolean) {
    const codes = visible.map((metric) => metric.code);
    setDraftCodes((current) => {
      if (selected) {
        // 保留已有手动排序，仅把未勾选的按目录顺序追加到末尾。
        const existing = new Set(current);
        return [...current, ...codes.filter((code) => !existing.has(code))];
      }
      const removing = new Set(codes);
      return current.filter((code) => !removing.has(code));
    });
  }

  function toggleDraftGroup(visible: StrengthCatalogMetric[], allSelected: boolean) {
    setDraftCodesFor(visible, !allSelected);
  }

  function toggleGroupCollapsed(label: string) {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }

  function removeDraftCode(code: string) {
    setDraftCodes((current) => current.filter((item) => item !== code));
  }

  return (
    <div
      className="modal-backdrop physical-entry-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (configOpen) requestCloseConfig();
        else if (!busy) onClose();
      }}
    >
      {configOpen ? (
        <section
          className="physical-entry-modal physical-entry-config-page"
          role="dialog"
          aria-modal="true"
          aria-labelledby="physical-entry-config-title"
        >
          <header className="config-page-header">
            <div>
              <h2 id="physical-entry-config-title">配置录入表单</h2>
              <small>管理表单的指标构成、录入顺序与显示设置</small>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="关闭配置"
              title="关闭配置"
              disabled={formBusy}
              onClick={requestCloseConfig}
            >
              <X size={16} />
            </button>
          </header>
          <div className={`config-page-list${formListOpen ? ' expanded' : ''}`}>
            <div className="config-page-list-head">
              <button
                type="button"
                className="config-page-list-toggle"
                aria-expanded={formListOpen}
                aria-controls="config-page-list-body"
                onClick={() => setFormListOpen((open) => !open)}
              >
                <ChevronRight size={16} />
                <span className="config-page-list-title">表单列表</span>
                <span className="config-page-list-count">{orderedForms.length}</span>
              </button>
              <button data-action="edit"
                type="button"
                className="secondary-button"
                disabled={formBusy}
                onClick={startNewForm}
              >
                <Plus size={16} />
                新建表单
              </button>
            </div>
            <div className="config-page-list-body" id="config-page-list-body">
              <div className="config-page-list-body-inner">
                {orderedForms.length ? (
                  <div className="config-page-table-scroll">
                    <table className="config-page-table">
                      <thead>
                        <tr>
                          <th scope="col">表单名称</th>
                          <th scope="col">指标数量</th>
                          <th scope="col">使用状态</th>
                          <th scope="col">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orderedForms.map((form) => {
                          const inUse = form.id === -1
                            ? formSelection.choice === 'dynamic'
                            : formSelection.form?.id === form.id;
                          const isEditing = editingFormId === form.id;
                          return (
                            <tr key={form.id} className={isEditing ? 'editing' : undefined}>
                              <td>
                                <span className="config-page-form-name">
                                  <strong>{form.name}</strong>
                                  {form.id === -1 && <em>历史上传指标</em>}
                                  {teamDefaultFormId === form.id && <em>本队默认</em>}
                                </span>
                              </td>
                              <td>{form.metricCodes.length} 项</td>
                              <td>{inUse ? '当前使用' : '—'}</td>
                              <td className="config-page-row-actions">
                                <button data-action="edit"
                                  type="button"
                                  className="config-page-link"
                                  disabled={formBusy}
                                  onClick={() => startEditForm(form)}
                                >
                                  编辑
                                </button>
                                <button
                                  type="button"
                                  className="config-page-link"
                                  disabled={formBusy || inUse}
                                  onClick={() => useForm(form)}
                                >
                                  使用
                                </button>
                                <button data-action="neutral"
                                  type="button"
                                  className="config-page-link"
                                  disabled={formBusy || !athleteTeamId}
                                  onClick={() => void setTeamDefault(teamDefaultFormId === form.id ? null : form.id)}
                                >
                                  {teamDefaultFormId === form.id ? '取消默认' : '设为默认'}
                                </button>
                                <button data-action="danger"
                                  type="button"
                                  className="config-page-link danger"
                                  aria-label={`删除表单${form.name}`}
                                  title="删除表单"
                                  disabled={formBusy || form.id === -1}
                                  onClick={() => void removeForm(form)}
                                >
                                  <Trash2 size={16} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="physical-entry-config-empty">暂无表单，点击「新建表单」创建。</p>
                )}
              </div>
            </div>
          </div>
          <div className="config-page-editor">
            <div className="config-page-editor-head">
              <h3>{editingFormId === null ? '新建表单' : '编辑表单'}</h3>
              <span>{draftName.trim() || '未命名'} · {draftCodes.length} 项指标</span>
            </div>
  <div className="physical-entry-config">
    <div className="physical-entry-config-head">
      <label>
        <span>表单名称</span>
        <input
          aria-label="表单名称"
          value={draftName}
          maxLength={60}
          placeholder="例如：赛前体能普查"
          onChange={(event) => setDraftName(event.target.value)}
        />
      </label>
      <label className="physical-entry-config-toggle">
        <input
          type="checkbox"
          checked={draftTargets}
          onChange={(event) => setDraftTargets(event.target.checked)}
        />
        <span>显示教练目标列</span>
      </label>

    </div>
    <div className="physical-entry-config-body">
      <div className="physical-entry-config-pick">
        <div className="physical-entry-config-pick-head">
          <h4>可勾选指标</h4>
          <div className="physical-entry-config-quick">
            <input
              type="search"
              aria-label="搜索可勾选指标"
              placeholder="搜索名称或单位"
              value={draftQuery}
              onChange={(event) => setDraftQuery(event.target.value)}
            />
            <button
              type="button"
              className="ghost-button"
              disabled={formBusy || !filteredPickMetrics.length}
              title="勾选当前搜索到的全部指标"
              onClick={() => setDraftCodesFor(filteredPickMetrics, true)}
            >
              全选
            </button>
            <button data-action="neutral"
              type="button"
              className="ghost-button"
              disabled={formBusy || !filteredPickMetrics.length}
              title="取消当前搜索到的全部指标"
              onClick={() => setDraftCodesFor(filteredPickMetrics, false)}
            >
              清空
            </button>
          </div>
        </div>
        {filteredPickGroups.map(([label, groupMetricsList]) => {
          const selectedCount = groupMetricsList.filter((metric) =>
            draftCodes.includes(metric.code)
          ).length;
          const allSelected = selectedCount === groupMetricsList.length;
          const collapsed = collapsedGroups.has(label);
          return (
            <div key={label} className="physical-entry-config-group">
              <GroupToggle
                checked={allSelected}
                indeterminate={selectedCount > 0 && !allSelected}
                label={label}
                count={groupMetricsList.length}
                collapsed={collapsed}
                onCollapse={() => toggleGroupCollapsed(label)}
                onToggle={() => toggleDraftGroup(groupMetricsList, allSelected)}
              />
              {!collapsed && (
                <div className="physical-entry-config-group-items">
                  {groupMetricsList.map((metric) => (
                    <label key={metric.code}>
                      <input
                        type="checkbox"
                        checked={draftCodes.includes(metric.code)}
                        onChange={() => toggleDraftCode(metric.code)}
                      />
                      <span>
                        {metric.label}
                        <small>{metric.unit}</small>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {!filteredPickGroups.length && (
          <p className="physical-entry-config-empty">没有匹配的指标</p>
        )}
      </div>
      <div className="physical-entry-config-order">
        <h4>已选内容（{draftMetrics.length} 项）</h4>
        {draftMetrics.length ? (
          <ol>
            {draftMetrics.map((metric, index) => (
              <li key={metric.code}>
                <span>
                  {index + 1}. {metric.label}
                  <small>{metric.unit}</small>
                </span>
                <div>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`${metric.label}上移`}
                    disabled={index === 0 || formBusy}
                    onClick={() => moveDraftCode(metric.code, -1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`${metric.label}下移`}
                    disabled={index === draftMetrics.length - 1 || formBusy}
                    onClick={() => moveDraftCode(metric.code, 1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <button data-action="danger"
                    type="button"
                    className="icon-button remove"
                    aria-label={`${metric.label}移除`}
                    title="移除该指标"
                    disabled={formBusy}
                    onClick={() => removeDraftCode(metric.code)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="physical-entry-config-empty">尚未选择指标，请从左侧勾选。</p>
        )}
      </div>
    </div>
    {formError && (
      <p className="physical-entry-error" role="alert">
        {formError}
      </p>
    )}

  </div>
          </div>
          {configConfirmCancel && (
            <div className="config-page-confirm" role="alert">
              <span>表单配置有尚未保存的修改，确定放弃并返回录入页面吗？</span>
              <div>
                <button data-action="edit"
                  type="button"
                  className="secondary-button"
                  disabled={formBusy}
                  onClick={() => setConfigConfirmCancel(false)}
                >
                  继续编辑
                </button>
                <button data-action="danger"
                  type="button"
                  className="ghost-button danger"
                  onClick={cancelConfig}
                >
                  放弃修改
                </button>
              </div>
            </div>
          )}
          <footer className="config-page-footer">
            <button
              type="button"
              className="secondary-button"
              disabled={formBusy}
              onClick={requestCloseConfig}
            >
              取消
            </button>
            <button data-action="save"
              type="button"
              className="primary-button"
              disabled={formBusy}
              onClick={() => void saveConfig()}
            >
              {formBusy ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />}
              保存配置
            </button>
          </footer>
        </section>
      ) : (
        <section
          className="physical-entry-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="physical-entry-title"
        >
          <header>
          <div>
            <h2 id="physical-entry-title">在线录入测试成绩</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="关闭" disabled={busy}>
            <X size={16} />
          </button>
        </header>
        <form onSubmit={save}>
          <div className="physical-entry-meta">
            <div className="physical-entry-athlete-field">
              <span className="physical-entry-field-label">
                运动员（{projectLabel(project)} · {teamName || '全部队伍'}）
              </span>
              <div className="physical-entry-athlete">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="上一位运动员"
                  title="上一位"
                  disabled={!hasPrev || busy}
                  onClick={() => go(-1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <select
                  aria-label="录入运动员"
                  value={athleteId}
                onChange={(event) => {
                  setAthleteId(event.target.value);
                  setFormMetrics({});
                  setFormTargets({});
                  setFormDirections({});
                  setError('');
                }}
                  required
                >
                  <option value="">请选择运动员</option>
                  {athletes.map((athlete) => (
                    <option key={athlete.id} value={athlete.id}>
                      {athlete.team || '未分配队伍'} · {athlete.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="下一位运动员"
                  title="下一位"
                  disabled={!hasNext || busy}
                  onClick={() => go(1)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <small className="physical-entry-position">
                {athleteIndex >= 0
                  ? `第 ${athleteIndex + 1} / ${athletes.length} 位 · 可用「保存并下一位」连续录入`
                  : `当前队伍共 ${athletes.length} 位运动员`}
              </small>
            </div>
            <label>
              <span>测试日期</span>
              <input
                type="date"
                aria-label="录入测试日期"
                value={testDate}
                onChange={(event) => {
                  manualDateRef.current = true;
                  setTestDate(event.target.value);
                }}
                required
              />
            </label>
            <label>
              <span>测试协议（选填）</span>
              <input
                aria-label="录入测试协议"
                value={protocol}
                maxLength={500}
                placeholder="例如：国家队统一测试方案"
                onChange={(event) => setProtocol(event.target.value)}
              />
            </label>
            <label>
              <span>备注（选填）</span>
              <input
                aria-label="录入备注"
                value={notes}
                maxLength={500}
                placeholder="例如：阶段体能后测"
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>
          </div>

          <div className="physical-entry-formbar">
            <label className="formbar-select-field">
              <select
                aria-label="录入表单"
                value={formSelection.choice}
                title={`当前：${selectedFormTitle}。可切换历史指标动态表单、自定义表单或系统默认表单。`}
                onChange={(event) => {
                  const raw = event.target.value;
                  chooseForm(raw === 'dynamic' ? 'dynamic' : raw === '' ? '' : Number(raw));
                }}
              >
                {formSelection.dynamicCodes.length > 0 && (
                  <option
                    value="dynamic"
                    title={`历史指标动态表单（${formSelection.dynamicCodes.length} 项）`}
                  >
                    历史指标动态表单（{formSelection.dynamicCodes.length} 项）
                  </option>
                )}
                {orderedForms.map((form) => (
                  <option key={form.id} value={form.id} title={formOptionLabel(form)}>
                    {formOptionLabel(form)}
                  </option>
                ))}
                <option value="" title="系统默认表单（全部指标）">
                  系统默认表单（全部指标）
                </option>
              </select>
            </label>
            <button
              type="button"
              className="secondary-button formbar-config-btn"
              onClick={openConfig}
              disabled={busy}
            >
              <Settings2 size={15} />
              <span>配置表单</span>
            </button>
            <button
              type="button"
              className={`secondary-button formbar-default-btn${
                activeForm && teamDefaultFormId === activeForm.id ? ' is-current-default' : ''
              }`}
              disabled={!activeForm || !athleteTeamId || formBusy}
              title={
                !athleteTeamId
                  ? '当前运动员未分配队伍，无法设置小队默认表单'
                  : activeForm && teamDefaultFormId === activeForm.id
                    ? `「${activeForm.name}」已是「${athleteTeamName}」的默认录入表单`
                    : `把「${activeForm?.name ?? ''}」设为「${athleteTeamName}」的默认录入表单`
              }
              onClick={() => void setTeamDefault(activeForm?.id ?? null)}
            >
              <Star size={15} />
              <span>设为{athleteTeamName ? `「${athleteTeamName}」` : '小队'}默认</span>
            </button>
            {teamDefaultFormId !== null && (
              <button
                type="button"
                className="secondary-button formbar-reset-btn"
                disabled={formBusy}
                onClick={() => void setTeamDefault(null)}
              >
                恢复系统默认
              </button>
            )}
          </div>

          <div className="physical-entry-scroll">
            <div className={`physical-entry-columns${showTargets ? '' : ' no-targets'}`}>
              <span>测试指标</span>
              <span>实测成绩</span>
              <span aria-hidden="true" />
              {showTargets && (
                <>
                  <span>
                    教练目标（选填）
                    <em title="填写后卡片会做「标准对比」，不填则只记录实测值">用于标准对比</em>
                  </span>
                  <span aria-hidden="true" />
                  <span>指标方向</span>
                </>
              )}
            </div>
            {grouped.map(([label, groupMetricsList]) => (
              <section className="physical-entry-group" key={label}>
                <h3
                  style={
                    {
                      '--metric-color':
                        groupMetricsList[0].source === 'legacy'
                          ? STRENGTH_GROUPS[
                              groupMetricsList[0].group as keyof typeof STRENGTH_GROUPS
                            ]?.color
                          : undefined,
                    } as CSSProperties
                  }
                >
                  <i />
                  {label}
                </h3>
                {groupMetricsList.map((metric) => {
                  const direction = formDirections[metric.code] ?? metric.direction;
                  const targetAllowed =
                    metric.source === 'dictionary'
                      ? direction !== 'neutral'
                      : metric.targetEnabled && direction !== 'neutral';
                  return (
                  <div
                    className={`physical-entry-row${showTargets ? '' : ' no-targets'}`}
                    key={metric.code}
                  >
                    <label htmlFor={`physical-entry-${metric.code}`}>
                      <strong>{metric.label}</strong>
                      <small>{metric.unit}</small>
                    </label>
                    <div>
                      <input
                        id={`physical-entry-${metric.code}`}
                        type="number"
                        step="0.1"
                        min={metric.min ?? undefined}
                        max={metric.max ?? undefined}
                        value={formMetrics[metric.code] ?? ''}
                        placeholder="待采集"
                        onChange={(event) => {
                          dirtyRef.current.add(metric.code);
                          setFormMetrics((current) => ({
                            ...current,
                            [metric.code]: event.target.value,
                          }));
                        }}
                      />
                    </div>
                    <span className="physical-entry-unit">{metric.unit}</span>
                    {showTargets && (
                      <>
                        <div className={targetAllowed ? '' : 'target-disabled'}>
                          <input
                            aria-label={`${metric.label}教练目标`}
                            type="number"
                            step="0.1"
                            min={metric.min ?? undefined}
                            max={metric.max ?? undefined}
                            disabled={!targetAllowed}
                            title={
                              targetAllowed
                                ? '填写后卡片按「标准对比」展示达成情况'
                                : direction === 'neutral'
                                  ? '当前为无方向，选择越高/越低越好后可填写目标'
                                  : '该指标不参与达标评价，不支持填写目标'
                            }
                            value={formTargets[metric.code] ?? ''}
                            placeholder={targetAllowed ? '未设置' : direction === 'neutral' ? '无方向' : '不评价'}
                            onChange={(event) => {
                              dirtyRef.current.add(metric.code);
                              setFormTargets((current) => ({
                                ...current,
                                [metric.code]: event.target.value,
                              }));
                            }}
                          />
                        </div>
                        <span className="physical-entry-unit">
                          {targetAllowed ? metric.unit : '—'}
                        </span>
                        <div>
                          <select
                            aria-label={`${metric.label}指标方向`}
                            className="physical-entry-direction"
                            title="指标方向影响目标达成率计算，可独立保存"
                            value={direction}
                            onChange={(event) => {
                              dirtyRef.current.add(metric.code);
                              setFormDirections((current) => ({
                                ...current,
                                [metric.code]: event.target.value as 'higher_better' | 'lower_better' | 'neutral',
                              }));
                            }}
                          >
                            <option value="higher_better">越高越好</option>
                            <option value="lower_better">越低越好</option>
                            <option value="neutral">无方向</option>
                          </select>
                        </div>
                      </>
                    )}
                  </div>
                  );
                })}
              </section>
            ))}
          </div>
          {error && (
            <p className="physical-entry-error" role="alert">
              {error}
            </p>
          )}
          <div className="physical-entry-status">
            <div className="entry-tip-heading">
              <span className="entry-tip-heading-icon" aria-hidden="true">
                <CircleAlert size={12} strokeWidth={2.6} />
              </span>
              <strong>【注意】</strong>
            </div>
            {outOfPeriod && (
              <p className="entry-tip" role="status">
                {'该日期不在当前统计周期（'}
                <strong className="entry-tip-key">{from}</strong>
                {' 至 '}
                <strong className="entry-tip-key">{to}</strong>
                {'）内，保存后需要切换周期才能在卡片中看到。'}
              </p>
            )}
            <p className="entry-tip" role="status">
              {backfillNotice && (
                <>
                  <BackfillPrefix text={backfillNotice} />
                  {'；'}
                </>
              )}
              <strong className="entry-tip-term">保存将覆盖同日同类型原记录</strong>
              {'（无原记录则新增），并立即联动'}
              {testType === '专项测试' ? '专项测试表现' : '本卡片趋势与标准对比'}
              {'。'}
            </p>
            {notice && (
              <p className="entry-tip" role="status">
                {notice}
              </p>
            )}
            <p className="entry-tip">
              <strong className="entry-tip-key">实测成绩</strong>
              {'：本次测试的真实数值，至少填一项。'}
              <strong className="entry-tip-key">教练目标</strong>
              {'：给该运动员定的达标线，填了卡片才会做「'}
              <strong className="entry-tip-term">标准对比</strong>
              {'」；显示「'}
              <strong className="entry-tip-term">不评价</strong>
              {'」的指标不参与达标判断（形态类、激流专项等），显示「'}
              <strong className="entry-tip-term">无方向</strong>
              {'」的指标是字典里还没设置「'}
              <strong className="entry-tip-term">越高越好／越低越好</strong>
              {'」，先去指标字典补方向即可填写。'}
            </p>
          </div>
          <footer>
            <span className="physical-entry-count">已填写 {filledCodes.length} 项实测成绩</span>
            <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button data-action="save"
              type="button"
              className="ghost-button"
              disabled={busy || !athleteId}
              title="不填写实测成绩也能保存教练目标与指标方向"
              onClick={() => void saveConfigOnly()}
            >
              仅保存目标/方向
            </button>
            <button data-action="save"
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => void submit('next')}
            >
              {busy ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />}
              保存并下一位
            </button>
            <button data-action="save" className="primary-button" disabled={busy}>
              {busy ? (
                <>
                  <LoaderCircle className="spin" size={16} />
                  保存中…
                </>
              ) : (
                <>
                  <Save size={16} />
                  保存测试成绩
                </>
              )}
            </button>
          </footer>
        </form>
        </section>
      )}
    </div>
  );
}
