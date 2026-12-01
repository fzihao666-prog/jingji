import { useEffect, useState, type ReactNode } from 'react';
import { Download, Save } from 'lucide-react';
import { testTemplateIdentityHeaders, testTemplateHeaders, testTemplateInputColumns, type TestTemplatePreview } from '../../shared/test-template';
import { api } from '../api';
import type { Project } from '../types';
import { TemplateProjectPicker } from './TemplateProjectPicker';
import { TemplatePreviewColumns, TemplateWorkspace } from './TemplatePreviewDialog';

export function TestTemplatePanel({ project, team, onClose, onManageProjects, teamPicker }: {
  project: Project;
  team: string;
  onClose: () => void;
  onManageProjects: () => void;
  teamPicker?: (canLeave: () => boolean) => ReactNode;
}) {
  const [preview, setPreview] = useState<TestTemplatePreview | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [projectMode, setProjectMode] = useState(false);
  const [candidate, setCandidate] = useState('');
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void api.testTemplatePreview(project, team, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPreview(result);
      setCodes(result.codes);
      setLoaded(true);
    }).catch(cause => {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : '模板预览加载失败。');
      setLoaded(true);
    });
    return () => controller.abort();
  }, [project, retry, team]);

  const catalog = new Map(preview?.catalog.map(metric => [metric.code, metric]));
  const options = preview?.catalog.filter(metric => !codes.includes(metric.code) && (!projectMode || !metric.teamScoped)) ?? [];
  const groups = preview?.groups.filter(group => (!projectMode || !group.teamScoped) && group.codes.some(code => !codes.includes(code))) ?? [];
  const projectOptions = groups.map(group => ({ value: `group:${group.name}`, label: group.name, common: group.common }));
  const selectedGroup = groups.find(group => candidate === `group:${group.name}`);
  const selectedOption = options.find(metric => candidate === metric.code);
  const selected = codes.flatMap(code => catalog.get(code) ?? []);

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

  async function updateColumns(next: string[], message: string) {
    setCodes(next);
    if (!projectMode) {
      const config = await api.saveTestTemplateConfig(project, team, { action: 'team', codes: next });
      setPreview(current => current && { ...current, ...config });
      setCodes(config.codes);
    }
    setStatus(message);
  }

  function move(index: number, change: number) {
    const next = [...codes];
    [next[index], next[index + change]] = [next[index + change], next[index]];
    void run(() => updateColumns(next, 'Excel 列顺序已更新。'));
  }

  function configure(action: 'project' | 'team' | 'inherit') {
    void run(async () => {
      const config = await api.saveTestTemplateConfig(project, team,
        action === 'inherit' ? { action } : { action, codes });
      setPreview(current => current && { ...current, ...config });
      setCodes(action === 'project' ? config.projectCodes : config.codes);
      setStatus(action === 'project' ? '项目默认组合已保存。' : action === 'team' ? '测试模板已保存到本队。' : '本队已恢复项目默认组合。');
    });
  }

  const savedCodes = projectMode ? preview?.projectCodes : preview?.codes;
  const columnsChanged = Boolean(savedCodes && (codes.length !== savedCodes.length || codes.some((code, index) => code !== savedCodes[index])));

  const canLeave = () => !pending && (!columnsChanged || window.confirm('还有未保存的模板配置，确定放弃吗？'));

  return (
    <TemplateWorkspace title="测试项目与指标" team={team} athleteCount={preview?.athleteCount} busy={pending} onClose={() => { if (canLeave()) onClose(); }}
      error={error} status={status || (!loaded ? '正在加载测试指标…' : '')}
      preview={preview && <TemplatePreviewColumns headers={testTemplateHeaders(selected)}
        fixedColumns={testTemplateIdentityHeaders(selected).length} columnGroups={testTemplateInputColumns(selected).map(column => column.metricIndex)} busy={pending} onMove={move}
        onRemove={index => void run(() => updateColumns(codes.filter((_, position) => position !== index), 'Excel 列已移除。'))} />}
      actions={preview && <>
          {projectMode ? <button type="button" className="primary-button" disabled={pending || !codes.length} onClick={() => configure('project')}><Save size={16} aria-hidden />保存项目默认</button> : <>
            {columnsChanged && <button type="button" className="secondary-button" disabled={pending} onClick={() => configure('team')}>重试保存</button>}
            <button type="button" className="primary-button" disabled={pending || columnsChanged || !codes.length}
              onClick={() => void run(async () => { await api.downloadTestTemplate(project, team); setStatus('测试模板已下载。'); })}>
              <Download size={16} aria-hidden="true" />下载测试模板
            </button>
          </>}
      </>}>
      {teamPicker && <fieldset disabled={pending}>{teamPicker(canLeave)}</fieldset>}
      {loaded && !preview && <button type="button" className="secondary-button" onClick={() => {
        setLoaded(false);
        setError('');
        setRetry(value => value + 1);
      }}>重试</button>}
      {preview && <>
        {projectMode && <p>正在编辑运动项目的默认组合。</p>}
        <TemplateProjectPicker groups={[
          { label: '常用项目', options: projectOptions.filter(option => option.common) },
          { label: '已有项目', options: projectOptions.filter(option => !option.common) },
          { label: '单项指标', options: options.map(metric => ({
            value: metric.code, label: [
              metric.testProjectName, `${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`,
              metric.protocol, metric.testProjectName && metric.protocolVersion ? `第 ${metric.protocolVersion} 版` : '',
            ].filter(Boolean).join(' · '),
          })) },
        ]} value={candidate} onChange={setCandidate} disabled={pending}
          onAdd={() => {
            const chosen = selectedGroup?.codes ?? (selectedOption ? [selectedOption.code] : []);
            setCandidate('');
            void run(() => updateColumns([...new Set([...codes, ...chosen])], '已添加到 Excel 列。'));
          }} />
        <button type="button" className="secondary-button" disabled={pending} onClick={() => {
          if (canLeave()) onManageProjects();
        }}>管理测试项目</button>
        {!codes.length && <p>添加本次要测的项目，系统会生成填写列。</p>}
        <details>
          <summary>模板设置</summary>
          <div className="test-template-actions">
            {preview.canManageProject && <button type="button" className="secondary-button" disabled={pending} onClick={() => {
              if (!canLeave()) return;
              setProjectMode(!projectMode);
              setCodes(projectMode ? preview.codes : preview.projectCodes);
              setCandidate('');
              setStatus('');
            }}>{projectMode ? '返回队伍模板' : '编辑项目默认'}</button>}
            {!projectMode && preview.source === 'team' && <button type="button" className="secondary-button" disabled={pending} onClick={() => configure('inherit')}>恢复项目默认</button>}
          </div>
        </details>
        {!projectMode && columnsChanged && <p>Excel 列尚未保存，重试保存后即可下载。</p>}

      </>}
    </TemplateWorkspace>
  );
}
