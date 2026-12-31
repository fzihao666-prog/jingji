import { z } from 'zod';
import { db } from '../core/db.ts';
import { isValidIsoDate } from '../core/utils.ts';
import { trainingContext, validateSessionQuantity, TrainingInputError } from '../../shared/training-context.ts';
export { TrainingInputError } from '../../shared/training-context.ts';
import {
  resolveTrainingPlanLink,
  saveTrainingPlanLink,
  TrainingPlanLinkError,
} from '../core/training-plan-links.ts';

const optionalNumber = (max: number) =>
  z
    .union([z.string().max(20), z.number(), z.null()])
    .optional()
    .transform((value) => (value === undefined || value === null || (typeof value === 'string' && value.trim() === '') ? null : Number(value)))
    .refine((value) => value === null || (Number.isFinite(value) && value >= 0 && value <= max));

export const ergResultSchema = z
  .object({
    distance: z.number().int().positive().max(500000),
    groupMetres: z.number().int().positive().optional(),
    elapsed: z.number().positive().max(86400).optional(),
    averageHeartRate: z.number().positive().max(250).optional(),
    maxHeartRate: z.number().positive().max(250).optional(),
    hearts: z.array(z.number().positive().max(250).nullable()).max(100).optional(),
    powers: z.array(z.number().min(0).max(3000).nullable()).max(100).optional(),
    time: z.number().positive().finite().max(3600),
    rate: z.number().min(0).max(100).nullable(),
    power: z.number().min(0).max(3000).nullable(),
    splits: z.array(z.number().positive().finite().max(3600).nullable()).max(100),
    rates: z.array(z.number().min(0).max(100).nullable()).max(100),
  })
  .refine((v) => (v.groupMetres || [2000,5000,6000].includes(v.distance)) &&
    v.splits.length === v.distance / (v.groupMetres ?? 500) &&
    [v.rates,v.hearts,v.powers].every(a=>!a || a.length===v.splits.length) &&
    (!v.elapsed || v.elapsed>=v.time) && (!v.maxHeartRate || (v.averageHeartRate??0)<=v.maxHeartRate))
  .refine((v) => v.splits.every((x) => x === null || x <= v.time));

// 本人填报与教练代填共用同一份校验，保证两条写入路径口径一致。
export const sessionSchema = z
  .strictObject({
    teamPlanId: z.number().int().positive().optional(),
    planSessionId: z.string().trim().min(1).max(100).optional(),
    date: z.string().refine(isValidIsoDate),
    startTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .or(z.literal('')),
    trainingType: z.enum(['专项训练', '体能训练', '恢复训练']),
    intensityZone: z.string().trim().max(20).optional().default(''),
    intensitySystem: z.string().trim().max(40).optional(),
    activityCode: z.string().trim().max(40).optional(),
    rulesVersion: z.string().trim().max(60).optional(),
    cadenceRpm: optionalNumber(300).optional(),
    content: z.string().trim().min(1).max(500),
    duration: optionalNumber(1440).refine(value => value === null || value > 0),
    distance: optionalNumber(500),
    rpe: optionalNumber(10),
    averageHeartRate: optionalNumber(250),
    maxHeartRate: optionalNumber(250),
    averagePowerW: optionalNumber(3000),
    strokeRateSpm: optionalNumber(100),
    ergResult: ergResultSchema.optional(),
  })
  .refine(
    (row) =>
      (row.averageHeartRate ?? row.ergResult?.averageHeartRate ?? 0) <=
      (row.maxHeartRate ?? row.ergResult?.maxHeartRate ?? 250),
    { path: ['averageHeartRate'] }
  );

export type SessionInput = z.infer<typeof sessionSchema>;

export type SessionRow = {
  projectCode: string | null;
  activityCode: string | null;
  intensitySystem: string | null;
  rulesVersion: string | null;
  cadenceRpm: number | null;
  id: number;
  date: string;
  startTime: string;
  trainingType: string;
  intensityZone: string;
  content: string;
  duration: number | null;
  distance: number | null;
  rpe: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  averagePowerW: number | null;
  strokeRateSpm: number | null;
  source: string;
  createdBy: number | null;
  teamPlanId: number | null;
  planSessionId: string | null;
};

