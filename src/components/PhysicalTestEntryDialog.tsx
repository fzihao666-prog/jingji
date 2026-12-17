import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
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
import {
  formSelectionDescription,
  resolvePhysicalFormSelection,
  selectionFromChoice,
  type PhysicalFormChoice,
} from './strength-form-selection';
import './PhysicalTestEntryDialog.css';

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

// 分组三态勾选：全选 / 部分 / 未选，基于当前搜索过滤后的指标集合。
function GroupToggle({
  checked,
  indeterminate,
  label,
  onToggle,
}: {
  checked: boolean;
  indeterminate: boolean;
  label: string;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label className="physical-entry-config-group-toggle">
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        aria-label={`全选分组：${label}`}
        onChange={onToggle}
      />
      <strong>{label}</strong>
      <span>({checked ? '全选' : indeterminate ? '部分' : '未选'})</span>
    </label>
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
  const [configOpen, setConfigOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftCodes, setDraftCodes] = useState<string[]>([]);
  const [draftQuery, setDraftQuery] = useState('');
  const [draftTargets, setDraftTargets] = useState(true);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');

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
  const effectiveFormChoice =
    autoFormSelection.source === 'teamDefault' ? null : manualFormChoice;
  const formSelection = useMemo(
    () =>
      effectiveFormChoice === null
        ? autoFormSelection
        : selectionFromChoice(effectiveFormChoice, autoFormSelection.dynamicCodes, forms, metrics),
    [autoFormSelection, effectiveFormChoice, forms, metrics]
  );
  const formContextKey = `${athleteId}|${autoFormSelection.source}|${autoFormSelection.metricCodes.join(',')}`;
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
  const teamDefaultFormId =
    formSelection.source === 'teamDefault' ? formSelection.form?.id ?? null : null;
  // 表单下拉：历史动态表单优先展示，本队默认排前，其余按名称排序。
  const orderedForms = useMemo(() => {
    const list = [...forms];
    return list.sort((a, b) => {
      if (a.id === teamDefaultFormId) return -1;
      if (b.id === teamDefaultFormId) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [forms, teamDefaultFormId]);

  // 统一载入配置草稿三件套：表单名、指标 code、目标列开关，并清空搜索词。
  const resetDraftFromForm = useCallback(
    (form: StrengthEntryForm | null, codes?: string[]) => {
      const available = new Set(
        metrics.filter((metric) => metric.key !== 'trainingYears').map((metric) => metric.code)
      );
      const source = codes ?? form?.metricCodes ?? [...available];
      setDraftName(form?.name ?? '');
      setDraftCodes(source.filter((code) => available.has(code)));
      setDraftTargets(form ? form.showTargets : true);
      setDraftQuery('');
      setFormError('');
    },
    [metrics]
  );

  const chooseForm = useCallback(
    (choice: PhysicalFormChoice) => {
      setManualFormChoice(choice);
      const next = selectionFromChoice(choice, autoFormSelection.dynamicCodes, forms, metrics);
      const allowed = new Set(next.metricCodes);
      setFormMetrics((current) =>
        Object.fromEntries(Object.entries(current).filter(([code]) => allowed.has(code)))
      );
      setFormTargets((current) =>
        Object.fromEntries(Object.entries(current).filter(([code]) => allowed.has(code)))
      );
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
    resetDraftFromForm(activeForm, formSelection.metricCodes);
    setConfigOpen(true);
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

  async function persistForm(overwrite: boolean) {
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
        id: overwrite && activeForm ? activeForm.id : undefined,
        project,
        name,
        metricCodes: draftCodes,
        showTargets: draftTargets,
      });
      const refreshed = await api.strengthEntryForms(project);
      setForms(refreshed.forms);
      setTeamDefaults(refreshed.teamDefaults);
      setManualFormChoice(result.form.id);
      setConfigOpen(false);
      setNotice(`表单「${result.form.name}」已保存并启用。`);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : '表单保存失败。');
    } finally {
      setFormBusy(false);
    }
  }

  async function removeForm() {
    if (!activeForm) return;
    setFormBusy(true);
    setFormError('');
    try {
      await api.deleteStrengthEntryForm(activeForm.id);
      const refreshed = await api.strengthEntryForms(project);
      setForms(refreshed.forms);
      setTeamDefaults(refreshed.teamDefaults);
      setManualFormChoice('');
      setConfigOpen(false);
      setNotice(`表单「${activeForm.name}」已删除。`);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : '表单删除失败。');
    } finally {
      setFormBusy(false);
    }
  }

  async function setTeamDefault(formId: number | null) {
    if (!athleteTeamId) return;
    setFormBusy(true);
    setFormError('');
    try {
      const result = await api.setTeamDefaultEntryForm({
        project,
        teamId: athleteTeamId,
        formId,
      });
      setTeamDefaults(result.teamDefaults);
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

  return (
    <div
      className="modal-backdrop physical-entry-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        className="physical-entry-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="physical-entry-title"
      >
        <header>
          <div>
            <h2 id="physical-entry-title">在线录入测试成绩</h2>
            <small>
              保存后写入{testType}档案，按指标覆盖同日同类型原记录（无原记录则新增）。
              {testType === '专项测试' ? '并立即联动专项测试表现。' : '并立即联动本卡片趋势与标准对比。'}
            </small>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="关闭" disabled={busy}>
            <X size={20} />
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
            <label>
              <span>录入表单</span>
              <select
                aria-label="录入表单"
                value={formSelection.choice}
                disabled={formSelection.source === 'teamDefault'}
                title={
                  formSelection.source === 'teamDefault'
                    ? `本队默认表单「${formSelection.form?.name ?? ''}」优先，指标列表固定`
                    : '可切换历史动态表单、专属表单或系统默认'
                }
                onChange={(event) => {
                  const raw = event.target.value;
                  chooseForm(raw === 'dynamic' ? 'dynamic' : raw === '' ? '' : Number(raw));
                }}
              >
                {formSelection.dynamicCodes.length > 0 && (
                  <option value="dynamic">
                    历史指标动态表单（{formSelection.dynamicCodes.length} 项）
                  </option>
                )}
                {orderedForms.map((form) => (
                  <option key={form.id} value={form.id}>
                    {form.name}（{form.metricCodes.length} 项）
                    {form.id === teamDefaultFormId ? ' · 本队默认' : ''}
                  </option>
                ))}
                <option value="">系统默认表单（全部指标）</option>
              </select>
            </label>
            <button type="button" className="secondary-button" onClick={openConfig} disabled={busy}>
              <Settings2 size={15} />
              配置表单
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={!activeForm || !athleteTeamId || formBusy}
              title={
                !athleteTeamId
                  ? '当前运动员未分配队伍，无法设置小队默认表单'
                  : `把「${activeForm?.name ?? ''}」设为「${athleteTeamName}」的默认录入表单`
              }
              onClick={() => void setTeamDefault(activeForm?.id ?? null)}
            >
              <Star size={15} />
              设为{athleteTeamName ? `「${athleteTeamName}」` : '小队'}默认
            </button>
            {teamDefaultFormId !== null && (
              <button
                type="button"
                className="ghost-button"
                disabled={formBusy}
                onClick={() => void setTeamDefault(null)}
              >
                恢复系统默认
              </button>
            )}
            <small className="physical-entry-formhint">
              {formSelectionDescription(formSelection)} · {visibleMetrics.length} 项指标
              {formSelection.source === 'teamDefault' ? '（本队默认优先）' : ''}
            </small>
          </div>

          {configOpen && (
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
                <button
                  type="button"
                  className="ghost-button"
                  onClick={() => setConfigOpen(false)}
                  disabled={formBusy}
                >
                  收起
                </button>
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
                      <button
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
                    return (
                      <div key={label} className="physical-entry-config-group">
                        <GroupToggle
                          checked={allSelected}
                          indeterminate={selectedCount > 0 && !allSelected}
                          label={label}
                          onToggle={() => toggleDraftGroup(groupMetricsList, allSelected)}
                        />
                        <div>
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
                      </div>
                    );
                  })}
                  {!filteredPickGroups.length && (
                    <p className="physical-entry-config-empty">没有匹配的指标</p>
                  )}
                </div>
                <div className="physical-entry-config-order">
                  <h4>录入顺序（{draftMetrics.length} 项）</h4>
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
                            disabled={index === 0}
                            onClick={() => moveDraftCode(metric.code, -1)}
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`${metric.label}下移`}
                            disabled={index === draftMetrics.length - 1}
                            onClick={() => moveDraftCode(metric.code, 1)}
                          >
                            <ArrowDown size={14} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
              {formError && (
                <p className="physical-entry-error" role="alert">
                  {formError}
                </p>
              )}
              <div className="physical-entry-config-actions">
                <button
                  type="button"
                  className="primary-button"
                  disabled={formBusy}
                  onClick={() => void persistForm(false)}
                >
                  保存为新表单
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={formBusy || !activeForm}
                  onClick={() => void persistForm(true)}
                >
                  覆盖「{activeForm?.name ?? '当前表单'}」
                </button>
                <button
                  type="button"
                  className="ghost-button danger"
                  disabled={formBusy || !activeForm}
                  onClick={() => void removeForm()}
                >
                  <Trash2 size={15} />
                  删除表单
                </button>
              </div>
            </div>
          )}

          {outOfPeriod && (
            <p className="physical-entry-warning" role="status">
              该日期不在当前统计周期（{from} 至 {to}）内，保存后需要切换周期才能在卡片中看到。
            </p>
          )}
          {backfillNotice && (
            <p className="physical-entry-backfill" role="status">
              {backfillNotice}
            </p>
          )}
          {notice && (
            <p className="physical-entry-notice" role="status">
              {notice}
            </p>
          )}
          <p className="physical-entry-legend">
            <strong>实测成绩</strong>：本次测试的真实数值，至少填一项。
            <strong>教练目标</strong>：给该运动员定的达标线，填了卡片才会做「标准对比」；显示
            <strong>「不评价」</strong>的指标不参与达标判断（形态类、激流专项等），显示
            <strong>「无方向」</strong>的指标是字典里还没设置「越高越好／越低越好」，先去指标字典补方向即可填写。
          </p>
          <div className="physical-entry-scroll">
            <div className={`physical-entry-columns${showTargets ? '' : ' no-targets'}`}>
              <span>测试指标</span>
              <span>实测成绩</span>
              {showTargets && (
                <span>
                  教练目标（选填）
                  <em title="填写后卡片会做「标准对比」，不填则只记录实测值">用于标准对比</em>
                </span>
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
                      <span>{metric.unit}</span>
                    </div>
                    {showTargets && (
                      <div className={targetAllowed ? '' : 'target-disabled'}>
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
                        <span>{targetAllowed ? metric.unit : '—'}</span>
                      </div>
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
          <footer>
            <span className="physical-entry-count">已填写 {filledCodes.length} 项实测成绩</span>
            <button
              type="button"
              className="ghost-button"
              disabled={busy || !athleteId}
              title="不填写实测成绩也能保存教练目标与指标方向"
              onClick={() => void saveConfigOnly()}
            >
              仅保存目标/方向
            </button>
            <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => void submit('next')}
            >
              {busy ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />}
              保存并下一位
            </button>
            <button className="primary-button" disabled={busy}>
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
    </div>
  );
}
