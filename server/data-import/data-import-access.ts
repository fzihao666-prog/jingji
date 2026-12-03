import { readTrainingRecordDownload, readTestTemplateDownload, testTemplateTeamId } from './test-template-store.ts';
import { ImportRequestError } from './data-import-revision.ts';
import { db } from '../core/db.ts';
import { accountPermissions, permissionsAllowProjectTeam, permissionsAllowAthlete } from '../core/permissions.ts';
import type { AuthUser } from '../core/shared-server.ts';
import { SYSTEM_MANAGEMENT_ROLES } from '../../shared/access.ts';

export const canReadCommittedImports = (user: Pick<AuthUser, 'role'>) => SYSTEM_MANAGEMENT_ROLES.includes(user.role);

export function dataImportScope(user: AuthUser, project: string) {
  const permissions = accountPermissions(user.id);
  const projectAllowed =
    permissions.projects.includes('*') || permissions.projects.includes(project);
  const allTeams = (
    db
      .prepare('SELECT name FROM project_teams WHERE project = ? AND active = 1 ORDER BY name')
      .all(project) as Array<{ name: string }>
  ).map((row) => row.name);
  const teamScopeGranted = permissions.teams.some(
    item => (item.project === '*' || item.project === project) && Boolean(item.team)
  );
  const allowedTeams = new Set(allTeams.filter(team => permissionsAllowProjectTeam(permissions, project, team)));
  return {
    // 项目尚未建队时，仍可下载模板或查看空结果。
    allowed: projectAllowed && teamScopeGranted,
    allowedTeams,
  };

}

/** 批次读写共用范围校验；管理角色仅可跨账号读取已入库批次，写入仍要求所有者。 */
export function assertDataImportBatchAccess(user: AuthUser, batchId: string, candidates: Array<{ id: number; team: string; project: string }>, readOnly = false) {
  const batch = db.prepare('SELECT project,status,created_by AS createdBy,summary_json AS summary FROM data_import_batches WHERE id=?').get(batchId) as { project: string; status: string; createdBy: number; summary: string } | undefined;
  if (!batch || batch.createdBy !== user.id && !(readOnly && batch.status === 'committed' && canReadCommittedImports(user)))
    throw new ImportRequestError('未找到该导入批次，或当前账号无权访问。', 404);
  const scope = dataImportScope(user, batch.project);
  const deny = () => { throw new ImportRequestError('当前授权已变化，无法访问该批次，请核对项目、队伍及人员权限。', 403); };
  if (!scope.allowed) deny();
  const { accessTeams: originalTeams, team: selectedTeam, testTemplateId, trainingTemplateId } = JSON.parse(batch.summary || '{}') as Record<string, unknown>;
  const team = typeof selectedTeam === 'string' ? selectedTeam : '';
  if (team && !scope.allowedTeams.has(team)) deny();
  if (typeof testTemplateId === 'string' || typeof trainingTemplateId === 'string') {
    const snapshot = typeof testTemplateId === 'string' ? readTestTemplateDownload(db, testTemplateId)
      : readTrainingRecordDownload(db, String(trainingTemplateId));
    if (!snapshot || snapshot.project !== batch.project || snapshot.teamId !== testTemplateTeamId(db, batch.project, team)) deny();
    if (db.prepare(`SELECT 1 FROM data_import_items i JOIN athletes a ON a.id=i.athlete_id
      WHERE i.batch_id=? AND (a.team_id IS NOT ? OR a.project<>?) LIMIT 1`).get(batchId, snapshot?.teamId ?? null, batch.project)) deny();
  }
  const allowed = new Set(candidates.filter(candidate => !team || candidate.team === team && candidate.project === batch.project).map(candidate => candidate.id));
  const ids = db.prepare('SELECT DISTINCT athlete_id AS id FROM data_import_items WHERE batch_id=? AND athlete_id IS NOT NULL').all(batchId) as { id: number }[];
  if (ids.some(row => !allowed.has(row.id))) deny();
  const persons = db.prepare(`SELECT project,team,region,city,county,matched_athlete_id AS matchedId,
    created_athlete_id AS createdId,suggested_json AS suggested FROM data_import_athlete_candidates WHERE batch_id=?`).all(batchId) as Array<{
      project: string; team: string; region: string; city: string; county: string; matchedId: number | null; createdId: number | null; suggested: string;
    }>;
  const permissions = accountPermissions(user.id);
  for (const person of persons) {
    const linked = person.createdId || person.matchedId;
    if (linked && !allowed.has(linked)) deny();
    const suggestions = JSON.parse(person.suggested || '[]') as { id: number }[];
    if (suggestions.some(suggestion => !allowed.has(suggestion.id))) deny();
    if (!linked && (Array.isArray(originalTeams) ? originalTeams.includes(person.team) : Boolean(person.team)) && !permissionsAllowAthlete(permissions, person)) deny();
  }
  return { ...scope, project: batch.project, team, allowedTeams: team ? new Set([team]) : scope.allowedTeams };
}
