import { useState } from 'react';
import { SlidersHorizontal, Upload } from 'lucide-react';
import type { AbilityKind } from '../../shared/ability-model';
import type { Athlete, Project } from '../types';
import { AbilityModelWorkspace, metricLabel } from './AthleteAbilityCard';
import { ChartCard, ContentState } from './PageLayout';
import { PhysicalChampionOverview } from './PhysicalChampionOverview';
import './PhysicalChampionModel.css';

type Props = {
  project: Project;
  teamId: number | null;
  athleteId?: number | null;
  athletes: Athlete[];
  from: string;
  to: string;
  kind: AbilityKind;
  onOpenDataImport?: () => void;
};

function TeamComparison({
  project,
  teamId,
  athletes,
  athleteId,
  from,
  to,
  kind,
  onOpenDataImport,
}: Props) {
  const [selection, setSelection] = useState('');
  const groupKey = (a: Athlete) =>
    [a.gender || '未分组', kind === 'special' && a.eventItem].filter(Boolean).join(' · ');
  const members = athletes.filter((a) => a.project === project && a.teamId === teamId);
  const groups = [...new Set(members.map(groupKey))];
  const preferred = members.find((a) => a.id === athleteId);
  const group = groups.includes(selection)
    ? selection
    : preferred
      ? groupKey(preferred)
      : groups[0];
  const anchor = members.find((a) => groupKey(a) === group);
  const upload = onOpenDataImport && (
    <button type="button" className="primary-button" onClick={onOpenDataImport}>
      <Upload size={16} aria-hidden />
      批量上传{kind === 'special' ? '专项' : '体能'}测试
    </button>
  );
  if (!teamId || !anchor)
    return (
      <ContentState
        kind="empty"
        title={teamId ? '当前队伍暂无可对标的运动员' : '选择队伍查看小队冠军模型'}
        action={upload}
      />
    );
  return (
    <AbilityModelWorkspace
      key={anchor.id}
      athleteId={anchor.id}
      teamId={teamId}
      from={from}
      to={to}
      kind={kind}
      renderTeam={(data, actions) => {
        const columns = data.comparison ?? [];
        const details = columns.map(
          ({ dimension, metric }) => data.result?.dimensions[dimension].metrics[metric]
        );
        const labels = columns.map((item, i) =>
          metricLabel(item.label, details[i]?.side ?? 'center')
        );
        const editable = details.flatMap((item, i) => {
          const ref = item?.standard;
          return data.canEditStandards &&
            !columns[i].mixed &&
            (ref?.token || ref?.physicalId || ref?.physicalGroup)
            ? [String(i)]
            : [];
        });
        const toolbar = (
          <>
            <label>
              冠军模型参考分组
              <select
                value={group}
                disabled={groups.length === 1}
                onChange={(event) => setSelection(event.target.value)}
              >
                {groups.map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </label>
            {data.models.length > 0 && (
              <label>
                小队模型
                <select
                  value={data.selectedId ?? ''}
                  onChange={(event) => actions.select(event.target.value)}
                >
                  {data.models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name}
                      {model.id === data.teamDefaultId ? '（默认）' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {upload}
            {data.canEdit && (
              <button type="button" className="primary-button" onClick={actions.configure}>
                <SlidersHorizontal size={16} aria-hidden />
                配置冠军指标
              </button>
            )}
          </>
        );
        if (!columns.length)
          return (
            <>
              <div className="physical-champion-toolbar physical-champion-model-actions">
                {toolbar}
              </div>
              <ContentState kind="empty" title="暂无小队模型" />
            </>
          );
        return (
          <>
            <PhysicalChampionOverview
              canEdit={false}
              toolbarContent={toolbar}
              editableKeys={editable}
              editValue={(key) => {
                const i = Number(key);
                const standard = details[i]?.standard;
                const { dimension, metric } = columns[i];
                if (standard) actions.edit({ standard, dimension, metric, label: labels[i] });
              }}
              group={{
                references: [],
                modelDimensions: columns.map((item, i) => ({
                  id: null,
                  revision: 0,
                  key: String(i),
                  label: labels[i],
                  unit: item.unit,
                  value: item.standard,
                  estimated: details[i]?.standard?.label === '手填参考',
                })),
                team: columns.map((item, i) => ({
                  key: String(i),
                  value: item.average,
                  achievedPercent: item.percent,
                  sampleCount: item.sampleCount,
                })),
              }}
            />
            {columns.some((c) => c.mixed) && <p>组内参考标准不同的指标仅展示实测均值。</p>}
          </>
        );
      }}
    />
  );
}

export function TeamChampionModel(props: Props) {
  if (props.kind === 'fitness') return <TeamComparison key={props.athleteId} {...props} />;
  return (
    <ChartCard
      title="专项冠军模型"
      className="physical-champion"
      description={props.from + ' — ' + props.to}
    >
      <TeamComparison key={props.athleteId} {...props} />
    </ChartCard>
  );
}
