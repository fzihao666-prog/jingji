import {ergPlan} from '../../shared/erg-plan';
import { useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import type { TeamPlanItem, TeamPlanSession, PlanField } from '../../shared/team-plan';
import { metricsFor, presetOf } from './plan-presets';
export function PlanPartInputs({
  session,
  part,
  change,
  index,
  duplicate,
  remove,
}: {
  session: TeamPlanSession;
  part: TeamPlanItem;
  change: (p: TeamPlanItem) => void;
  index: number;
  duplicate: () => void;
  remove: () => void;
}) {
  const [sets, open] = useState(false);
  const [page, setPage] = useState(0);
  const preset = presetOf(session);
  const erg = preset.name === '测功仪';
  const tech = preset.name === '专项技术';
  const strength = ['最大力量', '爆发力'].includes(preset.name);
  const [editing, edit] = useState(false);
  const fields = metricsFor(session, part);
  const water = preset.name === '静水专项';
  const hold = preset.name === '核心训练' || preset.name === '拉伸放松';
  const compact =
    (strength || tech || erg || water || hold) &&
    fields.length === preset.metrics.length &&
    fields.every(
      (f, i) =>
        f.name + '|' + f.unit === preset.metrics[i] &&
        (!f.byGender || ['负重', '重量'].includes(f.name))
    ) &&
    (erg || part.metres == null);
  const split = fields.some((f) => f.byGender);
  const count = fields.length + (split ? 1 : 0) + (tech || water ? 3 : 1);
  const [more, showMore] = useState(false);
  const targets: Record<string,string> = {桨频:'目标桨频',目标成绩:'单组目标成绩',心率:'目标心率区间',功率:'目标功率'};
  const extra = (name:string) => erg && ['心率','功率','目标配速'].includes(name);
  const spec=ergPlan(part);
  if(erg && !spec.grouped)targets['目标成绩']='目标总用时';
  const columns = erg
    ? 'repeat(auto-fit,minmax(108px,1fr))'
    : 'minmax(105px,1.5fr) repeat(' + count + ', minmax(0,1fr)) ' + (strength ? '158px' : '112px');

  function patch(i: number, p: Partial<PlanField> | null) {
    change({
      ...part,
      fields: fields.flatMap((f, j) => (j !== i ? [f] : p ? [{ ...f, ...p }] : [])),
    });
  }
  function number(
    key: 'groups' | 'durationMin' | 'minutesPerGroup' | 'distanceKm' | 'metres',
    label: string
  ) {
    const auto =
      (key === 'durationMin' && part.minutesPerGroup != null) ||
      (key === 'distanceKm' && part.groups != null && part.metres != null);
    return (
      <label>
        <span className="slot-field-label">{label}</span>
        <input
          aria-label={label}
          type="number"
          min={key === 'groups' || key === 'metres' ? 1 : 0}
          max={100000}
          step={key === 'groups' ? 1 : 'any'}
          value={part[key] ?? ''}
          readOnly={auto}
          onChange={(e) => {
            const v = e.target.value === '' ? null : e.target.valueAsNumber;
            const next = { ...part, [key]: v };
            if(erg && key==='metres' && !spec.grouped)next.groups=1;
            if (key === 'groups') setPage(0);
            if (key === 'minutesPerGroup' && v == null) next.durationMin = null;
            if (
              (key === 'metres' || key === 'groups') &&
              v == null &&
              part.metres != null &&
              part.groups != null
            )
              next.distanceKm = null;
            change(next);
          }}
        />
      </label>
    );
  }
  const extraTime = (
    <>
      {number('minutesPerGroup', '每组时长（分钟）')}
      {number('durationMin', part.minutesPerGroup != null ? '合计（分钟）' : '子项时长（分钟）')}
      {number('distanceKm', '距离（公里）')}
    </>
  );
  const title = (
    <label>
      <span className="slot-field-label">{strength ? '动作名称' : '子项名称'}</span>
      <input
        aria-label={strength ? '动作名称' : '子项名称'}
        maxLength={200}
        placeholder={strength ? '例如 深蹲' : '填写内容'}
        value={part.title}
        onChange={(e) => change({ ...part, title: e.target.value, exerciseCode: undefined })}
      />
    </label>
  );
  const start = page * 10;
  return (
    <div
      id={'part-' + part.id}
      data-split={split}
      className={'slot-part' + (index > 0 ? ' slot-following' : '')}
    >
      {erg && <div className="week-plan-actions">
       <label>训练方式 <select value={spec.mode} onChange={event=>{
         const mode=event.target.value as TeamPlanItem['ergMode'];
         change({...part,ergMode:mode,ergSplit:undefined,minutesPerGroup:null,
          metres:mode==='time'?null:part.metres,groups:mode==='interval'?part.groups??1:1,
          distanceKm:null,fields:fields.filter(f=>mode==='interval'||f.name!=='组间歇')});
       }}>
        <option value="distance">固定距离</option><option value="time">固定时间</option><option value="interval">分组间歇</option>
       </select></label>
       {!spec.grouped && <label>每段{spec.timed?'分钟':'米'} <input style={{width:86}} type="number" min={1}
         value={part.ergSplit??(spec.timed?5:500)} onChange={e=>change({...part,ergSplit:Number(e.target.value)||undefined})}/></label>}
       {spec.valid && <strong>{spec.grouped?spec.metres*spec.count+' 米':spec.count+' 段'}</strong>}
      </div>}
      <div
        className={'slot-grid slot-data' + (compact ? ' slot-compact-row' : '')}
        style={compact ? { gridTemplateColumns: columns } : undefined}
      >
        {!erg && title}
        {(tech || water) && number('minutesPerGroup', '每组时长（分钟）')}
        {(erg ? !spec.timed : part.metres != null) && number('metres', erg && !spec.grouped?'训练距离（米）':'单组距离（米）')}
        {(!erg || spec.grouped) && number('groups', '组数')}
        {(tech || water) && number('distanceKm', '距离（公里）')}
        {erg && number("durationMin","计划用时（分钟）")}
        {fields.map((f, i) => extra(f.name) || (erg && !spec.grouped && f.name==="组间歇") ? null : (
          <div className="slot-field" key={i}>

            {f.byGender ? (
              <div key={i} className="slot-pair">
                {(['male', 'female'] as const).map((k) => (
                  <label key={k}>
                    <span className="slot-field-label">
                      {k === 'male' ? '男子' : '女子'}
                      {f.name} {f.unit}
                    </span>
                    <input
                      maxLength={100}
                      value={f.byGender![k]}
                      onChange={(e) =>
                        patch(i, { byGender: { ...f.byGender!, [k]: e.target.value } })
                      }
                    />
                  </label>
                ))}
              </div>
            ) : (
              <label key={i}>
                <span className="slot-field-label">
                  {erg ? targets[f.name] ?? f.name : f.name}
                  {f.unit ? '（' + f.unit + '）' : ''}
                </span>
                <input
                  aria-label={(erg ? targets[f.name] ?? f.name : f.name) + (f.unit ? '（' + f.unit + '）' : '')}
                  maxLength={100}
                  placeholder="选填"
                  value={f.value}
                  onChange={(e) => patch(i, { value: e.target.value })}
                />
              </label>
            )}
          </div>
        ))}
        {!strength && !tech && !erg && !water && !hold && extraTime}
        <div className="slot-actions slot-row-tools">
          {strength && (
            <button
              className="secondary-button slot-text"
              type="button"
              disabled={!part.groups || !Number.isInteger(part.groups)}
              onClick={() => open(!sets)}
            >
              {sets ? '收起' : '逐组'}
            </button>
          )}

          <button
            className="secondary-button slot-text"
            type="button"
            aria-label={'复制第 ' + (index + 1) + ' 项'}
            disabled={(session.items?.length ?? 0) >= 50}
            onClick={duplicate}
          >
            复制
          </button>
          {(!erg || (session.items?.length ?? 0) > 1) && (
            <button
              className="secondary-button slot-text danger-button"
              type="button"
              aria-label={'删除第 ' + (index + 1) + ' 项'}
              onClick={remove}
            >
              删除
            </button>
          )}
          <button
            className="secondary-button slot-text"
            type="button"
            aria-expanded={editing}
            aria-label={'第 ' + (index + 1) + ' 项参数'}
            onClick={() => edit(!editing)}
          >
            {editing ? '收起' : '参数'}
          </button>
        </div>
      </div>
      {erg && <div>
        <button
          type="button"
          className="slot-training-requirements"
          aria-expanded={more}
          onClick={() => showMore(!more)}
        >
          更多训练要求 <ChevronDown size={14} aria-hidden="true" />
        </button>
        {more && <div className="slot-grid">{fields.map((f,i)=>extra(f.name) && <label key={i}>{targets[f.name] ?? f.name}（{f.unit}）
          <input value={f.value} maxLength={100} placeholder={f.name==='心率'?'下限–上限':'选填'} onChange={e=>patch(i,{value:e.target.value})}/>
        </label>)}</div>}
      </div>}
      {editing && (
        <div className="slot-options">
          {erg && (
            <div className="slot-grid">
              {title}
              {number('minutesPerGroup', '每组时长（分钟）')}
              {number('distanceKm', '距离（公里）')}
            </div>
          )}
          {(tech || water) && number('durationMin', '子项时长（分钟）')}
          {(strength || hold) && <div className="slot-grid">{extraTime}</div>}
          <label>
            训练参数
            <input
              maxLength={2000}
              value={part.description}
              onChange={(e) => change({ ...part, description: e.target.value })}
            />
          </label>
          {fields.map((f, i) => (
            <div key={i} className="plan-parameter">
              <input
                aria-label="指标"
                placeholder="指标"
                maxLength={80}
                value={f.name}
                onChange={(e) => patch(i, { name: e.target.value })}
              />
              <input
                aria-label="单位"
                placeholder="单位"
                maxLength={40}
                value={f.unit}
                onChange={(e) => patch(i, { unit: e.target.value })}
              />
              <select
                aria-label={f.name + '设置'}
                value={f.byGender ? 'split' : 'same'}
                onChange={(e) =>
                  patch(i, {
                    byGender:
                      e.target.value === 'split' ? { male: f.value, female: f.value } : undefined,
                  })
                }
              >
                <option value="same">全队统一</option>
                <option value="split">男女分别设置</option>
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={f.target}
                  onChange={(e) => patch(i, { target: e.target.checked })}
                />
                计划
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={f.actual}
                  onChange={(e) => patch(i, { actual: e.target.checked })}
                />
                成绩
              </label>
              {!preset.metrics.some((m) => m.split('|')[0] === f.name) && (
                <button
                  type="button"
                  className="secondary-button"
                  aria-label="删除指标"
                  onClick={() => patch(i, null)}
                >
                  ×
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="secondary-button"
            onClick={() =>
              change({
                ...part,
                fields: [...fields, { name: '', value: '', unit: '', target: true, actual: true }],
              })
            }
          >
            <Plus size={16} aria-hidden />
            添加指标
          </button>
        </div>
      )}
      {part.setChanges?.some((s) => s.order > (part.groups ?? 0)) && (
        <button
          type="button"
          className="secondary-button"
          onClick={() =>
            change({
              ...part,
              setChanges: part.setChanges?.filter((s) => s.order <= (part.groups ?? 0)),
            })
          }
        >
          清除超出组数的调整
        </button>
      )}
      {strength && sets && !!part.groups && (
        <div className="slot-sets">
          {Array.from({ length: Math.min(10, Math.max(0, part.groups - start)) }, (_, i) => {
            const order = start + i + 1,
              current = part.setChanges?.find((c) => c.order === order);
            return (
              <div className="slot-actions" key={order}>
                <strong>第 {order} 组</strong>
                {(['reps', 'kg'] as const).map((k) => {
                  const base = fields.find((f) => f.name === (k === 'kg' ? '重量' : '每组次数'));
                  return (
                    <label key={k}>
                      {k === 'kg' ? '重量 kg' : '次数'}
                      <input
                        type="number"
                        min="0"
                        step={k === 'kg' ? 'any' : 1}
                        placeholder={base?.byGender ? '按男女设置' : base?.value || '沿用默认'}
                        value={current?.[k] ?? ''}
                        onChange={(e) => {
                          const v = {
                            ...current,
                            order,
                            [k]: e.target.value === '' ? undefined : e.target.valueAsNumber,
                          };
                          const changes = part.setChanges?.filter((c) => c.order !== order) ?? [];
                          if (v.reps != null || v.kg != null) changes.push(v);
                          change({
                            ...part,
                            setChanges: changes.sort((a, b) => a.order - b.order),
                          });
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            );
          })}
          {part.groups > 10 && (
            <div className="slot-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={start + 10 >= part.groups}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
