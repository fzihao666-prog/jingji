import { Download, Upload } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { StrengthPlanMissingAthletes } from '../components/StrengthPlanMissingAthletes';
import type { StrengthDayPlanMissingAthlete } from '../../shared/strength-day-plan';
import type { Project } from '../types';

export function StrengthDayPlanImport({ project, teamId, teamName, onImported }: {
  project: Project;
  teamId: number | null;
  teamName?: string;
  onImported: (createdAthletes: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const feedbackId = useId();
  const [pending, setPending] = useState<'upload' | 'download'>();
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [missing, setMissing] = useState<StrengthDayPlanMissingAthlete[]>([]);

  function open() {
    if (fileInput.current) fileInput.current.value = '';
    setError('');
    setSuccess('');
    setMissing([]);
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
      const result = await api.importStrengthDayPlan(project, teamId, file, missing.map(person => person.name));
      if ('missingAthletes' in result) {
        setMissing(result.missingAthletes);
        return;
      }
      const { imported, sets, createdAthletes = 0 } = result;
      if (fileInput.current) fileInput.current.value = '';
      setMissing([]);
      setSuccess(`${createdAthletes ? `已为 ${createdAthletes} 名运动员建档，` : ''}已导入 ${imported} 份每日计划，共 ${sets} 组。`);
      onImported(createdAthletes);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '训练计划导入失败，请重试。');
    } finally {
      setPending(undefined);
    }
  }

  return <>
    <button data-action="file" type="button" className="secondary-button" onClick={open}>
      <Upload size={16} aria-hidden="true" />导入训练计划
    </button>
    <dialog ref={dialog} className="strength-plan-dialog strength-plan-import-dialog" aria-labelledby={titleId}
      onCancel={event => { if (pending) event.preventDefault(); }}>
      <form onSubmit={upload}>
        <header>
          <h2 id={titleId}>{missing.length ? '确认建档并导入计划' : '导入体能训练计划'}</h2>
          <p>{teamId === null ? '请先在页面顶部选择队伍，再上传计划。' : `导入至${teamName ? `「${teamName}」` : '当前队伍'}。`}</p>
        </header>
        <div className="strength-plan-dialog-body strength-plan-import-body">
          <div className="strength-plan-import-controls" hidden={missing.length > 0}>
            <button data-action="file" type="button" className="secondary-button" disabled={Boolean(pending)} onClick={download}>
              <Download size={16} aria-hidden="true" />{pending === 'download' ? '下载中…' : '下载 Excel 模板'}
            </button>
            <label>
              训练计划文件（.xlsx，最大 2 MB）
              <input ref={fileInput} type="file" accept=".xlsx" required disabled={teamId === null || Boolean(pending)}
                aria-describedby={feedbackId} onChange={() => { setError(''); setSuccess(''); setMissing([]); }} />
            </label>
          </div>
          {missing.length > 0 && <StrengthPlanMissingAthletes people={missing} />}
          <div id={feedbackId}>
            {error && <p role="alert">{error}</p>}
            <p role="status">{success}</p>
          </div>
        </div>
        <footer className="strength-plan-dialog-actions">
          <button type="button" className="secondary-button" disabled={Boolean(pending)}
            onClick={() => {
              if (missing.length) {
                setMissing([]);
                setError('');
              } else dialog.current?.close();
            }}>{missing.length ? '返回' : '关闭'}</button>
          <button type="submit" className="primary-button" disabled={teamId === null || Boolean(pending)}>
            <Upload size={16} aria-hidden="true" />{pending === 'upload' ? '导入中…' : missing.length ? '确认建档并导入' : '上传并导入'}
          </button>
        </footer>
      </form>
    </dialog>
  </>;
}
