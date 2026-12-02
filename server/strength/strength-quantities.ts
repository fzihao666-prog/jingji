import {
  convertMeasurementUnit,
  parseMeasurementNumber,
} from '../../shared/measurement-normalization.ts';

export type SourceQuantity = { value: string; unit: string };

/** 单位来自列契约或识别出的原文。保留原数，仅在服务端换算一次。 */
export function normalizeStrengthQuantity(
  fields: Array<{ raw: unknown; unit: string }>,
  standardUnit: string,
  label: string,
  errors: string[]
) {
  const present = fields.filter(({ raw }) => raw != null && String(raw).trim() !== '');
  if (present.length === 0) return { value: null, source: null };
  const { raw, unit } = present[0];
  const source = { value: String(raw), unit };
  if (present.length > 1) {
    errors.push(`${label}出现多个来源值，请保留一个`);
    return { value: null, source };
  }
  const number = parseMeasurementNumber(raw);
  const value = number === null ? null : convertMeasurementUnit(number, unit, standardUnit);
  if (value === null) errors.push(`${label}“${source.value} ${unit}”无法解析为${standardUnit}`);
  return { value, source };
}
