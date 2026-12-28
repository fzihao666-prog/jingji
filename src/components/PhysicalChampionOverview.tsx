import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { PencilLine, Save, SlidersHorizontal, X } from 'lucide-react';
import {
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  physicalChampionValuesSchema,
  type PhysicalChampionPayload,
  type PhysicalChampionValuesInput,
} from '../../shared/physical-champion';

type Props = {
  group: Pick<PhysicalChampionPayload['groups'][number], 'modelDimensions' | 'references'> & {
    team: Array<{key:string; value:number|null; achievedPercent:number|null; sampleCount:number}>;
  };
  editValue?: (key:string) => void;
  editableKeys?: string[];
  personal?: {name:string;points:{value:number|null;percent:number|null}[]};
  showPercent?: boolean;
  canEdit: boolean;
  onSave?: (values: PhysicalChampionValuesInput['values']) => Promise<void>;
  availableMetrics?: Array<{
    code: string;
    label: string;
    unit: string;
    protocol: string;
    protocolVersion: string;
    testProjectName?: string;
  }>;
  onAddDimension?: (metricCode: string, value: number) => Promise<void>;
  onOpenTestProjectManagement?: () => void;
  toolbarContent?: ReactNode;
};
const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
const format = (value: number | null | undefined) =>
  value == null ? '—' : numberFormat.format(value);
const unitLabels: Record<string, string> = {
  cm: '厘米',
  s: '秒',
  kg: '千克',
  W: '瓦',
  'W/kg': '瓦/千克',
  'ml/kg/min': '毫升/千克/分钟',
};

