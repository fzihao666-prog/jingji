import { createHash } from 'node:crypto';
import * as XLSX from '@e965/xlsx';
import type { Express, RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { formatAthleteNumber } from '../../shared/athlete-number.ts';
import { templateHeaderKey } from '../../shared/import-template-fields.ts';
import { isProject } from '../../shared/projects.ts';
import {
  rehabImportLabels,
  type RehabImportInjury,
  type RehabImportRow,
} from '../../shared/rehab-records.ts';
import { requireAuth } from '../core/auth.ts';
import { db } from '../core/db.ts';
import { beijingDate } from '../core/date-utils.ts';
import { accessibleTeams } from '../core/permissions.ts';
import type { AuthUser } from '../core/shared-server.ts';
import { assertImportWorkbookSize } from '../data-import/import-workbook-limits.ts';
import { createTemplateWorkbook } from '../data-import/template-layout.ts';
import { workbookHeaderColumns } from '../data-import/workbook-headers.ts';
import { strengthImportCandidates } from '../strength/strength-training-routes.ts';
import { planWorkbookDate } from '../training-plan/team-plan-workbook.ts';
import { resolvePerson } from './athlete-identity.ts';
import { insertRehabRecord, rehabRecordFields } from './rehab-record-store.ts';

const sheetName = '康复记录';
const columns = [
  '系统运动员编号',
  '姓名',
  '服务日期',
  '伤病记录编号',
  '治疗内容',
  '当次评估',
  '时长（分钟）',
  '治疗前疼痛',
  '治疗后疼痛',
  '测量条件',
  '下次复查',
] as const;
const width = [20, 16, 16, 18, 36, 36, 16, 16, 16, 26, 16];
const fieldColumns: Record<string, string> = { ...rehabImportLabels, injuryId: columns[3] };
const rowLimit = 1000;
const fileLimit = 5 * 1024 * 1024;
const positive = z.number().int().positive();
const rowNumber = z
  .number()
  .int()
  .min(2)
  .max(rowLimit + 1);
const scopeSchema = z.strictObject({
  project: z.string().refine(isProject),
  teamId: z.coerce.number().int().positive(),
});
const reviewSchema = z.strictObject({
  edits: z
    .array(
      z.strictObject({
        row: rowNumber,
        athleteId: positive.optional(),
        injuryId: positive.nullable().optional(),
        values: z
          .strictObject({
            serviceDate: z.string().max(24),
            treatment: z.string().max(12000),
            assessment: z.string().max(8000),
            minutes: z.string().max(20),
            painBefore: z.string().max(20),
            painAfter: z.string().max(20),
            condition: z.string().max(300),
            reviewDate: z.string().max(24),
          })
          .partial()
          .optional(),
      })
    )
    .max(rowLimit)
    .default([]),
  selected: z
    .array(
      z.strictObject({
        row: rowNumber,
        athleteId: positive,
        injuryId: positive.nullable(),
      })
    )
    .min(1)
    .max(rowLimit)
    .optional(),
});
const readFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: fileLimit, files: 1, fields: 1, fieldSize: 256 * 1024 },
}).single('file');

const upload: RequestHandler = (req, res, next) => {
  readFile(req, res, (error: unknown) => {
    if (error) return res.status(400).json({ message: '请选择一个不超过 5 MB 的 XLSX 文件。' });
    next();
  });
};

function scopeFor(user: AuthUser, query: unknown) {
  const scope = scopeSchema.safeParse(query);
  if (!scope.success) return null;
  const { project, teamId } = scope.data;
  const team = accessibleTeams(user, project).find((item) => item.id === teamId);
  if (!team) return null;
  const people = strengthImportCandidates(user).filter(
    (item) => item.project === project && item.team === team.name
  );
  return { team, people };
}

