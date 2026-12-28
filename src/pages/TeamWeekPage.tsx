import { useCallback, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { weekDate, weekStart, naturalWeek } from '../../shared/team-plan-week';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { toIsoDate } from '../utils';
import { PageHeader, PageContainer } from '../components/PageLayout';
import { SpecialWeekPlan } from './SpecialWeekPlan';

export function TeamWeekPage({
  filters,
  onNavigationGuardChange,
  ...scope
}: Omit<ComponentProps<typeof SpecialWeekPlan>, 'week' | 'setWeek'> & { filters: ReactNode }) {
  const [week, setWeek] = useState(() => weekStart(toIsoDate(new Date())));
  const [revision, bump] = useState(0);
  const guard = useRef<(() => boolean) | null>(null);
  const register = useCallback(
    (fn: (() => boolean) | null) => {
      guard.current = fn;
      onNavigationGuardChange?.(fn);
    },
    [onNavigationGuardChange]
  );
  function choose(date: string) {
    if (date && weekStart(date) !== week && (!guard.current || guard.current())) {
      bump((v) => v + 1);
      setWeek(weekStart(date));
    }
  }
  return (
    <PageContainer className="team-week-page">
      <PageHeader
        title="训练计划"
        filters={
          <div className="team-week-filters">
            {filters}
            <div className="team-week-dates">
              <button
                type="button"
                className="secondary-button"
                onClick={() => choose(weekDate(week, -7))}
              >
                <ChevronLeft size={16} aria-hidden />
                上一周
              </button>
              <label className="week-range">
                <CalendarDays size={16} aria-hidden />
                {week.replaceAll('-', '/')} — {weekDate(week, 6).replaceAll('-', '/')}
                <input
                  type="date"
                  aria-label="训练周"
                  value={week}
                  onChange={(e) => choose(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="secondary-button"
                onClick={() => choose(weekDate(week, 7))}
              >
                下一周
                <ChevronRight size={16} aria-hidden />
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => choose(toIsoDate(new Date()))}
              >
                本周
              </button>
              <small>第 {naturalWeek(week)} 周</small>
            </div>
          </div>
        }
      />
      <SpecialWeekPlan
        key={revision}
        {...scope}
        view="all"
        week={week}
        setWeek={setWeek}
        onNavigationGuardChange={register}
      />
    </PageContainer>
  );
}
