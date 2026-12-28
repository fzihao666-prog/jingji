// 外部阅览账号仅能访问逐项确认的接口，新增业务接口默认不可见。
const observerReads = new Set([
  '/api/me',
  '/api/auth/login-phone',
  '/api/teams',
  '/api/observer/teams',
  '/api/athletes',
  '/api/preferences/current-project',
  '/api/overview',
  '/api/overview/teams',
  '/api/records',
  '/api/special-tests',
  '/api/special-tests/erg',
  '/api/strength-tests',
  '/api/strength-training/results',
  '/api/strength-day-summary',
  '/api/strength/daily-srpe',
  '/api/special-training/overview',
  '/api/team-plans',
  '/api/training-plans',
  '/api/training-plans/catalog',
  '/api/projects/rules',
  '/api/analysis/model',
  '/api/analysis/summary',
  '/api/physical-champion',
  '/api/special-champion-models',
  '/api/special-champion-models/ergometer',
  '/api/enode/data',
  '/api/team-training-stats',
  '/api/coach/plan-execution',
]);
const teamPlanChecksRead = /^\/api\/team-plans\/[1-9]\d*\/checks$/;
const athleteRead =
  /^\/api\/athletes\/[1-9]\d*\/(?:overview|training-sessions|strength-day-statuses|strength-day-plan|body-composition|photo|wellness-trends|aerobic-endurance|profile-comparison|radar-models|ability-models|champion-model|reports(?:\/[a-f0-9-]{36})?)$/;

export function observerRequestAllowed(method: string, path: string) {
  if (method === 'POST' && [
    '/api/auth/logout', '/api/auth/change-password', '/api/auth/sms/send', '/api/auth/login-phone',
  ].includes(path))
    return true;
  if (method === 'DELETE' && path === '/api/auth/login-phone') return true;
  if (method === 'PUT' && path === '/api/preferences/current-project') return true;
  return (
    method === 'GET' &&
    (observerReads.has(path) || athleteRead.test(path) || teamPlanChecksRead.test(path))
  );
}

// 已有聚合接口和历史快照也必须经过同一字段边界，避免嵌套数据泄露。
const privateFields = new Set([
  'identityNumber',
  'identity_number',
  'emergency_contact',
  'emergency_phone',
  'family',
  'familyMembers',
  'medicalRecords',
  'identityNo',
  'idCard',
  'address',
  'province',
  'city',
  'county',
  'region',
  'ethnicity',
  'native_place',
  'phone',
  'emergencyContact',
  'emergencyPhone',
  'education',
  'homeAddress',
  'home_address',
  'nativePlace',
  'originPlace',
  'originUnit',
  'originCoach',
  'bloodType',
  'healthStatus',
  'health_status',
  'injuries',
  'injuryRecords',
  'injuryStatus',
  'injuryDistribution',
  'injurySummary',
  'medical',
  'diagnosis',
  'treatment',
  'painScore',
  'provinceDistribution',
  'originDistribution',
  'notes',
  'note',
  'bodyMeasurementNote',
  'coachNote',
  'aiMetadata',
  'internalNotes',
  'passwordHash',
  'password_hash',
  'sourceFilename',
  'modelUsed',
  'importedAt',
  'importBatchId',
  'confidence',
  'filename',
  'sourceRow',
]);

const observerAthleteFields = new Set([
  'id',
  'name',
  'project',
  'teamId',
  'team',
  'gender',
  'technicalLevel',
  'athletePosition',
  'bestResult',
  'athleteStatus',
  'currentEvent',
  'trainingPhase',
  'specialties',
  'coaches',
  'headCoaches',
  'coachUsers',
  'photoUrl',
  'birthDate',
  'startSportDate',
  'trainingStartMonth',
  'trainingVenue',
  'campPeriod',
  'heightCm',
  'weightKg',
  'bodyFatPct',
  'skeletalMuscleKg',
  'muscleMassKg',
  'upperLimbMuscleKg',
  'lowerLimbMuscleKg',
  'trunkMuscleKg',
  'subcutaneousFatMm',
  'tricepsSkinfoldMm',
  'abdominalSkinfoldMm',
  'thighSkinfoldMm',
  'calfSkinfoldMm',
  'visceralFatLevel',
  'basalMetabolismKcal',
  'totalBodyWaterKg',
  'ecwTbwRatio',
  'phaseAngleDeg',
  'visceralFatAreaCm2',
  'leftArmLeanKg',
  'rightArmLeanKg',
  'trunkLeanKg',
  'leftLegLeanKg',
  'rightLegLeanKg',
  'bodyMeasurementDate',
]);

const trainingPlanReads = new Set([
  '/api/team-plans',
  '/api/training-plans',
  '/api/training-plans/catalog',
]);

export function observerResponse(value: unknown, path = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => observerResponse(item, path));
  if (!value || typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (path === '/api/athletes' && key === 'athletes' && Array.isArray(item)) {
      result[key] = item.map((athlete) => {
        if (!athlete || typeof athlete !== 'object') return athlete;
        return Object.fromEntries(
          Object.entries(athlete).filter(([field]) => observerAthleteFields.has(field))
        );
      });
    } else if (key === 'context' && item && typeof item === 'object' && !Array.isArray(item)) {
      result[key] = Object.fromEntries(
        Object.entries(item).filter(([field]) =>
          ['workoutStart', 'workoutEnd', 'exercises'].includes(field)
        )
      );
    } else if (key === 'commentary') {
      result[key] = { highlights: [], concerns: [], suggestions: [] };
    } else if (
      !privateFields.has(key) ||
      (trainingPlanReads.has(path) && (key === 'notes' || key === 'note'))
    ) {
      result[key] = observerResponse(item, path);
    }
  }
  return result;
}
