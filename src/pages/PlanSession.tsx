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
    <div className="plan-mode" role="group" aria-label="训练计划显示模式">
      {['详细模式', '简洁模式'].map((title, i) => (
        <button
          key={title}
          type="button"
          className="secondary-button"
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
