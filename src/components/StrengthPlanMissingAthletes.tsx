import type { StrengthDayPlanMissingAthlete } from '../../shared/strength-day-plan';

export function StrengthPlanMissingAthletes({ people }: { people: StrengthDayPlanMissingAthlete[] }) {
  return <div>
    <p role="status">以下 {people.length} 名运动员尚未建档。确认后将在当前队伍建档，并导入整份计划。</p>
    <ul>
      {people.map(person => <li key={person.name}>
        {person.name} · 第 {person.rows.join('、')} 行
      </li>)}
    </ul>
  </div>;
}
