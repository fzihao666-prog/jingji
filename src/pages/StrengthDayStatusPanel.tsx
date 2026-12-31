import { useEffect, useRef, useState } from 'react';
import { STRENGTH_DAY_STATUSES, strengthDayStatusLabel, type StrengthDayStatusValue, type StrengthDayStatus } from '../../shared/strength-day-status';
import { api } from '../api';
import { ChartCard } from '../components/PageLayout';
import type { Project } from '../types';
import { withActual } from './StrengthDayPlanTable';
import type { StrengthActualSet, StrengthCompletionStatus, StrengthDayPlan, StrengthPlannedAction } from '../../shared/strength-day-plan';
import { StrengthDayPlanDialog } from './StrengthDayPlanDialog';
import { hasRecordedActual, StrengthDayActualDialog } from './StrengthDayActualDialog';

export function useStrengthDayStatuses(athleteId: number | null, project: Project, from: string, to: string) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; days?: StrengthDayStatus[]; error?: string }>();
  const key = JSON.stringify([athleteId, project, from, to]);
  useEffect(() => {
    if (athleteId === null) return;
    const controller = new AbortController();
    api.strengthDayStatuses(athleteId, project, from, to, controller.signal)
      .then(({ days }) => {
        if (!controller.signal.aborted) setResult({ key, days });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ key, error: error instanceof Error ? error.message : '当日训练情况读取失败。' });
      });
    return () => controller.abort();
  }, [athleteId, project, from, to, key, revision]);
  return {
    result: result?.key === key ? result : undefined,
    refresh: () => setRevision((value) => value + 1),
  };
}

