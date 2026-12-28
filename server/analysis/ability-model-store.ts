import { randomUUID } from 'node:crypto';
import type {
  AbilityMetricOption,
  AbilityModel,
  AbilityModelInput,
} from '../../shared/ability-model.ts';
import {
  resolveTestTemplateField,
  testTemplateBodyField,
  testTemplateFieldKey,
  testTemplateMetricContext,
} from '../../shared/test-template.ts';
import { db } from '../core/db.ts';
import { testTemplateCatalog, testTemplateGroups } from '../data-import/test-template-store.ts';
import type { AbilityAthlete } from './ability-model-service.ts';

export function metricCatalog({ project, teamId }: Pick<AbilityAthlete, 'project' | 'teamId'>) {
  const negativeMetrics = new Set(
    db
      .prepare('SELECT code FROM metric_definitions WHERE minimum<0')
      .all()
      .map((row) => String(row.code))
  );
  const base = testTemplateCatalog(db, project, undefined, teamId ?? undefined);
  const byCode = new Map(base.map((metric) => [metric.code, metric]));
  const groups = testTemplateGroups(db, project, base, teamId ?? undefined, true);
  const byGroup = new Map(
    groups.flatMap((group) => (group.id ? [[group.id, group] as const] : []))
  );
  const contextual = [...byGroup].flatMap(([projectId, group]) =>
    group.codes.flatMap((code) => {
      if (testTemplateBodyField(code)) return [];
      const metric = resolveTestTemplateField({ code, projectId }, byCode, byGroup);
      return metric && testTemplateMetricContext(metric) ? [metric] : [];
    })
  );
  return new Map(
    [...base, ...contextual].map((metric) => {
      const allowsTarget =
        metric.direction !== 'neutral' &&
        metric.testType !== 'FMS测试' &&
        !negativeMetrics.has(metric.code);
      return [
        testTemplateFieldKey({ code: metric.code, projectId: metric.templateProjectId }),
        {
          ...metric,
          allowsTarget,
          measurement: {
            label: [...new Set([metric.templateProjectName || metric.testProjectName, metric.label])]
              .filter(Boolean)
              .join(' · '),
            unit: metric.unit,
            protocol: metric.code === 'body_fat_pct' ? '' : metric.protocol,
            protocolVersion: metric.code === 'body_fat_pct' ? '' : metric.protocolVersion,
            testType: testTemplateBodyField(metric.code) ? '身体测量' : metric.testType,
            testContext: testTemplateMetricContext(metric),
            trialMode: metric.trialMode ?? 'single',
            direction: metric.direction,
            allowsTarget,
          },
        } satisfies AbilityMetricOption,
      ];
    })
  );
}

export function teamModels(teamId: number): AbilityModel[] {
  return db
    .prepare(
      `
    SELECT id,name,model_kind AS kind,erg_level AS ergLevel,model_gender AS gender,model_event AS event,
      dimensions_json AS dimensions,revision FROM athlete_ability_models
    WHERE team_id=? ORDER BY name,id
  `
    )
    .all(teamId)
    .map((row) => ({
      id: String(row.id),
      kind: (row.kind ?? undefined) as AbilityModel['kind'],
      gender: (row.gender ?? undefined) as AbilityModel['gender'],
      event: row.event ? String(row.event) : undefined,
      ergLevel: (row.ergLevel ?? undefined) as AbilityModel['ergLevel'],
      name: String(row.name),
      revision: Number(row.revision),
      dimensions: JSON.parse(String(row.dimensions)),
    }));
}

export function storeModel(
  teamId: number,
  draft: AbilityModelInput,
  current?: AbilityModel
): AbilityModel | null {
  const dimensions = JSON.stringify(draft.dimensions);
  if (current) {
    const update = db
      .prepare(
        `
      UPDATE athlete_ability_models SET name=?,dimensions_json=?,erg_level=?,model_gender=?,model_event=?,revision=revision+1
      WHERE id=? AND team_id=? AND revision=?
    `
      )
      .run(draft.name, dimensions, draft.ergLevel ?? null, draft.gender ?? null, draft.event ?? null,
        current.id, teamId, current.revision);
    return update.changes ? { ...draft, id: current.id, revision: current.revision + 1 } : null;
  }
  const id = randomUUID();
  db.prepare(
    'INSERT INTO athlete_ability_models (id,team_id,name,dimensions_json,model_kind,erg_level,model_gender,model_event) VALUES (?,?,?,?,?,?,?,?)'
  ).run(id, teamId, draft.name, dimensions, draft.kind ?? null, draft.ergLevel ?? null,
    draft.gender ?? null, draft.event ?? null);
  return { ...draft, id, revision: 1 };
}
