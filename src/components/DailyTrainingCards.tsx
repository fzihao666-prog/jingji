import { useEffect, useState } from 'react';
import type { DailyTrainingData, DailyTrainingRecord } from '../../shared/daily-training';
import { api } from '../api';
import type { Project } from '../types';
import { dailyTrainingNumber } from './daily-training-chart';
import { ChartCard, ContentState } from './PageLayout';

type Scope = { project: Project; teamId: number | null; from: string; to: string };

export function useDailyTraining({ project, teamId, from, to }: Scope, athleteId?: number) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: DailyTrainingData; error?: string }>();
  const key = JSON.stringify([project, teamId, from, to, athleteId, retry]);
  useEffect(() => {
    if (teamId === null) return;
    const controller = new AbortController();
    void api
      .dailyTraining(project, teamId, from, to, athleteId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({ key, error: error instanceof Error ? error.message : '每日训练读取失败。' });
      });
    return () => controller.abort();
  }, [project, teamId, from, to, athleteId, key]);
  return {
    result: result?.key === key ? result : undefined,
    retry: () => setRetry((count) => count + 1),
  };
}

function TrainingState({ error, retry }: { error?: string; retry: () => void }) {
  return error ? (
    <ContentState
      kind="error"
      title="每日训练加载失败"
      description={error}
      action={
        <button type="button" className="secondary-button" onClick={retry}>
          重试
        </button>
      }
    />
  ) : (
    <div role="status">
      <ContentState kind="loading" title="正在读取每日训练" />
    </div>
  );
}

function TrainingRecords({ rows }: { rows: DailyTrainingRecord[] }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <caption>每日训练记录</caption>
        <thead>
          <tr>
            {[
              '日期',
              '训练项目',
              '强度',
              '每组次数',
              '组数',
              '时长（分钟）',
              '距离（km）',
              'RPE',
              'PRE',
            ].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.id}:${row.setGroupId ?? ''}`}>
              <td>
                <time dateTime={row.date}>{row.date}</time>
              </td>
              <td>{row.projectName}</td>
              <td>{dailyTrainingNumber(row.intensity, row.intensityUnit ?? '')}</td>
              <td>{dailyTrainingNumber(row.repetitions)}</td>
              <td>{dailyTrainingNumber(row.sets)}</td>
              <td>{dailyTrainingNumber(row.durationMin)}</td>
              <td>{dailyTrainingNumber(row.distanceKm)}</td>
              <td>{dailyTrainingNumber(row.rpe)}</td>
              <td>{dailyTrainingNumber(row.pre)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TeamAthleteRecords({ scope, athleteId }: { scope: Scope; athleteId: number }) {
  const { result, retry } = useDailyTraining(scope, athleteId);
  if (!result?.data) return <TrainingState error={result?.error} retry={retry} />;
  if (!result.data.rows.length)
    return <ContentState kind="empty" title="该运动员在所选日期内暂无每日训练记录" />;
  return (
    <>
      {result.data.truncated && <p>明细仅显示最近 1,000 条，可缩短日期范围。</p>}
      <TrainingRecords rows={result.data.rows} />
    </>
  );
}

export function DailyTrainingTeamCard({
  athleteId,
  visibleAthletes,
  ...scope
}: Scope & {
  athleteId: number | null;
  visibleAthletes: { id: number }[];
}) {
  const { result, retry } = useDailyTraining(scope);
  const visibleIds = new Set(visibleAthletes.map((athlete) => athlete.id));
  const athletes = result?.data?.athletes.filter((athlete) => visibleIds.has(athlete.id)) ?? [];
  return (
    <ChartCard title="队伍每日训练" description="按队员汇总所选日期内已导入的训练记录。">
      {scope.teamId === null ? (
        <ContentState kind="empty" title="请在页面上方选择队伍" />
      ) : athleteId !== null ? (
        <TeamAthleteRecords scope={scope} athleteId={athleteId} />
      ) : !result?.data ? (
        <TrainingState error={result?.error} retry={retry} />
      ) : !athletes.length ? (
        <ContentState kind="empty" title="所选队伍暂无可查看的运动员" />
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <caption>队员训练汇总</caption>
              <thead>
                <tr>
                  {['运动员', '训练天数', '已记录时长（分钟）', '最近训练日'].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {athletes.map((athlete) => (
                  <tr key={athlete.id}>
                    <th scope="row">{athlete.name}</th>
                    <td>{dailyTrainingNumber(athlete.trainingDays)}</td>
                    <td>{dailyTrainingNumber(athlete.durationMin)}</td>
                    <td>{athlete.latestDate ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </ChartCard>
  );
}
