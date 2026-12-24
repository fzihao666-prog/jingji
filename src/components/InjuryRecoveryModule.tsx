import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  LoaderCircle,
  Plus,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { api } from '../api';
import type { Athlete, InjuryRecord, InjuryRtpWorkflow, InjuryStatus, User } from '../types';
import { formatDate, toIsoDate } from '../utils';

type Props = { athlete: Athlete; user: User; asOfDate?: string; focusRecordId?: number; onSaved?: () => void; onOpenTestModule?: (kind: 'strength' | 'special') => void };

const statusMeta: Record<InjuryStatus, { label: string; color: string; description: string }> = {
  healthy: { label: '健康', color: '#504bc5', description: '当前没有训练限制' },
  observation: { label: '观察中', color: '#d79a16', description: '需要持续关注症状变化' },
  restricted: { label: '限制训练', color: '#e17636', description: '按训练限制调整计划' },
  rehab: { label: '康复中', color: '#397da6', description: '正在执行恢复安排' },
  suspended: { label: '暂停训练', color: '#d44c3e', description: '暂停相关训练并等待复查' },
};

const sideLabels: Record<InjuryRecord['side'], string> = {
  left: '左侧',
  right: '右侧',
  bilateral: '双侧',
  center: '中间',
  unspecified: '未区分',
};

const emptyForm = () => ({
  injuryName: '',
  bodyPart: '肩部',
  side: 'unspecified' as InjuryRecord['side'],
  status: 'observation' as InjuryStatus,
  painScore: 0,
  onsetDate: toIsoDate(new Date()),
  restrictions: '',
  rehabPlan: '',
  reviewDate: '',
  note: '',
});

const emptyConfirmationForm = () => ({
  status: 'observation' as Exclude<InjuryStatus, 'healthy'>,
  injuryName: '',
  restrictions: '',
  rehabPlan: '',
  reviewDate: '',
  note: '',
});

const emptyRtpWorkflow = (injuryRecordId: number): InjuryRtpWorkflow => ({
  injuryRecordId,
  stage: 'initial',
  stageGoal: '',
  painReviewed: false,
  trainingRestrictionReviewed: false,
  strengthTestReviewed: false,
  specialTestReviewed: false,
  rehabConfirmed: false,
  conditioningConfirmed: false,
  headCoachConfirmed: false,
  updatedBy: null,
  updatedAt: null,
});

const rtpStageLabels: Record<InjuryRtpWorkflow['stage'], string> = {
  initial: '初步处理', rehab: '康复训练', function: '功能恢复', sport: '专项恢复', rtp: '复出评估',
};

