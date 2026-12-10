import { createHash } from 'node:crypto';
import type { Express, RequestHandler } from 'express';
import { z } from 'zod';
import { FMS_TEMPLATE_METRICS, FMS_TEST_PROTOCOL } from '../../shared/data-import-template.ts';
import { fmsFinalScore, fmsInputFields } from '../../shared/fms-import.ts';
import type { FmsEditSession, FmsMetricCode } from '../../shared/fms-edit.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import { db } from '../core/db.ts';
import { logger } from '../core/logger.ts';
import { hasAthleteAccess } from '../core/permissions.ts';
import { findTestSession, saveTestSession } from '../core/test-session-store.ts';
import { isValidIsoDate } from '../core/utils.ts';
import { BASIC_SCREENING_SHEET } from '../data-import/basic-profile-workbook.ts';

const codes = FMS_TEMPLATE_METRICS.map(([, code]) => code);
const codeSchema = z.enum(codes);
const scoreSchema = z.number().int().min(0).max(3);
const clearingSchema = z.enum(['阴性', '阳性']);
const rawSchema = z.strictObject({
  score: scoreSchema.optional(),
  left: scoreSchema.optional(),
  right: scoreSchema.optional(),
  clearing: clearingSchema.optional(),
  clearingLeft: clearingSchema.optional(),
  clearingRight: clearingSchema.optional(),
});
const rawChangeSchema = z.strictObject({ kind: z.literal('raw'), observation: rawSchema });
const patchSchema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  changes: z
    .partialRecord(
      codeSchema,
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('final'), score: scoreSchema }),
        rawChangeSchema,
      ])
    )
    .refine((changes) => Object.keys(changes).length > 0),
});
const createSchema = z.strictObject({
  testDate: z.string().length(10).refine(isValidIsoDate),
  changes: z.partialRecord(codeSchema, rawChangeSchema).refine((changes) => {
    const actions = Object.values(changes);
    return (
      actions.length > 0 && actions.every((action) => Object.keys(action.observation).length > 0)
    );
  }),
});
const idSchema = z.coerce.number().int().positive();
const unofficialSource = /demo|seed|estimated|synthetic|simulation/i;

type Session = Omit<FmsEditSession, 'actions' | 'unavailableActions' | 'revision'> & {
  source: string;
};
type ActionRow = {
  metricCode: FmsMetricCode;
  observation: string | null;
  observationBatch: string | null;
  optionalClearing: number;
  score: number | null;
  scoreQuality: string | null;
  scoreSource: string | null;
  scoreDemo: number | null;
};

function readSessions(athleteId: number, sessionId?: number) {
  const sessions = db
    .prepare(
      `
    SELECT s.id, s.test_date AS testDate, s.protocol, s.protocol_version AS protocolVersion,
      s.context_key AS context, s.attempt_order AS attempt, s.source
    FROM test_sessions s JOIN athletes a ON a.id=s.athlete_id
    WHERE s.athlete_id=? AND a.active=1 AND s.test_type='FMS测试'
      AND s.project_status='confirmed' AND s.project_code=a.project
      AND s.is_demo=0 AND s.quality IN ('valid','partial')
      ${sessionId === undefined ? '' : 'AND s.id=?'}
    ORDER BY s.test_date DESC, s.id DESC
  `
    )
    .all(athleteId, ...(sessionId === undefined ? [] : [sessionId])) as Session[];
  return sessions.filter((session) => !unofficialSource.test(session.source));
}

function readSessionActions(session: Session, athleteId: number) {
  const rows = db
    .prepare(
      `
    SELECT md.code AS metricCode, o.observation_json AS observation,
      o.data_import_batch_id AS observationBatch, m.value_num AS score,
      m.quality AS scoreQuality, m.source AS scoreSource, m.is_demo AS scoreDemo,
      EXISTS (
        SELECT 1 FROM data_import_items i WHERE i.batch_id=o.data_import_batch_id
          AND i.athlete_id=? AND i.event_date=? AND i.metric_code=md.code
          AND COALESCE(NULLIF(json_extract(i.payload_json,'$.templateSheet'),''),i.source_sheet)=?
      ) AS optionalClearing
    FROM metric_definitions md
    LEFT JOIN fms_import_observations o ON o.test_session_id=? AND o.metric_code=md.code
    LEFT JOIN test_measurements m ON m.test_session_id=? AND m.metric_code=md.code AND m.side='center'
    WHERE md.code IN (${codes.map(() => '?').join(',')})
      AND (o.observation_json IS NOT NULL OR m.value_num IS NOT NULL)
    ORDER BY md.code
  `
    )
    .all(
      athleteId,
      session.testDate,
      BASIC_SCREENING_SHEET,
      session.id,
      session.id,
      ...codes
    ) as ActionRow[];
  const actions: FmsEditSession['actions'] = {};
  for (const row of rows) {
    if (row.scoreDemo || unofficialSource.test(row.scoreSource ?? '')) continue;
    if (row.observation !== null) {
      if (row.scoreQuality && !['valid', 'partial', 'insufficient'].includes(row.scoreQuality))
        continue;
      const parsed = rawSchema.safeParse(JSON.parse(row.observation));
      if (parsed.success) actions[row.metricCode] = { kind: 'raw', observation: parsed.data };
    } else if (
      ['valid', 'partial'].includes(row.scoreQuality ?? '') &&
      scoreSchema.safeParse(row.score).success &&
      row.score !== null
    ) {
      actions[row.metricCode] = { kind: 'final', score: row.score };
    }
  }
  const { id, testDate, protocol, protocolVersion, context, attempt } = session;
  const revision = createHash('sha256')
    .update(JSON.stringify([session, rows]))
    .digest('hex');
  return {
    record: {
      id,
      testDate,
      protocol,
      protocolVersion,
      context,
      attempt,
      actions,
      revision,
      unavailableActions: rows
        .filter((row) => !actions[row.metricCode])
        .map((row) => row.metricCode),
    },
    rows,
  };
}

