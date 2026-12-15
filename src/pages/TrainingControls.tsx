import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { filterAnalysisAthletes } from '../../shared/athlete-analysis-filter';
import type { Athlete } from '../types';
import './StrengthOverview.css';

export type TrainingTab = 'analysis' | 'ability' | 'champion' | 'plan';

const trainingTabs: Array<{ id: TrainingTab; label: string }> = [
  { id: 'plan', label: '计划情况' },
  { id: 'analysis', label: '训练分析' },
  { id: 'ability', label: '能力与测试' },
  { id: 'champion', label: '冠军模型' },
];

export function TrainingTabs({
  label,
  analysisTab,
  setAnalysisTab,
  renderAnalysis,
}: {
  label: string;
  analysisTab: TrainingTab;
  setAnalysisTab: (tab: TrainingTab) => void;
  renderAnalysis: (tab: TrainingTab) => ReactNode;
}) {
  const analysisId = useId();
  return (
    <section className="strength-analysis-section" aria-label={label + '训练分析'}>
      <div className="strength-analysis-tabs">
        <div role="tablist" aria-label={label + '分析模块'}>
          {trainingTabs.map((tab, index) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              className="strength-analysis-tab"
              aria-selected={analysisTab === tab.id}
              aria-controls={`${analysisId}-panel-${tab.id}`}
              id={`${analysisId}-tab-${tab.id}`}
              tabIndex={analysisTab === tab.id ? 0 : -1}
              onClick={() => setAnalysisTab(tab.id)}
              onKeyDown={(event) => {
                const count = trainingTabs.length;
                let next: number;
                switch (event.key) {
                  case 'ArrowLeft':
                    next = (index - 1 + count) % count;
                    break;
                  case 'ArrowRight':
                    next = (index + 1) % count;
                    break;
                  case 'Home':
                    next = 0;
                    break;
                  case 'End':
                    next = count - 1;
                    break;
                  default:
                    return;
                }
                event.preventDefault();
                event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {trainingTabs.map(({ id }) => (
        <div
          key={id}
          id={`${analysisId}-panel-${id}`}
          role="tabpanel"
          aria-labelledby={`${analysisId}-tab-${id}`}
          tabIndex={0}
          hidden={analysisTab !== id}
          className="strength-analysis-panel"
        >
          {analysisTab === id && renderAnalysis(id)}
        </div>
      ))}
    </section>
  );
}

export function TrainingHeader({
  athletes,
  selectedAthlete,
  onSelect,
  renderFilters,
  toolbar,
  calendar,
  requireTeam,
}: {
  athletes: Athlete[];
  selectedAthlete?: Athlete;
  onSelect: (id: number | null) => void;
  renderFilters: (controls: ReactNode) => ReactNode;
  toolbar: ReactNode;
  calendar: ReactNode;
  requireTeam?: boolean;
}) {
  const athleteId = selectedAthlete?.id ?? null;
  const [headerScrolled, setHeaderScrolled] = useState(false);
  useEffect(() => {
    const update = () => setHeaderScrolled(window.scrollY > 0);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  const [query, setQuery] = useState('');
  const athleteMenu = useRef<HTMLDetailsElement>(null);
  const athleteSearch = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const menu = athleteMenu.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
        setQuery('');
      }
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, []);
  function closeAthleteMenu(returnFocus = false) {
    if (!athleteMenu.current?.open) return;
    athleteMenu.current.open = false;
    setQuery('');
    if (returnFocus) athleteMenu.current.querySelector('summary')?.focus();
  }

  const athleteOptions = filterAnalysisAthletes(requireTeam ? [] : athletes, query);
  function chooseAthlete(id: number | null) {
    onSelect(id);
    closeAthleteMenu(true);
  }
  return (
    <div className={`strength-overview-fixed${headerScrolled ? ' is-scrolled' : ''}`}>
      <div className="app-page-header-filters strength-overview-filters">
        {renderFilters(
          <>
            <details
              onToggle={(event) => {
                if (event.currentTarget.open) athleteSearch.current?.focus();
                else setQuery('');
              }}
              ref={athleteMenu}
              className="strength-overview-athlete-filter"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) closeAthleteMenu();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && athleteMenu.current?.open) {
                  event.preventDefault();
                  closeAthleteMenu(true);
                }
              }}
            >
              <summary className="project-select-trigger">
                运动员：{selectedAthlete?.name ?? '全部运动员'}
                <ChevronDown size={14} aria-hidden="true" />
              </summary>
              <div className="strength-overview-athlete-options">
                <div className="strength-athlete-search">
                  <Search size={17} aria-hidden="true" />
                  <input
                    ref={athleteSearch}
                    type="search"
                    aria-label="搜索运动员"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="姓名、编号、队伍或小项"
                  />
                  {query && (
                    <button
                      type="button"
                      aria-label="清空搜索"
                      onClick={() => {
                        athleteSearch.current?.focus();
                        setQuery('');
                      }}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="strength-athlete-results">
                  <button
                    type="button"
                    className="strength-athlete-option"
                    aria-pressed={athleteId === null}
                    onClick={() => chooseAthlete(null)}
                  >
                    <strong>全部运动员</strong>
                    {athleteId === null && <Check size={16} aria-hidden="true" />}
                  </button>
                  {athleteOptions.map((athlete) => (
                    <button
                      key={athlete.id}
                      type="button"
                      className="strength-athlete-option"
                      aria-pressed={athlete.id === athleteId}
                      onClick={() => chooseAthlete(athlete.id)}
                    >
                      <strong>{athlete.name}</strong>
                      <small>
                        {[athlete.athleteNumber, athlete.team].filter(Boolean).join(' · ')}
                      </small>
                      {athlete.id === athleteId && <Check size={16} aria-hidden="true" />}
                    </button>
                  ))}
                  {!athleteOptions.length && (
                    <p role="status">
                      {requireTeam ? '请先选择队伍。' : '当前范围内没有匹配的运动员。'}
                    </p>
                  )}
                </div>
              </div>
            </details>
            {toolbar}
          </>
        )}
      </div>
      {calendar}
    </div>
  );
}
