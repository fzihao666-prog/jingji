import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api';
import { ChartCard, ContentState, PageContainer, PageHeader } from '../components/PageLayout';
import { PhysiologyBiochemistryHeatmap, PhysiologyBiochemistryWaveforms } from '../components/TrainingAnalysisCharts';
import type { Athlete, OverviewPayload, Project, User } from '../types';
import { addDays } from '../utils';
import { projectLabel } from '../../shared/projects';
import { AthleteBiochemistryModule } from './AthleteBiochemistryModule';
import './SpecialTrainingPage.css';

type Props = {
  filters?: ReactNode;
  project: Project;
  from: string;
  to: string;
  teamId: number | null;
  athletes: Athlete[];
  user: User;
};

export function PhysiologyBiochemistryPage({ filters, project, from, to, teamId, athletes, user }: Props) {
  const [heatmap, setHeatmap] = useState<OverviewPayload['physiologyHeatmap'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [selectedAthleteId, setSelectedAthleteId] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.overview(from, to, null, project, teamId).then(
      (result) => {
        if (active) setHeatmap(result.overview.physiologyHeatmap);
      },
      (cause) => {
        if (active) {
          setHeatmap(null);
          setError(cause instanceof Error ? cause.message : '生理生化数据读取失败。');
        }
      },
    ).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [from, to, project, teamId, revision]);

  const visibleAthletes = useMemo(
    () => (user.role === 'ATL' && user.athleteId
      ? athletes.filter((athlete) => athlete.id === user.athleteId)
      : athletes),
    [athletes, user.role, user.athleteId],
  );

  useEffect(() => {
    setSelectedAthleteId((current) =>
      visibleAthletes.length
        ? visibleAthletes.some((athlete) => athlete.id === current)
          ? current
          : visibleAthletes[0].id
        : null,
    );
  }, [visibleAthletes]);

  const dates = useMemo(() => {
    const result: string[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) result.push(date);
    return result;
  }, [from, to]);

  const canEdit = user.role !== 'OBS' && (user.role !== 'ATL' || selectedAthleteId === user.athleteId);

  return (
    <PageContainer className="professional-overview training-dashboard-page">
      <PageHeader
        variant="dashboard"
        className="overview-page-heading"
        title="生理生化"
        filters={filters}
      />
      <section className="training-dashboard-grid" aria-label="生理生化数据展示区域">
        <ChartCard
          title="生理生化团队状态"
          description={`${projectLabel(project)} · 当前组织范围 · ${from} 至 ${to}`}
          className="dashboard-span-12"
        >
          {loading && <p role="status">正在读取生理生化数据…</p>}
          {error && <div role="alert">{error}{' '}
            <button type="button" className="secondary-button" onClick={() => setRevision((value) => value + 1)}>重试</button>
          </div>}
          {!loading && !error && (
            <>
              <article className="training-analytics-chart physiology-heatmap-card physiology-waveform-panel">
                <header>
                  <div><h3>最近两次测试个人值</h3></div>
                  <small>按运动员对比 · 团队平均值</small>
                </header>
                <PhysiologyBiochemistryWaveforms data={heatmap ?? { metrics: [] }} />
              </article>
              <article className="training-analytics-chart physiology-heatmap-card physiology-daily-status-panel">
                <header>
                  <div><h3>每日状态分布</h3></div>
                  <small>团队正常、波动、关注与异常人数</small>
                </header>
                <PhysiologyBiochemistryHeatmap data={heatmap ?? { metrics: [] }} dates={dates} />
              </article>
            </>
          )}
        </ChartCard>
        {user.role !== 'OBS' && (
          <div className="dashboard-span-12">
            {visibleAthletes.length ? (
              <>
                <div className="biochemistry-toolbar biochemistry-filters" style={{ marginBottom: 12 }}>
                  <label htmlFor="physiology-athlete-select">运动员
                    <select
                      id="physiology-athlete-select"
                      style={{ minHeight: 36, padding: '5px 8px', borderRadius: 8, border: '1px solid var(--muted)', background: 'var(--paper)', color: 'var(--ink)', font: 'inherit' }}
                      value={selectedAthleteId ?? ''}
                      onChange={(event) => setSelectedAthleteId(Number(event.target.value))}
                    >
                      {visibleAthletes.map((athlete) => (
                        <option key={athlete.id} value={athlete.id}>
                          {athlete.name}{athlete.team ? ` · ${athlete.team}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {selectedAthleteId !== null && (
                  <AthleteBiochemistryModule
                    key={selectedAthleteId}
                    athleteId={selectedAthleteId}
                    canEdit={canEdit}
                  />
                )}
              </>
            ) : (
              <ContentState kind="empty" title="暂无运动员" description="当前范围内没有可查看的运动员。" />
            )}
          </div>
        )}
      </section>
    </PageContainer>
  );
}
