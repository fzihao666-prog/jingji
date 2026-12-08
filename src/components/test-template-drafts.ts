import { z } from 'zod';
import { TEST_TEMPLATE_MAX_FIELDS, type TestTemplateField } from '../../shared/test-template';

const fieldsSchema = z
  .array(
    z.object({
      code: z.string().min(1).max(96),
      projectId: z.string().min(1).max(160).optional(),
    })
  )
  .max(TEST_TEMPLATE_MAX_FIELDS);

const storageKey = (ownerId: number, project: string, teamId: number) =>
  JSON.stringify(['jingji:test-template-columns', ownerId, project, teamId]);

export function readTestTemplateColumns(
  ownerId: number,
  project: string,
  teamId: number
): TestTemplateField[] {
  try {
    const current = sessionStorage.getItem(storageKey(ownerId, project, teamId));
    if (current !== null) return fieldsSchema.safeParse(JSON.parse(current)).data ?? [];
    const previousKey = JSON.stringify(['jingji:test-template-drafts', ownerId, project, teamId]);
    const previous = z
      .object({
        selection: z.string(),
        drafts: z.record(z.string(), z.object({ fields: fieldsSchema })),
      })
      .safeParse(JSON.parse(sessionStorage.getItem(previousKey) ?? 'null'));
    if (previous.success) return previous.data.drafts[previous.data.selection]?.fields ?? [];
  } catch {
    // 存储不可用时在当前面板内编辑。
  }
  return [];
}

export function storeTestTemplateColumns(
  ownerId: number,
  project: string,
  teamId: number,
  fields: TestTemplateField[]
) {
  try {
    sessionStorage.setItem(storageKey(ownerId, project, teamId), JSON.stringify(fields));
  } catch {
    // 存储不可用时保留内存中的列。
  }
}
