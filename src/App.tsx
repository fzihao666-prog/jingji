import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api';
import { pageFromLocation, pageNeedsProject } from './page-routing';
import { finishPageLoadRecovery, recoverPageLoad } from './page-load-recovery';
import { needsTrainingRecords } from './training-record-scope';
import {
  AppShell,
  type PageKey,
  type SpecialPageKey,
} from './components/AppShell';
import { BrandLogo } from './components/BrandLogo';
import { DateToolbar } from './components/DateToolbar';
import { ContentState } from './components/PageLayout';
import { LoginPage } from './pages/LoginPage';
import type { Athlete, Project, ProjectTeam, TrainingRecord, User } from './types';
import { addDays, toIsoDate } from './utils';
import { SYSTEM_MANAGEMENT_ROLES } from '../shared/access';
import { isProject, PROJECTS } from '../shared/projects';

const BluetoothConnectPage = lazy(() =>
  import('./pages/BluetoothConnectPage').then((module) => ({
    default: module.BluetoothConnectPage,
  }))
);
const PhysiologyBiochemistryPage = lazy(() =>
  import('./pages/PhysiologyBiochemistryPage').then((module) => ({
    default: module.PhysiologyBiochemistryPage,
  }))
);
const EnodePage = lazy(() => import('./pages/EnodePage').then(module => ({ default: module.EnodePage })));
const StrengthTrainingDashboard = lazy(() =>
  import('./pages/TrainingDashboards').then((module) => ({
    default: module.StrengthTrainingDashboard,
  }))
);

