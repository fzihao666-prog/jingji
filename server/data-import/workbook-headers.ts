import { testWorkbookHeaderKey } from '../../shared/test-template.ts';

export type WorkbookHeaderTemplate = { name: string; headers: readonly string[] };

export const workbookHeaderKey = testWorkbookHeaderKey;

/** 返回原始列位置，重排列后仍按原文件坐标校验和报告问题。 */
export function workbookHeaderColumns(
  row: readonly unknown[], expected: readonly string[], sheet: string,
  key: (value: unknown) => string = workbookHeaderKey,
  requiredCount = expected.length,
) {
  const columns = new Map<string, number>();
  for (const [index, value] of row.entries()) {
    const label = key(value);
    if (!label) continue;
    if (columns.has(label)) throw new Error(`「${sheet}」表头重复：${String(value)}。`);
    columns.set(label, index);
  }
  const missing = expected.slice(0, requiredCount).filter(label => !columns.has(key(label)));
  const known = new Set(expected.map(key));
  const extra = [...columns.keys()].filter(label => !known.has(label));
  if (missing.length || extra.length)
    throw new Error(`「${sheet}」表头不匹配。${missing.length ? `缺少：${missing.join('、')}。` : ''}${extra.length ? `未知列：${extra.join('、')}。` : ''}`);
  return expected.map(label => columns.get(key(label)) ?? -1);
}

/** 完整表头优先；候选类型不唯一时，只有匹配的表名可以消歧。 */
export function recognizeWorkbookHeaders(
  rows: readonly (readonly unknown[])[], sheet: string, templates: readonly WorkbookHeaderTemplate[],
  key: (value: unknown) => string = workbookHeaderKey,
) {
  const candidates = new Map<string, { name: string; rowIndex: number }>();
  for (const [rowIndex, row] of rows.slice(0, 12).entries()) {
    const labels = new Set(row.map(key).filter(Boolean));
    for (const template of templates) {
      const expected = new Set(template.headers.map(key));
      if (labels.size !== expected.size || ![...expected].every(label => labels.has(label))) continue;
      workbookHeaderColumns(row, template.headers, sheet, key);
      candidates.set(template.name, { name: template.name, rowIndex });
    }
  }
  if (candidates.size > 1) {
    const named = candidates.get(sheet);
    if (named) return named;
    throw new Error(`「${sheet}」表头匹配多个模板：${[...candidates.keys()].join('、')}，无法唯一识别，请使用对应模板表名区分。`);
  }
  return candidates.values().next().value;
}
