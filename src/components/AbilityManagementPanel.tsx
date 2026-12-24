import { Pencil, Plus, RefreshCw, Save } from 'lucide-react';
import { abilityKindLabels } from '../../shared/ability-model';
import { useEffect, useState, type FormEvent } from 'react';
import type {
  AbilityModel,
  AbilityModelSync,
  AbilityTeamEditorData,
  AbilityTeamSummary,
} from '../../shared/ability-model';
import { projectLabel, type Project } from '../../shared/projects';
import { api } from '../api';
import { AbilityEditor } from './AthleteAbilityCard';
import { AppCard, ContentState, FilterBar, SectionHeader } from './PageLayout';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';
import './AbilityManagementPanel.css';

type ModelSummary = AbilityTeamSummary['models'][number];

function TeamEditor({
  team,
  modelId,
  onClose,
  onSaved,
}: {
  team: AbilityTeamSummary;
  modelId: string | null;
  onClose: () => void;
  onSaved: (model: AbilityModel) => void;
}) {
  const [data, setData] = useState<AbilityTeamEditorData>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api
      .teamAbilityModels(team.id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          if (modelId && !result.models.some(({ id }) => id === modelId))
            setError('所选模型已不可编辑。');
          else setData(result);
        }
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message || '无法读取队伍配置。');
      });
    return () => controller.abort();
  }, [team.id, modelId, attempt]);

  const title = `${team.name} · ${modelId ? '编辑模型' : '新建模型'}`;
  if (data)
    return (
      <AbilityEditor
        title={title}
        model={data.models.find(({ id }) => id === modelId) ?? null}
        catalog={data.catalog}
        saveDraft={(draft) => api.saveTeamAbilityModel(team.id, draft)}
        loadModel={() => api.teamAbilityModels(team.id)}
        onClose={onClose}
        onSaved={onSaved}
      />
    );
  return (
    <TemplatePreviewDialog title={title} busy={false} closeLabel="关闭" onClose={onClose}>
      {error ? (
        <ContentState
          kind="error"
          title={error}
          action={
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setError('');
                setAttempt((value) => value + 1);
              }}
            >
              重试
            </button>
          }
        />
      ) : (
        <ContentState kind="loading" title="正在读取队伍配置" />
      )}
    </TemplatePreviewDialog>
  );
}

