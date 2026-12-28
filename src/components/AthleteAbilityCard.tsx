import { ArrowDown, ArrowUp, Copy, Pencil, Plus, RefreshCw, Save, Search, Settings2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  abilityMetricKey,
  abilityKindLabels,
  abilityMetricKind,
  type AbilityKind,
  type AbilityMetricOption,
  type AbilityModel,
  type AbilityModelDraft,
  type AbilityModelInput,
  type AbilityModelScope,
  type AbilityStandardChange,
  type AbilityModelsPayload,
  type AbilityResult,
} from '../../shared/ability-model';
import { testMeasurementSides } from '../../shared/test-template';
import {
  blankMetric, buildDraftDimensions, changeProjectStandard, draftForReference, hasNewMeasurement, invalidStandard, metricLabel, storedDraftMetric,
  type DraftDimension, type DraftMetric,
} from './champion-draft';
import { ChampionBuilder } from './ChampionBuilder';
export { championStandardPatch, metricLabel } from './champion-draft';
import { api, ApiRequestError } from '../api';
import { AbilityRadar } from './AbilityRadar';
export { AbilityRadar, abilityRadarScale } from './AbilityRadar';
import { AppCard, ContentState } from './PageLayout';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';
import { readEarlierAbility } from './ability-history';
import { AbilityResultDialog } from './AbilityResultDialog';
import './AthleteAbilityCard.css';
import { ERGOMETER_LEVELS } from '../../shared/champion-model';
import { ergometerType } from '../../shared/ability-model';
import { championUnit, formatChampionValue, isTimedMetric, parseChampionValue } from './champion-values';
import type { ErgLevel } from '../../shared/ability-model';

type Scope = {
  teamName?: string;
  athleteId: number;
  athleteName?: string;
  teamId: number | null;
  from: string;
  to: string;
  kind: AbilityKind;
  profile?: boolean;
  title?: string;
  refreshKey?: number;
  onStandardSaved?: () => void;
  onResultsSaved?: () => void;
};

type MetricComboOption = {
  key: string;
  label: string;
  searchText: string;
  disabled: boolean;
};

function MetricCombobox({
  options,
  value,
  onSelect,
  autoFocus,
}: {
  options: MetricComboOption[];
  autoFocus?: boolean;
  value: string;
  onSelect: (key: string) => void;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = options.find((item) => item.key === value);
  const keyword = query.trim().toLowerCase();
  const matches = keyword
    ? options.filter((item) => item.searchText.toLowerCase().includes(keyword))
    : options;
  const visible = selected && !matches.some((item) => item.key === value)
    ? [selected, ...matches]
    : matches;
  const index = Math.min(active, Math.max(0, visible.length - 1));
  const expanded = open && visible.length > 0;
  const optionId = (position: number) => `${listId}-${position}`;

  function commit(option: MetricComboOption) {
    if (option.disabled) return;
    if (option.key !== value) onSelect(option.key);
    setQuery('');
    setOpen(false);
    setActive(0);
    inputRef.current?.blur();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        setOpen(false);
        setQuery('');
      }
      return;
    }
    if (event.key === 'Enter') {
      // 吞掉回车：既不提交所在表单，也只在展开时选中当前项
      event.preventDefault();
      if (expanded && visible[index]) commit(visible[index]);
      else setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const next = expanded
        ? Math.max(0, Math.min(visible.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
        : 0;
      setActive(next);
      requestAnimationFrame(() =>
        document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
      );
    }
  }

  return (
    <div className="ability-metric-combo">
      <input
        ref={inputRef}
        autoFocus={autoFocus}
        type="text"
        role="combobox"
        aria-label="测试指标"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && visible[index] ? optionId(index) : undefined}
        autoComplete="off"
        placeholder="选择指标"
        value={open ? query : selected?.label ?? ''}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setQuery('');
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={handleKey}
      />
      <Search size={16} aria-hidden />
      {expanded && (
        <ul role="listbox" id={listId} aria-label="匹配的测试指标" className="ability-metric-combo-list">
          {visible.map((item, position) => (
            <li
              key={item.key}
              id={optionId(position)}
              role="option"
              aria-selected={position === index}
              aria-disabled={item.disabled || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(position)}
              onClick={() => commit(item)}
              className={position === index ? 'is-active' : undefined}
            >
              {item.label}
            </li>
          ))}
          {!visible.length && <li role="status">未找到匹配的测试指标</li>}
        </ul>
      )}
    </div>
  );
}

type AthleteGroup = Pick<AbilityModelsPayload, 'gender' | 'event'>;
type CopyModel = (source: AbilityModel, input: AbilityModelScope & { name: string }) => Promise<AbilityModel>;

function defaultScope(kind: AbilityKind | undefined, group?: AthleteGroup): AbilityModelScope {
  return {
    gender: group?.gender === '男' || group?.gender === '女' ? group.gender : null,
    event: kind === 'special' ? group?.event || null : null,
  };
}

function ModelScopeFields({ group, kind, value, onChange }: {
  group: AthleteGroup;
  kind?: AbilityKind;
  value: AbilityModelScope;
  onChange: (scope: AbilityModelScope) => void;
}) {
  const { gender, event } = defaultScope(kind, group);
  return (
    <>
      <label>
        适用性别
        <select value={value.gender ?? ''} onChange={e => onChange({ ...value, gender: e.target.value ? gender : null })}>
          <option value="">不限</option>
          {gender && <option value={gender}>{gender}</option>}
        </select>
      </label>
      {kind === 'special' && (
        <label>
          适用小项
          <select value={value.event ?? ''} onChange={e => onChange({ ...value, event: e.target.value || null })}>
            <option value="">不限</option>
            {event && <option value={event}>{event}</option>}
          </select>
        </label>
      )}
    </>
  );
}

