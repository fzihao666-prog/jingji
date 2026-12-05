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
import { InjuryRecoveryModule } from '../components/InjuryRecoveryModule';
import type { Athlete, InjuryRecord, Project, ProjectTeam, User } from '../types';
import { addDays, formatDate, toIsoDate } from '../utils';

type InjuryRow = {
  athleteId: number;
  athleteName: string;
  injuryName: string;
  bodyPart: string;
  side: InjuryRecord['side'];
  status: InjuryRecord['status'];
  painScore: number | null;
  onsetDate: string;
  reviewDate: string;
};

const statusMeta: Record<InjuryRecord['status'], { label: string; color: string }> = {
  healthy: { label: '健康', color: '#16978d' },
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
  teamId: number | null;
  teams: ProjectTeam[];
  athletes: Athlete[];
  user: User;
  onOpenProfile: (athlete: Athlete) => void;
};

export function InjuryManagementPage({ project, teamId, teams, athletes, user, onOpenProfile }: Props) {
  const [rows, setRows] = useState<InjuryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'all' | InjuryRecord['status']>('all');
  const [bodyPart, setBodyPart] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Athlete | null>(null);
  const [newRecordOpen, setNewRecordOpen] = useState(false);
  const [newAthleteId, setNewAthleteId] = useState(athletes[0]?.id ?? 0);

  const load = () => {
    setLoading(true);
    setError('');
    api.overview(addDays(toIsoDate(new Date()), -365), toIsoDate(new Date()), null, project, teamId)
      .then(({ overview }) => setRows(overview.injuries.map((item) => ({ ...item }))))
      .catch((reason) => setError(reason instanceof Error ? reason.message : '伤病数据加载失败。'))
      .finally(() => setLoading(false));
  };

  useEffect(load, [project, teamId]);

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
  const teamName = teamId ? teams.find((team) => team.id === teamId)?.name : '全部队伍';

  const openNewRecord = () => {
    setNewAthleteId(athletes[0]?.id ?? 0);
    setNewRecordOpen(true);
  };

  return (
    <PageContainer className="injury-management-page">
      <PageHeader
        eyebrow="健康与恢复"
        title="伤病管理"
        supportingContent={<p className="page-supporting-text">关注队伍健康状态、训练限制与复查安排</p>}
        actions={<button type="button" className="primary-button" onClick={openNewRecord}><ClipboardPlus size={16} aria-hidden="true" />新增伤病记录</button>}
      />

      <section className="injury-management-scope" aria-label="当前数据范围">
        <HeartPulse size={17} aria-hidden="true" />
        <span>{project} · {teamName}</span>
        <small>当前显示授权范围内最近一年的伤病记录</small>
      </section>

      {loading ? <ContentState kind="loading" title="正在读取伤病数据" icon={<LoaderCircle className="spin" size={22} />} /> : error ? (
        <ContentState kind="error" title="伤病数据加载失败" description={error} action={<button type="button" className="secondary-button" onClick={load}>重试</button>} />
      ) : (
        <>
          <section className="injury-kpi-grid" aria-label="伤病汇总">
            <Kpi icon={<AlertTriangle size={18} />} label="当前关注" value={active.length} tone="amber" />
            <Kpi icon={<ShieldCheck size={18} />} label="限制训练" value={rows.filter((row) => row.status === 'restricted').length} tone="orange" />
            <Kpi icon={<HeartPulse size={18} />} label="康复中" value={rows.filter((row) => row.status === 'rehab').length} tone="blue" />
            <Kpi icon={<CalendarClock size={18} />} label="7天内复查" value={due.length} tone="red" />
            <Kpi icon={<ClipboardPlus size={18} />} label="近7天新增" value={recent.length} tone="teal" />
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
        </>
      )}

      {selected && <div className="injury-drawer-overlay" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><aside className="injury-drawer" role="dialog" aria-modal="true" aria-labelledby="injury-drawer-title"><header><div><span>运动员伤病详情</span><h2 id="injury-drawer-title">{selected.name}</h2></div><button type="button" className="icon-button" onClick={() => setSelected(null)} aria-label="关闭详情"><X size={18} /></button></header><div className="injury-drawer-body"><InjuryRecoveryModule athlete={selected} user={user} onSaved={load} /><button type="button" className="secondary-button injury-profile-button" onClick={() => onOpenProfile(selected)}>查看完整运动员档案</button></div></aside></div>}
      {newRecordOpen && <div className="injury-picker-overlay" role="presentation"><section className="injury-picker" role="dialog" aria-modal="true" aria-labelledby="injury-picker-title"><header><h2 id="injury-picker-title">选择运动员</h2><button type="button" className="icon-button" onClick={() => setNewRecordOpen(false)} aria-label="关闭"><X size={18} /></button></header><label><span>运动员</span><select value={newAthleteId} onChange={(event) => setNewAthleteId(Number(event.target.value))}>{athletes.map((athlete) => <option value={athlete.id} key={athlete.id}>{athlete.name} · {athlete.athleteNumber || athlete.id}</option>)}</select></label><footer><button type="button" className="secondary-button" onClick={() => setNewRecordOpen(false)}>取消</button><button type="button" className="primary-button" onClick={() => { const athlete = athleteById.get(newAthleteId); if (athlete) setSelected(athlete); setNewRecordOpen(false); }}>继续</button></footer></section></div>}
    </PageContainer>
  );
}

function Kpi({ icon, label, value, tone }: { icon: ReactNode; label: string; value: number; tone: string }) {
  return <article className={`injury-kpi injury-kpi-${tone}`}><span>{icon}</span><div><small>{label}</small><strong>{new Intl.NumberFormat('zh-CN').format(value)}</strong></div></article>;
}
