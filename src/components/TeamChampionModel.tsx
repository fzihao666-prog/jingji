import { useEffect, useState } from 'react';
import { api } from '../api';
import { SpecialModelEditor, supportsSimpleEditor } from './SpecialModelEditor';
import type { AbilityTeamEditorData } from '../../shared/ability-model';
import { buildRadarComparison } from '../../shared/athlete-radar-model';
import { SlidersHorizontal } from 'lucide-react';
import type { AbilityKind } from '../../shared/ability-model';
import type { Athlete, Project, ProjectTeam } from '../types';
import { AbilityModelWorkspace, metricLabel } from './AthleteAbilityCard';
import { ChartCard, ContentState } from './PageLayout';
import { PhysicalChampionOverview } from './PhysicalChampionOverview';
import { TeamChampionUpload } from './TeamChampionUpload';
import { SpecialChampionActions } from './SpecialChampionActions';
import './PhysicalChampionModel.css';

type Props = {
  project: Project;
  teamId: number | null;
  teams?: ProjectTeam[];
  teamError?: string;
  canEditEntry?: boolean;
  athleteId?: number | null;
  athletes: Athlete[];
  from: string;
  to: string;
  kind: AbilityKind;
};

function TeamComparison({ project, teamId, athletes, athleteId, from, to, kind }: Props) {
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
  const anchor =
    kind === 'special' && preferred && groupKey(preferred) === group
      ? preferred
      : members.find((a) => groupKey(a) === group);
  if (!teamId || !anchor)
    return (
      <ContentState
        kind="empty"
        title={teamId ? '当前队伍暂无可对标的运动员' : '选择队伍查看小队冠军模型'}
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
        const personal =
          kind === 'special' && preferred === anchor
            ? {
                name: anchor.name,
                points: columns.map((column, i) => {
                  const item = details[i];
                  const value =
                    item?.unit === column.unit
                      ? item.value
                      : item?.referenceUnit === column.unit
                        ? item.evaluatedValue
                        : null;
                  const direction = data.models.find((m) => m.id === data.selectedId)?.dimensions[
                    column.dimension
                  ].metrics[column.metric].measurement?.direction;
                  const percent =
                    direction && direction !== 'neutral' && value != null && value >= 0
                      ? buildRadarComparison(direction, value, column.standard).achievedPercent
                      : null;
                  return { value, percent };
                }),
              }
            : undefined;
        const editable = details.flatMap((item, i) => {
          const ref = item?.standard;
          return data.canEditStandards &&
            !columns[i].mixed &&
            (ref?.token || ref?.physicalId || ref?.physicalGroup)
            ? [String(i)]
            : [];
        });
        const selectedModel = data.models.find((m) => m.id === data.selectedId);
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
            {data.canEdit && selectedModel && (
              <TeamChampionUpload
                key={selectedModel.id}
                model={selectedModel}
                teamId={teamId}
                members={members.filter((a) => groupKey(a) === group)}
                kind={kind}
                from={from}
                to={to}
                onSaved={actions.refresh}
              />
            )}
            {data.canEdit && kind === 'special' && (
              <SpecialChampionActions
                key={data.selectedId}
                data={data}
                actions={actions}
                anchor={anchor}
                teamId={teamId}
                from={from}
                to={to}
              />
            )}
            {data.canEdit && kind !== 'special' && (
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
              <ContentState
                kind="empty"
                title={
                  kind === 'special' && data.canEdit
                    ? '新建模型，自定义专项测试指标和冠军标准'
                    : '暂无小队模型'
                }
              />
            </>
          );
        return (
          <>
            <PhysicalChampionOverview
              canEdit={false}
              toolbarContent={toolbar}
              personal={personal}
              showPercent={kind === 'special'}
              editableKeys={kind === 'special' ? [] : editable}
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
                  estimated:
                    details[i]?.basisMode !== 'team' && details[i]?.standard?.label === '手填参考',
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
  return <SpecialTeamComparison {...props} />;
}

function EmptyTeamModels({ teamId }: { teamId: number }) {
  const [data, setData] = useState<AbilityTeamEditorData>();
  const [id, setId] = useState('');
  const [mode, setMode] = useState<'create' | 'edit' | 'copy'>();
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api
      .specialTeamModels(teamId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '模型读取失败');
      });
    return () => controller.abort();
  }, [teamId, version]);
  if (error)
    return (
      <p role="alert">
        {error}{' '}
        <button type="button" className="secondary-button" onClick={() => setVersion((v) => v + 1)}>
          重试
        </button>
      </p>
    );
  if (!data) return <p role="status">正在读取队伍模型…</p>;
  const model = data.models.find((m) => m.id === id) ?? data.models[0];
  const simple = supportsSimpleEditor(model);
  const tools = (
    <>
      {model && (
        <select aria-label="小队模型" value={model.id} onChange={(e) => setId(e.target.value)}>
          {data.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="primary-button" onClick={() => setMode('create')}>
        新建模型
      </button>
      {simple && (
        <>
          <button type="button" className="secondary-button" onClick={() => setMode('copy')}>
            复制模型
          </button>
          <button type="button" className="primary-button" onClick={() => setMode('edit')}>
            配置冠军指标
          </button>
        </>
      )}
    </>
  );
  return (
    <>
      {model ? (
        <PhysicalChampionOverview
          canEdit={false}
          toolbarContent={tools}
          group={{
            references: [],
            team: [],
            modelDimensions: model.dimensions.flatMap((axis, i) =>
              axis.metrics.map((m, j) => ({
                key: i + '-' + j,
                id: null,
                revision: 0,
                label: m.measurement?.label ?? axis.name,
                unit: m.measurement?.unit ?? '',
                value: m.basisMode === 'team' ? m.target : null,
                estimated: false,
              }))
            ),
          }}
        />
      ) : (
        <div className="physical-champion-toolbar">{tools}</div>
      )}
      <p>当前队伍暂无可见运动员，可以先配置模型，录入成绩后再查看对比。</p>
      {mode && (
        <SpecialModelEditor
          mode={mode}
          model={mode === 'create' ? undefined : model}
          catalog={data.catalog}
          onClose={() => setMode(undefined)}
          save={async (draft) => {
            const saved = await api.saveSpecialTeamModel(teamId, draft);
            setId(saved.id);
            setMode(undefined);
            setData(undefined);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

function SpecialTeamComparison(props: Props) {
  const [picked, setPicked] = useState<number | null>(null);
  const teams = new Map<number, string>();
  for (const team of props.teams ?? []) {
    if (team.project === props.project) teams.set(team.id, team.name);
  }
  for (const athlete of props.athletes) {
    if (athlete.project === props.project && athlete.teamId && !teams.has(athlete.teamId))
      teams.set(athlete.teamId, athlete.team);
  }
  const selected = props.athletes.find((a) => a.id === props.athleteId)?.teamId;
  const teamId =
    props.teamId ??
    selected ??
    (picked && teams.has(picked) ? picked : ([...teams.keys()][0] ?? null));
  return (
    <ChartCard
      title="专项冠军模型"
      className="physical-champion"
      description={props.from + ' — ' + props.to}
    >
      {!props.teamId && !selected && teams.size > 0 && (
        <div className="physical-champion-toolbar">
          <label>
            配置队伍{' '}
            <select
              value={teamId ?? ''}
              onChange={(event) => setPicked(Number(event.target.value))}
            >
              <option value="" disabled>
                选择队伍
              </option>
              {[...teams].map(([id, name]) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {!teamId ? (
        <p role="status">
          {props.teamError || '当前项目没有可选队伍，请先创建队伍或确认队伍授权。'}
        </p>
      ) : props.canEditEntry &&
        !props.athletes.some((a) => a.project === props.project && a.teamId === teamId) ? (
        <EmptyTeamModels key={teamId} teamId={teamId} />
      ) : (
        <TeamComparison key={teamId + ':' + props.athleteId} {...props} teamId={teamId} />
      )}
    </ChartCard>
  );
}
