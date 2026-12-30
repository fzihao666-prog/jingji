import { ergDistances, parseErgTime, type ErgResultInput } from '../../shared/erg-tests';
import './ErgResultForm.css';

export type ErgDraft = {
  distance: string;
  time: string;
  rate: string;
  power: string;
  splits: string[];
  rates: string[];
};

export function emptyErgDraft(distance = 2000): ErgDraft {
  return {
    distance: String(distance),
    time: '',
    rate: '',
    power: '',
    splits: Array(distance / 500).fill(''),
    rates: Array(distance / 500).fill(''),
  };
}

export function parseErgDraft(draft: ErgDraft, name = '该运动员'): ErgResultInput {
  const distance = Number(draft.distance);
  if (!ergDistances.some((d) => d === distance)) throw Error(name + '请选择测试距离');
  const time = parseErgTime(draft.time);
  if (time === null) throw Error(name + '请填写总用时（如 6:40.0 或 400）');
  const num = (v: string, label: string, max: number) => {
    if (v.trim() === '') throw Error(name + '请填写' + label);
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > max) throw Error(name + label + '格式无效');
    return n;
  };
  const rate = num(draft.rate, '平均桨频', 100);
  const power = num(draft.power, '平均功率', 3000);
  const splits = draft.splits.map((v, i) => {
    const n = parseErgTime(v);
    if (n === null || n > time) throw Error(name + '第 ' + (i + 1) + ' 段用时无效');
    return n;
  });
  const rates = draft.rates.map((v, i) => num(v, '第 ' + (i + 1) + ' 段桨频', 100));
  if (splits.length !== distance / 500 || rates.length !== distance / 500)
    throw Error(name + '分段数量与距离不符');
  return { distance: distance as ErgResultInput['distance'], time, rate, power, splits, rates };
}

export function ErgResultForm({
  value,
  onChange,
  label,
}: {
  value: ErgDraft;
  onChange: (next: ErgDraft) => void;
  label?: string;
}) {
  const distance = Number(value.distance);
  const set = (patch: Partial<ErgDraft>) => onChange({ ...value, ...patch });
  const changeDistance = (d: number) => {
    const next = emptyErgDraft(d);
    onChange({ ...next, time: value.time, rate: value.rate, power: value.power });
  };
  const setSplit = (key: 'splits' | 'rates', i: number, text: string) => {
    const arr = [...value[key]];
    arr[i] = text;
    onChange({ ...value, [key]: arr });
  };
  return (
    <div className="erg-result-form">
      <div className="erg-result-form-head">
        <strong>{label ? label + ' · ' : ''}测功仪成绩</strong>
        <span className="erg-field-label">距离</span>
        <div className="erg-filter-switch" role="group" aria-label="测功仪距离">
          {ergDistances.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={distance === d}
              onClick={() => changeDistance(d)}
            >
              {d} m
            </button>
          ))}
        </div>
      </div>
      <div className="erg-result-form-totals">
        <label>
          总用时
          <input
            type="text"
            aria-label={(label ?? '') + '总用时'}
            placeholder="6:40.0 或 400"
            value={value.time}
            onChange={(e) => set({ time: e.target.value })}
          />
        </label>
        <label>
          平均桨频 / spm
          <input
            type="number"
            min={0}
            max={100}
            step="any"
            aria-label={(label ?? '') + '平均桨频'}
            value={value.rate}
            onChange={(e) => set({ rate: e.target.value })}
          />
        </label>
        <label>
          平均功率 / W
          <input
            type="number"
            min={0}
            max={3000}
            step="any"
            aria-label={(label ?? '') + '平均功率'}
            value={value.power}
            onChange={(e) => set({ power: e.target.value })}
          />
        </label>
      </div>
      <table className="data-table erg-result-form-splits">
        <thead>
          <tr>
            <th>分段</th>
            <th>用时（分:秒.0）</th>
            <th>桨频 / spm</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: distance / 500 }, (_, i) => (
            <tr key={i}>
              <td>{(i + 1) * 500} m</td>
              <td>
                <input
                  type="text"
                  aria-label={(label ?? '') + '第' + (i + 1) + '段用时'}
                  placeholder="1:40.0"
                  value={value.splits[i] ?? ''}
                  onChange={(e) => setSplit('splits', i, e.target.value)}
                />
              </td>
              <td>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  aria-label={(label ?? '') + '第' + (i + 1) + '段桨频'}
                  value={value.rates[i] ?? ''}
                  onChange={(e) => setSplit('rates', i, e.target.value)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
