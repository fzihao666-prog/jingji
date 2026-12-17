import { exerciseResolver, findStrengthSet } from '../core/exercise-catalog.ts';
import { parseMeasurementNumber } from '../../shared/measurement-normalization.ts';
import { normalizeStrengthQuantity } from './strength-quantities.ts';
import { stripImportPersonNameWhitespace } from '../../shared/data-import-person.ts';
import { parseAthleteNumber } from '../../shared/athlete-number.ts';
import { runAiJob } from '../core/ai-usage.ts';
import { strengthReadScope } from './strength-read-scope.ts';
import { normalizeProject } from '../../shared/projects.ts';
import { SPORT_RULES_VERSION } from '../../shared/sport-rules.ts';
import { STRENGTH_DAY_ACTUAL_SOURCE } from '../../shared/strength-day-plan.ts';
import { templateHeaderKey, IMPORT_TEMPLATE_VERSION } from '../../shared/import-template-fields.ts';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Express } from 'express';
import { db } from '../core/db.ts';
import { recognizeStrengthImport } from './strength-import-ai.ts';
import {
  inferStrengthBodyPosition,
  inferStrengthCategory,
  isStrengthBodyPosition,
  isStrengthIntensityZone,
  isStrengthTrainingCategory,
  isStrengthTrainingEnvironment,
  type StrengthBodyPosition,
  type StrengthIntensityZone,
  type StrengthTrainingCategory,
  type StrengthTrainingEnvironment,
} from '../../shared/strength-training.ts';
import { accessibleAthleteIds, hasAthleteAccess } from '../core/permissions.ts';
import { beijingDate, cleanString, isValidIsoDate } from '../core/utils.ts';
import { upload } from '../core/uploads.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import type { AuthUser, StrengthImportRow } from '../core/shared-server.ts';
import type { Project } from '../../shared/projects.ts';

export const strengthImportCache = new Map<
  string,
  {
    ownerId: number;
    filename: string;
    mimetype: string;
    sourceType: 'excel' | 'csv' | 'image' | 'pdf';
    rows: StrengthImportRow[];
    originalRecords?: Record<string, unknown>[];
    modelUsed: string;
    expiresAt: number;
    templateVersion?: string;
  }
>();

export function strengthImportCandidates(user: AuthUser) {
  const ids = accessibleAthleteIds(user);
  if (!ids.length)
    return [] as Array<{
      id: number;
      name: string;
      project: string;
      team: string;
      gender: string;
      birthDate: string;
    }>;
  const placeholders = ids.map(() => '?').join(',');
  return db
    .prepare(
      `
    SELECT a.id, a.name, a.project, COALESCE(pt.name,a.team,'') AS team, a.gender, COALESCE(a.birth_date, '') AS birthDate
    FROM athletes a LEFT JOIN project_teams pt ON pt.id=a.team_id WHERE a.id IN (${placeholders}) AND a.active = 1
    ORDER BY a.name, a.id
  `
    )
    .all(...ids) as Array<{
    id: number;
    name: string;
    project: string;
    team: string;
    gender: string;
    birthDate: string;
  }>;
}

export function strengthImportDate(value: unknown) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const text = cleanString(value)
    .replace(/[.\/年]/g, '-')
    .replace(/月/g, '-')
    .replace(/日/g, '')
    .replace(/-+/g, '-');
  const match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return text;
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
}

export function strengthImportBoolean(value: unknown, fallback = true) {
  if (typeof value === 'boolean') return value;
  const text = cleanString(value).toLowerCase();
  if (['否', '未完成', 'false', '0', 'no'].includes(text)) return false;
  if (['是', '完成', 'true', '1', 'yes'].includes(text)) return true;
  return fallback;
}

export function strengthCellText(value: ExcelJS.CellValue) {
  if (value instanceof Date) return strengthImportDate(value);
  if (value && typeof value === 'object') {
    if ('result' in value) return cleanString(value.result);
    if ('text' in value) return cleanString(value.text);
    if ('richText' in value && Array.isArray(value.richText))
      return value.richText.map((item) => item.text).join('');
  }
  return cleanString(value);
}

function normalizedStrengthHeader(value: unknown) {
  return templateHeaderKey(cleanString(value))
    .toLowerCase()
    .replace(/[\s_()（）/\\-]/g, '');
}

function strengthRecordValue(record: Record<string, unknown>, aliases: string[]) {
  for (const alias of aliases) {
    const value = record[normalizedStrengthHeader(alias)];
    if (value !== undefined && cleanString(value) !== '') return value;
  }
  return '';
}

