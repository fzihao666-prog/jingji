import { useState, type FormEvent, type ReactNode } from 'react';
import { PencilLine, Save, X } from 'lucide-react';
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
import type { PhysicalChampionPayload } from '../../shared/physical-champion';
import {
  championGap,
  championUnit,
  formatChampionValue,
  isTimedMetric,
  parseChampionValue,
} from './champion-values';

type Props = {
  group: Pick<PhysicalChampionPayload['groups'][number], 'modelDimensions' | 'references'> & {
    team: Array<{
      key: string;
      value: number | null;
      achievedPercent: number | null;
      sampleCount: number;
      direction?: string;
      issue?: string;
      sourceLabel?: string;
    }>;
  };
  comparisonLabel?: string;
  personal?: boolean;
  editableKeys?: string[];
  canEdit: boolean;
  onSave?: (values: { key: string; value: number }[]) => Promise<void>;
  onEditingChange?: (editing: boolean) => void;
  toolbarContent?: ReactNode;
  resultAction?: ReactNode;
};
const percent = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

export function PhysicalChampionOverview({
  group,
  editableKeys,
  canEdit,
  onSave,
  onEditingChange,
  toolbarContent,
  resultAction,
  comparisonLabel,
  personal,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const subject = comparisonLabel ?? '团队平均';
  const columns =
    group.modelDimensions ??
    group.references.map((reference) => ({
      key: reference.key,
      label: reference.label,
      unit: reference.unit,
      value: reference.value,
      estimated: reference.sourceType === 'estimated',
    }));
  const rows = columns.map((reference) => ({
    reference,
    team: group.team.find((item) => item.key === reference.key),
    editable: canEdit && (!editableKeys || editableKeys.includes(reference.key)),
  }));
  const radar = rows.map(({ reference, team }) => ({
    label: reference.label,
    champion: reference.value == null ? null : 100,
    team: team?.achievedPercent ?? null,
  }));
  const fullReference = radar.every((point) => point.champion !== null);
  const fullTeam = radar.every((point) => point.team !== null);
  const radarMax = Math.max(100, ...radar.map((point) => point.team ?? 0));
  const estimated = columns.some((reference) => reference.estimated);

  function edit(next: boolean) {
    setError('');
    setValues({});
    setEditing(next);
    onEditingChange?.(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || !canEdit || !onSave || saving) return;
    const changed: { key: string; value: number }[] = [];
    for (const { reference: ref, editable } of rows) {
      const raw = values[ref.key];
      if (!editable || raw == null || raw === formatChampionValue(ref.value, ref.unit)) continue;
      const value = parseChampionValue(raw, ref.unit);
      if (value === null || value === ref.value) continue;
      if (!Number.isFinite(value) || value <= 0) {
        setError(
          ref.label +
            (isTimedMetric(ref.unit)
              ? '请填写有效的正数时间，例如 6:05.3 或 365.3。'
              : '的冠军标准必须大于 0。')
        );
        return;
      }
      changed.push({ key: ref.key, value });
    }
    if (!changed.length) return edit(false);
    setSaving(true);
    setError('');
    try {
      await onSave(changed);
      edit(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {!editing && (
        <div className="physical-champion-toolbar physical-champion-model-actions">
          {toolbarContent}
          {canEdit && onSave && (
            <button
              className="primary-button"
              data-action="edit"
              type="button"
              onClick={() => edit(true)}
            >
              <PencilLine size={16} aria-hidden />
              修改冠军标准
            </button>
          )}
          {resultAction}
        </div>
      )}
      <form onSubmit={save}>
        {editing && (
          <p className="physical-champion-note">
            仅修改本队当前模型和分组的标准，留空保留原值。
            {columns.some((c) => isTimedMetric(c.unit)) &&
              '计时可填分:秒或总秒数，例如 6:05.3 或 365.3。'}
          </p>
        )}
        <div
          className="physical-champion-table-wrap"
          role="region"
          aria-label={'冠军模型与' + subject + '对比，可横向滚动'}
          tabIndex={0}
        >
          <table className="physical-champion-table">
            <caption className="visually-hidden">
              冠军标准与{subject}实测对比，缺测显示“—”。
            </caption>
            <thead>
              <tr>
                <th scope="col">模型</th>
                {rows.map(({ reference }) => (
                  <th key={reference.key} scope="col">
                    {reference.label}
                    <small>{championUnit(reference.unit)}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">{comparisonLabel ? '冠军标准' : '冠军模型'}</th>
                {rows.map(({ reference: ref, editable, team }) => (
                  <td key={ref.key}>
                    {editing && editable ? (
                      <input
                        aria-label={
                          '冠军标准 · ' + ref.label + '（' + championUnit(ref.unit) + '）'
                        }
                        type="text"
                        inputMode={isTimedMetric(ref.unit) ? 'text' : 'decimal'}
                        placeholder={isTimedMetric(ref.unit) ? '分:秒' : '填标准'}
                        disabled={saving}
                        value={
                          values[ref.key] ??
                          (ref.value == null ? '' : formatChampionValue(ref.value, ref.unit))
                        }
                        onChange={(event) =>
                          setValues({ ...values, [ref.key]: event.target.value })
                        }
                      />
                    ) : (
                      <>
                        {formatChampionValue(ref.value, ref.unit)}
                        {team?.sourceLabel && <small>{team.sourceLabel}</small>}
                        {!editable && team?.issue && (
                          <small className="champion-issue">{team.issue}</small>
                        )}
                      </>
                    )}
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">{subject}</th>
                {rows.map(({ reference: ref, team }) => {
                  const gap = championGap(team?.value, ref.value, ref.unit, team?.direction);
                  return (
                    <td key={ref.key}>
                      {formatChampionValue(team?.value, ref.unit)}
                      {comparisonLabel && team?.value != null && (
                        <>
                          <small>
                            {[
                              team.achievedPercent == null
                                ? ''
                                : percent.format(team.achievedPercent) + '%',
                              gap,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                          {!personal && <small>{team.sampleCount} 人</small>}
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
        {editing && (
          <div className="physical-champion-actions">
            <button
              data-action="save"
              className="primary-button"
              type="submit"
              disabled={saving}
              aria-busy={saving}
            >
              <Save size={16} aria-hidden />
              {saving ? '保存中…' : '保存标准'}
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={saving}
              onClick={() => edit(false)}
            >
              <X size={16} aria-hidden />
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
      {radar.length >= 3 && (
        <div className="physical-champion-chart" aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <RadarChart accessibilityLayer={false} data={radar} outerRadius="70%">
              <PolarGrid stroke="var(--line)" />
              <PolarAngleAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: 'var(--ink)' }}
                tickFormatter={(label: string) =>
                  label.length > 9 ? label.slice(0, 8) + '…' : label
                }
              />
              <PolarRadiusAxis
                domain={[0, radarMax]}
                tickFormatter={(value) => percent.format(value) + '%'}
              />
              <Tooltip
                formatter={(value) => percent.format(Number(value)) + '%'}
                contentStyle={{
                  borderRadius: 12,
                  padding: '12px 16px',
                  fontSize: 12,
                  border: '1px solid var(--line)',
                }}
              />
              <Legend iconSize={10} wrapperStyle={{ fontSize: 12 }} />
              <Radar
                name="冠军标准"
                dataKey="champion"
                stroke="var(--amber)"
                strokeOpacity={fullReference ? 1 : 0}
                fill="var(--amber)"
                dot={
                  fullReference
                    ? false
                    : ({ cx, cy, index, payload }) =>
                        payload.champion == null ? (
                          <g key={index} />
                        ) : (
                          <circle key={index} cx={cx} cy={cy} r={3} fill="var(--amber)" />
                        )
                }
                fillOpacity={fullReference ? 0.08 : 0}
                strokeDasharray="5 3"
                strokeWidth={2}
                isAnimationActive={false}
              />
              <Radar
                name={subject}
                dataKey="team"
                stroke="var(--river)"
                strokeOpacity={fullTeam ? 1 : 0}
                fill="var(--river)"
                dot={
                  fullTeam
                    ? false
                    : ({ cx, cy, index, payload }) =>
                        payload.team == null ? (
                          <g key={index} />
                        ) : (
                          <circle key={index} cx={cx} cy={cy} r={3} fill="var(--river)" />
                        )
                }
                fillOpacity={fullTeam ? 0.16 : 0}
                strokeWidth={3}
                isAnimationActive={false}
              />
            </RadarChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="physical-champion-note">
        {radar.length >= 3 ? '雷达图以冠军标准为 100%。' : '满三个指标后显示雷达图。'}
        {radar.length >= 3 &&
          !fullTeam &&
          radar.some((point) => point.team != null) &&
          '数据不全时仅标出可对比的点。'}
        {columns.some((ref) => ref.value === null) && '未配置冠军值的指标暂不对比。'}
        {estimated && '估算参考，不参与正式评分。'}
        {personal === false && '在上方选择运动员可查看个人成绩。'}
      </p>
    </>
  );
}
