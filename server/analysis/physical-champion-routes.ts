import { canEditPhysicalChampionValues } from '../../shared/physical-champion-policy.ts';
import { isProject } from '../../shared/projects.ts';
import {
  addPhysicalChampionDimension,
  savePhysicalReferenceDraft,
  updatePhysicalChampionValues,
  reviewPhysicalReference,
  PhysicalReferenceError,
} from '../core/physical-champion-references.ts';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import type { Express, Request } from 'express';
import { db } from '../core/db.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import { accessibleAthleteIds, accessibleTeams, accountPermissions } from '../core/permissions.ts';
import { buildPhysicalChampion, isDisplayPhysicalReference, readPhysicalReferences } from './physical-champion-service.ts';
import { PHYSICAL_CHAMPION_DIMENSIONS, physicalChampionGroupScope, physicalChampionUploadSchema } from '../../shared/physical-champion.ts';
import { strengthImportCandidates } from '../strength/strength-training-routes.ts';
import { dataImportScope } from '../data-import/data-import-access.ts';
import { analyzeDataImport } from '../data-import/data-import.ts';

const querySchema = z
  .strictObject({
    project: z.string().max(80).refine(isProject),
    from: z.iso.date(),
    to: z.iso.date(),
    teamId: z.coerce.number().int().nonnegative().optional(),
  })
  .refine(
    (value) =>
      value.from <= value.to && Date.parse(value.to) - Date.parse(value.from) <= 366 * 86400000
  );
