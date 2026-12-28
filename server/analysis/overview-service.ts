import { selectProfilePhysiologyRecords } from '../../shared/profile-physiology.ts';
import { ageAtBirthMonth } from '../../shared/age.ts';
import { resolveTrainingStartMonth } from '../../shared/training-years.ts';
import { isOfficialBodyMeasurement } from '../core/body-measurement-quality.ts';
import {
  aggregateSpecialTraining,
  buildSpecialTestComparison,
  type SpecialTrainingAthlete,
  type SpecialTestSample,
} from '../../shared/special-training.ts';
import { summarizeDailyRpe } from './rpe-statistics.ts';
import { db } from '../core/db.ts';
import { STRENGTH_INTENSITY_ZONES } from '../../shared/strength-training.ts';
import { trainingLoadCategory } from '../../shared/training-content-category.ts';
import { projectLabel } from '../../shared/projects.ts';
import { trainingSessionBreakdown } from '../core/utils.ts';

const zones = STRENGTH_INTENSITY_ZONES;

type SessionRow = {
  projectCode: string | null;
  projectStatus: string;
  activityCode: string | null;
  trainingCategory: string | null;
  intensitySystem: string | null;
  cadenceRpm: number | null;
  id: number;
  athleteId: number;
  athleteName: string;
  project: string;
  teamId: number | null;
  team: string;
  province: string;
  city: string;
  county: string;
  date: string;
  sessionOrder: number;
  startTime: string;
  trainingType: string;
  structureType: string;
  intensityZone: string;
  content: string;
  durationMin: number;
  distanceKm: number;
  durationReported: number;
  distanceReported: number;
  rpe: number | null;
  srpe: number | null;
  smvl: number;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  averagePowerW: number | null;
  strokeRateSpm: number | null;
  sessionSource: string;
  sessionQuality: string;
  sessionDemo: number;
  morningPulse: number | null;
  weightKg: number | null;
  sleepHours: number | null;
  fatigueIndex: number | null;
  status: string | null;
  wellnessSource: string | null;
  wellnessQuality: string | null;
  wellnessDemo: number | null;
  updatedAt: string;
};

type MeasurementRow = {
  measurementId: number;
  testQuality: string;
  testProtocol: string;
  protocolVersion: string | null;
  contextKey: string;
  side: string;
  sessionId: number;
  athleteId: number;
  testDate: string;
  testType: string;
  testSource: string;
  testDemo: number;
  code: string;
  label: string;
  domain: string;
  value: number;
  target: number | null;
  unit: string;
  quality: string;
  source: string;
  isDemo: number;
};

type ProfileRow = {
  athleteId: number;
  athleteName: string;
  project: string;
  team: string;
  gender: string;
  athletePosition: string;
  bestResult: string;
  technicalLevel: string;
  currentEvent: string;
  originUnit: string;
  province: string;
  city: string;
  county: string;
  originSource: string;
  originIsDemo: number;
  birthDate: string | null;
  birthMonth: string | null;
  startSportDate: string;
  trainingStartYear: number | null;
};

type BodyRow = {
  athleteId: number;
  measurementDate: string;
  heightCm: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  skeletalMuscleKg: number | null;
  muscleMassKg: number | null;
  upperLimbMuscleKg: number | null;
  lowerLimbMuscleKg: number | null;
  trunkMuscleKg: number | null;
  subcutaneousFatMm: number | null;
  tricepsSkinfoldMm: number | null;
  abdominalSkinfoldMm: number | null;
  thighSkinfoldMm: number | null;
  calfSkinfoldMm: number | null;
  visceralFatLevel: number | null;
  basalMetabolismKcal: number | null;
  totalBodyWaterKg: number | null;
  ecwTbwRatio: number | null;
  phaseAngleDeg: number | null;
  visceralFatAreaCm2: number | null;
  leftArmLeanKg: number | null;
  rightArmLeanKg: number | null;
  trunkLeanKg: number | null;
  leftLegLeanKg: number | null;
  rightLegLeanKg: number | null;
  note: string;
  source: string;
  quality: string;
  isDemo: number;
};

type CompetitiveRow = {
  athleteId: number;
  assessmentDate: string;
  competitiveScore: number;
  competitiveLevel: 'peak' | 'good' | 'build' | 'adjust';
  endurance: number | null;
  power: number | null;
  technique: number | null;
  loadAdaptation: number | null;
  recovery: number | null;
  competition: number | null;
  source: string;
  isDemo: number;
};

function average(values: Array<number | null | undefined>) {
  const valid = values.filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value)
  );
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
}

function round(value: number | null, digits = 2) {
  return value === null ? null : Number(value.toFixed(digits));
}

function emptyTrainingVolume() {
  return {
    days: [],
    totalDurationMin: null,
    totalDistanceKm: null,
    averageDurationMin: null,
    averageDistanceKm: null,
    durationDayCount: 0,
    distanceDayCount: 0,
  };
}

function teamDurationSessions(sessions: SessionRow[], individual: boolean) {
  if (individual) return sessions;
  const grouped = new Map<string, SessionRow>();
  for (const row of sessions) {
    if (row.sessionDemo) continue;
    // 以同队同日同一开训时段识别共同训练；团队时长、距离和训练负荷均只保留一条代表记录。
    const scope = row.teamId === null ? `athlete:${row.athleteId}` : `team:${row.teamId}`;
    const activity = `${row.trainingType}|${row.structureType}|${row.content}`.trim();
    const slot = row.startTime.trim()
      ? `start:${row.startTime.trim()}`
      : row.content.trim()
        ? `activity:${activity}`
        : `order:${row.sessionOrder}|${activity}`;
    const key = `${scope}|${row.date}|${slot}`;
    const current = grouped.get(key);
    if (
      !current ||
      (row.durationReported && (!current.durationReported || row.durationMin > current.durationMin))
    )
      grouped.set(key, row);
  }
  return [...grouped.values()];
}

function aggregateTrainingVolume(sessions: SessionRow[], individual: boolean) {
  const byDate = new Map<
    string,
    {
      date: string;
      durationMin: number;
      distanceKm: number;
      durationCount: number;
      distanceCount: number;
      sessionCount: number;
    }
  >();
  const durationSessions = teamDurationSessions(sessions, individual);
  for (const session of durationSessions) {
    if (session.sessionDemo) continue;
    const row = byDate.get(session.date) || {
      date: session.date,
      durationMin: 0,
      distanceKm: 0,
      durationCount: 0,
      distanceCount: 0,
      sessionCount: 0,
    };
    row.sessionCount += 1;
    if (session.durationReported) {
      row.durationMin += session.durationMin;
      row.durationCount += 1;
    }
    byDate.set(session.date, row);
  }
  for (const session of durationSessions) {
    if (session.sessionDemo) continue;
    const row = byDate.get(session.date) || {
      date: session.date,
      durationMin: 0,
      distanceKm: 0,
      durationCount: 0,
      distanceCount: 0,
      sessionCount: 0,
    };
    if (session.distanceReported) {
      row.distanceKm += session.distanceKm;
      row.distanceCount += 1;
    }
    byDate.set(session.date, row);
  }
  const days = [...byDate.values()].map((row) => ({
    date: row.date,
    durationMin: row.durationCount ? round(row.durationMin, 1) : null,
    distanceKm: row.distanceCount ? round(row.distanceKm, 1) : null,
    sessionCount: row.sessionCount,
  }));
  const durationDays = days.filter((row) => row.durationMin !== null);
  const distanceDays = days.filter((row) => row.distanceKm !== null);
  const totalDurationMin = durationDays.length
    ? round(
        durationDays.reduce((sum, row) => sum + Number(row.durationMin), 0),
        1
      )
    : null;
  const totalDistanceKm = distanceDays.length
    ? round(
        distanceDays.reduce((sum, row) => sum + Number(row.distanceKm), 0),
        1
      )
    : null;
  return {
    days,
    totalDurationMin,
    totalDistanceKm,
    averageDurationMin:
      totalDurationMin === null ? null : round(totalDurationMin / durationDays.length, 1),
    averageDistanceKm:
      totalDistanceKm === null ? null : round(totalDistanceKm / distanceDays.length, 1),
    durationDayCount: durationDays.length,
    distanceDayCount: distanceDays.length,
  };
}

