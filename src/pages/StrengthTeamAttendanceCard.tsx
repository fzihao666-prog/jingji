import { useRef, useState } from 'react';
import type { StrengthTeamAttendance } from '../../shared/strength-day-status';
import { api } from '../api';
import { AppCard } from '../components/PageLayout';
import type { Project } from '../types';
import { formatNumber } from '../utils';
import { strengthOverviewPeriodLabel, type StrengthOverviewPeriod } from './StrengthOverviewCalendar';

export function StrengthTeamAttendanceCard({ project, teamId, teamName, period, from, to, attendance, loadError }: {
  project: Project;
  teamId: number | null;
  teamName?: string;
  period: StrengthOverviewPeriod;
  from: string;
  to: string;
  attendance: StrengthTeamAttendance | null | undefined;
  loadError: string;
}) {
  const heading = useRef<HTMLSpanElement>(null);
  const [saved, setSaved] = useState<StrengthTeamAttendance['baseline']>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const baseline = attendance?.baseline ?? saved;
  const title = teamName ? `${teamName} ${strengthOverviewPeriodLabel[period]}参训情况` : '参训情况';

  async function setBaseline() {
    if (teamId === null || saving ||
      !window.confirm('将当前在队名单设为固定应参训基准？后续队员加入或离队都不会改变基准。')) return;
    setSaving(true);
    setSaveError('');
    try {
      const result = await api.setStrengthAttendanceBaseline(project, teamId, from, to);
      setSaved(result.attendance.baseline);
      heading.current?.focus();
    } catch (failure: unknown) {
      setSaveError(failure instanceof Error ? failure.message : '设置应参训基准失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppCard variant="compact" className="training-dashboard-metric strength-team-attendance">
      <span ref={heading} tabIndex={-1} className="strength-metric-heading">{title}</span>
      {baseline ? (
        <div className="strength-team-attendance-breakdown">
          <div className="strength-team-attendance-ring" style={{
            backgroundImage: `conic-gradient(var(--teal) ${baseline.expected ? baseline.planned / baseline.expected * 100 : 0}%, var(--line) 0)`,
          }}>
            <div className="strength-team-attendance-count">
              <strong>{baseline.expected}</strong>
              <span>应参训人数</span>
            </div>
          </div>
          <ul>
            <li className="strength-team-attendance-planned">
              已制定训练计划 {baseline.planned} 人{baseline.expected > 0 && ` · ${formatNumber(baseline.planned / baseline.expected * 100, 1)}%`}
            </li>
            <li>
              尚未制定训练计划 {baseline.expected - baseline.planned} 人{baseline.expected > 0 && ` · ${formatNumber((baseline.expected - baseline.planned) / baseline.expected * 100, 1)}%`}
            </li>
          </ul>
        </div>
      ) : (
        <>
          <em role="status">{
            teamId === null ? '请先选择队伍' :
            loadError ? '参训情况读取失败' :
            attendance === undefined ? '正在读取参训情况…' :
            attendance === null ? '暂无队伍参训数据' :
            '尚未设置应参训基准'
          }</em>
          {attendance?.canSetBaseline && (
            <button type="button" className="primary-button" aria-disabled={saving} onClick={setBaseline}>
              {saving ? '正在设置…' : '设置应参训基准'}
            </button>
          )}
          {saveError && <p role="alert">{saveError}</p>}
        </>
      )}
    </AppCard>
  );
}
