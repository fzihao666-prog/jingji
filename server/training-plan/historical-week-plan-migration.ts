import { chmodSync, closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { emptyPlanWeek, parsePlanWeekRpe, planWeekPeriod, planWeekSlotKey, weekDate, weekStart } from '../../shared/team-plan-week.ts';
import type { TeamPlan, TeamPlanInput, TeamPlanSession } from '../../shared/team-plan.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { teamPlanInput } from './team-plan-service.ts';

const migrationKey = 'historical_excel_week_plans_v1';

type StoredPlan = {
  id: number;
  rootId: number;
  teamId: number;
  athleteId: number;
  createdBy: number;
  updatedBy: number;
  updatedAt: string;
  reviewedBy: number | null;
  publishedAt: string | null;
  status: TeamPlan['status'];
  fromExcel: number;
  title: string;
  startDate: string;
  endDate: string;
  raw: string;
};
type Candidate = { source: StoredPlan; input: TeamPlanInput };

const groupKey = (teamId: number, week: string) => `${teamId}:${week}`;
const planned = (plan: StoredPlan) => plan.status === 'published' && Boolean(plan.publishedAt);

function readPlan(source: StoredPlan) {
  try {
    return teamPlanInput.safeParse({ ...source, data: JSON.parse(source.raw) });
  } catch {
    return null;
  }
}

function recoverMetrics(session: TeamPlanSession): TeamPlanSession {
  const lines = session.content.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  const labels = lines.slice(1).map(line => /^(?:计划\s*)?(时长(?:[（(]分钟[）)])?|RPE|PRE)[：:]\s*(.+)$/iu.exec(line));
  // 旧格式未拆分单元格内的多个训练项，只对一项明确内容及其连续参数赋值。
  if (!labels.length || labels.some(label => !label)) return session;
  const times = labels.filter(label => label?.[1].startsWith('时长'));
  const scores = labels.filter(label => label && !label[1].startsWith('时长'));
  const minutes = times.length === 1 ? /^(\d+(?:\.\d+)?)\s*(?:分钟)?$/u.exec(times[0]![2]) : null;
  const durationMin = minutes && Number(minutes[1]) <= 100000 ? Number(minutes[1]) : null;
  const intensity = scores.length === 1 ? parsePlanWeekRpe(scores[0]![2]) : '';
  if ((times.length && durationMin === null) || (scores.length && !intensity)) return session;
  if ((times.length && session.durationMin !== null && session.durationMin !== durationMin) ||
      (scores.length && session.intensity && session.intensity !== intensity)) return session;
  return { ...session, content: lines[0], durationMin: session.durationMin ?? durationMin, intensity: session.intensity || intensity };
}

function weeksFrom(input: TeamPlanInput) {
  const weeks = new Map<string, TeamPlanInput>();
  function weekOf(date: string) {
    const startDate = weekStart(date);
    let week = weeks.get(startDate);
    if (!week) {
      week = {
        title: input.title, startDate, endDate: weekDate(startDate, 6),
        data: { ...input.data, week: emptyPlanWeek(), sessions: [], overrides: [] },
      };
      weeks.set(startDate, week);
    }
    return week;
  }
  for (const session of input.data.sessions) {
    weekOf(session.date).data.sessions.push({ ...recoverMetrics(session), period: planWeekPeriod(session.period) ?? session.period });
  }
  for (const line of input.data.focus.split(/\r?\n/u)) {
    const rest = /^(\d{4}-\d{2}-\d{2})\s+(早操|上午|下午|晚上)[：:]\s*休息[。！! ]*$/u.exec(line.trim());
    if (!rest || !isValidIsoDate(rest[1]) || rest[1] < input.startDate || rest[1] > input.endDate) continue;
    const week = weekOf(rest[1]);
    const period = planWeekPeriod(rest[2])!;
    if (!week.data.sessions.some(session => session.date === rest[1] && session.period === period))
      week.data.week!.slots[planWeekSlotKey(rest[1], period)] = 'rest';
  }
  for (const week of weeks.values()) {
    const ids = new Set(week.data.sessions.map(session => session.id));
    week.data.overrides = input.data.overrides.filter(override => ids.has(override.sessionId));
  }
  return weeks.values();
}

function fingerprint(input: TeamPlanInput) {
  const ids = new Map(input.data.sessions.map((session, index) => [session.id, index]));
  return JSON.stringify({
    title: input.title,
    ...input.data,
    sessions: input.data.sessions.map(({ id, ...session }) => ({ ...session, period: planWeekPeriod(session.period) ?? session.period })),
    overrides: input.data.overrides.map(override => ({ ...override, sessionId: ids.get(override.sessionId) })),
  }, (_key, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
}

function backupDatabase(db: DatabaseSync, backupPath: string) {
  mkdirSync(dirname(backupPath), { recursive: true, mode: 0o700 });
  closeSync(openSync(backupPath, 'wx', 0o600));
  try {
    db.prepare('VACUUM INTO ?').run(backupPath);
    chmodSync(backupPath, 0o600);
  } catch (error) {
    rmSync(backupPath);
    throw error;
  }
}

/** 仅用有 Excel 导入审计及明确队伍归属的版本生成周课表。原训练计划和执行关联保留。 */
export function migrateHistoricalWeekPlans(db: DatabaseSync, backupPath?: string) {
  const applied = db.prepare('SELECT 1 FROM app_metadata WHERE key=?');
  if (applied.get(migrationKey)) return;
  const sourceFilter = `a.action='TEAM_PLAN_IMPORT' AND a.entity_type='training_plan'`;
  const importExists = db.prepare(`SELECT 1 FROM audit_logs a WHERE ${sourceFilter} LIMIT 1`);
  if (backupPath && importExists.get()) backupDatabase(db, backupPath);

  db.exec('BEGIN IMMEDIATE');
  try {
    if (applied.get(migrationKey)) {
      db.exec('COMMIT');
      return;
    }
    const rows = db.prepare(`
      WITH imported AS (SELECT DISTINCT a.entity_id AS id FROM audit_logs a WHERE ${sourceFilter})
      SELECT p.id, COALESCE(p.root_id,p.id) AS rootId, p.team_id AS teamId, p.athlete_id AS athleteId,
        p.created_by AS createdBy, p.updated_by AS updatedBy, p.updated_at AS updatedAt,
        p.reviewed_by AS reviewedBy, p.published_at AS publishedAt, p.status,
        (i.id IS NOT NULL) AS fromExcel, p.title, p.start_date AS startDate, p.end_date AS endDate, p.plan_data AS raw
      FROM training_plans p JOIN project_teams t ON t.id=p.team_id
      LEFT JOIN imported i ON i.id=COALESCE(p.root_id,p.id)
      WHERE p.model='team' AND (i.id IS NOT NULL OR CASE WHEN json_valid(p.plan_data) THEN json_type(p.plan_data,'$.week')='object' END
        OR (p.status='published' AND date(p.start_date,'+6 days')=p.end_date))
      ORDER BY p.published_at DESC, p.updated_at DESC, p.version DESC, p.id DESC
    `).all() as StoredPlan[];
    const currentWeeks = new Map<string, Candidate[]>();
    const historicalWeeks = new Map<string, Candidate[]>();
    const currentWholeWeeks = new Map<string, Candidate>();
    let invalid = 0;
    for (const source of rows) {
      const parsed = readPlan(source);
      if (!parsed?.success) {
        if (source.fromExcel) invalid++;
        continue;
      }
      const input = parsed.data as TeamPlanInput;
      if (input.data.week) {
        const key = groupKey(source.teamId, input.startDate);
        const group = currentWeeks.get(key) ?? [];
        group.push({ source, input });
        currentWeeks.set(key, group);
      } else if (source.fromExcel && (planned(source) || source.status === 'draft' || source.status === 'pending')) {
        for (const week of weeksFrom(input)) {
          const key = groupKey(source.teamId, week.startDate);
          const group = historicalWeeks.get(key) ?? [];
          group.push({ source, input: week });
          historicalWeeks.set(key, group);
        }
      } else if (!source.fromExcel && planned(source) && input.startDate === weekStart(input.startDate) &&
          input.endDate === weekDate(input.startDate, 6)) {
        const key = groupKey(source.teamId, input.startDate);
        const week = weeksFrom(input).next().value;
        if (week && !currentWholeWeeks.has(key)) currentWholeWeeks.set(key, { source, input: week });
      }
    }

    const nextVersion = db.prepare('SELECT COALESCE(MAX(version),0)+1 AS version FROM training_plans WHERE root_id=?');
    const insert = db.prepare(`
      INSERT INTO training_plans (athlete_id,plan_date,start_date,end_date,title,plan_data,created_by,updated_by,
        updated_at,model,team_id,root_id,version,status,published_at,reviewed_by)
      VALUES (?,?,?,?,?,?,?,?,?,'team',?,?,?,?,?,?)
    `);
    const setRoot = db.prepare('UPDATE training_plans SET root_id=? WHERE id=?');
    const audit = db.prepare(`
      INSERT INTO audit_logs (user_id,action,entity_type,entity_id,detail)
      VALUES (?,'TEAM_PLAN_WEEK_MIGRATE','training_plan',?,?)
    `);
    let published = 0;
    let drafts = 0;
    function copy({ source, input }: Candidate, status: 'published' | 'draft' | 'pending', root?: number) {
      const version = root === undefined ? 1 : Number(nextVersion.get(root)?.version);
      const result = insert.run(source.athleteId, `week-import:${source.id}:${input.startDate}`, input.startDate,
        input.endDate, input.title, JSON.stringify(input.data), source.createdBy, source.updatedBy,
        source.updatedAt, source.teamId, root ?? null, version, status, status === 'published' ? source.publishedAt : null,
        status === 'published' ? source.reviewedBy : null);
      const id = Number(result.lastInsertRowid);
      if (root === undefined) setRoot.run(id, id);
      audit.run(source.updatedBy, id, JSON.stringify({ sourcePlanId: source.id, week: input.startDate, sourceStatus: source.status }));
      if (status === 'published') published++;
      else drafts++;
      return root ?? id;
    }

    for (const [key, sources] of historicalWeeks) {
      const current = currentWeeks.get(key) ?? [];
      const live = current.filter(({ source }) => source.status !== 'archived');
      if (new Set(live.map(({ source }) => source.rootId)).size > 1 || (!live.length && current.length)) continue;
      const official = live.find(({ source }) => planned(source));
      const currentDraft = live.find(({ source }) => source.status === 'draft' || source.status === 'pending');
      const sourcePublished = currentWholeWeeks.get(key) ?? sources.find(({ source }) => planned(source));
      const effective = official ?? sourcePublished;
      let root = (official ?? currentDraft)?.source.rootId;
      if (!official && sourcePublished && !currentDraft?.input.data.week?.countsTowardExecution)
        root = copy(sourcePublished, 'published', root);
      if (currentDraft || official?.input.data.week?.countsTowardExecution) continue;
      const draft = sources.find(({ source, input }) => !planned(source) &&
        (!effective || fingerprint(input) !== fingerprint(effective.input)));
      if (draft) copy(draft, draft.source.status === 'pending' ? 'pending' : 'draft', root);
    }

    const summary = { weeks: historicalWeeks.size, published, drafts, invalid };
    db.prepare('INSERT INTO app_metadata(key,value) VALUES(?,?)').run(migrationKey, JSON.stringify(summary));
    db.exec('COMMIT');
    return summary;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
