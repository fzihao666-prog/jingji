import { normalizeErgTime, ergDistances, parseErgTime, type ErgResultInput } from '../../shared/erg-tests';
import './ErgResultForm.css';

export type ErgDraft = {
  metres?:string; groups?:string; elapsed?:string; averageHeartRate?:string; maxHeartRate?:string;
  hearts:string[]; powers:string[];
  distance: string;
  time: string;
  rate: string;
  power: string;
  splits: string[];
  rates: string[];
};

export function emptyErgDraft(distance = 2000): ErgDraft {
  return {
    hearts:[],powers:[],distance: String(distance),
    time: '',
    rate: '',
    power: '',
    splits: Array(distance / 500).fill(''),
    rates: Array(distance / 500).fill(''),
  };
}

export function parseErgDraft(draft: ErgDraft, name = '该运动员'): ErgResultInput {
  const groupMetres = draft.groups==null?undefined:Number(draft.metres);
  const count = groupMetres===undefined?Number(draft.distance)/500:Number(draft.groups);
  if(groupMetres!==undefined && (!Number.isInteger(groupMetres)||groupMetres<=0||!Number.isInteger(count)||count<1||count>100||count*groupMetres>500000))throw Error(name+'请核对单组米数和完成组数（1–100）');
  const distance = groupMetres?groupMetres*count:Number(draft.distance);
  if (!groupMetres && !ergDistances.some((d) => d === distance)) throw Error(name + '请选择测试距离');
  const time = parseErgTime(draft.time);
  if (time === null) throw Error(name + '请填写总用时（如 6:40.0 或 400）');
  const num = (v: string, label: string, max: number) => {
    if (!v.trim()) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < (label.includes("心率")?1:0) || n > max) throw Error(name + label + '格式无效');
    return n;
  };
  const rate = num(draft.rate, '平均桨频', 100);
  const power = num(draft.power, '平均功率', 3000);
  const splits = Array.from({length:count},(_,i)=>{
    const v=draft.splits[i];
    if(!v?.trim())return null;
    const n = parseErgTime(v);
    if (n === null || n > time) throw Error(name + '第 ' + (i + 1) + ' 段用时无效');
    return n;
  });
  const series=(a:string[],title:string,max:number)=>Array.from({length:count},(_,i)=>num(a[i]??'', '第'+(i+1)+'段'+title,max));
  const rates=series(draft.rates,'桨频',100);
  const hearts=series(draft.hearts,'心率',250), powers=series(draft.powers,'功率',3000);
  const averageHeartRate=num(draft.averageHeartRate??'','平均心率',250)??undefined;
  const maxHeartRate=num(draft.maxHeartRate??'','最高心率',250)??undefined;
  if(maxHeartRate && (averageHeartRate??0)>maxHeartRate)throw Error(name+'平均心率超过最高心率');
  const elapsed=parseErgTime(draft.elapsed??'')??undefined;
  if(draft.elapsed?.trim() && (!elapsed||elapsed<time||elapsed>86400))throw Error(name+'请核对含间歇总时间');
  if(time>3600)throw Error(name+'有效划行时间超过60分钟');
  return {distance,groupMetres,time,rate,power,splits,rates,averageHeartRate,maxHeartRate,elapsed,
    hearts:hearts.some(x=>x!==null)?hearts:undefined,powers:powers.some(x=>x!==null)?powers:undefined};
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
  const grouped=value.groups!=null;
  const count=grouped?Math.min(100,Math.max(0,Math.floor(Number(value.groups)||0))):Number(value.distance)/500;
  const distance=grouped?Number(value.metres)*count:Number(value.distance);
  const seconds=parseErgTime(value.time);
  const set = (patch: Partial<ErgDraft>) => onChange({ ...value, ...patch });
  const changeDistance = (d: number) => {
    const next = emptyErgDraft(d);
    onChange({ ...next, time: value.time, rate: value.rate, power: value.power });
  };
  const setSplit = (key: 'splits' | 'rates' | 'hearts' | 'powers', i: number, text: string) => {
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
              aria-pressed={!grouped && distance === d}
              onClick={() => changeDistance(d)}
            >
              {d} m
            </button>
          ))}
          <button type="button" aria-pressed={grouped} onClick={()=>!grouped && onChange({...emptyErgDraft(),groups:'',metres:''})}>按组</button>
        </div>
      </div>
      <div className="erg-result-form-totals">
        {grouped && <><label>单组距离（米）<input type="number" value={value.metres} onChange={e=>set({metres:e.target.value})}/></label><label>完成组数<input type="number" min={1} max={100} value={value.groups} onChange={e=>set({groups:e.target.value})}/></label></>}
        <label>
          有效划行时间
          <input
            type="text"
            aria-label={(label ?? '') + '有效划行时间'}
            placeholder="6:40.0 或 400"
            value={value.time}
            onChange={(e) => set({ time: normalizeErgTime(e.target.value) })}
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
        <label>含间歇总时间<input placeholder="分:秒" value={value.elapsed??''} onChange={e=>set({elapsed:normalizeErgTime(e.target.value)})}/></label>
        <label>平均心率 / bpm<input type="number" value={value.averageHeartRate??''} onChange={e=>set({averageHeartRate:e.target.value})}/></label>
        <label>最高心率 / bpm<input type="number" value={value.maxHeartRate??''} onChange={e=>set({maxHeartRate:e.target.value})}/></label>
        {distance>0 && <span>{distance} m {seconds && ' · '+(seconds*500/distance).toFixed(1)+' 秒/500 m'}</span>}
      </div>
      <table className="data-table erg-result-form-splits">
        <thead>
          <tr>
            <th>{grouped?'组次':'分段'}</th>
            <th>用时（分:秒.0）</th>
            <th>桨频 / spm</th><th>心率 / bpm</th><th>功率 / W</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: count }, (_, i) => (
            <tr key={i}>
              <td>{grouped?i+1:(i+1)*500+' m'}</td>
              <td>
                <input
                  type="text"
                  aria-label={(label ?? '') + '第' + (i + 1) + '段用时'}
                  placeholder="1:40.0"
                  value={value.splits[i] ?? ''}
                  onChange={(e) => setSplit('splits', i, normalizeErgTime(e.target.value))}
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
              {(['hearts','powers'] as const).map(k=><td key={k}><input type="number" aria-label={'第'+(i+1)+'段'+(k==='hearts'?'心率':'功率')} value={value[k][i]??''} onChange={e=>setSplit(k,i,e.target.value)}/></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