export function StrengthDayStatusPanel({
  athleteId, name, project, date, dateLabel, canEdit, days, loadError, refresh, title, canEditStatus, showPlanMessage, revision = 0,
}: {
  athleteId: number;
  name: string;
  title?: string;
  canEditStatus: boolean;
  project: Project;
  date: string;
  dateLabel: string;
  canEdit: boolean;
  days?: StrengthDayStatus[];
  loadError?: string;
  refresh: () => void;
  revision?: number;
  showPlanMessage: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [plan, setPlan] = useState<StrengthDayPlan>();
  const [planError, setPlanError] = useState('');
  const [planRevision, setPlanRevision] = useState(0);
  const [editingPlan, setEditingPlan] = useState<StrengthDayPlan | null>(null);
  const [recordingActual, setRecordingActual] = useState<StrengthDayPlan | null>(null);
  const planCheck = useRef<AbortController | null>(null);
  const status = strengthDayStatusLabel(days?.find((day) => day.date === date)?.status);
  useEffect(() => () => planCheck.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    api.strengthDayPlan(athleteId, project, date, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setPlan(data);
          setPlanError('');
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setPlanError(error instanceof Error ? error.message : '每日训练计划读取失败。');
      });
    return () => controller.abort();
  }, [athleteId, project, date, planRevision, revision]);

  async function openPlan() {
    if (saving) {
      showPlanMessage('训练状态正在保存，请稍后再试。');
      return;
    }
    planCheck.current?.abort();
    const controller = new AbortController();
    planCheck.current = controller;
    try {
      const { days: currentDays } = await api.strengthDayStatuses(athleteId, project, date, date, controller.signal);
      if (controller.signal.aborted) return;
      const currentStatus = strengthDayStatusLabel(currentDays.find((day) => day.date === date)?.status);
      if (currentStatus !== '在训') {
        showPlanMessage(`当日训练状态为「${currentStatus}」。添加计划前请先调整为「在训」。`);
        return;
      }
      if (!canEdit) {
        showPlanMessage('当前账号没有添加训练计划的权限。');
        return;
      }
      const currentPlan = await api.strengthDayPlan(athleteId, project, date, controller.signal);
      if (!controller.signal.aborted) setEditingPlan(currentPlan);
    } catch (error) {
      if (!controller.signal.aborted) {
        showPlanMessage(error instanceof Error ? error.message : '无法核对当日训练状态和计划，请重试。');
      }
    }
  }

  async function savePlan(actions: StrengthPlannedAction[], plannedDurationMin: number | null) {
    if (!editingPlan) return;
    try {
      const saved = await api.saveStrengthDayPlan(athleteId, project, date, { actions, plannedDurationMin, version: editingPlan.version });
      setPlan(saved);
      refresh();
    } catch (error) {
      setPlanRevision((value) => value + 1);
      throw error;
    }
  }

  async function changeStatus(nextStatus: StrengthDayStatusValue) {
    planCheck.current?.abort();
    setSaving(true);
    setSaveError('');
    try {
      await api.saveStrengthDayStatus(athleteId, project, { date, status: nextStatus });
      refresh();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : '保存训练情况失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  async function saveActual(sets: StrengthActualSet[], actualDurationMin: number | null, completion: StrengthCompletionStatus, note: string) {
    if (!recordingActual) return;
    try {
      const saved = await api.saveStrengthDayActual(athleteId, project, date, recordingActual.version, sets, actualDurationMin, completion, note);
      setPlan(saved);
      refresh();
    } catch (error) {
      setPlanRevision((value) => value + 1);
      throw error;
    }
  }

  const durationHint = plan?.plannedDurationMin == null ? '' : `计划 ${plan.plannedDurationMin} 分钟`;
  const actualDurationHint = plan?.actualDurationMin == null ? '' : `完工 ${plan.actualDurationMin} 分钟`;
  const hint = status === '在训' ? plan?.actions.length ? `在训，已保存每日训练计划。${durationHint ? ` ${durationHint}` : ''}${actualDurationHint ? ` · ${actualDurationHint}` : ''}` : '在训，请添加训练计划。'
    : `${status}，无需添加训练计划。`;
  return (
    <ChartCard title={title ?? '当日训练'} description={<>
      <span className="strength-training-period">{dateLabel}</span>{!title && ` · ${name}`}
    </>} className="strength-day-status" variant="compact"
      actions={(
        <>
          <button type="button" className="primary-button" data-action="edit" onClick={openPlan}>添加计划</button>
          {canEdit && status === '在训' && plan && !planError && plan.actions.length > 0 && (
            <>
              <button data-action="edit" type="button" className="secondary-button" onClick={() => setEditingPlan(plan)}>编辑计划</button>
              <button type="button" className="primary-button" data-action="edit" onClick={() => setRecordingActual(plan)}>记录实际完成</button>
            </>
          )}
        </>
      )}>
      {loadError ? (
        <div role="alert">
          <p>{loadError}</p>
          <button type="button" className="secondary-button" onClick={refresh}>重试</button>
        </div>
      ) : <>
        <div className="strength-day-status-line">
        {canEditStatus && (
          <label className="strength-day-status-field">
            <span>训练状态</span>
            <select aria-label="训练状态" value={status} disabled={saving || !days}
              onChange={(event) => {
                const nextStatus = STRENGTH_DAY_STATUSES.find(option => option === event.target.value);
                if (nextStatus) void changeStatus(nextStatus);
              }}>
              {STRENGTH_DAY_STATUSES.map(option => <option key={option}>{option}</option>)}
            </select>
          </label>
        )}
        <p role="status">{saving ? '正在保存训练情况…' : days ? hint : '正在读取训练情况…'}</p>
        </div>
        {saveError && <p role="alert">{saveError}</p>}
      </>}
      {planError ? (
        <div role="alert">
          <p>{planError}</p>
          <button type="button" className="secondary-button"
            onClick={() => setPlanRevision((value) => value + 1)}>重试读取计划</button>
        </div>
      ) : !plan && <p role="status">正在读取每日训练计划…</p>}
      {editingPlan && <StrengthDayPlanDialog name={name} date={date} actions={editingPlan.actions} plannedDurationMin={editingPlan.plannedDurationMin}
        onSave={savePlan} onClose={() => setEditingPlan(null)} />}
      {recordingActual && <StrengthDayActualDialog name={name} date={date} actions={withActual(recordingActual)}
        completionStatus={recordingActual.completionStatus} actualNote={recordingActual.actualNote}
        actualDurationMin={recordingActual.actualDurationMin} readOnly={hasRecordedActual(recordingActual)}
        onSave={saveActual} onClose={() => setRecordingActual(null)} />}
    </ChartCard>
  );
}

