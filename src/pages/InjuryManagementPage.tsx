import {
  AlertTriangle,
  CalendarClock,
  ChevronRight,
  ClipboardPlus,
  HeartPulse,
  LoaderCircle,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { api } from '../api';
import { AppCard, ContentState, PageContainer, PageHeader, SectionHeader } from '../components/PageLayout';
import { DateToolbar } from '../components/DateToolbar';
import { EChart } from '../components/EChart';
import { InjuryRecoveryModule } from '../components/InjuryRecoveryModule';
import { RehabRecords } from '../components/RehabRecords';
import { canUseRehab } from '../rehab-access';
import { AthleteSelectorBar } from './AthleteSelectorBar';
import type { Athlete, InjuryFeedback, InjuryRecord, PainTrend, Project, ProjectTeam, User } from '../types';
import type { EChartsOption } from 'echarts';
import { addDays, formatDate, toIsoDate } from '../utils';

type InjuryRow = {
  athleteId: number;
  athleteName: string;
  recordType: InjuryRecord['recordType'];
  injuryName: string;
  bodyPart: string;
  side: InjuryRecord['side'];
  status: InjuryRecord['status'];
  painScore: number | null;
  onsetDate: string;
  reviewDate: string;
  restrictions: string;
  createdAt: string;
};

const statusMeta: Record<InjuryRecord['status'], { label: string; color: string }> = {
  healthy: { label: '健康', color: '#504bc5' },
  observation: { label: '观察中', color: '#c48b12' },
  restricted: { label: '限制训练', color: '#d86f2c' },
  rehab: { label: '康复中', color: '#397da6' },
  suspended: { label: '暂停训练', color: '#c9433d' },
};

const sideLabels: Record<InjuryRecord['side'], string> = {
  left: '左侧', right: '右侧', bilateral: '双侧', center: '中间', unspecified: '未区分',
};

type Props = {
  project: Project;
  projects: Project[];
  teamId: number | null;
  teams: ProjectTeam[];
  athletes: Athlete[];
  athleteId: number | null;
  from: string;
  to: string;
  onRangeChange: (from: string, to: string) => void;
  onProjectChange: (project: Project) => void;
  onTeamChange: (id: number | null) => void;
  onAthleteChange: (id: number) => void;
  user: User;
  onOpenProfile: (athlete: Athlete) => void;
  onAthleteCreated: (athlete: Athlete) => void;
  onOpenTestModule?: (kind: 'strength' | 'special', athlete: Athlete) => void;
};

type PainChange = InjuryRow & { previousPainScore: number | null; change: number };

export function InjuryManagementPage({ project, projects, teamId, teams, athletes, athleteId, from, to, onRangeChange, onProjectChange, onTeamChange, onAthleteChange, user, onOpenProfile, onOpenTestModule, onAthleteCreated }: Props) {
  const [rows, setRows] = useState<InjuryRow[]>([]);
  const [pendingFeedbackRows, setPendingFeedbackRows] = useState<InjuryFeedback[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'all' | InjuryRecord['status']>('all');
  const [bodyPart, setBodyPart] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Athlete | null>(null);
  const [selectedRecordId, setSelectedRecordId] = useState<number | undefined>();
  const [newRecordOpen, setNewRecordOpen] = useState(false);
  const [newAthleteId, setNewAthleteId] = useState(athletes[0]?.id ?? 0);
  const [painTrends, setPainTrends] = useState<PainTrend[]>([]);

  const load = () => {
    setLoading(true);
    setError('');
    api.overview(addDays(toIsoDate(new Date()), -365), toIsoDate(new Date()), athleteId, project, teamId)
      .then(({ overview }) => { setRows(overview.injuries.map((item) => ({ ...item }))); setPendingFeedbackRows(overview.pendingFeedback ?? []); })
      .catch((reason) => setError(reason instanceof Error ? reason.message : '伤病数据加载失败。'))
      .finally(() => setLoading(false));
  };

  useEffect(load, [project, teamId, athleteId]);

  const active = useMemo(() => rows.filter((row) => row.status !== 'healthy'), [rows]);
  const parts = useMemo(() => [...new Set(active.map((row) => row.bodyPart))].sort(), [active]);
  const filtered = useMemo(() => active.filter((row) => {
    const matchesStatus = status === 'all' || row.status === status;
    const matchesPart = bodyPart === 'all' || row.bodyPart === bodyPart;
    const matchesSearch = !search || `${row.athleteName}${row.injuryName}${row.bodyPart}`.toLowerCase().includes(search.toLowerCase());
    return matchesStatus && matchesPart && matchesSearch;
  }), [active, bodyPart, search, status]);
  const today = toIsoDate(new Date());
  const due = active.filter((row) => row.reviewDate && row.reviewDate <= addDays(today, 7));
  const recent = active.filter((row) => row.onsetDate >= addDays(today, -7));
  const athleteById = useMemo(() => new Map(athletes.map((athlete) => [athlete.id, athlete])), [athletes]);
  const selectedAthlete = athleteId ? athleteById.get(athleteId) ?? null : null;

  useEffect(() => {
    let activeRequest = true;
    const ids = active.map((row) => row.athleteId).filter((id, index, all) => all.indexOf(id) === index);
    if (!ids.length) {
      setPainTrends([]);
      return;
    }
    Promise.all(ids.map((id) => api.painTrend(id, 30)))
      .then((trends) => { if (activeRequest) setPainTrends(trends); })
      .catch(() => { if (activeRequest) setPainTrends([]); });
    return () => { activeRequest = false; };
  }, [active]);

  const bodyPartSummary = useMemo(() => [...new Map(active.map((row) => [row.bodyPart, (active.filter((item) => item.bodyPart === row.bodyPart).length)])).entries()]
    .sort(([, a], [, b]) => b - a), [active]);
  const bodyPartChartOption: EChartsOption = useMemo(() => ({
    grid: { left: 64, right: 18, top: 18, bottom: 34 },
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'category', data: bodyPartSummary.map(([part]) => part) },
    yAxis: { type: 'value', minInterval: 1, name: '人数' },
    series: [{ type: 'bar', barMaxWidth: 34, data: bodyPartSummary.map(([, count]) => count) }],
  }), [bodyPartSummary]);
  const rehabRows = active.filter((row) => row.status === 'rehab');
  const reviewTasks = active.filter((row) => row.reviewDate).sort((a, b) => a.reviewDate.localeCompare(b.reviewDate));
  const restrictedRows = active.filter((row) => row.status === 'restricted' || row.status === 'suspended');
  const painChanges = useMemo<PainChange[]>(() => {
    const changes: PainChange[] = [];
    painTrends.forEach((trend) => {
      const row = active.find((item) => item.athleteId === trend.athleteId);
      if (!row) return;
      trend.parts.forEach((part) => {
        const points = part.series.filter((point) => Number.isFinite(point.painScore));
        if (points.length < 2) return;
        const latest = points[points.length - 1];
        const previous = points[points.length - 2];
        if (latest.painScore === previous.painScore) return;
        changes.push({ ...row, bodyPart: part.bodyPart, painScore: latest.painScore, previousPainScore: previous.painScore, change: latest.painScore - previous.painScore });
      });
    });
    return changes.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  }, [active, painTrends]);

  const openNewRecord = () => {
    setNewAthleteId(selectedAthlete?.id ?? athletes[0]?.id ?? 0);
    setNewRecordOpen(true);
  };

  return (
    <PageContainer className="injury-management-page">
      <PageHeader
        eyebrow="健康与恢复"
        title={canUseRehab(user) ? "运动康复" : "伤病管理"}
        supportingContent={<p className="page-supporting-text">关注队伍健康状态、训练限制与复查安排</p>}
        actions={<button type="button" className="primary-button" data-action="edit" onClick={openNewRecord}><ClipboardPlus size={16} aria-hidden="true" />新增伤病记录</button>}
      />

      <div className="injury-scope-controls">
        <DateToolbar
          project={project}
          projects={projects}
          onProjectChange={onProjectChange}
          teams={teams}
          teamId={teamId}
          onTeamChange={onTeamChange}
          from={from}
          to={to}
          onRangeChange={onRangeChange}
          layout="scope-first"
          showDates={false}
        />
        <AthleteSelectorBar
          key={`${project}:${teamId ?? ''}`}
          athletes={athletes}
          selected={selectedAthlete}
          onChange={onAthleteChange}
        />
      </div>

      {canUseRehab(user) && <RehabRecords
        key={`${project}:${teamId ?? ''}:${from}:${to}`}
        project={project}
        teamId={teamId}
        teams={teams.filter((team) => teamId === null || team.id === teamId)}
        athletes={athletes}
        from={from}
        to={to}
        onCreated={onAthleteCreated}
      />}

      {loading ? <ContentState kind="loading" title="正在读取伤病数据" icon={<LoaderCircle className="spin" size={22} />} /> : error ? (
        <ContentState kind="error" title="伤病数据加载失败" description={error} action={<button type="button" className="secondary-button" onClick={load}>重试</button>} />
      ) : (
        <>
          <section className="injury-kpi-grid" aria-label="伤病汇总">
            <Kpi icon={<AlertTriangle size={16} aria-hidden="true" />} label="当前关注" value={active.length} tone="amber" />
            <Kpi icon={<ShieldCheck size={16} aria-hidden="true" />} label="限制训练" value={rows.filter((row) => row.status === 'restricted').length} tone="red" />
            <Kpi icon={<HeartPulse size={16} aria-hidden="true" />} label="康复中" value={rows.filter((row) => row.status === 'rehab').length} tone="blue" />
            <Kpi icon={<CalendarClock size={16} aria-hidden="true" />} label="7天内复查" value={due.length} tone="amber" />
            <Kpi icon={<ClipboardPlus size={16} aria-hidden="true" />} label="近7天新增" value={recent.length} tone="blue" />
          </section>

          <AppCard className="injury-priority-card">
            <SectionHeader title="优先处理" description="按暂停训练、复查安排和训练限制优先显示" />
            <div className="injury-filter-bar">
              <label className="injury-search"><Search size={16} aria-hidden="true" /><input aria-label="搜索运动员或伤病" placeholder="搜索运动员或伤病" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
              <select aria-label="按状态筛选" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
                <option value="all">全部状态</option>
                {Object.entries(statusMeta).filter(([key]) => key !== 'healthy').map(([key, meta]) => <option value={key} key={key}>{meta.label}</option>)}
              </select>
              <select aria-label="按身体部位筛选" value={bodyPart} onChange={(event) => setBodyPart(event.target.value)}><option value="all">全部部位</option>{parts.map((part) => <option key={part}>{part}</option>)}</select>
            </div>
            {filtered.length ? <div className="injury-table-wrap"><table className="injury-management-table"><caption className="sr-only">伤病优先处理列表</caption><thead><tr><th>运动员</th><th>当前问题</th><th>状态</th><th>疼痛</th><th>首次出现</th><th>复查</th><th>操作</th></tr></thead><tbody>{filtered.map((row) => {
              const athlete = athleteById.get(row.athleteId);
              const meta = statusMeta[row.status];
              return <tr key={`${row.athleteId}-${row.onsetDate}-${row.injuryName}`}><td><strong>{row.athleteName}</strong><small>{athlete?.athleteNumber || `ID ${row.athleteId}`}</small></td><td><strong>{row.injuryName}</strong><small>{sideLabels[row.side]} · {row.bodyPart}</small></td><td><span className="injury-status-pill" style={{ '--status-color': meta.color } as CSSProperties}>{meta.label}</span></td><td>{row.painScore == null ? '未提供' : `${row.painScore}/10`}</td><td>{formatDate(row.onsetDate)}</td><td className={row.reviewDate && row.reviewDate <= today ? 'is-due' : ''}>{row.reviewDate ? formatDate(row.reviewDate) : '未设置'}</td><td><button type="button" className="table-link" onClick={() => athlete && setSelected(athlete)}>查看详情 <ChevronRight size={14} aria-hidden="true" /></button></td></tr>;
            })}</tbody></table></div> : <ContentState kind="empty" title="暂无符合条件的伤病记录" description="可以调整筛选条件，或新增一条伤病记录。" />}
          </AppCard>
          <section className="injury-action-grid">
            <ActionList title="待确认疼痛反馈" description="运动员提交、尚未形成正式伤病判断的全部记录" empty="暂无待确认反馈" rows={pendingFeedbackRows} renderRow={(row) => <><div><strong>{row.athleteName}</strong><small>{row.bodyPart} · 疼痛 {row.painScore == null ? '未提供' : `${row.painScore}/10`}</small></div><span>提交于：{formatDate(row.createdAt)}</span></>} onSelect={(row) => { const athlete = athleteById.get(row.athleteId); if (athlete) { setSelectedRecordId(row.id); setSelected(athlete); } }} />
            <ActionList title="复查任务" description="按复查日期排序，包含逾期和未来7天任务" empty="暂无复查任务" rows={reviewTasks.slice(0, 8)} renderRow={(row) => <><div><strong>{row.athleteName}</strong><small>{row.bodyPart} · {statusMeta[row.status].label}</small></div><span className={row.reviewDate <= today ? 'is-due' : ''}>{row.reviewDate <= today ? (row.reviewDate === today ? '今天复查' : `已逾期 ${Math.max(1, Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${row.reviewDate}T12:00:00`)) / 86400000))}天`) : `${formatDate(row.reviewDate)}复查`}</span></>} onSelect={(row) => { const athlete = athleteById.get(row.athleteId); if (athlete) { setSelectedRecordId(undefined); setSelected(athlete); } }} />
            <ActionList title="训练限制名单" description="暂停或限制训练的当前人员" empty="暂无训练限制" rows={restrictedRows} renderRow={(row) => <><div><strong>{row.athleteName}</strong><small>{row.bodyPart} · {statusMeta[row.status].label}</small></div><span>{row.restrictions || '未填写具体限制'}</span></>} onSelect={(row) => { const athlete = athleteById.get(row.athleteId); if (athlete) { setSelectedRecordId(undefined); setSelected(athlete); } }} />
            <ActionList title="疼痛变化人员" description="最近两次有效评分出现变化" empty="暂无可比较的疼痛变化" rows={painChanges} renderRow={(row) => <><div><strong>{row.athleteName}</strong><small>{row.bodyPart} · {row.previousPainScore}/10 → {row.painScore}/10</small></div><span className={row.change > 0 ? 'pain-up' : 'pain-down'}>{row.change > 0 ? `上升 ${row.change}` : `下降 ${Math.abs(row.change)}`}</span></>} onSelect={(row) => { const athlete = athleteById.get(row.athleteId); if (athlete) { setSelectedRecordId(undefined); setSelected(athlete); } }} />
          </section>
          <section className="injury-analytics-grid">
            <AppCard>
              <SectionHeader title="身体部位分布" description="当前关注人员按最新伤病部位统计" />
              <EChart option={bodyPartChartOption} label="当前关注人员身体部位分布" isPlaceholder={!bodyPartSummary.length} />
              <table className="injury-mini-table"><caption className="sr-only">身体部位分布数据</caption><thead><tr><th>身体部位</th><th>人数</th></tr></thead><tbody>{bodyPartSummary.map(([part, count]) => <tr key={part}><td>{part}</td><td>{count}</td></tr>)}</tbody></table>
            </AppCard>
          </section>
          <AppCard className="injury-rehab-card">
            <SectionHeader title="康复中人员" description="恢复安排、复查日期与训练负荷/恢复日报均可从个人档案继续查看" />
            {rehabRows.length ? <div className="injury-rehab-list">{rehabRows.map((row) => { const athlete = athleteById.get(row.athleteId); return <article key={row.athleteId}><div><strong>{row.athleteName}</strong><small>{row.bodyPart} · 疼痛 {row.painScore == null ? '未提供' : `${row.painScore}/10`}</small></div><span>{row.reviewDate ? `复查：${formatDate(row.reviewDate)}` : '暂未设置复查'}</span><button type="button" className="table-link" onClick={() => athlete && onOpenProfile(athlete)}>查看档案 <ChevronRight size={14} aria-hidden="true" /></button></article>; })}</div> : <ContentState kind="empty" title="暂无康复中人员" description="当前没有状态为“康复中”的记录。" />}
          </AppCard>
        </>
      )}

      {selected && (
        <div className="injury-drawer-overlay" role="presentation"
          onPointerDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
          <aside className="injury-drawer" role="dialog" aria-modal="true" aria-labelledby="injury-drawer-title">
            <header>
              <div><span>运动员伤病详情</span><h2 id="injury-drawer-title">{selected.name}</h2></div>
              <button type="button" className="icon-button" onClick={() => setSelected(null)} aria-label="关闭详情">
                <X size={18} aria-hidden="true" />
              </button>
            </header>
            <div className="injury-drawer-body">
              <InjuryRecoveryModule athlete={selected} user={user} focusRecordId={selectedRecordId} onSaved={load}
                onOpenTestModule={(kind) => onOpenTestModule?.(kind, selected)} />
              {canUseRehab(user) && <RehabRecords key={selected.id}
                project={selected.project} athletes={[selected]} athlete={selected} />}
              <button type="button" className="secondary-button injury-profile-button"
                onClick={() => onOpenProfile(selected)}>查看完整运动员档案</button>
            </div>
          </aside>
        </div>
      )}
      {newRecordOpen && <div className="injury-picker-overlay" role="presentation"><section className="injury-picker" role="dialog" aria-modal="true" aria-labelledby="injury-picker-title"><header><h2 id="injury-picker-title">选择运动员</h2><button type="button" className="icon-button" onClick={() => setNewRecordOpen(false)} aria-label="关闭"><X size={18} /></button></header><label><span>运动员</span><select value={newAthleteId} onChange={(event) => setNewAthleteId(Number(event.target.value))}>{athletes.map((athlete) => <option value={athlete.id} key={athlete.id}>{athlete.name} · {athlete.athleteNumber || athlete.id}</option>)}</select></label><footer><button type="button" className="secondary-button" onClick={() => setNewRecordOpen(false)}>取消</button><button type="button" className="primary-button" onClick={() => { const athlete = athleteById.get(newAthleteId); if (athlete) setSelected(athlete); setNewRecordOpen(false); }}>继续</button></footer></section></div>}
    </PageContainer>
  );
}

function Kpi({ icon, label, value, tone }: { icon: ReactNode; label: string; value: number; tone: 'amber' | 'red' | 'blue' }) {
  return (
    <article className="injury-kpi" data-tone={tone}>
      <span>{icon}{label}</span>
      <strong>{new Intl.NumberFormat('zh-CN').format(value)}</strong>
    </article>
  );
}

function ActionList<T extends InjuryRow>({ title, description, empty, rows, renderRow, onSelect }: { title: string; description: string; empty: string; rows: T[]; renderRow: (row: T) => ReactNode; onSelect: (row: T) => void }) {
  return <AppCard className="injury-action-card"><SectionHeader title={title} description={description} />{rows.length ? <div className="injury-action-list">{rows.map((row, index) => <button type="button" key={`${row.athleteId}-${row.bodyPart}-${row.onsetDate}-${index}`} onClick={() => onSelect(row)}>{renderRow(row)}<ChevronRight size={15} aria-hidden="true" /></button>)}</div> : <ContentState kind="empty" title={empty} />}</AppCard>;
}
