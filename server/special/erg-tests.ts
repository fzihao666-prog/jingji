import type { Express, RequestHandler } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../core/auth.ts';
import { accessibleAthleteIds, accessibleTeams } from '../core/permissions.ts';
import { db } from '../core/db.ts';
import { isValidIsoDate } from '../core/utils.ts';
import { saveTestSession } from '../core/test-session-store.ts';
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
  app.get(path, requireAuth, handle);
  app.post(path, requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), handle);
}
