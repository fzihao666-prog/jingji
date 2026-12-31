import './ErgExcelImport.css';
import { normalizeErgTime, parseErgTime } from '../../shared/erg-tests';
import { useEffect, useState } from 'react';
import type { ErgRecord } from '../../server/data-import/ergometer-workbook';

type Person = { id: number; name: string };
type Pending = { record: ErgRecord & {dateEdited?: boolean}; id: number; reason: string };

type Correction = NonNullable<ErgRecord['corrections']>[number];
const fields = { distance:'距离（米）', seconds: '用时', strokeRate: '桨频', heartRate: '心率', unlabelled: '数值' };

function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10) === day;
}

function validate(cell: Correction) {
  if (cell.field === 'seconds') {
    const value = parseErgTime(cell.raw);
    return value && value <= 86400 ? '' : '请输入秒数或分:秒，秒位须小于 60';
  }
  const n = Number(cell.raw);
  if (!cell.raw.trim() || !Number.isFinite(n) || n < 0) return '请输入非负数';
  if (cell.field==='distance' && n<=0) return '请填写正数距离';
  if (cell.field === 'heartRate' && (n < 1 || n > 250)) return '心率范围 1–250';
  if (cell.field === 'strokeRate' && n > 100) return '桨频范围 0–100';
  return '';
}

export function ErgExcelImport({ people, apply, disabled, eligible, onPending, children, hidden }: {
  children: (rows: (athleteId?: number) => React.ReactNode) => React.ReactNode;
  hidden?: boolean;
  people: Person[];
  apply: (record: ErgRecord, id: number, replace: boolean) => string | undefined;
  disabled?: boolean;
  eligible?: (record: ErgRecord) => boolean;
  onPending?: (count: number) => void;
}) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  useEffect(() => onPending?.(pending.length + Number(busy)), [pending.length, busy, onPending]);
  async function load(file: File) {
    setBusy(true);
    try {
      if (file.size > 10 * 1024 * 1024) throw Error('Excel 文件不能超过 10 MB');
      const { readErgometerWorkbook } = await import('../../server/data-import/ergometer-workbook');
      const result = readErgometerWorkbook(await file.arrayBuffer(), true, !!eligible);
      let filled = 0;
      const next: Pending[] = [];
      for (const record of result.records) {
        if (eligible && validDay(record.date) && !eligible(record)) continue;
        const matches = people.filter(person => person.name.trim() === record.name);
        const id = matches.length === 1 ? matches[0].id : 0;
        const reason = (record.timePlan && !parseErgTime(record.timePlan.elapsed)) || record.corrections?.length || !validDay(record.date) ? '待核对' : id ? apply(record, id, false) : '请选择运动员';
        if (reason) next.push({ record, id, reason });
        else filled++;
      }
      setCount(filled);
      setPending(next);
      setIssues((!filled && !next.length && !result.issues.length ? ['没有符合当前录入范围的成绩'] : []).concat(result.issues.map(issue => `${issue.sheet} · ${issue.cell} · ${issue.message}`)));
    } catch (error) {
      setIssues([error instanceof Error ? error.message : '无法读取 Excel']);
    } finally {
      setBusy(false);
    }
  }
  const toolbar = <div>
    <label>导入 Excel <input type="file" aria-label="导入 Excel" accept=".xlsx,.xls" disabled={disabled || busy || pending.length > 0}
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void load(file);
      }} /></label>
    {count > 0 && <span role="status">已预填 {count} 条</span>}
    {issues.map((issue, index) => <div key={index} role="alert">{issue}</div>)}
  </div>;
  function rows(athleteId?: number) {
    return pending.map(({ record, id, reason }, index) => {
      if (eligible && id !== athleteId) return null;
      const key = record.sheet + ':' + record.row;
      const invalid = (record.timePlan && !parseErgTime(record.timePlan.elapsed)) || !validDay(record.date) || record.corrections?.some(validate);
      function patch(changes: Partial<Pending>) {
        setPending(list => list.map((row, i) => i === index ? { ...row, ...changes } : row));
      }
      function remove() {
        setPending(list => list.filter((_, i) => i !== index));
      }
      function accept() {
        if (eligible && !eligible(record)) return patch({reason:'日期与当前课次不符'});
        const splits = record.splits.map(split => ({...split}));
        for (const cell of record.corrections ?? []) {
          splits[cell.order - 1][cell.field==='distance'?'seconds':cell.field] = cell.field === 'seconds' ? parseErgTime(cell.raw) : Number(cell.raw);
        }
        const error = apply({...record,splits,corrections:undefined}, id, reason === '已有录入草稿' || reason === '工作簿内有重复成绩');
        if (error) return patch({reason:error});
        remove();
        setCount(value => value + 1);
      }
      const identity = <div>
        <strong>{record.name || '缺少姓名'}</strong> · {record.timePlan?record.timePlan.minutes+' 分钟':record.metres+' 米 × '+record.groups}
        <select aria-label={record.name+'匹配运动员'} value={id} disabled={disabled}
          onChange={event => patch({id:Number(event.target.value), reason:'待核对'})}>
          <option value={0}>选择运动员</option>
          {people.map(person => <option value={person.id} key={person.id}>{person.name}（{person.id}）</option>)}
        </select>
      </div>;
      const inputs = <div className="erg-corrections">
        {validDay(record.date) && !record.dateEdited ? record.date : <label>日期
          <input value={record.date} disabled={disabled} onChange={event => patch({record:{...record,date:event.target.value,dateEdited:true}})}/>
          {!validDay(record.date) && <span role="alert">请输入有效日期 YYYY-MM-DD</span>}
        </label>}
        {record.timePlan&&<label>有效用时<input value={record.timePlan.elapsed} onChange={event=>patch({record:{...record,timePlan:{...record.timePlan!,elapsed:normalizeErgTime(event.target.value)}}})}/>{!parseErgTime(record.timePlan.elapsed)&&<span role="alert">请填写分:秒</span>}</label>}
        {record.corrections?.map((cell, j) => {
          const message = validate(cell);
          return <label key={j}>第 {cell.order} 组{fields[cell.field]}
            <input value={cell.raw} disabled={disabled} aria-invalid={!!message}
              onChange={event => patch({record:{...record, corrections:record.corrections?.map((item,k) =>
                k === j ? {...item,raw:cell.field==='seconds'?normalizeErgTime(event.target.value):event.target.value} : item)}})}/>
            {message && <span role="alert">{message}</span>}
          </label>;
        })}
        {reason !== '待核对' && <span>{reason}</span>}
        <button type="button" className="secondary-button" disabled={disabled || !id || invalid} onClick={accept}>采用导入值</button>
        <button type="button" className="secondary-button" disabled={disabled} onClick={remove}>跳过此行</button>
      </div>;
      return eligible ? <div className="actual-erg-row erg-correction-row" key={key}>{identity}{inputs}</div> :
        <tr className="erg-correction-row" key={key}><td>{identity}</td><td colSpan={5}>{inputs}</td></tr>;
    });
  }
  return <>{!hidden && toolbar}{children(rows)}</>;
}