function CopyModelDialog({ model, group, copyModel, onSaved, onClose }: {
  model: AbilityModel;
  group: AthleteGroup;
  copyModel: CopyModel;
  onSaved: (model: AbilityModel) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(model.name.slice(0, 77) + ' 副本');
  const [scope, setScope] = useState<AbilityModelScope>({ gender: model.gender, event: model.event });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      onSaved(await copyModel(model, { name: name.trim(), ...scope }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '复制模型失败。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <TemplatePreviewDialog title="复制为新模型" subtitle={`复制「${model.name}」的指标和适用分组的手填标准。`}
      busy={busy} onClose={onClose} closeLabel="返回">
      <form className="test-template-editor ability-model-editor" onSubmit={submit}>
        <fieldset className="test-template-actions ability-copy-fields" disabled={busy}>
          <label>
            新模型名称
            <input value={name} required maxLength={80} onChange={e => setName(e.target.value)} />
          </label>
          <ModelScopeFields kind={model.kind} group={group} value={scope} onChange={setScope} />
          <button data-action="save" type="submit" className="primary-button" disabled={!name.trim()}>
            <Copy size={16} aria-hidden />复制模型
          </button>
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </form>
    </TemplatePreviewDialog>
  );
}

export function AbilityEditor({
  fixedKind,
  teamName,
  project,
  title = '配置队伍能力模型',
  saveDraft,
  previewDraft,
  loadModel,
  model,
  defaultModel,
  structureOnly = false,
  catalog,
  onClose,
  onSaved,
  deleteModel,
  canEditStandards = false,
  group,
  teamView = false,
}: {
  title?: string;
  teamName?: string;
  project?: string;
  fixedKind?: AbilityKind;
  saveDraft: (draft: AbilityModelDraft) => Promise<AbilityModel>;
  previewDraft?: (draft: AbilityModelDraft, signal: AbortSignal) => Promise<AbilityResult>;
  loadModel: (id: string) => Promise<{ models: AbilityModel[]; catalog: AbilityMetricOption[] }>;
  model: AbilityModel | null;
  defaultModel?: AbilityModelInput;
  structureOnly?: boolean;
  catalog: AbilityMetricOption[];
  onClose: () => void;
  onSaved: (model: AbilityModel) => void;
  deleteModel?: (id: string, revision: number) => Promise<void>;
  canEditStandards?: boolean;
  group?: AthleteGroup;
  teamView?: boolean;
}) {
  const nextKey = useRef(30);
  const [advanced, setAdvanced] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const quick = teamView && fixedKind && !advanced;
  const nameField = useRef<HTMLInputElement>(null);
  const [newSelection, setNewSelection] = useState<number>();
  const initialModel = model ?? defaultModel;
  const [kind, setKind] = useState<AbilityKind | undefined>(initialModel ? initialModel.kind : fixedKind ?? 'fitness');
  const [ergLevel,setErgLevel] = useState<ErgLevel>(initialModel?.ergLevel ?? 'INTERNATIONAL_EXCELLENT');
  const [name, setName] = useState(initialModel?.name ?? '');
  const showPreview = !!previewDraft && !teamView;
  const [scope, setScope] = useState<AbilityModelScope>(() => initialModel
    ? { gender: initialModel.gender, event: initialModel.event }
    : defaultScope(kind, group));
  const [dimensions, setDimensions] = useState<DraftDimension[]>(() =>
    initialModel
      ? initialModel.dimensions.map((dimension, index) => ({
          key: index,
          name: dimension.name,
          metrics: dimension.metrics.map((metric, key) =>
            storedDraftMetric(metric, key, model ? 'saved' : 'catalog')
          ),
        }))
      : teamView
        ? []
        : (fixedKind ? [0] : [0, 1, 2]).map((key) => ({ key, name: `维度 ${key + 1}`, metrics: [blankMetric(0)] }))
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [preview, setPreview] = useState<{
    key: string;
    result?: AbilityResult;
    error?: string;
  }>();
  const [savedModel, setSavedModel] = useState(model);
  const revision = savedModel?.revision;
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<AbilityModel>();
  const [updatedCatalog, setUpdatedCatalog] = useState<AbilityMetricOption[]>();
  const draftSignature = JSON.stringify([name, kind, ergLevel, scope, dimensions]);
  const initialSignature = useRef(draftSignature);
  const optionKind = kind ?? (teamView ? fixedKind : undefined);
  const options = (updatedCatalog ?? catalog).filter(metric =>
    !optionKind || abilityMetricKind(metric.measurement.testType) === optionKind
  ).flatMap((metric) =>
    testMeasurementSides[metric.measurementMode ?? 'single'].map((side) => {
      const selection = { code: metric.code, projectId: metric.templateProjectId, side };
      return { metric, side, selection, key: abilityMetricKey(selection) };
    })
  );
  const choices = new Map(options.map((option) => [option.key, option]));

  function discard(action: () => void) {
    if ((!customOpen && draftSignature === initialSignature.current) || window.confirm('放弃当前未保存的模型修改？'))
      action();
  }

  function showConflict(cause: unknown) {
    if (cause instanceof ApiRequestError && cause.code === 'ABILITY_REVISION_CONFLICT') {
      setConflict(true);
      setLatest(undefined);
    }
    setError(cause instanceof Error ? cause.message : '能力模型操作失败。');
  }

  async function loadLatest() {
    if (!model || pending) return;
    setPending(true);
    setError('');
    try {
      const data = await loadModel(model.id);
      const next = data.models.find((item) => item.id === model.id);
      if (!next) throw new Error('当前队伍的模型已不可编辑。');
      setLatest(next);
      setUpdatedCatalog(data.catalog);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '最新模型读取失败。');
    } finally {
      setPending(false);
    }
  }

  function changeDimensions(next: DraftDimension[]) {
    setDimensions(next);
    setError('');
  }

  function returnToProjects() {
    // 下拉框中尚未选定的空白行不会保存，也不应影响组合内的顺序。
    changeDimensions(dimensions.map(axis => ({
      ...axis, metrics: axis.metrics.filter(row => row.selection || row.addition),
    })));
    setNewSelection(undefined);
    setAdvanced(false);
  }

  function updateDimension(key: number, changes: Partial<Omit<DraftDimension, 'key'>>) {
    changeDimensions(
      dimensions.map((dimension) =>
        dimension.key === key ? { ...dimension, ...changes } : dimension
      )
    );
  }

  function move(index: number, direction: -1 | 1) {
    const next = [...dimensions];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    changeDimensions(next);
  }

  const draft = useMemo<AbilityModelDraft>(
    () => ({
      name: name.trim(),
      ...scope,
      kind,
      ...(kind === 'special' && {ergLevel}),
      ...(model && { id: model.id, revision }),
      ...buildDraftDimensions(dimensions),
    }),
    [name, kind, ergLevel, scope, model, revision, dimensions]
  );
  // 按实际请求内容识别预览，填写名称和标准时不取消正在读取的参考值。
  const previewKey = JSON.stringify(teamView ? draftForReference(draft) : draft);
  const hasMetrics = draft.dimensions.some(d => d.metrics.length > 0);
  const missingAddition = draft.additions?.some(m => !m.label || !m.unit);
  const invalidTarget = draft.dimensions.some(({ metrics }) =>
    metrics.some(({ basisMode, target }) =>
      target === null ? basisMode === 'team' : !Number.isFinite(target) || target <= 0
    )
  );
  const missingNameIndex = draft.dimensions.findIndex((d) => !d.name);
  const invalidChampionStandard = dimensions.some(d => d.metrics.some(({ championStandard }) =>
    championStandard && invalidStandard(parseChampionValue(championStandard.text, championStandard.reference.unit))
  ));
  function validateDraft() {
    if (customOpen) return '请先完成自定义项目，或返回项目列表。';
    if (quick) {
      if (!draft.name) return '请填写模型名称。';
      if (!hasMetrics) return '请至少添加一个测试项目。';
      if (missingNameIndex >= 0) return `请在高级设置中填写第 ${missingNameIndex + 1} 个维度的名称。`;
      if (invalidTarget) return '请在高级设置中填写大于零的队伍目标值。';
      if (missingAddition) return '请在高级设置中补全项目名称和单位。';
      if (draft.additions?.some(m => invalidStandard(m.standard)))
        return '冠军标准须为正数，计时可填分:秒或总秒数。';
      return '';
    }
    if (missingAddition || draft.additions?.some(m => invalidStandard(m.standard)))
      return '请填写指标名称和单位。冠军标准可留空或填写正数，计时可填分:秒。';
    if (invalidTarget) return '队伍目标值须大于零。';
    if (!draft.name) return '请填写模型名称。';
    if (missingNameIndex >= 0) return `请填写第 ${missingNameIndex + 1} 个维度的名称。`;
    if (draft.dimensions.length < (kind || model ? 1 : 3)) {
      if (structureOnly) return '请至少配置三个维度，并保留至少一个已配置评分的维度。';
      return kind || fixedKind ? '请至少配置一个维度。' : '请至少配置三个维度。';
    }
    if (!hasMetrics) return structureOnly ? '请保留至少一个已配置评分的维度。' : '请至少选择一项测试指标。';
    return '';
  }
  const draftError = validateDraft();
  const canPreview = teamView
    ? hasMetrics && !invalidTarget && missingNameIndex < 0 && !missingAddition
    : !draftError;
  useEffect(() => {
    if (!previewDraft || !canPreview || pending || conflict || preview?.key === previewKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      previewDraft(JSON.parse(previewKey), controller.signal).then(
        (result) => {
          if (!controller.signal.aborted) setPreview({ key: previewKey, result });
        },
        (cause: unknown) => {
          if (!controller.signal.aborted)
            setPreview({
              key: previewKey,
              error: cause instanceof Error ? cause.message : teamView ? '冠军标准读取失败。' : '雷达图预览失败。',
            });
        }
      );
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [previewDraft, previewKey, preview?.key, canPreview, pending, conflict, teamView]);

  const currentPreview = preview?.key === previewKey && canPreview && !conflict ? preview : undefined;
  const previewAxes = draft.dimensions.map(({ name }, index) => ({
    name: name || `维度 ${index + 1}`,
    metrics: [],
    score: null,
    validCount: 0,
  }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || conflict) return;
    setSubmitted(true);
    if (draftError || invalidChampionStandard) {
      setError(draftError || '冠军标准须为正数，计时可填分:秒或总秒数。');
      const firstInvalid = quick && !draft.name ? nameField.current :
        event.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (firstInvalid) {
        firstInvalid.scrollIntoView({ block: 'center' });
        firstInvalid.focus({ preventScroll: true });
      } else {
        errorRef.current?.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    setPending(true);
    setError('');
    try {
      const saved = await saveDraft({
        ...draft,
        ...buildDraftDimensions(dimensions, true, !!model),
      });
      initialSignature.current = draftSignature;
      setSavedModel(saved);
      onSaved(saved);
    } catch (cause) {
      showConflict(cause);
      if (teamView) errorRef.current?.scrollIntoView({ block: 'nearest' });
    } finally {
      setPending(false);
    }
  }

  async function removeModel() {
    if (!savedModel || !deleteModel || pending || conflict) return;
    if (
      !window.confirm(`确定删除「${savedModel.name}」？删除后本队将无法使用该模型，操作无法撤销。`)
    )
      return;
    setPending(true);
    setError('');
    try {
      await deleteModel(savedModel.id, savedModel.revision);
    } catch (cause) {
      showConflict(cause);
    } finally {
      setPending(false);
    }
  }

  const messages = (
    <>
      <p ref={errorRef} role="alert" className={error ? (quick ? 'jm-error' : undefined) : 'visually-hidden'}>
        {error}
      </p>
      {teamView && !error && currentPreview?.error && (
        <div role="alert">
          <p>{currentPreview.error}</p>
          <button type="button" className="secondary-button" onClick={() => setPreview(undefined)}>
            <RefreshCw size={16} aria-hidden />重新读取标准
          </button>
        </div>
      )}
      {conflict && (
        <section aria-label="保存冲突">
          <p>草稿已保留。查看队伍最新版本，核对后再保存。</p>
          {!latest ? (
            <button
              type="button"
              className="secondary-button"
              disabled={pending}
              onClick={loadLatest}
            >
              查看最新版本
            </button>
          ) : (
            <>
              <h3>
                {latest.name} · 修订 {latest.revision}
              </h3>
              <ul>
                {latest.dimensions.map((dimension, index) => (
                  <li key={index}>
                    {dimension.name}
                    {!structureOnly && (
                      <ul>
                        {dimension.metrics.map((item) => (
                          <li key={abilityMetricKey(item)}>
                            {metricLabel(item.measurement?.label ?? item.code, item.side)}
                            {item.measurement?.protocol && ` · ${item.measurement.protocol}`}
                            {item.measurement?.protocolVersion &&
                              ` · v${item.measurement.protocolVersion}`}
                            {` · ${item.basisMode === 'team' ? '队伍目标' : item.basisMode === 'system' ? '系统参考' : '旧规则'}`}
                            {item.target !== null &&
                              ` · ${item.target} ${item.measurement?.unit ?? ''}`}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
              <button data-action="edit"
                type="button"
                className="secondary-button"
                onClick={() => {
                  setSavedModel(latest);
                  setLatest(undefined);
                  setError('');
                  setConflict(false);
                }}
              >
                已核对，保留草稿继续编辑
              </button>
            </>
          )}
        </section>
      )}
    </>
  );

  if (quick && fixedKind) {
    return (
      <ChampionBuilder
        title={model ? '编辑冠军模型' : '新建冠军模型'}
        kind={fixedKind}
        teamName={teamName}
        project={project}
        name={name}
        nameField={nameField}
        nameInvalid={submitted && !name.trim()}
        onNameChange={(value) => { setName(value); setError(''); }}
        scope={scope}
        group={group}
        scopeFields={group && <ModelScopeFields group={group} kind={fixedKind} value={scope} onChange={setScope} />}
        dimensions={dimensions}
        options={options}
        nextKey={() => nextKey.current++}
        onChange={changeDimensions}
        preview={currentPreview?.result}
        loading={!!previewDraft && canPreview && !currentPreview}
        canEditStandards={canEditStandards}
        pending={pending}
        conflict={conflict}
        customOpen={customOpen}
        onDraftChange={(open) => { setCustomOpen(open); setError(''); }}
        onAdvanced={() => { setAdvanced(true); setError(''); }}
        onCancel={() => discard(onClose)}
        onSubmit={submit}
        messages={messages}
      />
    );
  }

  return (
    <TemplatePreviewDialog
      title={teamView ? '高级设置' : title}
      subtitle={teamView && group ? [
        '手填标准仅用于本队当前分组', group.gender, kind === 'special' && group.event,
      ].filter(Boolean).join(' · ') : undefined}
      busy={pending}
      onClose={() => teamView ? returnToProjects() : discard(onClose)}
      closeLabel={teamView ? '返回项目清单' : structureOnly ? '返回模型选择' : '关闭'}
      className={showPreview ? 'ability-model-preview-dialog' : undefined}
    >
      <form
        className={`test-template-editor ability-model-editor${showPreview ? ' ability-model-editor-split' : ''}${structureOnly ? ' ability-model-structure-editor' : ''}`}
        onSubmit={submit}
        aria-busy={pending}
      >
        <div className="ability-model-editor-config">
          <fieldset className="ability-model-fields" disabled={pending}>
            <div className="test-template-actions">
              <label>
                模型名称
                <input
                  value={name}
                  placeholder={teamView ? '如青年组、成年组' : undefined}
                  required
                  maxLength={80}
                  aria-invalid={!draft.name && (!teamView || submitted)}
                  className={!draft.name && (!teamView || submitted) ? 'field-invalid' : undefined}
                  onChange={(event) => {
                    setName(event.target.value);
                    setError('');
                  }}
                />
              </label>
              {teamView && group && (
                <ModelScopeFields kind={kind} group={group} value={scope} onChange={setScope} />
              )}
              {kind && !teamView && (
                <label>
                  模型类型
                  <select value={kind} disabled={!!model || !!fixedKind} onChange={(event) => {
                    const next = event.target.value === 'special' ? 'special' : 'fitness';
                    if (dimensions.some(d => d.metrics.some(m => m.selection)) &&
                      !window.confirm('切换模型类型将清空已选指标，保留维度名称。继续切换？')) return;
                    setKind(next);
                    changeDimensions(dimensions.map(d => ({ ...d, metrics: [blankMetric(nextKey.current++)] })));
                  }}>
                    <option value="fitness">体能</option>
                    <option value="special">专项</option>
                  </select>
                </label>
              )}
              {kind === 'special' && draft.dimensions.some(d => d.metrics.some(m => ergometerType(m.code))) &&
                <label>测功仪参考等级
                  <select value={ergLevel} onChange={e => setErgLevel(e.target.value as ErgLevel)}>
                    {ERGOMETER_LEVELS.map(level => <option key={level.code} value={level.code}>{level.label}</option>)}
                  </select>
                </label>}
              {model && deleteModel && (
                <button data-action="danger"
                  type="button"
                  className="secondary-button danger-button"
                  disabled={conflict}
                  onClick={removeModel}
                >
                  <Trash2 size={16} aria-hidden />
                  删除模型
                </button>
              )}
            </div>
            {dimensions.map((dimension, index) => (
              <fieldset key={dimension.key} className="ability-model-fields">
                <legend className="visually-hidden">
                  {dimension.name || `维度 ${index + 1}`}
                </legend>
                <div className="test-template-actions ability-dimension-heading">
                  <label className="ability-dimension-name-field">
                    <span className="visually-hidden">
                      {structureOnly ? `维度 ${index + 1} 名称` : '维度名称'}
                    </span>
                    <input
                      value={dimension.name}
                      required
                      maxLength={40}
                      aria-invalid={!dimension.name}
                      className={`ability-dimension-name${!dimension.name ? ' field-invalid' : ''}`}
                      onChange={(event) =>
                        updateDimension(dimension.key, { name: event.target.value })
                      }
                    />
                  </label>
                  <div className="ability-dimension-actions">
                    <button
                      type="button"
                      className="secondary-button ability-icon-button"
                      disabled={index === 0}
                      aria-label={`上移维度 ${index + 1}`}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp size={16} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="secondary-button ability-icon-button"
                      disabled={index === dimensions.length - 1}
                      aria-label={`下移维度 ${index + 1}`}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown size={16} aria-hidden />
                    </button>
                    <button data-action="danger"
                      type="button"
                      className="secondary-button ability-icon-button ability-icon-danger"
                      aria-label={`删除维度 ${index + 1}`}
                      onClick={() =>
                        changeDimensions(dimensions.filter((item) => item.key !== dimension.key))
                      }
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  </div>
                </div>
                {!structureOnly &&
                  dimension.metrics.map((row, rowIndex) => {
                    const moveMetric = (offset: -1 | 1) => {
                      const metrics = [...dimension.metrics];
                      const next = rowIndex + offset;
                      [metrics[rowIndex], metrics[next]] = [metrics[next], metrics[rowIndex]];
                      updateDimension(dimension.key, { metrics });
                    };
                    const metricControls = (
                      <div className="ability-dimension-actions">
                        {dimension.metrics.length > 1 && (
                          <>
                            <button type="button" className="secondary-button ability-icon-button"
                              disabled={rowIndex === 0} aria-label={`上移指标 ${rowIndex + 1}`} onClick={() => moveMetric(-1)}>
                              <ArrowUp size={16} aria-hidden />
                            </button>
                            <button type="button" className="secondary-button ability-icon-button"
                              disabled={rowIndex === dimension.metrics.length - 1} aria-label={`下移指标 ${rowIndex + 1}`} onClick={() => moveMetric(1)}>
                              <ArrowDown size={16} aria-hidden />
                            </button>
                          </>
                        )}
                        <button data-action="danger" type="button" className="secondary-button ability-icon-button ability-icon-danger"
                          aria-label={`删除指标 ${rowIndex + 1}`}
                          onClick={() => updateDimension(dimension.key, {
                            metrics: dimension.metrics.filter(item => item.key !== row.key),
                          })}>
                          <Trash2 size={16} aria-hidden />
                        </button>
                      </div>
                    );
                    const autoName = rowIndex === 0 && (!dimension.name || /^维度 \d+$/.test(dimension.name));
                    const selectionKey = row.selection ? abilityMetricKey(row.selection) : '';
                    const option = choices.get(selectionKey);
                    const measurement = row.measurement ?? option?.metric.measurement;
                    const catalogMeasurement = option?.metric.measurement;
                    const metricOptions: MetricComboOption[] = [
                      ...(row.selection && !option
                        ? [{
                            key: selectionKey,
                            label: `${measurement?.label ?? row.selection.code} · 目录不可选`,
                            searchText: measurement?.label ?? row.selection.code,
                            disabled: false,
                          }]
                        : []),
                      ...options.map(({ metric, side, key }) => ({
                        key,
                        label: [
                          selectionKey === key && row.measurement
                            ? metricLabel(row.measurement.label, side)
                            : metricLabel(metric.measurement.label, side),
                          (selectionKey === key ? measurement : metric.measurement)?.unit,
                        ].filter(Boolean).join(' · '),
                        searchText: [
                          metric.measurement.label,
                          metric.measurement.protocol,
                          metric.domain,
                          metric.templateProjectName,
                        ].filter(Boolean).join(' '),
                        disabled:
                          selectionKey !== key &&
                          dimension.metrics.some(
                            (item) =>
                              item.selection && abilityMetricKey(item.selection) === key
                          ),
                      })),
                    ];
                    const selectMetric = (key: string) => {
                      const choice = choices.get(key);
                      const next = {
                        ...blankMetric(row.key),
                        selection: choice?.selection ?? null,
                        measurement: choice?.metric.measurement,
                        source: choice ? 'catalog' as const : undefined,
                      };
                      updateDimension(dimension.key, {
                        name: choice && autoName ? choice.metric.measurement.label.slice(0, 40) : dimension.name,
                        metrics: dimension.metrics.map(item => item.key === row.key ? next : item),
                      });
                    };
                    const newVersion = hasNewMeasurement(row, catalogMeasurement);
                    const update = (changes: Partial<DraftMetric>) =>
                      updateDimension(dimension.key, {
                        metrics: dimension.metrics.map((item) =>
                          item.key === row.key ? { ...item, ...changes } : item
                        ),
                      });
                    const resultMetric = currentPreview?.result?.dimensions[index]?.metrics
                      .find(metric => abilityMetricKey(metric) === selectionKey);
                    const standard = row.championStandard?.reference ?? resultMetric?.standard;
                    const standardUnsupported = standard?.unsupported;
                    const canEditStandard = canEditStandards && !!standard?.token && !standardUnsupported && !newVersion && !!option;
                    const unit = standard?.unit || measurement?.unit || '';
                    const championValue = row.championStandard?.text ??
                      (standard?.value == null ? '' : formatChampionValue(standard.value, unit));
                    const addition = row.addition;
                    if (addition) {
                      const change = (patch: Partial<typeof addition>) => {
                        const next = {...addition,...patch};
                        updateDimension(dimension.key, {
                          name: patch.label !== undefined && (autoName || dimension.name === addition.label.slice(0,40))
                            ? patch.label.slice(0,40) : dimension.name,
                          metrics: dimension.metrics.map(item => item.key === row.key ? {...item,addition:next} : item),
                        });
                      };
                      return (
                        <fieldset key={row.key} className="ability-new-metric">
                          <legend>{abilityKindLabels[kind ?? fixedKind ?? 'fitness']}测试指标</legend>
                          <label>指标名称
                            <input value={addition.label} required maxLength={80} onChange={e=>change({label:e.target.value})}/>
                          </label>
                          <label>单位
                            <input value={addition.unit} required maxLength={24} onChange={e=>change({unit:e.target.value})}/>
                          </label>
                          <label>成绩方向
                            <select value={addition.direction} onChange={e=>change({direction:e.target.value === 'lower_better'?'lower_better':'higher_better'})}>
                              <option value="higher_better">越大越好</option>
                              <option value="lower_better">越小越好</option>
                            </select>
                          </label>
                          {canEditStandards && (
                            <label>冠军标准（选填）
                              <input value={addition.standard}
                                placeholder={isTimedMetric(addition.unit) ? '分:秒或总秒数' : undefined}
                                inputMode={isTimedMetric(addition.unit) ? 'text' : 'decimal'}
                                aria-invalid={invalidStandard(parseChampionValue(addition.standard, addition.unit))}
                                onChange={e => change({ standard: e.target.value })} />
                            </label>
                          )}
                          {metricControls}
                          <p className="ability-new-metric-note">
                            新建指标从保存后开始记录成绩，不会继承同名旧指标的历史成绩。
                          </p>
                        </fieldset>
                      );
                    }
                    return (
                      <div key={row.key} className="ability-metric-row">
                        <div className="ability-metric-first-row">
                        <label className="ability-inline-field">
                          <span>测试指标</span>
                          <MetricCombobox
                            options={metricOptions}
                            autoFocus={newSelection === row.key}
                            value={selectionKey}
                            onSelect={selectMetric}
                          />
                        </label>
                        {row.selection && (!teamView || row.basisMode !== 'system') && (
                          <label className="ability-inline-field">
                            <span>评分依据</span>
                            <select
                              value={row.basisMode ?? 'legacy'}
                              disabled={!measurement}
                              onChange={(event) => {
                                const basisMode =
                                  event.target.value === 'team' ? 'team' : 'system';
                                update({ basisMode, target: '', championStandard: undefined });
                              }}
                            >
                              {!row.basisMode && (
                                <option value="legacy" disabled>
                                  旧规则（系统参考优先）
                                </option>
                              )}
                              <option value="system">{teamView ? '冠军标准' : '系统参考'}</option>
                              <option value="team" disabled={!measurement?.allowsTarget}>
                                队伍目标
                              </option>
                            </select>
                          </label>
                        )}
                        {row.selection && newVersion && catalogMeasurement && (
                          <button
                            type="button"
                            className="secondary-button ability-icon-button ability-metric-tool"
                            title={row.measurement ? '改用目录版本' : '核对并采用目录口径'}
                            aria-label={row.measurement ? '改用目录版本' : '核对并采用目录口径'}
                            onClick={() => {
                              const preserveTarget =
                                measurement?.unit === catalogMeasurement.unit &&
                                measurement?.direction === catalogMeasurement.direction &&
                                catalogMeasurement.allowsTarget;
                              update({
                                championStandard: undefined,
                                measurement: catalogMeasurement,
                                source: 'catalog',
                                ...(!preserveTarget && { target: '', basisMode: 'system' }),
                              });
                            }}
                          >
                            <RefreshCw size={16} aria-hidden />
                          </button>
                        )}
                        {(row.basisMode === 'team' || (!row.basisMode && row.target)) && (
                          <label className="ability-inline-field ability-metric-target">
                            <span>
                              {row.basisMode === 'team' ? '队伍目标' : '后备目标'}
                              {measurement?.unit ? `（${measurement.unit}）` : ''}
                            </span>
                            <input
                              type="number"
                              step="any"
                              value={row.target}
                              disabled={!measurement?.allowsTarget}
                              required={row.basisMode === 'team'}
                              onChange={(event) => update({ target: event.target.value })}
                            />
                          </label>
                        )}
                        </div>
                        <div className="test-template-actions ability-metric-standard-row">
                          {row.selection && (
                            <label className="ability-inline-field ability-metric-champion-field">
                              <span>冠军标准</span>
                              <span className="ability-champion-control">
                                <input
                                  value={championValue}
                                  disabled={!canEditStandard}
                                  inputMode={isTimedMetric(unit) ? 'text' : 'decimal'}
                                  placeholder={standard?.value != null ? '留空保留' : isTimedMetric(unit) ? '分:秒或秒' : '选填'}
                                  aria-invalid={!!row.championStandard && invalidStandard(parseChampionValue(championValue, unit))}
                                  onChange={e => {
                                    if (!standard) return;
                                    if (teamView) changeDimensions(changeProjectStandard(
                                      dimensions, currentPreview?.result, standard, e.target.value
                                    ));
                                    else update({ championStandard: { text: e.target.value, reference: standard } });
                                  }}
                                />
                                {unit && <small>{championUnit(unit)}</small>}
                              </span>
                            </label>
                          )}
                          {row.selection && (newVersion || !option) && !standardUnsupported && (
                            <span className="ability-champion-hint">
                              {newVersion ? '请先采用目录中的最新指标，再填写冠军标准。' : '当前目录中无此指标，保留原有数据。'}
                            </span>
                          )}
                          {row.selection && standardUnsupported && (
                            <span className="ability-champion-hint" role="note">
                              {standardUnsupported}
                              {standard?.unsupportedCode === 'direction' && fixedKind && measurement?.unit && (
                                <button
                                  type="button"
                                  className="secondary-button ability-metric-action"
                                  title="将新建同名同单位、方向明确的指标；原指标的历史成绩不会迁移。"
                                  onClick={() => {
                                    const key = nextKey.current++;
                                    updateDimension(dimension.key, {
                                      metrics: dimension.metrics.map((item) =>
                                        item.key === row.key
                                          ? {
                                              ...blankMetric(key),
                                              addition: {
                                                code: 'inline:' + key,
                                                label: measurement.label.slice(0, 80),
                                                unit: measurement.unit,
                                                standard: '',
                                                direction:
                                                  measurement.unit === 's' || fixedKind === 'special'
                                                    ? 'lower_better'
                                                    : 'higher_better',
                                              },
                                            }
                                          : item
                                      ),
                                    });
                                  }}
                                >
                                  换成有方向的同名指标
                                </button>
                              )}
                            </span>
                          )}
                          {row.selection && !standard && previewDraft && !currentPreview && (
                            <span className="ability-champion-hint" role="status">
                              {draftError || '正在读取标准…'}
                            </span>
                          )}
                          {metricControls}
                        </div>
                      </div>
                    );
                  })}
                {!structureOnly && (
                  <div className="test-template-actions ability-metric-standard-row">
                    <button data-action="edit" type="button" className="secondary-button ability-metric-action"
                      disabled={dimension.metrics.length >= 30 ||
                        dimension.metrics.some(item => !item.selection && !item.addition)}
                      onClick={() => {
                        const key = nextKey.current++;
                        setNewSelection(key);
                        updateDimension(dimension.key, {
                          metrics: [...dimension.metrics, blankMetric(key)],
                        });
                      }}>
                      <Plus size={16} aria-hidden />
                      {fixedKind ? '选择已有指标' : '添加指标'}
                    </button>
                    {fixedKind && (
                      <button data-action="edit" type="button" className="secondary-button ability-metric-action"
                        disabled={dimension.metrics.length >= 30 && dimension.metrics.every(item => item.selection || item.addition)}
                        onClick={() => {
                          const key = nextKey.current++;
                          updateDimension(dimension.key, {
                            metrics: [...dimension.metrics.filter(item => item.selection || item.addition), {
                              ...blankMetric(key),
                              addition: {
                                code: 'inline:' + key,
                                label: '',
                                unit: '',
                                standard: '',
                                direction: fixedKind === 'special' ? 'lower_better' : 'higher_better',
                              },
                            }],
                          });
                        }}>
                        <Plus size={16} aria-hidden />新建测试指标
                      </button>
                    )}
                  </div>
                )}
              </fieldset>
            ))}
            <div className="test-template-actions">
              <button data-action="edit"
                type="button"
                className="secondary-button"
                disabled={dimensions.length >= 20}
                onClick={() =>
                  changeDimensions([
                    ...dimensions,
                    { key: nextKey.current++, name: `维度 ${dimensions.length + 1}`, metrics: teamView ? [] : [blankMetric(0)] },
                  ])
                }
              >
                <Plus size={16} aria-hidden />
                添加维度
              </button>
              <button data-action="save" type="submit" className="primary-button" disabled={conflict}>
                <Save size={16} aria-hidden />保存模型
              </button>
            </div>
          </fieldset>
          {messages}
        </div>
        {showPreview && (
          <section className="ability-model-live-preview" aria-label="雷达图预览">
            <h3>雷达图预览</h3>
            <p className="ability-model-preview-status" role="status">
              {conflict
                ? '模型已更新，请先核对最新版本。'
                : (currentPreview?.error ?? (draftError || (!currentPreview ? '正在计算…' : '')))}
            </p>
            {previewAxes.length > 0 && (
              <AbilityRadar
                result={
                  currentPreview?.result ?? {
                    dimensions: previewAxes,
                    beforeDimensions: previewAxes,
                  }
                }
                showDetails={Boolean(currentPreview?.result)}
                compact={structureOnly}
              />
            )}
          </section>
        )}
      </form>
    </TemplatePreviewDialog>
  );
}

function AbilityModelConfiguration({
  teamName,
  teamView,
  fixedKind,
  data,
  loadModel,
  previewDraft,
  saveDraft,
  deleteModel,
  onDefault,
  onApply,
  onSaved,
  canEditStandards,
  copyModel,
  onClose,
}: {
  teamName?: string;
  teamView: boolean;
  data: AbilityModelsPayload;
  fixedKind?: AbilityKind;
  loadModel: (id: string, signal?: AbortSignal) => Promise<AbilityModelsPayload>;
  previewDraft: (draft: AbilityModelDraft, signal: AbortSignal) => Promise<AbilityResult>;
  saveDraft: (draft: AbilityModelDraft) => Promise<AbilityModel>;
  deleteModel: (id: string, revision: number) => Promise<void>;
  onDefault: (id: string | null) => Promise<void>;
  onApply: (id: string) => void;
  onSaved: (model: AbilityModel) => void;
  canEditStandards: boolean;
  copyModel: CopyModel;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [defaultError, setDefaultError] = useState('');
  const [choice, setChoice] = useState(data.selectedId ?? '');
  const [editing, setEditing] = useState<'existing' | 'new' | 'copy' | null>(null);
  const [preview, setPreview] = useState<{ id: string; result: AbilityResult | null }>();
  const [retry, setRetry] = useState(0);
  const originalChoice = data.selectedId ?? '';
  const selected = data.models.find(({ id }) => id === choice) ?? null;
  const model = selected ?? data.defaultModel;
  const current = choice === originalChoice ? data : preview?.id === choice ? preview : undefined;

  useEffect(() => {
    if (teamView || !choice || choice === originalChoice || editing) return;
    const controller = new AbortController();
    loadModel(choice, controller.signal).then(
      ({ result }) => {
        if (!controller.signal.aborted) setPreview({ id: choice, result });
      },
      () => {
        if (!controller.signal.aborted) setPreview({ id: choice, result: null });
      }
    );
    return () => controller.abort();
  }, [teamView, choice, originalChoice, editing, loadModel, retry]);

  if (data.canEdit && canEditStandards && editing === 'copy' && selected) {
    return (
      <CopyModelDialog
        model={selected}
        group={data}
        copyModel={copyModel}
        onSaved={onSaved}
        onClose={() => setEditing(null)}
      />
    );
  }

  if (data.canEdit && (editing || (!model && fixedKind))) {
    return (
      <AbilityEditor
        teamName={teamName}
        project={data.project}
        fixedKind={fixedKind}
        model={editing === 'existing' ? selected : null}
        defaultModel={editing === 'existing' ? data.defaultModel : undefined}
        structureOnly={!fixedKind && editing === 'existing' && !selected?.kind}
        catalog={data.catalog}
        loadModel={loadModel}
        title={teamView ? (editing === 'existing' ? '编辑冠军模型' : '新建冠军模型') : undefined}
        previewDraft={previewDraft}
        group={teamView ? data : undefined}
        teamView={teamView}
        saveDraft={saveDraft}
        deleteModel={deleteModel}
        onSaved={onSaved}
        canEditStandards={canEditStandards}
        onClose={() => model ? setEditing(null) : onClose()}
      />
    );
  }

  return (
    <TemplatePreviewDialog
      title={teamView ? '冠军模型' : data.canEdit ? '配置队伍能力模型' : '选择能力模型'}
      className={teamView ? undefined : 'ability-model-preview-dialog'}
      closeLabel="关闭"
      busy={pending}
      onClose={onClose}
    >
      <div className="test-template-actions ability-model-picker">
        <label>
          选择模型
          <select value={choice} disabled={pending} onChange={(event) => setChoice(event.target.value)}>
            {data.defaultModel && <option value="">{data.defaultModel.name}</option>}
            {data.models.map(({ id, name, kind, gender, event }) => (
              <option key={id} value={id}>
                {teamView ? [name, gender, event].filter(Boolean).join(' · ')
                  : (kind ? abilityKindLabels[kind] : '原有模型') + ' · ' + name}
              </option>
            ))}
          </select>
        </label>
        {data.models.length + Number(!!data.defaultModel) > 1 && (
          <button
            type="button"
            className="primary-button"
            disabled={pending || choice === originalChoice}
            onClick={() => onApply(choice)}
          >
            应用模型
          </button>
        )}
        {data.canEdit && choice && (
          <button type="button" className="secondary-button" disabled={pending}
            onClick={async () => {
              setPending(true);
              try { await onDefault(choice === data.teamDefaultId ? null : choice); }
              catch (error) { setDefaultError(error instanceof Error ? error.message : '默认模型保存失败'); }
              finally { setPending(false); }
            }}>
            {choice === data.teamDefaultId ? '取消小队默认' : '设为小队默认'}
          </button>
        )}
        {defaultError && <span role="alert">{defaultError}</span>}
        {data.canEdit && model && (
          <>
            <button data-action="edit"
              type="button"
              className="secondary-button"
              disabled={pending}
              onClick={() => setEditing('existing')}
            >
              <Pencil size={16} aria-hidden />
              编辑模型
            </button>
            {teamView && canEditStandards && selected && (
              <button data-action="edit" type="button" className="secondary-button" disabled={pending} onClick={() => setEditing('copy')}>
                <Copy size={16} aria-hidden />
                复制模型
              </button>
            )}
            <button data-action="edit" type="button" className="primary-button" disabled={pending} onClick={() => setEditing('new')}>
              <Plus size={16} aria-hidden />
              新建模型
            </button>
          </>
        )}
      </div>
      <div className={teamView ? "ability-model-layout" : "ability-model-layout ability-model-editor-split"}>
        <ol className="ability-model-dimension-list" aria-label="模型维度">
          {model?.dimensions.map(({ name }, index) => (
            <li key={index}>{name}</li>
          ))}
        </ol>
        {!teamView && <section className="ability-model-live-preview" aria-label="雷达图预览">
          <h3>雷达图预览</h3>
          {!current ? (
            <ContentState kind="loading" title="正在读取预览" />
          ) : current.result ? (
            <AbilityRadar compact result={current.result} />
          ) : (
            <ContentState
              kind="error"
              title="预览读取失败"
              action={
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setPreview(undefined);
                    setRetry((attempt) => attempt + 1);
                  }}
                >
                  重试
                </button>
              }
            />
          )}
        </section>}
      </div>
    </TemplatePreviewDialog>
  );
}

export function AthleteAbilityCard(scope: Scope) {
  return <AbilityModelWorkspace {...scope} />;
}

export function AbilityModelWorkspace(scope: Scope & {
  personal?: boolean;
  renderTeam?: (data: AbilityModelsPayload, actions: {
    configure: () => void;
    select: (id: string) => void;
    enterResults: () => void;
    saveStandards: (values: AbilityStandardChange[]) => Promise<void>;
    setEditing: (editing: boolean) => void;
  }) => ReactNode;
}) {
  const comparison = Boolean(scope.renderTeam);
  const { athleteId, from, to, kind, profile, personal = false } = scope;
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ teamId: number | null; id: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [configurationKey, setConfigurationKey] = useState<string | null>(null);
  const [entryKey, setEntryKey] = useState<string | null>(null);
  const [periodOnly, setPeriodOnly] = useState<string>();
  const [response, setResponse] = useState<{
    key: string;
    teamId: number | null;
    data: AbilityModelsPayload | null;
    earlier?: Awaited<ReturnType<typeof readEarlierAbility>>;
    historyFailed?: boolean;
  }>();
  const requestedTeam = scope.teamId;
  const teamId = requestedTeam ?? response?.data?.teamId ?? null;
  const selectedId = selection?.teamId === teamId ? selection.id : undefined;
  const periodKey = `${athleteId}:${requestedTeam}:${kind}:${profile}:${comparison}:${personal}:${from}:${to}:${selectedId ?? ''}`;
  const queryKey = `${periodKey}:${version}:${scope.refreshKey ?? 0}`;
  // 其他标签页可能已保存模型或导入成绩。返回时刷新，编辑中的草稿仍由版本校验保护。
  useEffect(() => {
    if (configurationKey === queryKey || entryKey === queryKey || editingKey === queryKey) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') setVersion(value => value + 1);
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [configurationKey, entryKey, editingKey, queryKey]);
  const previewDraft = useCallback(
    (draft: AbilityModelDraft, signal: AbortSignal) =>
      teamId === null
        ? Promise.reject(new Error('运动员尚未加入队伍。'))
        : api.previewAbilityModel(athleteId, teamId, from, to, draft, signal),
    [athleteId, teamId, from, to]
  );
  const loadModel = useCallback(
    (id: string, signal?: AbortSignal) =>
      api.abilityModels(athleteId, teamId, from, to, id, signal, kind, profile),
    [athleteId, teamId, from, to, kind, profile]
  );
  useEffect(() => {
    const controller = new AbortController();
    api
      .abilityModels(athleteId, requestedTeam, from, to, selectedId, controller.signal, kind, profile, comparison, personal)
      .then(async (data) => {
        if (controller.signal.aborted) return;
        const current = { key: queryKey, teamId: requestedTeam ?? data.teamId ?? null, data };
        try {
          const earlier = profile || (comparison && personal)
            ? await readEarlierAbility(data, from, (start, end) =>
                api.abilityModels(athleteId, current.teamId, start, end, selectedId, controller.signal,
                  kind, profile, comparison, personal))
            : undefined;
          if (!controller.signal.aborted) setResponse({ ...current, earlier });
        } catch {
          if (!controller.signal.aborted) setResponse({ ...current, historyFailed: true });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (selectedId && error instanceof ApiRequestError && error.status === 404) {
          setSelection((current) =>
            current?.id === selectedId ? null : current
          );
          return;
        }
        setResponse({ key: queryKey, teamId: requestedTeam, data: null });
      });
    return () => controller.abort();
  }, [athleteId, requestedTeam, from, to, selectedId, queryKey, kind, profile, comparison, personal]);

  const current = response?.key === queryKey ? response : null;
  const earlier = current?.earlier;
  const showEarlier = !!earlier && periodOnly !== periodKey;
  const data = showEarlier ? earlier.data : current?.data;
  const dates = earlier?.dates ?? [];
  const historyNote = earlier ? (
    <div className="ability-history-note" role="status">
      {!showEarlier ? <span>所选时段暂无实测</span> : dates.length === 1 ? (
        <span>所选时段暂无实测，最近实测 · {dates[0][0]}</span>
      ) : (
        <details>
          <summary>所选时段暂无实测，各项最近实测 · {dates[0][0]} 至 {dates[dates.length - 1][0]}</summary>
          {dates.map(([date, labels]) => <div key={date}>{date} · {[...labels].join('、')}</div>)}
        </details>
      )}
      <button type="button" className="secondary-button"
        disabled={editingKey === queryKey} onClick={() => setPeriodOnly(showEarlier ? periodKey : undefined)}>
        {showEarlier ? '仅看所选时段' : '查看最近实测'}
      </button>
    </div>
  ) : current?.historyFailed ? (
    <div className="ability-history-note" role="status">
      未能读取历史成绩
      <button type="button" className="secondary-button" onClick={() => setVersion(v => v + 1)}>重试</button>
    </div>
  ) : null;
  const selectedModel = data?.models.find((model) => model.id === data.selectedId) ?? null;
  const modelName = selectedModel?.name ?? data?.defaultModel?.name;
  const closeDialog = () => setConfigurationKey(null);
  const saveDraft = (draft: AbilityModelDraft) =>
    teamId === null
      ? Promise.reject(new Error('运动员尚未加入队伍。'))
      : api.saveAbilityModel(athleteId, teamId, from, to, draft);
  async function deleteModel(id: string, revision: number) {
    if (teamId === null) throw new Error('运动员尚未加入队伍。');
    try {
      await api.deleteAbilityModel(athleteId, teamId, from, to, id, revision);
    } catch (error) {
      if (!(error instanceof ApiRequestError && error.code === 'ABILITY_MODEL_NOT_FOUND')) {
        throw error;
      }
    }
    closeDialog();
    setSelection((current) => (current?.teamId === teamId && current.id === id ? null : current));
    setVersion((currentVersion) => currentVersion + 1);
  }

  function onSaved(model: AbilityModel) {
    closeDialog();
    setResponse((previous) =>
      previous?.data
        ? {
            ...previous,
            data: {
              ...previous.data,
              selectedId: model.id,
              models: [...previous.data.models.filter((item) => item.id !== model.id), model],
            },
          }
        : previous
    );
    setSelection({ teamId, id: model.id });
    setVersion((currentVersion) => currentVersion + 1);
  }

  async function saveStandards(values: AbilityStandardChange[]) {
    if (!teamId || !selectedModel || !data?.canEditStandards) {
      throw new Error('当前队伍模型不可修改，请重新选择。');
    }
    await api.saveAbilityStandards(athleteId, from, to, selectedModel.id, {
      teamId, revision: selectedModel.revision, values,
    });
    setVersion(value => value + 1);
    scope.onStandardSaved?.();
  }

  return (
    <>
    {scope.renderTeam ? !current ? <ContentState kind="loading" title="正在读取队伍模型" /> :
      !data ? <ContentState kind="error" title="读取队伍模型失败" action={
        <button type="button" className="secondary-button" onClick={() => setVersion(v => v+1)}>重试</button>
      } /> : <>{historyNote}{scope.renderTeam(showEarlier ? { ...data, canEditStandards: false } : data, {
        configure: () => setConfigurationKey(queryKey),
        select: id => setSelection({teamId, id}),
        enterResults: () => {
          if (personal && data.canEdit && data.result) setEntryKey(queryKey);
        },
        saveStandards,
        setEditing: editing => setEditingKey(editing ? queryKey : null),
      })}</> : (
    <AppCard
      variant="chart"
      className="professional-panel analysis-feature-panel personal-ability-card"
    >
      <header className="personal-analysis-card-heading">
        <div className="ability-card-title">
          <h3>{scope.title ?? (kind === 'fitness' ? '体能雷达图' : '专项能力雷达图')}</h3>
          {modelName && <p>{selectedModel && !selectedModel.kind && '原有模型 · '}{modelName}</p>}
        </div>
        {data && (data.canEdit || data.models.length > 1) && (
          <div className="ability-card-actions">
            {profile && data.canEdit && data.result && (
              <button
                type="button"
                className="primary-button"
                data-action="edit"
                onClick={() => setEntryKey(queryKey)}
              >
                <Pencil size={14} aria-hidden />
                录入/编辑
              </button>
            )}
            <button
              type="button"
              className="secondary-button"
              aria-label={data.canEdit ? '配置能力模型' : '切换模型'}
              onClick={() => setConfigurationKey(queryKey)}
            >
              <Settings2 size={14} aria-hidden />
              {data.canEdit ? '配置模型' : '切换模型'}
            </button>
          </div>
        )}
      </header>
      <div className="ability-radar-body">
        {historyNote}
        <div aria-busy={!current}>
          {!current ? (
            <ContentState kind="loading" title="正在读取能力模型" />
          ) : !data ? (
            <ContentState
              kind="error"
              title="能力模型读取失败"
              action={
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setVersion((value) => value + 1)}
                >
                  重试
                </button>
              }
            />
          ) : !data.result ? (
            <ContentState
              kind="empty"
              title={`尚未配置${abilityKindLabels[kind]}能力模型`}
              description={data.canEdit ? '点击「配置模型」添加测试项目后即可录入。' : undefined}
            />
          ) : (
            <>
              <AbilityRadar profile result={data.result} />
              {data.historicalScores && (
                <details>
                  <summary>历史评分</summary>
                  {data.historicalScores.map(row => (
                    <p key={row.date}>{row.date} · {row.scores.map((score, index) =>
                      data.result?.dimensions[index]?.name + ' ' + score + ' 分').join(' · ')}</p>
                  ))}
                </details>
              )}
            </>
          )}
        </div>
      </div>
    </AppCard>)}
      {entryKey === queryKey && data?.canEdit && data.result && teamId !== null && (
        <AbilityResultDialog
          athleteId={athleteId}
          teamId={teamId}
          modelId={data.selectedId}
          kind={kind}
          from={from}
          to={to}
          name={[scope.athleteName, modelName ?? '测试结果']
            .filter(Boolean).join(' · ')}
          onClose={() => setEntryKey(null)}
          onSaved={() => {
            setEntryKey(null);
            setVersion(value => value + 1);
            scope.onResultsSaved?.();
          }}
        />
      )}
      {configurationKey === queryKey && data && (
        <AbilityModelConfiguration
          teamName={scope.teamName}
          teamView={comparison}
          fixedKind={kind}
          data={data}
          loadModel={loadModel}
          previewDraft={previewDraft}
          saveDraft={saveDraft}
          deleteModel={deleteModel}
          onDefault={async id => {
            if (!teamId) return;
            await api.setTeamAbilityDefault(athleteId, teamId, kind, from, to, id);
            closeDialog();
            setSelection(null);
            setVersion(v => v + 1);
          }}
          onApply={(id) => {
            closeDialog();
            setSelection({ teamId, id });
          }}
          onSaved={onSaved}
          canEditStandards={!!data.canEditStandards}
          copyModel={async (source, input) => {
            if (!teamId) throw new Error('运动员尚未加入队伍。');
            return api.copyAbilityModel(athleteId, from, to, source.id, {
              teamId, revision: source.revision, ...input,
            });
          }}
          onClose={closeDialog}
        />
      )}
    </>
  );
}