function text(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function number(value: unknown) {
  const raw = text(value).normalize('NFKC');
  if (!raw) return null;
  return /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
}

function date(value: unknown, date1904: boolean) {
  const raw = planWorkbookDate(value, date1904).normalize('NFKC');
  if (typeof value === 'number' && /^(?:19|20)\d{2}$/.test(String(value))) return text(value);
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(raw);
  return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : raw;
}

function workbookRows(file: Express.Multer.File) {
  if (
    !/\.xlsx$/i.test(file.originalname) ||
    file.buffer.subarray(0, 4).toString('hex') !== '504b0304'
  )
    throw new Error('请选择有效的 XLSX 文件。');
  assertImportWorkbookSize(file.buffer);
  const book = XLSX.read(file.buffer, {
    type: 'buffer',
    sheetRows: rowLimit + 2,
    sheets: [sheetName],
    cellFormula: true,
  });
  const sheet = Object.hasOwn(book.Sheets, sheetName) ? book.Sheets[sheetName] : undefined;
  if (!sheet?.['!ref']) throw new Error('请在模板的「康复记录」工作表填写数据。');
  const range = XLSX.utils.decode_range(sheet['!fullref'] ?? sheet['!ref']);
  if (range.e.r > rowLimit) throw new Error(`一次最多导入 ${rowLimit} 行，请拆分文件。`);
  if (range.e.c > 31) throw new Error('请按康复记录模板填写，删除多余列后再上传。');
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    blankrows: true,
    range: { s: { r: 0, c: 0 }, e: range.e },
  });
  const positions = workbookHeaderColumns(matrix[0] ?? [], columns, sheetName, (value) =>
    templateHeaderKey(text(value))
  );
  const date1904 = book.Workbook?.WBProps?.date1904 === true;
  const result = matrix.slice(1).flatMap((cells, index) => {
    const row = index + 2;
    const values = positions.map((column) => cells[column]);
    const hasFormula = positions.some(
      (column) => sheet[XLSX.utils.encode_cell({ r: row - 1, c: column })]?.f
    );
    // 模板预填的编号和姓名保留在空行；填写任一记录字段后才进入预览。
    if (!hasFormula && !values.slice(2).some((value) => text(value) !== '')) return [];
    const [
      code,
      name,
      serviceDay,
      injury,
      treatment,
      assessment,
      minutes,
      before,
      after,
      condition,
      review,
    ] = values;
    return [
      {
        row,
        code: text(code),
        name: text(name),
        hasFormula,
        record: {
          serviceDate: date(serviceDay, date1904),
          injuryId: number(injury),
          treatment: text(treatment),
          assessment: text(assessment),
          minutes: text(minutes),
          painBefore: text(before),
          painAfter: text(after),
          condition: text(condition),
          reviewDate: date(review, date1904),
        },
      },
    ];
  });
  if (!result.length) throw new Error('请先填写至少一条康复记录。');
  return result;
}