function emptyTrainingAnalytics() {
  return {
    summary: {
      totalDurationMin: null as number | null,
      testDurationMin: null as number | null,
      recoveryDurationMin: null as number | null,
      specialDurationMin: null as number | null,
      specialDistanceKm: null as number | null,
      specialLoad: null as number | null,
      specialSessionCount: 0,
      physicalDurationMin: null as number | null,
      physicalLoad: null as number | null,
      physicalSessionCount: 0,
      rpeAverage: null as number | null,
      rpeHighest: null as number | null,
      rpeLowest: null as number | null,
    },
    days: [] as Array<{
      date: string;
      physicalDurationMin: number | null;
      physicalLoad: number | null;
      specialLoad: number | null;
      specialDurationMin: number | null;
      specialDistanceKm: number | null;
      recoveryDurationMin?: number | null;
      totalDurationMin?: number | null;
      averageRpe: number | null;
      stdRpe: number | null;
      lowerRpe: number | null;
      upperRpe: number | null;
      rpeCount: number;
      morningPulse: number | null;
      averageHeartRate: number | null;
    }>,
  };
}

function aggregateTrainingAnalytics(sessions: SessionRow[], individual: boolean) {
  const actualSessions = sessions.filter((row) => !row.sessionDemo);
  const durationSessions = teamDurationSessions(actualSessions, individual);
  const days = new Map<
    string,
    {
      date: string;
      physicalDurationMin: number;
      physicalDurationCount: number;
      physicalLoad: number;
      physicalLoadCount: number;
      specialLoad: number;
      specialLoadCount: number;
      specialDurationMin: number;
      specialDurationCount: number;
      specialDistanceKm: number;
      specialDistanceCount: number;
      recoveryDurationMin: number;
      recoveryDurationCount: number;
      totalDurationMin: number;
      totalDurationCount: number;
      rpe: Array<{ athleteId: number; rpe: number }>;
      morningPulse: number[];
      averageHeartRate: number[];
      wellnessKeys: Set<string>;
    }
  >();
  const totals = {
    totalDurationMin: 0,
    totalDurationCount: 0,
    recoveryDurationMin: 0,
    recoveryDurationCount: 0,
    specialDurationMin: 0,
    specialDurationCount: 0,
    specialDistanceKm: 0,
    specialDistanceCount: 0,
    specialLoad: 0,
    specialLoadCount: 0,
    specialSessionCount: 0,
    physicalDurationMin: 0,
    physicalDurationCount: 0,
    physicalLoad: 0,
    physicalLoadCount: 0,
    physicalSessionCount: 0,
    rpe: [] as number[],
  };
  const getDay = (row: SessionRow) =>
    days.get(row.date) || {
      date: row.date,
      physicalDurationMin: 0,
      physicalDurationCount: 0,
      physicalLoad: 0,
      physicalLoadCount: 0,
      specialLoad: 0,
      specialLoadCount: 0,
      specialDurationMin: 0,
      specialDurationCount: 0,
      specialDistanceKm: 0,
      specialDistanceCount: 0,
      recoveryDurationMin: 0,
      recoveryDurationCount: 0,
      totalDurationMin: 0,
      totalDurationCount: 0,
      rpe: [],
      morningPulse: [],
      averageHeartRate: [],
      wellnessKeys: new Set<string>(),
    };
  for (const row of durationSessions) {
    const day = getDay(row);
    const category = trainingLoadCategory(row);
    if (category === 'physical' && row.durationReported && row.rpe != null && row.srpe != null && Number.isFinite(row.srpe)) {
      day.physicalLoad += row.srpe;
      day.physicalLoadCount += 1;
      totals.physicalLoad += row.srpe;
      totals.physicalLoadCount += 1;
    }
    if (category === 'special' && row.durationReported && row.rpe != null && row.srpe != null && Number.isFinite(row.srpe)) {
      day.specialLoad += row.srpe;
      day.specialLoadCount += 1;
      totals.specialLoad += row.srpe;
      totals.specialLoadCount += 1;
    }
    if (category === 'special' && row.distanceReported) {
      day.specialDistanceKm += row.distanceKm;
      day.specialDistanceCount += 1;
      totals.specialDistanceKm += row.distanceKm;
      totals.specialDistanceCount += 1;
    }
    days.set(row.date, day);
  }
  for (const row of actualSessions) {
    const day = getDay(row);
    if (row.rpe !== null && Number.isFinite(row.rpe)) {
      day.rpe.push({ athleteId: row.athleteId, rpe: row.rpe });
      totals.rpe.push(row.rpe);
    }
    if (row.averageHeartRate !== null && Number.isFinite(row.averageHeartRate))
      day.averageHeartRate.push(row.averageHeartRate);
    const wellnessKey = `${row.athleteId}:${row.date}`;
    if (
      !row.wellnessDemo &&
      !day.wellnessKeys.has(wellnessKey) &&
      row.morningPulse !== null &&
      Number.isFinite(row.morningPulse)
    ) {
      day.morningPulse.push(row.morningPulse);
      day.wellnessKeys.add(wellnessKey);
    }
    days.set(row.date, day);
  }
  for (const row of durationSessions) {
    const day = days.get(row.date) || {
      date: row.date,
      physicalDurationMin: 0,
      physicalDurationCount: 0,
      physicalLoad: 0,
      physicalLoadCount: 0,
      specialLoad: 0,
      specialLoadCount: 0,
      specialDurationMin: 0,
      specialDurationCount: 0,
      specialDistanceKm: 0,
      specialDistanceCount: 0,
      recoveryDurationMin: 0,
      recoveryDurationCount: 0,
      totalDurationMin: 0,
      totalDurationCount: 0,
      rpe: [],
      morningPulse: [],
      averageHeartRate: [],
      wellnessKeys: new Set<string>(),
    };
    if (row.durationReported) {
      day.totalDurationMin += row.durationMin;
      day.totalDurationCount += 1;
      totals.totalDurationMin += row.durationMin;
      totals.totalDurationCount += 1;
    }
    const category = trainingLoadCategory(row);
    if (category === 'physical' && row.durationReported) {
      day.physicalDurationMin += row.durationMin;
      day.physicalDurationCount += 1;
      totals.physicalDurationMin += row.durationMin;
      totals.physicalDurationCount += 1;
    }
    if (category === 'physical') totals.physicalSessionCount += 1;
    if (category === 'special' && row.durationReported) {
      day.specialDurationMin += row.durationMin;
      day.specialDurationCount += 1;
      totals.specialDurationMin += row.durationMin;
      totals.specialDurationCount += 1;
    }
    if (category === 'special') totals.specialSessionCount += 1;
    if (category === 'recovery' && row.durationReported) {
      day.recoveryDurationMin += row.durationMin;
      day.recoveryDurationCount += 1;
      totals.recoveryDurationMin += row.durationMin;
      totals.recoveryDurationCount += 1;
    }
    days.set(row.date, day);
  }
  const value = (sum: number, count: number) => (count ? round(sum, 1) : null);
  return {
    summary: {
      totalDurationMin: value(totals.totalDurationMin, totals.totalDurationCount),
      testDurationMin: null as number | null,
      recoveryDurationMin: value(totals.recoveryDurationMin, totals.recoveryDurationCount),
      specialDurationMin: value(totals.specialDurationMin, totals.specialDurationCount),
      specialDistanceKm: value(totals.specialDistanceKm, totals.specialDistanceCount),
      specialLoad: value(totals.specialLoad, totals.specialLoadCount),
      specialSessionCount: totals.specialSessionCount,
      physicalDurationMin: value(totals.physicalDurationMin, totals.physicalDurationCount),
      physicalLoad: value(totals.physicalLoad, totals.physicalLoadCount),
      physicalSessionCount: totals.physicalSessionCount,
      rpeAverage: average(totals.rpe) === null ? null : round(average(totals.rpe), 1),
      rpeHighest: totals.rpe.length ? round(Math.max(...totals.rpe), 1) : null,
      rpeLowest: totals.rpe.length ? round(Math.min(...totals.rpe), 1) : null,
    },
    days: [...days.values()].map((day) => ({
      date: day.date,
      physicalDurationMin: value(day.physicalDurationMin, day.physicalDurationCount),
      physicalLoad: value(day.physicalLoad, day.physicalLoadCount),
      specialLoad: value(day.specialLoad, day.specialLoadCount),
      specialDurationMin: value(day.specialDurationMin, day.specialDurationCount),
      specialDistanceKm: value(day.specialDistanceKm, day.specialDistanceCount),
      recoveryDurationMin: value(day.recoveryDurationMin, day.recoveryDurationCount),
      totalDurationMin: value(day.totalDurationMin, day.totalDurationCount),
      ...summarizeDailyRpe(day.rpe),
      morningPulse: average(day.morningPulse) === null ? null : round(average(day.morningPulse), 1),
      averageHeartRate:
        average(day.averageHeartRate) === null ? null : round(average(day.averageHeartRate), 1),
    })),
  };
}

