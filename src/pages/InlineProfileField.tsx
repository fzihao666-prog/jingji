import { Check, PencilLine, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { currentTrainingDate } from '../../shared/training-years';
import { api } from '../api';
import type { Athlete } from '../types';
import { formFromAthlete, profilePayload } from './athlete-profile-form';

export type ProfileKey =
  | 'name'
  | 'gender'
  | 'birthDate'
  | 'trainingStartMonth'
  | 'eventItem'
  | 'athletePosition'
  | 'currentEvent'
  | 'trainingPhase'
  | 'representativeUnit'
  | 'originUnit'
  | 'bestResult'
  | 'heightCm'
  | 'weightKg';

type Props = {
  athlete: Athlete;
  id: ProfileKey;
  label: string;
  active: ProfileKey | null;
  setActive: (key: ProfileKey | null) => void;
  own: boolean;
  onChanged: () => void;
  children: ReactNode;
  measurement?: { date: string; value: number } | null;
  asOf: string;
};

export function InlineProfileField({
  athlete,
  id,
  label,
  active,
  setActive,
  own,
  onChanged,
  children,
  measurement,
  asOf,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editing = active === id;
  const measured = id === 'heightCm' || id === 'weightKg';
  const initial = measured ? String(measurement?.value ?? '') : formFromAthlete(athlete)[id];
  function open() {
    if (!active) {
      setError('');
      setActive(id);
    }
  }
  if (!editing)
    return (
      <span className="profile-inline-value" onDoubleClick={open}>
        <button
          type="button"
          disabled={active !== null}
          aria-label={`编辑${label}`}
          title={`编辑${label}`}
          onClick={open}
        >
          <PencilLine size={14} aria-hidden="true" />
        </button>
        <span>{children}</span>
      </span>
    );
  async function save(root: HTMLElement) {
    if (busy) return;
    const inputs = Array.from(
      root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')
    );
    if (inputs.some((input) => !input.reportValidity())) return;
    const value = inputs[0].value.trim();
    if (id === 'name' && !value) {
      setError('请填写姓名');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (measured) {
        await api.saveBodyComposition(athlete.id, {
          measurementDate: inputs[1].value,
          [id]: Number(value),
        });
      } else if (own) {
        await api.updateAthletePosition(athlete.id, value);
      } else {
        const latest = (await api.athletes()).athletes.find((a) => a.id === athlete.id);
        if (!latest) throw new Error('运动员不存在或已不在授权范围内');
        const form = formFromAthlete(latest);
        if (
          form[id] !== initial ||
          (id === 'bestResult' &&
            (latest.bestResultEvent !== athlete.bestResultEvent ||
              latest.bestResultDate !== athlete.bestResultDate))
        )
          throw new Error('资料已变更，请刷新后重试');
        form[id] = value;
        if (id === 'bestResult') {
          form.bestResultEvent = inputs[1].value.trim();
          form.bestResultDate = inputs[2].value;
        }
        await api.updateAthlete(athlete.id, profilePayload(form, latest));
      }
      setActive(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  return (
    <span
      className="profile-inline-editor"
      role="group"
      aria-label={`修改${label}`}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || busy) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          setActive(null);
        }
        if (
          e.key === 'Enter' &&
          (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)
        ) {
          e.preventDefault();
          void save(e.currentTarget);
        }
      }}
    >
      {id === 'gender' ? (
        <select autoFocus aria-label={label} defaultValue={initial} disabled={busy}>
          <option value="">未记录</option>
          <option>男</option>
          <option>女</option>
        </select>
      ) : (
        <input
          autoFocus
          aria-label={label}
          placeholder={measured ? (id === 'heightCm' ? '身高 cm' : '体重 kg') : label}
          type={
            measured
              ? 'number'
              : id === 'birthDate'
                ? 'date'
                : id === 'trainingStartMonth'
                  ? 'month'
                  : 'text'
          }
          step={measured ? 'any' : undefined}
          maxLength={id === 'athletePosition' ? 40 : undefined}
          required={measured || id === 'name'}
          defaultValue={initial}
          disabled={busy}
        />
      )}
      {measured && (
        <input
          type="date"
          aria-label="测量日期"
          required
          defaultValue={
            measurement?.date ?? (asOf < currentTrainingDate() ? asOf : currentTrainingDate())
          }
          disabled={busy}
        />
      )}
      {id === 'bestResult' && (
        <>
          <input
            aria-label="成绩项目"
            placeholder="成绩项目"
            defaultValue={athlete.bestResultEvent ?? ''}
            disabled={busy}
          />
          <input
            type="date"
            aria-label="成绩日期"
            defaultValue={athlete.bestResultDate ?? ''}
            disabled={busy}
          />
        </>
      )}
      <button
        type="button"
        className="primary-button"
        data-action="save"
        aria-label={`保存${label}`}
        disabled={busy}
        onClick={(e) => void save(e.currentTarget.parentElement!)}
      >
        <Check size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="secondary-button"
        aria-label="取消编辑"
        disabled={busy}
        onClick={() => setActive(null)}
      >
        <X size={16} aria-hidden="true" />
      </button>
      {error && <span role="alert">{error}</span>}
    </span>
  );
}
