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
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { projectLabel } from '../../shared/projects';
import {
  STRENGTH_GROUPS,
  type StrengthCatalogMetric,
  type StrengthEntryForm,
  type StrengthMetricValues,
} from '../../shared/strength-model';
import { api } from '../api';
import type { Athlete, Project } from '../types';
import { toIsoDate } from '../utils';
import './PhysicalTestEntryDialog.css';

type Props = {
  athletes: Athlete[];
  metrics: StrengthCatalogMetric[];
  project: Project;
  teamName?: string;
  defaultAthleteId: number | null;
  from: string;
  to: string;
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

export function PhysicalTestEntryDialog({
  athletes,
  metrics,
  project,
  teamName,
  defaultAthleteId,
  from,
  to,
  onClose,
  onSaved,
}: Props) {
  const [athleteId, setAthleteId] = useState<string>(
    defaultAthleteId ? String(defaultAthleteId) : ''
  );
  const [testDate, setTestDate] = useState(() => defaultDate(from, to));
  const [protocol, setProtocol] = useState('');
  const [notes, setNotes] = useState('');
  const [formMetrics, setFormMetrics] = useState<FormValues>({});
  const [formTargets, setFormTargets] = useState<FormValues>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // 表单配置：系统默认表单（selectedFormId = ''）或自定义表单。
  const [forms, setForms] = useState<StrengthEntryForm[]>([]);
  const [teamDefaults, setTeamDefaults] = useState<Array<{ teamId: number; formId: number }>>([]);
  const [selectedFormId, setSelectedFormId] = useState<number | ''>('');
  const [formTouched, setFormTouched] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftCodes, setDraftCodes] = useState<string[]>([]);
  const [draftTargets, setDraftTargets] = useState(true);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!athleteId && defaultAthleteId) setAthleteId(String(defaultAthleteId));
  }, [athleteId, defaultAthleteId]);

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

  const activeForm = useMemo(
    () => forms.find((form) => form.id === selectedFormId) ?? null,
    [forms, selectedFormId]
  );
  const visibleMetrics = useMemo(() => {
    if (!activeForm) return metrics.filter((metric) => metric.key !== 'trainingYears');
    const order = new Map(activeForm.metricCodes.map((code, index) => [code, index]));
    return metrics
      .filter((metric) => order.has(metric.code))
      .sort((left, right) => order.get(left.code)! - order.get(right.code)!);
  }, [activeForm, metrics]);
  const grouped = useMemo(() => groupMetrics(visibleMetrics), [visibleMetrics]);
  const showTargets = activeForm ? activeForm.showTargets : true;

  const currentAthlete = athletes.find((athlete) => athlete.id === Number(athleteId)) ?? null;
  const athleteIndex = athletes.findIndex((athlete) => athlete.id === Number(athleteId));
  const hasPrev = athleteIndex > 0;
  const hasNext = athleteIndex >= 0 && athleteIndex < athletes.length - 1;
  const athleteTeamId = currentAthlete?.teamId ?? null;
  const athleteTeamName = currentAthlete?.team || teamName || '';
  const teamDefaultFormId = athleteTeamId
    ? teamDefaults.find((item) => item.teamId === athleteTeamId)?.formId ?? null
    : null;

  function applyForm(id: number | '', touch: boolean) {
    setSelectedFormId(id);
    if (touch) setFormTouched(true);
    const form = forms.find((item) => item.id === id) ?? null;
    const allowed = form
      ? new Set(form.metricCodes)
      : new Set(
          metrics.filter((metric) => metric.key !== 'trainingYears').map((metric) => metric.code)
        );
    setFormMetrics((current) =>
      Object.fromEntries(Object.entries(current).filter(([code]) => allowed.has(code)))
    );
    setFormTargets((current) =>
      Object.fromEntries(Object.entries(current).filter(([code]) => allowed.has(code)))
    );
  }

  // 未手动选择表单时，跟随运动员所在小队的默认表单。
  useEffect(() => {
    if (formTouched) return;
    const nextId = teamDefaultFormId ?? '';
    setSelectedFormId((current) => (current === nextId ? current : nextId));
  }, [formTouched, teamDefaultFormId]);

  function go(delta: number) {
    const next = athletes[athleteIndex + delta];
    if (!next) return;
    setAthleteId(String(next.id));
    setFormMetrics({});
    setFormTargets({});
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
      await api.saveStrengthTest({
        athleteId: targetAthleteId,
        testDate,
        metrics: values,
        targets,
        notes,
        protocol: protocol.trim() || undefined,
        customMetrics,
      });
      onSaved({
        athleteId: targetAthleteId,
        testDate,
        metricCodes: filledCodes,
        protocolKey: JSON.stringify([protocol.trim() || notes.trim(), '', '']),
      });
      const savedName = currentAthlete?.name ?? '运动员';
      if (mode === 'next' && hasNext) {
        const nextAthlete = athletes[athleteIndex + 1];
        go(1);
        setNotice(
          `已保存 ${savedName} 的 ${filledCodes.length} 项成绩，已切换到下一位：${nextAthlete.name}。`
        );
      } else if (mode === 'next') {
        setFormMetrics({});
        setFormTargets({});
        setNotice(`已保存 ${savedName} 的 ${filledCodes.length} 项成绩，已是本队最后一位。`);
      } else {
        onClose();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '测试成绩保存失败。');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void submit('close');
  }

  function openConfig() {
    setDraftName(activeForm?.name ?? '');
    setDraftCodes(visibleMetrics.map((metric) => metric.code));
    setDraftTargets(showTargets);
    setFormError('');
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
      setFormTouched(true);
      setSelectedFormId(result.form.id);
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
      setFormTouched(false);
      setSelectedFormId('');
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

  const draftMetrics = useMemo(() => {
    const byCode = new Map(metrics.map((metric) => [metric.code, metric]));
    return draftCodes
      .map((code) => byCode.get(code))
      .filter((metric): metric is StrengthCatalogMetric => Boolean(metric));
  }, [draftCodes, metrics]);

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
            <small>保存后直接写入体能测试档案，并立即联动本卡片趋势与标准对比。</small>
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
                onChange={(event) => setTestDate(event.target.value)}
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
                value={selectedFormId}
                onChange={(event) =>
                  applyForm(event.target.value ? Number(event.target.value) : '', true)
                }
              >
                <option value="">系统默认表单（全部指标）</option>
                {forms.map((form) => (
                  <option key={form.id} value={form.id}>
                    {form.name}（{form.metricCodes.length} 项）
                  </option>
                ))}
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
              {activeForm
                ? `当前「${activeForm.name}」· ${visibleMetrics.length} 项指标${
                    athleteTeamId && teamDefaultFormId === activeForm.id ? ' · 本队默认' : ''
                  }`
                : `系统默认表单 · ${visibleMetrics.length} 项指标${
                    athleteTeamId && teamDefaultFormId ? '（本队已配置默认表单，可在上方切换）' : ''
                  }`}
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
                  <h4>可勾选指标</h4>
                  {groupMetrics(metrics.filter((metric) => metric.key !== 'trainingYears')).map(
                    ([label, groupMetricsList]) => (
                      <div key={label} className="physical-entry-config-group">
                        <strong>{label}</strong>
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
                    )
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
                {groupMetricsList.map((metric) => (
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
                        onChange={(event) =>
                          setFormMetrics((current) => ({
                            ...current,
                            [metric.code]: event.target.value,
                          }))
                        }
                      />
                      <span>{metric.unit}</span>
                    </div>
                    {showTargets && (
                      <div className={metric.targetEnabled ? '' : 'target-disabled'}>
                        <input
                          aria-label={`${metric.label}教练目标`}
                          type="number"
                          step="0.1"
                          min={metric.min ?? undefined}
                          max={metric.max ?? undefined}
                          disabled={!metric.targetEnabled}
                          title={
                            metric.targetEnabled
                              ? '填写后卡片按「标准对比」展示达成情况'
                              : metric.direction === 'neutral'
                                ? '该指标在指标字典中未设置好坏方向，无法判断达标，不支持填写目标'
                                : '该指标不参与达标评价，不支持填写目标'
                          }
                          value={formTargets[metric.code] ?? ''}
                          placeholder={
                            metric.targetEnabled
                              ? '未设置'
                              : metric.direction === 'neutral'
                                ? '无方向'
                                : '不评价'
                          }
                          onChange={(event) =>
                            setFormTargets((current) => ({
                              ...current,
                              [metric.code]: event.target.value,
                            }))
                          }
                        />
                        <span>{metric.targetEnabled ? metric.unit : '—'}</span>
                      </div>
                    )}
                  </div>
                ))}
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
