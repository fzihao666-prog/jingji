import { db } from '../core/db.ts';

/** 在导入事务内创建最小档案，人员范围由调用方校验。 */
export function createMinimalImportAthlete(person: {
  name: string;
  project: string;
  team: string;
  teamId: number;
  gender?: string;
  region?: string;
  city?: string;
  county?: string;
  batchId?: string;
}) {
  const region = person.region ?? '';
  const city = person.city ?? '';
  const county = person.county ?? '';
  const result = db.prepare(`INSERT INTO athletes (
    name, project, team, team_id, gender, region, city, county, profile_status, source, data_import_batch_id, active
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'incomplete', 'file_import', ?, 1)`).run(
    person.name, person.project, person.team, person.teamId, person.gender || null,
    region || '未设置', city || '未设置', county || '未设置', person.batchId ?? null,
  );
  const id = Number(result.lastInsertRowid);
  db.prepare(`INSERT INTO athlete_origins (athlete_id, province, city, county, source, quality, is_demo)
    VALUES (?, ?, ?, ?, 'file_import', 'valid', 0)`).run(id, region, city, county);
  db.prepare('INSERT INTO athlete_profiles (athlete_id, notes) VALUES (?, ?)').run(
    id, '由数据导入最小建档创建，无登录账号；出生日期等资料可稍后在运动员档案中补充。',
  );
  return { id };
}
