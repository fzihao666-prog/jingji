import type { Express, RequestHandler } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../core/auth.ts';
import { accessibleAthleteIds, accessibleTeams } from '../core/permissions.ts';
import { db } from '../core/db.ts';
import { isValidIsoDate } from '../core/utils.ts';
import { findTestSession, saveTestSession } from '../core/test-session-store.ts';
import type {ErgHistoryRow} from '../../shared/erg-plan.ts';
import { ergDistances, type ErgResult } from '../../shared/erg-tests.ts';

const date = z.string().refine(isValidIsoDate);
const rate = z.number().min(0).max(100).nullable();
const duration = z.number().positive().finite();
const query = z.object({
  teamId: z.coerce.number().int().positive().nullable(),
  distance: z.coerce.number().refine((n) => ergDistances.some((d) => d === n)),
  from: date,
  to: date,
  source: z.enum(['manual', 'training', 'all']).optional().default('manual'),
});
const batch = query.extend({
  date,
  rows: z
    .array(
      z.object({
        athleteId: z.number().int().positive(),
        time: duration,
        rate,
        power: z.number().min(0).max(3000).nullable(),
        splits: z.array(duration.nullable()).max(12),
        rates: z.array(rate).max(12),
      })
    )
    .min(1),
});
export function registerErgTests(app: Express) {
  const path = '/api/special-tests/erg';
  const handle: RequestHandler = (req, res) => {
    const user = req.authUser!;
    const parsed =
      req.method === 'POST'
        ? batch.safeParse(req.body)
        : query.safeParse({ ...req.query, teamId: req.query.teamId ?? null });
    if (!parsed.success || parsed.data.from > parsed.data.to)
      return res.status(400).json({ message: '请核对日期、距离和实测数据' });
    const { teamId, distance, from, to, source } = parsed.data;
    const input = req.method === 'POST' ? batch.parse(req.body) : undefined;
    const count = distance / 500;
    if (
      input &&
      (input.date < from ||
        input.date > to ||
        input.rows.some(
          (r) =>
            r.splits.length !== count ||
            r.rates.length !== count ||
            r.splits.some((v) => v != null && v > r.time)
        ))
    )
      return res.status(400).json({ message: '请核对分段用时和测试日期' });
    if (teamId && !accessibleTeams(user, 'ROWING').some((t) => t.id === teamId))
      return res.status(403).json({ message: '无权查看此队伍' });
    const access = new Set(accessibleAthleteIds(user));
    const code =
      distance === 2000 ? 'erg_2k_sec' : distance === 5000 ? 'erg_5000_sec' : 'erg_6k_sec';
    const protocol = '测功仪 ' + distance + ' m';
    const prefix = 'erg_' + distance + '_';
    db.exec(input ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const members = (
        db
          .prepare(
            "SELECT id FROM athletes WHERE project='ROWING' AND active=1 AND (? IS NULL OR team_id=?)"
          )
          .all(teamId, teamId) as { id: number }[]
      ).filter((a) => access.has(a.id));
      const ids = new Set(members.map((a) => a.id));
      if (!input && req.query.details === '1') {
        const history=new Map<number,ErgHistoryRow>();
        if(ids.size){
          const values=db.prepare(`SELECT s.id,s.athlete_id athleteId,s.test_date date,s.protocol,s.source,
            m.metric_code metric,m.value_num value FROM test_sessions s JOIN test_measurements m ON s.id=m.test_session_id
            WHERE s.athlete_id IN (${[...ids].map(()=>'?')}) AND s.project_code='ROWING'
            AND s.test_date BETWEEN ? AND ? AND s.project_status='confirmed' AND s.test_type='专项测试'
            AND s.is_demo=0 AND m.is_demo=0 AND s.quality IN ('valid','partial') AND m.quality IN ('valid','partial')
            AND s.source=m.source AND s.source IN ('manual','training_report') AND m.side='center'
            AND m.metric_code GLOB 'erg_interval_*' ORDER BY s.test_date DESC,s.id DESC`)
            .all(...ids,from,to) as (Omit<ErgHistoryRow,'metrics'>&{metric:string;value:number})[];
          for(const {metric,value,...info} of values){
            if(source!=='all' && info.source!==(source==='manual'?'manual':'training_report'))continue;
            if(!history.has(info.id))history.set(info.id,{...info,metrics:{}});
            history.get(info.id)!.metrics[metric.slice('erg_interval_'.length)]=value;
          }
        }
        db.exec('COMMIT');
        return res.json([...history.values()]);
      }
      if (input) {
        if (input.rows.some((r) => !ids.has(r.athleteId))) {
          db.exec('ROLLBACK');
          return res.status(403).json({ message: '运动员不在授权范围' });
        }
        const definition = db.prepare(
          "INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency,projects_json) VALUES(?,?,'special',?,?,'phase','[\"ROWING\"]') ON CONFLICT(code) DO NOTHING"
        );
        const write = db.prepare(
          "INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit,source) VALUES(?,?,?,?,'manual') ON CONFLICT(test_session_id,metric_code,side) DO UPDATE SET value_num=excluded.value_num"
        );
        for (const row of input.rows) {
          const { id } = saveTestSession(db, {
            athleteId: row.athleteId,
            date: input.date,
            type: '专项测试',
            protocol,
            source: 'manual',
            createdBy: user.id,
          });
          const put = (key: string, value: number | null, label: string, unit: string) => {
            if (value === null) return;
            definition.run(key, protocol + label, unit, unit === 's' ? 'lower_better' : 'neutral');
            write.run(id, key, value, unit);
          };
          put(code, row.time, '用时', 's');
          put(prefix + 'rate', row.rate, '平均桨频', 'spm');
          put(prefix + 'power', row.power, '平均功率', 'W');
          row.splits.forEach((v, i) =>
            put(prefix + 'split_' + i, v, '第' + (i + 1) + '段用时', 's')
          );
          row.rates.forEach((v, i) =>
            put(prefix + 'rate_' + i, v, '第' + (i + 1) + '段桨频', 'spm')
          );
        }
        db.prepare(
          "INSERT INTO audit_logs(user_id,action,entity_type,entity_id,detail) VALUES(?,'ERG_ENTRY','test_session',?,?)"
        ).run(
          user.id,
          teamId ?? input.rows[0].athleteId,
          JSON.stringify({ date: input.date, distance, count: input.rows.length })
        );
      }
      const groups = new Map<string, string>();
      const scores = new Map<number, ErgResult>();
      if (ids.size) {
        const rows = db
          .prepare(
            `SELECT s.id,s.athlete_id athleteId,s.test_date date,s.source,coalesce(nullif(s.protocol_code,''),s.protocol) protocol,s.protocol_version version,s.context_key context,m.metric_code metric,m.value_num value,m.unit
FROM test_sessions s JOIN test_measurements m ON s.id=m.test_session_id
WHERE s.project_code='ROWING' AND s.project_status='confirmed' AND s.test_type='专项测试' AND s.athlete_id IN (${[...ids].map(() => '?')})
AND lower(s.source) NOT GLOB '*demo*' AND lower(s.source) NOT GLOB '*seed*' AND lower(m.source) NOT GLOB '*demo*' AND lower(m.source) NOT GLOB '*seed*' AND s.test_date<=? AND s.is_demo=0 AND m.is_demo=0 AND s.quality IN ('valid','partial') AND m.quality IN ('valid','partial') AND m.side='center'
AND (m.metric_code IN (?,?) OR instr(m.metric_code,?)=1) ${source === 'manual' ? "AND s.source='manual' AND m.source='manual'" : source === 'training' ? "AND s.source='training_report' AND m.source='training_report'" : "AND s.source IN ('manual','training_report') AND m.source IN ('manual','training_report')"}
ORDER BY s.test_date DESC,s.id DESC`
          )
          .all(...ids, to, code, distance === 5000 ? 'erg_5k_sec' : code, prefix) as {
          id: number;
          athleteId: number;
          date: string;
          protocol: string;
          version: string;
          context: string;
          source: string;
          metric: string;
          value: number;
          unit: string;
        }[];
        for (const r of rows) {
          let score = scores.get(r.id);
          if (!score) {
            const context = r.context.startsWith('training_session:') ? '' : r.context;
            const key = JSON.stringify([r.protocol, r.version, context]);
            if (!groups.has(key)) groups.set(key, String(groups.size));
            score = {
              athleteId: r.athleteId,
              date: r.date,
              protocol: groups.get(key)!,
              editable: r.protocol === protocol && !r.version && !r.context && r.source === 'manual',
              source: r.source,
              time: 0,
              power: null,
              rate: null,
              splits: Array(count).fill(null),
              rates: Array(count).fill(null),
            };
            scores.set(r.id, score);
          }
          if (r.metric === code || r.metric === 'erg_5k_sec') {
            if (['s', '秒', 'sec'].includes(r.unit)) score.time = r.value;
          } else if (r.metric === prefix + 'rate') score.rate = r.value;
          else if (r.metric === prefix + 'power') score.power = r.value;
          else
            for (let i = 0; i < count; i++) {
              if (r.metric === prefix + 'split_' + i) score.splits[i] = r.value;
              if (r.metric === prefix + 'rate_' + i) score.rates[i] = r.value;
            }
        }
      }
      db.exec('COMMIT');
      const manualKeys = new Set(
        [...scores.values()]
          .filter((r) => r.source === 'manual')
          .map((r) => r.athleteId + ':' + r.date)
      );
      const list = [...scores.values()].filter(
        (r) => !(r.source === 'training_report' && manualKeys.has(r.athleteId + ':' + r.date))
      );
      const prior = new Set<string>();
      return res.json(
        list.filter((r) => {
          if (!r.time || r.time < 0) return false;
          if (r.date >= from) return true;
          const key = r.athleteId + ':' + r.protocol;
          if (prior.has(key)) return false;
          prior.add(key);
          return true;
        })
      );
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw e;
    }
  };
  const importedRow = z.object({
    athleteId: z.number().int().positive(),
    date,
    metres: z.number().int().positive().max(500000),
    groups: z.number().int().positive().max(100),
    restSeconds: z.number().int().min(0).max(86400).nullable(),
    replace: z.boolean().optional(),
    splits: z.array(z.object({
      seconds: duration.max(86400),
      strokeRate: rate,
      heartRate: z.number().min(1).max(250).nullable(),
    })).min(1).max(100),
  }).refine(row => row.splits.length === row.groups);
  app.post(path + '/batch', requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const parsed = z.object({
      teamId: z.number().int().positive().nullable(),
      rows: z.array(importedRow).min(1).max(5000),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: '请核对导入成绩' });
    const user = req.authUser!;
    const { teamId, rows } = parsed.data;
    if (teamId && !accessibleTeams(user, 'ROWING').some(team => team.id === teamId))
      return res.status(403).json({ message: '无权维护此队伍' });
    const access = new Set(accessibleAthleteIds(user));
    const member = db.prepare("SELECT id FROM athletes WHERE id=? AND project='ROWING' AND active=1 AND (? IS NULL OR team_id=?)");
    if (rows.some(row => !access.has(row.athleteId) || !member.get(row.athleteId, teamId, teamId)))
      return res.status(403).json({ message: '运动员不在授权范围' });
    const keys = new Set<string>();
    const entries = rows.map(row => {
      const fixed = row.groups === 1 && ergDistances.some(distance => distance === row.metres);
      const protocol = fixed ? '测功仪 ' + row.metres + ' m' :
        '测功仪 ' + row.metres + ' m × ' + row.groups +
        (row.restSeconds === null ? '' : ' 间歇 ' + row.restSeconds + ' s');
      return { row, fixed, identity: { athleteId: row.athleteId, date: row.date, type: '专项测试', protocol } };
    });
    db.exec('BEGIN IMMEDIATE');
    try {
      const conflicts: number[] = [];
      for (const [index, entry] of entries.entries()) {
        const key = JSON.stringify(entry.identity);
        const existing = findTestSession(db, entry.identity);
        const editable = !existing || !!db.prepare("SELECT id FROM test_sessions WHERE id=? AND source='manual' AND is_demo=0").get(existing.id);
        if (keys.has(key) || !editable || (existing && !entry.row.replace)) conflicts.push(index);
        keys.add(key);
      }
      if (conflicts.length) {
        db.exec('ROLLBACK');
        return res.json({ conflicts });
      }
      const definition = db.prepare(
        "INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency,projects_json) VALUES(?,?,'special',?,?,'phase','[\"ROWING\"]') ON CONFLICT(code) DO NOTHING"
      );
      const write = db.prepare(
        "INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit,source) VALUES(?,?,?,?,'manual') ON CONFLICT(test_session_id,metric_code,side) DO UPDATE SET value_num=excluded.value_num"
      );
      for (const { row, fixed, identity } of entries) {
        const { id } = saveTestSession(db, { ...identity, source: 'manual', createdBy: user.id });
        const prefix = fixed ? 'erg_' + row.metres + '_' : 'erg_interval_';
        const put = (code: string, value: number | null, label: string, unit: string) => {
          if (value === null) return;
          definition.run(code, label, unit, unit === 's' ? 'lower_better' : 'neutral');
          write.run(id, code, value, unit);
        };
        const code = !fixed ? 'erg_interval_sec' : row.metres === 2000 ? 'erg_2k_sec' :
          row.metres === 5000 ? 'erg_5000_sec' : 'erg_6k_sec';
        put(code, row.splits.reduce((sum, split) => sum + split.seconds, 0), '测功仪用时', 's');
        if(!fixed){
          put(prefix+'distance',row.metres*row.groups,'实际距离','m');
          put(prefix+'groups',row.groups,'完成组数','组');
        }
        row.splits.forEach((split, i) => {
          if (!fixed) put(prefix + 'split_' + i, split.seconds, '第' + (i + 1) + '组用时', 's');
          put(prefix + 'rate_' + i, split.strokeRate, '第' + (i + 1) + '组桨频', 'spm');
          put(prefix + 'hr_' + i, split.heartRate, '第' + (i + 1) + '组心率', 'bpm');
        });
      }
      db.prepare("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,detail) VALUES(?,'ERG_ENTRY','test_session',?,?)")
        .run(user.id, teamId ?? rows[0].athleteId, JSON.stringify({ count: rows.length }));
      db.exec('COMMIT');
      return res.json({ conflicts: [] });
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  });
  app.get(path, requireAuth, handle);
  app.post(path, requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), handle);
}
