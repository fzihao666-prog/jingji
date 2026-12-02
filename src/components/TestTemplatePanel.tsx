import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, Plus, Save } from 'lucide-react';
import {
  resolveTestTemplateField, testTemplateCombinationIssue, testTemplateFieldKey, testTemplateHeaders,
  testTemplateIdentityHeaders, testTemplateInputColumns, testTemplateSelectionKey,
  type TestTemplateField, type TestTemplatePreview,
} from '../../shared/test-template';
import { api, ApiRequestError } from '../api';
import type { Project } from '../types';
import { TemplateProjectPicker } from './TemplateProjectPicker';
import { TemplatePreviewColumns, TemplateWorkspace } from './TemplatePreviewDialog';
import {
  readTestTemplateDrafts, storeTestTemplateDrafts, testTemplateDraftBaseline,
  testTemplateDraftKey, type TestTemplateDraft,
} from './test-template-drafts';

function templateError(cause: unknown, fallback: string) {
  if (cause instanceof ApiRequestError && cause.timedOut) return '模板请求超时，请重新加载并核对保存结果。';
  if (cause instanceof ApiRequestError && cause.networkError) return '网络连接失败，请重试。';
  return cause instanceof Error ? cause.message : fallback;
}

export function TestTemplatePanel({ open, project, team, teamId, ownerId, onClose, onManageProjects, teamPicker }: {
  open: boolean;
  project: Project;
  team: string;
  teamId: number;
  ownerId: number;
  onClose: () => void;
  onManageProjects?: () => void;
  teamPicker?: ReactNode;
}) {
  const key = testTemplateDraftKey(ownerId, project, teamId);
  const [session, setSession] = useState(() => readTestTemplateDrafts(key));
  const { selection, drafts } = session;
  const [preview, setPreview] = useState<TestTemplatePreview>();
  const [candidate, setCandidate] = useState('');
  const [pending, setPending] = useState<'save' | 'download'>();
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const templateSelect = useRef<HTMLSelectElement>(null);

  useEffect(() => storeTestTemplateDrafts(key, session), [key, session]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void api.testTemplatePreview(project, team, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPreview(result);
      setLoaded(true);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(templateError(cause, '模板预览加载失败。'));
    });
    return () => controller.abort();
  }, [open, project, retry, team]);

  const activeCatalog = new Map(preview?.catalog.map(metric => [metric.code, metric]));
  const namedTemplates = preview?.namedTemplates ?? [];
  const template = namedTemplates.find(item => item.id === selection);
  const projectMode = selection === 'project';
  const namedMode = selection !== 'team' && !projectMode;
  const draft = drafts[selection];
  const savedFields = (projectMode ? preview?.projectFields
    : namedMode ? template?.fields ?? template?.codes.map(code => ({ code })) : preview?.fields) ?? [];
  const savedName = template?.name ?? '';
  const fields = draft?.fields ?? savedFields;
  const name = draft?.name ?? savedName;
  const baseline = testTemplateDraftBaseline(savedName, savedFields, template?.revision);
  const groups = (preview?.projectGroups ?? []).filter(group => !projectMode || !group.teamScoped);
  const groupsById = new Map(groups.map(group => [group.id!, group]));
  const catalog = projectMode ? new Map([...activeCatalog].filter(([, metric]) => !metric.teamScoped)) : activeCatalog;
  const metrics = fields.map(field => resolveTestTemplateField(field, catalog, groupsById));
  const visible = metrics.flatMap((metric, index) => metric ? [{ metric, index }] : []);
  const selected = visible.map(entry => entry.metric);
  const invalid = fields.flatMap((field, index) => metrics[index] ? [] : [{
    index, field, label: draft?.metrics[testTemplateFieldKey(field)]?.label ?? activeCatalog.get(field.code)?.label,
  }]);
  const changedMetrics = draft ? visible.filter(({ metric, index }) => {
    const old = draft.metrics[testTemplateFieldKey(fields[index])];
    return old && old.definition !== testTemplateSelectionKey([metric]);
  }) : [];
  const conflict = Boolean(draft && (draft.baseline !== baseline || changedMetrics.length));
  const issue = testTemplateCombinationIssue(selected, preview?.athleteCount);
  const disabled = !loaded || Boolean(pending);
  const used = new Set(fields.map(testTemplateFieldKey));
  const groupChoices = groups.map(group => ({
    ...group, value: `group:${group.id}`, label: group.name,
    fields: group.codes.map(code => ({ code, projectId: group.id })),
  })).filter(group => group.fields.some(field => !used.has(testTemplateFieldKey(field))));
  const metricChoices = [...catalog.values()].filter(metric => !used.has(testTemplateFieldKey({ code: metric.code })));
  const pickGroup = groupChoices.find(group => group.value === candidate);
  const pickMetric = metricChoices.find(metric => metric.code === candidate);

  function select(next: string) {
    setSession(current => ({ ...current, selection: next }));
    setCandidate('');
    setError('');
    setStatus('');
    requestAnimationFrame(() => {
      if (next === 'new') nameInput.current?.focus();
      else templateSelect.current?.focus();
    });
  }

  function edit(nextName: string, nextFields: TestTemplateField[], rebase = false) {
    const descriptions: TestTemplateDraft['metrics'] = rebase ? {} : { ...draft?.metrics };
    for (const field of nextFields) {
      const fieldKey = testTemplateFieldKey(field);
      const metric = resolveTestTemplateField(field, catalog, groupsById);
      if (metric && !descriptions[fieldKey])
        descriptions[fieldKey] = { label: metric.label, definition: testTemplateSelectionKey([metric]) };
      else if (rebase && draft?.metrics[fieldKey]) descriptions[fieldKey] = draft.metrics[fieldKey];
    }
    setSession(current => ({
      ...current, drafts: {
        ...current.drafts,
        [selection]: { name: nextName, fields: nextFields, baseline: rebase ? baseline : draft?.baseline ?? baseline, metrics: descriptions },
      },
    }));
    setStatus('');
    setError('');
  }

  function clearDraft(next = selection) {
    setSession(current => {
      const remaining = { ...current.drafts };
      delete remaining[selection];
      return { selection: next, drafts: remaining };
    });
  }

  function refresh() {
    setLoaded(false);
    setError('');
    setStatus('');
    setRetry(value => value + 1);
  }

  async function run(operation: () => Promise<void>, kind: 'save' | 'download' = 'save') {
    setPending(kind);
    setError('');
    setStatus('');
    try {
      await operation();
    } catch (cause) {
      setError(templateError(cause, '操作失败，请重试。'));
    } finally {
      setPending(undefined);
    }
  }

  function save() {
    setError('');
    if (namedMode && !name.trim()) {
      setStatus('请填写模板名称。');
      nameInput.current?.focus();
      return;
    }
    if (projectMode && !fields.length) {
      setStatus('请至少加入一个测试项目或指标。');
      return;
    }
    if (invalid.length || issue || conflict) return;
    if (!draft && selection !== 'new') {
      setStatus('当前模板没有待保存的修改。');
      return;
    }
    void run(async () => {
      if (namedMode) {
        const { template: saved } = await api.saveNamedTestTemplate(project, team, name, fields, template);
        setPreview(current => current && {
          ...current,
          namedTemplates: [...current.namedTemplates.filter(item => item.id !== saved.id), saved]
            .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
        });
        clearDraft(saved.id);
        setStatus(fields.length ? '模板已保存。' : '模板名称已保存，加入指标后即可下载。');
      } else {
        const config = await api.saveTestTemplateConfig(project, team, {
          action: projectMode ? 'project' : 'team', fields, expectedFields: savedFields,
        });
        setPreview(current => current && { ...current, ...config });
        clearDraft();
        setStatus('模板已保存。');
      }
    });
  }

  function addFields() {
    const next = pickGroup?.fields ?? (pickMetric ? [{ code: pickMetric.code }] : []);
    edit(name, [...fields, ...next.filter(field => !used.has(testTemplateFieldKey(field)))]);
    setCandidate('');
  }

  function move(group: number, change: number) {
    const from = visible[group].index;
    const to = visible[group + change].index;
    const next = [...fields];
    [next[from], next[to]] = [next[to], next[from]];
    edit(name, next);
  }

  if (!open) return null;
  const canDownload = !disabled && !draft && !invalid.length && !issue && Boolean(fields.length) && selection !== 'new';

  return (
    <TemplateWorkspace title="测试成绩模板" team={team} athleteCount={preview?.athleteCount}
      busy={false} onClose={() => { setLoaded(false); onClose(); }}
      error={error} status={status || (!loaded && !error ? '正在加载测试指标…' : '')}
      preview={preview && <TemplatePreviewColumns headers={testTemplateHeaders(selected).slice(1)}
        fixedColumns={testTemplateIdentityHeaders(selected).length - 1} columnGroups={testTemplateInputColumns(selected).map(column => column.metricIndex)}
        busy={disabled} onMove={move}
        onRemove={index => edit(name, fields.filter((_, position) => position !== visible[index].index))} />}
      actions={preview && <>
        <button type="button" className="primary-button" disabled={disabled || conflict || Boolean(issue) || Boolean(invalid.length)} onClick={save}>
          <Save size={16} aria-hidden />{pending === 'save' ? '正在保存…' : '保存模板'}
        </button>
        {!projectMode && <button type="button" className="secondary-button"
          disabled={!canDownload}
          onClick={() => void run(async () => {
            await api.downloadTestTemplate(project, team, testTemplateSelectionKey(selected), template);
            setStatus('测试模板已下载。');
          }, 'download')}>
          <Download size={16} aria-hidden />{pending === 'download' ? '正在下载…' : '下载 Excel'}
        </button>}
      </>}>
      {teamPicker && <fieldset disabled={Boolean(pending)}>{teamPicker}</fieldset>}
      {error && <button type="button" className="secondary-button" disabled={Boolean(pending)} onClick={refresh}>重新加载模板</button>}
      {conflict && <section className="test-template-discard" aria-label="模板版本冲突">
        <p role="alert">模板配置或指标定义已更新，本地修改已保留。</p>
        {changedMetrics.length > 0 && <p>已变化的指标：{changedMetrics.map(({ metric }) => metric.label).join('、')}</p>}
        <div className="test-template-actions">
          <button type="button" className="secondary-button" disabled={disabled} onClick={() => edit(name, fields, true)}>确认继续使用本地设置</button>
          <button type="button" className="secondary-button" disabled={disabled} onClick={() => clearDraft()}>放弃修改，使用最新版本</button>
        </div>
      </section>}
      {invalid.length > 0 && <section className="test-template-discard" aria-label="不可用字段">
        <p role="alert">下列字段已停用、移出原测试项目或不适用于当前范围。</p>
        {invalid.map(({ index, label, field }) => (
          <button key={testTemplateFieldKey(field)} type="button" className="secondary-button" disabled={disabled}
            onClick={() => edit(name, fields.filter((_, position) => position !== index))}>
            移除第 {index + 1} 项{label ? ` · ${label}` : ''}
          </button>
        ))}
      </section>}
      {issue && <p role="alert">{issue}</p>}
      {preview && <>
        <div className="test-template-actions">
          <label className="data-import-template-team">模板
            <select ref={templateSelect} value={selection} onChange={event => select(event.target.value)} disabled={disabled}>
              <option value="team">队伍默认模板</option>
              {(preview.canManageProject || projectMode) && <option value="project">运动项目默认模板</option>}
              {namedTemplates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              <option value="new">新建模板</option>
            </select>
          </label>
          <button type="button" className="secondary-button" disabled={disabled} onClick={() => select('new')}>
            <Plus size={16} aria-hidden />新建模板
          </button>
        </div>
        {namedMode && <label className="data-import-template-team">模板名称
          <input ref={nameInput} value={name} onChange={event => edit(event.target.value, fields)}
            maxLength={80} disabled={disabled} required />
        </label>}
        {namedMode && !fields.length && <p>可先保存名称，加入指标后再下载 Excel。</p>}
        {!projectMode && draft && fields.length > 0 && !conflict && !issue && !invalid.length && <p>保存修改后可下载 Excel。</p>}
        <TemplateProjectPicker groups={[
          { label: '常用项目', options: groupChoices.filter(option => option.common) },
          { label: '已有项目', options: groupChoices.filter(option => !option.common) },
          { label: '单项指标', options: metricChoices.map(metric => ({
            value: metric.code, label: [
              metric.testProjectName, `${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`, metric.protocol,
              metric.testProjectName && metric.protocolVersion ? `第 ${metric.protocolVersion} 版` : '',
            ].filter(Boolean).join(' · '),
          })) },
        ]} value={candidate} onChange={setCandidate} disabled={disabled} onAdd={addFields} />
        <div className="test-template-actions">
          {onManageProjects && <button type="button" className="secondary-button" disabled={disabled} onClick={() => { setLoaded(false); onManageProjects(); }}>管理测试项目</button>}
          {selection === 'team' && preview.source === 'team' && <button type="button" className="secondary-button" disabled={disabled}
            onClick={() => void run(async () => {
              const config = await api.saveTestTemplateConfig(project, team, { action: 'inherit', expectedFields: savedFields });
              setPreview(current => current && { ...current, ...config });
              setStatus('本队已恢复项目默认组合。');
            })}>恢复项目默认</button>}
        </div>
      </>}
    </TemplateWorkspace>
  );
}