function SyncDialog({
  source,
  model,
  candidates,
  onClose,
  onSaved,
}: {
  source: AbilityTeamSummary;
  model: ModelSummary;
  candidates: AbilityTeamSummary[];
  onClose: () => void;
  onSaved: (count: number) => void;
}) {
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = candidates.filter(({ id }) => Object.hasOwn(choices, id));

  function automaticTarget(team: AbilityTeamSummary) {
    const matches = team.models.filter(({ name }) => name === model.name);
    return matches.length === 1 ? matches[0].id : matches.length ? '' : 'new';
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected.length) return;
    const targets: AbilityModelSync['targets'] = [];
    for (const team of selected) {
      const existing = team.models.find(({ id }) => id === choices[team.id]);
      if (existing) targets.push({ teamId: team.id, id: existing.id, revision: existing.revision });
      else if (choices[team.id] === 'new') targets.push({ teamId: team.id });
      else return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.syncTeamAbilityModel({
        sourceTeamId: source.id,
        sourceId: model.id,
        sourceRevision: model.revision,
        targets,
      });
      onSaved(result.count);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '同步失败，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <TemplatePreviewDialog
      title={`同步「${model.name}」`}
      busy={busy}
      onClose={onClose}
      closeLabel="取消"
    >
      <form onSubmit={submit} aria-busy={busy} className="ability-management-form">
        <p>来源队伍：{source.name}。更新已有模型时保留目标模型名称。</p>
        <fieldset disabled={busy} className="ability-management-targets">
          <legend>目标队伍</legend>
          <button
            className="secondary-button"
            type="button"
            onClick={() => {
              setChoices(
                selected.length === candidates.length
                  ? {}
                  : Object.fromEntries(
                      candidates.map((team) => [team.id, choices[team.id] ?? automaticTarget(team)])
                    )
              );
            }}
          >
            {selected.length === candidates.length ? '取消全选' : '全选队伍'}
          </button>
          <ul>
            {candidates.map((team) => {
              const checked = Object.hasOwn(choices, team.id);
              return (
                <li key={team.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = { ...choices };
                        if (checked) delete next[team.id];
                        else next[team.id] = automaticTarget(team);
                        setChoices(next);
                      }}
                    />
                    {team.name}
                  </label>
                  {checked && (
                    <select
                      required
                      aria-label={`${team.name}的同步目标`}
                      value={choices[team.id]}
                      onChange={(event) =>
                        setChoices({ ...choices, [team.id]: event.target.value })
                      }
                    >
                      <option value="" disabled>
                        选择要更新的模型
                      </option>
                      {!team.models.some(({ name }) => name === model.name) && (
                        <option value="new">新建「{model.name}」</option>
                      )}
                      {team.models.map((target) => (
                        <option key={target.id} value={target.id}>
                          更新「{target.name}」（修订 {target.revision}）
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="test-template-actions">
          <button data-action="save" type="submit" className="primary-button" disabled={busy || !selected.length}>
            <Save size={16} aria-hidden />
            {busy ? '正在同步…' : `同步到 ${selected.length} 支队伍`}
          </button>
        </div>
      </form>
    </TemplatePreviewDialog>
  );
}

export function AbilityManagementPanel() {
  const [teams, setTeams] = useState<AbilityTeamSummary[]>();
  const [projectChoice, setProjectChoice] = useState<Project>();
  const [teamChoice, setTeamChoice] = useState<number>();
  const [editing, setEditing] = useState<{ modelId: string | null }>();
  const [syncing, setSyncing] = useState<ModelSummary>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const projects = [...new Set(teams?.map(({ project }) => project))];
  const project = projectChoice && projects.includes(projectChoice) ? projectChoice : projects[0];
  const projectTeams = teams?.filter((team) => team.project === project) ?? [];
  const team = projectTeams.find(({ id }) => id === teamChoice) ?? projectTeams[0];
  const candidates = projectTeams.filter(({ id }) => id !== team?.id);

  useEffect(() => {
    const controller = new AbortController();
    api
      .abilityManagementTeams(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setTeams(result);
        setLoading(false);
      })
      .catch((cause: Error) => {
        if (controller.signal.aborted) return;
        setError(cause.message || '无法读取队伍配置。');
        setLoading(false);
      });
    return () => controller.abort();
  }, [refresh]);

  function reload() {
    setLoading(true);
    setError('');
    setRefresh((value) => value + 1);
  }

  return (
    <AppCard variant="compact" className="ability-management">
      <SectionHeader
        title="多要素雷达图管理"
        actions={
          <button className="secondary-button" type="button" onClick={reload} disabled={loading}>
            <RefreshCw size={16} aria-hidden />
            刷新
          </button>
        }
      />
      <div role="status" className="ai-management-status">
        {notice}
      </div>
      {loading && <ContentState kind="loading" title="正在读取队伍配置" />}
      {error && <ContentState kind="error" title="队伍配置读取失败" description={error} />}
      {!loading && !error && !team && <ContentState kind="empty" title="暂无可管理的队伍" />}
      {team && !error && (
        <>
          <FilterBar
            label="雷达图配置范围"
            className="ai-management-filters"
            actions={
              <button
                type="button"
                className="primary-button" data-action="edit"
                disabled={loading}
                onClick={() => {
                  setNotice('');
                  setEditing({ modelId: null });
                }}
              >
                <Plus size={16} aria-hidden />
                新建模型
              </button>
            }
          >
            <label>
              项目
              <select
                value={project}
                onChange={(event) => {
                  setProjectChoice(projects.find((value) => value === event.target.value));
                  setTeamChoice(undefined);
                  setNotice('');
                }}
              >
                {projects.map((value) => (
                  <option key={value} value={value}>
                    {projectLabel(value)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              队伍
              <select
                value={team.id}
                onChange={(event) => {
                  setTeamChoice(Number(event.target.value));
                  setNotice('');
                }}
              >
                {projectTeams.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </FilterBar>
          {team.models.length ? (
            <ul className="ability-management-models">
              {team.models.map((model) => (
                <li key={model.id}>
                  <strong>{model.kind ? abilityKindLabels[model.kind] : '原有模型'} · {model.name}</strong>
                  <div className="test-template-actions">
                    <button data-action="edit"
                      type="button"
                      className="secondary-button"
                      disabled={loading}
                      aria-label={`编辑模型「${model.name}」`}
                      onClick={() => {
                        setNotice('');
                        setEditing({ modelId: model.id });
                      }}
                    >
                      <Pencil size={16} aria-hidden />
                      编辑
                    </button>
                    {candidates.length > 0 && (
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={loading}
                        aria-label={`批量同步模型「${model.name}」`}
                        onClick={() => {
                          setNotice('');
                          setSyncing(model);
                        }}
                      >
                        <RefreshCw size={16} aria-hidden />
                        批量同步
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <ContentState kind="empty" title="该队伍暂无模型" />
          )}
          {editing && (
            <TeamEditor
              team={team}
              modelId={editing.modelId}
              onClose={() => setEditing(undefined)}
              onSaved={(model) => {
                setEditing(undefined);
                reload();
                setNotice(`已保存「${model.name}」。`);
              }}
            />
          )}
          {syncing && (
            <SyncDialog
              source={team}
              model={syncing}
              candidates={candidates.map(candidate => ({
                ...candidate, models: candidate.models.filter(model => model.kind === syncing.kind),
              }))}
              onClose={() => setSyncing(undefined)}
              onSaved={(count) => {
                setSyncing(undefined);
                reload();
                setNotice(`已同步到 ${count} 支队伍。`);
              }}
            />
          )}
        </>
      )}
    </AppCard>
  );
}