const idSchema = z.coerce.number().int().positive();
export function registerPhysicalChampionRoutes(app: Express) {
  app.get('/api/physical-champion', requireAuth, (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success)
      return res.status(400).json({ message: '请选择有效项目及不超过366天的日期范围。' });
    const user = req.authUser!;
    const permissions = accountPermissions(user.id);
    const projectAllowed =
      user.role === 'ATL'
        ? !!db
            .prepare('SELECT 1 FROM athletes WHERE id = ? AND project = ? AND active = 1')
            .get(user.athleteId, parsed.data.project)
        : permissions.projects.includes('*') || permissions.projects.includes(parsed.data.project);
    if (!projectAllowed) return res.status(403).json({ message: '无权查看该项目冠军模型。' });
    let athleteIds = accessibleAthleteIds(user);
    if (parsed.data.teamId) {
      const teamId = parsed.data.teamId;
      if (!accessibleTeams(user, parsed.data.project).some((team) => team.id === teamId))
        return res.status(403).json({ message: '无权查看该队伍。' });
      const members = athleteIds.length
        ? (db
            .prepare(
              `SELECT id FROM athletes WHERE id IN (${athleteIds.map(() => '?').join(',')}) AND project = ? AND team_id = ? AND active = 1`
            )
            .all(...athleteIds, parsed.data.project, teamId) as Array<{ id: number }>)
        : [];
      athleteIds = members.map((row) => row.id);
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json(
      buildPhysicalChampion(db, {
        ...parsed.data,
        athleteIds,
        canEdit: canEditPhysicalChampionValues(user.role, permissions, parsed.data.project),
      })
    );
  });
  const manage = (req: Request) => {
    const user = req.authUser!;
    return { id: user.id, role: user.role, permissions: accountPermissions(user.id) };
  };
  const failure = (error: unknown, res: import('express').Response) =>
    res.status(error instanceof PhysicalReferenceError ? error.status : 500).json({
      message:
        error instanceof PhysicalReferenceError ? error.message : '参考标准保存失败，请稍后重试。',
    });
  app.put(
    '/api/physical-champion/model-values',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      try {
        return res.json(updatePhysicalChampionValues(db, manage(req), req.body));
      } catch (error) {
        return failure(error, res);
      }
    }
  );
  app.post('/api/physical-champion/dimensions', requireAuth, (req, res) => {
    try {
      return res.json(addPhysicalChampionDimension(db, manage(req), req.body));
    } catch (error) {
      return failure(error, res);
    }
  });
  app.post(
    '/api/physical-champion/upload-preview',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    async (req, res) => {
      try {
        const parsed = physicalChampionUploadSchema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ message: '批量测试数据格式无效。' });
        const input = parsed.data;
        const groupScope = physicalChampionGroupScope(input.groupId);
        if (!groupScope) return res.status(400).json({ message: '冠军模型分组无效，请刷新后重试。' });
        const scope = dataImportScope(req.authUser!, input.project);
        const team = accessibleTeams(req.authUser!, input.project).find((item) => item.id === input.teamId);
        if (!scope.allowed || !team || !scope.allowedTeams.has(team.name))
          return res.status(403).json({ message: '当前账号无权向所选队伍上传测试成绩。' });

        const references = readPhysicalReferences(db, input.project);
        const sameScope = (ref: { gender: string; event: string; weightClass: string; ageGroup: string; position: string; referenceLevel: string }) =>
          [ref.gender, ref.event, ref.weightClass, ref.ageGroup, ref.position, ref.referenceLevel].every(
            (value, index) => value === 'open' || value === groupScope[index]
          );
        const allowed = new Map<string, { unit: string; protocol: string }>();
        for (const dimension of PHYSICAL_CHAMPION_DIMENSIONS)
          for (const code of dimension.codes) allowed.set(code, { unit: dimension.measurementUnit, protocol: dimension.protocol });
        for (const reference of references.filter((reference) => sameScope(reference) && isDisplayPhysicalReference(reference, input.date)))
          for (const code of reference.measurementCodes)
            allowed.set(code, { unit: reference.measurementUnit, protocol: reference.protocol });

        const candidates = strengthImportCandidates(req.authUser!).filter(
          (athlete) => athlete.project === input.project && athlete.team === team.name
        );
        const athletes = new Map(candidates.map((athlete) => [athlete.id, athlete]));
        if (input.rows.some((row) => !athletes.has(row.athleteId)))
          return res.status(403).json({ message: '上传名单中包含当前队伍无权访问的运动员。' });

        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('其他测试');
        sheet.addRow(['姓名', '测试日期', '测试类型', '指标代码', '数值', '单位', '侧别', '协议', '备注']);
        for (const row of input.rows) {
          const athlete = athletes.get(row.athleteId)!;
          if (row.weightKg !== null && row.weightKg !== undefined)
            sheet.addRow([athlete.name, input.date, '体能测试', 'weight_kg', row.weightKg, 'kg', 'center', '', '冠军模型批量上传']);
          for (const value of row.values) {
            const expected = allowed.get(value.metricCode);
            if (!expected || expected.unit !== value.unit || expected.protocol !== value.protocol)
              return res.status(400).json({ message: `指标 ${value.metricCode} 的单位或测试协议与当前冠军模型不一致。` });
            sheet.addRow([athlete.name, input.date, '体能测试', value.metricCode, value.value, value.unit, 'center', value.protocol, '冠军模型批量上传']);
          }
        }
        if (sheet.rowCount === 1) return res.status(400).json({ message: '请至少填写一项实测成绩。' });
        const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
        const batch = analyzeDataImport({
          buffer,
          filename: `冠军模型批量测试_${input.date}.xlsx`,
          mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          project: input.project,
          defaultDate: input.date,
          userId: req.authUser!.id,
          athletes: candidates,
          allowedTeams: new Set([team.name]),
          team: team.name,
        });
        res.json({ batch });
      } catch (error) {
        res.status(400).json({ message: error instanceof Error ? error.message : '批量测试数据预览失败。' });
      }
    }
  );
  app.post('/api/physical-champion/references', requireAuth, requireRole('DMD'), (req, res) => {
    try {
      return res.json(savePhysicalReferenceDraft(db, manage(req), req.body));
    } catch (error) {
      return failure(error, res);
    }
  });
  app.put('/api/physical-champion/references/:id', requireAuth, requireRole('DMD'), (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const body = z
      .strictObject({ expectedRevision: z.number().int().nonnegative(), draft: z.unknown() })
      .safeParse(req.body);
    if (!id.success || !body.success)
      return res.status(400).json({ message: '参考版本参数无效。' });
    try {
      return res.json(
        savePhysicalReferenceDraft(db, manage(req), body.data.draft, {
          id: id.data,
          expectedRevision: body.data.expectedRevision,
        })
      );
    } catch (error) {
      return failure(error, res);
    }
  });
  app.post(
    '/api/physical-champion/references/:id/review',
    requireAuth,
    requireRole('DMD'),
    (req, res) => {
      const id = idSchema.safeParse(req.params.id);
      if (!id.success) return res.status(400).json({ message: '参考标识符无效。' });
      try {
        return res.json(reviewPhysicalReference(db, manage(req), id.data, req.body));
      } catch (error) {
        return failure(error, res);
      }
    }
  );
}
