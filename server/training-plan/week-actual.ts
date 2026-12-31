import {ergPlan} from '../../shared/erg-plan.ts';
import {ergDistances,isErgSession} from '../../shared/erg-tests.ts';
import {storeErgScore} from '../athlete/training-session-service.ts';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../core/auth.ts';
import { db } from '../core/db.ts';
import { beijingDate } from '../core/coach-daily-todos.ts';
import {
  readTeamPlanChecks,
  writeTeamPlanCheck,
  TeamPlanCheckError,
} from '../core/team-plan-checks.ts';
import { TrainingPlanLinkError } from '../core/training-plan-links.ts';
import {
  ergResultSchema,
  insertSession,
  sessionSchema,
  TrainingInputError,
} from '../athlete/training-session-service.ts';
import { COACH_REPORT_SOURCE } from '../athlete/self-daily-service.ts';
import { teamPlanScope } from './team-plan-scope.ts';
import { readTeamPlans } from './team-plan-service.ts';
import { resolveTeamPlanSessions } from '../../shared/team-plan.ts';
import type { WeekActual } from '../../shared/week-actual.ts';

const sessionId = z.string().min(1).max(100);
const metric = z.number().finite().nullable();
const optionalMetric=(max:number)=>z.number().min(0).max(max).nullable();
const score=z.object({
  itemId:sessionId,time:z.number().positive().max(86400),distance:z.number().positive().max(500000),
  elapsed:optionalMetric(86400),rate:optionalMetric(100),power:optionalMetric(3000),
  heart:optionalMetric(250),peak:optionalMetric(250),
  values:z.array(z.number().positive().nullable()).min(1).max(100),
  rates:z.array(optionalMetric(100)).max(100),hearts:z.array(optionalMetric(250)).max(100),powers:z.array(optionalMetric(3000)).max(100)
}).refine(r=>(r.elapsed===null||r.elapsed>=r.time)&&(r.peak??250)>=(r.heart??0)&&[r.rates,r.hearts,r.powers].every(a=>a.length===r.values.length));
const action = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('check'),
    items: z
      .array(z.object({ sessionId, revision: z.number().int().nonnegative() }))
      .min(1)
      .max(1000),
    status: z.enum(['executed', 'cancelled']).nullable(),
    reason: z.string().max(500).optional(),
  }),
  z.object({
    kind: z.literal('save'),
    sessionId,
    rows: z
      .array(
        z.object({
          athleteId: z.number().int().positive(),
          status: z.enum(['完成', '部分完成', '未参加']).optional(),
          note: z.string().trim().max(300).optional(),
          duration: metric,
          distance: metric,
          rpe: metric,
          ergItems:z.array(score).min(1).max(100).optional(),
          ergResult: ergResultSchema.optional(),
        })
      )
      .min(1),
  }),
]);
class Conflict extends Error {}
class Forbidden extends Error {}

