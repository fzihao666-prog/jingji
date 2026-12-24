import { useEffect, useRef, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import {
  resolveTestTemplateField,
  testTemplateCombinationIssue,
  testTemplateFieldKey,
  testTemplateHeaders,
  testTemplateIdentityHeaders,
  testTemplateSelectionKey,
  type TestTemplateField,
  type TestTemplatePreview,
} from '../../shared/test-template';
import { api, ApiRequestError } from '../api';
import type { Project } from '../types';
import { TestTemplateColumnPicker } from './TestTemplateColumnPicker';
import { TestTemplateProjectList, type TemplateProjectSelection } from './TestTemplateProjectList';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';
import { readTestTemplateColumns, storeTestTemplateColumns } from './test-template-drafts';
import {
  appendProjectMetrics,
  moveTemplateProject,
  templateProjectKey,
} from './test-template-fields';

function templateError(cause: unknown, fallback: string) {
  if (cause instanceof ApiRequestError && cause.timedOut) return '模板请求超时，请重试。';
  if (cause instanceof ApiRequestError && cause.networkError) return '网络连接失败，请重试。';
  return cause instanceof Error ? cause.message : fallback;
}

export function TestTemplatePanel({
  open,
  project,
  team,
  teamId,
  ownerId,
  onClose,
}: {
  open: boolean;
  project: Project;
  team: string;
  teamId: number;
  ownerId: number;
  onClose: () => void;
}) {
  const [fields, setFields] = useState(() => readTestTemplateColumns(ownerId, project, teamId));
  const [preview, setPreview] = useState<TestTemplatePreview>();
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [needsReload, setNeedsReload] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  useEffect(
    () => storeTestTemplateColumns(ownerId, project, teamId, fields),
    [ownerId, project, teamId, fields]
  );
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void api
      .testTemplatePreview(project, team, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPreview(result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(templateError(cause, '测试项目加载失败。'));
      });
    return () => controller.abort();
  }, [open, project, retry, team]);

  if (!open) return null;
  const catalog = new Map(preview?.catalog.map((metric) => [metric.code, metric]));
  const groups = new Map(
    preview?.projectGroups.flatMap((group) => (group.id ? [[group.id, group] as const] : []))
  );
  const resolved = fields.map((field) => resolveTestTemplateField(field, catalog, groups));
  const visible = resolved.flatMap((metric, index) => (metric ? [{ metric, index }] : []));
  const metrics = visible.map((entry) => entry.metric);
  const invalid = fields.flatMap((field, index) => (resolved[index] ? [] : [{ field, index }]));
  const issue = testTemplateCombinationIssue(metrics, preview?.athleteCount);
  const used = new Set(fields.map(testTemplateFieldKey));
  const projects = new Map<string, TemplateProjectSelection>();
  for (const { metric, index } of visible) {
    const key = templateProjectKey(fields[index]);
    const entry = projects.get(key) ?? {
      id: key,
      name: groups.get(key)?.name ?? metric.testProjectName ?? metric.label,
      options: [],
    };
    entry.options.push({
      code: metric.code,
      label: metric.label,
      unit: metric.unit,
      selected: true,
    });
    projects.set(key, entry);
  }
  for (const entry of projects.values()) {
    for (const code of groups.get(entry.id)?.codes ?? []) {
      const metric = catalog.get(code);
      if (metric && !used.has(testTemplateFieldKey({ code, projectId: entry.id }))) {
        entry.options.push({ code, label: metric.label, unit: metric.unit, selected: false });
      }
    }
  }
  const choices = [...groups].flatMap(([id, group]) => {
    const available = group.codes.filter(
      (code) => catalog.has(code) && !used.has(testTemplateFieldKey({ code, projectId: id }))
    );
    return available.length
      ? [{ id, name: group.name, indicators: available.map((code) => catalog.get(code)!.label) }]
      : [];
  });

  function updateColumns(next: TestTemplateField[]) {
    setFields(next);
    setError('');
    setStatus('');
  }

  function applySelection(next: TestTemplateField[]) {
    const nextMetrics = next.flatMap((field) => {
      const metric = resolveTestTemplateField(field, catalog, groups);
      return metric ? [metric] : [];
    });
    const limit = testTemplateCombinationIssue(nextMetrics, preview?.athleteCount);
    if (limit) {
      setError(limit);
      return false;
    }
    updateColumns(next);
    return true;
  }

  function choose(id: string) {
    const group = groups.get(id);
    if (!group) return false;
    const added = group.codes
      .filter((code) => catalog.has(code))
      .map((code) => ({ code, projectId: id }))
      .filter((field) => !used.has(testTemplateFieldKey(field)));
    if (!added.length || !applySelection(appendProjectMetrics(fields, id, added))) return false;
    setStatus(`已加入${group.name}的 ${added.length} 个指标。`);
    return true;
  }

  function focusSearch() {
    search.current?.focus({ preventScroll: true });
    search.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function moveProject(id: string, neighbor: string, direction: -1 | 1) {
    updateColumns(moveTemplateProject(fields, id, neighbor, direction));
    setStatus(`已调整${projects.get(id)?.name ?? '测试项目'}的列顺序。`);
  }

  function removeProject(id: string) {
    updateColumns(fields.filter((field) => templateProjectKey(field) !== id));
    focusSearch();
    setStatus(`已移除${projects.get(id)?.name ?? '测试项目'}。`);
  }

  function toggleMetric(id: string, code: string, selected: boolean) {
    if (selected) {
      if (!projects.has(id) || !groups.get(id)?.codes.includes(code)) return;
      applySelection(appendProjectMetrics(fields, id, [{ code, projectId: id }]));
      return;
    }
    const index = fields.findIndex(
      (field) => templateProjectKey(field) === id && field.code === code
    );
    if (index < 0) return;
    if (projects.get(id)?.options.filter((option) => option.selected).length === 1) focusSearch();
    remove(index);
  }

  function moveMetric(id: string, code: string, neighbor: string) {
    const from = fields.findIndex(
      (field) => templateProjectKey(field) === id && field.code === code
    );
    const to = fields.findIndex(
      (field) => templateProjectKey(field) === id && field.code === neighbor
    );
    if (from < 0 || to < 0) return;
    const next = [...fields];
    [next[from], next[to]] = [next[to], next[from]];
    updateColumns(next);
  }

  function remove(index: number) {
    updateColumns(fields.filter((_, position) => position !== index));
  }

  function reload() {
    setPreview(undefined);
    setNeedsReload(false);
    setError('');
    setStatus('');
    setRetry((value) => value + 1);
  }

  async function download() {
    if (!preview || !fields.length || issue || invalid.length || pending) return;
    setPending(true);
    setError('');
    setStatus('');
    try {
      await api.downloadTestTemplate(project, team, fields, testTemplateSelectionKey(metrics));
      setStatus('测试模板已下载。');
    } catch (cause) {
      setError(templateError(cause, '模板下载失败，请重试。'));
      setNeedsReload(cause instanceof ApiRequestError && cause.status === 409);
    } finally {
      setPending(false);
    }
  }

  const headers = testTemplateHeaders(metrics).slice(1);
  const fixedColumns = testTemplateIdentityHeaders(metrics).length - 1;
  return (
    <TemplatePreviewDialog
      title="测试成绩模板"
      subtitle={preview ? `${team} · 预填 ${preview.athleteCount} 名运动员` : team}
      className="test-template-workspace"
      busy={pending}
      onClose={() => {
        setPreview(undefined);
        setNeedsReload(false);
        setError('');
        setStatus('');
        onClose();
      }}
      footer={
        <>
          <span className="test-template-count">
            {projects.size} 个测试项目 · {headers.length - fixedColumns} 个成绩列
          </span>
          <button data-action="file"
            type="button"
            className="primary-button"
            disabled={
              !preview ||
              pending ||
              needsReload ||
              !fields.length ||
              Boolean(issue) ||
              !!invalid.length
            }
            onClick={() => void download()}
          >
            <Download size={16} aria-hidden />
            {pending ? '正在下载…' : '下载 Excel'}
          </button>
        </>
      }
    >
      <section className="test-template-config" aria-label="模板配置">
        <div className="test-template-config-heading">
          <h3>已选测试项目</h3>
          <button data-action="edit"
            type="button"
            className="secondary-button"
            disabled={!preview || pending || !choices.length}
            onClick={focusSearch}
          >
            <Plus size={16} aria-hidden />
            添加测试项目
          </button>
        </div>
        {projects.size > 0 && (
          <TestTemplateProjectList
            projects={[...projects.values()]}
            disabled={pending}
            onMove={moveProject}
            onRemove={removeProject}
            onToggle={toggleMetric}
            onMoveMetric={moveMetric}
          />
        )}
        <TestTemplateColumnPicker
          headers={headers}
          fixedColumns={fixedColumns}
          choices={choices}
          disabled={!preview || pending}
          onChoose={choose}
          inputRef={search}
        />
      </section>
      <div className="test-template-feedback" role="status">
        {status || (!preview && !error ? '正在加载测试项目…' : '')}
      </div>
      {error && <p role="alert">{error}</p>}
      {(needsReload || (!preview && error)) && (
        <button type="button" className="secondary-button" disabled={pending} onClick={reload}>
          重新加载测试项目
        </button>
      )}
      {issue && <p role="alert">{issue}</p>}
      {invalid.length > 0 && preview && (
        <section className="test-template-discard" aria-label="不可用的列">
          <p role="alert">以下指标已停用或移出测试项目，移除后即可下载。</p>
          {invalid.map(({ index, field }) => (
            <button data-action="danger"
              key={testTemplateFieldKey(field)}
              type="button"
              className="secondary-button"
              onClick={() => {
                remove(index);
                focusSearch();
              }}
            >
              移除第 {index + 1} 个指标 · {catalog.get(field.code)?.label ?? field.code}
            </button>
          ))}
        </section>
      )}
    </TemplatePreviewDialog>
  );
}
