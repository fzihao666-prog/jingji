import { useEffect, useId, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { api } from '../api';
import type { Project, ProjectTeam } from '../types';
import { projectCapability } from '../../shared/projects';
import type {
  TeamTrainingColumnMapping,
  TeamTrainingImportResult,
  TeamTrainingUnknownColumn,
} from '../../shared/team-training-stats';
import { TeamTrainingPlanDialog } from './TeamTrainingPlanDialog';
import type {
  TrainingPreview,
  TrainingConfirmation,
  TrainingReview,
} from '../../shared/team-training-stats';
import './TeamTrainingStats.css';

export function TeamTrainingImport({
  project,
  team,
  disabled,
  onBusyChange,
  onView,
}: {
  project: Project;
  team: ProjectTeam | undefined;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onView: (id: number, date: string | null, plan?: boolean) => void;
}) {
  const groupFields = [
    {
      key: 'lessonGroup',
      label: '主辅分组',
      choices: [
        ['main', '主课'],
        ['auxiliary', '辅课'],
      ],
    },
    ...(projectCapability(project)
      ? [
          {
            key: 'waterGroup',
            label: '水陆分组',
            choices: [
              ['water', '水上'],
              ['land', '陆上'],
            ],
          } as const,
        ]
      : []),
  ] as const;
  const [preview, setPreview] = useState<TrainingPreview>();
  const [review, setReview] = useState<TrainingReview>();
  const [pendingFile, setPendingFile] = useState<File>();
  const [columns, setColumns] = useState<TeamTrainingUnknownColumn[]>([]);
  const [mappings, setMappings] = useState<Record<string, TeamTrainingColumnMapping>>({});
  const [receipt, setReceipt] =
    useState<Extract<TeamTrainingImportResult, { status: 'imported' }>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const needsMapping = Boolean(pendingFile && columns.length);

  useEffect(() => {
    const modal = dialog.current;
    if (needsMapping && !modal?.open) modal?.showModal();
    if (!needsMapping && modal?.open) {
      modal.close();
      uploadButton.current?.focus();
    }
  }, [needsMapping]);

  function cancelMapping() {
    if (pending.current) return;
    setPreview(undefined);
    setReview(undefined);
    setPendingFile(undefined);
    setColumns([]);
    setMappings({});
    setError('');
  }

  const templateName = projectCapability(project)
    ? '竞迹队伍训练统计模板（水上）.xlsx'
    : '竞迹队伍训练统计模板（通用）.xlsx';

  async function upload(
    file: File,
    choices: Record<string, TeamTrainingColumnMapping> = {},
    confirmation?: TrainingConfirmation
  ) {
    if (!team || pending.current) return;
    pending.current = true;
    setError('');
    setBusy(true);
    onBusyChange(true);
    setReceipt(undefined);
    try {
      const result = await api.importTeamTrainingStats(
        file,
        project,
        team.id,
        choices,
        confirmation
      );
      if (result.status === 'review') {
        setReview(result);
        return;
      }
      setReview(undefined);
      if (result.status === 'preview') {
        setPendingFile(file);
        setColumns([]);
        setMappings(choices);
        setPreview(result);
        return;
      }
      setPreview(undefined);
      if (result.status === 'mapping_required') {
        setPendingFile(file);
        setColumns(result.columns);
        setMappings(
          Object.fromEntries(
            result.columns.map((column) => [
              column.key,
              {
                category:
                  column.category ??
                  (column.unit ? column.label.slice(0, -column.unit.length - 3) : column.label),
                unit: column.unit,
              },
            ])
          )
        );
      } else {
        setPendingFile(undefined);
        setColumns([]);
        setReceipt(result);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '队伍训练数据导入失败。');
    } finally {
      pending.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  return (
    <div className="team-training-import" aria-busy={busy}>
      <div className="team-training-controls">
        {!team && <span>请先在页面顶部选择队伍</span>}
        <button
          type="button"
          className="primary-button"
          disabled={busy || disabled || !team}
          ref={uploadButton}
          onClick={() => fileInput.current?.click()}
        >
          <Upload size={16} aria-hidden="true" />
          {busy ? '正在导入…' : '上传队伍训练 Excel'}
        </button>
        <a
          className="secondary-button"
          href={`${import.meta.env.BASE_URL}templates/${encodeURIComponent(templateName)}`}
          download={templateName}
        >
          <Download size={16} aria-hidden="true" />
          下载模板
        </a>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".xls,.xlsx"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setColumns([]);
            setPendingFile(undefined);
            void upload(file);
          }}
        />
      </div>
      {preview && team && pendingFile && (
        <TeamTrainingPlanDialog
          key={JSON.stringify(preview.rows)}
          preview={preview}
          team={team.name}
          review={review}
          error={error}
          busy={busy}
          onCancel={cancelMapping}
          onBack={() => {
            setReview(undefined);
            setError('');
          }}
          onRefresh={() => void upload(pendingFile, mappings)}
          onConfirm={(input) => void upload(pendingFile, mappings, input)}
        />
      )}
      {error && !preview && !needsMapping && <p role="alert">{error}</p>}
      <dialog
        ref={dialog}
        className="team-training-mapping-dialog"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onCancel={(event) => {
          event.preventDefault();
          cancelMapping();
        }}
      >
        {needsMapping && pendingFile && (
          <form
            className="team-training-mappings"
            onSubmit={(event) => {
              event.preventDefault();
              if (!disabled) void upload(pendingFile, mappings);
            }}
          >
            <h3 id={titleId}>确认队伍训练列映射</h3>
            <p id={descriptionId}>
              以下 Excel 列需要确认分项名称和单位。分组选填，保存后本队上传同名列会自动沿用。
            </p>
            {columns.map((column) => (
              <fieldset key={column.key} disabled={busy || disabled}>
                <legend>{column.label}</legend>
                <label>
                  <span>分项名称</span>
                  <input
                    required
                    maxLength={80}
                    value={mappings[column.key]?.category ?? ''}
                    onChange={(event) =>
                      setMappings((current) => ({
                        ...current,
                        [column.key]: { ...current[column.key], category: event.target.value },
                      }))
                    }
                  />
                </label>
                <label>
                  <span>单位</span>
                  <input
                    required
                    maxLength={20}
                    readOnly={Boolean(column.unit)}
                    value={mappings[column.key]?.unit ?? ''}
                    onChange={(event) =>
                      setMappings((current) => ({
                        ...current,
                        [column.key]: { ...current[column.key], unit: event.target.value },
                      }))
                    }
                  />
                </label>
                {groupFields.map(({ key, label, choices }) => (
                  <label key={key}>
                    <span>{label}（选填）</span>
                    <select
                      value={mappings[column.key]?.[key] ?? ''}
                      onChange={(event) => {
                        const choice = choices.find(([value]) => value === event.target.value);
                        setMappings((current) => ({
                          ...current,
                          [column.key]: { ...current[column.key], [key]: choice?.[0] },
                        }));
                      }}
                    >
                      <option value="">自动判断</option>
                      {choices.map(([value, name]) => (
                        <option key={value} value={value}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </fieldset>
            ))}
            {error && <p role="alert">{error}</p>}
            <div className="team-training-controls">
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={cancelMapping}
              >
                取消
              </button>
              <button type="submit" className="primary-button" disabled={busy || disabled}>
                {busy ? '正在导入…' : '确认映射并继续'}
              </button>
            </div>
          </form>
        )}
      </dialog>
      {receipt && team && (
        <div className="team-training-controls">
          <p role="status">
            {receipt.latestDate && (
              <>
                新增 {receipt.created} 项，更新 {receipt.updated} 项，相同值 {receipt.unchanged}{' '}
                项。忽略 {receipt.undatedRows} 行无日期数据。
              </>
            )}
            {receipt.planDate &&
              (receipt.changedWeeks
                ? `已同步 ${receipt.changedWeeks} 周训练计划。`
                : '训练计划已是最新版本。')}
          </p>
          {receipt.planDate && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => onView(team.id, receipt.planDate!, true)}
            >
              查看训练计划
            </button>
          )}
          {receipt.latestDate && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => onView(team.id, receipt.latestDate)}
            >
              查看周训练数据看板
            </button>
          )}
        </div>
      )}
    </div>
  );
}
