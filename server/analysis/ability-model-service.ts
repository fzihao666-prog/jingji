import type { DatabaseSync } from 'node:sqlite';
import { buildRadarComparison } from '../../shared/athlete-radar-model.ts';
import { abilityMeasurementKey } from '../../shared/ability-model.ts';
import { isOfficialBodyMeasurement } from '../core/body-measurement-quality.ts';
import type {
  AbilityMetricInput,
  AbilityMetricOption,
  AbilityMeasurement,
  AbilityMetricStatus,
  AbilityModelInput,
  AbilityResult,
} from '../../shared/ability-model.ts';
import {
  summarizeTestTrials,
  testMeasurementSides,
  testTemplateFieldKey,
} from '../../shared/test-template.ts';
import { matchingAbilityReference, readPhysicalReferences } from './physical-champion-service.ts';
import { wasLegacySpecialMetric } from '../data-import/test-template-store.ts';
import { abilityStandard } from './ability-standards.ts';
import {
  readProfileRadarMeasurements,
  type ProfileRadarMeasurement,
} from './profile-radar-measurements.ts';

export type AbilityAthlete = Parameters<typeof matchingAbilityReference>[1] & {
  project: string;
  teamId: number | null;
  teamName: string;
};

const weightCodes = ['weight_kg', 'weightKg'];

type Rule = {
  code: string;
  version: string;
  score: number;
  threshold: number;
  comparison: 'gte' | 'lte';
};

function phaseMeasurement(
  rows: ProfileRadarMeasurement[],
  input: AbilityMetricInput,
  metric: AbilityMeasurement,
  phase: 'before' | 'after',
  legacySpecial: boolean
) {
  const trialMode = metric.trialMode ?? 'single';
  const compatible = rows.filter(
    (row) =>
      row.code === input.code &&
      row.side === input.side &&
      row.unit === metric.unit &&
      row.protocol === metric.protocol &&
      (row.protocolVersion ?? '') === metric.protocolVersion &&
      row.testContext === metric.testContext &&
      (trialMode !== 'single' || row.attempt === 1)
  );
  let matching = compatible.filter(row => row.testType === metric.testType);
  // 同一周期只选一种测试类型，避免前后两次混用不同口径。
  if (!matching.length && legacySpecial) matching = compatible.filter(row => row.testType === '专项测试');
  const latest = matching[0];
  if (!latest) return null;
  const endpoint = phase === 'before' ? matching.find((row) => row.testDate !== latest.testDate) : latest;
  if (!endpoint) return null;

  const date = endpoint.testDate;

  const sameDay = matching.filter((row) => row.testDate === date);
  const first = sameDay[0];
  if (trialMode === 'best' || trialMode === 'average') {
    const value = summarizeTestTrials(
      sameDay.map((row) => row.value),
      trialMode,
      metric.direction
    );
    if (trialMode === 'best') return sameDay.find((row) => row.value === value) ?? first;
    return { ...first, value };
  }
  return sameDay.reduce((result, row) => (row.attempt > result.attempt ? row : result), first);
}

function thresholdScore(rules: Rule[], measurement: ProfileRadarMeasurement) {
  // 导入的力量评分表适用于实测 1RM 的单项公斤成绩，表中没有侧别或具名协议版本。
  if (
    measurement.testType !== '力量素质测试' ||
    measurement.protocol !== '实测1RM' ||
    measurement.protocolVersion ||
    measurement.testContext ||
    measurement.side !== 'center' ||
    measurement.unit !== 'kg'
  )
    return null;
  const matching = rules.filter((rule) => rule.code === measurement.code);
  if (
    new Set(matching.map((rule) => rule.version)).size !== 1 ||
    matching.some((rule) => !Number.isFinite(rule.threshold) || rule.score < 0 || rule.score > 100)
  )
    return null;
  return (
    matching.find((rule) =>
      rule.comparison === 'gte'
        ? measurement.value >= rule.threshold
        : measurement.value <= rule.threshold
    ) ?? null
  );
}

