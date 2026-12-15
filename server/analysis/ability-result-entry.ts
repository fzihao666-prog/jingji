import { createHash } from 'node:crypto';
import {
  abilityMeasurementKey,
  abilityMetricKey,
  abilityMetricKind,
  type AbilityEntry,
  type AbilityEntryField,
  type AbilityMetricOption,
  type AbilityModelInput,
} from '../../shared/ability-model.ts';
import {
  testMeasurementSideLabels,
  testMeasurementSides,
  testTemplateFieldKey,
} from '../../shared/test-template.ts';
import { bodyCompositionFields } from '../../shared/body-composition.ts';
import { db } from '../core/db.ts';
import { isOfficialBodyMeasurement } from '../core/body-measurement-quality.ts';
import { findTestSession, saveTestSession } from '../core/test-session-store.ts';
import { saveSubmissionProvenance } from '../report/submission-provenance.ts';
import type { AbilityAthlete } from './ability-model-service.ts';
import { readProfileRadarMeasurements } from './profile-radar-measurements.ts';

const fat = bodyCompositionFields.find(([key]) => key === 'bodyFatPct')!;

// 回显与写入共用同一次解析，客户端只提交指标标识和实测数值。
export function prepareAbilityEntry(
  athleteId: number,
  athlete: AbilityAthlete,
  model: AbilityModelInput,
  catalog: Map<string, AbilityMetricOption>,
  date: string,
  attempt: number,
  modelKey: string,
  userId: number
) {
  const fields = new Map<string, AbilityEntryField>();
  const writers = new Map<string, (value: number) => void>();
  const visible = readProfileRadarMeasurements(db, athleteId, athlete.project, date, date, {
    teamId: athlete.teamId!,
    teamName: athlete.teamName,
  });
  const definition = db.prepare(
    'SELECT minimum,maximum FROM metric_definitions WHERE code=? AND active=1'
  );
  const sessionInfo = db.prepare(
    'SELECT project_code,project_status,source,is_demo AS isDemo,quality FROM test_sessions WHERE id=?'
  );
  const stored = db.prepare(
    'SELECT id FROM test_measurements WHERE test_session_id=? AND metric_code=? AND side=?'
  );
  let multipleAttempts = false;
  for (const input of model.dimensions.flatMap((d) => d.metrics)) {
    const option = catalog.get(testTemplateFieldKey(input));
    const live = option?.measurement;
    const m = input.measurement ?? live;
    const { code, side } = input;
    const key = JSON.stringify([abilityMetricKey(input), m && abilityMeasurementKey(m)]);
    if (fields.has(key)) continue;
    const field: AbilityEntryField = {
      key,
      label: testMeasurementSideLabels[side] + (m?.label ?? code),
      unit: m?.unit ?? '',
      protocol: [m?.protocol, m?.protocolVersion && 'v' + m.protocolVersion]
        .filter(Boolean)
        .join(' · '),
      value: null,
    };
    if (
      !option ||
      !live ||
      !m ||
      abilityMeasurementKey(m) !== abilityMeasurementKey(live) ||
      !testMeasurementSides[option.measurementMode ?? 'single'].includes(side)
    ) {
      field.issue = '请核对模型中的测试口径';
      fields.set(key, field);
      continue;
    }
    multipleAttempts ||= m.trialMode !== 'single';
    if (attempt > 1 && m.trialMode === 'single') continue;
    fields.set(key, field);
    if (
      code === 'body_fat_pct' &&
      m.testType === '身体测量' &&
      side === 'center' &&
      m.unit === '%'
    ) {
      const row = db
        .prepare(
          'SELECT body_fat_pct AS value,source,quality,is_demo AS isDemo FROM athlete_body_measurements WHERE athlete_id=? AND measurement_date=?'
        )
        .get(athleteId, date) as
        { value: number | null; source: string; quality: string; isDemo: number } | undefined;
      if (row && !isOfficialBodyMeasurement(row)) {
        field.issue = '请核对该日身体成分记录';
        continue;
      }
      field.min = fat[2];
      field.max = fat[3];
      field.value = row?.value ?? null;
      writers.set(key, (value) => {
        db.prepare(
          `INSERT INTO athlete_body_measurements(athlete_id,measurement_date,body_fat_pct,source,quality,is_demo)
          VALUES(?,?,?,'manual','valid',0) ON CONFLICT(athlete_id,measurement_date)
          DO UPDATE SET body_fat_pct=excluded.body_fat_pct`
        ).run(athleteId, date, value);
      });
      continue;
    }
    const limits = definition.get(code);
    if (
      !limits ||
      !abilityMetricKind(m.testType) ||
      (model.kind && model.kind !== abilityMetricKind(m.testType))
    ) {
      field.issue = '请在原测试模块维护';
      continue;
    }
    if (typeof limits.minimum === 'number') field.min = limits.minimum;
    if (typeof limits.maximum === 'number') field.max = limits.maximum;
    if (option.valueKind === 'time') field.min = Math.max(0, field.min ?? 0);
    const identity = {
      athleteId,
      date,
      type: m.testType,
      protocol: m.protocol,
      protocolVersion: m.protocolVersion,
      context: m.testContext,
      attempt,
    };
    const session = findTestSession(db, identity);
    const prior = session && stored.get(session.id, code, side);
    if (session) {
      const info = sessionInfo.get(session.id);
      const row = visible.find(
        (r) =>
          r.sessionId === session.id &&
          r.code === code &&
          r.side === side &&
          r.unit === m.unit &&
          r.measurementQuality === 'valid'
      );
      if (
        !info ||
        info.project_code !== athlete.project ||
        info.project_status !== 'confirmed' ||
        session.protocol !== m.protocol ||
        !isOfficialBodyMeasurement({
          source: String(info.source),
          quality: String(info.quality),
          isDemo: Number(info.isDemo),
        }) ||
        (prior && !row)
      ) {
        field.issue = '请核对同日已有测试记录';
        continue;
      }
      field.value = row?.value ?? null;
    }
    writers.set(key, (value) => {
      if (prior) {
        db.prepare("UPDATE test_measurements SET value_num=?,source='manual' WHERE id=?").run(
          value,
          prior.id
        );
      } else {
        const saved = saveTestSession(db, { ...identity, source: 'manual', createdBy: userId });
        const result = db
          .prepare(
            `INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit,side,quality,source,is_demo)
          VALUES(?,?,?,?,?,'valid','manual',0)`
          )
          .run(saved.id, code, value, m.unit, side);
        saveSubmissionProvenance(db, 'test_measurement', Number(result.lastInsertRowid), userId);
      }
    });
  }
  const values = [...fields.values()];
  const token = createHash('sha256')
    .update(
      JSON.stringify([athleteId, athlete.project, athlete.teamId, modelKey, date, attempt, values])
    )
    .digest('hex');
  const entry: AbilityEntry = { token, fields: values, multipleAttempts };
  return {
    entry,
    save(changes: { key: string; value: number }[]) {
      for (const { key, value } of changes) {
        const field = fields.get(key);
        if (!field || !writers.has(key)) return '请核对测试指标和试次。';
        if (
          (field.min !== undefined && value < field.min) ||
          (field.max !== undefined && value > field.max)
        )
          return field.label + '超出允许范围。';
      }
      for (const { key, value } of changes) writers.get(key)!(value);
      return null;
    },
  };
}
