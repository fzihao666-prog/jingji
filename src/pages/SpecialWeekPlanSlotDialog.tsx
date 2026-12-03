import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { INTENSITY_ZONE_SYSTEMS } from '../../shared/training-intensity';
import type { TeamPlanSession } from '../../shared/team-plan';
import {
  newWeekSession,
  planWeekSlotLabels,
  type PlanWeekPeriod,
  type PlanWeekSlot,
} from '../../shared/team-plan-week';
import { TemplatePreviewDialog } from '../components/TemplatePreviewDialog';

type Props = {
  title: string;
  date: string;
  period: PlanWeekPeriod;
  sessions: TeamPlanSession[];
  status?: PlanWeekSlot;
  onClose: () => void;
  onSave?: (sessions: TeamPlanSession[], status?: PlanWeekSlot) => void;
};

export function WeekPlanSessionDetails({ session }: { session: TeamPlanSession }) {
  const details = [
    session.durationMin === null ? '' : `计划 ${session.durationMin} 分钟`,
    session.intensity && `强度 ${session.intensity}`,
  ].filter(Boolean);
  return (
    <article className="week-plan-lesson">
      <p className="week-plan-text">{session.content}</p>
      {!!details.length && <p className="week-plan-muted">{details.join(' · ')}</p>}
    </article>
  );
}

export function SpecialWeekPlanSlotDialog({
  title,
  date,
  period,
  sessions,
  status,
  onClose,
  onSave,
}: Props) {
  const initialMode = status ?? 'training';
  const [initial] = useState(() =>
    onSave && initialMode === 'training' && !sessions.length
      ? [newWeekSession(crypto.randomUUID(), date, period)]
      : sessions
  );
  const [draft, setDraft] = useState(initial);
  const [mode, setMode] = useState<'training' | 'blank' | PlanWeekSlot>(initialMode);

  function add() {
    setDraft((items) => [...items, newWeekSession(crypto.randomUUID(), date, period)]);
  }

  function update(id: string, patch: Partial<TeamPlanSession>) {
    setDraft((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  return (
    <TemplatePreviewDialog
      title={title}
      busy={false}
      closeLabel={onSave ? '取消' : '关闭'}
      onClose={() => {
        if (
          !onSave ||
          (mode === initialMode && draft === initial) ||
          window.confirm('放弃本时段的修改吗？')
        )
          onClose();
      }}
    >
      {!onSave ? (
        sessions.length ? (
          sessions.map((session) => <WeekPlanSessionDetails key={session.id} session={session} />)
        ) : (
          <p>{status ? planWeekSlotLabels[status] : '未填写'}</p>
        )
      ) : (
        <form
          className="week-plan-slot-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (mode === 'training' && !draft.length) return;
            if (mode === 'training' && draft.some((item) => !item.content.trim())) {
              const invalid = [...event.currentTarget.querySelectorAll('textarea[required]')].find(
                (field) => field instanceof HTMLTextAreaElement && !field.value.trim()
              );
              if (invalid instanceof HTMLTextAreaElement) {
                invalid.setCustomValidity('请填写训练内容。');
                invalid.reportValidity();
              }
              return;
            }
            onSave(
              mode === 'training' ? draft : [],
              mode === 'rest' || mode === 'unscheduled' ? mode : undefined
            );
          }}
        >
          <label>
            时段安排
            <select
              value={mode}
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'training' && !draft.length) add();
                if (
                  value === 'training' ||
                  value === 'blank' ||
                  value === 'rest' ||
                  value === 'unscheduled'
                )
                  setMode(value);
              }}
            >
              <option value="blank">未填写</option>
              <option value="training">有训练</option>
              <option value="rest">休息</option>
              <option value="unscheduled">未安排</option>
            </select>
          </label>
          {mode === 'training' &&
            draft.map((item, index) => {
              const zones = INTENSITY_ZONE_SYSTEMS.find(
                (system) => system.code === item.intensitySystem
              )?.zones;
              return (
                <fieldset key={item.id} className="week-plan-lesson">
                  <legend>训练项目 {index + 1}</legend>
                  <label>
                    训练内容
                    <textarea
                      required
                      rows={3}
                      maxLength={4000}
                      value={item.content}
                      onChange={(event) => {
                        event.currentTarget.setCustomValidity('');
                        update(item.id, { content: event.target.value });
                      }}
                    />
                  </label>
                  <div className="week-plan-fields">
                    <label>
                      计划时长（分钟）
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        step="any"
                        value={item.durationMin ?? ''}
                        onChange={(event) =>
                          update(item.id, {
                            durationMin:
                              event.target.value === '' ? null : event.target.valueAsNumber,
                          })
                        }
                      />
                    </label>
                    <label>
                      强度
                      {zones ? (
                        <select
                          value={item.intensity}
                          onChange={(event) => update(item.id, { intensity: event.target.value })}
                        >
                          <option value="">未填写</option>
                          {zones.map((zone) => (
                            <option key={zone}>{zone}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          maxLength={200}
                          value={item.intensity}
                          onChange={(event) => update(item.id, { intensity: event.target.value })}
                        />
                      )}
                    </label>
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    aria-label={`删除训练项目 ${index + 1}`}
                    onClick={() => {
                      setDraft((items) => items.filter((other) => other.id !== item.id));
                      if (draft.length === 1) setMode('blank');
                    }}
                  >
                    <Trash2 size={16} aria-hidden />
                    删除
                  </button>
                </fieldset>
              );
            })}
          <div className="week-plan-actions">
            {mode === 'training' && (
              <button type="button" className="secondary-button" onClick={add}>
                <Plus size={16} aria-hidden />
                添加训练项目
              </button>
            )}
            <button type="submit" className="primary-button">
              完成
            </button>
          </div>
        </form>
      )}
    </TemplatePreviewDialog>
  );
}
