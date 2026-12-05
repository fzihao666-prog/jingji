import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { formatAthleteNumber, matchesAthleteNumber } from '../../shared/athlete-number';
import type { Athlete } from '../types';
import './AthleteSelectorBar.css';

export function AthleteSelectorBar({
  athletes,
  selected,
  onChange,
  onEdit,
}: {
  athletes: Athlete[];
  selected: Athlete | null;
  onChange: (id: number) => void;
  onEdit?: (athlete: Athlete) => void;
}) {
  const [query, setQuery] = useState('');
  const searchId = useId();
  const search = query.trim().toLocaleLowerCase();
  const numberOf = (athlete: Athlete) => athlete.athleteNumber || formatAthleteNumber(athlete.id);
  const numberMatches = (athlete: Athlete) =>
    matchesAthleteNumber(athlete.id, search) || numberOf(athlete).toLocaleLowerCase() === search;
  const matching = athletes.filter(
    (athlete) =>
      !search ||
      numberMatches(athlete) ||
      athlete.name.toLocaleLowerCase().includes(search) ||
      numberOf(athlete).toLocaleLowerCase().includes(search)
  );
  const currentIndex = athletes.findIndex((athlete) => athlete.id === selected?.id);
  const previous = currentIndex > 0 ? athletes[currentIndex - 1] : undefined;
  const next = currentIndex >= 0 ? athletes[currentIndex + 1] : undefined;

  function select(id: number) {
    onChange(id);
    setQuery('');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!search) return;
    const match =
      matching.find(numberMatches) ||
      matching.find((athlete) => athlete.name.toLocaleLowerCase() === search) ||
      matching[0];
    if (match) select(match.id);
  }

  return (
    <section className="profile-picker" aria-label="运动员选择">
      <label htmlFor={searchId}>选择运动员</label>
      <form
        className="profile-picker-search"
        onSubmit={submit}
        role="search"
        aria-label="运动员搜索"
      >
        <Search size={16} aria-hidden="true" />
        <input
          id={searchId}
          type="search"
          aria-label="按姓名或编号搜索运动员"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索姓名或编号"
        />
      </form>
      <select
        value={selected?.id ?? ''}
        aria-label="当前运动员"
        disabled={!athletes.length}
        onChange={(event) => select(Number(event.target.value))}
      >
        {!selected && (
          <option value="" disabled>
            请选择运动员
          </option>
        )}
        {selected && !matching.some((athlete) => athlete.id === selected.id) && (
          <option value={selected.id}>
            {selected.name} · {numberOf(selected)}
          </option>
        )}
        {matching.map((athlete) => (
          <option key={athlete.id} value={athlete.id}>
            {athlete.name} · {numberOf(athlete)}
          </option>
        ))}
      </select>
      <div className="profile-picker-navigation">
        <button
          type="button"
          className="secondary-button"
          aria-disabled={!previous}
          onClick={() => previous && select(previous.id)}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          上一位
        </button>
        <button
          type="button"
          className="secondary-button"
          aria-disabled={!next}
          onClick={() => next && select(next.id)}
        >
          下一位
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        {selected && onEdit && (
          <button
            type="button"
            className="primary-button"
            aria-label="编辑运动员资料"
            onClick={() => onEdit(selected)}
          >
            编辑
          </button>
        )}
      </div>
      <p
        className={search && !matching.length ? 'profile-picker-feedback' : 'visually-hidden'}
        role="status"
      >
        {search && !matching.length ? '没有匹配的运动员' : ''}
      </p>
    </section>
  );
}