export function InjuryRecoveryModule({ athlete, user, asOfDate, focusRecordId, onSaved, onOpenTestModule }: Props) {
  const [records, setRecords] = useState<InjuryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [confirmationForm, setConfirmationForm] = useState(emptyConfirmationForm);
  const [actionBusy, setActionBusy] = useState(false);
  const [rtpWorkflow, setRtpWorkflow] = useState<InjuryRtpWorkflow | null>(null);
  const [rtpSaving, setRtpSaving] = useState(false);
  const isAthlete = user.role === 'ATL';
  const canManageActions = !isAthlete && user.role !== 'OBS';
  const current = records.find(
    (record) => (!asOfDate || record.onsetDate <= asOfDate) && !record.note.includes('模拟数据') && (focusRecordId ? record.id === focusRecordId : true)
  ) ?? null;
  const currentMeta = statusMeta[current?.status || 'healthy'];
  const visibleRecords = expanded ? records : records.slice(0, 4);

  useEffect(() => {
    if (!current || current.recordType !== 'formal' || !['restricted', 'rehab', 'suspended'].includes(current.status)) {
      setRtpWorkflow(null);
      return;
    }
    let cancelled = false;
    api.injuryRtpWorkflow(athlete.id, current.id).then(({ workflow }) => {
      if (!cancelled) setRtpWorkflow(workflow ?? emptyRtpWorkflow(current.id));
    }).catch(() => { if (!cancelled) setRtpWorkflow(emptyRtpWorkflow(current.id)); });
    return () => { cancelled = true; };
  }, [athlete.id, current?.id, current?.recordType, current?.status]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMessage('');
    api
      .injuryRecords(athlete.id)
      .then(({ records: nextRecords }) => {
        if (!cancelled) setRecords(nextRecords);
      })
      .catch((error) => {
        if (!cancelled) setMessage(error instanceof Error ? error.message : '伤病记录读取失败。');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [athlete.id]);

  const reviewNotice = useMemo(() => {
    if (!current?.reviewDate) return '';
    const days = Math.ceil((Date.parse(`${current.reviewDate}T12:00:00`) - Date.now()) / 86400000);
    if (days < 0) return `复查日期已过${Math.abs(days)}天`;
    if (days === 0) return '今天需要复查';
    return `${days}天后复查`;
  }, [current]);

  const openDialog = () => {
    setForm(emptyForm());
    setMessage('');
    setDialogOpen(true);
  };

  const openConfirmation = () => {
    if (!current || current.recordType !== 'feedback') return;
    setConfirmationForm({ ...emptyConfirmationForm(), injuryName: current.injuryName });
    setConfirmationOpen(true);
  };

  const confirmFeedback = async (event: FormEvent) => {
    event.preventDefault();
    if (!current) return;
    setActionBusy(true);
    setMessage('');
    try {
      const result = await api.confirmInjuryFeedback(athlete.id, current.id, {
        action: 'formal',
        ...confirmationForm,
      });
      setRecords((currentRecords) => [result.record, ...currentRecords]);
      setConfirmationOpen(false);
      setMessage(result.message);
      onSaved?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '反馈确认失败。');
    } finally {
      setActionBusy(false);
    }
  };

  const markNoRestriction = async () => {
    if (!current) return;
    if (!window.confirm('确认该反馈无需训练限制？系统会新增一条健康处理记录。')) return;
    setActionBusy(true);
    setMessage('');
    try {
      const result = await api.confirmInjuryFeedback(athlete.id, current.id, {
        action: 'no_restriction', restrictions: '', rehabPlan: '', reviewDate: '', note: '评估后暂不限制训练。',
      });
      setRecords((currentRecords) => [result.record, ...currentRecords]);
      setMessage(result.message);
      onSaved?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '反馈处理失败。');
    } finally {
      setActionBusy(false);
    }
  };

  const resolveCurrent = async (event: FormEvent) => {
    event.preventDefault();
    if (!current) return;
    setActionBusy(true);
    setMessage('');
    const formElement = event.currentTarget as HTMLFormElement;
    const note = new FormData(formElement).get('note');
    try {
      const result = await api.resolveInjuryRecord(athlete.id, current.id, typeof note === 'string' ? note : '');
      setRecords((currentRecords) => [result.record, ...currentRecords]);
      setResolveOpen(false);
      setMessage(result.message);
      onSaved?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '恢复训练确认失败。');
    } finally {
      setActionBusy(false);
    }
  };

  const saveRtpWorkflow = async () => {
    if (!current || !rtpWorkflow) return;
    setRtpSaving(true);
    setMessage('');
    try {
      const result = await api.saveInjuryRtpWorkflow(athlete.id, current.id, {
        stage: rtpWorkflow.stage,
        stageGoal: rtpWorkflow.stageGoal,
        painReviewed: rtpWorkflow.painReviewed,
        trainingRestrictionReviewed: rtpWorkflow.trainingRestrictionReviewed,
        strengthTestReviewed: rtpWorkflow.strengthTestReviewed,
        specialTestReviewed: rtpWorkflow.specialTestReviewed,
        rehabConfirmed: rtpWorkflow.rehabConfirmed,
        conditioningConfirmed: rtpWorkflow.conditioningConfirmed,
        headCoachConfirmed: rtpWorkflow.headCoachConfirmed,
      });
      setRtpWorkflow(result.workflow);
      setMessage(result.message);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '复出评估保存失败。');
    } finally {
      setRtpSaving(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const result = await api.createInjuryRecord(athlete.id, form);
      setRecords((currentRecords) => [result.record, ...currentRecords]);
      setDialogOpen(false);
      setMessage(result.message);
      onSaved?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '记录保存失败。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="injury-recovery-module">
      <header className="injury-module-heading">
        <div className="injury-title-lockup">
          <h2>伤病与恢复</h2>
          <p>训练限制、恢复安排与历史记录</p>
        </div>
        <button data-action="edit" type="button" className="secondary-button" onClick={openDialog}>
          <Plus size={16} />
          {isAthlete ? '提交疼痛反馈' : '新增伤病记录'}
        </button>
      </header>

      {loading ? (
        <div className="injury-module-loading">
          <LoaderCircle className="spin" size={25} />
          正在读取健康记录
        </div>
      ) : (
        <div className="injury-module-body">
          <div
            className="injury-current-panel"
            style={{ '--injury-color': currentMeta.color } as CSSProperties}
          >
            <div className="injury-state-block">
              <span>当前状态</span>
              <strong>{current ? currentMeta.label : '暂无记录'}</strong>
              <small>{current ? currentMeta.description : '尚未录入伤病或恢复信息'}</small>
            </div>
            {current ? (
              <>
                <div className="injury-current-name">
                  <span>{current.recordType === 'feedback' ? '运动员反馈' : '当前问题'}</span>
                  <strong>{current.injuryName}</strong>
                  <small>
                    {sideLabels[current.side]} · {current.bodyPart} · 疼痛 {current.painScore == null ? '未提供' : `${current.painScore}/10`}
                  </small>
                </div>
                <div className="injury-current-review">
                  <CalendarClock size={18} />
                  <span>
                    <small>复查安排</small>
                    <strong>
                      {current.reviewDate ? formatDate(current.reviewDate) : '暂未设置'}
                    </strong>
                    {reviewNotice && <em>{reviewNotice}</em>}
                  </span>
                </div>
              </>
            ) : (
              <div className="injury-clear-state">
                <ShieldCheck size={27} />
                <span>建立第一条记录后，可持续追踪恢复变化。</span>
              </div>
            )}
          </div>

          {canManageActions && current?.recordType === 'feedback' && (
            <div className="injury-action-panel">
              <div><strong>待教练确认</strong><span>运动员已提交疼痛反馈，确认后才会形成正式处理记录。</span></div>
              <div><button type="button" className="secondary-button" disabled={actionBusy} onClick={() => void markNoRestriction()}>评估为无需限制</button><button type="button" className="primary-button" disabled={actionBusy} onClick={openConfirmation}><CheckCircle2 size={16} aria-hidden="true" />确认并建立正式记录</button></div>
            </div>
          )}

          {current && (
            <div className="injury-guidance-grid">
              <article>
                <span>训练限制</span>
                <p>
                  {current.restrictions ||
                    (current.recordType === 'feedback' ? '等待教练确认训练限制' : '未设置限制')}
                </p>
              </article>
              <article>
                <span>恢复安排</span>
                <p>
                  {current.rehabPlan ||
                    (current.recordType === 'feedback' ? '等待教练制定恢复安排' : '未填写恢复计划')}
                </p>
              </article>
              <article>
                <span>补充说明</span>
                <p>{current.note || '无补充说明'}</p>
              </article>
            </div>
          )}

          {canManageActions && current && ['restricted', 'rehab', 'suspended'].includes(current.status) && (
            <div className="injury-action-panel injury-resolve-panel">
              <div><strong>复出处理</strong><span>确认前请完成必要的临床和训练判断；此操作会生成新的健康结案记录。</span></div>
              <button type="button" className="secondary-button" disabled={actionBusy} onClick={() => setResolveOpen(true)}>确认恢复训练</button>
            </div>
          )}

          {canManageActions && rtpWorkflow && current && (
            <div className="injury-rtp-panel">
              <div className="injury-rtp-heading"><div><strong>复出评估</strong><span>测试内容在体能和专项训练页面维护，这里只记录评估阶段与确认情况。</span></div><small>{rtpWorkflow.updatedBy && rtpWorkflow.updatedAt ? `${rtpWorkflow.updatedBy}更新于${formatDate(rtpWorkflow.updatedAt)}` : '尚未保存评估'}</small></div>
              <div className="injury-rtp-controls"><label><span>当前阶段</span><select value={rtpWorkflow.stage} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, stage: event.target.value as InjuryRtpWorkflow['stage'] })}>{Object.entries(rtpStageLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label className="injury-rtp-goal"><span>阶段目标</span><input maxLength={300} value={rtpWorkflow.stageGoal} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, stageGoal: event.target.value })} placeholder="例如：完成专项动作且疼痛不增加" /></label></div>
              <div className="injury-rtp-checklist"><label><input type="checkbox" checked={rtpWorkflow.painReviewed} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, painReviewed: event.target.checked })} />疼痛状态已复核</label><label><input type="checkbox" checked={rtpWorkflow.trainingRestrictionReviewed} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, trainingRestrictionReviewed: event.target.checked })} />训练限制已复核</label><label><input type="checkbox" checked={rtpWorkflow.strengthTestReviewed} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, strengthTestReviewed: event.target.checked })} />力量测试已查看</label><label><input type="checkbox" checked={rtpWorkflow.specialTestReviewed} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, specialTestReviewed: event.target.checked })} />专项测试已查看</label><label><input type="checkbox" checked={rtpWorkflow.rehabConfirmed} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, rehabConfirmed: event.target.checked })} />康复师已确认</label><label><input type="checkbox" checked={rtpWorkflow.conditioningConfirmed} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, conditioningConfirmed: event.target.checked })} />体能教练已确认</label><label><input type="checkbox" checked={rtpWorkflow.headCoachConfirmed} onChange={(event) => setRtpWorkflow({ ...rtpWorkflow, headCoachConfirmed: event.target.checked })} />主管教练已确认</label></div>
              <footer className="injury-rtp-footer">{onOpenTestModule && <div className="injury-rtp-links"><span>相关测试：</span><button type="button" className="table-link" onClick={() => onOpenTestModule('strength')}>查看力量测试</button><button type="button" className="table-link" onClick={() => onOpenTestModule('special')}>查看专项测试</button></div>}<div><span>评估清单不会自动判定能否参赛。</span><button data-action="save" type="button" className="primary-button" disabled={rtpSaving} onClick={() => void saveRtpWorkflow()}>{rtpSaving ? <LoaderCircle className="spin" size={16} /> : <CheckCircle2 size={16} />}保存复出评估</button></div></footer>
            </div>
          )}

          <div className="injury-history-panel">
            <div className="injury-history-heading">
              <div>
                <Activity size={16} />
                <strong>历史记录</strong>
              </div>
              <small>全量病史，不受当前周期截断</small>
            </div>
            {visibleRecords.length ? (
              <div className="injury-timeline">
                {visibleRecords.map((record) => {
                  const meta = statusMeta[record.status];
                  return (
                    <article
                      key={record.id}
                      style={{ '--injury-color': meta.color } as CSSProperties}
                    >
                      <i />
                      <time>{formatDate(record.onsetDate)}</time>
                      <div>
                        <strong>{record.injuryName}</strong>
                        <span>
                          {sideLabels[record.side]} · {record.bodyPart} · 疼痛 {record.painScore == null ? '未提供' : `${record.painScore}/10`}
                        </span>
                      </div>
                      <b>{record.recordType === 'feedback' ? '待确认' : meta.label}</b>
                      <small>{record.createdBy}记录</small>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="injury-history-empty">
                <AlertTriangle size={18} />
                暂无历史记录
              </div>
            )}
            {records.length > 4 && (
              <button
                className="injury-history-more"
                type="button"
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? '收起记录' : `查看全部${records.length}条记录`}
              </button>
            )}
          </div>
        </div>
      )}

      {message && (
        <div className={message.includes('已') ? 'injury-message success' : 'injury-message'}>
          {message}
        </div>
      )}

      {dialogOpen && (
        <div
          className="injury-dialog-overlay"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && !saving) setDialogOpen(false);
          }}
        >
          <section
            className="injury-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="injury-dialog-title"
          >
            <header>
              <div>
                <h2 id="injury-dialog-title">
                  {isAthlete ? '提交疼痛反馈' : '新增伤病与恢复记录'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="关闭"
                disabled={saving}
                onClick={() => setDialogOpen(false)}
              >
                <X size={18} />
              </button>
            </header>
            <form onSubmit={submit}>
              <div className="injury-form-grid">
                <label>
                  <span>伤病部位</span>
                  <select
                    value={form.bodyPart}
                    onChange={(event) => setForm({ ...form, bodyPart: event.target.value })}
                  >
                    {['肩部', '肘部', '腕部', '腰背部', '髋部', '膝部', '踝部', '颈部', '其他'].map(
                      (part) => (
                        <option key={part}>{part}</option>
                      )
                    )}
                  </select>
                </label>
                <label>
                  <span>身体侧别</span>
                  <select
                    value={form.side}
                    onChange={(event) =>
                      setForm({ ...form, side: event.target.value as InjuryRecord['side'] })
                    }
                  >
                    <option value="unspecified">未区分</option>
                    <option value="left">左侧</option>
                    <option value="right">右侧</option>
                    <option value="bilateral">双侧</option>
                    <option value="center">中间</option>
                  </select>
                </label>
                <label className="wide">
                  <span>{isAthlete ? '不适情况' : '问题名称或诊断'}</span>
                  <input
                    required
                    maxLength={80}
                    placeholder={isAthlete ? '例如：划桨时右肩疼痛' : '例如：右肩袖劳损'}
                    value={form.injuryName}
                    onChange={(event) => setForm({ ...form, injuryName: event.target.value })}
                  />
                </label>
                <label>
                  <span>首次出现日期</span>
                  <input
                    required
                    type="date"
                    value={form.onsetDate}
                    onChange={(event) => setForm({ ...form, onsetDate: event.target.value })}
                  />
                </label>
                <label>
                  <span>疼痛评分（0—10）</span>
                  <input
                    required
                    type="number"
                    min="0"
                    max="10"
                    step="1"
                    value={form.painScore}
                    onChange={(event) =>
                      setForm({ ...form, painScore: Number(event.target.value) })
                    }
                  />
                </label>
                {!isAthlete && (
                  <label>
                    <span>当前状态</span>
                    <select
                      value={form.status}
                      onChange={(event) =>
                        setForm({ ...form, status: event.target.value as InjuryStatus })
                      }
                    >
                      {Object.entries(statusMeta).map(([value, meta]) => (
                        <option key={value} value={value}>
                          {meta.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!isAthlete && (
                  <label>
                    <span>复查日期</span>
                    <input
                      type="date"
                      min={form.onsetDate}
                      value={form.reviewDate}
                      onChange={(event) => setForm({ ...form, reviewDate: event.target.value })}
                    />
                  </label>
                )}
                {!isAthlete && (
                  <label className="wide">
                    <span>训练限制</span>
                    <textarea
                      maxLength={500}
                      placeholder="例如：暂停大重量卧拉，水上训练控制在U2以下"
                      value={form.restrictions}
                      onChange={(event) => setForm({ ...form, restrictions: event.target.value })}
                    />
                  </label>
                )}
                {!isAthlete && (
                  <label className="wide">
                    <span>恢复安排</span>
                    <textarea
                      maxLength={500}
                      placeholder="填写康复动作、频次及阶段目标"
                      value={form.rehabPlan}
                      onChange={(event) => setForm({ ...form, rehabPlan: event.target.value })}
                    />
                  </label>
                )}
                <label className="wide">
                  <span>补充说明</span>
                  <textarea
                    maxLength={800}
                    placeholder={
                      isAthlete ? '描述什么时候疼、哪些动作会加重' : '填写检查结果或其他注意事项'
                    }
                    value={form.note}
                    onChange={(event) => setForm({ ...form, note: event.target.value })}
                  />
                </label>
              </div>
              <footer>
                <p>
                  {isAthlete
                    ? '提交后由教练确认，运动员不能修改正式伤病记录。'
                    : '保存后形成新的历史记录，不覆盖以前的数据。'}
                </p>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={saving}
                  onClick={() => setDialogOpen(false)}
                >
                  取消
                </button>
                <button data-action="save" type="submit" className="primary-button" disabled={saving}>
                  {saving ? <LoaderCircle className="spin" size={16} /> : <Plus size={16} />}
                  {isAthlete ? '提交反馈' : '保存记录'}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
      {confirmationOpen && current && (
        <div className="injury-dialog-overlay" role="presentation">
          <section className="injury-dialog injury-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="injury-confirm-title">
            <header><div><h2 id="injury-confirm-title">确认疼痛反馈</h2><small>{athlete.name} · {current.bodyPart}</small></div><button type="button" aria-label="关闭" disabled={actionBusy} onClick={() => setConfirmationOpen(false)}><X size={18} /></button></header>
            <form onSubmit={confirmFeedback}><div className="injury-form-grid">
              <label className="wide"><span>正式问题名称</span><input required maxLength={80} value={confirmationForm.injuryName} onChange={(event) => setConfirmationForm({ ...confirmationForm, injuryName: event.target.value })} /></label>
              <label><span>确认状态</span><select value={confirmationForm.status} onChange={(event) => setConfirmationForm({ ...confirmationForm, status: event.target.value as typeof confirmationForm.status })}><option value="observation">观察中</option><option value="restricted">限制训练</option><option value="rehab">康复中</option><option value="suspended">暂停训练</option></select></label>
              <label><span>复查日期</span><input type="date" value={confirmationForm.reviewDate} onChange={(event) => setConfirmationForm({ ...confirmationForm, reviewDate: event.target.value })} /></label>
              <label className="wide"><span>训练限制</span><textarea maxLength={500} value={confirmationForm.restrictions} onChange={(event) => setConfirmationForm({ ...confirmationForm, restrictions: event.target.value })} placeholder="例如：暂停大重量卧拉，水上训练控制在U2以下" /></label>
              <label className="wide"><span>恢复安排</span><textarea maxLength={500} value={confirmationForm.rehabPlan} onChange={(event) => setConfirmationForm({ ...confirmationForm, rehabPlan: event.target.value })} placeholder="填写当前阶段的恢复安排" /></label>
              <label className="wide"><span>处理说明</span><textarea maxLength={800} value={confirmationForm.note} onChange={(event) => setConfirmationForm({ ...confirmationForm, note: event.target.value })} /></label>
            </div><footer><p>原始运动员反馈会保留，当前操作将新增一条正式记录。</p><button type="button" className="secondary-button" disabled={actionBusy} onClick={() => setConfirmationOpen(false)}>取消</button><button data-action="save" type="submit" className="primary-button" disabled={actionBusy}>{actionBusy ? <LoaderCircle className="spin" size={16} /> : <CheckCircle2 size={16} />}确认保存</button></footer></form>
          </section>
        </div>
      )}
      {resolveOpen && current && (
        <div className="injury-dialog-overlay" role="presentation">
          <section className="injury-dialog injury-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="injury-resolve-title">
            <header><div><h2 id="injury-resolve-title">确认恢复训练</h2><small>{athlete.name} · {current.bodyPart}</small></div><button type="button" aria-label="关闭" disabled={actionBusy} onClick={() => setResolveOpen(false)}><X size={18} /></button></header>
            <form onSubmit={resolveCurrent}><div className="injury-form-grid"><label className="wide"><span>确认说明</span><textarea name="note" required maxLength={800} placeholder="填写本次复查或训练评估依据" /></label></div><footer><p>系统会保留原康复记录，并新增一条健康结案记录。</p><button type="button" className="secondary-button" disabled={actionBusy} onClick={() => setResolveOpen(false)}>取消</button><button type="submit" className="primary-button" disabled={actionBusy}>{actionBusy ? <LoaderCircle className="spin" size={16} /> : <CheckCircle2 size={16} />}确认恢复</button></footer></form>
          </section>
        </div>
      )}
    </section>
  );
}
