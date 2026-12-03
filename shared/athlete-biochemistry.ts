import { z } from 'zod';

export const biochemistryMetrics = [
  ['testosterone', '睾酮', 'nmol/L'],
  ['cortisol', '皮质醇', 'nmol/L'],
  ['urea', '血尿素', 'mmol/L'],
  ['hemoglobin', '血红蛋白', 'g/L'],
  ['ck', '肌酸激酶（CK）', 'U/L'],
] as const;

const value = z.number().finite().nonnegative().nullable();
export const biochemistryRecordSchema = z.object({
  date: z.iso.date(),
  testosterone: value,
  cortisol: value,
  urea: value,
  hemoglobin: value,
  ck: value,
  note: z.string().trim().max(500),
}).refine((record) => biochemistryMetrics.some(([key]) => record[key] !== null));

export type BiochemistryInput = z.infer<typeof biochemistryRecordSchema>;
export type BiochemistryRecord = BiochemistryInput & { id: number; imported?: boolean };

export const referenceUnits = { urea: ['mmol/L'], ck: ['U/L', 'µkat/L'] } as const;
export type ReferenceMetric = keyof typeof referenceUnits;
export const biochemistryReferenceSchema = z.object({
  metric: z.enum(['urea', 'ck']),
  lower: value,
  upper: value,
  unit: z.string(),
  institution: z.string().trim().min(1).max(120),
  population: z.string().trim().min(1).max(120),
}).refine(({ metric, unit, lower, upper }) =>
  (referenceUnits[metric] as readonly string[]).includes(unit) &&
  (lower !== null || upper !== null) &&
  (lower === null || upper === null || lower <= upper) &&
  (unit !== 'µkat/L' || [lower, upper].every((bound) => bound === null || Number.isFinite(bound * 60)))
);
export type BiochemistryReference = z.infer<typeof biochemistryReferenceSchema>;
export type BiochemistryHistory = {
  records: BiochemistryRecord[];
  references: BiochemistryReference[];
};

export function testosteroneCortisolRatio(testosterone: number | null, cortisol: number | null) {
  if (testosterone === null || cortisol === null || cortisol <= 0) return null;
  // 两项均为 nmol/L，直接相除得到无量纲比值。
  const ratio = testosterone / cortisol;
  return Number.isFinite(ratio) ? ratio : null;
}