const OverviewPage = lazy(() =>
  import('./pages/OverviewPage').then((module) => ({ default: module.OverviewPage }))
);
const SpecialTrainingDashboard = lazy(() =>
  import('./pages/SpecialTrainingDashboard').then((module) => ({
    default: module.SpecialTrainingDashboard,
  }))
);
const SpecialTestsPage = lazy(() =>
  import('./pages/SpecialTestsPage').then((module) => ({ default: module.SpecialTestsPage }))
);
const PersonalPage = lazy(() =>
  import('./pages/PersonalPage').then((module) => ({ default: module.PersonalPage }))
);
const InjuryManagementPage = lazy(() =>
  import('./pages/InjuryManagementPage').then((module) => ({ default: module.InjuryManagementPage }))
);
const AthleteManagementPage = lazy(() =>
  import('./pages/AthleteManagementPage').then((module) => ({
    default: module.AthleteManagementPage,
  }))
);
const AthleteProfileEditor = lazy(() =>
  import('./pages/AthleteProfileEditor').then((module) => ({
    default: module.AthleteProfileEditor,
  }))
);
const CoachManagementPage = lazy(() =>
  import('./pages/CoachManagementPage').then((module) => ({ default: module.CoachManagementPage }))
);
const TeamsPage = lazy(() =>
  import('./pages/TeamsPage').then((module) => ({ default: module.TeamsPage }))
);
const ParameterManagementPage = lazy(() =>
  import('./pages/AiManagementPage').then((module) => ({ default: module.ParameterManagementPage }))
);
const AccountsPage = lazy(() =>
  import('./pages/AccountsPage').then((module) => ({ default: module.AccountsPage }))
);
const RegionAccessPage = lazy(() =>
  import('./pages/RegionAccessPage').then((module) => ({ default: module.RegionAccessPage }))
);
const DataCompletenessPage = lazy(() => import('./pages/DataCompletenessPage'));
const DataImportPage = lazy(() =>
  import('./pages/DataImportPage').then((module) => ({ default: module.DataImportPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((module) => ({ default: module.ReportsPage }))
);
const DataManagementPage = lazy(() =>
  import('./pages/DataManagementPage').then((module) => ({ default: module.DataManagementPage }))
);


const today = toIsoDate(new Date());
function writePageHash(page: PageKey, query = '') {
  const nextHash = `#/${page}${query}`;
  if (window.location.hash !== nextHash) window.history.pushState(null, '', nextHash);
}

function orderedProjects(values: string[]) {
  const available = new Set(values.filter(isProject));
  return PROJECTS.filter((project) => available.has(project));
}

function RouteContent({ onReady, children }: { onReady: () => void; children: ReactNode }) {
  useEffect(onReady, [onReady]);
  return children;
}

class RouteErrorBoundary extends Component<{ page: PageKey; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  private hasRenderedRoute = false;

  private markRouteReady = () => {
    if (this.hasRenderedRoute) return;
    this.hasRenderedRoute = true;
    finishPageLoadRecovery();
  };

  componentDidCatch(error: Error) {
    void recoverPageLoad(error, () => this.state.failed && !this.hasRenderedRoute);
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: { page: PageKey }) {
    if (this.state.failed && previous.page !== this.props.page) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed)
      return (
        <Suspense
          fallback={
            <div className="route-loading" role="status">
              <BrandLogo />
              <p>正在打开页面…</p>
            </div>
          }
        >
          <RouteContent onReady={this.markRouteReady}>{this.props.children}</RouteContent>
        </Suspense>
      );
    return (
      <div className="route-loading" role="alert">
        <p>页面加载失败，请重新打开当前页面。</p>
        <button type="button" className="secondary-button" onClick={() => window.location.reload()}>
          重新打开
        </button>
      </div>
    );
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [sessionStatus, setSessionStatus] = useState<'loading' | 'failed' | 'ready'>(() =>
    getToken() ? 'loading' : 'ready'
  );
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [requestedPage, setPage] = useState<PageKey>(() => pageFromLocation(window.location));
  const canOpenSystemPages = Boolean(user && SYSTEM_MANAGEMENT_ROLES.includes(user.role));
  const restrictedPage =
    (requestedPage === 'data-completeness' && user && !['SCC', 'REG', 'TD', 'DMD'].includes(user.role)) ||
    (requestedPage === 'ai-management' && user?.role !== 'DMD') ||
    (!canOpenSystemPages && (requestedPage === 'regions' || requestedPage === 'accounts')) ||
    (user?.role === 'OBS' && ['athletes', 'coaches', 'teams', 'data-import', 'data-management', 'reports', 'bluetooth'].includes(requestedPage));
  const page = restrictedPage ? 'overview' : requestedPage;
  const [routeHash, setRouteHash] = useState(() => window.location.hash);
  const [athletes, setAthletes] = useState<Athlete[]>([]);
  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [teamSelection, setTeamSelection] = useState<{ project: Project; id: number } | null>(null);
  const [teamOptions, setTeamOptions] = useState<{ project: Project; teams: ProjectTeam[] } | null>(null);
  const [teamError, setTeamError] = useState('');
  const [athleteId, setAthleteId] = useState<number | null>(null);
  const [profileEditAthleteId, setProfileEditAthleteId] = useState<number | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const teamId = teamSelection?.project === project ? teamSelection.id : null;
  const teams = teamOptions?.project === project ? teamOptions.teams : [];
  const [authorizedProjects, setAuthorizedProjects] = useState<Project[]>([]);
  const [athletesReady, setAthletesReady] = useState(false);
  const [projectReady, setProjectReady] = useState(false);
  const [projectError, setProjectError] = useState('');
  const [rosterError, setRosterError] = useState('');
  const rosterUserRef = useRef<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    if (!user || !project) return;
    let active = true;
    setTeamError('');
    api.overviewTeams(project).then(({ teams }) => {
      if (!active) return;
      setTeamOptions({ project, teams });
      setTeamSelection(current => current?.project === project && !teams.some(team => team.id === current.id) ? null : current);
    }).catch(() => { if (active) { setTeamOptions(null); setTeamError('队伍列表加载失败，请刷新重试'); } });
    return () => { active = false; };
  }, [user, project, refreshKey]);
  const [globalError, setGlobalError] = useState('');
  const navigationGuard = useRef<(() => boolean) | null>(null);
  const acceptedHash = useRef(window.location.hash);
  const setNavigationGuard = useCallback((guard: (() => boolean) | null) => {
    navigationGuard.current = guard;
  }, []);

  useEffect(() => {
    const syncPageFromHash = () => {
      if (window.location.hash === acceptedHash.current) return;
      if (navigationGuard.current && !navigationGuard.current()) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${acceptedHash.current}`);
        return;
      }
      acceptedHash.current = window.location.hash;
      setPage(pageFromLocation(window.location));
      setRouteHash(window.location.hash);
    };
    window.addEventListener('hashchange', syncPageFromHash);
    return () => window.removeEventListener('hashchange', syncPageFromHash);
  }, []);

  const changePage = (nextPage: PageKey, query?: string) => {
    if (nextPage !== page && navigationGuard.current && !navigationGuard.current()) return false;
    setPage(nextPage);
    writePageHash(nextPage, query);
    acceptedHash.current = window.location.hash;
    setRouteHash(window.location.hash);
    return true;
  };

  useEffect(() => {
    if (!getToken()) {
      setSessionStatus('ready');
      return;
    }
    let active = true;
    api
      .me()
      .then(({ user: current }) => {
        if (!active) return;
        setUser(current);
        setSessionStatus('ready');
      })
      .catch(() => {
        if (active) setSessionStatus(getToken() ? 'failed' : 'ready');
      });
    return () => { active = false; };
  }, [sessionAttempt]);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    if (rosterUserRef.current !== user.id) {
      setAthletesReady(false);
      setProjectReady(false);
    }
    rosterUserRef.current = user.id;
    setProjectError('');
    setRosterError('');
    if (user.role === 'ATL' && user.athleteId) setAthleteId(user.athleteId);

    api.currentProject(controller.signal)
      .then((saved) => {
        if (controller.signal.aborted) return;
        const available = orderedProjects(saved.projects);
        setAuthorizedProjects(available);
        setProject(saved.project && available.includes(saved.project) ? saved.project : available[0] ?? null);
        setProjectReady(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setProjectError('项目信息加载失败，请重试。');
      });

    api.athletes({ signal: controller.signal, timeoutMs: 15000 })
      .then(({ athletes: nextAthletes }) => {
        if (controller.signal.aborted) return;
        setAthletes(nextAthletes);
        setAthletesReady(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRosterError('运动员名册加载失败，请重试。');
      });

    return () => controller.abort();
  }, [user, refreshKey]);

  const recordsRequired = needsTrainingRecords(page);

  useEffect(() => {
    if (!recordsRequired) {
      setRecords([]);
      setLoading(false);
      setGlobalError('');
      return;
    }
    if (!user || !athletesReady || !project) return;
    let active = true;
    const controller = new AbortController();
    setRecords([]);
    setLoading(true);
    setGlobalError('');
    api
      .records(from, to, null, project, teamId ?? undefined, controller.signal)
      .then(({ records: nextRecords }) => { if (active) setRecords(nextRecords); })
      .catch((error) =>
        active && setGlobalError(error instanceof Error ? error.message : '训练数据加载失败。')
      )
      .finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    user,
    athletesReady,
    from,
    to,
    project,
    teamId,
    recordsRequired,
    refreshKey,
  ]);

  const projects = authorizedProjects;
  const projectAthletes = useMemo(
    () => athletes.filter((athlete) => athlete.project === project && (teamId === null || athlete.teamId === teamId)),
    [athletes, project, teamId]
  );

  const login = (token: string, current: User) => {
    setToken(token);
    setUser(current);
    setAthleteId(current.role === 'ATL' ? current.athleteId : null);
    changePage('overview');
  };

  const logout = async () => {
    if (navigationGuard.current && !navigationGuard.current()) return;
    try {
      await api.logout();
    } catch {
      // 注销接口失败时仍清除本地登录态
    }
    setToken(null);
    setUser(null);
    rosterUserRef.current = null;
    setAthletes([]);
    setRecords([]);
    setAthleteId(null);
    setProject(null);
    setTeamSelection(null);
    setTeamOptions(null);
    setAuthorizedProjects([]);
    setAthletesReady(false);
    setProjectReady(false);
  };

  const renameOwnProfile = async (name: string) => {
    const result = await api.updateProfileName(name);
    setUser(result.user);
    if (result.user.athleteId) {
      setAthletes((current) =>
        current.map((athlete) =>
          athlete.id === result.user.athleteId ? { ...athlete, name } : athlete
        )
      );
      setRecords((current) =>
        current.map((record) =>
          record.athleteId === result.user.athleteId ? { ...record, athleteName: name } : record
        )
      );
    }
    setRefreshKey((key) => key + 1);
  };

  if (sessionStatus !== 'ready')
    return (
      <div className="boot-screen">
        <BrandLogo className="large" />
        <strong>竞迹</strong>
        <p>{sessionStatus === 'loading' ? '正在恢复训练数据会话…' : '暂时无法恢复登录状态，请重试。'}</p>
        {sessionStatus === 'failed' && (
          <button type="button" className="secondary-button" onClick={() => {
            setSessionStatus('loading');
            setSessionAttempt((attempt) => attempt + 1);
          }}>
            重试
          </button>
        )}
      </div>
    );
  if (!user) return <LoginPage onLogin={login} />;
  const needsProject = pageNeedsProject(page);
  const needsRoster = page === 'data-completeness' || page === 'athletes' || page === 'coaches' || (needsProject && page !== 'overview');
  const waitingForRoster = needsRoster && (!needsProject || project !== null) && !athletesReady;
  const bootError = ((!projectReady || !project) && projectError) || (waitingForRoster && rosterError);
  if (bootError || !projectReady || waitingForRoster)
    return (
      <div className="boot-screen">
        <BrandLogo className="large" />
        <strong>竞迹</strong>
        <p role={bootError ? 'alert' : 'status'}>{bootError || '正在加载项目信息…'}</p>
        {bootError && (
          <button type="button" className="secondary-button" onClick={() => setRefreshKey((key) => key + 1)}>
            重试
          </button>
        )}
      </div>
    );
  const trainingQuery = new URLSearchParams(routeHash.split('?')[1]);

  function renderProjectPages(project: Project, user: User) {
    const trainingTarget = trainingQuery.get('teamTraining');
    const importedTeamId = trainingQuery.get('project') === project && trainingTarget
      ? Number(trainingTarget) || null : null;
    const focusTrainingStats = trainingTarget !== null || /^#\/?team-training-stats(?:\?|$)/.test(routeHash);
    const importedDate = trainingQuery.get('date');
    const canViewTrainingStats = ['SCC', 'REG', 'TD', 'DMD', 'OBS'].includes(user.role);

    const shared = {
      teamId,
      records,
      athletes: projectAthletes,
      project,
      projects: projects.length ? projects : project ? [project] : [],
      from,
      to,
      athleteId,
      loading,
      onRangeChange: (nextFrom: string, nextTo: string) => {
        setFrom(nextFrom);
        setTo(nextTo);
      },
      onAthleteChange: setAthleteId,
      onProjectChange: (nextProject: Project) => {
        if (nextProject !== project && navigationGuard.current && !navigationGuard.current()) return;
        if (nextProject !== project && page === 'special-overview' && focusTrainingStats) changePage(page);
        setProject(nextProject);
        setTeamSelection(null);
        setAthleteId(null);
        void api.saveCurrentProject(nextProject).catch(() => undefined);
      },
    };
    const usesGlobalTrainingFilter =
      page === 'overview' ||
      page === 'physiology-biochemistry' ||
      page === 'personal' ||
      page.startsWith('special-') ||
      page.startsWith('strength-');

    const renderTrainingFilters = (scopeFilters?: ReactNode, showDates = true) => (
      <DateToolbar
        {...shared}
        presetMode="period"
        layout="scope-first"
        teams={teams}
        teamError={teamError}
        scopeFilters={scopeFilters}
        showDates={showDates}
        onTeamChange={(id) => {
          if (id !== teamId && navigationGuard.current && !navigationGuard.current()) return;
          if (page === 'special-overview' && focusTrainingStats) changePage(page);
          setTeamSelection(id === null ? null : { project, id });
          setAthleteId(null);
          setRecords([]);
        }}
      />
    );
    const trainingFilters = usesGlobalTrainingFilter ? renderTrainingFilters() : null;

    return (
      <>
        {page === 'overview' && <OverviewPage {...shared} user={user} filters={trainingFilters} />}
        {page === 'special-overview' && (
          <SpecialTrainingDashboard
            renderFilters={(controls) => renderTrainingFilters(controls, false)}
            athletes={projectAthletes}
            onOpenDataImport={['SCC', 'REG', 'TD', 'DMD'].includes(user.role) ? () => changePage('data-import') : undefined}
            project={project}
            teamId={teamId}
            teamName={teams.find(team => team.id === teamId)?.name}
            canEditEntry={['SCC', 'REG', 'TD', 'DMD'].includes(user.role)}
            onNavigationGuardChange={setNavigationGuard}
            teamTraining={canViewTrainingStats ? {
              teamId: importedTeamId ?? teamId,
              date: importedTeamId && importedDate && /^\d{4}-\d{2}-\d{2}$/.test(importedDate)
                ? importedDate : undefined,
              focus: focusTrainingStats && !trainingQuery.has('openPlan'),
              openPlan: trainingQuery.has('openPlan'),
              onImport: user.role === 'OBS' ? undefined : (id) =>
                changePage('data-import', '?trainingImport=1' + (id ? '&teamId=' + id : '')),
            } : undefined}
          />
        )}
        {page.startsWith('special-') && page !== 'special-overview' && (
          <SpecialTestsPage
            filters={trainingFilters}
            {...shared}
            section={page as Exclude<SpecialPageKey, 'special-overview'>}
            onSectionChange={changePage}
          />
        )}
        {page === 'strength-overview' && (
          <StrengthTrainingDashboard
            renderFilters={(scopeFilters) => renderTrainingFilters(scopeFilters, false)}
            athletes={projectAthletes}
            project={project}
            teamId={teamId}
            teamName={teams.find((team) => team.id === teamId)?.name}
            canEditDailyStatus={['SCC', 'REG', 'TD', 'DMD'].includes(user.role)}
            canEditTests={['SCC', 'REG', 'TD', 'DMD'].includes(user.role)}
            onRosterChanged={() => setRefreshKey(key => key + 1)}
            onOpenDataImport={
              ['SCC', 'REG', 'TD', 'DMD'].includes(user.role)
                ? () => changePage('data-import')
                : undefined
            }
            onOpenTestProjectManagement={
              ['SCC', 'REG', 'TD', 'DMD'].includes(user.role)
                ? () => changePage('data-management')
                : undefined
            }
          />
        )}
        {page === 'strength-enode' && (
          <EnodePage
            filters={trainingFilters}
            athletes={projectAthletes}
            athleteId={athleteId}
            project={project}
            from={from}
            to={to}
            onBack={() => changePage('strength-overview')}
          />
        )}
        {page === 'physiology-biochemistry' && (
          <PhysiologyBiochemistryPage
            filters={trainingFilters}
            project={project}
            from={from}
            to={to}
            teamId={teamId}
            athletes={projectAthletes}
            user={user}
          />
        )}
        {page === 'data-import' && user.role !== 'ATL' && (
          <DataImportPage
            projects={shared.projects}
            onProjectChange={shared.onProjectChange}
            focusTrainingImport={trainingQuery.has('trainingImport')}
            initialTeamId={Number(trainingQuery.get('teamId')) || undefined}
            onViewEnode={() => changePage('strength-enode')}
            onViewTestResults={(id, resultTeamId, date) => {
              if (!changePage('personal')) return;
              setTeamSelection({ project, id: resultTeamId });
              setAthleteId(id);
              if (date < from) setFrom(date);
              if (date > to) setTo(date);
            }}
            onViewTeamTraining={(id, date, plan) => {
              const params = new URLSearchParams({ teamTraining: String(id), project });
              if (date) params.set('date', date);
              if (plan) params.set('openPlan', '1');
              if (changePage('special-overview', '?' + params) && plan) {
                setTeamSelection({ project, id });
                setAthleteId(null);
              }
            }}
            onNavigationGuardChange={setNavigationGuard}
            user={user}
            project={project}
            athletes={projectAthletes}
            onChanged={() => setRefreshKey((key) => key + 1)}
          />
        )}

        {page === 'reports' && user.role !== 'ATL' && (
          <ReportsPage key={`${project}:${teamId ?? ''}`} project={project} teamId={teamId} />
        )}
        {page === 'data-management' && user.role !== 'ATL' && (
          <DataManagementPage />
        )}
        {page === 'personal' && (
          <>
            <PersonalPage
              refreshKey={refreshKey}
              onEditProfile={user.role === 'ATL' || user.role === 'OBS' ? undefined : (athlete) => {
                setProfileEditAthleteId(athlete.id);
              }}
              filters={trainingFilters}
              {...shared}
              user={user}
              onChanged={() => setRefreshKey((key) => key + 1)}
            />
            {profileEditAthleteId !== null && user.role !== 'ATL' && user.role !== 'OBS' && (
              <AthleteProfileEditor
                key={`profile-editor-${profileEditAthleteId}`}
                athlete={athletes.find((athlete) => athlete.id === profileEditAthleteId) ?? null}
                onClose={() => setProfileEditAthleteId(null)}
                onSaved={() => {
                  setProfileEditAthleteId(null);
                  setRefreshKey((key) => key + 1);
                }}
              />
            )}
          </>
        )}
        {page === 'injury-management' && (
          <InjuryManagementPage
            project={project}
            projects={shared.projects}
            teamId={teamId}
            teams={teams}
            athletes={projectAthletes}
            athleteId={athleteId}
            from={from}
            to={to}
            onRangeChange={shared.onRangeChange}
            onProjectChange={shared.onProjectChange}
            onTeamChange={(id) => {
              if (id !== teamId && navigationGuard.current && !navigationGuard.current()) return;
              setTeamSelection(id === null ? null : { project, id });
              setAthleteId(null);
              setRecords([]);
            }}
            onAthleteChange={setAthleteId}
            user={user}
            onOpenProfile={(athlete) => {
              if (!changePage('personal')) return;
              setTeamSelection(athlete.teamId ? { project, id: athlete.teamId } : null);
              setAthleteId(athlete.id);
            }}
            onOpenTestModule={(kind, athlete) => {
              setAthleteId(athlete.id);
              changePage(kind === 'strength' ? 'strength-overview' : 'special-overview');
            }}
          />
        )}
      </>
    );
  }

  return (
    <AppShell
      user={user}
      page={page}
      onPageChange={changePage}
      onLogout={logout}
      onProfileNameChange={renameOwnProfile}
    >
      {recordsRequired && globalError && <div className="global-error">{globalError}</div>}
      {(projectError || (needsRoster && rosterError)) && (
        <div className="global-error" role="alert">
          {projectError || rosterError}{' '}
          <button type="button" className="secondary-button" onClick={() => setRefreshKey((key) => key + 1)}>
            重试
          </button>
        </div>
      )}
      <RouteErrorBoundary page={page}>
        {needsProject && (project
          ? renderProjectPages(project, user)
          : <ContentState kind="empty" title="当前账号暂无可访问项目" />)}
        {page === 'data-completeness' && (
          <DataCompletenessPage athletes={athletes} isCoach={user.role === 'SCC'} onRefresh={() => setRefreshKey(k => k + 1)} />
        )}
        {page === 'bluetooth' && <BluetoothConnectPage user={user} />}
        {page === 'athletes' && user.role !== 'ATL' && (
          <AthleteManagementPage
            key={trainingQuery.get('editAthleteId') || 'roster'}
            initialEditAthleteId={Number(trainingQuery.get('editAthleteId')) || undefined}
            user={user}
            initialAthletes={athletes}
            onChanged={() => setRefreshKey((key) => key + 1)}
            onOpenProfile={(athlete) => {
              if (!isProject(athlete.project) || !changePage('personal')) return;
              setProject(athlete.project);
              setTeamSelection(athlete.teamId ? { project: athlete.project, id: athlete.teamId } : null);
              setAthleteId(athlete.id);
            }}
          />
        )}
        {page === 'coaches' && user.role !== 'ATL' && (
          <CoachManagementPage
            user={user}
            athletes={projectAthletes}
            onEditScope={(id) => changePage('regions', `?accountId=${id}`)}
            onChanged={() => setRefreshKey((key) => key + 1)}
          />
        )}
        {page === 'teams' && user.role !== 'ATL' && <TeamsPage onChanged={() => setRefreshKey((key) => key + 1)} />}
        {page === 'regions' && canOpenSystemPages && (
          <RegionAccessPage
            user={user}
            preferredAccountId={Number(trainingQuery.get('accountId')) || undefined}
            onAccountDeleted={() => setRefreshKey((key) => key + 1)}
          />
        )}
        {page === 'accounts' && canOpenSystemPages && <AccountsPage />}
        {page === 'ai-management' && user.role === 'DMD' && <ParameterManagementPage />}
      </RouteErrorBoundary>
    </AppShell>
  );
}
