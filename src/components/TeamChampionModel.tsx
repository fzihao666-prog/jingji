import { useState } from 'react';
import { ClipboardPenLine, SlidersHorizontal } from 'lucide-react';
import type { AbilityKind, AbilityStandardChange } from '../../shared/ability-model';
import type { Athlete, Project } from '../types';
import { AbilityModelWorkspace, metricLabel } from './AthleteAbilityCard';
import { ChartCard, ContentState } from './PageLayout';
import { PhysicalChampionOverview } from './PhysicalChampionOverview';
import './PhysicalChampionModel.css';

type ChampionScope = {
  project: Project;
  teamId?: number | null;
  teamName?: string;
  athleteId?: number | null;
  athletes: Athlete[];
  from: string;
  to: string;
  onResultsSaved?: () => void;
};

function groupLabel(athlete: Athlete, kind: AbilityKind) {
  return [athlete.gender || '未分组', kind === 'special' && athlete.eventItem]
    .filter(Boolean)
    .join(' · ');
}

export function championSubject(
  { project, teamId, athletes, athleteId, kind }: ChampionScope & { kind: AbilityKind },
  selection: string
) {
  const selected =
    athleteId == null
      ? undefined
      : athletes.find(
          (a) =>
            a.id === athleteId && a.project === project && (teamId == null || a.teamId === teamId)
        );
  const team = teamId ?? selected?.teamId;
  const members = athletes.filter((a) => a.project === project && a.teamId === team);
  const groups = [...new Set(members.map((a) => groupLabel(a, kind)))];
  const group = selected
    ? groupLabel(selected, kind)
    : groups.includes(selection)
      ? selection
      : groups[0];
  // 仅在同组视图用组内成员定位服务端分组。个人模式必须使用当前选中的运动员。
  const anchor = athleteId == null ? members.find((a) => groupLabel(a, kind) === group) : selected;
  return { team, selected, groups, group, anchor };
}

export function TeamChampionModel(props: ChampionScope & { kind: AbilityKind }) {
  const { project, from, to, teamName, kind, athleteId, onResultsSaved } = props;
  const [selection, setSelection] = useState('');
  const { team, selected, groups, group, anchor } = championSubject(props, selection);
  const description = [
    teamName || anchor?.team,
    selected?.name,
    selected && group,
    from === to ? from : from + ' 至 ' + to,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <ChartCard
      title={kind === 'special' ? '专项冠军模型' : '体能冠军模型'}
      description={description}
      className="physical-champion"
    >
      {!team || !anchor ? (
        <ContentState
          kind="empty"
          title={
            athleteId != null
              ? '请重新选择有所属队伍的运动员'
              : team
                ? '当前队伍暂无可对标的运动员'
                : '请先选择队伍查看冠军模型'
          }
        />
      ) : (
        <AbilityModelWorkspace
          key={[project, team, kind, athleteId ?? 'group', anchor.id, from, to].join(':')}
          athleteId={anchor.id}
          athleteName={selected?.name}
          teamName={teamName || anchor.team}
          personal={!!selected}
          teamId={team}
          from={from}
          to={to}
          kind={kind}
          onResultsSaved={onResultsSaved}
          renderTeam={(data, actions) => {
            const columns = data.comparison ?? [];
            const details = columns.map(
              ({ dimension, metric }) => data.result?.dimensions[dimension]?.metrics[metric]
            );
            const editable = columns.flatMap((item, i) =>
              data.canEditStandards && item.canSetStandard !== false && details[i]?.standard?.token
                ? [String(i)]
                : []
            );
            const toolbar = (
              <>
                {!selected && (
                  <label>
                    对比分组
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
                )}
                {data.models.length > 0 && (
                  <label>
                    冠军模型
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
                {data.canEdit && (
                  <button
                    type="button"
                    className="primary-button"
                    data-action="edit"
                    onClick={actions.configure}
                  >
                    <SlidersHorizontal size={16} aria-hidden />
                    {data.models.length ? '配置冠军指标' : '新建冠军模型'}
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
                    title="当前分组暂无冠军指标"
                    description={
                      data.canEdit
                        ? '选择已有测试或自定义指标，填写冠军标准后即可对比。'
                        : undefined
                    }
                  />
                </>
              );
            return (
              <>
                <PhysicalChampionOverview
                  key={data.selectedId}
                  comparisonLabel={selected?.name ?? '同组平均'}
                  personal={!!selected}
                  canEdit={editable.length > 0}
                  toolbarContent={toolbar}
                  resultAction={
                    selected &&
                    data.canEdit &&
                    data.result && (
                      <button
                        type="button"
                        className="primary-button"
                        data-action="edit"
                        onClick={actions.enterResults}
                      >
                        <ClipboardPenLine size={16} aria-hidden />
                        录入个人成绩
                      </button>
                    )
                  }
                  editableKeys={editable}
                  onEditingChange={actions.setEditing}
                  onSave={async (changes) => {
                    const values = new Map<string, AbilityStandardChange>();
                    for (const { key, value } of changes) {
                      const index = Number(key);
                      const ref = details[index]?.standard;
                      if (!ref?.token) throw new Error('指标已变更，请重新选择模型。');
                      const { dimension, metric } = columns[index];
                      const previous = values.get(ref.token);
                      if (previous && previous.value !== value)
                        throw new Error(
                          columns[index].label + '重复使用了同一测试，请填写相同的标准。'
                        );
                      values.set(ref.token, {
                        dimension,
                        metric,
                        token: ref.token,
                        expectedRevision: ref.revision ?? 0,
                        value,
                      });
                    }
                    await actions.saveStandards([...values.values()]);
                  }}
                  group={{
                    references: [],
                    modelDimensions: columns.map((item, i) => ({
                      id: null,
                      revision: 0,
                      key: String(i),
                      label: metricLabel(item.label, details[i]?.side ?? 'center'),
                      unit: item.unit,
                      value: item.standard,
                      estimated:
                        details[i]?.standard?.label === '手填参考' &&
                        details[i]?.standard?.source !== '本队模型',
                    })),
                    team: columns.map((item, i) => ({
                      key: String(i),
                      value: item.average,
                      achievedPercent: item.percent,
                      sampleCount: item.sampleCount,
                      direction: item.direction,
                      issue:
                        details[i]?.standard?.unsupported ||
                        (item.canSetStandard === false && data.canEditStandards
                          ? '请在配置中核对指标口径'
                          : undefined),
                      sourceLabel:
                        item.standard == null
                          ? undefined
                          : details[i]?.standard?.source === '本队模型'
                            ? '本队标准'
                            : details[i]?.standard?.label,
                    })),
                  }}
                />
                {columns.some((c) => c.mixed) && (
                  <p className="physical-champion-note">组内标准不同的指标仅显示实测均值。</p>
                )}
              </>
            );
          }}
        />
      )}
    </ChartCard>
  );
}
