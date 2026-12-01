import { useState } from 'react';
import { Save } from 'lucide-react';
import { api } from '../api';
import { exerciseParameters, type ExerciseDefinition } from '../../shared/exercise-catalog';
import {
  STRENGTH_BODY_POSITIONS,
  STRENGTH_TRAINING_CATEGORIES,
} from '../../shared/strength-training';

const empty: ExerciseDefinition = {
  code: '',
  name: '',
  category: '基础力量',
  bodyPosition: '全身',
  unit: '',
  parameters: [],
  active: true,
};

export function ExerciseCatalogPanel({
  entries,
  editable,
  reload,
}: {
  entries: ExerciseDefinition[];
  editable: boolean;
  reload: () => Promise<void>;
}) {
  const [selected, select] = useState('');
  const [draft, edit] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  return (
    <details className="data-import-upload-card">
      <summary>训练动作库</summary>
      <label>
        选择动作
        <select
          value={selected}
          disabled={saving}
          onChange={(event) => {
            select(event.target.value);
            edit(entries.find((entry) => entry.code === event.target.value) ?? empty);
            setMessage('');
          }}
        >
          <option value="">{editable ? '新增动作' : '选择动作'}</option>
          {entries.map((entry) => (
            <option key={entry.code} value={entry.code}>
              {entry.name}
              {entry.active ? '' : '（已停用）'}
            </option>
          ))}
        </select>
      </label>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          try {
            await api.saveExercise(draft, !selected);
            select(draft.code);
            await reload();
            setMessage('动作已保存');
          } catch (error) {
            setMessage(error instanceof Error ? error.message : '保存失败');
          } finally {
            setSaving(false);
          }
        }}
      >
        <fieldset disabled={!editable || saving}>
          <legend>动作定义</legend>
          <label>
            编码
            <input
              required
              maxLength={80}
              disabled={Boolean(selected)}
              value={draft.code}
              onChange={(e) => edit({ ...draft, code: e.target.value })}
            />
          </label>
          <label>
            名称
            <input
              required
              maxLength={80}
              value={draft.name}
              onChange={(e) => edit({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            类别
            <select
              value={draft.category}
              onChange={(e) => {
                const category = STRENGTH_TRAINING_CATEGORIES.find(
                  (value) => value === e.target.value
                );
                if (category) edit({ ...draft, category });
              }}
            >
              {STRENGTH_TRAINING_CATEGORIES.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            身体位置
            <select
              value={draft.bodyPosition}
              onChange={(e) => {
                const bodyPosition = STRENGTH_BODY_POSITIONS.find(
                  (value) => value === e.target.value
                );
                if (bodyPosition) edit({ ...draft, bodyPosition });
              }}
            >
              {STRENGTH_BODY_POSITIONS.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            默认单位
            <input
              maxLength={24}
              value={draft.unit}
              onChange={(e) => edit({ ...draft, unit: e.target.value })}
            />
          </label>
          <fieldset>
            <legend>适用参数</legend>
            {(Object.keys(exerciseParameters) as Array<keyof typeof exerciseParameters>).map(
              (key) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={draft.parameters.includes(key)}
                    onChange={(e) =>
                      edit({
                        ...draft,
                        parameters: e.target.checked
                          ? [...draft.parameters, key]
                          : draft.parameters.filter((item) => item !== key),
                      })
                    }
                  />
                  {exerciseParameters[key]}
                </label>
              )
            )}
          </fieldset>
          <label>
            <input
              type="checkbox"
              checked={draft.active}
              onChange={(e) => edit({ ...draft, active: e.target.checked })}
            />
            启用
          </label>
          {editable && (
            <button type="submit" className="primary-button">
              <Save size={16} aria-hidden />
              保存动作
            </button>
          )}
        </fieldset>
      </form>
      <span role="status">{message}</span>
    </details>
  );
}