export function validateStrengthImportRow(
  source: Record<string, unknown>,
  rowNumber: number,
  athletes: Array<{ id: number; name: string; project: string; team: string; gender: string }>,
  resolveExercise = exerciseResolver(db)
): StrengthImportRow {
  const athleteName = cleanString(
    source.athleteName ?? strengthRecordValue(source, ['运动员', '运动员姓名', '姓名', 'athlete'])
  );
  const nameKey = stripImportPersonNameWhitespace(athleteName);
  const team = cleanString(source.team ?? strengthRecordValue(source, ['队伍', '组别', 'team']));
  const rawAthleteId = source.athleteId || strengthRecordValue(source, ['系统运动员编号']);
  const athleteNumber = String(rawAthleteId ?? '').trim();
  const requestedAthleteId = parseAthleteNumber(athleteNumber);
  let matches = athleteNumber
    ? athletes.filter((athlete) => athlete.id === requestedAthleteId)
    : athletes.filter((athlete) => stripImportPersonNameWhitespace(athlete.name) === nameKey);
  if (!athleteNumber && team) matches = matches.filter((athlete) => athlete.team === team);
  const matched = matches.length === 1 ? matches[0] : null;
  const trainingDate = strengthImportDate(
    source.trainingDate ?? strengthRecordValue(source, ['训练日期', '日期', 'date'])
  );
  const sessionLabel =
    cleanString(
      source.sessionLabel ??
        strengthRecordValue(source, ['训练场次', '场次', '训练名称', 'session'])
    ) || '体能训练';
  const exerciseName = cleanString(
    source.exerciseName ??
      strengthRecordValue(source, ['动作', '动作名称', '训练项目', '项目', 'exercise'])
  );
  const exercise = resolveExercise(exerciseName);
  const exerciseCode = exercise?.code ?? '';
  const categoryValue = cleanString(
    source.trainingCategory ??
      strengthRecordValue(source, ['训练类型', '体能类型', '训练分类', 'category'])
  );
  const bodyPositionValue = cleanString(
    source.bodyPosition ??
      strengthRecordValue(source, ['身体位置', '训练身体位置', '部位', 'bodyposition'])
  );
  const environmentValue = cleanString(
    source.trainingEnvironment ??
      strengthRecordValue(source, ['训练环境', '水陆类型', '训练场地', 'environment'])
  );
  const intensityZoneValue = cleanString(
    source.intensityZone ?? strengthRecordValue(source, ['强度区间', '强度分区', 'intensityzone'])
  ).toUpperCase();
  const trainingCategory = isStrengthTrainingCategory(categoryValue)
    ? categoryValue
    : exercise?.category ?? inferStrengthCategory(exerciseName);
  const bodyPosition = isStrengthBodyPosition(bodyPositionValue)
    ? bodyPositionValue
    : exercise?.bodyPosition ?? inferStrengthBodyPosition(exerciseName);
  const trainingEnvironment = isStrengthTrainingEnvironment(environmentValue)
    ? environmentValue
    : '陆上';
  const intensityZone = intensityZoneValue;
  const errors: string[] = [];
  const readNumber = (field: string, label: string, aliases: string[]) => {
    const raw = source[field] ?? strengthRecordValue(source, aliases);
    const number = parseMeasurementNumber(raw);
    if (cleanString(raw) && number === null) errors.push(`${label}“${cleanString(raw)}”不是有效数字`);
    return number;
  };
  const setIndex = readNumber('setIndex', '组次', ['组次', '第几组', '组序号', 'set']) ?? 1;
  if (!Number.isInteger(setIndex) || setIndex < 1) errors.push('组次须为正整数');
  const targetReps = readNumber('targetReps', '计划次数', ['计划次数', '目标次数', 'targetreps']);
  const actualReps = readNumber('actualReps', '实际次数', ['实际次数', '完成次数', '次数', 'actualreps', 'reps']);
  const plannedWeight = normalizeStrengthQuantity([
    { raw: source.plannedWeightKg ?? strengthRecordValue(source, ['计划重量kg', '计划重量', '目标重量kg', 'plannedweightkg']), unit: 'kg' },
    { raw: strengthRecordValue(source, ['计划重量lb', '目标重量lb']), unit: 'lb' },
  ], 'kg', '计划重量', errors);
  const actualWeight = normalizeStrengthQuantity([
    { raw: source.actualWeightKg ?? strengthRecordValue(source, ['实际重量kg', '实际重量', '重量kg', '重量', 'weightkg']), unit: 'kg' },
    { raw: strengthRecordValue(source, ['实际重量lb', '重量lb', 'weightlb']), unit: 'lb' },
    { raw: source.actualWeight, unit: cleanString(source.actualWeightUnit) },
  ], 'kg', '实际重量', errors);
  const duration = normalizeStrengthQuantity([
    { raw: source.durationMin ?? strengthRecordValue(source, ['训练时间min', '训练时长min', '训练时间', '时长', 'durationmin']), unit: 'min' },
    { raw: strengthRecordValue(source, ['训练时间s', '训练时长s', '训练时长秒']), unit: 's' },
  ], 'min', '训练时长', errors);
  const distance = normalizeStrengthQuantity([
    { raw: source.distanceKm ?? strengthRecordValue(source, ['训练距离km', '训练距离', '距离km', 'distancekm']), unit: 'km' },
    { raw: strengthRecordValue(source, ['训练距离m', '距离m', '训练距离米']), unit: 'm' },
  ], 'km', '训练距离', errors);
  const actualWeightKg = actualWeight.value;
  const plannedWeightKg = plannedWeight.value;
  const durationMin = duration.value ?? 0;
  const distanceKm = distance.value ?? 0;
  const intensityPercent = readNumber('intensityPercent', '强度%', ['强度%', '训练强度%', '强度百分比', 'intensitypercent']);
  const rpe = readNumber('rpe', 'RPE', ['rpe', '主观疲劳']);
  const completed = strengthImportBoolean(
    source.completed ?? strengthRecordValue(source, ['是否完成', '完成状态', 'completed']),
    true
  );
  const note = cleanString(source.note ?? strengthRecordValue(source, ['备注', '说明', 'note']));
  const confidence = readNumber('confidence', '置信度', ['置信度', 'confidence']);
  const originalText = cleanString(source.originalText) || JSON.stringify(source).slice(0, 1000);
  const warnings: string[] = [];
  if (source._missingSetIndex) errors.push('同动作多组须填写不同组次，请修正文件后重新上传');
  if (!isValidIsoDate(trainingDate)) errors.push('训练日期须为真实有效的YYYY-MM-DD日期');
  else if (trainingDate > beijingDate()) errors.push('训练日期不能晚于今天');
  if (athleteNumber && requestedAthleteId === null) errors.push('系统运动员编号无效');
  if (matched && nameKey && nameKey !== stripImportPersonNameWhitespace(matched.name)) errors.push('系统运动员编号与姓名不一致，请核对身份');
  if (requestedAthleteId && matched && team && matched.team !== team) errors.push('系统运动员编号与队伍不一致，导入不能调队');
  if (!athleteName && !requestedAthleteId) errors.push('缺少运动员姓名');
  else if (!matched)
    errors.push(matches.length > 1 ? '同名运动员需要选择队伍' : '未匹配到权限范围内的运动员');
  if (!exerciseName) errors.push('缺少动作名称');
  if (actualReps === null || actualReps < 0 || actualReps > 1000)
    errors.push('实际次数应在0至1000之间');
  if (actualWeightKg === null || actualWeightKg < 0 || actualWeightKg > 1000)
    errors.push('实际重量应在0至1000kg之间');
  if (targetReps !== null && (targetReps < 0 || targetReps > 1000))
    errors.push('计划次数应在0至1000之间');
  if (plannedWeightKg !== null && (plannedWeightKg < 0 || plannedWeightKg > 1000))
    errors.push('计划重量应在0至1000kg之间');
  if (durationMin < 0 || durationMin > 1440) errors.push('训练时间应在0至1440分钟之间');
  if (distanceKm < 0 || distanceKm > 1000) errors.push('训练距离应在0至1000km之间');
  if (intensityPercent !== null && (intensityPercent < 0 || intensityPercent > 100))
    errors.push('训练强度应在0至100%之间');
  if (rpe !== null && (rpe < 0 || rpe > 10)) errors.push('RPE应在0至10之间');
  if (categoryValue && !isStrengthTrainingCategory(categoryValue))
    warnings.push(`训练类型“${categoryValue}”无法识别，已按动作归入${trainingCategory}`);
  if (bodyPositionValue && !isStrengthBodyPosition(bodyPositionValue))
    warnings.push(`身体位置“${bodyPositionValue}”无法识别，已自动归类`);
  if (environmentValue && !isStrengthTrainingEnvironment(environmentValue))
    warnings.push(`训练环境“${environmentValue}”无法识别，已按陆上训练处理`);
  if (intensityZoneValue && !isStrengthIntensityZone(intensityZoneValue))
    warnings.push(`强度区间“${intensityZoneValue}”未声明已配置体系，保留原文，不作分区换算`);
  if (confidence !== null && confidence < 0.7) warnings.push('AI识别置信度较低，请人工核对');
  const duplicate = Boolean(
    matched &&
    /^\d{4}-\d{2}-\d{2}$/.test(trainingDate) &&
    exerciseName &&
    db
      .prepare(
        `
    SELECT srs.id
    FROM strength_result_sets srs
    JOIN training_sessions ts ON ts.id = srs.training_session_id
    WHERE ts.athlete_id = ? AND ts.session_date = ? AND ts.content = ?
      AND (srs.exercise_name = ? OR (? <> '' AND srs.exercise_code = ?)) AND srs.set_index = ?
    LIMIT 1
  `
      )
      .get(matched.id, trainingDate, sessionLabel, exerciseName, exerciseCode, exerciseCode, setIndex)
  );
  if (duplicate) warnings.push('系统中存在相同场次、动作和组次');
  return {
    rowNumber,
    athleteId: matched?.id || null,
    athleteName,
    matchedAthleteName: matched?.name || '',
    team: matched?.team || team,
    trainingDate,
    sessionLabel,
    trainingCategory,
    bodyPosition,
    trainingEnvironment,
    exerciseName,
    exerciseCode,
    setIndex,
    targetReps,
    actualReps,
    actualWeightKg,
    sourceQuantities: { actualWeight: actualWeight.source, plannedWeight: plannedWeight.source, duration: duration.source, distance: distance.source },
    plannedWeightKg,
    durationMin,
    distanceKm,
    intensityPercent,
    intensityZone,
    rpe,
    completed,
    note,
    confidence,
    originalText,
    duplicate,
    errors,
    warnings,
  };
}

