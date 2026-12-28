import type { TeamPlanSession } from '../../shared/team-plan';
import { sessionText } from './plan-session-text';
import './PlanSession.css';

export function PlanMode({
  compact,
  onChange,
}: {
  compact: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div
      className="plan-mode week-plan-switch solid-switch"
      role="group"
      aria-label="训练计划显示模式"
      data-count={2}
      data-index={compact ? 1 : 0}
    >
      <span className="week-plan-switch-thumb" aria-hidden="true" />
      {['详细模式', '简洁模式'].map((title, i) => (
        <button
          key={title}
          type="button"
          aria-pressed={compact === Boolean(i)}
          onClick={() => onChange(Boolean(i))}
        >
          {title}
        </button>
      ))}
    </div>
  );
}

export function PlanSession({
  session,
  compact = false,
}: {
  session: TeamPlanSession;
  compact?: boolean;
}) {
  const [title, ...lines] = sessionText(session)
    .split(/\r?\n/)
    .filter((line) => line.trim());
  return (
    <span className="plan-session" data-kind={session.category}>
      <strong>{title}</strong>
      {!compact && lines.map((line, index) => <span key={index}>{line}</span>)}
    </span>
  );
}
