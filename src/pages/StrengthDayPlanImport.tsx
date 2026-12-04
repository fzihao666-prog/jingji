import { Download, Upload } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import type { Project } from '../types';

export function StrengthDayPlanImport({ project, teamId, teamName, onImported }: {
  project: Project;
  teamId: number | null;
  teamName?: string;
  onImported: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const feedbackId = useId();
  const [pending, setPending] = useState<'upload' | 'download'>();
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  function open() {
    if (fileInput.current) fileInput.current.value = '';
    setError('');
    setSuccess('');
    dialog.current?.showModal();
  }

  async function download() {
    setPending('download');
    setError('');
    try {
      await api.downloadStrengthDayPlanTemplate();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '模板下载失败，请重试。');
    } finally {
      setPending(undefined);
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (teamId === null || pending) return;
    const file = fileInput.current?.files?.[0];
    if (!file) return;
    setPending('upload');
    setError('');
    setSuccess('');
    try {
      const { imported, sets } = await api.importStrengthDayPlan(project, teamId, file);
      if (fileInput.current) fileInput.current.value = '';
      setSuccess(`已导入 ${imported} 份每日计划，共 ${sets} 组。`);
      onImported();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '训练计划导入失败，请重试。');
    } finally {
      setPending(undefined);
    }
  }

  return <>
    <button type="button" className="secondary-button" onClick={open}>
      <Upload size={16} aria-hidden="true" />导入训练计划
    </button>
    <dialog ref={dialog} className="strength-plan-dialog strength-plan-import-dialog" aria-labelledby={titleId}
      onCancel={event => { if (pending) event.preventDefault(); }}>
      <form onSubmit={upload}>
        <header>
          <h2 id={titleId}>导入体能训练计划</h2>
          <p>{teamId === null ? '请先在页面顶部选择队伍，再上传计划。' : `导入至${teamName ? `「${teamName}」` : '当前队伍'}。`}</p>
        </header>
        <div className="strength-plan-dialog-body strength-plan-import-body">
          <button type="button" className="secondary-button" disabled={Boolean(pending)} onClick={download}>
            <Download size={16} aria-hidden="true" />{pending === 'download' ? '下载中…' : '下载 Excel 模板'}
          </button>
          {teamId !== null && <label>
            训练计划文件（.xlsx，最大 2 MB）
            <input ref={fileInput} type="file" accept=".xlsx" required disabled={Boolean(pending)}
              aria-describedby={feedbackId} onChange={() => { setError(''); setSuccess(''); }} />
          </label>}
          <div id={feedbackId}>
            {error && <p role="alert">{error}</p>}
            <p role="status">{success}</p>
          </div>
        </div>
        <footer className="strength-plan-dialog-actions">
          <button type="button" className="secondary-button" disabled={Boolean(pending)}
            onClick={() => dialog.current?.close()}>关闭</button>
          {teamId !== null && <button type="submit" className="primary-button" disabled={Boolean(pending)}>
            <Upload size={16} aria-hidden="true" />{pending === 'upload' ? '导入中…' : '上传并导入'}
          </button>}
        </footer>
      </form>
    </dialog>
  </>;
}