function prepareImport(
  scope: NonNullable<ReturnType<typeof scopeFor>>,
  raw: ReturnType<typeof workbookRows>,
  hash: string,
  edits: z.infer<typeof reviewSchema>['edits']
) {
  const mapping = new Map(edits.map((item) => [item.row, item]));
  const keyPrefix = `rehab-xlsx:${scope.team.project}:${scope.team.id}:${hash}:`;
  const existing = db.prepare(
    'SELECT athlete_id AS athleteId, injury_id AS injuryId FROM rehab_records WHERE request_id = ?'
  );
  const injuries = db
    .prepare(
      `
    SELECT i.id, i.athlete_id AS athleteId, i.injury_name AS name, i.body_part AS part, i.side, i.onset_date AS date
    FROM injury_records i
    WHERE i.record_type = 'formal' AND i.athlete_id IN (SELECT value FROM json_each(?))
    ORDER BY i.onset_date DESC, i.id DESC
  `
    )
    .all(JSON.stringify(scope.people.map((item) => item.id)));
  const sides: Record<string, string> = {
    left: '左侧',
    right: '右侧',
    bilateral: '双侧',
    center: '中间',
    unspecified: '侧别未填写',
  };
  const injuryOptions: RehabImportInjury[] = injuries.map((item) => ({
    id: Number(item.id),
    athleteId: Number(item.athleteId),
    label: [item.date, item.name, item.part, sides[String(item.side)]].filter(Boolean).join(' · '),
  }));
  const injuriesById = new Map(injuryOptions.map((item) => [item.id, item]));
  const today = beijingDate();
  const entries = raw.map((item) => {
    const edit = mapping.get(item.row);
    const requestId = keyPrefix + item.row;
    const person = resolvePerson(
      {
        name: item.name,
        project: scope.team.project,
        team: scope.team.name,
        athleteCode: item.code,
        boundAthleteId: edit?.athleteId,
      },
      scope.people
    );
    const athleteId = person.kind === 'matched' ? person.athlete.id : null;
    const { injuryId: originalInjury, ...source } = item.record;
    const values = { ...source, ...edit?.values };
    const record = {
      ...values,
      minutes: number(values.minutes),
      painBefore: number(values.painBefore),
      painAfter: number(values.painAfter),
      reviewDate: values.reviewDate || null,
      injuryId: edit?.injuryId !== undefined ? edit.injuryId : originalInjury,
    };
    const parsed = rehabRecordFields.safeParse(record);
    const errors: string[] = [];
    if (!athleteId)
      errors.push(
        person.kind !== 'none' && person.kind !== 'matched'
          ? person.message
          : '未匹配到本队运动员，请在预览选择。'
      );
    if (item.hasFormula) errors.push('含公式，请在 Excel 中粘贴为数值或文本。');
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        errors.push(`「${fieldColumns[String(issue.path[0])]}」格式或数值无效。`);
    }
    if (record.serviceDate > today) errors.push('服务日期不能晚于今天。');
    if (!record.treatment && !record.assessment) errors.push('请填写治疗内容或当次评估。');
    if (record.injuryId && athleteId && injuriesById.get(record.injuryId)?.athleteId !== athleteId)
      errors.push('伤病记录编号不属于所选运动员，请重新选择。');
    const duplicate = existing.get(requestId);
    const visiblePrior =
      duplicate && scope.people.some((candidate) => candidate.id === duplicate.athleteId);
    const invalidInjury =
      record.injuryId !== null && (!Number.isSafeInteger(record.injuryId) || record.injuryId < 1);
    const preview: RehabImportRow = {
      row: item.row,
      sourceName: item.name.slice(0, 120),
      sourceNumber: item.code.slice(0, 80),
      athleteId: duplicate ? (visiblePrior ? Number(duplicate.athleteId) : null) : athleteId,
      injuryId: duplicate
        ? visiblePrior && duplicate.injuryId != null
          ? Number(duplicate.injuryId)
          : null
        : invalidInjury
          ? null
          : record.injuryId,
      invalidInjury: !duplicate && invalidInjury,
      values,
      serviceDate: record.serviceDate.slice(0, 24),
      summary: (record.treatment || record.assessment).slice(0, 240),
      status: duplicate ? 'duplicate' : errors.length ? 'error' : 'ready',
      errors: duplicate ? [] : errors,
    };
    return { preview, requestId, record: parsed.success ? parsed.data : null };
  });
  const people = scope.people.map(({ id, name, gender, birthDate }) => ({
    id,
    name,
    gender: gender || '',
    birthDate: birthDate || '',
  }));
  return { entries, people, injuries: injuryOptions };
}

