import type { TestMeasurementSide, TestTrialMode } from './test-template.js';
export type CustomTestTrend = {
  metrics: Array<{ code: string; label: string; unit: string; protocol: string; version: number; projectName?: string; seriesKey?: string; side?: TestMeasurementSide; trialMode?: TestTrialMode; displayPrecision?: number }>;
  metricCode: string | null;
  points: Array<{ date: string; value: number }>;
  rawPoints?: Array<{ date: string; value: number; attempt: number }>;
};