type PhysiologyMetricCode =
  | 'blood_lactate_mmol'
  | 'creatine_kinase_u_l'
  | 'blood_urea_n_mmol_l'
  | 'hemoglobin_g_l'
  | 'hrv_rmssd_ms'
  | 'resting_heart_rate_bpm';
type PhysiologyStatus = 'NORMAL' | 'FLUCTUATION' | 'ATTENTION' | 'ABNORMAL' | 'MISSING';

const physiologyMetricDefinitions: Array<{
  code: PhysiologyMetricCode;
  label: string;
  unit: string;
  direction: 'higher' | 'lower';
  thresholds: [number, number, number];
  baseline: number;
}> = [
  {
    code: 'blood_lactate_mmol',
    label: '血乳酸 Lactate',
    unit: 'mmol/L',
    direction: 'higher',
    thresholds: [2.5, 4, 6],
    baseline: 1.9,
  },
  {
    code: 'creatine_kinase_u_l',
    label: '肌酸激酶 CK',
    unit: 'U/L',
    direction: 'higher',
    thresholds: [300, 500, 700],
    baseline: 240,
  },
  {
    code: 'blood_urea_n_mmol_l',
    label: '血尿素 BUN',
    unit: 'mmol/L',
    direction: 'higher',
    thresholds: [6, 8, 10],
    baseline: 4.9,
  },
  {
    code: 'hemoglobin_g_l',
    label: '血红蛋白 Hb',
    unit: 'g/L',
    direction: 'lower',
    thresholds: [130, 120, 110],
    baseline: 145,
  },
  {
    code: 'hrv_rmssd_ms',
    label: '心率变异性 HRV',
    unit: 'ms',
    direction: 'lower',
    thresholds: [55, 40, 30],
    baseline: 66,
  },
  {
    code: 'resting_heart_rate_bpm',
    label: '静息心率 RHR',
    unit: 'bpm',
    direction: 'higher',
    thresholds: [60, 70, 80],
    baseline: 53,
  },
];

