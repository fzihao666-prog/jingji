import type { Express, RequestHandler } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { rehabFileBytes, rehabFileLimit } from '../../shared/rehab-records.ts';
import { requireAuth } from '../core/auth.ts';
import { db } from '../core/db.ts';
import { accessibleAthleteIds, accessibleTeams, hasAthleteAccess } from '../core/permissions.ts';
import { isProject } from '../../shared/projects.ts';
import { beijingDate } from '../core/utils.ts';
import {
  insertRehabRecord,
  rehabDate,
  rehabInjury,
  rehabRecordFields,
} from './rehab-record-store.ts';
import { registerRehabImportRoutes } from './rehab-import-routes.ts';
import { canManageRehab } from './rehab-access.ts';

const id = z.coerce.number().int().positive();
const scopeSchema = z.strictObject({
  project: z.string().refine(isProject),
  athleteId: id.optional(),
  teamId: id.optional(),
  from: rehabDate.optional(),
  to: rehabDate.optional(),
  page: id.max(100000).default(1),
  search: z.string().trim().max(80).default(''),
  injury: z.union([z.literal('daily'), id]).optional(),
});
const recordSchema = rehabRecordFields.extend({
  requestId: z.uuid(),
  recordId: z.number().int().positive().optional(),
  revision: z.number().int().positive().optional(),
});
const receiveFiles = multer({
  storage: multer.memoryStorage(),
  limits: { files: rehabFileLimit, fields: 1, fileSize: rehabFileBytes, fieldSize: 128 * 1024 },
}).array('files', rehabFileLimit);
const pageSize = 20;

