import { useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react';
import {
  abilityMeasurementKey,
  legacyAbilityMeasurementKey,
  type AbilityModel,
  type AbilityMetricAddition,
  type AbilityModelDraft,
  type AbilityStoredMetric,
  type AbilityMetricOption,
} from '../../shared/ability-model';
import { testTemplateFieldKey } from '../../shared/test-template';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';
import './SpecialModelEditor.css';

type Row = {
  key: number;
  label: string;
  unit: string;
  direction: 'higher_better' | 'lower_better';
  value: string;
  source?: AbilityStoredMetric;
  axis?: string;
  fresh?: boolean;
};

function blank(key: number): Row {
  return { key, label: '', unit: '', direction: 'higher_better', value: '' };
}

export function supportsSimpleEditor(model?: AbilityModel) {
  return model?.dimensions.every(
    (d) =>
      d.metrics.length === 1 &&
      d.metrics[0].side === 'center' &&
      d.metrics[0].measurement?.allowsTarget &&
      (d.metrics[0].basisMode || d.metrics[0].target === null)
  );
}

export function modelRows(model?: AbilityModel): Row[] {
  return model
    ? model.dimensions.map(({ name, metrics: [source] }, key) => ({
        ...blank(key),
        source,
        axis: name,
        label: source.measurement?.label ?? name,
        unit: source.measurement?.unit ?? '',
        direction:
          source.measurement?.direction === 'lower_better' ? 'lower_better' : 'higher_better',
        value: source.target == null ? '' : String(source.target),
      }))
    : [blank(0)];
}

export function specialDraft(
  name: string,
  rows: Row[],
  model?: AbilityModel,
  copy = false
): AbilityModelDraft {
  if (!name.trim() || !rows.length) throw Error('请填写模型名称并添加指标。');
  const additions: AbilityMetricAddition[] = [];
  const seen = new Set<string>();
  const dimensions = rows.map(({ source, axis, label, unit, direction, value, fresh }, index) => {
    label = label.trim();
    unit = unit.trim();
    const target = value.trim() ? Number(value) : null;
    if (!label || !unit || (target !== null && (!Number.isFinite(target) || target <= 0)))
      throw Error('请核对第 ' + (index + 1) + ' 项的名称、单位和冠军标准，标准须为正数或留空。');
    const before = source?.measurement;
    const keep =
      source &&
      before &&
      label === before.label &&
      unit === before.unit &&
      direction === before.direction;
    const identity = keep ? testTemplateFieldKey(source) : JSON.stringify([label, unit, direction]);
    if (seen.has(identity)) throw Error('指标重复，请检查「' + label + '」。');
    seen.add(identity);
    const basisMode = target === null ? ('system' as const) : ('team' as const);
    if (keep) {
      const { measurement, ...field } = source;
      const version = measurement
        ? abilityMeasurementKey(measurement)
        : legacyAbilityMeasurementKey;
      return {
        name: axis || label.slice(0, 40),
        metrics: [
          {
            ...field,
            target,
            basisMode,
            ...(copy || fresh
              ? { catalogMeasurementKey: version }
              : { savedMeasurementKey: version }),
          },
        ],
      };
    }
    const code = 'inline:' + index;
    additions.push({ code, label, unit, direction });
    return {
      name: label.slice(0, 40),
      metrics: [{ code, side: 'center' as const, target, basisMode }],
    };
  });
  return {
    name: name.trim(),
    kind: 'special',
    dimensions,
    ergLevel: model?.ergLevel,
    ...(model && !copy ? { id: model.id, revision: model.revision } : {}),
    ...(additions.length ? { additions } : {}),
  };
}

export function SpecialModelEditor({
  model,
  mode,
  catalog,
  save,
  onClose,
}: {
  model?: AbilityModel;
  mode: 'create' | 'edit' | 'copy' | 'values';
  catalog: AbilityMetricOption[];
  save: (draft: AbilityModelDraft) => Promise<void>;
  onClose: () => void;
}) {
  const [rows, setRows] = useState(() => modelRows(model));
  const [name, setName] = useState(
    mode === 'copy' ? (model?.name ?? '').slice(0, 76) + ' · 副本' : (model?.name ?? '')
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const values = mode === 'values';
  const options = catalog.filter(
    (m) =>
      m.measurement.testType === '专项测试' &&
      m.allowsTarget &&
      (m.measurementMode ?? 'single') === 'single'
  );
  function add(option?: AbilityMetricOption) {
    const next = blank(Math.max(-1, ...rows.map((row) => row.key)) + 1);
    if (option) {
      next.source = {
        code: option.code,
        projectId: option.templateProjectId,
        side: 'center',
        target: null,
        measurement: option.measurement,
      };
      next.fresh = true;
      next.label = option.measurement.label;
      next.unit = option.unit;
      next.direction = option.direction === 'lower_better' ? 'lower_better' : 'higher_better';
    }
    setRows(
      option && rows.length === 1 && !rows[0].label && !rows[0].unit && !rows[0].value
        ? [next]
        : [...rows, next]
    );
  }
  function move(i: number, j: number) {
    const next = rows.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await save(specialDraft(name, rows, model, mode === 'copy'));
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
      setBusy(false);
    }
  }
  return (
    <TemplatePreviewDialog
      title={
        {
          create: '新建专项冠军模型',
          edit: '配置冠军指标',
          copy: '复制专项冠军模型',
          values: '修改冠军模型',
        }[mode]
      }
      closeLabel="关闭"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          {error && <span role="alert">{error}</span>}
          <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            form="special-model-form"
            className="primary-button"
            disabled={busy || !rows.length}
          >
            <Save size={16} aria-hidden />
            保存模型
          </button>
        </>
      }
    >
      <form id="special-model-form" onSubmit={submit}>
        <fieldset disabled={busy} className="special-model-fields">
          <label>
            模型名称
            <input
              required
              maxLength={80}
              readOnly={values}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {rows.map((row, i) => {
            const change = (patch: Partial<Row>) =>
              setRows(rows.map((r) => (r === row ? { ...row, ...patch } : r)));
            const old = row.source?.measurement;
            return (
              <div key={row.key} className="special-model-row">
                <label>
                  指标名称
                  <input
                    required
                    readOnly={values}
                    maxLength={80}
                    placeholder="输入指标名称"
                    value={row.label}
                    onChange={(e) => change({ label: e.target.value })}
                  />
                </label>
                <label>
                  单位
                  <input
                    required
                    readOnly={values}
                    maxLength={24}
                    placeholder="自定义"
                    value={row.unit}
                    onChange={(e) => change({ unit: e.target.value })}
                  />
                </label>
                <label>
                  评价方向
                  <select
                    disabled={values}
                    value={row.direction}
                    onChange={(e) => change({ direction: e.target.value as Row['direction'] })}
                  >
                    <option value="higher_better">越大越好</option>
                    <option value="lower_better">越小越好</option>
                  </select>
                </label>
                <label>
                  冠军标准
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="选填"
                    value={row.value}
                    onChange={(e) => change({ value: e.target.value })}
                  />
                </label>
                {!values && (
                  <div>
                    {[ArrowUp, ArrowDown, Trash2].map((Icon, k) => (
                      <button
                        type="button"
                        key={k}
                        className="secondary-button"
                        aria-label={['上移', '下移', '删除'][k] + '第' + (i + 1) + '项'}
                        disabled={k === 0 ? i === 0 : k === 1 && i === rows.length - 1}
                        onClick={() =>
                          k === 2
                            ? setRows(rows.filter((r) => r !== row))
                            : move(i, k === 0 ? i - 1 : i + 1)
                        }
                      >
                        <Icon aria-hidden size={16} />
                      </button>
                    ))}
                  </div>
                )}
                {old &&
                  (old.label !== row.label ||
                    old.direction !== row.direction ||
                    old.unit !== row.unit) && (
                    <small>更改名称、单位或方向会重新匹配测试指标，原指标成绩保留。</small>
                  )}
              </div>
            );
          })}
          {!values && (
            <div className="special-model-add">
              <button
                className="secondary-button"
                type="button"
                onClick={() => add()}
                disabled={rows.length >= 20}
              >
                <Plus size={16} aria-hidden />
                添加指标
              </button>
              <select
                aria-label="从已有专项指标添加"
                value=""
                disabled={rows.length >= 20}
                onChange={(e) => add(options[Number(e.target.value)])}
              >
                <option value="" disabled>
                  从已有专项指标添加
                </option>
                {options.map((m, i) => (
                  <option key={i} value={i}>
                    {m.measurement.label}（{m.unit}） {m.protocol}
                  </option>
                ))}
              </select>
            </div>
          )}
          <small>
            标准仅用于本队当前模型，留空时沿用可用的项目参考。
            {rows.length >= 20 ? '已达到单模型 20 个维度上限。' : ''}
          </small>
        </fieldset>
      </form>
    </TemplatePreviewDialog>
  );
}