/** 最终提交也按当前人员映射检查整批组次，不信任客户端保留解析标记。 */
function validateStrengthImportBatch(
  sources: Array<StrengthImportRow | Record<string, unknown>>,
  athletes: Parameters<typeof validateStrengthImportRow>[2],
  simplified: boolean
): StrengthImportRow[] {
  const resolveExercise = exerciseResolver(db);
  const rows = sources.map((source, index) => validateStrengthImportRow({ ...source, ...(simplified ? { _templateVersion: IMPORT_TEMPLATE_VERSION } : {}) }, Number(source.rowNumber || index + 1), athletes, resolveExercise));
  if (simplified) {
    const groups = new Map<string, StrengthImportRow[]>();
    for (const row of rows) {
      const key = JSON.stringify([
        row.athleteId ?? stripImportPersonNameWhitespace(row.athleteName),
        row.trainingDate,
        row.sessionLabel,
        row.exerciseCode || row.exerciseName,
        row.setIndex,
      ]);
      const group = groups.get(key) || [];
      group.push(row);
      groups.set(key, group);
    }
    for (const group of groups.values())
      if (group.length > 1) {
        for (const row of group)
          row.errors.push(`第${row.rowNumber}行：同人同课同动作的组次重复或缺失，请填写不同组次`);
      }
  }
  return rows;
}

