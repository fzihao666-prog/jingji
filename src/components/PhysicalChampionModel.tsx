import { useEffect, useId, useState } from 'react';
import type { PhysicalChampionPayload } from '../../shared/physical-champion';
import { projectLabel } from '../../shared/projects';
import type { TestTemplateMetric } from '../../shared/test-template';
import { api } from '../api';
import type { Athlete, Project } from '../types';
import { ChartCard, ContentState } from './PageLayout';
import { Upload } from 'lucide-react';
import './PhysicalChampionModel.css';
import { PhysicalChampionOverview } from './PhysicalChampionOverview';
import { TeamChampionModel } from './TeamChampionModel';
import { PhysicalChampionUploadDialog } from './PhysicalChampionUploadDialog';

type Props = {
  project: Project;
  from: string;
  to: string;
  teamId?: number | null;
  teamName?: string;
  athletes: Athlete[];
  athleteId?: number | null;
  onOpenDataImport?: () => void;
  onOpenTestProjectManagement?: () => void;
};

export function PhysicalChampionModel({
  project,
  from,
  to,
  teamId = null,
  teamName,
  athletes,
  athleteId,
  onOpenDataImport,
  onOpenTestProjectManagement,
}: Props) {
  const [payload, setPayload] = useState<PhysicalChampionPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<{project: Project; teamId: number | null; team: boolean}>();
  const teamView = scope?.project === project && scope.teamId === teamId && scope.team;
  const [groupId, setGroupId] = useState('');
  const [revision, setRevision] = useState(0);
  const [availableMetrics, setAvailableMetrics] = useState<TestTemplateMetric[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const selectorId = useId();
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setPayload(null);
    api
      .physicalChampion({ project, from, to, teamId: teamId ?? undefined })
      .then((result) => {
        if (active) setPayload(result);
      })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : '冠军模型加载失败。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [project, from, to, teamId, revision]);
  useEffect(() => {
    if (!onOpenTestProjectManagement) return;
    const controller = new AbortController();
    api.testProjects(controller.signal).then(
      (directory) => {
        if (!controller.signal.aborted) {
          const metrics = [
            ...directory.metrics,
            ...directory.projects.flatMap((item) => item.fields),
          ];
          setAvailableMetrics(
            [...new Map(metrics.filter((metric) => metric.protocol).map((metric) => [metric.code, metric])).values()]
              .filter((metric) => metric.projects?.includes(project) || metric.projects?.includes('*'))
          );
        }
      },
      () => {
        if (!controller.signal.aborted) setAvailableMetrics([]);
      }
    );
    return () => controller.abort();
  }, [project, onOpenTestProjectManagement]);
  const current =
    payload?.project === project && payload.from === from && payload.to === to ? payload : null;
  const showLoading = loading || (!error && !current);
  const group = current?.groups.find((item) => item.id === groupId) ?? current?.groups[0];
  return (
    <ChartCard
      title="体能冠军模型"
      description={`${projectLabel(project)} · ${from} — ${to}`}
      className="physical-champion"
    >
      {teamId != null && athletes.length > 0 && (
        <div className="physical-champion-toolbar">
          <label>模型范围
            <select value={teamView ? 'team' : 'project'} onChange={event => {
              setScope({project,teamId,team:event.target.value === 'team'});
              if (event.target.value === 'project') setRevision(v => v+1);
            }}>
              <option value="project">项目参考分组</option>
              <option value="team">小队模型</option>
            </select>
          </label>
        </div>
      )}
      {teamView && teamId != null && athletes.length ? (
        <TeamChampionModel key={project + ':' + teamId} project={project} teamId={teamId} athletes={athletes}
          from={from} to={to} kind="fitness" athleteId={athleteId} onOpenDataImport={onOpenDataImport} />
      ) : showLoading ? (
        <ContentState kind="loading" title="正在加载冠军模型" />
      ) : error ? (
        <ContentState
          kind="error"
          title="冠军模型加载失败"
          description={error}
          action={
            <button
              className="secondary-button"
              type="button"
              onClick={() => setRevision((value) => value + 1)}
            >
              重试
            </button>
          }
        />
      ) : !group ? (
        <ContentState
          kind="empty"
          title="待配置冠军模型"
          description={current?.pendingReason || '当前项目尚未配置冠军值。'}
        />
      ) : (
        <>
          <PhysicalChampionOverview
            key={`${project}:${group.id}:${revision}`}
            group={group}
            canEdit={current?.canEdit ?? false}
            availableMetrics={availableMetrics}
            onOpenTestProjectManagement={onOpenTestProjectManagement}
            toolbarContent={
              <>
                {current && (
                  <label htmlFor={selectorId}>
                    冠军模型参考分组
                    <select
                      id={selectorId}
                      value={group.id}
                      disabled={current.groups.length <= 1}
                      onChange={(event) => setGroupId(event.target.value)}
                    >
                      {current.groups.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {onOpenDataImport && (
                  <button className="primary-button" type="button" onClick={() => setUploadOpen(true)}>
                    <Upload size={16} aria-hidden="true" />
                    批量上传体能测试
                  </button>
                )}
              </>
            }
            onAddDimension={
              current?.canEdit
                ? async (metricCode, value) => {
                    await api.addPhysicalChampionDimension({
                      project,
                      groupId: group.id,
                      metricCode,
                      value,
                      effectiveFrom: from,
                    });
                    setPayload(null);
                    setRevision((next) => next + 1);
                  }
                : undefined
            }
            onSave={async (values) => {
              await api.updatePhysicalChampionValues({
                project,
                groupId: group.id,
                effectiveFrom: from,
                values,
              });
              setPayload(null);
              setRevision((value) => value + 1);
            }}
          />
          <PhysicalChampionUploadDialog
            open={uploadOpen}
            project={project}
            defaultDate={to}
            teamId={teamId}
            teamName={teamName}
            athletes={athletes}
            group={group}
            onClose={() => setUploadOpen(false)}
            onCompleted={() => setRevision((value) => value + 1)}
          />
        </>
      )}
    </ChartCard>
  );
}
