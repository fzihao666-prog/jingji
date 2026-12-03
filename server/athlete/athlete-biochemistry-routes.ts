import type { Express, RequestHandler } from 'express';
import {
  biochemistryRecordSchema,
  biochemistryReferenceSchema,
  type BiochemistryRecord,
} from '../../shared/athlete-biochemistry.ts';
import { requireAuth } from '../core/auth.ts';
import { db } from '../core/db.ts';
import { hasAthleteAccess } from '../core/permissions.ts';

const path = '/api/athletes/:id/biochemistry';

const requireScope: RequestHandler = (req, res, next) => {
  const athleteId = Number(req.params.id);
  const user = req.authUser!;
  if (!Number.isSafeInteger(athleteId) || athleteId <= 0 || user.role === 'OBS' || !hasAthleteAccess(user, athleteId)) {
    return res.status(403).json({ message: '无权访问该运动员的生理生化数据。' });
  }
  if (!db.prepare('SELECT 1 FROM athletes WHERE id = ? AND active = 1').get(athleteId)) {
    return res.status(404).json({ message: '运动员不存在。' });
  }
  res.locals.athleteId = athleteId;
  next();
};

export function registerAthleteBiochemistryRoutes(app: Express) {
  app.get(path, requireAuth, requireScope, (_req, res) => {
    const athleteId = res.locals.athleteId;
    const records = db.prepare(`
      SELECT id, test_date AS date, testosterone, cortisol, urea, hemoglobin, ck, note
      FROM athlete_biochemistry_records WHERE athlete_id = ?
    `).all(athleteId) as unknown as BiochemistryRecord[];
    const imported = db.prepare(`
      SELECT -s.id AS id, s.test_date AS date, NULL AS testosterone, NULL AS cortisol,
        MAX(CASE WHEN m.metric_code = 'blood_urea_n_mmol_l' AND m.unit = 'mmol/L' THEN m.value_num END) AS urea,
        MAX(CASE WHEN m.metric_code = 'hemoglobin_g_l' AND m.unit = 'g/L' THEN m.value_num END) AS hemoglobin,
        MAX(CASE WHEN m.metric_code = 'creatine_kinase_u_l' AND m.unit = 'U/L' THEN m.value_num END) AS ck,
        '' AS note
      FROM test_sessions s JOIN test_measurements m ON m.test_session_id = s.id
      WHERE s.athlete_id = ? AND s.quality = 'valid' AND m.quality = 'valid'
        AND s.is_demo = 0 AND m.is_demo = 0 AND m.side = 'center'
        AND m.value_num >= 0 AND m.value_num <= 1.7976931348623157e308
        AND m.metric_code IN ('blood_urea_n_mmol_l', 'hemoglobin_g_l', 'creatine_kinase_u_l')
      GROUP BY s.id HAVING COALESCE(urea, hemoglobin, ck) IS NOT NULL
    `).all(athleteId) as unknown as BiochemistryRecord[];
    const references = db.prepare(`
      SELECT metric, lower_value AS lower, upper_value AS upper, unit, institution, population
      FROM athlete_biochemistry_references WHERE athlete_id = ?
    `).all(athleteId);
    res.json({
      records: [...records, ...imported.map((record) => ({ ...record, imported: true }))]
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
      references,
    });
  });

  const saveRecord: RequestHandler = (req, res) => {
    const input = biochemistryRecordSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: '请填写有效的检测日期和至少一项非负检测值，备注最多 500 字。' });
    const { date, testosterone, cortisol, urea, hemoglobin, ck, note } = input.data;
    const values = [date, testosterone, cortisol, urea, hemoglobin, ck, note] as const;
    const athleteId = res.locals.athleteId;
    if (req.method === 'POST') {
      db.prepare(`
        INSERT INTO athlete_biochemistry_records (athlete_id, test_date, testosterone, cortisol, urea, hemoglobin, ck, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(athleteId, ...values);
      return res.status(201).json({ message: '检测记录已新增。' });
    }
    const result = db.prepare(`
      UPDATE athlete_biochemistry_records SET test_date = ?, testosterone = ?, cortisol = ?, urea = ?, hemoglobin = ?, ck = ?, note = ?
      WHERE athlete_id = ? AND id = ?
    `).run(...values, athleteId, Number(req.params.recordId));
    if (!result.changes) return res.status(404).json({ message: '检测记录不存在。' });
    res.json({ message: '检测记录已更新。' });
  };
  app.post(path, requireAuth, requireScope, saveRecord);
  app.put(`${path}/records/:recordId`, requireAuth, requireScope, saveRecord);
  app.delete(`${path}/records/:recordId`, requireAuth, requireScope, (req, res) => {
    const result = db.prepare('DELETE FROM athlete_biochemistry_records WHERE athlete_id = ? AND id = ?')
      .run(res.locals.athleteId, Number(req.params.recordId));
    if (!result.changes) return res.status(404).json({ message: '检测记录不存在。' });
    res.json({ message: '检测记录已删除。' });
  });

  app.put(`${path}/references`, requireAuth, requireScope, (req, res) => {
    const input = biochemistryReferenceSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: '请检查检测机构、适用人群、单位和参考上下限。' });
    const { metric, lower, upper, unit, institution, population } = input.data;
    db.prepare(`
      INSERT INTO athlete_biochemistry_references (athlete_id, metric, lower_value, upper_value, unit, institution, population)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (athlete_id, metric) DO UPDATE SET lower_value = excluded.lower_value,
        upper_value = excluded.upper_value, unit = excluded.unit, institution = excluded.institution, population = excluded.population
    `).run(res.locals.athleteId, metric, lower, upper, unit, institution, population);
    res.json({ message: '参考范围已保存。' });
  });
  app.delete(`${path}/references/:metric`, requireAuth, requireScope, (req, res) => {
    db.prepare('DELETE FROM athlete_biochemistry_references WHERE athlete_id = ? AND metric = ?')
      .run(res.locals.athleteId, String(req.params.metric));
    res.json({ message: '参考范围已移除。' });
  });
}
