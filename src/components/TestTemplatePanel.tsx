import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, Plus, Save } from 'lucide-react';
import {
  testTemplateIdentityHeaders, testTemplateHeaders, testTemplateInputColumns, type TestTemplatePreview,
} from '../../shared/test-template';
import { api } from '../api';
import type { Project } from '../types';
import { TemplateProjectPicker } from './TemplateProjectPicker';
import { TemplatePreviewColumns, TemplateWorkspace } from './TemplatePreviewDialog';

const sameCodes = (left: string[], right: string[]) =>
  left.length === right.length && left.every((code, index) => code === right[index]);

export function TestTemplatePanel({ project, team, onClose, onManageProjects, teamPicker }: {
  project: Project;
  team: string;
  onClose: () => void;
  onManageProjects?: () => void;
  teamPicker?: (canLeave: () => boolean) => ReactNode;
}) {
  const [preview, setPreview] = useState<TestTemplatePreview | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [selection, setSelection] = useState('team');
  const [name, setName] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const [candidate, setCandidate] = useState('');
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void api.testTemplatePreview(project, team, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPreview(result);
      setCodes(result.codes);
      setSelection('team');
      setName('');
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '模板预览加载失败。');
    });
    return () => controller.abort();
  }, [project, retry, team]);

  const catalog = new Map(preview?.catalog.map(metric => [metric.code, metric]));
  const namedTemplates = preview?.namedTemplates ?? [];
  const template = namedTemplates.find(item => item.id === selection);
  const projectMode = selection === 'project';
  const namedMode = selection === 'new' || Boolean(template);
  const savedCodes = template?.codes ?? (projectMode ? preview?.projectCodes : namedMode ? [] : preview?.codes) ?? [];
  const dirty = !sameCodes(codes, savedCodes) || (namedMode && name !== (template?.name ?? ''));
  const canLeave = () => !pending && (!dirty || window.confirm('还有未保存的模板配置，确定放弃吗？'));
  const options = preview?.catalog.filter(metric => !codes.includes(metric.code) && (!projectMode || !metric.teamScoped)) ?? [];
  const groups = preview?.groups.filter(group => (!projectMode || !group.teamScoped) && group.codes.some(code => !codes.includes(code))) ?? [];
  const projectOptions = groups.map(group => ({ value: `group:${group.name}`, label: group.name, common: group.common }));
  const selectedGroup = groups.find(group => candidate === `group:${group.name}`);
  const selectedOption = options.find(metric => candidate === metric.code);
  const selected = codes.flatMap(code => catalog.get(code) ?? []);

  function select(next: string) {
    if (!canLeave()) return;
    const item = namedTemplates.find(entry => entry.id === next);
    setSelection(next);
    if (next === 'new') requestAnimationFrame(() => nameInput.current?.focus());
    setName(item?.name ?? '');
    const saved = item?.codes ?? (next === 'project' ? preview?.projectCodes : next === 'team' ? preview?.codes : []);
    setCodes((saved ?? []).filter(code => catalog.has(code)));
    setCandidate('');
    setError('');
    setStatus(item?.codes.some(code => !catalog.has(code)) ? '部分指标已停用，保存剩余指标后可下载。' : '');
  }

  async function run(operation: () => Promise<void>) {
    setPending(true);
    setError('');
    setStatus('');
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请重试。');
    } finally {
      setPending(false);
    }
  }

  function save() {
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

  const canSave = dirty && (!namedMode || Boolean(name.trim())) && (codes.length > 0 || selection === 'team');
  return (
    <TemplateWorkspace title="测试成绩模板" team={team} athleteCount={preview?.athleteCount} busy={pending}
      onClose={() => { if (canLeave()) onClose(); }}
      error={error} status={status || (!preview && !error ? '正在加载测试指标…' : '')}
      preview={preview && <TemplatePreviewColumns headers={testTemplateHeaders(selected)}
        fixedColumns={testTemplateIdentityHeaders(selected).length} columnGroups={testTemplateInputColumns(selected).map(column => column.metricIndex)}
        busy={pending} onMove={move} onRemove={index => setCodes(codes.filter((_, position) => position !== index))} />}
      actions={preview && <>
        <button type="button" className="primary-button" disabled={pending || !canSave} onClick={save}>
          <Save size={16} aria-hidden />保存模板
        </button>
        {!projectMode && <button type="button" className="secondary-button"
          disabled={pending || dirty || !codes.length || selection === 'new'}
          onClick={() => void run(async () => { await api.downloadTestTemplate(project, team, template); setStatus('测试模板已下载。'); })}>
          <Download size={16} aria-hidden />下载 Excel
        </button>}
      </>}>
      {teamPicker && <fieldset disabled={pending}>{teamPicker(canLeave)}</fieldset>}
      {error && <button type="button" className="secondary-button" disabled={pending} onClick={() => {
        if (!canLeave()) return;
        setPreview(null);
        setCodes([]);
        setSelection('team');
        setName('');
        setStatus('');
        setError('');
        setCandidate('');
        setRetry(value => value + 1);
      }}>重新加载模板</button>}
      {preview && <>
        <div className="test-template-actions">
          <label className="data-import-template-team">模板
            <select value={selection} onChange={event => select(event.target.value)} disabled={pending}>
              <option value="team">队伍默认模板</option>
              {preview.canManageProject && <option value="project">运动项目默认模板</option>}
              {namedTemplates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              {selection === 'new' && <option value="new">新建模板</option>}
            </select>
          </label>
          <button type="button" className="secondary-button" disabled={pending || selection === 'new'} onClick={() => select('new')}>
            <Plus size={16} aria-hidden />新建模板
          </button>
        </div>
        {namedMode && <label className="data-import-template-team">模板名称
          <input ref={nameInput} value={name} onChange={event => setName(event.target.value)} maxLength={80} disabled={pending} required />
        </label>}
        <TemplateProjectPicker groups={[
          { label: '常用项目', options: projectOptions.filter(option => option.common) },
          { label: '已有项目', options: projectOptions.filter(option => !option.common) },
          { label: '单项指标', options: options.map(metric => ({
            value: metric.code, label: [
              metric.testProjectName, `${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`, metric.protocol,
              metric.testProjectName && metric.protocolVersion ? `第 ${metric.protocolVersion} 版` : '',
            ].filter(Boolean).join(' · '),
          })) },
        ]} value={candidate} onChange={setCandidate} disabled={pending}
          onAdd={() => {
            const chosen = selectedGroup?.codes ?? (selectedOption ? [selectedOption.code] : []);
            setCodes(current => [...new Set([...current, ...chosen])]);
            setCandidate('');
          }} />
        <div className="test-template-actions">
          {onManageProjects && <button type="button" className="secondary-button" disabled={pending} onClick={() => {
            if (canLeave()) onManageProjects();
          }}>管理测试项目</button>}
          {selection === 'team' && preview.source === 'team' && <button type="button" className="secondary-button" disabled={pending}
            onClick={() => {
              if (!canLeave()) return;
              void run(async () => {
                const config = await api.saveTestTemplateConfig(project, team, { action: 'inherit' });
                setPreview(current => current && { ...current, ...config });
                setCodes(config.codes);
                setStatus('本队已恢复项目默认组合。');
              });
            }}>恢复项目默认</button>}
        </div>
      </>}
    </TemplateWorkspace>
  );
}