const requireRehab: RequestHandler = (req, res, next) => {
  if (!canManageRehab(req.authUser!)) {
    res.status(403).json({ message: '当前账号无权查看或维护康复记录。' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  next();
};

const requireRehabAthlete: RequestHandler = (req, res, next) => {
  const parsed = id.safeParse(req.params.athleteId);
  if (!parsed.success || !hasAthleteAccess(req.authUser!, parsed.data)) {
    res.status(403).json({ message: '当前账号无权访问该运动员的康复记录。' });
    return;
  }
  next();
};

const uploadFiles: RequestHandler = (req, res, next) => {
  receiveFiles(req, res, (error: unknown) => {
    if (error)
      return res
        .status(400)
        .json({ message: '附件读取失败，最多上传 4 个文件，每个不超过 6 MB。' });
    next();
  });
};

function parseRecord(value: unknown) {
  if (typeof value !== 'string') return recordSchema.safeParse(undefined);
  try {
    return recordSchema.safeParse(JSON.parse(value));
  } catch {
    return recordSchema.safeParse(undefined);
  }
}

async function prepareFile(file: Express.Multer.File) {
  const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
  const filename = decoded.includes('�') ? file.originalname : decoded;
  const cleanName = filename.replace(/[\p{Cc}/\\]/gu, '').slice(0, 160);
  const baseName = cleanName.replace(/\.[^.]+$/, '');
  if (
    file.buffer.subarray(0, 5).toString() === '%PDF-' &&
    file.buffer.subarray(-2048).includes(Buffer.from('%%EOF'))
  ) {
    return {
      name: (baseName || '康复资料') + '.pdf',
      mime: 'application/pdf',
      content: file.buffer,
    };
  }
  const image = sharp(file.buffer, { failOn: 'error', limitInputPixels: 25_000_000 });
  const { format } = await image.metadata();
  if (format !== 'jpeg' && format !== 'png' && format !== 'webp')
    throw new Error('Unsupported image');
  const content = await image
    .rotate()
    .resize(2000, 2000, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
  return { name: (baseName || '康复图片') + '.jpg', mime: 'image/jpeg', content };
}

export function registerRehabRoutes(app: Express) {
  registerRehabImportRoutes(app, requireRehab);
  app.get('/api/rehab/records', requireAuth, requireRehab, (req, res) => {
    const query = scopeSchema.safeParse(req.query);
    if (!query.success || (query.data.from && query.data.to && query.data.from > query.data.to))
      return res.status(400).json({ message: '康复记录筛选条件无效。' });
    const { project, athleteId, teamId, from, to, page, search, injury } = query.data;
    const user = req.authUser!;
    const teamIds = accessibleTeams(user, project).map((team) => team.id);
    const athleteIds = accessibleAthleteIds(user);
    if ((teamId && !teamIds.includes(teamId)) || (athleteId && !athleteIds.includes(athleteId)))
      return res.status(403).json({ message: '当前账号无权访问所选范围。' });

    const where = `FROM rehab_records r JOIN athletes a ON a.id = r.athlete_id
      LEFT JOIN injury_records i ON i.id = r.injury_id AND i.athlete_id = r.athlete_id
      WHERE a.active = 1 AND a.project = ? AND a.id IN (SELECT value FROM json_each(?))
        AND a.team_id IN (SELECT value FROM json_each(?))
        AND (? IS NULL OR a.team_id = ?) AND (? IS NULL OR a.id = ?)
        AND (? IS NULL OR r.service_date >= ?) AND (? IS NULL OR r.service_date <= ?)
        AND (? = '' OR instr(a.name, ?) > 0 OR instr(printf('ATL%05d', a.id), upper(?)) > 0)
        AND (? IS NULL OR (? = 'daily' AND r.injury_id IS NULL) OR r.injury_id = ?)`;
    const args = [
      project,
      JSON.stringify(athleteIds),
      JSON.stringify(teamIds),
      teamId ?? null,
      teamId ?? null,
      athleteId ?? null,
      athleteId ?? null,
      from ?? null,
      from ?? null,
      to ?? null,
      to ?? null,
      search,
      search,
      search,
      injury ?? null,
      injury ?? null,
      injury ?? null,
    ];
    const totals = db
      .prepare(`SELECT COUNT(*) AS total, COUNT(DISTINCT a.id) AS people ${where}`)
      .get(...args);
    const rows = db
      .prepare(
        `
      SELECT r.id, a.id AS athleteId, a.name AS athleteName,
        i.id AS injuryId, i.injury_name AS injuryName, i.body_part AS injuryPart, i.side AS injurySide,
        r.service_date AS serviceDate, r.treatment, r.assessment, r.minutes, r.pain_before AS painBefore,
        r.pain_after AS painAfter, r.condition, r.review_date AS reviewDate, r.revision,
        (SELECT display_name FROM users WHERE id = r.created_by) AS author,
        (SELECT display_name FROM users WHERE id = r.updated_by) AS updatedBy,
        (SELECT json_group_array(json_object('id', f.id, 'name', f.name, 'mime', f.mime))
          FROM rehab_attachments f WHERE f.record_id = r.id) AS attachments
      ${where} ORDER BY r.service_date DESC, r.id DESC LIMIT ? OFFSET ?
    `
      )
      .all(...args, pageSize, (page - 1) * pageSize);
    return res.json({
      ...totals,
      pageSize,
      records: rows.map((row) => ({
        ...row,
        attachments: JSON.parse(String(row.attachments)),
      })),
    });
  });

  app.post(
    '/api/rehab/athletes/:athleteId/records',
    requireAuth,
    requireRehab,
    requireRehabAthlete,
    uploadFiles,
    async (req, res) => {
      const athleteId = Number(req.params.athleteId);
      const user = req.authUser!;
      const parsed = parseRecord(req.body?.record);
      if (
        !parsed.success ||
        parsed.data.serviceDate > beijingDate() ||
        Boolean(parsed.data.recordId) !== Boolean(parsed.data.revision)
      )
        return res.status(400).json({ message: '请填写有效的康复记录；服务日期不能晚于今天。' });
      const v = parsed.data;
      const files = Array.isArray(req.files) ? req.files : [];
      const prepared = await Promise.allSettled(files.map(prepareFile));
      const invalid = prepared.findIndex((file) => file.status === 'rejected');
      if (invalid >= 0)
        return res.status(400).json({
          message: `第 ${invalid + 1} 个附件无法读取。请选择有效的 JPG、PNG、WebP 或 PDF。`,
        });
      if (!canManageRehab(user) || !hasAthleteAccess(user, athleteId))
        return res.status(403).json({ message: '当前账号无权保存该运动员的康复记录。' });
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = v.recordId
          ? db
              .prepare(
                `SELECT id, revision, updated_by AS updatedBy, last_request_id AS lastRequest
            FROM rehab_records WHERE id = ? AND athlete_id = ?`
              )
              .get(v.recordId, athleteId)
          : db
              .prepare(
                `SELECT id, athlete_id AS athleteId FROM rehab_records
            WHERE created_by = ? AND request_id = ?`
              )
              .get(user.id, v.requestId);
        if (
          existing &&
          (v.recordId
            ? existing.updatedBy === user.id && existing.lastRequest === v.requestId
            : existing.athleteId === athleteId)
        ) {
          db.exec('COMMIT');
          return res.json({ id: existing.id });
        }
        if (v.recordId ? !existing || existing.revision !== v.revision : Boolean(existing)) {
          db.exec('ROLLBACK');
          return res.status(409).json({ message: '该记录已有更新，请重新打开后再保存。' });
        }
        if (v.injuryId && !rehabInjury(athleteId, v.injuryId)) {
          db.exec('ROLLBACK');
          return res.status(400).json({ message: '所选正式伤病不属于当前运动员。' });
        }
        const retained = v.recordId
          ? Number(
              db
                .prepare('SELECT COUNT(*) AS count FROM rehab_attachments WHERE record_id = ?')
                .get(v.recordId)?.count
            )
          : 0;
        if (
          (!v.treatment && !v.assessment && !retained && !files.length) ||
          retained + files.length > rehabFileLimit
        ) {
          db.exec('ROLLBACK');
          return res
            .status(400)
            .json({ message: '请填写治疗或评估内容，或选择附件。每条记录最多保留 4 个附件。' });
        }
        const values = [
          v.injuryId,
          v.serviceDate,
          v.treatment,
          v.assessment,
          v.minutes,
          v.painBefore,
          v.painAfter,
          v.condition,
          v.reviewDate,
          user.id,
          v.requestId,
        ];
        let recordId = v.recordId;
        if (recordId) {
          db.prepare(
            `UPDATE rehab_records SET injury_id = ?, service_date = ?, treatment = ?, assessment = ?,
          minutes = ?, pain_before = ?, pain_after = ?, condition = ?, review_date = ?,
          updated_by = ?, last_request_id = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`
          ).run(...values, recordId);
        } else {
          recordId = insertRehabRecord(athleteId, user.id, v.requestId, v);
        }
        const insert = db.prepare(
          'INSERT INTO rehab_attachments (record_id, name, mime, content) VALUES (?, ?, ?, ?)'
        );
        for (const file of prepared) {
          if (file.status === 'fulfilled')
            insert.run(recordId, file.value.name, file.value.mime, file.value.content);
        }
        db.prepare(
          'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
        ).run(
          user.id,
          v.recordId ? 'UPDATE_REHAB_RECORD' : 'CREATE_REHAB_RECORD',
          'rehab_record',
          recordId,
          JSON.stringify({ athleteId, attachments: files.length })
        );
        db.exec('COMMIT');
        return res.status(v.recordId ? 200 : 201).json({ id: recordId });
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  );

  app.get(
    '/api/rehab/athletes/:athleteId/attachments/:attachmentId',
    requireAuth,
    requireRehab,
    requireRehabAthlete,
    (req, res) => {
      const attachmentId = id.safeParse(req.params.attachmentId);
      if (!attachmentId.success) return res.status(404).json({ message: '附件不存在。' });
      const file = db
        .prepare(
          `SELECT f.name, f.mime, f.content FROM rehab_attachments f
      JOIN rehab_records r ON r.id = f.record_id WHERE f.id = ? AND r.athlete_id = ?`
        )
        .get(attachmentId.data, Number(req.params.athleteId)) as
        { name: string; mime: string; content: Uint8Array } | undefined;
      if (!file) return res.status(404).json({ message: '附件不存在。' });
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.attachment(file.name);
      res.type(file.mime === 'image/jpeg' ? 'image/jpeg' : 'application/octet-stream');
      return res.send(Buffer.from(file.content));
    }
  );
}
