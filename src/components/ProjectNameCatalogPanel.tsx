import { useEffect, useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { ProjectNameCatalog, ProjectNameMapping } from '../../shared/project-name-catalog';
import { api } from '../api';
import { ProjectCatalogEditor } from './ProjectCatalogEditor';
import {
  ManagementDrawer,
  ManagementForm,
  ManagementStatus,
  ManagementTable,
  type ManagementRow,
} from './DataManagementWorkspace';
import './ProjectNameCatalogPanel.css';

const views = [
  { key: 'mappings', label: '名称映射' },
  { key: 'training', label: '训练项目' },
  { key: 'test', label: '测试项目' },
] as const;
type View = (typeof views)[number]['key'];
type Project = ProjectNameCatalog['projects'][number];
type Editing = { project: Project } | { mapping?: ProjectNameMapping };
const kindLabel = { training: '训练项目', test: '测试项目' };

function MappingEditor({
  mapping,
  projects,
  close,
  saved,
}: {
  mapping?: ProjectNameMapping;
  projects: Project[];
  close: () => void;
  saved: (message: string) => void;
}) {
  const suggestionsId = useId();
  const [draft, setDraft] = useState<ProjectNameMapping>(
    mapping ?? { kind: 'training', source: '', target: '' }
  );
  const [restoring, setRestoring] = useState(false);
  const confirmation = useRef<HTMLDivElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const returnToRestoreButton = useRef(false);
  useEffect(() => {
    if (restoring) confirmation.current?.focus();
    else if (returnToRestoreButton.current) {
      returnToRestoreButton.current = false;
      restoreButton.current?.focus();
    }
  }, [restoring]);
  function cancelRestore() {
    returnToRestoreButton.current = true;
    setRestoring(false);
  }
  const source = draft.source.trim();
  const target = draft.target.trim();
  const hasChanges = source !== mapping?.source || target !== mapping?.target;
  const sameName = Boolean(source && source === target);

  return (
    <ManagementForm
      save={() => {
        const next =
          restoring && mapping
            ? { ...mapping, target: mapping.source }
            : { ...draft, source, target };
        return api.saveProjectNameMapping({ ...next, previousSource: mapping?.source });
      }}
      close={restoring ? cancelRestore : close}
      dirty={!restoring && Boolean((source || target) && hasChanges)}
      onSaved={() => saved(restoring ? '已恢复原名。' : '名称映射已保存。')}
      submitLabel={restoring ? '确认恢复原名' : '保存映射'}
      canSave={restoring || Boolean(source && target && hasChanges && !sameName)}
      secondaryAction={
        mapping &&
        !restoring && (
          <button
            type="button"
            className="secondary-button"
            ref={restoreButton}
            onClick={() => setRestoring(true)}
          >
            恢复原名
          </button>
        )
      }
    >
      {restoring && mapping ? (
        <div className="project-catalog-confirm" role="status" ref={confirmation} tabIndex={-1}>
          <strong>恢复「{mapping.source}」的原名显示？</strong>
          <p>
            确认后，「{mapping.source}」将解除与「{mapping.target}
            」的名称映射，相关历史记录将按原名显示。
          </p>
        </div>
      ) : (
        <fieldset>
          <legend>映射关系</legend>
          <label>
            项目类型
            <select
              value={draft.kind}
              disabled={Boolean(mapping)}
              onChange={(event) => {
                setDraft({ ...draft, kind: event.target.value === 'test' ? 'test' : 'training' });
              }}
            >
              <option value="training">训练项目</option>
              <option value="test">测试项目</option>
            </select>
          </label>
          <div className="project-catalog-fields-grid">
            <label>
              原始名称
              <input
                required
                maxLength={120}
                value={draft.source}
                onChange={(event) => setDraft({ ...draft, source: event.target.value })}
              />
            </label>
            <label>
              标准名称
              <input
                required
                maxLength={120}
                list={suggestionsId}
                value={draft.target}
                onChange={(event) => setDraft({ ...draft, target: event.target.value })}
              />
            </label>
            <datalist id={suggestionsId}>
              {projects
                .filter((item) => item.kind === draft.kind)
                .map((item) => (
                  <option key={item.name} value={item.name} />
                ))}
            </datalist>
          </div>
          <p className="management-muted">
            {sameName
              ? mapping
                ? '原始名称与标准名称相同。如需解除映射，请使用「恢复原名」。'
                : '原始名称与标准名称相同，无需新增映射。'
              : '历史记录和后续导入会按标准名称归并显示。'}
          </p>
        </fieldset>
      )}
    </ManagementForm>
  );
}

export function ProjectNameCatalogPanel({
  editable,
  revision,
  onChanged,
}: {
  editable: boolean;
  revision: number;
  onChanged?: () => void;
}) {
  const [view, setView] = useState<View>('mappings');
  const [retry, setRetry] = useState(0);
  const [catalog, setCatalog] = useState<ProjectNameCatalog>();
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<Editing>();
  useEffect(() => {
    const controller = new AbortController();
    void api.projectNameCatalog(controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setCatalog(data);
        setLoadError('');
      },
      () => {
        if (!controller.signal.aborted) setLoadError('目录读取失败，请重试。');
      }
    );
    return () => controller.abort();
  }, [revision, retry]);

  function saved(next: string) {
    setEditing(undefined);
    setMessage(next);
    if (onChanged) onChanged();
    else setRetry((value) => value + 1);
  }

  const title = views.find(({ key }) => key === view)!.label;
  const mappings = catalog?.mappings ?? [];
  const projects = catalog?.projects ?? [];
  const fieldsByProject = new Map<string, Set<string>>();
  const aliasesByProject = new Map<string, string[]>();
  if (view !== 'mappings') {
    for (const field of catalog?.metrics ?? []) {
      if (field.kind !== view) continue;
      const names = fieldsByProject.get(field.projectName) ?? new Set<string>();
      names.add(field.name);
      fieldsByProject.set(field.projectName, names);
    }
    for (const setting of catalog?.settings ?? []) {
      if (setting.kind === view)
        fieldsByProject.set(setting.name, new Set(setting.fields.map((field) => field.name)));
    }
    for (const rule of mappings) {
      if (rule.kind !== view) continue;
      const names = aliasesByProject.get(rule.target) ?? [];
      names.push(rule.source);
      aliasesByProject.set(rule.target, names);
    }
  }
  const rows: ManagementRow[] =
    view === 'mappings'
      ? mappings.map((rule) => ({
          key: JSON.stringify([rule.kind, rule.source]),
          cells: [rule.source, rule.target, <ManagementStatus value={kindLabel[rule.kind]} />],
          searchable: [rule.source, rule.target, kindLabel[rule.kind]],
          filters: [[rule.kind]],
          open: editable ? () => setEditing({ mapping: rule }) : undefined,
        }))
      : projects
          .filter((entry) => entry.kind === view)
          .map((entry) => {
            const fieldNames = [...(fieldsByProject.get(entry.name) ?? [])];
            const aliases = aliasesByProject.get(entry.name) ?? [];
            return {
              key: entry.name,
              cells: [
                <>
                  {entry.name}
                  {aliases.length > 0 && <small>原名 · {aliases.join('、')}</small>}
                </>,
                fieldNames.length ? (
                  <>
                    {fieldNames.slice(0, 3).join('、')}
                    {fieldNames.length > 3 && <small>共 {fieldNames.length} 项字段</small>}
                  </>
                ) : (
                  '—'
                ),
                entry.sources.join('、') || '—',
                entry.recordCount,
              ],
              searchable: [entry.name, ...fieldNames, ...entry.sources, ...aliases],
              open: editable ? () => setEditing({ project: entry }) : undefined,
            };
          });

  return (
    <div className="project-catalog">
      <nav className="management-nav" aria-label="目录类别">
        {views.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-current={view === key ? 'true' : undefined}
            onClick={() => {
              setMessage('');
              setView(key);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {message && (
        <p className="project-catalog-feedback" role="status">
          {message}
        </p>
      )}
      {loadError && (
        <div className="management-notice" role="alert">
          {loadError}
          <button
            type="button"
            className="secondary-button"
            onClick={() => setRetry((value) => value + 1)}
          >
            重试
          </button>
        </div>
      )}
      {!catalog && !loadError && (
        <p className="management-notice" role="status">
          正在读取目录…
        </p>
      )}
      {catalog && (
        <ManagementTable
          key={view}
          title={title}
          rows={rows}
          rowActions={editable}
          rowActionLabel="编辑"
          columns={
            view === 'mappings'
              ? ['原始名称', '标准名称', '项目类型']
              : ['项目名称', '字段', '来源', '记录数']
          }
          filters={
            view === 'mappings'
              ? [
                  {
                    label: '项目类型',
                    options: [
                      ['training', kindLabel.training],
                      ['test', kindLabel.test],
                    ],
                  },
                ]
              : undefined
          }
          actions={
            editable &&
            view === 'mappings' && (
              <button
                className="primary-button" data-action="edit"
                type="button"
                aria-haspopup="dialog"
                onClick={() => setEditing({})}
              >
                <Plus size={16} aria-hidden="true" />
                新增映射
              </button>
            )
          }
        />
      )}
      {editing &&
        catalog &&
        ('project' in editing ? (
          <ManagementDrawer
            title={`编辑${kindLabel[editing.project.kind]}`}
            close={() => setEditing(undefined)}
          >
            <ProjectCatalogEditor
              project={editing.project}
              catalog={catalog}
              onClose={() => setEditing(undefined)}
              onSaved={() => saved('项目已保存。')}
            />
          </ManagementDrawer>
        ) : (
          <ManagementDrawer
            title={editing.mapping ? '编辑名称映射' : '新增名称映射'}
            close={() => setEditing(undefined)}
          >
            <MappingEditor
              mapping={editing.mapping}
              projects={projects}
              close={() => setEditing(undefined)}
              saved={saved}
            />
          </ManagementDrawer>
        ))}
    </div>
  );
}
