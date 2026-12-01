import {
  PHYSICAL_CHAMPION_DIMENSIONS,
  physicalReferenceDraftSchema,
  type PhysicalReferenceDraft,
} from '../../shared/physical-champion';
import { useState } from 'react';
import type { EvaluationStandard } from '../../shared/data-management';
import { api } from '../api';
import type { Project } from '../types';
import { ManagementForm } from './DataManagementWorkspace';

export type AvailableReferenceSlot = {
  group: string;
  gender: string;
  key: (typeof PHYSICAL_CHAMPION_DIMENSIONS)[number]['key'];
  label: string;
  unit: string;
};

export function EvaluationStandardEditor({
  reference,
  slots = [],
  project,
  close,
  onSaved,
}: {
  reference?: EvaluationStandard['editableValue'];
  slots?: AvailableReferenceSlot[];
  project: Project;
  close: () => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(reference ? String(reference.value) : '');
  const [slotIndex, setSlotIndex] = useState('');
  const next = Number(value);
  const slot = slotIndex ? slots[Number(slotIndex) - 1] : undefined;
  const unit = reference?.unit ?? slot?.unit;
  return (
    <ManagementForm
      close={close}
      onSaved={onSaved}
      submitLabel="保存参考值"
      canSave={
        Boolean(reference || slot) && Number.isFinite(next) && next > 0 && next !== reference?.value
      }
      save={() => {
        if (reference)
          return api.updatePhysicalChampionValues({
            project,
            values: [{ id: reference.id, expectedRevision: reference.revision, value: next }],
          });
        if (!slot) throw new Error('请选择参考指标和分组。');
        return api.updatePhysicalChampionValues({
          project,
          groupId: slot.group,
          values: [{ key: slot.key, value: next }],
        });
      }}
    >
      {!reference && (
        <label>
          参考指标及人群
          <select required value={slotIndex} onChange={(event) => setSlotIndex(event.target.value)}>
            <option value="">请选择</option>
            {slots.map((item, index) => (
              <option key={`${item.group}:${item.key}`} value={index + 1}>
                {item.label} · {item.gender}子成人组
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {unit ? `估算参考值（${unit}）` : '估算参考值'}
        <input
          type="number"
          step="any"
          required
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-describedby="evaluation-value-guidance"
        />
      </label>
      <p id="evaluation-value-guidance" className="management-muted">
        填写大于 0 的数值。保存后用于估算参考。
      </p>
    </ManagementForm>
  );
}

const sourceLabels = {
  estimated: '估算',
  public_reference: '公开参考',
  measured: '实测资料',
};
const natureLabels = {
  estimated: '估算',
  official_research: '正式研究',
  expert: '专家依据',
  team: '队伍资料',
};

export function PhysicalReferenceEditor({
  project,
  previous,
  close,
  onSaved,
}: {
  project: PhysicalReferenceDraft['project'];
  previous?: EvaluationStandard['versionEditor'];
  close: () => void;
  onSaved: () => void;
}) {
  const [dimensionKey, setDimensionKey] = useState(previous?.draft.key || '');
  const [value, setValue] = useState(previous ? String(previous.draft.value) : '');
  const [sourceNote, setSourceNote] = useState(previous?.draft.sourceNote || '');
  const [sourceType, setSourceType] = useState<PhysicalReferenceDraft['sourceType']>(
    previous?.draft.sourceType ?? 'estimated'
  );
  const [sourceNature, setSourceNature] = useState<PhysicalReferenceDraft['sourceNature']>(
    previous?.draft.sourceNature ?? 'estimated'
  );
  const [gender, setGender] = useState<PhysicalReferenceDraft['gender']>(
    previous?.draft.gender ?? 'open'
  );
  const [ageGroup, setAgeGroup] = useState<PhysicalReferenceDraft['ageGroup']>(
    previous?.draft.ageGroup ?? 'adult'
  );
  const [from, setFrom] = useState(
    previous?.draft.effectiveFrom ??
      new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  );
  const [to, setTo] = useState(previous?.draft.effectiveTo || '');
  const dimension = PHYSICAL_CHAMPION_DIMENSIONS.find((item) => item.key === dimensionKey);
  const seed =
    previous?.draft ??
    (dimension && {
      project,
      key: dimension.key,
      referenceLabel: dimension.label,
      unit: dimension.unit,
      protocol: dimension.protocol,
      protocolVersion: '',
      testContext: '',
      side: 'center',
      direction: dimension.direction,
      event: 'open',
      weightClass: 'open',
      position: 'open',
      referenceLevel: 'open',
      dimensionVersion: 'common-physical-v1',
      measurementCodes: [...dimension.codes],
      measurementUnit: dimension.measurementUnit,
      weightRelative: dimension.weightRelative,
    });
  const parsed = physicalReferenceDraftSchema.safeParse(
    seed && {
      ...seed,
      value: Number(value),
      sourceNote,
      sourceType,
      sourceNature,
      gender,
      ageGroup,
      effectiveFrom: from,
      effectiveTo: to || null,
    }
  );
  return (
    <ManagementForm
      close={close}
      onSaved={onSaved}
      canSave={parsed.success}
      save={() => {
        if (!parsed.success) throw new Error('请核对参考值、来源及有效期。');
        return previous
          ? api.updatePhysicalReference(previous.id, {
              expectedRevision: previous.revision,
              draft: parsed.data,
            })
          : api.createPhysicalReference(parsed.data);
      }}
    >
      {!previous && (
        <label>
          关联体能指标
          <select required value={dimensionKey} onChange={(e) => setDimensionKey(e.target.value)}>
            <option value="">请选择体能指标</option>
            {PHYSICAL_CHAMPION_DIMENSIONS.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {seed && (
        <p className="management-muted">
          {seed.referenceLabel} · {seed.protocol} · {seed.unit}
        </p>
      )}
      <label>
        参考值{seed && `（${seed.unit}）`}
        <input
          type="number"
          step="any"
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <label>
        适用性别
        <select
          value={gender}
          onChange={(e) => {
            const next = e.target.value;
            if (next === '男' || next === '女' || next === 'open') setGender(next);
          }}
        >
          <option value="open">不限</option>
          <option value="男">男</option>
          <option value="女">女</option>
        </select>
      </label>
      <label>
        适用年龄
        <select
          value={ageGroup}
          onChange={(e) => setAgeGroup(e.target.value === 'open' ? 'open' : 'adult')}
        >
          <option value="adult">成人组</option>
          <option value="open">不限</option>
        </select>
      </label>
      <label>
        来源说明
        <input
          required
          maxLength={500}
          value={sourceNote}
          onChange={(e) => setSourceNote(e.target.value)}
        />
      </label>
      <label>
        来源类型
        <select
          value={sourceType}
          onChange={(e) => {
            const next = e.target.value;
            if (next !== 'estimated' && next !== 'public_reference' && next !== 'measured') return;
            if (sourceType === 'estimated' && next !== 'estimated') setSourceNote('');
            setSourceType(next);
            if (next === 'estimated' || sourceNature === 'estimated')
              setSourceNature(
                next === 'estimated'
                  ? 'estimated'
                  : next === 'measured'
                    ? 'team'
                    : 'official_research'
              );
          }}
        >
          {Object.entries(sourceLabels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {sourceType !== 'estimated' && (
        <label>
          来源性质
          <select
            value={sourceNature}
            onChange={(e) => {
              const next = e.target.value;
              if (next === 'official_research' || next === 'expert' || next === 'team')
                setSourceNature(next);
            }}
          >
            {Object.entries(natureLabels)
              .filter(([key]) => key !== 'estimated')
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
        </label>
      )}
      <fieldset>
        <legend>有效期</legend>
        <label>
          起始日期
          <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          结束日期
          <input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </fieldset>
      {previous && (
        <p className="management-muted">保存会创建独立版本。相同适用范围和协议的有效期不能重叠。</p>
      )}
      {value && (Number(value) <= 0 || Number(value) > 10000) && (
        <p className="management-muted">参考值须大于 0 且不超过 10000。</p>
      )}
      {to && from > to && <p className="management-muted">结束日期须在起始日期之后或同日。</p>}
    </ManagementForm>
  );
}
