import { useEffect, useId, useRef, useState } from 'react';
import { Plus, Upload } from 'lucide-react';
import { measurementUnitGroups } from '../../shared/measurement-normalization';
import {
  TEST_MEASUREMENT_MODES,
  testMeasurementModeLabels,
  testTrialModeLabels,
  type TestProject,
  type TestProjectDirectory,
  type TestProjectInput,
  type TestProjectMetricDefinition,
  type TestTemplateMetric,
} from '../../shared/test-template';
import { api } from '../api';
import { directionLabels, metricDomainLabel } from './DataManagementEditors';
import {
  ManagementDrawer,
  ManagementForm,
  ManagementStatus,
  ManagementTable,
} from './DataManagementWorkspace';

type Selection = { item?: TestProject; editing: boolean };
type DraftField = {
  id: number;
  metric?: TestTemplateMetric & {
    active?: boolean;
    minimum?: number | null;
    maximum?: number | null;
  };
  definition?: TestProjectMetricDefinition;
};
const emptyMetric: TestProjectMetricDefinition = {
  label: '',
  unit: '',
  direction: 'neutral',
  measurementMode: 'single',
  protocol: '',
  minimum: null,
  maximum: null,
};
const newMetricValue = ':new';
const status = (active: boolean) => (active ? '启用' : '停用');
const metricOption = (metric: TestTemplateMetric) =>
  [
    metric.label,
    metric.unit,
    metric.protocol,
    metric.protocolVersion ? `第 ${metric.protocolVersion} 版` : '',
  ]
    .filter(Boolean)
    .join(' · ');

export function TestProjectManagement() {
  const [directory, setDirectory] = useState<TestProjectDirectory>();
  const [selection, setSelection] = useState<Selection>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const filePicker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api.testProjects(controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setDirectory(result);
        setError('');
      },
      (cause) => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : '测试项目加载失败。');
      }
    );
    return () => controller.abort();
  }, [retry]);

  function saved(item: TestProject, message: string) {
    setSelection(undefined);
    setMessage(message);
    setDirectory(
      (current) =>
        current && {
          ...current,
          projects: [...current.projects.filter((project) => project.id !== item.id), item].sort(
            (a, b) => a.name.localeCompare(b.name, 'zh-CN')
          ),
        }
    );
    setRetry((value) => value + 1);
  }

  async function importLibrary(file: File) {
    setImporting(true);
    setMessage('');
    setImportError('');
    try {
      const result = await api.importTestProjectLibrary(file);
      setMessage(
        `识别到 ${result.tests} 个测试和 ${result.metrics} 个指标。新增 ${result.added} 个测试项目，保留 ${result.existing} 个已有项目。`
      );
      setRetry((value) => value + 1);
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : '指标库导入失败，请重试。');
    } finally {
      setImporting(false);
    }
  }

  const projects = directory?.projects ?? [];
  const categories = [...new Set(projects.map((item) => item.category))];
  const abilities = [...new Set(projects.flatMap((item) => item.source ? [item.source.ability] : []))];
  return (
    <>
      <div role="status">{message}</div>
      {importError && <p className="management-notice" role="alert">{importError}</p>}
      {error && (
        <div className="management-notice" role="alert">
          {error}
          <button
            type="button"
            className="secondary-button"
            onClick={() => setRetry((value) => value + 1)}
          >
            重试
          </button>
        </div>
      )}
      {!directory && !error && (
        <p className="management-notice" role="status">
          正在加载测试项目…
        </p>
      )}
      <ManagementTable
        title="测试项目库"
        columns={['测试项目', '类别', '能力维度', '测试指标与单位', '状态']}
        nameOpens
        emptyMessage="暂无测试项目。"
        filters={[
          {
            label: '分类',
            options: categories.map((category) => [
              category,
              metricDomainLabel(category),
            ]),
          },
          {
            label: '能力维度',
            options: abilities.map((ability) => [ability, ability]),
          },
          {
            label: '状态',
            options: [
              ['启用', '启用'],
              ['停用', '停用'],
            ],
          },
        ]}
        actions={
          <>
            {directory?.canManageProject && (
              <>
                <input
                  hidden
                  ref={filePicker}
                  type="file"
                  accept=".xlsx"
                  aria-label="选择 Excel 指标库文件"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file) void importLibrary(file);
                  }}
                />
                <button data-action="file"
                  type="button"
                  className="secondary-button"
                  aria-disabled={importing}
                  onClick={() => { if (!importing) filePicker.current?.click(); }}
                >
                  <Upload size={16} aria-hidden />
                  {importing ? '正在导入…' : '导入 Excel 指标库'}
                </button>
              </>
            )}
            {directory?.canManageProject && (
              <button
                type="button"
                className="primary-button" data-action="edit"
                aria-haspopup="dialog"
                onClick={() => {
                  setMessage('');
                  setSelection({ editing: true });
                }}
              >
                <Plus size={16} aria-hidden />
                新增测试项目
              </button>
            )}
          </>
        }
        rowActions={Boolean(directory?.projects.some((item) => item.editable))}
        rows={projects.map((item) => ({
          key: item.id,
          cells: [
            item.name,
            metricDomainLabel(item.category),
            item.source?.ability || '—',
            item.fields.map((metric) => metric.unit ? `${metric.label}（${metric.unit}）` : metric.label).join('、') || '—',
            <ManagementStatus value={status(item.active)} />,
          ],
          searchable: [item.name, ...item.aliases, ...item.fields.flatMap((metric) => [metric.label, metric.unit]),
            ...(item.source ? [item.source.code, item.source.name, item.source.ability, ...item.source.groups,
              ...item.source.metrics.map((metric) => metric.code)] : [])],
          filters: [[item.category], item.source ? [item.source.ability] : [], [status(item.active)]],
          open: () => setSelection({ item, editing: false }),
          edit: item.editable ? () => setSelection({ item, editing: true }) : undefined,
        }))}
      />
      {selection && directory && (
        <ManagementDrawer
          centered={selection.editing}
          title={
            selection.editing ? (selection.item ? '编辑测试项目' : '新增测试项目') : '测试项目详情'
          }
          close={() => setSelection(undefined)}
        >
          <TestProjectEditor
            key={`${selection.item?.id ?? 'new'}:${selection.editing}`}
            directory={directory}
            item={selection.item}
            editing={selection.editing}
            edit={() => setSelection({ ...selection, editing: true })}
            close={() => setSelection(undefined)}
            onSaved={saved}
          />
        </ManagementDrawer>
      )}
    </>
  );
}

