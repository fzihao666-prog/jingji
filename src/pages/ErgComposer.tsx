import { useState } from 'react';
import { ergPlan } from '../../shared/erg-plan';
import { normalizeErgTime, parseErgTime } from '../../shared/erg-tests';
import type { TeamPlanItem, TeamPlanSession } from '../../shared/team-plan';
import { metricsFor } from './plan-presets';
import './ErgComposer.css';

export function clockText(value: number | null, digits = 0) {
  if (value == null || !Number.isFinite(value)) return '—';
  const ticks = Math.round(value * 10 ** digits);
  return (
    Math.floor(ticks / (60 * 10 ** digits)) +
    ':' +
    ((ticks % (60 * 10 ** digits)) / 10 ** digits).toFixed(digits).padStart(digits ? 4 : 2, '0')
  );
}
export function partTitle(part: TeamPlanItem, i: number) {
  return part.title && part.title !== '测功仪' ? part.title : '子项 ' + (i + 1);
}
export function ErgComposer({
  session,
  part,
  change,
  addGroup,
}: {
  session: TeamPlanSession;
  part: TeamPlanItem;
  change: (part: TeamPlanItem) => void;
  addGroup: () => void;
}) {
  const [more, expand] = useState(false);
  const spec = ergPlan(part);
  const fields = metricsFor(session, part);
  const value = (name: string) => fields.find((f) => f.name === name)?.value ?? '';
  const update = (patch: Partial<TeamPlanItem>) => change({ ...part, ...patch });
  function mode(next: TeamPlanItem['ergMode']) {
    if (next === spec.mode) return;
    const timed = next === 'time' || next === 'timedInterval';
    const interval = next === 'interval' || next === 'timedInterval';
    update({
      ergMode: next,
      ergSplit: undefined,
      minutesPerGroup: null,
      finalRest: false,
      metres: timed || next === 'free' ? null : part.metres,
      groups: interval ? (part.groups ?? 1) : 1,
      distanceKm: null,
      durationMin: spec.timed ? null : part.durationMin,
      fields: fields.map((f) => (f.name === '组间歇' && !interval ? { ...f, value: '' } : f)),
    });
  }
  function metric(name: string, label: string, unit: string) {
    const field = fields.find((f) => f.name === name);
    if (!field) return null;
    return (
      <label key={name}>
        {label}
        <span>
          <input
            aria-label={label}
            placeholder="选填"
            maxLength={100}
            value={field.value}
            onChange={(e) =>
              update({
                fields: fields.map((f) => (f === field ? { ...f, value: ["组间歇","目标成绩","目标配速"].includes(name)?normalizeErgTime(e.target.value):e.target.value } : f)),
              })
            }
            onBlur={() => {
              if (name === '组间歇' && spec.restSeconds != null)
                update({
                  fields: fields.map((f) =>
                    f === field ? { ...f, value: String(spec.restSeconds) } : f
                  ),
                });
            }}
          />
          {unit}
        </span>
      </label>
    );
  }
  function numeric(
    key: 'metres' | 'groups' | 'durationMin' | 'minutesPerGroup' | 'ergSplit',
    label: string,
    unit: string,
    fallback?: number
  ) {
    return (
      <label>
        {label}
        <span>
          <input
            type="number"
            min={1}
            max={key === 'groups' ? 100 : 100000}
            aria-label={label}
            value={part[key] ?? fallback ?? ''}
            onChange={(e) => {
              const n = Number(e.target.value) || null;
              update({
                [key]: n ?? undefined,
                ergMode: spec.mode,
                ...(key === 'metres' ? { groups: part.groups ?? 1, distanceKm: null } : {}),
                ...(key === 'minutesPerGroup' ? { durationMin: null } : {}),
              });
            }}
          />
          {unit}
        </span>
      </label>
    );
  }
  const reps = spec.grouped ? spec.count : 1;
  const rests = spec.grouped ? Math.max(0, reps - (part.finalRest ? 0 : 1)) : 0;
  const rest = rests ? (spec.restSeconds == null ? null : rests * spec.restSeconds) : 0;
  const goal = parseErgTime(value('目标成绩'));
  const pace = parseErgTime(value('目标配速'));
  const metres = spec.timed
    ? pace
      ? Math.round((spec.target * 500) / pace)
      : null
    : spec.metres * reps;
  const work = spec.timed
    ? spec.target
    : goal
      ? goal * reps
      : pace && metres
        ? (pace * metres) / 500
        : null;
  return (
    <div className="erg-build">
      <div className="erg-line">
        <b>训练方式</b>
        <div className="erg-seg">
          <button
            type="button"
            aria-pressed={!spec.free && !spec.grouped}
            onClick={() => {
              if (spec.free || spec.grouped) mode('distance');
            }}
          >
            连续训练
          </button>
          <button
            type="button"
            aria-pressed={spec.grouped}
            onClick={() => {
              if (!spec.grouped) mode('interval');
            }}
          >
            间歇训练
          </button>
          <button type="button" aria-pressed={spec.free} onClick={() => mode('free')}>
            自由训练
          </button>
        </div>
        {!spec.free && (
          <>
            <b>{spec.grouped ? '每组按' : '按'}</b>
            <div className="erg-seg">
              <button
                type="button"
                aria-pressed={!spec.timed}
                onClick={() => mode(spec.grouped ? 'interval' : 'distance')}
              >
                固定距离
              </button>
              <button
                type="button"
                aria-pressed={spec.timed}
                onClick={() => mode(spec.grouped ? 'timedInterval' : 'time')}
              >
                固定时间
              </button>
              {spec.grouped && (
                <button type="button" onClick={addGroup} title="添加一段独立设置的训练">
                  可变组合 ＋
                </button>
              )}
            </div>
          </>
        )}
      </div>
      <div className="erg-fields">
        {spec.free
          ? numeric('durationMin', '计划时长', '分钟')
          : spec.timed
            ? spec.grouped
              ? numeric('minutesPerGroup', '单组时间', '分钟')
              : numeric('durationMin', '训练时间', '分钟')
            : numeric(
                'metres',
                spec.grouped ? '单组距离' : '训练距离',
                '米',
                spec.metres || undefined
              )}
        {spec.grouped ? (
          <>
            {numeric('groups', '训练组数', '组')}
            {metric('组间歇', '组间歇', '秒')}
          </>
        ) : (
          !spec.free &&
          numeric(
            'ergSplit',
            spec.timed ? '分段时间' : '分段距离',
            spec.timed ? '分钟' : '米',
            spec.timed ? 5 : 500
          )
        )}
        {metric('桨频', '目标桨频', '次/分')}
        {spec.timed || spec.free
          ? metric('目标配速', '目标配速', '/500m')
          : metric('目标成绩', spec.grouped ? '单组目标成绩' : '目标成绩', '分:秒')}
      </div>
      {!spec.free && (
        <div className="erg-total">
          <span>
            {spec.timed ? '预计' : '计划'}距离{' '}
            <b>{metres ? metres.toLocaleString('en-US') + ' 米' : '—'}</b>
          </span>
          <span>
            预计划行 <b>{clockText(work)}</b>
          </span>
          {spec.grouped ? (
            <span>
              休息 · {rests} 次 <b>{clockText(rest)}</b>
            </span>
          ) : (
            <span>
              分段 <b>{spec.valid ? spec.count : '—'}</b>
            </span>
          )}
          <span>
            预计用时 <b>{clockText(work != null && rest != null ? work + rest : null)}</b>
          </span>
        </div>
      )}
      <div className="erg-line">
        <button
          type="button"
          className="erg-more"
          aria-expanded={more}
          onClick={() => expand(!more)}
        >
          更多训练要求 {more ? '⌃' : '﹀'}
        </button>
        {spec.grouped && (
          <label className="erg-rest">
            <input
              type="checkbox"
              checked={!!part.finalRest}
              onChange={(e) => update({ finalRest: e.target.checked })}
            />{' '}
            末组恢复
          </label>
        )}
      </div>
      {more && (
        <div className="erg-fields">
          <label>
            子项名称
            <span>
              <input value={part.title} onChange={(e) => update({ title: e.target.value })} />
            </span>
          </label>
          {!spec.timed && !spec.free && numeric('durationMin', '计划用时', '分钟')}
          {fields
            .filter(
              (f) =>
                !['桨频', '组间歇', spec.timed || spec.free ? '目标配速' : '目标成绩'].includes(
                  f.name
                )
            )
            .map((f) => metric(f.name, f.name === '心率' ? '目标心率区间' : f.name, f.unit))}
          <label>
            子项备注
            <span>
              <input
                value={part.description}
                onChange={(e) => update({ description: e.target.value })}
              />
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
