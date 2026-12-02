type PeriodRecord = {
  id: number;
  durationMin: number;
  durationReported?: boolean;
  distanceKm: number;
  distanceReported?: boolean;
  srpe: number | null;
  rpe: number | null;
  status: string;
};

/** 公共档案只汇总已填报事实，不选择任何项目的专业评价模型。 */
export function trainingPeriodSummary(records: PeriodRecord[]) {
  const sessions = new Map(records.map((row) => [row.id, row]));
  let totalDurationMin = 0;
  let totalSrpe = 0;
  let durationSampleCount = 0;
  let loadSampleCount = 0;
  for (const row of sessions.values()) {
    if (!row.durationReported || !Number.isFinite(row.durationMin) || row.durationMin < 0) continue;
    totalDurationMin += row.durationMin;
    durationSampleCount += 1;
    if (
      row.rpe !== null &&
      Number.isFinite(row.rpe) &&
      row.srpe !== null &&
      Number.isFinite(row.srpe) &&
      row.srpe >= 0
    ) {
      totalSrpe += row.srpe;
      loadSampleCount += 1;
    }
  }
  return {
    sessions: sessions.size || null,
    totalDurationMin: durationSampleCount ? totalDurationMin : null,
    totalSrpe: loadSampleCount ? totalSrpe : null,
    durationSampleCount,
    loadSampleCount,
  };
}