function targetScore(direction: 'higher_better' | 'lower_better', value: number, target: number) {
  if (
    !Number.isFinite(target) ||
    !Number.isFinite(value) ||
    target <= 0 ||
    value < 0 ||
    (direction === 'lower_better' && value === 0)
  )
    return null;
  const ratio = direction === 'lower_better' ? target / value : value / target;
  return Math.min(1, ratio) * 100;
}

export function evaluateAbilityModel(
  db: DatabaseSync,
  athleteId: number,
  athlete: AbilityAthlete,
  from: string,
  to: string,
  model: AbilityModelInput,
  catalog: Map<string, AbilityMetricOption>
): AbilityResult {
  const codes = new Set(model.dimensions.flatMap(({ metrics }) => metrics.map(({ code }) => code)));
  const rows =
    athlete.teamId === null
      ? []
      : readProfileRadarMeasurements(db, athleteId, athlete.project, from, to, {
          codes: [...new Set([...codes, ...weightCodes])],
          teamId: athlete.teamId,
          teamName: athlete.teamName,
        }).filter((row) => Number.isFinite(row.value) && row.measurementQuality === 'valid');
  let bodyRows: ProfileRadarMeasurement[] = [];
  if (codes.has('body_fat_pct')) {
    const body = db
      .prepare(
        `
      SELECT id, measurement_date AS testDate, body_fat_pct AS value, source, quality, is_demo AS isDemo
      FROM athlete_body_measurements
      WHERE athlete_id = ? AND measurement_date BETWEEN ? AND ? AND body_fat_pct IS NOT NULL
      ORDER BY measurement_date DESC, id DESC
    `
      )
      .all(athleteId, from, to) as Array<{
      id: number;
      testDate: string;
      value: number;
      source: string;
      quality: string;
      isDemo: number;
    }>;
    bodyRows = body
      .filter((row) => isOfficialBodyMeasurement(row) && Number.isFinite(row.value))
      .map(({ id, testDate, value }): ProfileRadarMeasurement => ({
        code: 'body_fat_pct',
        label: '体脂率',
        unit: '%',
        value,
        testDate,
        testType: '身体测量',
        protocol: '',
        protocolVersion: '',
        testContext: '',
        side: 'center',
        domain: 'morphology',
        attempt: 1,
        sessionId: id,
        sessionQuality: 'valid',
        measurementQuality: 'valid',
      }));
  }
  const references = readPhysicalReferences(db, athlete.project);
  const rules = db
    .prepare(
      `
    SELECT r.metric_code AS code, r.rule_version AS version, r.score,
      r.threshold_value AS threshold, r.comparison
    FROM metric_scoring_rules r
    LEFT JOIN data_import_batches b ON b.id=r.source_batch_id
    WHERE r.project=? AND r.gender=? AND r.active=1
      AND (r.source_batch_id IS NULL OR (b.status='committed' AND b.project=r.project))
    ORDER BY r.score DESC
  `
    )
    .all(athlete.project, athlete.gender) as Rule[];
  const evaluateDimensions = (phase: 'before' | 'after') =>
    model.dimensions.map(({ name, metrics }) => {
      const details = metrics.map((input) => {
        const live = catalog.get(testTemplateFieldKey(input));
        const metric =
          input.measurement ??
          (live && testMeasurementSides[live.measurementMode ?? 'single'].includes(input.side)
            ? live.measurement
            : undefined);
        const candidates =
          input.code === 'body_fat_pct' && metric?.testType === '身体测量' ? bodyRows : rows;
        const legacySpecial = !model.kind && (metric?.legacySpecial ||
          (!input.measurement && !!live && wasLegacySpecialMetric(live)));
        const measurement = metric ? phaseMeasurement(candidates, input, metric, phase, legacySpecial) : null;
        const value = measurement?.value ?? null;
        const weight =
          measurement &&
          metric?.trialMode !== 'average' &&
          candidates.find(
            (row) =>
              row.sessionId === measurement.sessionId &&
              weightCodes.includes(row.code) &&
              row.unit === 'kg' &&
              row.value > 0
          );
        const match = metric && (measurement || phase === 'after')
          ? abilityStandard(db, athleteId, athlete, model, input, metric, measurement?.testDate ?? to,
              references, weight ? weight.value : undefined)
          : undefined;
        // 未确认的旧版或已换协议的快照仍能读取原始值，不能直接回写成当前目录标准。
        if (match?.display.token && (!input.measurement || !live ||
            abilityMeasurementKey(live.measurement) !== abilityMeasurementKey(input.measurement))) {
          match.display.token = undefined;
          match.display.unsupported = live
            ? '请先在模型配置中核对并采用当前目录版本。'
            : '当前目录中无此指标，保留原有数据。';
        }
        const standard = input.basisMode !== 'team' ? match?.display : undefined;
        const threshold =
          input.basisMode !== 'team' && measurement && thresholdScore(rules, measurement);
        let score: number | null = null;
        let reference: number | null = null;
        let basis: string | null = null;
        let basisSource: 'system' | 'team' | null = null;
        let referenceUnit = metric?.unit ?? '';
        // 冠军值尚未填写时也能按同次实测体重显示原有相对成绩，不把缺失体重替换为零。
        let evaluatedValue: number | null = match?.relative && weight && value !== null
          ? value / weight.value : null;
        let method: AbilityResult['dimensions'][number]['metrics'][number]['method'] = null;
        if (standard?.value != null && metric?.allowsTarget && metric.direction !== 'neutral' &&
            value !== null && (!match?.relative || weight)) {
          const comparisonValue = match?.relative && weight ? value / weight.value : value;
          // 与冠军模型共用达成率口径。队伍目标、旧版后备目标仍按原规则计分。
          if (comparisonValue >= 0 && standard.value > 0) {
            const comparison = buildRadarComparison(metric.direction, comparisonValue, standard.value);
            if (Number.isFinite(comparison.achievedPercent)) score = comparison.achievedPercent;
          }
          if (score !== null) {
            reference = standard.value;
            referenceUnit = standard.unit;
            evaluatedValue = match?.relative ? comparisonValue : null;
            basis = standard.source ?? standard.label;
            basisSource = 'system';
            method = metric.direction;
          }
        }
        if (score === null && threshold) {
          score = threshold.score;
          method = 'threshold';
          reference = threshold.threshold;
          basisSource = 'system';
          basis = `评分阈值 · ${threshold.version}（${threshold.comparison === 'gte' ? '≥' : '≤'}）`;
        }
        if (
          score === null &&
          input.basisMode !== 'system' &&
          metric?.allowsTarget &&
          metric.direction !== 'neutral' &&
          input.target !== null &&
          value !== null
        ) {
          score = targetScore(metric.direction, value, input.target);
          if (score !== null) {
            reference = input.target;
            basis = input.basisMode === 'team' ? '队伍目标' : '自定义评价依据';
            basisSource = 'team';
            method = metric.direction;
          }
        }
        const status: AbilityMetricStatus =
          score !== null
            ? 'scored'
            : !metric
              ? 'check_configuration'
              : value === null
                ? 'unmeasured'
                : (input.target !== null && metric.allowsTarget) || standard?.value != null
                  ? 'unscorable'
                  : 'no_reference';
        return {
          code: input.code,
          projectId: input.projectId,
          side: input.side,
          target: input.target,
          basisMode: input.basisMode,
          label: metric?.label ?? input.code,
          unit: metric?.unit ?? '',
          protocol: metric
            ? [metric.protocol, metric.protocolVersion && `v${metric.protocolVersion}`]
                .filter(Boolean)
                .join(' · ')
            : '',
          value,
          date: measurement?.testDate ?? null,
          score,
          status,
          basis,
          basisSource,
          reference,
          referenceUnit,
          standard: match?.display,
          evaluatedValue,
          method,
        };
      });
      const scores = details.flatMap((item) => (item.score === null ? [] : [item.score]));
      const score =
        scores.length > 0 && scores.length === metrics.length
          ? Math.round((scores.reduce((sum, value) => sum + value, 0) / scores.length) * 10) / 10
          : null;
      return { name, metrics: details, score, validCount: scores.length };
    });
  return {
    dimensions: evaluateDimensions('after'),
    beforeDimensions: evaluateDimensions('before'),
  };
}