export function parseStrengthCsv(buffer: Buffer) {
  const lines = buffer
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const parseLine = (line: string) => {
    const values: string[] = [];
    let value = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (character === '"' && quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') quoted = !quoted;
      else if (character === ',' && !quoted) {
        values.push(value);
        value = '';
      } else value += character;
    }
    values.push(value);
    return values;
  };
  const headers = parseLine(lines.shift() || '').map(normalizedStrengthHeader);
  return lines.map((line) =>
    Object.fromEntries(
      parseLine(line).map((value, index) => [headers[index] || `column${index}`, value])
    )
  );
}

export async function parseStrengthImportFile(
  file: Express.Multer.File,
  athletes: ReturnType<typeof strengthImportCandidates>
) {
  const filename = file.originalname.toLowerCase();
  if (filename.endsWith('.xlsx') || file.mimetype.includes('spreadsheet')) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file.buffer as unknown as ArrayBuffer);
    const records: Record<string, unknown>[] = [];
    const simplified = workbook.getWorksheet('填写说明')?.getCell('B1').value === IMPORT_TEMPLATE_VERSION;
    workbook.eachSheet((sheet) => {
      let headers: string[] = [];
      let headerNumber = 0;
      for (let rowNumber = 1; rowNumber <= Math.min(sheet.rowCount, 12); rowNumber += 1) {
        const values = sheet.getRow(rowNumber).values as ExcelJS.CellValue[];
        const candidate = values
          .slice(1)
          .map((value) => normalizedStrengthHeader(strengthCellText(value)));
        if (
          candidate.some((value) => ['运动员', '运动员姓名', '姓名'].includes(value)) &&
          candidate.some((value) => ['动作', '动作名称', '训练项目', '项目'].includes(value))
        ) {
          headers = candidate;
          headerNumber = rowNumber;
          break;
        }
      }
      if (!headerNumber) return;
      for (let rowNumber = headerNumber + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
        const row = sheet.getRow(rowNumber);
        const record = Object.fromEntries(
          headers.map((header, index) => [
            header || `column${index}`,
            strengthCellText(row.getCell(index + 1).value),
          ])
        );
        const identities = [
          '系统运动员编号',
          '运动员',
          '运动员姓名',
          '姓名',
          '队伍',
          '训练日期',
          '日期',
        ].map(normalizedStrengthHeader);
        if (
          Object.entries(record).some(
            ([key, value]) => !identities.includes(key) && cleanString(value)
          )
        )
          records.push({
            ...record,
            _templateVersion: simplified ? IMPORT_TEMPLATE_VERSION : '',
            originalText: `${sheet.name}!${rowNumber}`,
          });
      }
    });
    if (simplified) {
      const groups = new Map<string, Record<string, unknown>[]>();
      for (const record of records) {
        const key = JSON.stringify([
          strengthRecordValue(record, ['系统运动员编号']),
          stripImportPersonNameWhitespace(cleanString(strengthRecordValue(record, ['运动员']))),
          ...['队伍', '训练日期', '训练场次', '动作'].map(label => strengthRecordValue(record, [label])),
        ]);
        const group = groups.get(key) || [];
        group.push(record);
        groups.set(key, group);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        for (const record of group) if (!cleanString(strengthRecordValue(record, ['组次']))) record._missingSetIndex = true;
      }
    }
    if (!records.length) throw new Error('未找到包含“运动员”和“动作”表头的训练结果工作表。');
    return { records, sourceType: 'excel' as const, modelUsed: '结构化Excel解析' };
  }
  if (filename.endsWith('.csv') || file.mimetype.includes('csv')) {
    return {
      records: parseStrengthCsv(file.buffer),
      sourceType: 'csv' as const,
      modelUsed: '结构化CSV解析',
    };
  }
  if (file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf') {
    const recognized = await recognizeStrengthImport({
      buffer: file.buffer,
      filename: file.originalname,
      mimetype: file.mimetype,
      athletes,
    });
    return {
      records: recognized.rows.map(({ actualWeight, actualWeightUnit, ...row }) => ({
        ...row, actualWeightKg: undefined, actualWeight, actualWeightUnit,
      })),
      sourceType: file.mimetype === 'application/pdf' ? ('pdf' as const) : ('image' as const),
      modelUsed: recognized.modelUsed,
    };
  }
  throw new Error('仅支持XLSX、CSV、JPG、PNG、WEBP或PDF文件。');
}