export function PhysicalChampionOverview({
  group, editValue, editableKeys, showPercent, personal,
  canEdit,
  onSave,
  availableMetrics = [],
  onAddDimension,
  onOpenTestProjectManagement,
  toolbarContent,
}: Props) {
  const [choosing, setChoosing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [metricCode, setMetricCode] = useState('');
  const [metricValue, setMetricValue] = useState('');
  const addDialog = useRef<HTMLDialogElement>(null);
  const columns =
    group.modelDimensions ??
    group.references.map((reference) => ({
      id: reference.id,
      revision: reference.revision,
      key: reference.key,
      label: reference.label,
      unit: reference.unit,
      value: reference.value,
      estimated: reference.sourceType === 'estimated',
    }));
  const rows = columns.map((reference) => ({
    reference: { ...reference, unitLabel: unitLabels[reference.unit] || reference.unit },
    team: group.team.find((item) => item.key === reference.key),
  }));
  const radar = rows.map((row,i) => ({
    individual: personal?.points[i]?.percent ?? null,
    label: row.reference.label,
    champion: row.reference.value == null ? null : 100,
    team: row.team?.achievedPercent ?? null,
  }));
  const fullReference = radar.every(point => point.champion !== null);
  const fullTeam = radar.every(point => point.team !== null);
  const fullIndividual = radar.every(point => point.individual !== null);
  const radarMax = Math.max(100, ...radar.map(point => Math.max(point.team ?? 0,point.individual ?? 0)));
  const estimated = columns.some((reference) => reference.estimated);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || !onSave || saving) return;
    const changed = columns
      .filter((ref) => {
        const raw = values[ref.key] ?? '';
        return ref.id === null ? raw.trim() !== '' : Number(raw) !== ref.value;
      })
      .map((ref) =>
        ref.id === null
          ? { key: ref.key, value: Number(values[ref.key]) }
          : { id: ref.id, expectedRevision: ref.revision, value: Number(values[ref.key]) }
      );
    if (!changed.length) {
      setEditing(false);
      return;
    }
    const parsed = physicalChampionValuesSchema.shape.values.safeParse(changed);
    if (!parsed.success) {
      setError('冠军值必须是大于0的有效数值。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(parsed.data);
      setEditing(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  }
  async function addDimension(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onAddDimension || adding || !metricCode) return;
    const value = Number(metricValue);
    if (!Number.isFinite(value) || value <= 0) {
      setError('冠军参考值必须是大于 0 的有效数值。');
      return;
    }
    setAdding(true);
    setError('');
    try {
      await onAddDimension(metricCode, value);
      addDialog.current?.close();
      setMetricCode('');
      setMetricValue('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '添加指标失败，请重试。');
    } finally {
      setAdding(false);
    }
  }
  return (
    <>
      <div className="physical-champion-toolbar physical-champion-model-actions">
        {toolbarContent}
        {onAddDimension && (
          <button
            className="primary-button"
            type="button"
            onClick={() => {
              setError('');
              addDialog.current?.showModal();
            }}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            配置冠军指标
          </button>
        )}
        {editValue && !!editableKeys?.length && (
          <button type="button" className={choosing ? 'secondary-button' : 'primary-button'} data-action={choosing ? 'neutral' : 'edit'}
            aria-pressed={choosing} onClick={() => setChoosing(value => !value)}>
            <PencilLine size={16} aria-hidden />{choosing ? '取消修改' : '修改冠军模型'}
          </button>
        )}
        {canEdit && !editing && (
          <button
            className="primary-button" data-action="edit"
            type="button"
            onClick={(event) => {
              event.preventDefault();
              setValues(
                Object.fromEntries(
                  columns.map((ref) => [ref.key, ref.value == null ? '' : String(ref.value)])
                )
              );
              setError('');
              setEditing(true);
            }}
          >
            <PencilLine size={16} aria-hidden="true" />
            修改冠军模型
          </button>
        )}
      </div>
      <form onSubmit={save}>
        <div
          className="physical-champion-table-wrap"
          role="region"
          aria-label="冠军模型和团队平均数值，可横向滚动"
          tabIndex={0}
        >
          <table className="physical-champion-table">
            <caption className="visually-hidden">
              冠军模型由教练维护，团队平均由系统根据同协议有效测试自动计算，缺测显示“—”。
            </caption>
            <thead>
              <tr>
                <th scope="col">模型</th>
                {rows.map(({ reference }) => (
                  <th key={reference.key} scope="col">
                    {reference.label}
                    <small>{reference.unitLabel}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">冠军模型</th>
                {rows.map(({ reference }) => (
                  <td key={reference.key}>
                    {editing ? (
                      <input
                        aria-label={`冠军模型 · ${reference.label}（${reference.unitLabel}）`}
                        type="number"
                        step="any"
                        min="0"
                        required={reference.id !== null}
                        disabled={saving}
                        value={values[reference.key] ?? ''}
                        onChange={(event) =>
                          setValues((current) => ({
                            ...current,
                            [reference.key]: event.target.value,
                          }))
                        }
                      />
                    ) : (
                      choosing && editValue && editableKeys?.includes(reference.key) ? (
                        <button data-action="edit" type="button" className="secondary-button" aria-label={'修改冠军标准 · ' + reference.label}
                          onClick={() => editValue(reference.key)}>{format(reference.value)} <PencilLine size={16} aria-hidden /></button>
                      ) : format(reference.value)
                    )}
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">团队平均</th>
                {rows.map(({ reference, team }) => (
                  <td key={reference.key}>{format(team?.value)}</td>
                ))}
              </tr>
              {showPercent && <tr>
                <th scope="row">团队达标率</th>
                {rows.map(({reference,team}) => <td key={reference.key}>
                  {team?.achievedPercent == null ? '—' : format(team.achievedPercent) + '%'}
                </td>)}
              </tr>}
              {personal && <tr>
                <th scope="row">{personal.name}</th>
                {personal.points.map((point,i) => <td key={rows[i].reference.key}>
                  {format(point.value)}{point.percent != null && <small> · {format(point.percent)}%</small>}
                </td>)}
              </tr>}
            </tbody>
          </table>
        </div>
        {canEdit && editing && (
          <div className="physical-champion-actions">
            <button data-action="save"
              className="primary-button"
              type="submit"
              disabled={saving}
              aria-busy={saving}
            >
              <Save size={16} aria-hidden="true" />
              {saving ? '保存中…' : '保存'}
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={saving}
              onClick={() => {
                setEditing(false);
                setError('');
              }}
            >
              <X size={16} aria-hidden="true" />
              取消
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="physical-champion-note">
            {error}
          </p>
        )}
      </form>
      {onAddDimension && (
        <dialog
          ref={addDialog}
          className="physical-champion-dialog"
          aria-labelledby="physical-champion-add-title"
          onClose={() => {
            if (!adding) {
              setMetricCode('');
              setMetricValue('');
            }
          }}
        >
          <form onSubmit={addDimension}>
            <h3 id="physical-champion-add-title">添加测试指标</h3>
            <p className="physical-champion-note">
              从现有测试项目库选择指标，并为当前参考分组填写冠军参考值。
            </p>
            <label>
              测试项目和指标
              <select
                required
                value={metricCode}
                disabled={adding}
                onChange={(event) => setMetricCode(event.target.value)}
              >
                <option value="">请选择</option>
                {availableMetrics.map((metric) => (
                  <option key={metric.code} value={metric.code}>
                    {[metric.testProjectName, metric.label, metric.unit, metric.protocol]
                      .filter(Boolean)
                      .join(' · ')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              冠军参考值
              <input
                type="number"
                min="0"
                step="any"
                required
                value={metricValue}
                disabled={adding}
                onChange={(event) => setMetricValue(event.target.value)}
              />
            </label>
            {availableMetrics.length === 0 && (
              <p className="physical-champion-note">当前项目暂无可加入的测试指标，请先在测试项目库中维护。</p>
            )}
            <div className="physical-champion-dialog-actions">
              {onOpenTestProjectManagement && (
                <button
                  className="secondary-button physical-champion-dialog-maintenance" data-action="edit"
                  type="button"
                  disabled={adding}
                  onClick={() => {
                    addDialog.current?.close();
                    onOpenTestProjectManagement();
                  }}
                >
                  新建或维护测试项目指标
                </button>
              )}
              <button data-action="save" className="primary-button" type="submit" disabled={adding || !availableMetrics.length}>
                {adding ? '保存中…' : '加入模型'}
              </button>
              <button
                className="secondary-button"
                type="button"
                disabled={adding}
                onClick={() => addDialog.current?.close()}
              >
                取消
              </button>
            </div>
          </form>
        </dialog>
      )}
      {radar.length >= 3 && <div className="physical-champion-chart" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart accessibilityLayer={false} data={radar} outerRadius="70%">
            <PolarGrid stroke="var(--line)" />
            <PolarAngleAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--ink)' }} />
            <PolarRadiusAxis domain={[0, radarMax]} />
            <Tooltip contentStyle={{ borderRadius: 12, padding: '12px 16px', fontSize: 12, border: '1px solid var(--line)' }} />
            <Legend iconSize={10} wrapperStyle={{ fontSize: 12 }} />
            <Radar
              name="冠军模型"
              dataKey="champion"
              stroke={fullReference ? 'var(--amber)' : 'none'}
              fill={fullReference ? 'var(--amber)' : 'none'}
              dot={fullReference ? false : ({cx,cy,index,payload}) => payload.champion == null
                ? <g key={index}/> : <circle key={index} cx={cx} cy={cy} r={3} fill="var(--amber)"/>}
              fillOpacity={0.08}
              strokeDasharray="5 3"
              strokeWidth={2}
              isAnimationActive={false}
            />
            <Radar
              name="团队平均"
              dataKey="team"
              stroke={fullTeam ? 'var(--river)' : 'none'}
              fill={fullTeam ? 'var(--river)' : 'none'}
              dot={fullTeam ? false : ({cx,cy,index,payload}) => payload.team == null
                ? <g key={index}/> : <circle key={index} cx={cx} cy={cy} r={3} fill="var(--river)"/>}
              fillOpacity={0.16}
              strokeWidth={3}
              isAnimationActive={false}
            />
            {personal && <Radar name={personal.name} dataKey="individual"
              stroke={fullIndividual ? '#087e72' : 'none'} fill="none" strokeWidth={2}
              dot={({cx,cy,index,payload}) => payload.individual == null ? <g key={index}/> :
                <circle key={index} cx={cx} cy={cy} r={3} fill="#087e72"/>}
              isAnimationActive={false} />}
          </RadarChart>
        </ResponsiveContainer>
      </div>}
      <p className="physical-champion-note">
        {radar.length >= 3 ? '雷达图以冠军值为100%，团队平均自动计算。' : '满三个指标后显示雷达图。'}
        {columns.some((ref) => ref.value === null) && '未配置冠军值的指标暂不对比。'}
        {estimated && '估算参考，不参与正式评分。'}
      </p>
    </>
  );
}
