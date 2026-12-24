import { History, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  biochemistryMetrics, testosteroneCortisolRatio,
  type BiochemistryHistory,
} from '../../shared/athlete-biochemistry';
import { api } from '../api';
import { EChart } from '../components/EChart';
import { AppCard } from '../components/PageLayout';
import { AthleteBiochemistryDialog, type BiochemistryAction } from './AthleteBiochemistryDialog';
import { biochemistryChart } from './athlete-biochemistry-chart';
import './AthleteBiochemistryModule.css';

const charts = [
  ['testosterone', '睾酮、皮质醇及 T/C 比值'],
  ['urea', '血尿素'],
  ['hemoglobin', '血红蛋白'],
  ['ck', '肌酸激酶（CK）'],
] as const;

export function AthleteBiochemistryModule({ athleteId, canEdit }: {
  athleteId: number;
  canEdit: boolean;
}) {
  const [data, setData] = useState<BiochemistryHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [ascending, setAscending] = useState(false);
  const [action, setAction] = useState<BiochemistryAction | null>(null);
  const historyDialog = useRef<HTMLDialogElement>(null);
  const historyScroll = useRef<HTMLDivElement>(null);
  const closeHistoryButton = useRef<HTMLButtonElement>(null);
  const [historyAtEnd, setHistoryAtEnd] = useState(false);

  useEffect(() => {
    const dialog = historyDialog.current;
    const scroll = historyScroll.current;
    if (!dialog || !scroll) return;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.cancelable || event.deltaY === 0) return;
      const { left, right, top, bottom } = dialog.getBoundingClientRect();
      // 原生模态弹窗会收到遮罩上的滚轮事件，按坐标区分弹窗和页面。
      if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) return;

      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scroll.clientHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? parseFloat(getComputedStyle(scroll).lineHeight) || 16
        : 1;
      scroll.scrollTop += event.deltaY * unit;
    };

    dialog.addEventListener('wheel', onWheel, { passive: false });
    return () => dialog.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.athleteBiochemistry(athleteId, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) { setData(result); setLoading(false); }
      },
      (cause) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : '检测数据读取失败。');
          setLoading(false);
        }
      },
    );
    return () => controller.abort();
  }, [athleteId, revision]);

  const records = data?.records ?? [];
  const filtered = records.filter(({ date }) => (!from || date >= from) && (!to || date <= to));
  return (
    <section className="biochemistry-module personal-profile-section app-card" aria-labelledby="biochemistry-heading" aria-busy={loading}>
      <div className="biochemistry-toolbar biochemistry-module-header">
        <h2 id="biochemistry-heading">生理生化指标</h2>
        <div className="biochemistry-header-actions">
          {canEdit && (
            <button type="button" className="primary-button" data-action="edit" disabled={loading || !!error} onClick={() => setAction({ kind: 'record' })}>
              <Plus size={16} aria-hidden="true" /> 新增检测记录
            </button>
          )}
          <button type="button" className="secondary-button" aria-haspopup="dialog" disabled={!data} onClick={() => historyDialog.current?.showModal()}>
            <History size={16} aria-hidden="true" /> 历史检测记录
          </button>
        </div>
      </div>
      {notice && <p role="status">{notice}</p>}
      {loading && <p role="status">正在读取检测数据…</p>}
      {error && <div role="alert">{error}{' '}
        <button type="button" className="secondary-button" onClick={() => setRevision((value) => value + 1)}>重试</button>
      </div>}
      {data && <>
        <div className="biochemistry-toolbar biochemistry-filters" role="group" aria-label="趋势日期范围">
          <label>开始日期<input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
          <label>结束日期<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
          {(from || to) && <button type="button" className="secondary-button" onClick={() => { setFrom(''); setTo(''); }}>清除筛选</button>}
        </div>
        {from && to && from > to && <p role="alert">结束日期必须等于或晚于开始日期。</p>}
        <div className="biochemistry-grid">
          {charts.map(([metric, title]) => {
            const reference = data.references.find((entry) => entry.metric === metric);
            const hasValues = filtered.some((row) => row[metric] !== null || (metric === 'testosterone' && row.cortisol !== null));
            return (
              <AppCard key={metric} className="biochemistry-chart-card">
                <div className="biochemistry-toolbar">
                  <h3>{title}</h3>
                </div>
                <div className="biochemistry-chart">
                  <EChart label={`${title}检测趋势`} option={biochemistryChart(filtered, metric, reference)} />
                  {!hasValues && <p className="biochemistry-chart-empty">暂无检测数据</p>}
                </div>
                {reference && <p className="biochemistry-reference">
                  {reference.institution} · {reference.population} ·{' '}
                  {reference.lower !== null && `下限 ${reference.lower} ${reference.unit}`}
                  {reference.lower !== null && reference.upper !== null && ' / '}
                  {reference.upper !== null && `上限 ${reference.upper} ${reference.unit}`}
                </p>}
              </AppCard>
            );
          })}
        </div>
      </>}
      <dialog ref={historyDialog} className="body-composition-dialog biochemistry-history" aria-labelledby="biochemistry-history-heading">
        <header className="biochemistry-toolbar">
          <h2 id="biochemistry-history-heading">历史检测记录</h2>
          <button ref={closeHistoryButton} type="button" className="secondary-button" onClick={() => historyDialog.current?.close()}>关闭</button>
        </header>
        <div className="biochemistry-history-content" aria-busy={loading}>
          <div className="biochemistry-toolbar">
            <label>日期排序 <select value={ascending ? 'asc' : 'desc'} onChange={(event) => {
              setAscending(event.target.value === 'asc');
              if (historyScroll.current) historyScroll.current.scrollTop = 0;
              setHistoryAtEnd(false);
            }}>
              <option value="desc">由近到远</option><option value="asc">由远到近</option>
            </select></label>
          </div>
          {notice && <p role="status">{notice}</p>}
          {error && <div role="alert">{error}{' '}
            <button type="button" className="secondary-button" onClick={() => setRevision((value) => value + 1)}>重试</button>
          </div>}
          <div className="biochemistry-history-table" role="region" tabIndex={0} aria-labelledby="biochemistry-history-heading">
            <div ref={historyScroll} className="biochemistry-table-scroll" role="group"
              tabIndex={records.length > 3 ? 0 : undefined} aria-label="检测记录纵向滚动区域"
              onScroll={(event) => {
                const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
                setHistoryAtEnd(scrollHeight > clientHeight && scrollHeight - clientHeight - scrollTop <= 1);
              }}>
              <table aria-labelledby="biochemistry-history-heading">
                <thead><tr>
                  <th scope="col" aria-sort={ascending ? 'ascending' : 'descending'}>检测日期</th>
                  {biochemistryMetrics.map(([key, name, unit]) => <th scope="col" key={key}>{name}<br />{unit}</th>)}
                  <th scope="col">T/C 比值</th><th scope="col">备注</th><th scope="col">来源</th>
                  {canEdit && <th scope="col">操作</th>}
                </tr></thead>
                <tbody>
                  {records.length === 0 && (
                    <tr><td colSpan={biochemistryMetrics.length + (canEdit ? 5 : 4)}>暂无检测记录</td></tr>
                  )}
                  {(ascending ? [...records].reverse() : records).map((record) => {
                    const ratio = testosteroneCortisolRatio(record.testosterone, record.cortisol);
                    return <tr key={record.id}>
                      <th scope="row">{record.date}</th>
                      {biochemistryMetrics.map(([key]) => <td key={key}>{record[key] ?? '—'}</td>)}
                      <td>{ratio?.toPrecision(4) ?? '—'}</td>
                      <td><span className="biochemistry-note" title={record.note || undefined}>{record.note || '—'}</span></td>
                      <td>{record.imported ? '测试库' : '档案录入'}</td>
                      {canEdit && <td><div className="biochemistry-actions">
                        {!record.imported && <>
                          <button data-action="edit" type="button" className="secondary-button" aria-label={`编辑 ${record.date} 检测记录`} disabled={loading || !!error} onClick={() => setAction({ kind: 'record', record })}>编辑</button>
                          <button data-action="danger" type="button" className="secondary-button" aria-label={`删除 ${record.date} 检测记录`} disabled={loading || !!error} onClick={() => setAction({ kind: 'delete', record })}>删除</button>
                        </>}
                      </div></td>}
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <div className="biochemistry-history-end" role="status">
            {historyAtEnd && records.length > 3 ? '已经是最后一条啦' : ''}
          </div>
        </div>
      </dialog>
      {action && <AthleteBiochemistryDialog athleteId={athleteId} action={action}
        onClose={() => setAction(null)} onSaved={(message) => {
          setAction(null);
          if (action.kind === 'delete') closeHistoryButton.current?.focus();
          setNotice(action.kind === 'record' && !action.record ? '' : message);
          setRevision((value) => value + 1);
        }} />}
    </section>
  );
}