export function registerStrengthTrainingRoutes(app: Express) {
  app.get('/api/strength-training/results', requireAuth, (req, res) => {
    const scope = strengthReadScope(req.query);
    if (!scope) return res.status(400).json({ message: '运动员或日期范围无效。' });
    const allowedIds = new Set(accessibleAthleteIds(req.authUser!));
    if (scope.ids.some(id => !allowedIds.has(id)))
      return res.status(403).json({ message: '无权查看所选运动员的体能训练结果。' });
    const rows = db
      .prepare(
        `
      SELECT ts.athlete_id AS athleteId, ts.id AS sessionId, ts.session_date AS trainingDate, ts.session_order AS sessionOrder,
        ts.content AS sessionLabel, ts.rpe AS sessionRpe, ts.smvl AS volume, ts.source,
        ts.duration_min AS sessionDurationMin, ts.duration_reported AS durationReported,
        ts.distance_km AS sessionDistanceKm,
        ts.training_type AS trainingType, ts.structure_type AS structureType,
        ts.intensity_zone AS sessionIntensityZone, ts.srpe,
        srs.id, srs.exercise_name AS exerciseName, srs.set_index AS setIndex,
        srs.target_reps AS targetReps, srs.actual_reps AS actualReps,
        srs.actual_weight_kg AS actualWeightKg, srs.planned_weight_kg AS plannedWeightKg,
        srs.training_category AS trainingCategory, srs.body_position AS bodyPosition,
        srs.training_environment AS trainingEnvironment, srs.duration_min AS durationMin,
        srs.distance_km AS distanceKm, srs.intensity_percent AS intensityPercent,
        srs.intensity_zone AS setIntensityZone, srs.rpe, srs.completed,
        srs.note, srs.data_import_batch_id AS importBatchId, srs.ai_confidence AS confidence,
        dib.source_filename AS sourceFilename, dib.parser_version AS modelUsed,
        COALESCE(dib.committed_at, srs.updated_at) AS importedAt
      FROM training_sessions ts
      JOIN strength_result_sets srs ON srs.training_session_id = ts.id
      LEFT JOIN data_import_batches dib ON dib.id = srs.data_import_batch_id
      WHERE ts.athlete_id IN (${scope.ids.map(() => '?').join(',')})
      AND (ts.source <> ? OR ts.project_code = (SELECT project FROM athletes WHERE id = ts.athlete_id))
      ${scope.from ? 'AND ts.session_date BETWEEN ? AND ?' : ''}
      ORDER BY ts.session_date DESC, ts.session_order DESC, srs.exercise_name, srs.set_index
    `
      )
      .all(...scope.ids, STRENGTH_DAY_ACTUAL_SOURCE, ...(scope.from ? [scope.from, scope.to!] : [])) as Array<Record<string, unknown> & { sessionId: number }>;
    const grouped = new Map<
      number,
      {
        athleteId: number;
        id: number;
        trainingDate: string;
        sessionOrder: number;
        sessionLabel: string;
        rpe: number | null;
        volume: number;
        durationMin: number;
        durationReported?: boolean;
        distanceKm: number;
        trainingType: string;
        structureType: string;
        intensityZone: StrengthIntensityZone;
        srpe: number | null;
        source: string;
        sourceFilename: string;
        modelUsed: string;
        importedAt: string;
        sets: Array<Record<string, unknown>>;
      }
    >();
    for (const row of rows) {
      const sessionId = Number(row.sessionId);
      if (!grouped.has(sessionId))
        grouped.set(sessionId, {
          athleteId: Number(row.athleteId),
          id: sessionId,
          trainingDate: cleanString(row.trainingDate),
          sessionOrder: Number(row.sessionOrder),
          sessionLabel: cleanString(row.sessionLabel),
          rpe: row.sessionRpe === null ? null : Number(row.sessionRpe),
          volume: Number(row.volume || 0),
          durationMin: Number(row.sessionDurationMin || 0),
          ...(row.source === STRENGTH_DAY_ACTUAL_SOURCE ? { durationReported: Boolean(row.durationReported) } : {}),
          distanceKm: Number(row.sessionDistanceKm || 0),
          trainingType: cleanString(row.trainingType),
          structureType: cleanString(row.structureType),
          intensityZone: cleanString(row.sessionIntensityZone),
          srpe: row.srpe == null ? null : Number(row.srpe),
          source: cleanString(row.source),
          sourceFilename: cleanString(row.sourceFilename),
          modelUsed: cleanString(row.modelUsed),
          importedAt: cleanString(row.importedAt),
          sets: [],
        });
      grouped.get(sessionId)!.sets.push({
        id: Number(row.id),
        exerciseName: cleanString(row.exerciseName),
        setIndex: Number(row.setIndex),
        targetReps: row.targetReps === null ? null : Number(row.targetReps),
        actualReps: Number(row.actualReps),
        actualWeightKg: Number(row.actualWeightKg),
        plannedWeightKg: row.plannedWeightKg === null ? null : Number(row.plannedWeightKg),
        trainingCategory: isStrengthTrainingCategory(row.trainingCategory)
          ? row.trainingCategory
          : inferStrengthCategory(cleanString(row.exerciseName)),
        bodyPosition: isStrengthBodyPosition(row.bodyPosition)
          ? row.bodyPosition
          : inferStrengthBodyPosition(cleanString(row.exerciseName)),
        trainingEnvironment: isStrengthTrainingEnvironment(row.trainingEnvironment)
          ? row.trainingEnvironment
          : '陆上',
        durationMin: Number(row.durationMin || 0),
        distanceKm: Number(row.distanceKm || 0),
        intensityPercent: row.intensityPercent === null ? null : Number(row.intensityPercent),
        intensityZone: cleanString(row.setIntensityZone),
        rpe: row.rpe === null ? null : Number(row.rpe),
        completed: Boolean(row.completed),
        note: cleanString(row.note),
        importBatchId: cleanString(row.importBatchId),
        confidence: row.confidence === null ? null : Number(row.confidence),
      });
    }
    res.json({ sessions: [...grouped.values()] });
  });

  app.get(
    '/api/strength-training/import/template',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    async (_req, res) => {
      const templatePath = resolve(
        process.cwd(),
        'public',
        'templates',
        '竞迹体能训练数据导入模板.xlsx'
      );
      if (!existsSync(templatePath))
        return res.status(404).json({ message: '体能训练导入模板尚未部署。' });
      res.download(templatePath, '竞迹体能训练数据导入模板.xlsx');
    }
  );

  app.post(
    '/api/strength-training/import/preview',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    upload.single('file'),
    async (req, res, next) => {
      try {
        if (!req.file) return res.status(400).json({ message: '请选择训练结果文件。' });
        const athletes = strengthImportCandidates(req.authUser!);
        if (!athletes.length)
          return res.status(403).json({ message: '当前账号没有可导入的运动员。' });
        const file = req.file;
        const parsed = await runAiJob(req.authUser!.id, '体能导入识别', () =>
          parseStrengthImportFile(file, athletes)
        );
        const simplified = parsed.records.some(
          (record) => record._templateVersion === IMPORT_TEMPLATE_VERSION
        );
        const rows = validateStrengthImportBatch(
          parsed.records.slice(0, 1000),
          athletes,
          simplified
        );
        const token = randomUUID();
        strengthImportCache.set(token, {
          ownerId: req.authUser!.id,
          filename: req.file.originalname,
          mimetype: req.file.mimetype,
          sourceType: parsed.sourceType,
          rows,
          originalRecords: parsed.records.slice(0, 1000),
          modelUsed: parsed.modelUsed,
          templateVersion: simplified ? IMPORT_TEMPLATE_VERSION : '',
          expiresAt: Date.now() + 30 * 60 * 1000,
        });
        res.json({
          token,
          filename: req.file.originalname,
          modelUsed: parsed.modelUsed,
          total: rows.length,
          valid: rows.filter((row) => !row.errors.length).length,
          invalid: rows.filter((row) => row.errors.length).length,
          duplicate: rows.filter((row) => row.duplicate).length,
          rows,
        });
      } catch (error) {
        next(error);
      }
    }
  );

  app.post(
    '/api/strength-training/import/commit',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const token = cleanString(req.body?.token);
      const receiptRow = db.prepare(`SELECT summary_json FROM data_import_batches
        WHERE id=? AND created_by=? AND status='committed' AND file_hash=?`)
        .get(token, req.authUser!.id, `legacy-strength-import:${token}`);
      if (receiptRow) {
        const allowed = new Set(accessibleAthleteIds(req.authUser!));
        const owners = db.prepare('SELECT DISTINCT athlete_id FROM data_import_items WHERE batch_id=?').all(token);
        if (owners.some(row => !allowed.has(Number(row.athlete_id))))
          return res.status(403).json({message:'无权查看该批次回执。'});
        const receipt = JSON.parse(String(receiptRow.summary_json)).strengthReceipt;
        if (receipt) return res.json(receipt);
      }
      const cached = strengthImportCache.get(token);
      if (!cached || cached.ownerId !== req.authUser!.id || cached.expiresAt < Date.now()) {
        if (cached && cached.expiresAt < Date.now()) strengthImportCache.delete(token);
        return res.status(410).json({ message: '导入预览已过期，请重新上传文件。' });
      }
      const policy = ['skip', 'update', 'new'].includes(cleanString(req.body?.conflictPolicy))
        ? (cleanString(req.body.conflictPolicy) as 'skip' | 'update' | 'new')
        : 'skip';
      db.exec('BEGIN IMMEDIATE');
      try {
        const athletes = strengthImportCandidates(req.authUser!);
        const sourceRows = Array.isArray(req.body?.rows) ? req.body.rows : cached.originalRecords || cached.rows;
        const rows = validateStrengthImportBatch(sourceRows, athletes, cached.templateVersion === IMPORT_TEMPLATE_VERSION);
        // 校对端回传标准值；沿用服务端预览的原单位，仅在数值未被修改时保留原始测量。
        const previewByRow = new Map(cached.rows.map(row => [row.rowNumber,row]));
        for (const row of rows) {
          const preview = previewByRow.get(row.rowNumber);
          if (!preview || row.athleteId !== preview.athleteId || row.exerciseName !== preview.exerciseName) continue;
          for (const [key, field] of [['actualWeight','actualWeightKg'],['plannedWeight','plannedWeightKg'],
            ['duration','durationMin'],['distance','distanceKm']] as const) {
            if (row[field] === preview[field]) row.sourceQuantities[key] = preview.sourceQuantities[key];
          }
        }
        const invalid = rows.filter((row) => row.errors.length);
        if (invalid.length) {
          db.exec('ROLLBACK');
          return res
            .status(400)
            .json({ message: `仍有${invalid.length}行未通过校验，请先修正红色字段。`, rows });
        }

        let imported = 0;
        let updated = 0;
        let skipped = 0;
        const batchId = token;
        const batchProject = db
          .prepare('SELECT project FROM athletes WHERE id = ?')
          .get(rows[0]?.athleteId) as { project: Project } | undefined;
        if (!batchProject) {
          db.exec('ROLLBACK');
          return res.status(400).json({ message: '导入记录缺少有效运动员。' });
        }
        const sessionIds = new Set<number>();
        const sessionMap = new Map<string, number>();
        const source =
          cached.sourceType === 'image' || cached.sourceType === 'pdf' ? 'ai_import' : 'file_import';
        db.prepare(
          `
        INSERT INTO data_import_batches
          (id, file_hash, source_filename, source_mimetype, file_size, project, parser_version, status, item_count, created_by, summary_json)
        VALUES (?, ?, ?, ?, 0, ?, ?, 'reviewing', ?, ?, ?)
      `
        ).run(
          batchId,
          `legacy-strength-import:${batchId}`,
          cached.filename,
          cached.mimetype,
          batchProject.project,
          `strength-result-${cached.modelUsed}`,
          rows.length,
          req.authUser!.id,
          JSON.stringify({ sourceType: cached.sourceType, channel: 'strength_training_import' })
        );
        const createImportItem = db.prepare(`
        INSERT INTO data_import_items
          (batch_id, item_type, athlete_id, raw_athlete_name, event_date, session_label, exercise_name, set_index,
           target_reps, actual_reps, actual_weight_kg, intensity_percent, payload_json, source_sheet, source_address,
           raw_value, quality, messages_json, business_key)
        VALUES (?, 'training_set', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '体能训练导入', ?, ?, 'valid', '[]', ?)
      `);
        const completeImportItem = db.prepare(
          `UPDATE data_import_items SET quality = ?, messages_json = ?, committed_entity_type = ?, committed_entity_id = ? WHERE id = ?`
        );

        for (const row of rows) {
          const importItem = createImportItem.run(
            batchId,
            row.athleteId,
            row.athleteName,
            row.trainingDate,
            row.sessionLabel,
            row.exerciseName,
            row.setIndex,
            row.targetReps,
            row.actualReps,
            row.actualWeightKg,
            row.intensityPercent,
            JSON.stringify({
              trainingCategory: row.trainingCategory,
              bodyPosition: row.bodyPosition,
              trainingEnvironment: row.trainingEnvironment,
              durationMin: row.durationMin,
              distanceKm: row.distanceKm,
              intensityZone: row.intensityZone,
              rpe: row.rpe,
              note: row.note,
              confidence: row.confidence,
              originalText: row.originalText,
              sourceQuantities: row.sourceQuantities,
            }),
            String(row.rowNumber),
            row.originalText,
            `${row.athleteId}|${row.trainingDate}|${row.sessionLabel}|${row.exerciseName}|${row.setIndex}`
          );
          const importItemId = Number(importItem.lastInsertRowid);
          const baseKey = `${row.athleteId}|${row.trainingDate}|${row.sessionLabel}`;
          let sessionId = sessionMap.get(baseKey);
          if (!sessionId) {
            const existing =
              policy === 'new'
                ? undefined
                : (db
                    .prepare(
                      `
            SELECT id FROM training_sessions
            WHERE athlete_id = ? AND session_date = ? AND training_type = '力量训练' AND content = ? AND source <> ?
            ORDER BY session_order DESC LIMIT 1
          `
                    )
                    .get(row.athleteId, row.trainingDate, row.sessionLabel, STRENGTH_DAY_ACTUAL_SOURCE) as
                    { id: number } | undefined);
            if (existing) sessionId = existing.id;
            else {
              const orderRow = db
                .prepare(
                  'SELECT COALESCE(MAX(session_order), 0) AS maxOrder FROM training_sessions WHERE athlete_id = ? AND session_date = ?'
                )
                .get(row.athleteId, row.trainingDate) as { maxOrder: number };
              const inserted = db
                .prepare(
                  `
              INSERT INTO training_sessions
                (athlete_id, session_date, session_order, start_time, training_type, structure_type,
                 intensity_zone, content, duration_min, distance_km, duration_reported, distance_reported, rpe, srpe, smvl,
                 source, quality, is_demo, created_by)
              VALUES (?, ?, ?, '', '力量训练', '体能训练', '', ?, 0, 0, 0, 0, NULL, NULL, 0, ?, ?, 0, ?)
            `
                )
                .run(
                  row.athleteId,
                  row.trainingDate,
                  Number(orderRow.maxOrder) + 1,
                  row.sessionLabel,
                  source,
                  row.confidence !== null && row.confidence < 0.7 ? 'partial' : 'valid',
                  req.authUser!.id
                );
              sessionId = Number(inserted.lastInsertRowid);
            }
            sessionMap.set(baseKey, sessionId);
          }
          const owner = db.prepare('SELECT project FROM athletes WHERE id=?').get(row.athleteId) as { project: string } | undefined;
          const projectCode = normalizeProject(owner?.project);
          if (!projectCode) throw new Error('力量训练所属运动员项目无效');
          db.prepare(`UPDATE training_sessions SET project_code=?,
            project_status='confirmed',project_source='authenticated_strength_import',activity_code='strength',
            training_category='physical',rules_version=? WHERE id=?`).run(projectCode, SPORT_RULES_VERSION, sessionId);
          sessionIds.add(sessionId);
          const existingSet = findStrengthSet(db, sessionId, row.exerciseName, row.setIndex, row.exerciseCode);
          if (existingSet && policy === 'skip') {
            completeImportItem.run(
              'skipped',
              JSON.stringify(['与现有力量训练组重复，按跳过策略处理。']),
              'strength_result_set',
              existingSet.id,
              importItemId
            );
            skipped += 1;
            continue;
          }
          if (existingSet) {
            db.prepare(
              `
            UPDATE strength_result_sets SET exercise_code = COALESCE(NULLIF(?, ''), exercise_code), target_reps = ?, actual_reps = ?, actual_weight_kg = ?, planned_weight_kg = ?,
              training_category = ?, body_position = ?, training_environment = ?, duration_min = ?, distance_km = ?,
              intensity_percent = ?, intensity_zone = ?, rpe = ?, completed = ?,
              note = ?, source = ?, data_import_batch_id = ?, source_row = ?, original_text = ?, ai_confidence = ?,
              created_by = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `
            ).run(
              row.exerciseCode,
              row.targetReps,
              row.actualReps,
              row.actualWeightKg,
              row.plannedWeightKg,
              row.trainingCategory,
              row.bodyPosition,
              row.trainingEnvironment,
              row.durationMin,
              row.distanceKm,
              row.intensityPercent,
              row.intensityZone,
              row.rpe,
              row.completed ? 1 : 0,
              row.note,
              source,
              batchId,
              String(row.rowNumber),
              row.originalText,
              row.confidence,
              req.authUser!.id,
              existingSet.id
            );
            completeImportItem.run(
              'valid',
              '[]',
              'strength_result_set',
              existingSet.id,
              importItemId
            );
            updated += 1;
          } else {
            const insertedSet = db
              .prepare(
                `
            INSERT INTO strength_result_sets
              (training_session_id, exercise_code, exercise_name, set_index, target_reps, actual_reps, actual_weight_kg, planned_weight_kg,
               training_category, body_position, training_environment, duration_min, distance_km, intensity_percent,
               intensity_zone, rpe, completed, note, source, data_import_batch_id, source_row, original_text, ai_confidence, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `
              )
              .run(
                sessionId,
                row.exerciseCode,
                row.exerciseName,
                row.setIndex,
                row.targetReps,
                row.actualReps,
                row.actualWeightKg,
                row.plannedWeightKg,
                row.trainingCategory,
                row.bodyPosition,
                row.trainingEnvironment,
                row.durationMin,
                row.distanceKm,
                row.intensityPercent,
                row.intensityZone,
                row.rpe,
                row.completed ? 1 : 0,
                row.note,
                source,
                batchId,
                String(row.rowNumber),
                row.originalText,
                row.confidence,
                req.authUser!.id
              );
            completeImportItem.run(
              'valid',
              '[]',
              'strength_result_set',
              Number(insertedSet.lastInsertRowid),
              importItemId
            );
            imported += 1;
          }
        }

        for (const sessionId of sessionIds) {
          const totals = db
            .prepare(
              `
          SELECT COALESCE(SUM(actual_reps * actual_weight_kg), 0) AS volume,
            AVG(CASE WHEN rpe IS NOT NULL THEN rpe END) AS averageRpe,
            COALESCE(SUM(duration_min), 0) AS durationMin,
            COALESCE(SUM(distance_km), 0) AS distanceKm,
            MAX(CASE WHEN duration_min > 0 THEN 1 ELSE 0 END) AS durationReported,
            MAX(CASE WHEN distance_km > 0 THEN 1 ELSE 0 END) AS distanceReported
          FROM strength_result_sets WHERE training_session_id = ?
        `
            )
            .get(sessionId) as {
            volume: number;
            averageRpe: number | null;
            durationMin: number;
            distanceKm: number;
            durationReported: number;
            distanceReported: number;
          };
          const dominant = db
            .prepare(
              `
          SELECT training_environment AS environment, intensity_zone AS zone
          FROM strength_result_sets WHERE training_session_id = ?
          GROUP BY training_environment, intensity_zone ORDER BY SUM(duration_min) DESC, COUNT(*) DESC LIMIT 1
        `
            )
            .get(sessionId) as { environment: string; zone: string } | undefined;
          const duration = Math.round(Number(totals.durationMin || 0) * 10) / 10;
          const averageRpe =
            totals.averageRpe === null ? null : Math.round(Number(totals.averageRpe) * 10) / 10;
          db.prepare(
            `UPDATE training_sessions SET rpe = ?, smvl = ?, duration_min = ?, distance_km = ?, duration_reported = ?, distance_reported = ?, srpe = ?,
          structure_type = ?, intensity_zone = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
          ).run(
            averageRpe,
            Math.round(Number(totals.volume || 0) * 10) / 10,
            duration,
            Math.round(Number(totals.distanceKm || 0) * 10) / 10,
            Number(totals.durationReported),
            Number(totals.distanceReported),
            averageRpe != null && totals.durationReported ? Math.round(averageRpe * duration * 10) / 10 : null,
            dominant?.environment || '陆上',
            cleanString(dominant?.zone),
            sessionId
          );
        }
        db.prepare(
          `
        UPDATE data_import_batches SET status = 'committed', imported_count = ?, skipped_count = ?, committed_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `
        ).run(imported + updated, skipped, batchId);
        db.prepare(
          'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
        ).run(
          req.authUser!.id,
          'IMPORT_STRENGTH_RESULTS',
          'data_import_batch',
          null,
          JSON.stringify({ batchId, imported, updated, skipped, sourceType: cached.sourceType })
        );
        const receipt = {message:`已保存${imported + updated}条体能训练结果。`, imported, updated, skipped, sessions:sessionIds.size};
        db.prepare("UPDATE data_import_batches SET summary_json=json_set(summary_json,'$.strengthReceipt',json(?)) WHERE id=?")
          .run(JSON.stringify(receipt), batchId);
        db.exec('COMMIT');
        strengthImportCache.delete(token);
        res.json(receipt);
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  );
}
