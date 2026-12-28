import { useState } from 'react';
import { PencilLine, Plus, SlidersHorizontal } from 'lucide-react';
import type { AbilityModel, AbilityModelsPayload } from '../../shared/ability-model';
import type { Athlete } from '../types';
import { api } from '../api';
import { SpecialModelEditor, supportsSimpleEditor } from './SpecialModelEditor';

export function SpecialChampionActions({
  data,
  actions,
  anchor,
  teamId,
  from,
  to,
}: {
  data: AbilityModelsPayload;
  actions: { saved: (model: AbilityModel) => void; refresh: () => void; configure: () => void };
  anchor: Athlete;
  teamId: number;
  from: string;
  to: string;
}) {
  const model = data.models.find((m) => m.id === data.selectedId);
  const [mode, setMode] = useState<'create' | 'edit' | 'copy' | 'values'>();
  const simple = supportsSimpleEditor(model);
  return (
    <>
      {!model && (
        <button type="button" className="primary-button" onClick={() => setMode('create')}>
          <Plus aria-hidden size={16} />
          新建模型
        </button>
      )}
      {model && simple && (
        <>
          <button type="button" className="primary-button" onClick={() => setMode('edit')}>
            <SlidersHorizontal aria-hidden size={16} />
            配置冠军指标
          </button>
          <button
            type="button"
            className="primary-button"
            data-action="edit"
            onClick={() => setMode('values')}
          >
            <PencilLine aria-hidden size={16} />
            修改冠军模型
          </button>
        </>
      )}
      {model && !simple && (
        <button type="button" className="primary-button" onClick={actions.configure}>
          <SlidersHorizontal aria-hidden size={16} />
          配置冠军指标
        </button>
      )}
      {model && (
        <select
          aria-label="更多模型操作"
          value=""
          onChange={(event) => {
            const action = event.target.value;
            if (action === 'create' || action === 'copy') setMode(action);
            else if (action === 'manage') actions.configure();
          }}
        >
          <option value="" disabled>
            更多操作
          </option>
          <option value="create">新建模型</option>
          {simple && <option value="copy">复制模型</option>}
          <option value="manage">管理模型</option>
        </select>
      )}
      {mode && (
        <SpecialModelEditor
          model={mode === 'create' ? undefined : model}
          mode={mode}
          catalog={data.catalog}
          onClose={() => setMode(undefined)}
          save={async (draft) => {
            const saved = await api.saveAbilityModel(anchor.id, teamId, from, to, draft);
            setMode(undefined);
            actions.saved(saved);
          }}
        />
      )}
    </>
  );
}