function TestProjectEditor({
  directory,
  item,
  editing,
  edit,
  close,
  onSaved,
}: {
  directory: TestProjectDirectory;
  item?: TestProject;
  editing: boolean;
  edit: () => void;
  close: () => void;
  onSaved: (item: TestProject, message: string) => void;
}) {
  const [name, setName] = useState(item?.name ?? '');
  const [category, setCategory] = useState(
    item?.category ??
      (directory.categories.includes('fitness') ? 'fitness' : (directory.categories[0] ?? ''))
  );
  const [aliases, setAliases] = useState(item?.aliases.join('\n') ?? '');
  const [fields, setFields] = useState<DraftField[]>(
    () =>
      item?.fields.map((metric, id) => ({
        id,
        metric,
        ...(metric.owned
          ? {
              definition: {
                label: metric.label,
                unit: metric.unit,
                direction: metric.direction,
                protocol: metric.protocol,
                minimum: metric.minimum,
                maximum: metric.maximum,
                measurementMode: metric.measurementMode ?? 'single',
                trialMode: metric.trialMode,
              },
            }
          : {}),
      })) ?? [{ id: 0 }]
  );
  const nextId = useRef(fields.length);
  const addMetric = useRef<HTMLButtonElement>(null);
  const unitListId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const initialFields = useRef(JSON.stringify(fields));
  const initialAliases = item?.aliases.join('\n') ?? '';
  const dirty =
    name !== (item?.name ?? '') ||
    aliases !== initialAliases ||
    category !==
      (item?.category ??
        (directory.categories.includes('fitness') ? 'fitness' : (directory.categories[0] ?? ''))) ||
    JSON.stringify(fields) !== initialFields.current;
  const units = [
    ...new Set(
      [
        ...directory.metrics.map((metric) => metric.unit),
        ...[...measurementUnitGroups().values()].flat(),
        '次',
        'kg',
        'W',
        '%',
      ].filter(Boolean)
    ),
  ];
  const ready = Boolean(
    name.trim() &&
    category &&
    fields.length &&
    fields.every((field) =>
      field.definition
        ? field.definition.label.trim() && field.definition.unit.trim()
        : field.metric
    )
  );

  function updateField(field: DraftField) {
    setFields((current) => current.map((entry) => (entry.id === field.id ? field : entry)));
  }

  async function save() {
    const inputs: TestProjectInput['fields'] = fields.map((field) =>
      field.definition
        ? { code: field.metric?.code, definition: field.definition }
        : { code: field.metric!.code }
    );
    const saved = await api.saveTestProject(
      {
        name,
        category,
        active: item?.active ?? true,
        aliases: aliases
          .split('\n')
          .map((alias) => alias.trim())
          .filter(Boolean),
        fields: inputs,
      },
      item?.id
    );
    onSaved(saved.project, item ? '测试项目已保存。' : '测试项目已创建，可在测试模板中选用。');
  }

  async function toggle() {
    if (!item || pending) return;
    setPending(true);
    setError('');
    try {
      const { active } = await api.setTestProjectActive(item.id, !item.active);
      onSaved(
        { ...item, active },
        active ? '测试项目已启用。' : '测试项目已停用，历史成绩已保留。'
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '更新失败，请重试。');
      setPending(false);
      requestAnimationFrame(() => errorRef.current?.focus());
    }
  }

  const content = (
    <>
      <fieldset>
        <legend>基本信息</legend>
        <label>
          测试项目名称
          <input
            required
            maxLength={80}
            value={name}
            readOnly={!editing}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          测试项目分类
          <select
            required
            value={category}
            disabled={!editing}
            onChange={(event) => setCategory(event.target.value)}
          >
            {directory.categories.map((value) => (
              <option key={value} value={value}>
                {metricDomainLabel(value)}
              </option>
            ))}
          </select>
        </label>
        {item && (
          <label>
            状态
            <input readOnly value={status(item.active)} />
          </label>
        )}
      </fieldset>
      {item?.source && !editing && <TestProjectSourceDetails source={item.source} />}
      <datalist id={unitListId}>
        {units.map((unit) => (
          <option key={unit} value={unit} />
        ))}
      </datalist>
      {fields.map((field, index) => (
        <TestProjectField
          key={field.id}
          field={field}
          index={index}
          editing={editing}
          metrics={directory.metrics}
          unitListId={unitListId}
          onChange={updateField}
          removable={fields.length > 1}
          remove={() => {
            setFields((current) => current.filter((entry) => entry.id !== field.id));
            addMetric.current?.focus();
          }}
        />
      ))}
      {editing && (
        <button data-action="edit"
          ref={addMetric}
          type="button"
          className="secondary-button"
          disabled={fields.length >= 100}
          onClick={() => {
            const id = nextId.current++;
            setFields((current) => [...current, { id }]);
            requestAnimationFrame(() =>
              document.getElementById(`${unitListId}-metric-${id}`)?.focus()
            );
          }}
        >
          <Plus size={16} aria-hidden />
          添加指标
        </button>
      )}
      {(editing || aliases) && (
        <details>
          <summary>高级设置</summary>
          <label>
            测试项目别名（每行一个）
            <textarea
              rows={2}
              value={aliases}
              readOnly={!editing}
              maxLength={1620}
              onChange={(event) => setAliases(event.target.value)}
            />
          </label>
        </details>
      )}
    </>
  );

  return editing ? (
    <ManagementForm
      save={save}
      close={close}
      onSaved={() => undefined}
      canSave={ready}
      dirty={dirty}
    >
      {content}
    </ManagementForm>
  ) : (
    <form
      className="management-form"
      aria-busy={pending || undefined}
      onSubmit={(event) => event.preventDefault()}
    >
      {content}
      {item?.editable && (
        <div className="management-actions management-form-actions">
          <button type="button" className="primary-button" data-action="edit" disabled={pending} onClick={edit}>
            编辑
          </button>
          <button data-action={item.active ? 'danger' : 'edit'}
            type="button"
            className="secondary-button"
            disabled={pending}
            onClick={() => void toggle()}
          >
            {item.active ? '停用' : '启用'}
          </button>
        </div>
      )}
      {error && (
        <p ref={errorRef} className="management-error" role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
    </form>
  );
}

function TestProjectSourceDetails({ source }: { source: NonNullable<TestProject['source']> }) {
  const entries = [
    ['测试编码', source.code],
    ['能力维度', source.ability],
    ['设备', source.equipment],
    ['原表协议要求', source.protocol],
    ['原表核验说明', source.verification],
    ['原表参考链接', source.reference],
  ];
  return (
    <details className="management-details">
      <summary>Excel 来源</summary>
      <dl>
        {entries.filter(([, value]) => value).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {source.metrics.map((metric) => (
          <div key={metric.code}>
            <dt>{metric.label}（{metric.code}）</dt>
            <dd>{[metric.role, metric.direction, metric.notes].filter(Boolean).join(' · ')}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function TestProjectField({
  field,
  editing,
  metrics,
  onChange,
  removable,
  remove,
  index,
  unitListId,
}: {
  field: DraftField;
  editing: boolean;
  metrics: TestTemplateMetric[];
  onChange: (field: DraftField) => void;
  removable: boolean;
  remove: () => void;
  index: number;
  unitListId: string;
}) {
  const { definition, metric } = field;
  const value = definition ?? metric;
  const editable = Boolean(definition && editing);
  const update = (change: Partial<TestProjectMetricDefinition>) => {
    if (definition) onChange({ ...field, definition: { ...definition, ...change } });
  };
  const options =
    metric && !definition && !metrics.some((option) => option.code === metric.code)
      ? [...metrics, metric]
      : metrics;
  const range = definition ?? metric;
  const hasAdvanced =
    editing ||
    value?.protocol ||
    metric?.protocolVersion ||
    range?.minimum != null ||
    range?.maximum != null;

  return (
    <fieldset>
      <legend>测试指标 {index + 1}</legend>
      {editing && (
        <label>
          使用指标
          <select
            id={`${unitListId}-metric-${field.id}`}
            required
            value={definition ? newMetricValue : (metric?.code ?? '')}
            onChange={(event) =>
              onChange(
                event.target.value === newMetricValue
                  ? { id: field.id, definition: { ...emptyMetric } }
                  : {
                      id: field.id,
                      metric: options.find((candidate) => candidate.code === event.target.value),
                    }
              )
            }
          >
            <option value="">选择已有指标</option>
            {options.map((option) => (
              <option key={option.code} value={option.code}>
                {metricOption(option)}
              </option>
            ))}
            <option value={newMetricValue}>
              {definition && metric ? '本项目指标' : '新增指标'}
            </option>
          </select>
        </label>
      )}
      {value && (
        <>
          <label>
            指标名称
            <input
              required
              value={value.label}
              maxLength={80}
              readOnly={!editable}
              onChange={(event) => update({ label: event.target.value })}
            />
          </label>
          <label>
            指标单位
            <input
              required={editable}
              list={editable ? unitListId : undefined}
              value={value.unit}
              maxLength={24}
              readOnly={!editable}
              onChange={(event) => update({ unit: event.target.value })}
            />
          </label>
          <label>
            成绩方向
            <select
              value={value.direction}
              disabled={!editable}
              onChange={(event) => {
                const direction = (['higher_better', 'lower_better', 'neutral'] as const).find(
                  (key) => key === event.target.value
                );
                if (direction) update({ direction });
              }}
            >
              {Object.entries(directionLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            测量方式
            <select
              value={value.measurementMode ?? 'single'}
              disabled={!editable}
              onChange={(event) => {
                const mode = TEST_MEASUREMENT_MODES.find((key) => key === event.target.value);
                if (mode) update({ measurementMode: mode });
              }}
            >
              {Object.entries(testMeasurementModeLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {metric?.active === false && (
            <p className="management-muted">该指标已停用，请选择可用指标。</p>
          )}
          {hasAdvanced && (
            <details>
              <summary>指标高级设置</summary>
              <label>
                测试协议
                <input
                  value={value.protocol}
                  maxLength={160}
                  readOnly={!editable}
                  onChange={(event) => update({ protocol: event.target.value })}
                />
              </label>
              {metric?.protocolVersion && (
                <label>
                  协议版本
                  <input readOnly value={metric.protocolVersion} />
                </label>
              )}
              {metric?.trialMode && metric.trialMode !== 'single' && (
                <label>
                  试次规则
                  <input readOnly value={testTrialModeLabels[metric.trialMode]} />
                </label>
              )}
              {range &&
                (definition || range.minimum != null || range.maximum != null) &&
                (['minimum', 'maximum'] as const).map((key) => (
                  <label key={key}>
                    {key === 'minimum' ? '有效范围下限' : '有效范围上限'}
                    <input
                      type="number"
                      step="any"
                      value={range[key] ?? ''}
                      readOnly={!editable}
                      onChange={(event) =>
                        update({
                          [key]: event.target.value === '' ? null : event.target.valueAsNumber,
                        })
                      }
                    />
                  </label>
                ))}
              {editable && metric && (
                <p className="management-muted">修改测试口径会建立新版本，已下载模板保留原口径。</p>
              )}
            </details>
          )}
        </>
      )}
      {editing && removable && (
        <button data-action="danger" type="button" className="secondary-button" onClick={remove}>
          移除指标 {index + 1}
        </button>
      )}
    </fieldset>
  );
}