function saveContext(athleteId: number, sessionId: number, row: SessionInput, isNew = false) {
  const athlete = db.prepare('SELECT project FROM athletes WHERE id = ?').get(athleteId) as { project: string } | undefined;
  if (!athlete) throw new TrainingInputError('运动员不存在。');
  const context = trainingContext(athlete.project, row);
  validateSessionQuantity(athlete.project, row);
  const stored = db.prepare('SELECT project_code AS project FROM training_sessions WHERE id=? AND athlete_id=?').get(sessionId,athleteId) as { project: string | null } | undefined;
  if (stored?.project && stored.project !== context.project) throw new TrainingInputError('历史课次不属于当前项目，不能修改其归属。');
  if (row.cadenceRpm != null && !db.prepare(`SELECT 1 FROM metric_definitions md
    JOIN training_metric_applicability ma ON ma.metric_code=md.code
    WHERE md.code='cadenceRpm' AND md.unit='rpm' AND md.active=1 AND ma.activity_code=?`).get(context.activity))
    throw new TrainingInputError('踏频指标未启用或活动配置已变化，请刷新后重试。');
  db.prepare(`UPDATE training_sessions SET project_code = CASE WHEN ? THEN ? ELSE project_code END,
    project_status = CASE WHEN ? THEN 'confirmed' ELSE project_status END,
    project_source = CASE WHEN ? THEN 'authenticated_write' ELSE project_source END, activity_code = ?, training_category = ?, rules_version = ?,
    intensity_system = ?, duration_reported = ? WHERE id = ? AND athlete_id = ?`)
    .run(Number(isNew),context.project,Number(isNew),Number(isNew), context.activity, context.category, context.version, context.system, row.duration === null ? 0 : 1, sessionId, athleteId);
  if (row.cadenceRpm == null) db.prepare("DELETE FROM training_session_metrics WHERE training_session_id = ? AND metric_code = 'cadenceRpm'").run(sessionId);
  else db.prepare(`INSERT INTO training_session_metrics(training_session_id, metric_code, value_num, unit, source)
    VALUES (?, 'cadenceRpm', ?, 'rpm', 'manual') ON CONFLICT(training_session_id, metric_code) DO UPDATE SET value_num = excluded.value_num`)
    .run(sessionId, row.cadenceRpm);
}

export function deleteSessionErgResult(sessionId: number): void {
  const context = 'training_session:' + sessionId;
  const rows = db
    .prepare("SELECT id FROM test_sessions WHERE context_key = ? AND source = 'training_report'")
    .all(context) as { id: number }[];
  for (const r of rows) {
    db.prepare('DELETE FROM test_measurements WHERE test_session_id = ?').run(r.id);
    db.prepare('DELETE FROM test_sessions WHERE id = ?').run(r.id);
  }
}

function syncErgResult(athleteId: number, sessionId: number, row: SessionInput, createdBy: number | null): void {
  deleteSessionErgResult(sessionId);
  const erg = row.ergResult;
  if (!erg) return;
  storeErgScore(athleteId,sessionId,row.date,createdBy,erg);
}

export function storeErgScore(athleteId:number,sessionId:number,date:string,createdBy:number|null,erg:z.infer<typeof ergResultSchema>,part?:{protocol:string; attempt:number; itemId:string; distance:number; timed:boolean; step:number; heart:number|null;peak:number|null; custom:boolean}){
  const context='training_session:'+sessionId;
  const code = part?.custom ? 'erg_interval_sec' : erg.groupMetres ? 'erg_interval_sec' : erg.distance === 2000 ? 'erg_2k_sec' : erg.distance === 5000 ? 'erg_5000_sec' : 'erg_6k_sec';
  const protocol = part?.protocol ?? (erg.groupMetres ? '测功仪 '+erg.groupMetres+' m × '+erg.splits.length : '测功仪 ' + erg.distance + ' m');
  const prefix = part?.custom || erg.groupMetres ? 'erg_interval_' : 'erg_' + erg.distance + '_';
  const inserted = db
    .prepare(`INSERT INTO test_sessions(athlete_id,test_date,test_type,protocol,source,quality,is_demo,created_by,
    project_code,project_status,project_source,protocol_code,context_key,attempt_order)
    VALUES(?,?,'专项测试',?,'training_report','valid',0,?,'ROWING','confirmed','authenticated_write',?,?,?)`)
    .run(athleteId, date, protocol, createdBy, protocol, context,part?.attempt??1);
  const testSessionId = Number(inserted.lastInsertRowid);
  const definition = db.prepare(
    "INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency,projects_json) VALUES(?,?,'special',?,?,'phase','[\"ROWING\"]') ON CONFLICT(code) DO NOTHING"
  );
  const write = db.prepare(
    "INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit,source) VALUES(?,?,?,?,'training_report') ON CONFLICT(test_session_id,metric_code,side) DO UPDATE SET value_num=excluded.value_num"
  );
  const put = (key: string, value: number | null, label: string, unit: string) => {
    if (value === null) return;
    definition.run(key, protocol + label, unit, unit === 's' ? 'lower_better' : 'neutral');
    write.run(testSessionId, key, value, unit);
  };
  if(part){
    put(prefix+'distance',part.distance,'实际距离','m');
    put(prefix+'heart',part.heart,'平均心率','bpm');
    put(prefix+'peak',part.peak,'最高心率','bpm');
    put(prefix+'step',part.step,'分段长度',part.timed?'s':'m');
  }
  put(prefix+'metres',erg.groupMetres??null,'单组距离','m');
  if(erg.groupMetres) put(prefix+'groups',erg.splits.length,'完成组数','组');
  put(prefix+'elapsed',erg.elapsed??null,'含间歇总时间','s');
  erg.hearts?.forEach((v,i)=>put(prefix+'hr_'+i,v,'第'+(i+1)+'段心率','bpm'));
  erg.powers?.forEach((v,i)=>put(prefix+'power_'+i,v,'第'+(i+1)+'段功率','W'));
  put(code, erg.time, '用时', 's');
  put(prefix + 'rate', erg.rate, '平均桨频', 'spm');
  put(prefix + 'power', erg.power, '平均功率', 'W');
  erg.splits.forEach((v, i) => put(prefix + (part?.timed?'distance_':'split_') + i, v, '第' + (i + 1) + (part?.timed?'段距离':'段用时'),part?.timed?'m':'s'));
  erg.rates.forEach((v, i) => put(prefix + 'rate_' + i, v, '第' + (i + 1) + '段桨频', 'spm'));
}

