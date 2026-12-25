import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { applyForm, PlanFormPicker } from './PlanFormPicker';
import type { PlanLibrary, TeamPlanSession } from '../../shared/team-plan';
import {
  newWeekSession,
  planWeekRpeOptions,
  planWeekSlotLabel,
  type PlanWeekPeriod,
  type PlanWeekSlot,
} from '../../shared/team-plan-week';
import { TemplatePreviewDialog } from '../components/TemplatePreviewDialog';
import { PlanSession } from './PlanSession';

type Props = {
  library?: PlanLibrary;
  teamId?: number;
  project?: string;
  onLibrary?: (library: PlanLibrary) => void;
  title: string;
  date: string;
  period: PlanWeekPeriod;
  sessions: TeamPlanSession[];
  status?: PlanWeekSlot;
  onClose: () => void;
  onSave?: (sessions: TeamPlanSession[], status?: 'rest') => void;
};

export function WeekPlanSessionDetails({ session }: { session: TeamPlanSession }) {
  return (
    <article className="week-plan-lesson">
      <PlanSession session={session} />
    </article>
  );
}

export function SpecialWeekPlanSlotDialog({
  title,
  library,
  teamId,
  project,
  onLibrary,
  date,
  period,
  sessions,
  status,
  onClose,
  onSave,
}: Props) {
  const intensityHelpId = useId();
  function fresh() {
    return applyForm(
      newWeekSession(crypto.randomUUID(), date, period),
      library?.forms.find((f) => f.isDefault && f.session.category === 'special')
    );
  }
  const initialMode = status === 'rest' ? 'rest' : 'training';
  const [initial] = useState(() =>
    onSave && initialMode === 'training' && !sessions.length ? [fresh()] : sessions
  );
  const [draft, setDraft] = useState(initial);
  const [mode, setMode] = useState<'training' | 'blank' | 'rest'>(initialMode);

  function add() {
    setDraft((items) => [...items, fresh()]);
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
          <p>{planWeekSlotLabel(status)}</p>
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
            onSave(mode === 'training' ? draft : [], mode === 'rest' ? mode : undefined);
          }}
        >
          <label>
            时段安排
            <select
              value={mode}
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'training' && !draft.length) add();
                if (value === 'training' || value === 'blank' || value === 'rest') setMode(value);
              }}
            >
              <option value="blank">未安排</option>
              <option value="training">有训练</option>
              <option value="rest">休息</option>
            </select>
          </label>
          {mode === 'training' && (
            <p id={intensityHelpId} className="week-plan-muted">
              RPE 是预计的主观用力程度。想象运动员做完这项训练会觉得多吃力：1 很轻松，5–6 中等，10
              最大用力。
            </p>
          )}
          {mode === 'training' &&
            draft.map((item, index) => {
              const hasLegacyIntensity =
                item.intensity &&
                !planWeekRpeOptions.some((option) => option.value === item.intensity);
              return (
                <fieldset key={item.id} className="week-plan-lesson">
                  {draft.length > 1 && <legend>训练项目 {index + 1}</legend>}
                  <label>
                    训练类型
                    <select
                      value={item.category}
                      onChange={(event) => {
                        const category = event.target.value as TeamPlanSession['category'];
                        const next = library?.forms.find(
                          (f) => f.isDefault && f.session.category === category
                        );
                        if (
                          next &&
                          (!item.content ||
                            window.confirm('套用该类型的小队默认表单并替换当前训练内容？'))
                        )
                          setDraft((old) =>
                            old.map((s) => (s.id === item.id ? applyForm(s, next) : s))
                          );
                        else
                          update(item.id, {
                            category,
                            activityCode: undefined,
                            intensitySystem: undefined,
                          });
                      }}
                    >
                      <option value="special">专项</option>
                      <option value="physical">体能</option>
                      <option value="recovery">恢复</option>
                    </select>
                  </label>
                  {library && teamId && project && onLibrary && (
                    <PlanFormPicker
                      key={item.category}
                      {...{ library, item, teamId, project, onLibrary }}
                      replace={(next) =>
                        setDraft((old) => old.map((s) => (s.id === item.id ? next : s)))
                      }
                    />
                  )}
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
                  {item.items?.map((part, i) => (
                    <div key={part.id}>
                      <div className="week-plan-fields">
                        <label>
                          子项名称
                          <input
                            required
                            pattern=".*\S.*"
                            maxLength={200}
                            value={part.title}
                            onChange={(event) =>
                              update(item.id, {
                                items: item.items?.map((p, j) =>
                                  i === j ? { ...p, title: event.target.value } : p
                                ),
                              })
                            }
                          />
                        </label>
                        <label>
                          训练参数
                          <textarea
                            rows={2}
                            maxLength={2000}
                            value={part.description}
                            placeholder="例如 5组 × 5次 × 100kg"
                            onChange={(event) =>
                              update(item.id, {
                                items: item.items?.map((p, j) =>
                                  i === j ? { ...p, description: event.target.value } : p
                                ),
                              })
                            }
                          />
                        </label>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() =>
                            update(item.id, { items: item.items?.filter((_, j) => j !== i) })
                          }
                        >
                          <Trash2 size={16} aria-hidden />
                          删除子项
                        </button>
                      </div>
                      {(part.fields ?? []).map((f, k) => {
                        function patch(field: Partial<typeof f> | null) {
                          update(item.id, {
                            items: item.items?.map((p) =>
                              p !== part
                                ? p
                                : {
                                    ...part,
                                    fields: part.fields?.flatMap((v, j) =>
                                      k !== j ? [v] : field ? [{ ...v, ...field }] : []
                                    ),
                                  }
                            ),
                          });
                        }
                        return (
                          <div className="plan-parameter" key={k}>
                            <input
                              required
                              aria-label="指标"
                              placeholder="指标"
                              maxLength={80}
                              value={f.name}
                              onChange={(e) => patch({ name: e.target.value })}
                            />
                            <input
                              aria-label="数值"
                              placeholder="数值"
                              maxLength={100}
                              value={f.value}
                              onChange={(e) => patch({ value: e.target.value })}
                            />
                            <input
                              aria-label="单位"
                              placeholder="单位"
                              maxLength={40}
                              value={f.unit}
                              onChange={(e) => patch({ unit: e.target.value })}
                            />
                            <label>
                              <input
                                type="checkbox"
                                checked={f.target}
                                onChange={(e) => patch({ target: e.target.checked })}
                              />
                              计划
                            </label>
                            <label>
                              <input
                                type="checkbox"
                                checked={f.actual}
                                onChange={(e) => patch({ actual: e.target.checked })}
                              />
                              成绩
                            </label>
                            <button
                              type="button"
                              className="secondary-button"
                              aria-label="删除指标"
                              onClick={() => patch(null)}
                            >
                              ×
                            </button>
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() =>
                          update(item.id, {
                            items: item.items?.map((p) =>
                              p !== part
                                ? p
                                : {
                                    ...part,
                                    fields: [
                                      ...(part.fields ?? []),
                                      { name: '', unit: '', value: '', target: true, actual: true },
                                    ],
                                  }
                            ),
                          })
                        }
                      >
                        添加指标
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={(item.items?.length ?? 0) >= 50}
                    onClick={() =>
                      update(item.id, {
                        items: [
                          ...(item.items ?? []),
                          { id: crypto.randomUUID(), title: '', description: '' },
                        ],
                      })
                    }
                  >
                    <Plus size={16} aria-hidden />
                    添加子项
                  </button>
                  <div className="week-plan-fields">
                    <label>
                      计划距离（公里，选填）
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        step="any"
                        value={item.distanceKm ?? ''}
                        onChange={(e) =>
                          update(item.id, {
                            distanceKm: e.target.value === '' ? null : e.target.valueAsNumber,
                          })
                        }
                      />
                    </label>
                    <label>
                      计划时长（分钟，选填）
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
                      计划强度（RPE 1–10，选填）
                      <select
                        aria-describedby={intensityHelpId}
                        value={item.intensity}
                        onChange={(event) =>
                          update(item.id, {
                            intensity: event.target.value,
                            intensitySystem: undefined,
                          })
                        }
                      >
                        <option value="">请选择强度</option>
                        {hasLegacyIntensity && (
                          <option value={item.intensity} disabled>
                            原记录 · {item.intensity}
                          </option>
                        )}
                        {planWeekRpeOptions.map(({ value, label }) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <button
                    data-action="danger"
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
              <button data-action="edit" type="button" className="secondary-button" onClick={add}>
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