const requireFmsRole = requireRole('SCC', 'REG', 'TD', 'DMD');
const checkAthlete: RequestHandler = (req, res, next) => {
  const athleteId = idSchema.safeParse(req.params.id);
  if (!athleteId.success || !hasAthleteAccess(req.authUser!, athleteId.data)) {
    res.status(403).json({ message: '无权维护该运动员的 FMS 记录。' });
    return;
  }
  next();
};

export function registerFmsEditRoutes(app: Express) {
  app.get('/api/athletes/:id/fms', requireAuth, requireFmsRole, checkAthlete, (req, res) => {
    const athleteId = Number(req.params.id);
    const sessions = readSessions(athleteId)
      .map((session) => readSessionActions(session, athleteId).record)
      .filter((session) => Object.keys(session.actions).length);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ sessions });
  });

  app.post('/api/athletes/:id/fms', requireAuth, requireFmsRole, checkAthlete, saveFms);
  app.patch('/api/athletes/:id/fms/:sessionId', requireAuth, requireFmsRole, checkAthlete, saveFms);
}

const saveFms: RequestHandler = (req, res) => {
  const athleteId = Number(req.params.id);
  const input = (req.method === 'POST' ? createSchema : patchSchema).safeParse(req.body);
  if (!input.success) {
    return res
      .status(400)
      .json({ message: '请填写有效测试日期及至少一项记录，动作评分须为 0、1、2 或 3 分。' });
  }
  const data = input.data;
  const created = 'testDate' in data;
  let id = idSchema.safeParse(req.params.sessionId).data;
  if (!created && id === undefined) {
    return res.status(400).json({ message: '请选择有效的 FMS 场次。' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if ('testDate' in data) {
      const identity = {
        athleteId,
        date: data.testDate,
        type: 'FMS测试',
        protocol: FMS_TEST_PROTOCOL,
      };
      if (findTestSession(db, identity)) {
        return res
          .status(409)
          .json({ message: '该日期已有标准 FMS 场次，请在场次列表中打开已有记录。' });
      }
      id = saveTestSession(db, {
        ...identity,
        source: 'manual',
        createdBy: req.authUser!.id,
      }).id;
    }
    const [session] = id === undefined ? [] : readSessions(athleteId, id);
    if (!session) return res.status(404).json({ message: '未找到可编辑的 FMS 记录。' });
    const { record, rows } = readSessionActions(session, athleteId);
    if ('revision' in data && record.revision !== data.revision) {
      return res.status(409).json({ message: '该场次已更新，请重新打开编辑并核对最新记录。' });
    }
    const sessionAllowsOptionalScreening = rows.some((row) => row.optionalClearing === 1);
    for (const code of codes) {
      const change = data.changes[code];
      if (!change) continue;
      const existing = record.actions[code];
      const row = rows.find((item) => item.metricCode === code);
      if (existing ? existing.kind !== change.kind : row || change.kind !== 'raw') {
        return res.status(400).json({ message: '所选动作记录无法使用此方式修改。' });
      }
      let score: number | null;
      if (change.kind === 'raw') {
        const fields = new Set(fmsInputFields(code, '').map(({ key }) => key));
        const provided = Object.keys(change.observation);
        if (
          (!existing && !provided.length) ||
          provided.some((key) => !fields.has(key as keyof typeof change.observation))
        ) {
          return res.status(400).json({ message: '请填写与筛查动作对应的原始评分。' });
        }
        const optionalClearing = row?.observationBatch
          ? row.optionalClearing === 1
          : sessionAllowsOptionalScreening;
        score = fmsFinalScore(code, change.observation, optionalClearing);
        db.prepare(
          `INSERT INTO fms_import_observations
          (test_session_id,metric_code,observation_json,data_import_batch_id) VALUES (?,?,?,'')
          ON CONFLICT(test_session_id,metric_code) DO UPDATE SET observation_json=excluded.observation_json`
        ).run(session.id, code, JSON.stringify(change.observation));
      } else {
        score = change.score;
      }
      if (score === null) {
        db.prepare(
          `UPDATE test_measurements SET quality='insufficient'
          WHERE test_session_id=? AND metric_code=? AND side='center'`
        ).run(session.id, code);
      } else {
        db.prepare(
          `INSERT INTO test_measurements (test_session_id,metric_code,side,value_num,unit,quality,source)
          VALUES (?,?,'center',?,'分','valid','manual')
          ON CONFLICT(test_session_id,metric_code,side) DO UPDATE SET value_num=excluded.value_num,
            quality=CASE WHEN quality='insufficient' THEN 'valid' ELSE quality END`
        ).run(session.id, code, score);
      }
    }
    db.prepare(
      `INSERT INTO audit_logs (user_id,action,entity_type,entity_id,detail)
      VALUES (?,?,'test_session',?,?)`
    ).run(
      req.authUser!.id,
      created ? 'CREATE_FMS' : 'UPDATE_FMS',
      session.id,
      JSON.stringify({ athleteId, metrics: Object.keys(data.changes) })
    );
    const updated = readSessionActions(session, athleteId).record;
    db.exec('COMMIT');
    res.status(created ? 201 : 200).json({
      session: updated,
      message: created ? 'FMS 场次已添加。' : 'FMS 记录已更新。',
    });
  } catch {
    logger.error('fms record save failed');
    res.status(500).json({ message: 'FMS 记录保存失败，请重试。' });
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
};
