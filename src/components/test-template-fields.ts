import { testTemplateFieldKey, type TestTemplateField } from '../../shared/test-template';

export function templateProjectKey(field: TestTemplateField) {
  return field.projectId ?? testTemplateFieldKey(field);
}

export function appendProjectMetrics(
  fields: TestTemplateField[],
  project: string,
  metrics: TestTemplateField[]
) {
  const last = fields.reduce(
    (position, field, index) => (templateProjectKey(field) === project ? index : position),
    -1
  );
  const position = last === -1 ? fields.length : last + 1;
  return [...fields.slice(0, position), ...metrics, ...fields.slice(position)];
}

export function moveTemplateProject(
  fields: TestTemplateField[],
  project: string,
  neighbor: string,
  direction: -1 | 1
) {
  const moved = fields.filter((field) => templateProjectKey(field) === project);
  const remaining = fields.filter((field) => templateProjectKey(field) !== project);
  const matches = (field: TestTemplateField) => templateProjectKey(field) === neighbor;
  const target =
    direction === -1
      ? remaining.findIndex(matches)
      : remaining.reduce((last, field, index) => (matches(field) ? index : last), -1);
  if (!moved.length || target === -1) return fields;
  const position = target + (direction === 1 ? 1 : 0);
  return [...remaining.slice(0, position), ...moved, ...remaining.slice(position)];
}