export function readSession(athleteId: number, id: number): SessionRow | undefined {
  return db
    .prepare(
      `SELECT id, project_code AS projectCode, activity_code AS activityCode, intensity_system AS intensitySystem,
    rules_version AS rulesVersion, (SELECT value_num FROM training_session_metrics WHERE training_session_id = training_sessions.id AND metric_code = 'cadenceRpm') AS cadenceRpm,
    session_date AS date, start_time AS startTime,
    training_type AS trainingType, intensity_zone AS intensityZone, content,
    CASE WHEN duration_reported = 1 THEN duration_min ELSE NULL END AS duration, CASE WHEN distance_reported = 1 THEN distance_km ELSE NULL END AS distance, rpe,
    average_heart_rate AS averageHeartRate, max_heart_rate AS maxHeartRate,
    average_power_w AS averagePowerW, stroke_rate_spm AS strokeRateSpm,
    source, created_by AS createdBy,
    (SELECT plan_id FROM training_plan_execution_links WHERE training_session_id = training_sessions.id) AS teamPlanId,
    (SELECT session_id FROM training_plan_execution_links WHERE training_session_id = training_sessions.id) AS planSessionId
    FROM training_sessions WHERE id = ? AND athlete_id = ? AND is_demo = 0
      AND (project_code IS NULL OR project_code=(SELECT project FROM athletes WHERE athletes.id=training_sessions.athlete_id))`
    )
    .get(id, athleteId) as SessionRow | undefined;
}

export function listSessions(athleteId: number, limit = 200,
  range?: { from: string; to: string }
): SessionRow[] {
  return db
    .prepare(
      `SELECT id, project_code AS projectCode, activity_code AS activityCode, intensity_system AS intensitySystem,
    rules_version AS rulesVersion, (SELECT value_num FROM training_session_metrics WHERE training_session_id = training_sessions.id AND metric_code = 'cadenceRpm') AS cadenceRpm,
    session_date AS date, start_time AS startTime,
    training_type AS trainingType, intensity_zone AS intensityZone, content,
    CASE WHEN duration_reported = 1 THEN duration_min ELSE NULL END AS duration, CASE WHEN distance_reported = 1 THEN distance_km ELSE NULL END AS distance, rpe,
    average_heart_rate AS averageHeartRate, max_heart_rate AS maxHeartRate,
    average_power_w AS averagePowerW, stroke_rate_spm AS strokeRateSpm,
    source, created_by AS createdBy,
    (SELECT plan_id FROM training_plan_execution_links WHERE training_session_id = training_sessions.id) AS teamPlanId,
    (SELECT session_id FROM training_plan_execution_links WHERE training_session_id = training_sessions.id) AS planSessionId
    FROM training_sessions WHERE athlete_id = ? AND is_demo = 0
      AND session_date BETWEEN ? AND ?
      AND (project_code IS NULL OR project_code=(SELECT project FROM athletes WHERE athletes.id=training_sessions.athlete_id))
    ORDER BY session_date DESC, session_order DESC LIMIT ?`
    )
    .all(athleteId, range?.from || '0000-01-01', range?.to || '9999-12-31', limit) as SessionRow[];
}

