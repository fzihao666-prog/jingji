import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { ProjectCatalogField, ProjectNameCatalog } from '../../shared/project-name-catalog';
import { api } from '../api';
import { ManagementForm } from './DataManagementWorkspace';
import './ProjectNameCatalogPanel.css';

type Project = ProjectNameCatalog['projects'][number];
const emptyField = { source: '', name: '', unit: '', protocol: '', version: '' };

function suggestedFields(project: Project, catalog: ProjectNameCatalog): ProjectCatalogField[] {
  const saved = catalog.settings.find(
    (entry) => entry.kind === project.kind && entry.name === project.name
  );
  if (saved) return saved.fields;
  const matching = catalog.metrics.filter(
    (metric) => metric.kind === project.kind && metric.projectName === project.name
  );
  if (!matching.length) {
    const source = project.kind === 'training' ? '强度' : '成绩';
    return [{ ...emptyField, source, name: source }];
  }
  return [...new Set(matching.map((metric) => metric.name))].map((label) => {
    const metrics = matching.filter((metric) => metric.name === label);
    const common = (key: 'unit' | 'protocol' | 'version') => {
      const values = new Set(metrics.map((metric) => metric[key]));
      return values.size === 1 ? metrics[0][key] : '';
    };
    return {
      source: project.kind === 'test' && label === project.name ? '成绩' : label,
      name: label,
      unit: common('unit'),
      protocol: common('protocol'),
      version: common('version'),
    };
  });
}

export function ProjectCatalogEditor({
  project,
  catalog,
  onClose,
  onSaved,
  focusField,
}: {
  project: Project;
  catalog: ProjectNameCatalog;
  onClose: () => void;
  onSaved: () => void;
  focusField?: string;
}) {
  const [initial] = useState(() => suggestedFields(project, catalog));
  const [name, setName] = useState(project.name);
  const [fields, setFields] = useState(() =>
    initial.map((value, id) => ({ id, value, removed: false }))
  );
  const nextId = useRef(initial.length);
  const fieldInputs = useRef(new Map<number, HTMLInputElement>());
  const initialFocus = initial.findIndex((item) => item.source === focusField);
  useEffect(() => {
    if (initialFocus < 0) return;
    const frame = requestAnimationFrame(() => fieldInputs.current.get(initialFocus)?.focus());
    return () => cancelAnimationFrame(frame);
  }, [initialFocus]);

  const activeFields = fields.flatMap(({ value, removed }) => (removed ? [] : [value]));
  const fieldsEdited = JSON.stringify(activeFields) !== JSON.stringify(initial);
  const nameChanged = name.trim() !== project.name;

  function update(id: number, key: keyof ProjectCatalogField, value: string) {
    setFields((items) =>
      items.map((item) =>
        item.id === id ? { ...item, value: { ...item.value, [key]: value } } : item
      )
    );
  }

  function addField() {
    const id = nextId.current++;
    setFields((items) => [...items, { id, value: { ...emptyField }, removed: false }]);
    requestAnimationFrame(() => fieldInputs.current.get(id)?.focus());
  }

  return (
    <ManagementForm
      close={onClose}
      onSaved={onSaved}
      submitLabel="保存项目"
      canSave={Boolean(name.trim() && (nameChanged || fieldsEdited))}
      dirty={nameChanged || fieldsEdited}
      save={() =>
        api.saveProjectCatalog({
          kind: project.kind,
          source: project.name,
          name,
          ...(fieldsEdited ? { fields: activeFields } : {}),
        })
      }
    >
      <div className="project-catalog-editor">
        <fieldset>
          <legend>项目名称</legend>
          <p className="management-muted">
            {[...project.sources, `${project.recordCount} 条记录`].join(' · ')}
          </p>
          <label>
            标准项目名称
            <input
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {nameChanged && (
            <p className="management-muted" role="status">
              保存后，相关历史记录会按新名称显示。
            </p>
          )}
        </fieldset>
        <fieldset className="project-catalog-fieldset">
          <legend>导入字段</legend>
          <p className="management-muted">
            {project.kind === 'training'
              ? '每日训练可按项目设置强度单位，时长、次数和组数沿用模板单位。'
              : '字段配置用于后续导入，历史成绩保留原单位和协议。'}
          </p>
          {fields.length === 0 && <p className="management-muted">暂无字段配置。</p>}
          <div className="project-catalog-field-list">
            {fields.map(({ id, value, removed }) => (
              <section
                className="project-catalog-field"
                key={id}
                data-removed={removed || undefined}
              >
                <div className="project-catalog-field-header">
                  <h3>
                    {value.name.trim() || value.source.trim() || '新字段'}
                    {removed && ' · 待移除'}
                  </h3>
                  <button data-action={removed ? 'neutral' : 'danger'}
                    type="button"
                    className="secondary-button"
                    onClick={() => {
                      setFields((items) =>
                        items.map((item) =>
                          item.id === id ? { ...item, removed: !removed } : item
                        )
                      );
                    }}
                  >
                    {removed ? '撤销移除' : '移除字段'}
                  </button>
                </div>
                {!removed && (
                  <>
                    <div className="project-catalog-fields-grid">
                      <label>
                        填报字段
                        <input
                          required
                          maxLength={120}
                          value={value.source}
                          ref={(element) => {
                            if (element) fieldInputs.current.set(id, element);
                            else fieldInputs.current.delete(id);
                          }}
                          onChange={(event) => update(id, 'source', event.target.value)}
                        />
                      </label>
                      <label>
                        显示名称
                        <input
                          required
                          maxLength={120}
                          value={value.name}
                          onChange={(event) => update(id, 'name', event.target.value)}
                        />
                      </label>
                    </div>
                    <div className="project-catalog-fields-grid">
                      <label>
                        标准单位
                        <input
                          maxLength={24}
                          value={value.unit}
                          onChange={(event) => update(id, 'unit', event.target.value)}
                        />
                      </label>
                      <details className="project-catalog-field-options">
                        <summary>
                          协议与版本{value.version && <small> · 版本 {value.version}</small>}
                        </summary>
                        <label>
                          测试协议
                          <input
                            maxLength={160}
                            value={value.protocol}
                            onChange={(event) => update(id, 'protocol', event.target.value)}
                          />
                        </label>
                        <label>
                          版本
                          <input
                            inputMode="numeric"
                            onInvalid={(event) => {
                              const details = event.currentTarget.closest('details');
                              if (details) details.open = true;
                            }}
                            pattern="[1-9][0-9]{0,8}"
                            maxLength={9}
                            value={value.version}
                            onChange={(event) => update(id, 'version', event.target.value)}
                          />
                        </label>
                      </details>
                    </div>
                  </>
                )}
              </section>
            ))}
          </div>
          <div>
            <button data-action="edit" type="button" className="secondary-button" onClick={addField}>
              <Plus size={16} aria-hidden="true" />
              添加字段
            </button>
          </div>
        </fieldset>
      </div>
    </ManagementForm>
  );
}
