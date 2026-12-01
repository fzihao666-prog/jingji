import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, Plus, Save } from 'lucide-react';
import {
  testTemplateIdentityHeaders, testTemplateHeaders, testTemplateInputColumns, type TestTemplatePreview,
} from '../../shared/test-template';
import { api, ApiRequestError } from '../api';
import type { Project } from '../types';
import { TemplateProjectPicker } from './TemplateProjectPicker';
import { TemplatePreviewColumns, TemplateWorkspace } from './TemplatePreviewDialog';

function templateError(cause: unknown, fallback: string) {
  if (cause instanceof ApiRequestError && cause.timedOut) return '模板请求超时，请重试。';
  if (cause instanceof ApiRequestError && cause.networkError) return '网络连接失败，请重试。';
  return cause instanceof Error ? cause.message : fallback;
}

const sameCodes = (left: string[], right: string[]) =>
  left.length === right.length && left.every((code, index) => code === right[index]);

export function TestTemplatePanel({ open, project, team, onClose, onManageProjects, teamPicker }: {
  open: boolean;
  project: Project;
  team: string;
  onClose: () => void;
  onManageProjects?: () => void;
  teamPicker?: (requestLeave: (action: () => void) => void) => ReactNode;
}) {
  const [preview, setPreview] = useState<TestTemplatePreview | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [selection, setSelection] = useState('team');
  const [name, setName] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const templateSelect = useRef<HTMLSelectElement>(null);
  const [candidate, setCandidate] = useState('');
  const [pending, setPending] = useState<'save' | 'download'>();
  const [leaveAction, setLeaveAction] = useState<() => void>();
  const keepEditingButton = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (leaveAction) keepEditingButton.current?.focus();
  }, [leaveAction]);

  useEffect(() => {
    if (!open || preview) return;
    const controller = new AbortController();
    void api.testTemplatePreview(project, team, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPreview(result);
      setCodes(result.codes);
      setSelection('team');
      setName('');
    }).catch(cause => {
      if (!controller.signal.aborted) setError(templateError(cause, '模板预览加载失败。'));
    });
    return () => controller.abort();
  }, [open, preview, project, retry, team]);

  const catalog = new Map(preview?.catalog.map(metric => [metric.code, metric]));
  const namedTemplates = preview?.namedTemplates ?? [];
  const template = namedTemplates.find(item => item.id === selection);
  const projectMode = selection === 'project';
  const namedMode = selection === 'new' || Boolean(template);
  const savedCodes = template?.codes ?? (projectMode ? preview?.projectCodes : namedMode ? [] : preview?.codes) ?? [];
  const unavailable = savedCodes.some(code => !catalog.has(code));
  const dirty = !sameCodes(codes, savedCodes.filter(code => catalog.has(code))) ||
    (namedMode && name !== (template?.name ?? ''));
  const controlsDisabled = Boolean(pending || leaveAction);

  function requestLeave(action: () => void) {
    if (pending === 'save') return;
    if (!dirty) {
      action();
      return;
    }
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLeaveAction(() => action);
  }

  function keepEditing() {
    setLeaveAction(undefined);
    requestAnimationFrame(() => previousFocus.current?.focus());
  }
  const options = preview?.catalog.filter(metric => !codes.includes(metric.code) && (!projectMode || !metric.teamScoped)) ?? [];
  const groups = preview?.groups.filter(group => (!projectMode || !group.teamScoped) && group.codes.some(code => !codes.includes(code))) ?? [];
  const projectOptions = groups.map(group => ({ value: `group:${group.name}`, label: group.name, common: group.common }));
  const selectedGroup = groups.find(group => candidate === `group:${group.name}`);
  const selectedOption = options.find(metric => candidate === metric.code);
  const selected = codes.flatMap(code => catalog.get(code) ?? []);

  function select(next: string) {
    const item = namedTemplates.find(entry => entry.id === next);
    setSelection(next);
    requestAnimationFrame(() => {
      if (next === 'new') nameInput.current?.focus();
      else templateSelect.current?.focus();
    });
    setName(item?.name ?? '');
    const saved = item?.codes ?? (next === 'project' ? preview?.projectCodes : next === 'team' ? preview?.codes : []);
    setCodes((saved ?? []).filter(code => catalog.has(code)));
    setCandidate('');
    setError('');
    setStatus(item?.codes.some(code => !catalog.has(code)) ? '部分指标已停用，保存剩余指标后可下载。' : '');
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
    if (selection !== 'team' && !codes.length) {
      setStatus('请至少加入一个测试项目或指标。');
      picker.current?.querySelector('select')?.focus();
      return;
    }
    if (!dirty && !unavailable && selection !== 'new') {
      setStatus('当前模板没有待保存的修改。');
      return;
    }
    void run(async () => {
      if (namedMode) {
        const { template: saved } = await api.saveNamedTestTemplate(project, team, name, codes, template);
        setPreview(current => current && {
          ...current,
          namedTemplates: [...current.namedTemplates.filter(item => item.id !== saved.id), saved]
            .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
        });
        setSelection(saved.id);
        setName(saved.name);
        setCodes(saved.codes);
      } else {
        const config = await api.saveTestTemplateConfig(project, team, { action: projectMode ? 'project' : 'team', codes });
        setPreview(current => current && { ...current, ...config });
        setCodes(projectMode ? config.projectCodes : config.codes);
      }
      setStatus('模板已保存。');
    });
  }

  function move(index: number, change: number) {
    setCodes(current => {
      const next = [...current];
      [next[index], next[index + change]] = [next[index + change], next[index]];
      return next;
    });
  }

  function resetEditor() {
    setPreview(null);
    setCodes([]);
    setSelection('team');
    setName('');
    setStatus('');
    setError('');
    setCandidate('');
  }

  function closePreview() {
    setLeaveAction(undefined);
    if (!dirty && !pending) resetEditor();
    onClose();
  }

  if (!open) return null;

  return (
    <TemplateWorkspace title="测试成绩模板" team={team} athleteCount={preview?.athleteCount}
      busy={false} onClose={closePreview}
      error={error} status={status || (!preview && !error ? '正在加载测试指标…' : '')}
      preview={preview && <TemplatePreviewColumns headers={testTemplateHeaders(selected)}
        fixedColumns={testTemplateIdentityHeaders(selected).length} columnGroups={testTemplateInputColumns(selected).map(column => column.metricIndex)}
        busy={controlsDisabled} onMove={move} onRemove={index => setCodes(codes.filter((_, position) => position !== index))} />}
      actions={preview && <>
        <button type="button" className="primary-button" disabled={controlsDisabled} onClick={save}>
          <Save size={16} aria-hidden />{pending === 'save' ? '正在保存…' : '保存模板'}
        </button>
        {!projectMode && <button type="button" className="secondary-button"
          disabled={controlsDisabled || dirty || unavailable || !codes.length || selection === 'new'}
          onClick={() => void run(async () => { await api.downloadTestTemplate(project, team, template); setStatus('测试模板已下载。'); }, 'download')}>
          <Download size={16} aria-hidden />{pending === 'download' ? '正在下载…' : '下载 Excel'}
        </button>}
      </>}>
      {leaveAction && (
        <section className="test-template-discard" aria-label="确认放弃模板修改">
          <p role="alert">还有未保存的模板修改。放弃后将继续刚才的操作。</p>
          <div className="test-template-actions">
            <button ref={keepEditingButton} type="button" className="secondary-button" onClick={keepEditing}>继续编辑</button>
            <button type="button" className="secondary-button" onClick={() => {
              setLeaveAction(undefined);
              leaveAction();
            }}>放弃修改</button>
          </div>
        </section>
      )}
      {teamPicker && <fieldset disabled={controlsDisabled}>{teamPicker(requestLeave)}</fieldset>}
      {error && <button type="button" className="secondary-button" disabled={controlsDisabled} onClick={() => requestLeave(() => {
        resetEditor();
        setRetry(value => value + 1);
      })}>重新加载模板</button>}
      {preview && <>
        <div className="test-template-actions">
          <label className="data-import-template-team">模板
            <select ref={templateSelect} value={selection} onChange={event => {
              const next = event.target.value;
              requestLeave(() => select(next));
            }} disabled={controlsDisabled}>
              <option value="team">队伍默认模板</option>
              {preview.canManageProject && <option value="project">运动项目默认模板</option>}
              {namedTemplates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              <option value="new">新建模板</option>
            </select>
          </label>
          <button type="button" className="secondary-button" disabled={controlsDisabled} onClick={() => requestLeave(() => select('new'))}>
            <Plus size={16} aria-hidden />新建模板
          </button>
        </div>
        {namedMode && <label className="data-import-template-team">模板名称
          <input ref={nameInput} value={name} onChange={event => setName(event.target.value)} maxLength={80} disabled={controlsDisabled} required />
        </label>}
        <div ref={picker}>
          <TemplateProjectPicker groups={[
            { label: '常用项目', options: projectOptions.filter(option => option.common) },
            { label: '已有项目', options: projectOptions.filter(option => !option.common) },
            { label: '单项指标', options: options.map(metric => ({
              value: metric.code, label: [
                metric.testProjectName, `${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`, metric.protocol,
                metric.testProjectName && metric.protocolVersion ? `第 ${metric.protocolVersion} 版` : '',
              ].filter(Boolean).join(' · '),
            })) },
          ]} value={candidate} onChange={setCandidate} disabled={controlsDisabled}
            onAdd={() => {
              const chosen = selectedGroup?.codes ?? (selectedOption ? [selectedOption.code] : []);
              setCodes(current => [...new Set([...current, ...chosen])]);
              setCandidate('');
            }} />
        </div>
        <div className="test-template-actions">
          {onManageProjects && <button type="button" className="secondary-button" disabled={controlsDisabled} onClick={() => requestLeave(() => {
            resetEditor();
            onManageProjects();
          })}>管理测试项目</button>}
          {selection === 'team' && preview.source === 'team' && <button type="button" className="secondary-button" disabled={controlsDisabled}
            onClick={() => requestLeave(() => {
              void run(async () => {
                const config = await api.saveTestTemplateConfig(project, team, { action: 'inherit' });
                setPreview(current => current && { ...current, ...config });
                setCodes(config.codes);
                setStatus('本队已恢复项目默认组合。');
              });
            })}>恢复项目默认</button>}
        </div>
      </>}
    </TemplateWorkspace>
  );
}