function handle(req: Request, res: Response) {
  const user = req.authUser!;
  const id = Number(req.params.id);
  const input = req.method === 'POST' ? action.safeParse(req.body) : null;
  if (!Number.isSafeInteger(id) || id <= 0 || input?.success === false)
    return res.status(400).json({ message: '请核对计划和录入数据' });
  const change = input?.data;
  db.exec(change ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const scope = teamPlanScope(db, user);
    const plan = readTeamPlans(db).find((p) => p.id === id);
    if (!plan || !scope.teams.some((t) => t.id === plan.teamId && t.project === plan.project))
      throw new Forbidden('无权维护该队伍');
    if (plan.status !== 'published') throw new Conflict('计划版本已变化，请刷新');
    const athletes = scope.athletes
      .filter((a) => a.teamId === plan.teamId && a.project === plan.project)
      .map(({ id, name }) => ({ id, name }));
    const today = beijingDate(new Date());
    const snapshot = (): WeekActual => {
      const records = db
        .prepare(
          `SELECT s.id AS trainingId,s.athlete_id AS athleteId,l.session_id AS sessionId,s.session_date AS date,
 CASE WHEN s.duration_reported=1 THEN s.duration_min END AS duration,
 CASE WHEN s.distance_reported=1 THEN s.distance_km END AS distance,s.rpe,a.status,a.note
 FROM training_plan_execution_links l JOIN training_sessions s ON s.id=l.training_session_id
 LEFT JOIN plan_attendance a ON a.training_session_id=s.id
 JOIN training_plans p ON p.id=l.plan_id
 WHERE p.root_id=? AND p.team_id=? AND s.project_code=? AND s.project_status='confirmed'
 AND s.is_demo=0 AND s.quality IN ('valid','partial')
 AND lower(s.source) NOT LIKE '%demo%' AND lower(s.source) NOT LIKE '%seed%'
 AND lower(s.source) NOT LIKE '%estimated%' AND lower(s.source) NOT LIKE '%synthetic%'
 AND lower(s.source) NOT LIKE '%simulation%'`
        )
        .all(plan.rootId, plan.teamId, plan.project) as unknown as (WeekActual['records'][number] & {trainingId?:number})[];
      if(plan.project==='ROWING' && records.length && plan.data.sessions.some(s=>isErgSession(s.content,s.activityCode))){
        const indexed=new Map(records.map(r=>[r.trainingId,r]));
        const scores=db.prepare(`SELECT l.training_session_id trainingId,
          json_extract(session.value, '$.items[' || (t.attempt_order - 1) || '].id') itemId,
          json_group_object(m.metric_code,m.value_num) metrics
          FROM training_plan_execution_links l JOIN training_plans p ON p.id=l.plan_id
          JOIN json_each(p.plan_data,'$.sessions') session ON json_extract(session.value,'$.id')=l.session_id
          JOIN test_sessions t ON t.context_key='training_session:'||l.training_session_id
          JOIN training_sessions s ON s.id=l.training_session_id AND s.athlete_id=t.athlete_id
          JOIN test_measurements m ON m.test_session_id=t.id
          WHERE p.root_id=? AND p.team_id=? AND t.source='training_report' AND t.project_code='ROWING'
          AND t.is_demo=0 AND m.is_demo=0 AND m.source='training_report' AND m.metric_code GLOB 'erg_*'
          GROUP BY t.id`).all(plan.rootId,plan.teamId) as {trainingId:number;itemId:string|null;metrics:string}[];
        for(const score of scores){
          const record=indexed.get(score.trainingId);
          if(!record || !score.itemId)continue;
          const metrics:Record<string,number>={};
          for(const [key,value] of Object.entries(JSON.parse(score.metrics) as Record<string,number>)){
            metrics[/^erg_(2k|6k|5000)_sec$/.test(key)?'sec':key.replace(/^erg_(interval|\d+)_/,'')]=value;
          }
          (record.ergScores??=[]).push({itemId:score.itemId,metrics});
        }
      }
      for(const record of records)delete record.trainingId;
      const absent = db
        .prepare(
          "SELECT a.athlete_id AS athleteId,a.session_id AS sessionId,a.training_date AS date,a.status,a.note,null AS duration,null AS distance,null AS rpe FROM plan_attendance a JOIN training_plans p ON p.id=a.plan_id WHERE p.root_id=? AND p.team_id=? AND a.status='未参加'"
        )
        .all(plan.rootId, plan.teamId) as unknown as WeekActual['records'];
      for (const a of absent)
        if (
          !records.some(
            (r) => r.sessionId === a.sessionId && r.athleteId === a.athleteId && r.date === a.date
          )
        )
          records.push(a);
      const members = new Set(athletes.map((a) => a.id));
      return {
        today,
        athletes,
        checks: readTeamPlanChecks(db, id).map(
          ({ sessionId, itemId, status, reason, revision }) => ({
            sessionId,
            itemId,
            status,
            reason,
            revision,
          })
        ),
        records: records.filter((r) => members.has(r.athleteId)),
      };
    };
    const before = snapshot();
    const sessions = plan.data.sessions.filter((s) => s.category !== 'physical');
    if (change?.kind === 'check') {
      for (const item of change.items) {
        const s = sessions.find((s) => s.id === item.sessionId);
        if (!s || (change.status === 'executed' && s.date > today))
          throw new Conflict('请核对训练日期和项目');
        if (
          change.items.length > 1 &&
          before.checks.some((c) => c.sessionId === s.id && c.status !== 'pending')
        )
          throw new Conflict('确认状态已变化，请刷新');
        writeTeamPlanCheck(db, {
          ...item,
          planId: id,
          userId: user.id,
          status: change.status,
          reason: change.reason,
        });
      }
    }
    if (change?.kind === 'save') {
      const s = sessions.find((s) => s.id === change.sessionId);
      if (
        !s ||
        s.date > today ||
        before.checks.some((c) => c.sessionId === s.id && !c.itemId && c.status === 'cancelled')
      )
        throw new Conflict('请核对训练日期和取消状态');
      const seen = new Set(
        before.records
          .filter((r) => r.sessionId === s.id && r.date === s.date)
          .map((r) => r.athleteId)
      );
      for (const { athleteId, status = '完成', note = '', ...values } of change.rows) {
        const member = athletes.find((a) => a.id === athleteId);
        if (!member) throw new Forbidden('运动员不在当前队伍授权范围');
        if (seen.has(athleteId)) throw new Conflict(member.name + '已有记录，请刷新后重试');
        seen.add(athleteId);
        const saveAttendance = (trainingId: number | null) =>
          db
            .prepare(
              'INSERT INTO plan_attendance(plan_id,session_id,athlete_id,training_date,status,note,training_session_id) VALUES(?,?,?,?,?,?,?)'
            )
            .run(id, s.id, athleteId, s.date, status, note, trainingId);
        if (status === '未参加') {
          if (Object.values(values).some((v) => v !== null))
            throw new Conflict('未参加不能填报训练量');
          saveAttendance(null);
          continue;
        }
        const target = resolveTeamPlanSessions(plan, athleteId).find((t) => t.id === s.id)!;
        const {ergItems, ...base}=values;
        if(ergItems && (values.ergResult||plan.project!=='ROWING'||!isErgSession(target.content,target.activityCode)||new Set(ergItems.map(e=>e.itemId)).size!==ergItems.length))
          throw new Conflict('请核对测功仪子项');
        const only=ergItems?.length===1?ergItems[0]:undefined;
        const row = sessionSchema.safeParse({
          ...base,
          ...(ergItems?{distance:ergItems.reduce((sum,e)=>sum+e.distance,0)/1000,
            averageHeartRate:only?.heart,maxHeartRate:only?.peak,averagePowerW:only?.power,strokeRateSpm:only?.rate}:{}),
          teamPlanId: id,
          planSessionId: s.id,
          date: s.date,
          startTime: '',
          trainingType: s.category === 'special' ? '专项训练' : '恢复训练',
          content: target.content,
          activityCode: target.activityCode,
        });
        if (!row.success)
          throw new TrainingInputError(member.name + '的时长、距离、RPE 或训练内容不符合填报要求');
        const trainingId=insertSession(athleteId,row.data,COACH_REPORT_SOURCE,user.id);
        saveAttendance(trainingId);
        for(const result of ergItems??[]){
          const index=target.items?.findIndex(item=>item.id===result.itemId)??-1;
          const item=target.items?.[index];
          if(!item)throw new Conflict('测功仪子项已变更');
          const spec=ergPlan(item);
          const total=spec.timed?result.distance:result.time;
          const sum=result.values.reduce<number>((acc,n)=>acc+(n??0),0);
          const count=spec.free?1:spec.grouped?(spec.timed?result.time/spec.step:result.distance/spec.metres):Math.ceil((spec.timed?result.time:result.distance)/spec.step);
          if(!spec.valid||count!==result.values.length||count>spec.count||sum>total+0.1||
            (result.values.every(n=>n!=null)&&Math.abs(total-sum)>0.1))
            throw new Conflict(member.name+'的分段和合计不匹配');
          const standard=!spec.grouped&&!spec.timed&&spec.step===500&&ergDistances.some(d=>d===result.distance)&&result.distance===spec.target;
          const protocol=standard?'测功仪 '+result.distance+' m':'测功仪 '+spec.label;
          storeErgScore(athleteId,trainingId,s.date,user.id,{...result,
            groupMetres:spec.grouped&&!spec.timed?spec.metres:undefined,splits:result.values,elapsed:result.elapsed??undefined},
            {protocol,attempt:index+1,itemId:item.id,custom:!standard,step:spec.step,timed:spec.timed,distance:result.distance,heart:result.heart,peak:result.peak});
        }
      }
    }
    if (change)
      db.prepare(
        "INSERT INTO audit_logs(user_id,action,entity_type,entity_id,detail) VALUES(?,?,'training_plan',?,?)"
      ).run(
        user.id,
        change.kind === 'save' ? 'TEAM_PLAN_ACTUAL' : 'TEAM_PLAN_CHECK_BATCH',
        id,
        JSON.stringify(
          change.kind === 'save'
            ? { sessionId: change.sessionId, count: change.rows.length }
            : change
        )
      );
    const result = change ? snapshot() : before;
    db.exec('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    if (e instanceof Forbidden) return res.status(403).json({ message: e.message });
    if (e instanceof Conflict || e instanceof TeamPlanCheckError)
      return res.status(409).json({ message: e.message });
    if (e instanceof TrainingInputError || e instanceof TrainingPlanLinkError)
      return res.status(400).json({ message: e.message });
    throw e;
  }
}
export function registerWeekActual(app: Express) {
  const roles = requireRole('SCC', 'REG', 'TD', 'DMD');
  app
    .route('/api/team-plans/:id/actual')
    .get(requireAuth, roles, handle)
    .post(requireAuth, roles, handle);
}