export function parseSessionId(value: string): number | null {
  const id = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function insertSession(
  athleteId: number,
  row: SessionInput,
  source: string,
  createdBy: number
): number {
  const ownTransaction = !db.isTransaction;
  if (ownTransaction) db.exec('BEGIN IMMEDIATE');
  try {
    const link = resolveTrainingPlanLink(db, athleteId, row);
    const order = db
      .prepare(
        'SELECT COALESCE(MAX(session_order), 0) + 1 AS value FROM training_sessions WHERE athlete_id = ? AND session_date = ?'
      )
      .get(athleteId, row.date) as { value: number };
    const inserted = db
      .prepare(
        `INSERT INTO training_sessions
    (athlete_id, session_date, session_order, start_time, training_type, structure_type, intensity_zone,
     content, duration_min, distance_km, distance_reported, rpe, srpe, average_heart_rate,
     max_heart_rate, average_power_w, stroke_rate_spm, source, quality, is_demo, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'valid', 0, ?)`
      )
      .run(
        athleteId,
        row.date,
        order.value,
        row.startTime,
        row.trainingType,
        row.trainingType,
        row.intensityZone,
        row.content,
        row.duration ?? 0,
        row.distance ?? 0,
        row.distance === null ? 0 : 1,
        row.rpe,
        (row.duration !== null && row.rpe !== null ? row.duration * row.rpe : null),
        row.averageHeartRate ?? row.ergResult?.averageHeartRate ?? null,
        row.maxHeartRate ?? row.ergResult?.maxHeartRate ?? null,
        row.averagePowerW ?? row.ergResult?.power ?? null,
        row.strokeRateSpm ?? row.ergResult?.rate ?? null,
        source,
        createdBy
      );
    const id = Number(inserted.lastInsertRowid);
    saveContext(athleteId, id, row, true);
    saveTrainingPlanLink(db, id, link);
    syncErgResult(athleteId, id, row, createdBy);
    if (ownTransaction) db.exec('COMMIT');
    return id;
  } catch (error) {
    if (ownTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function updateSession(
  athleteId: number,
  id: number,
  row: SessionInput,
  existing: SessionRow
): void {
  const ownTransaction = !db.isTransaction;
  if (ownTransaction) db.exec('BEGIN IMMEDIATE');
  try {
  // 已关联训练的版本与训练课不可静默改绑，事实数值仍可修正。
  if (
    existing.teamPlanId &&
    (row.date !== existing.date ||
      row.trainingType !== existing.trainingType ||
      (row.teamPlanId !== undefined && row.teamPlanId !== existing.teamPlanId) ||
      (row.planSessionId !== undefined && row.planSessionId !== existing.planSessionId))
  ) {
    throw new TrainingPlanLinkError('已关联训练不可更改计划版本、训练课、日期或类别。');
  }
  if (!existing.teamPlanId && (row.teamPlanId || row.planSessionId)) {
    throw new TrainingPlanLinkError('请从已发布训练课新增关联填报，历史记录不自动改绑。');
  }
  // 日期变化时把课次排到新日期末尾，同日修改保持原有顺序。
  const order =
    row.date === existing.date
      ? null
      : (db
          .prepare(
            'SELECT COALESCE(MAX(session_order), 0) + 1 AS value FROM training_sessions WHERE athlete_id = ? AND session_date = ?'
          )
          .get(athleteId, row.date) as { value: number });
  db.prepare(
    `UPDATE training_sessions SET session_date = ?, session_order = COALESCE(?, session_order),
    start_time = ?, training_type = ?, structure_type = ?, intensity_zone = ?, content = ?,
    duration_min = ?, distance_km = ?, distance_reported = ?, rpe = ?, srpe = ?,
    average_heart_rate = ?, max_heart_rate = ?, average_power_w = ?, stroke_rate_spm = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND athlete_id = ?`
  ).run(
    row.date,
    order?.value ?? null,
    row.startTime,
    row.trainingType,
    row.trainingType,
    row.intensityZone,
    row.content,
    row.duration ?? 0,
    row.distance ?? 0,
    row.distance === null ? 0 : 1,
    row.rpe,
    (row.duration !== null && row.rpe !== null ? row.duration * row.rpe : null),
    row.averageHeartRate ?? row.ergResult?.averageHeartRate ?? null,
    row.maxHeartRate ?? row.ergResult?.maxHeartRate ?? null,
    row.averagePowerW ?? row.ergResult?.power ?? null,
    row.strokeRateSpm ?? row.ergResult?.rate ?? null,
    id,
    athleteId
  );
  saveContext(athleteId, id, row);
  syncErgResult(athleteId, id, row, existing.createdBy);
  if (ownTransaction) db.exec('COMMIT');
  } catch (error) {
    if (ownTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
