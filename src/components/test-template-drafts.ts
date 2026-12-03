import { z } from 'zod';
import { testTemplateFieldKey, type TestTemplateField } from '../../shared/test-template';

const draftSchema = z.object({
  name: z.string(),
  fields: z.array(z.object({ code: z.string(), projectId: z.string().optional() })),
  baseline: z.string(),
  metrics: z.record(z.string(), z.object({ label: z.string(), definition: z.string() })),
});

const sessionSchema = z.object({ selection: z.string(), drafts: z.record(z.string(), draftSchema) });
export type TestTemplateDraft = z.infer<typeof draftSchema>;
type TemplateSession = z.infer<typeof sessionSchema>;

export function testTemplateDraftKey(ownerId: number, project: string, teamId: number) {
  return JSON.stringify(['jingji:test-template-drafts', ownerId, project, teamId]);
}

export function readTestTemplateDrafts(key: string): TemplateSession {
  try {
    const stored = sessionSchema.safeParse(JSON.parse(sessionStorage.getItem(key) ?? 'null'));
    if (stored.success) return stored.data;
  } catch {
    // 存储不可用时仍可在当前面板内编辑。
  }
  return { selection: 'team', drafts: {} };
}

export function storeTestTemplateDrafts(key: string, session: TemplateSession) {
  try {
    sessionStorage.setItem(key, JSON.stringify(session));
  } catch {
    // 保留当前面板内的内存草稿。
  }
}

export function testTemplateDraftBaseline(name: string, fields: TestTemplateField[], revision?: number) {
  return JSON.stringify([name, fields.map(testTemplateFieldKey), revision ?? null]);
}