function calendarDays(from: string, to: string) {
  const count =
    Math.floor((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
  const cursor = new Date(`${to}T12:00:00Z`);
  return Array.from({ length: count }, (_, index) => {
    const current = new Date(cursor);
    current.setUTCDate(cursor.getUTCDate() - (count - 1 - index));
    return current.toISOString().slice(0, 10);
  });
}

function physiologyStatus(
  definition: (typeof physiologyMetricDefinitions)[number],
  value: number
): Exclude<PhysiologyStatus, 'MISSING'> {
  const [fluctuation, attention, abnormal] = definition.thresholds;
  if (definition.direction === 'higher')
    return value >= abnormal
      ? 'ABNORMAL'
      : value >= attention
        ? 'ATTENTION'
        : value >= fluctuation
          ? 'FLUCTUATION'
          : 'NORMAL';
  return value <= abnormal
    ? 'ABNORMAL'
    : value <= attention
      ? 'ATTENTION'
      : value <= fluctuation
        ? 'FLUCTUATION'
        : 'NORMAL';
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function buildPhysiologyHeatmap(athleteIds: number[], from: string, to: string) {
  const dates = calendarDays(from, to);
  const placeholders = athleteIds.map(() => '?').join(',');
  const metricCodes = physiologyMetricDefinitions
    .filter((item) => item.code !== 'resting_heart_rate_bpm')
    .map((item) => item.code);
  const metricPlaceholders = metricCodes.map(() => '?').join(',');
  const measurements = db
    .prepare(
      `
    SELECT ts.test_date AS date, ts.athlete_id AS athleteId, a.name AS athleteName, tm.id AS measurementId,
      tm.metric_code AS code, tm.value_num AS value, tm.unit, tm.quality, tm.is_demo AS isDemo, tm.source AS source,
      ts.quality AS sessionQuality, ts.is_demo AS sessionDemo
    FROM test_measurements tm JOIN test_sessions ts ON ts.id = tm.test_session_id
      JOIN athletes a ON a.id = ts.athlete_id
    WHERE ts.athlete_id IN (${placeholders}) AND ts.test_date BETWEEN ? AND ? AND tm.metric_code IN (${metricPlaceholders})
      AND ts.project_status='confirmed' AND ts.project_code=(SELECT project FROM athletes WHERE id=ts.athlete_id)
  `
    )
    .all(...athleteIds, from, to, ...metricCodes) as Array<{
    date: string;
    athleteId: number;
    athleteName: string;
    measurementId: number;
    code: PhysiologyMetricCode;
    value: number;
    unit: string;
    quality: string;
    isDemo: number;
    source: string;
    sessionQuality: string;
    sessionDemo: number;
  }>;
  const restingHeartRates = db
    .prepare(
      `
    SELECT wellness_date AS date, athlete_id AS athleteId, a.name AS athleteName, daily_wellness.id AS measurementId,
      morning_pulse AS value, 'bpm' AS unit, daily_wellness.quality, daily_wellness.is_demo AS isDemo, daily_wellness.source AS source,
      daily_wellness.quality AS sessionQuality, daily_wellness.is_demo AS sessionDemo
    FROM daily_wellness JOIN athletes a ON a.id = daily_wellness.athlete_id
    WHERE daily_wellness.athlete_id IN (${placeholders}) AND wellness_date BETWEEN ? AND ? AND morning_pulse IS NOT NULL
      AND daily_wellness.quality='valid' AND daily_wellness.is_demo=0
    ORDER BY wellness_date, daily_wellness.id
  `
    )
    .all(...athleteIds, from, to) as Array<{
    date: string;
    athleteId: number;
    athleteName: string;
    measurementId: number;
    value: number;
    unit: string;
    quality: string;
    isDemo: number;
    source: string;
    sessionQuality: string;
    sessionDemo: number;
  }>;
  // 波形图不受页面日期筛选影响，读取全部历史有效记录后取最近两个测试日期。
  const waveformMeasurements = db
    .prepare(
      `
    SELECT ts.test_date AS date, ts.athlete_id AS athleteId, a.name AS athleteName, tm.id AS measurementId,
      tm.metric_code AS code, tm.value_num AS value, tm.unit, tm.quality, tm.is_demo AS isDemo, tm.source AS source,
      ts.quality AS sessionQuality, ts.is_demo AS sessionDemo
    FROM test_measurements tm JOIN test_sessions ts ON ts.id = tm.test_session_id
      JOIN athletes a ON a.id = ts.athlete_id
    WHERE ts.athlete_id IN (${placeholders}) AND tm.metric_code IN (${metricPlaceholders})
      AND ts.project_status='confirmed' AND ts.project_code=(SELECT project FROM athletes WHERE id=ts.athlete_id)
    ORDER BY ts.test_date, tm.id
  `
    )
    .all(...athleteIds, ...metricCodes) as Array<{
    date: string;
    athleteId: number;
    athleteName: string;
    measurementId: number;
    code: PhysiologyMetricCode;
    value: number;
    unit: string;
    quality: string;
    isDemo: number;
    source: string;
    sessionQuality: string;
    sessionDemo: number;
  }>;
  const waveformRestingHeartRates = db
    .prepare(
      `
    SELECT wellness_date AS date, athlete_id AS athleteId, a.name AS athleteName, daily_wellness.id AS measurementId,
      morning_pulse AS value, 'bpm' AS unit, daily_wellness.quality, daily_wellness.is_demo AS isDemo, daily_wellness.source AS source,
      daily_wellness.quality AS sessionQuality, daily_wellness.is_demo AS sessionDemo
    FROM daily_wellness JOIN athletes a ON a.id = daily_wellness.athlete_id
    WHERE daily_wellness.athlete_id IN (${placeholders}) AND morning_pulse IS NOT NULL
      AND daily_wellness.quality='valid' AND daily_wellness.is_demo=0
    ORDER BY wellness_date, daily_wellness.id
  `
    )
    .all(...athleteIds) as Array<{
    date: string;
    athleteId: number;
    athleteName: string;
    measurementId: number;
    value: number;
    unit: string;
    quality: string;
    isDemo: number;
    source: string;
    sessionQuality: string;
    sessionDemo: number;
  }>;
  waveformMeasurements.push(...waveformRestingHeartRates.map((row) => ({ ...row, code: 'resting_heart_rate_bpm' as const })));
  const athleteNames = new Map(
    (db.prepare(`SELECT id, name FROM athletes WHERE id IN (${placeholders})`).all(...athleteIds) as Array<{ id: number; name: string }>)
      .map((row) => [row.id, row.name] as const),
  );
  for (const row of restingHeartRates)
    measurements.push({ ...row, code: 'resting_heart_rate_bpm' });
  const demoScope = measurements.some(
    (row) => row.isDemo || /seed|demo|estimated/i.test(row.source)
  );
  const valuesByCell = new Map<string, Array<{ value: number; isDemo: number; source: string }>>();
  for (const row of measurements) {
    const key = `${row.code}|${row.date}`;
    const rows = valuesByCell.get(key) || [];
    rows.push(row);
    valuesByCell.set(key, rows);
  }
  const simulatedCounts = (seed: number) => {
    const sampleCount = Math.max(1, athleteIds.length);
    const abnormal = seed % 9 === 0 ? Math.max(1, Math.round(sampleCount * 0.12)) : 0;
    const attention = seed % 5 === 0 ? Math.max(1, Math.round(sampleCount * 0.16)) : 0;
    const fluctuation = Math.max(1, Math.round(sampleCount * (0.12 + (seed % 3) * 0.05)));
    const normal = Math.max(0, sampleCount - abnormal - attention - fluctuation);
    return { sampleCount, normal, fluctuation, attention, abnormal };
  };
  return {
    metrics: physiologyMetricDefinitions.map((definition, metricIndex) => {
      let previousAbnormalRate: number | null = null;
      const days = dates.map((date, dayIndex) => {
        const rows = valuesByCell.get(`${definition.code}|${date}`) || [];
        let normal = 0;
        let fluctuation = 0;
        let attention = 0;
        let abnormal = 0;
        let valueMedian: number | null = null;
        let isEstimated = false;
        if (rows.length) {
          valueMedian = median(rows.map((row) => row.value));
          for (const row of rows) {
            const status = physiologyStatus(definition, row.value);
            if (status === 'NORMAL') normal += 1;
            else if (status === 'FLUCTUATION') fluctuation += 1;
            else if (status === 'ATTENTION') attention += 1;
            else abnormal += 1;
          }
          isEstimated = rows.every(
            (row) => row.isDemo || /seed|demo|estimated/i.test(row.source)
          );
        } else if (demoScope) {
          const seed = [...`${definition.code}${date}`].reduce(
            (sum, char) => sum + char.charCodeAt(0),
            0
          );
          ({ normal, fluctuation, attention, abnormal } = simulatedCounts(seed));
          const shift = ((seed % 7) - 3) / 10;
          valueMedian = round(
            definition.baseline * (1 + shift),
            definition.unit === 'U/L' ? 0 : 1
          );
          isEstimated = true;
        }
        const sampleCount = normal + fluctuation + attention + abnormal;
        const abnormalRate = sampleCount ? abnormal / sampleCount : null;
        const attentionRate = sampleCount ? (attention + abnormal) / sampleCount : null;
        const status: PhysiologyStatus = !sampleCount
          ? 'MISSING'
          : abnormalRate! >= 0.15
            ? 'ABNORMAL'
            : attentionRate! >= 0.25
              ? 'ATTENTION'
              : (fluctuation + attention + abnormal) / sampleCount >= 0.25
                ? 'FLUCTUATION'
                : 'NORMAL';
        const abnormalRateChange =
          abnormalRate === null || previousAbnormalRate === null
            ? null
            : round((abnormalRate - previousAbnormalRate) * 100, 1);
        if (abnormalRate !== null) previousAbnormalRate = abnormalRate;
        return {
          date,
          status,
          median: valueMedian,
          sampleCount,
          normal,
          fluctuation,
          attention,
          abnormal,
          abnormalRateChange,
          isEstimated,
        };
      });
      // 趋势数据：仅保留有中位数的日期，供前端绘制迷你折线图
      const trendPoints = days
        .filter((d) => d.median !== null)
        .map((d) => ({ date: d.date, value: d.median as number, status: d.status }));
      // 摘要：最新值、极值、趋势方向
      const recentValues = trendPoints.slice(-7).map((p) => p.value);
      const latest = trendPoints.at(-1) ?? null;
      const prev = trendPoints.at(-2) ?? null;
      const trendDirection =
        latest && prev
          ? latest.value > prev.value
            ? 'up'
            : latest.value < prev.value
              ? 'down'
              : 'stable'
          : 'stable';
      const actualRows = waveformMeasurements
        .filter((row) => row.code === definition.code && row.quality === 'valid' && row.sessionQuality === 'valid' && !row.isDemo && !row.sessionDemo && !/seed|demo|estimated|synthetic|simulation/i.test(row.source))
        .sort((left, right) => left.date.localeCompare(right.date) || left.measurementId - right.measurementId);
      const latestByDate = new Map<string, Map<number, { athleteId: number; athleteName: string; value: number }>>();
      for (const row of actualRows) {
        const values = latestByDate.get(row.date) || new Map<number, { athleteId: number; athleteName: string; value: number }>();
        values.set(row.athleteId, { athleteId: row.athleteId, athleteName: row.athleteName, value: row.value });
        latestByDate.set(row.date, values);
      }
      const waveformBatches = [...latestByDate.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .slice(-2)
        .map(([date, values]) => {
          const points = [...values.values()].sort((left, right) => left.athleteName.localeCompare(right.athleteName, 'zh-CN'));
          return { date, average: round(points.reduce((sum, point) => sum + point.value, 0) / points.length, 1) ?? 0, values: points };
        });
      const simulatedWaveformBatches = [0, 1].map((batchIndex) => {
        const values = athleteIds.map((athleteId) => {
          const seed = [...`${definition.code}|${athleteId}|${batchIndex}`].reduce((sum, char) => sum + char.charCodeAt(0), 0);
          const shift = ((seed % 9) - 4) / 100;
          const value = round(definition.baseline * (1 + shift + batchIndex * 0.015), definition.unit === 'U/L' ? 0 : 1) ?? definition.baseline;
          return { athleteId, athleteName: athleteNames.get(athleteId) || `运动员${athleteId}`, value };
        }).sort((left, right) => left.athleteName.localeCompare(right.athleteName, 'zh-CN'));
        return {
          date: batchIndex === 0 ? '模拟上次' : '模拟本次',
          average: round(values.reduce((sum, point) => sum + point.value, 0) / Math.max(1, values.length), 1) ?? definition.baseline,
          values,
        };
      });
      const waveform = waveformBatches.length === 2
        ? { previous: waveformBatches[0], current: waveformBatches[1], isSimulated: false }
        : { previous: simulatedWaveformBatches[0], current: simulatedWaveformBatches[1], isSimulated: true };
      return {
        code: definition.code,
        label: definition.label,
        unit: definition.unit,
        direction: definition.direction,
        thresholds: definition.thresholds,
        baseline: definition.baseline,
        days,
        trend: trendPoints,
        waveform,
        summary: {
          latest,
          trendDirection,
          minValue: trendPoints.length ? Math.min(...trendPoints.map((p) => p.value)) : null,
          maxValue: trendPoints.length ? Math.max(...trendPoints.map((p) => p.value)) : null,
          avgValue: recentValues.length
            ? round(recentValues.reduce((s, v) => s + v, 0) / recentValues.length, 1)
            : null,
          dataDays: trendPoints.length,
        },
      };
    }),
  };
}

function readOverviewSessions(input: { athleteIds: number[]; from: string; to: string }) {
  if (!input.athleteIds.length) return [];
  const placeholders = input.athleteIds.map(() => '?').join(',');
  return db
    .prepare(
      `
    SELECT ts.id, ts.project_code AS projectCode, ts.project_status AS projectStatus,
      ts.activity_code AS activityCode, ts.training_category AS trainingCategory, ts.intensity_system AS intensitySystem,
      (SELECT value_num FROM training_session_metrics WHERE training_session_id=ts.id AND metric_code='cadenceRpm') AS cadenceRpm,
      ts.athlete_id AS athleteId, a.name AS athleteName, COALESCE(ts.project_code,a.project) AS project, a.team_id AS teamId, COALESCE(pt.name, '') AS team,
      COALESCE(ao.province, '未设置') AS province, COALESCE(ao.city, '') AS city, COALESCE(ao.county, '') AS county, ts.session_date AS date, ts.session_order AS sessionOrder, COALESCE(ts.start_time, '') AS startTime,
      ts.training_type AS trainingType, ts.structure_type AS structureType,
      ts.intensity_zone AS intensityZone, ts.content, ts.duration_min AS durationMin,
      ts.distance_km AS distanceKm, ts.duration_reported AS durationReported,
      ts.distance_reported AS distanceReported, ts.rpe, ts.srpe, ts.smvl,
      ts.average_heart_rate AS averageHeartRate, ts.max_heart_rate AS maxHeartRate,
      ts.average_power_w AS averagePowerW, ts.stroke_rate_spm AS strokeRateSpm,
      ts.source AS sessionSource, ts.quality AS sessionQuality, ts.is_demo AS sessionDemo,
      dw.morning_pulse AS morningPulse, dw.weight_kg AS weightKg,
      dw.sleep_hours AS sleepHours, dw.fatigue_index AS fatigueIndex,
      COALESCE(dw.status, 'missing') AS status, dw.source AS wellnessSource,
      dw.quality AS wellnessQuality, dw.is_demo AS wellnessDemo, ts.updated_at AS updatedAt
    FROM training_sessions ts
    JOIN athletes a ON a.id = ts.athlete_id
    LEFT JOIN project_teams pt ON pt.id = a.team_id
    LEFT JOIN athlete_origins ao ON ao.athlete_id = a.id
    LEFT JOIN daily_wellness dw ON dw.athlete_id = ts.athlete_id AND dw.wellness_date = ts.session_date
    WHERE ts.athlete_id IN (${placeholders}) AND ts.session_date BETWEEN ? AND ?
      AND (ts.project_code IS NULL OR ts.project_code=a.project)
      AND ts.is_demo = 0
      AND ts.quality NOT IN ('insufficient', 'outlier', 'estimated')
      AND lower(ts.source) NOT LIKE '%demo%'
      AND lower(ts.source) NOT LIKE '%seed%'
      AND lower(ts.source) NOT LIKE '%estimated%'
      AND lower(ts.source) NOT LIKE '%synthetic%'
      AND lower(ts.source) NOT LIKE '%simulation%'
    ORDER BY ts.session_date, ts.session_order, a.name
  `
    )
    .all(...input.athleteIds, input.from, input.to) as SessionRow[];
}

// 团队与专项概览保留最新记录，个人档案按查看截止日取最新的非模拟记录。
function readLatestInjuries(athleteIds: number[], asOf?: string) {
  if (!athleteIds.length) return [];
  const placeholders = athleteIds.map(() => '?').join(',');
  return db
    .prepare(
      `
    SELECT ir.athlete_id AS athleteId, a.name AS athleteName,
      ir.record_type AS recordType, ir.injury_name AS injuryName, ir.body_part AS bodyPart, ir.side, ir.status,
      ir.pain_score AS painScore, ir.onset_date AS onsetDate, ir.review_date AS reviewDate,
      ir.restrictions, ir.created_at AS createdAt,
      CASE WHEN ir.note LIKE '%模拟数据%' THEN 1 ELSE 0 END AS isDemo
    FROM injury_records ir
    JOIN athletes a ON a.id = ir.athlete_id
    WHERE ir.athlete_id IN (${placeholders})
      AND ir.id = (
        SELECT latest.id FROM injury_records latest
        WHERE latest.athlete_id = ir.athlete_id
        ${asOf ? "AND latest.onset_date <= ? AND COALESCE(latest.note, '') NOT LIKE '%模拟数据%'" : ''}
        ORDER BY datetime(latest.created_at) DESC, latest.id DESC LIMIT 1
      )
    ORDER BY ir.pain_score DESC, a.name
  `
    )
    .all(...athleteIds, ...(asOf ? [asOf] : []));
}

function readPendingInjuryFeedback(athleteIds: number[]) {
  if (!athleteIds.length) return [];
  const placeholders = athleteIds.map(() => '?').join(',');
  return db.prepare(`
    SELECT ir.id, ir.athlete_id AS athleteId, a.name AS athleteName,
      ir.record_type AS recordType, ir.injury_name AS injuryName, ir.body_part AS bodyPart,
      ir.side, ir.status, ir.pain_score AS painScore, ir.onset_date AS onsetDate,
      ir.review_date AS reviewDate, ir.restrictions, ir.created_at AS createdAt,
      COALESCE(w.status, 'pending') AS workflowStatus
    FROM injury_records ir
    JOIN athletes a ON a.id = ir.athlete_id
    LEFT JOIN injury_feedback_workflows w ON w.feedback_record_id = ir.id
    WHERE ir.athlete_id IN (${placeholders})
      AND ir.record_type = 'feedback'
      AND COALESCE(ir.note, '') NOT LIKE '%模拟数据%'
      AND COALESCE(w.status, 'pending') = 'pending'
    ORDER BY datetime(ir.created_at) DESC, ir.id DESC
  `).all(...athleteIds);
}

export function buildSpecialTrainingPayload(input: {
  athleteIds: number[];
  teamAthleteIds?: number[];
  rosterAthleteIds?: number[];
  athleteId?: number | null;
  project: string;
  from: string;
  to: string;
  individual: boolean;
}) {
  const teamAthleteIds = input.teamAthleteIds || input.athleteIds;
  const rosterAthleteIds = input.rosterAthleteIds || teamAthleteIds;
  if (!teamAthleteIds.length)
    return {
      training: aggregateSpecialTraining([]),
      teamTraining: aggregateSpecialTraining([]),
      athletes: [] as SpecialTrainingAthlete[],
      selectedAthlete: null,
      specialTestComparison: null,
      injuries: [],
      pendingFeedback: [],
      injuryIndividual: Boolean(input.athleteId) || input.individual,
    };
  const teamSessions = readOverviewSessions({
    athleteIds: teamAthleteIds,
    from: input.from,
    to: input.to,
  }).filter(
    (row) =>
      !row.sessionDemo &&
      !/seed|demo|estimated/i.test(row.sessionSource) &&
      row.sessionQuality !== 'estimated' &&
      row.projectStatus === 'confirmed' && row.projectCode === input.project && trainingLoadCategory(row) === 'special'
  );
  const sessions =
    input.athleteId === null || input.athleteId === undefined
      ? teamSessions
      : teamSessions.filter((session) => session.athleteId === input.athleteId);
  const placeholders = rosterAthleteIds.map(() => '?').join(',');
  const athletes = db
    .prepare(
      `
    SELECT a.id, a.name, COALESCE(NULLIF(pt.name, ''), a.team, '') AS team, COALESCE(a.gender, '') AS gender,
      a.birth_date AS birthDate, a.birth_month AS birthMonth,
      (SELECT bm.weight_kg FROM athlete_body_measurements bm
        WHERE bm.athlete_id = a.id AND bm.measurement_date <= ?
        ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS weightKg
    FROM athletes a
    LEFT JOIN project_teams pt ON pt.id = a.team_id
    WHERE a.id IN (${placeholders}) AND a.active = 1
    ORDER BY team, a.name, a.id
  `
    )
    .all(input.to, ...rosterAthleteIds) as Array<Omit<SpecialTrainingAthlete, 'summary'>>;
  const selectedAthlete =
    input.athleteId === null || input.athleteId === undefined
      ? null
      : athletes.find((athlete) => athlete.id === input.athleteId) || null;
  const testRows = db
    .prepare(
      `
        SELECT str.member_athlete_ids AS memberAthleteIds, ste.test_date AS testDate,
          ste.distance_m AS distanceM, ste.boat_class AS boatClass, str.best_ms AS bestMs
        FROM special_test_events ste
        JOIN special_test_results str ON str.event_id = ste.id
        WHERE ste.test_date BETWEEN ? AND ? AND ste.project IN (?, ?)
      `
    )
    .all(input.from, input.to, input.project, projectLabel(input.project)) as Array<{
    memberAthleteIds: string;
    testDate: string;
    distanceM: number;
    boatClass: string;
    bestMs: number;
  }>;
  const teamIdSet = new Set(teamAthleteIds);
  const testSamples = testRows.flatMap((row) => {
    let memberAthleteIds: number[] = [];
    try {
      memberAthleteIds = JSON.parse(row.memberAthleteIds) as number[];
    } catch {
      return [];
    }
    return memberAthleteIds
      .filter((athleteId) => teamIdSet.has(athleteId))
      .map<SpecialTestSample>((athleteId) => ({
        athleteId,
        testDate: row.testDate,
        distanceM: row.distanceM,
        boatClass: row.boatClass,
        bestMs: row.bestMs,
      }));
  });

  return {
    training: aggregateSpecialTraining(
      input.athleteId === null || input.athleteId === undefined
        ? teamDurationSessions(sessions, input.individual)
        : sessions
    ),
    teamTraining: aggregateSpecialTraining(teamDurationSessions(teamSessions, input.individual)),
    athletes: athletes.map((athlete) => ({
      ...athlete,
      summary: aggregateSpecialTraining(
        teamSessions.filter((session) => session.athleteId === athlete.id)
      ).summary,
    })),
    selectedAthlete,
    specialTestComparison: input.athleteId
      ? buildSpecialTestComparison({ athleteId: input.athleteId, tests: testSamples })
      : null,
    injuries: readLatestInjuries(input.athleteId ? [input.athleteId] : teamAthleteIds),
    injuryIndividual: Boolean(input.athleteId) || input.individual,
  };
}

export function buildOverviewPayload(input: {
  athleteIds: number[];
  from: string;
  to: string;
  project: string;
  individual: boolean;
  period?: 'day' | 'week' | 'month' | null;
}) {
  if (!input.athleteIds.length)
    return {
      records: [],
      trainingVolume: emptyTrainingVolume(),
      trainingAnalytics: emptyTrainingAnalytics(),
      physiologyHeatmap: { metrics: [] },
      intensityDistribution: [] as Array<{ zone: string; durationMin: number; sessionCount: number; percentage: number }>,
      trainingLoadRatio: {
        specialLoad: 0,
        physicalLoad: 0,
        recoveryLoad: 0,
        totalLoad: 0,
        specialPercentage: 0,
        physicalPercentage: 0,
        recoveryPercentage: 0,
      },
      strengthTests: [],
      measurements: [],
      physiologyRecords: [],
      profiles: [],
      injuries: [],
      pendingFeedback: [],
      meta: {
        project: input.project,
        from: input.from,
        to: input.to,
        period: input.period ?? null,
        athleteCount: 0,
        sessionCount: 0,
        wellnessDays: 0,
        testCount: 0,
        coverage: 0,
        containsDemoData: false,
        sources: [],
        scope: input.individual ? 'individual' : 'team',
        generatedAt: new Date().toISOString(),
      },
    };
  const placeholders = input.athleteIds.map(() => '?').join(',');
  const sessions = readOverviewSessions(input);

  const records = sessions.map((row) => ({
    id: row.id,
    athleteId: row.athleteId,
    athleteName: row.athleteName,
    projectCode: row.projectCode,
    projectStatus: row.projectStatus,
    activityCode: row.activityCode,
    trainingCategory: row.trainingCategory,
    intensitySystem: row.intensitySystem,
    cadenceRpm: row.cadenceRpm,
    project: row.project,
    team: row.team,
    region: row.province,
    province: row.province,
    city: row.city,
    county: row.county,
    date: row.date,
    trainingType: row.trainingType,
    structureType: row.structureType,
    intensityZone: row.intensityZone,
    content: row.content,
    durationMin: row.durationMin,
    distanceKm: row.distanceKm,
    durationReported: Boolean(row.durationReported),
    distanceReported: Boolean(row.distanceReported),
    rpe: row.rpe,
    srpe: row.srpe,
    smvl: row.smvl,
    morningPulse: row.morningPulse,
    weightKg: row.weightKg,
    sleepHours: row.sleepHours,
    fatigueIndex: row.fatigueIndex,
    status: row.status,
    coachNote: '',
    trainingBreakdown: trainingSessionBreakdown(row),
    updatedAt: row.updatedAt,
    updatedBy: row.sessionSource,
    dataQuality: row.sessionQuality,
    dataSource: row.sessionSource,
    isDemo: Boolean(row.sessionDemo),
    deviceSummary: {
      averageHeartRate: row.averageHeartRate,
      maxHeartRate: row.maxHeartRate,
      averagePowerW: row.averagePowerW,
      strokeRateSpm: row.strokeRateSpm,
    },
  }));
  const actualSessions = sessions.filter((row) => !row.sessionDemo);
  const intensityRows = actualSessions.filter(row => row.projectStatus === 'confirmed' && row.projectCode === input.project && row.intensityZone && Boolean(row.durationReported));
  const intensityTotalDuration = intensityRows
    .reduce((sum, row) => sum + row.durationMin, 0);
  const intensityLabel = (row: SessionRow) => row.intensityZone;
  const intensityDistribution = [...new Set(intensityRows.map(intensityLabel))].map((zone) => {
    const rows = intensityRows.filter(row => intensityLabel(row) === zone);
    const durationMin = rows.reduce((sum, row) => sum + row.durationMin, 0);
    return {
      zone,
      durationMin: round(durationMin, 1),
      sessionCount: rows.length,
      percentage: intensityTotalDuration
        ? round((durationMin / intensityTotalDuration) * 100, 2)
        : 0,
    };
  });
  const trainingVolume = aggregateTrainingVolume(sessions, input.individual);
  const trainingAnalytics = aggregateTrainingAnalytics(sessions, input.individual);
  const physiologyHeatmap = buildPhysiologyHeatmap(input.athleteIds, input.from, input.to);
  const trainingLoads = teamDurationSessions(actualSessions, input.individual).reduce(
    (totals, row) => {
      const load = row.durationReported && row.rpe != null ? row.srpe : null;
      const category = trainingLoadCategory(row);
      if (category && load != null && Number.isFinite(load) && load >= 0) totals[category] += load;
      return totals;
    },
    { special: 0, physical: 0, recovery: 0 }
  );
  const trainingLoadTotal = trainingLoads.special + trainingLoads.physical + trainingLoads.recovery;
  const trainingLoadRatio = {
    specialLoad: round(trainingLoads.special, 1),
    physicalLoad: round(trainingLoads.physical, 1),
    recoveryLoad: round(trainingLoads.recovery, 1),
    totalLoad: round(trainingLoadTotal, 1),
    specialPercentage: trainingLoadTotal
      ? round((trainingLoads.special / trainingLoadTotal) * 100, 2)
      : 0,
    physicalPercentage: trainingLoadTotal
      ? round((trainingLoads.physical / trainingLoadTotal) * 100, 2)
      : 0,
    recoveryPercentage: trainingLoadTotal
      ? round((trainingLoads.recovery / trainingLoadTotal) * 100, 2)
      : 0,
  };

  const profileRows = db
    .prepare(
      `
    SELECT a.id AS athleteId, a.name AS athleteName, a.project, COALESCE(pt.name, '') AS team, a.gender,
      COALESCE(ap.position, '') AS athletePosition,
      COALESCE(ap.best_result, '') AS bestResult,
      COALESCE(ap.technical_level, '') AS technicalLevel,
      COALESCE(ap.current_event, '') AS currentEvent,
      COALESCE(ap.origin_unit, '') AS originUnit,
      COALESCE(ao.province, '未设置') AS province,
      COALESCE(ao.city, '') AS city,
      COALESCE(ao.county, '') AS county,
      COALESCE(ao.source, 'missing') AS originSource,
      COALESCE(ao.is_demo, 0) AS originIsDemo,
      a.birth_date AS birthDate,
      a.birth_month AS birthMonth,
      COALESCE(ap.start_sport_date, '') AS startSportDate,
      ap.training_start_year AS trainingStartYear
    FROM athletes a
    LEFT JOIN project_teams pt ON pt.id = a.team_id
    LEFT JOIN athlete_profiles ap ON ap.athlete_id = a.id
    LEFT JOIN athlete_origins ao ON ao.athlete_id = a.id
    WHERE a.id IN (${placeholders}) AND a.active = 1
    ORDER BY pt.name, a.name
  `
    )
    .all(...input.athleteIds) as ProfileRow[];
  const bodyRows = db
    .prepare(
      `
    SELECT athlete_id AS athleteId, measurement_date AS measurementDate,
      height_cm AS heightCm, weight_kg AS weightKg, body_fat_pct AS bodyFatPct,
      skeletal_muscle_kg AS skeletalMuscleKg, muscle_mass_kg AS muscleMassKg,
      upper_limb_muscle_kg AS upperLimbMuscleKg, lower_limb_muscle_kg AS lowerLimbMuscleKg,
      trunk_muscle_kg AS trunkMuscleKg, subcutaneous_fat_mm AS subcutaneousFatMm,
      triceps_skinfold_mm AS tricepsSkinfoldMm, abdominal_skinfold_mm AS abdominalSkinfoldMm,
      thigh_skinfold_mm AS thighSkinfoldMm, calf_skinfold_mm AS calfSkinfoldMm,
      visceral_fat_level AS visceralFatLevel, basal_metabolism_kcal AS basalMetabolismKcal,
      total_body_water_kg AS totalBodyWaterKg, ecw_tbw_ratio AS ecwTbwRatio,
      phase_angle_deg AS phaseAngleDeg, visceral_fat_area_cm2 AS visceralFatAreaCm2,
      left_arm_lean_kg AS leftArmLeanKg, right_arm_lean_kg AS rightArmLeanKg,
      trunk_lean_kg AS trunkLeanKg, left_leg_lean_kg AS leftLegLeanKg,
      right_leg_lean_kg AS rightLegLeanKg,
      note,
      source, quality, is_demo AS isDemo
    FROM athlete_body_measurements
    WHERE athlete_id IN (${placeholders}) AND measurement_date <= ?
    ORDER BY athlete_id, measurement_date DESC, id DESC
  `
    )
    .all(...input.athleteIds, input.to) as BodyRow[];
  const competitiveRows = db
    .prepare(
      `
    SELECT athlete_id AS athleteId, assessment_date AS assessmentDate,
      overall_score AS competitiveScore, state_level AS competitiveLevel,
      endurance_score AS endurance, power_score AS power, technique_score AS technique,
      load_adaptation_score AS loadAdaptation, recovery_score AS recovery,
      competition_score AS competition, source, is_demo AS isDemo
    FROM competitive_state_assessments
    WHERE athlete_id IN (${placeholders}) AND assessment_date <= ?
    ORDER BY athlete_id, assessment_date DESC, id DESC
  `
    )
    .all(...input.athleteIds, input.to) as CompetitiveRow[];
  const profiles = profileRows.map((profile) => {
    const bodyHistory = bodyRows.filter((row) => row.athleteId === profile.athleteId);
    const stateHistory = competitiveRows.filter((row) => row.athleteId === profile.athleteId);
    const body = bodyHistory[0];
    const height = bodyHistory.find((row) => row.heightCm !== null && row.heightCm > 0);
    const [weight, previousWeight] = bodyHistory.filter(
      (row) => row.weightKg !== null && row.weightKg > 0
    );
    const state = stateHistory[0];
    const officialMeasurements = input.individual
      ? bodyHistory.filter(isOfficialBodyMeasurement)
      : [];
    const latestMeasured = (key: 'heightCm' | 'weightKg') => {
      for (const row of officialMeasurements) {
        const value = row[key];
        if (value !== null && Number.isFinite(value) && value > 0)
          return { date: row.measurementDate, value };
      }
      return null;
    };
    return {
      ...profile,
      age: ageAtBirthMonth(profile.birthDate || profile.birthMonth, input.to),
      startSportDate: profile.startSportDate || null,
      trainingStartMonth: resolveTrainingStartMonth(profile.startSportDate, profile.trainingStartYear),
      bodyMeasurementDate: body?.measurementDate || null,
      ...(input.individual && {
        recordedAnthropometrics: {
          height: latestMeasured('heightCm'),
          weight: latestMeasured('weightKg'),
        },
      }),
      heightMeasurementDate: height?.measurementDate ?? null,
      heightCm: height?.heightCm ?? null,
      weightKg: weight?.weightKg ?? null,
      previousWeightKg: previousWeight?.weightKg ?? null,
      bodyFatPct: body?.bodyFatPct ?? null,
      skeletalMuscleKg: body?.skeletalMuscleKg ?? null,
      muscleMassKg: body?.muscleMassKg ?? null,
      upperLimbMuscleKg: body?.upperLimbMuscleKg ?? null,
      lowerLimbMuscleKg: body?.lowerLimbMuscleKg ?? null,
      trunkMuscleKg: body?.trunkMuscleKg ?? null,
      subcutaneousFatMm: body?.subcutaneousFatMm ?? null,
      tricepsSkinfoldMm: body?.tricepsSkinfoldMm ?? null,
      abdominalSkinfoldMm: body?.abdominalSkinfoldMm ?? null,
      thighSkinfoldMm: body?.thighSkinfoldMm ?? null,
      calfSkinfoldMm: body?.calfSkinfoldMm ?? null,
      visceralFatLevel: body?.visceralFatLevel ?? null,
      basalMetabolismKcal: body?.basalMetabolismKcal ?? null,
      totalBodyWaterKg: body?.totalBodyWaterKg ?? null,
      ecwTbwRatio: body?.ecwTbwRatio ?? null,
      phaseAngleDeg: body?.phaseAngleDeg ?? null,
      visceralFatAreaCm2: body?.visceralFatAreaCm2 ?? null,
      leftArmLeanKg: body?.leftArmLeanKg ?? null,
      rightArmLeanKg: body?.rightArmLeanKg ?? null,
      trunkLeanKg: body?.trunkLeanKg ?? null,
      leftLegLeanKg: body?.leftLegLeanKg ?? null,
      rightLegLeanKg: body?.rightLegLeanKg ?? null,
      bodyMeasurementNote: body?.note || '',
      bodyCompositionHistory: (input.individual ? officialMeasurements : bodyHistory)
        .slice(0, input.individual ? 24 : 8)
        .map((row) => ({
          measurementDate: row.measurementDate,
          heightCm: row.heightCm,
          weightKg: row.weightKg,
          bodyFatPct: row.bodyFatPct,
          skeletalMuscleKg: row.skeletalMuscleKg,
          muscleMassKg: row.muscleMassKg,
          upperLimbMuscleKg: row.upperLimbMuscleKg,
          lowerLimbMuscleKg: row.lowerLimbMuscleKg,
          trunkMuscleKg: row.trunkMuscleKg,
          subcutaneousFatMm: row.subcutaneousFatMm,
          tricepsSkinfoldMm: row.tricepsSkinfoldMm,
          abdominalSkinfoldMm: row.abdominalSkinfoldMm,
          thighSkinfoldMm: row.thighSkinfoldMm,
          calfSkinfoldMm: row.calfSkinfoldMm,
          visceralFatLevel: row.visceralFatLevel,
          basalMetabolismKcal: row.basalMetabolismKcal,
          totalBodyWaterKg: row.totalBodyWaterKg,
          ecwTbwRatio: row.ecwTbwRatio,
          phaseAngleDeg: row.phaseAngleDeg,
          visceralFatAreaCm2: row.visceralFatAreaCm2,
          leftArmLeanKg: row.leftArmLeanKg,
          rightArmLeanKg: row.rightArmLeanKg,
          trunkLeanKg: row.trunkLeanKg,
          leftLegLeanKg: row.leftLegLeanKg,
          rightLegLeanKg: row.rightLegLeanKg,
          note: row.note || '',
        })),
      competitiveAssessmentDate: state?.assessmentDate || null,
      technicalLevel: profile.technicalLevel || null,
      currentEvent: profile.currentEvent || null,
      competitiveScore: state?.competitiveScore ?? null,
      previousCompetitiveScore: stateHistory[1]?.competitiveScore ?? null,
      competitiveLevel: state?.competitiveLevel || null,
      competitiveDimensions: {
        endurance: state?.endurance ?? null,
        power: state?.power ?? null,
        technique: state?.technique ?? null,
        loadAdaptation: state?.loadAdaptation ?? null,
        recovery: state?.recovery ?? null,
        competition: state?.competition ?? null,
      },
      originSource: profile.originSource,
      originIsDemo: Boolean(profile.originIsDemo),
      source: [...new Set([body?.source, state?.source].filter(Boolean))].join('、'),
      isDemo: Boolean(profile.originIsDemo || body?.isDemo || height?.isDemo || weight?.isDemo || previousWeight?.isDemo || state?.isDemo),
    };
  });

  const injuries = readLatestInjuries(input.athleteIds, input.individual ? input.to : undefined);
  const pendingFeedback = readPendingInjuryFeedback(input.athleteIds);

  const measurementRows = db
    .prepare(
      `
    SELECT ts.id AS sessionId, ts.athlete_id AS athleteId, ts.test_date AS testDate,
      ts.test_type AS testType, ts.source AS testSource, ts.is_demo AS testDemo, ts.quality AS testQuality,
      ts.protocol_code AS testProtocol, ts.protocol_version AS protocolVersion, ts.context_key AS contextKey, tm.side, tm.id AS measurementId,
      tm.metric_code AS code, md.label, md.domain, tm.value_num AS value,
      tm.target_value AS target, tm.unit, tm.quality, tm.source, tm.is_demo AS isDemo
    FROM test_sessions ts
    JOIN test_measurements tm ON tm.test_session_id = ts.id
    JOIN metric_definitions md ON md.code = tm.metric_code
    WHERE ts.athlete_id IN (${placeholders})
      AND ts.project_status='confirmed' AND ts.project_code=(SELECT project FROM athletes WHERE id=ts.athlete_id)
      AND ts.is_demo=0 AND tm.is_demo=0 AND ts.quality IN ('valid','partial') AND tm.quality IN ('valid','partial')
      AND lower(ts.source) NOT LIKE '%synthetic%' AND lower(ts.source) NOT LIKE '%simulation%'
      AND lower(tm.source) NOT LIKE '%synthetic%' AND lower(tm.source) NOT LIKE '%simulation%'
      AND lower(ts.source) NOT LIKE '%seed%' AND lower(tm.source) NOT LIKE '%seed%'
      AND lower(ts.source) NOT LIKE '%estimated%' AND lower(tm.source) NOT LIKE '%estimated%'
      AND lower(ts.source) NOT LIKE '%demo%' AND lower(tm.source) NOT LIKE '%demo%'
      AND (ts.test_type <> 'FMS测试' OR NOT EXISTS (
        SELECT 1 FROM test_sessions newer
        WHERE newer.athlete_id=ts.athlete_id AND newer.project_code=ts.project_code
          AND newer.test_type=ts.test_type AND newer.project_status='confirmed'
          AND newer.is_demo=0 AND newer.quality IN ('valid','partial')
          AND (newer.test_date>ts.test_date OR (newer.test_date=ts.test_date AND newer.id>ts.id))
          AND EXISTS (SELECT 1 FROM fms_import_observations raw WHERE raw.test_session_id=newer.id)
      ))
    ORDER BY ts.test_date DESC, ts.id DESC, tm.metric_code
  `
    )
    .all(...input.athleteIds) as MeasurementRow[];

  const contextOf = (row: MeasurementRow) => JSON.stringify([row.testType, row.testProtocol, row.protocolVersion, row.contextKey, row.side]);
  const testGroups = [...new Set(measurementRows.map(row => JSON.stringify([row.testDate, contextOf(row)])))].slice(0, 2);
  const strengthTests = testGroups.map((key, index) => {
    const [testDate, context] = JSON.parse(key) as [string, string];
    const rows = measurementRows.filter(
      (row) => row.testDate === testDate && contextOf(row) === context && !row.code.includes('_')
    );
    const codes = [...new Set(rows.map((row) => row.code))];
    const metrics = Object.fromEntries(
      codes.flatMap((code) => {
        const value = average(rows.filter((row) => row.code === code).map((row) => row.value));
        return value === null ? [] : [[code, round(value, 2)]];
      })
    );
    const targets = Object.fromEntries(
      codes.flatMap((code) => {
        const value = average(rows.filter((row) => row.code === code).map((row) => row.target));
        return value === null ? [] : [[code, round(value, 2)]];
      })
    );
    return {
      id: input.individual ? rows[0]?.sessionId || -(index + 1) : -(index + 1),
      athleteId: input.individual ? input.athleteIds[0] : 0,
      testDate,
      protocol: rows[0]?.testProtocol ?? '',
      protocolVersion: rows[0]?.protocolVersion ?? '',
      contextKey: rows[0]?.contextKey ?? '',
      metrics,
      targets,
      notes: input.individual ? '专业综合评估' : `${input.project}项目组均值`,
      updatedAt: `${testDate} 12:00:00`,
      updatedBy: '测试数据汇总',
    };
  });

  const codes = [...new Set(measurementRows.map((row) => row.code))];
  const measurements = codes.map((code) => {
    const allCodeRows = measurementRows.filter((row) => row.code === code);
    const latest = allCodeRows[0];
    const codeRows = allCodeRows.filter(row => contextOf(row) === contextOf(latest) && row.unit === latest.unit);
    const latestDate = codeRows[0]?.testDate;
    const previousDate = codeRows.find((row) => row.testDate !== latestDate)?.testDate;
    const rows = codeRows.filter((row) => row.testDate === latestDate);
    const previous = latest.testProtocol && latest.protocolVersion ? codeRows.filter((row) => row.testDate === previousDate) : [];
    const value = average(rows.map((row) => row.value));
    const previousValue = average(previous.map((row) => row.value));
    return {
      code,
      label: rows[0].label,
      domain: rows[0].domain,
      value: round(value, 2),
      target: round(average(rows.map((row) => row.target)), 2),
      previous: round(previousValue, 2),
      changePct:
        value !== null && previousValue !== null && previousValue !== 0
          ? round(((value - previousValue) / previousValue) * 100, 1)
          : null,
      unit: rows[0].unit,
      quality: rows.some((row) => row.quality !== 'valid') ? 'partial' : 'valid',
      source: [...new Set(rows.map((row) => row.source))].join('、'),
      sampleCount: rows.length,
      isDemo: rows.every((row) => Boolean(row.isDemo)),
    };
  });

  const wellnessCells = sessions.flatMap((row) => [
    row.sleepHours,
    row.morningPulse,
    row.weightKg,
    row.fatigueIndex,
  ]);
  const availableCells = wellnessCells.filter(
    (value) => typeof value === 'number' && Number.isFinite(value)
  ).length;
  const sources = [
    ...new Set(
      [
        ...sessions.flatMap((row) => [row.sessionSource, row.wellnessSource]),
        ...profileRows.map((row) => row.originSource),
        ...bodyRows.map((row) => row.source),
        ...competitiveRows.map((row) => row.source),
      ].filter(Boolean) as string[]
    ),
  ];
  const wellnessDays = db
    .prepare(
      `
    SELECT COUNT(*) AS count FROM daily_wellness
    WHERE athlete_id IN (${placeholders}) AND wellness_date BETWEEN ? AND ?
  `
    )
    .get(...input.athleteIds, input.from, input.to) as { count: number };
  // 同队同日同测试类型的测试时长会为每名参与者各存一条；团队汇总时只取一份，
  // 避免把同一批测试按参与人数重复累计。不同测试类型仍会分别累加到当天测试时长。
  const testSummary = db
    .prepare(
      `
    SELECT SUM(duration_min) AS totalDurationMin, COUNT(*) AS count
    FROM (
      SELECT test_date, test_type, MAX(duration_min) AS duration_min
      FROM test_sessions
      WHERE athlete_id IN (${placeholders})
        AND test_date BETWEEN ? AND ?
        AND is_demo = 0
        AND project_status='confirmed' AND project_code=(SELECT project FROM athletes WHERE id=test_sessions.athlete_id)
        AND quality IN ('valid','partial')
        AND lower(source) NOT LIKE '%synthetic%' AND lower(source) NOT LIKE '%simulation%'
        AND lower(source) NOT LIKE '%demo%' AND lower(source) NOT LIKE '%seed%' AND lower(source) NOT LIKE '%estimated%'
        AND duration_min IS NOT NULL
      GROUP BY test_date, test_type, protocol_code, protocol_version, context_key, attempt_order
    )
  `
    )
    .get(...input.athleteIds, input.from, input.to) as {
    totalDurationMin: number | null;
    count: number;
  };
  trainingAnalytics.summary.testDurationMin =
    testSummary.totalDurationMin === null ? null : round(Number(testSummary.totalDurationMin), 1);

  return {
    records,
    trainingVolume,
    trainingAnalytics,
    physiologyHeatmap,
    intensityDistribution,
    trainingLoadRatio,
    strengthTests,
    measurements,
    physiologyRecords: input.individual ? selectProfilePhysiologyRecords(measurementRows, input.from, input.to) : [],
    profiles,
    injuries,
    pendingFeedback,
    meta: {
      project: input.project,
      from: input.from,
      to: input.to,
      period: input.period ?? null,
      athleteCount: input.athleteIds.length,
      sessionCount: sessions.length,
      wellnessDays: wellnessDays.count,
      testCount: testSummary.count,
      coverage: wellnessCells.length ? round((availableCells / wellnessCells.length) * 100, 1) : 0,
      containsDemoData:
        sessions.some((row) => Boolean(row.sessionDemo)) ||
        measurementRows.some((row) => Boolean(row.isDemo)) ||
        profiles.some((profile) => profile.isDemo),
      sources,
      scope: input.individual ? 'individual' : 'team',
      generatedAt: new Date().toISOString(),
    },
  };
}