export function registerRehabImportRoutes(app: Express, requireRehab: RequestHandler) {
  app.get('/api/rehab/import/template', requireAuth, requireRehab, async (req, res) => {
    const scope = scopeFor(req.authUser!, req.query);
    if (!scope) return res.status(403).json({ message: '请选择有权录入的队伍。' });
    const book = createTemplateWorkbook();
    const sheet = book.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = columns.map((header, index) => ({ header, width: width[index] }));
    sheet.getRow(1).font = { bold: true };
    sheet.getColumn(1).numFmt = '@';
    sheet.getColumn(3).numFmt = 'yyyy-mm-dd';
    sheet.getColumn(11).numFmt = 'yyyy-mm-dd';
    for (const athlete of scope.people.slice(0, rowLimit))
      sheet.addRow([formatAthleteNumber(athlete.id), athlete.name]);
    const guide = book.addWorksheet('填写说明');
    guide.columns = [
      { header: '字段', width: 20 },
      { header: '填写方式', width: 88 },
    ];
    guide.addRows([
      ['运动员', '优先使用系统编号。编号留空时按本队唯一姓名识别，同名请在上传后核对。'],
      [
        '服务日期',
        '填实际服务日期，每行一名队员的一次服务，可追加多行。仅有预填姓名和编号的行会跳过。',
      ],
      ['伤病记录编号', '可在上传预览中选择正式伤病。留空时归入日常恢复。'],
      ['内容', '治疗内容或当次评估至少填一项；图片和 PDF 请在康复记录里补传。'],
      ['疼痛与时长', '疼痛为 0–10 的整数，时长为分钟，缺测留空。'],
      ['提交', '上传先校对，再提交已通过的行；同一文件中已经提交的行会跳过。'],
    ]);
    res.attachment('竞迹康复记录模板.xlsx');
    return res.send(Buffer.from(await book.xlsx.writeBuffer()));
  });

  const review =
    (commit: boolean): RequestHandler =>
    (req, res) => {
      const user = req.authUser!;
      const scope = scopeFor(user, req.query);
      if (!scope) return res.status(403).json({ message: '请选择有权录入的队伍。' });
      if (!req.file) return res.status(400).json({ message: '请选择康复记录 XLSX 文件。' });
      let input: unknown;
      try {
        input = JSON.parse(req.body?.review ?? '{}');
      } catch {
        return res.status(400).json({ message: '校对数据格式无效。' });
      }
      const parsed = reviewSchema.safeParse(input);
      if (!parsed.success || (commit && !parsed.data.selected))
        return res.status(400).json({ message: '校对数据格式无效。' });
      const edits = parsed.data.edits;
      const selected = new Map(parsed.data.selected?.map((item) => [item.row, item]));
      if (
        new Set(edits.map((item) => item.row)).size !== edits.length ||
        selected.size !== (parsed.data.selected?.length ?? 0)
      )
        return res.status(400).json({ message: '校对行号重复，请重新预览。' });

      let rows: ReturnType<typeof workbookRows>;
      try {
        rows = workbookRows(req.file);
      } catch (error) {
        return res.status(400).json({
          message: error instanceof Error ? error.message : '无法读取康复记录工作簿。',
        });
      }
      const hash = createHash('sha256').update(req.file.buffer).digest('hex');
      if (commit) db.exec('BEGIN IMMEDIATE');
      try {
        const confirmedScope = commit ? scopeFor(user, req.query) : scope;
        if (!confirmedScope) {
          if (commit) db.exec('ROLLBACK');
          return res.status(403).json({ message: '当前已无权向该队伍导入。' });
        }
        const { entries, people, injuries } = prepareImport(confirmedScope, rows, hash, edits);
        let created = 0;
        let duplicates = 0;
        let unwritten = 0;
        if (commit) {
          const audit = db.prepare(
            'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
          );
          for (const entry of entries) {
            const { preview, record, requestId } = entry;
            const choice = selected.get(preview.row);
            if (preview.status === 'duplicate') {
              duplicates += 1;
              continue;
            }
            if (
              !choice ||
              !record ||
              preview.status !== 'ready' ||
              preview.athleteId !== choice.athleteId ||
              preview.injuryId !== choice.injuryId
            ) {
              if (choice && preview.status === 'ready') {
                preview.status = 'error';
                preview.errors.push('人员或伤病已变化，请重新校对。');
              }
              unwritten += 1;
              continue;
            }
            const recordId = insertRehabRecord(choice.athleteId, user.id, requestId, record);
            audit.run(
              user.id,
              'IMPORT_REHAB_RECORD',
              'rehab_record',
              recordId,
              JSON.stringify({
                athleteId: choice.athleteId,
                teamId: scope.team.id,
                sourceRow: preview.row,
              })
            );
            preview.status = 'imported';
            created += 1;
          }
          db.exec('COMMIT');
        }
        return res.json({
          rows: entries.map((item) => item.preview),
          people,
          injuries,
          ...(commit && { created, duplicates, unwritten }),
        });
      } catch (error) {
        if (commit) db.exec('ROLLBACK');
        throw error;
      }
    };

  app.post('/api/rehab/import/preview', requireAuth, requireRehab, upload, review(false));
  app.post('/api/rehab/import/commit', requireAuth, requireRehab, upload, review(true));
}
