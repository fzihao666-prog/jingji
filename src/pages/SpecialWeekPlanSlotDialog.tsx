import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  ACTIVITY_LABELS,
  activityMetricFields,
  allowedIntensitySystems,
  projectRules,
} from '../../shared/sport-rules';
import { INTENSITY_ZONE_SYSTEMS } from '../../shared/training-intensity';
import type { TeamPlanSession } from '../../shared/team-plan';
import {
  newWeekSession,
  planWeekSlotLabels,
  type PlanWeekPeriod,
  type PlanWeekSlot,
} from '../../shared/team-plan-week';
import { TemplatePreviewDialog } from '../components/TemplatePreviewDialog';

const categories = { special: '专项', physical: '体能', recovery: '恢复' } as const;
const commonMetrics = [
  { field: 'durationMin', label: '时长（分钟）' },
  { field: 'distanceKm', label: '距离（公里）' },
  { field: 'sets', label: '组数' },
  { field: 'reps', label: '次数' },
  { field: 'load', label: '负荷' },
] as const;

type Props = {
  project: string;
  title: string;
  date: string;
  period: PlanWeekPeriod;
  sessions: TeamPlanSession[];
  status?: PlanWeekSlot;
  onClose: () => void;
  onSave?: (sessions: TeamPlanSession[], status?: PlanWeekSlot) => void;
};

export function WeekPlanSessionDetails({
  project,
  session,
}: {
  project: string;
  session: TeamPlanSession;
}) {
  const metrics = commonMetrics.flatMap(({ field, label }) =>
    session[field] === null ? [] : [`${label} ${session[field]}`]
  );
  for (const { key, label, unit } of activityMetricFields(project, session.activityCode ?? '')) {
    if (key !== 'averagePowerW' && session[key] != null)
      metrics.push(`${label} ${session[key]} ${unit}`);
  }
  const activity = projectRules(project)?.activities.find(
    (value) => value === session.activityCode
  );
  const details = [
    categories[session.category],
    activity && activity !== 'unknown' ? ACTIVITY_LABELS[activity] : '',
    session.intensity && `强度 ${session.intensity}`,
    ...metrics,
    session.interval && `间歇 ${session.interval}`,
  ].filter(Boolean);
  return (
    <article className="week-plan-lesson">
      <p className="week-plan-text">{session.content}</p>
      <p className="week-plan-muted">{details.join(' · ')}</p>
      {session.notes && (
        <p className="week-plan-text">
          <strong>备注</strong> {session.notes}
        </p>
      )}
      {!!session.items?.length && (
        <ul>
          {session.items.map((item) => (
            <li key={item.id} className="week-plan-text">
              {item.title}
              {item.description && ` · ${item.description}`}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export function SpecialWeekPlanSlotDialog({
  project,
  title,
  date,
  period,
  sessions,
  status,
  onClose,
  onSave,
}: Props) {
  const [initial] = useState(sessions);
  const [draft, setDraft] = useState(sessions);
  const initialMode = sessions.length ? 'training' : (status ?? 'blank');
  const [mode, setMode] = useState<'training' | 'blank' | PlanWeekSlot>(initialMode);
  const projectActivities = projectRules(project)?.activities ?? [];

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
          sessions.map((session) => (
            <WeekPlanSessionDetails key={session.id} project={project} session={session} />
          ))
        ) : (
          <p>{status ? planWeekSlotLabels[status] : '未填写'}</p>
        )
      ) : (
        <form
          className="week-plan-slot-form"
          onInvalid={(event) => {
            if (!(event.target instanceof HTMLElement)) return;
            const section = event.target.closest('details');
            if (section) section.open = true;
          }}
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
              const activity = item.activityCode || 'unknown';
              const systems = INTENSITY_ZONE_SYSTEMS.filter((system) =>
                allowedIntensitySystems(project, activity).includes(system.code)
              );
              const zones = systems.find((system) => system.code === item.intensitySystem)?.zones;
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
                  <details>
                    <summary>训练参数</summary>
                    <div className="week-plan-fields">
                      <label>
                        训练类别
                        <select
                          value={item.category}
                          onChange={(event) => {
                            const category = event.target.value;
                            if (
                              category === 'special' ||
                              category === 'physical' ||
                              category === 'recovery'
                            )
                              update(item.id, { category });
                          }}
                        >
                          {Object.entries(categories).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        训练方式
                        <select
                          value={activity}
                          onChange={(event) => {
                            const activityCode = event.target.value;
                            const compatible = activityMetricFields(project, activityCode);
                            update(item.id, {
                              activityCode,
                              rulesVersion: undefined,
                              intensitySystem: '',
                              cadenceRpm: compatible.some((field) => field.key === 'cadenceRpm')
                                ? item.cadenceRpm
                                : undefined,
                              strokeRateSpm: compatible.some(
                                (field) => field.key === 'strokeRateSpm'
                              )
                                ? item.strokeRateSpm
                                : undefined,
                            });
                          }}
                        >
                          {projectActivities.map((value) => (
                            <option key={value} value={value}>
                              {ACTIVITY_LABELS[value]}
                            </option>
                          ))}
                        </select>
                      </label>
                      {!!systems.length && (
                        <label>
                          强度体系
                          <select
                            value={item.intensitySystem ?? ''}
                            onChange={(event) =>
                              update(item.id, {
                                intensitySystem: event.target.value,
                                intensity: '',
                                rulesVersion: undefined,
                              })
                            }
                          >
                            <option value="">自定义</option>
                            {systems.map((system) => (
                              <option key={system.code} value={system.code}>
                                {system.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {zones ? (
                        <label>
                          强度分区
                          <select
                            value={item.intensity}
                            onChange={(event) => update(item.id, { intensity: event.target.value })}
                          >
                            <option value="">未填写</option>
                            {zones.map((zone) => (
                              <option key={zone}>{zone}</option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <label>
                          强度
                          <input
                            maxLength={200}
                            value={item.intensity}
                            onChange={(event) => update(item.id, { intensity: event.target.value })}
                          />
                        </label>
                      )}
                      {[
                        ...commonMetrics,
                        ...activityMetricFields(project, activity).flatMap(
                          ({ key, label, unit }) =>
                            key === 'averagePowerW'
                              ? []
                              : [{ field: key, label: `${label}（${unit}）` }]
                        ),
                      ].map(({ field, label }) => (
                        <label key={field}>
                          {label}
                          <input
                            type="number"
                            min={0}
                            max={100000}
                            step="any"
                            value={item[field] ?? ''}
                            onChange={(event) =>
                              update(item.id, {
                                [field]:
                                  event.target.value === '' ? null : event.target.valueAsNumber,
                              })
                            }
                          />
                        </label>
                      ))}
                      <label>
                        间歇
                        <input
                          maxLength={200}
                          value={item.interval ?? ''}
                          onChange={(event) => update(item.id, { interval: event.target.value })}
                        />
                      </label>
                    </div>
                  </details>
                  <label>
                    备注
                    <textarea
                      rows={2}
                      maxLength={4000}
                      value={item.notes}
                      onChange={(event) => update(item.id, { notes: event.target.value })}
                    />
                  </label>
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
