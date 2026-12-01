import { useState } from 'react';
import type { EvaluationStandard } from '../../shared/data-management';
import { api } from '../api';
import type { Project } from '../types';
import { ManagementForm } from './DataManagementWorkspace';

export function EvaluationStandardEditor({
  reference,
  project,
  close,
  onSaved,
}: {
  reference: NonNullable<EvaluationStandard['editableValue']>;
  project: Project;
  close: () => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(String(reference.value));
  const next = Number(value);
  return (
    <ManagementForm
      close={close}
      onSaved={onSaved}
      submitLabel="保存参考值"
      canSave={Number.isFinite(next) && next > 0 && next !== reference.value}
      save={() =>
        api.updatePhysicalChampionValues({
          project,
          values: [{ id: reference.id, expectedRevision: reference.revision, value: next }],
        })
      }
    >
      <label>
        {reference.unit ? `估算参考值（${reference.unit}）` : '估算参考值'}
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
        填写大于 0 的数值。保存后仍为估算参考，现有审核状态保持不变。
      </p>
    </ManagementForm>
  );
}
