import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Cell } from 'exceljs';
import type { WorkSheet } from '@e965/xlsx';
import { formatAthleteNumber, parseAthleteNumber } from '../../shared/athlete-number.ts';
import { normalizeImportPersonName } from '../../shared/data-import-person.ts';
import { normalizeProject } from '../../shared/projects.ts';
import { jwtSecret } from '../core/auth.ts';

function proof(project: string, id: number, name: string) {
  const identity = JSON.stringify([normalizeProject(project) ?? project, id, normalizeImportPersonName(name)]);
  return `jingji:roster:v1:${createHmac('sha256', jwtSecret).update('import-roster:').update(identity).digest('hex')}`;
}

export function prefillTemplateAthleteNumber(cell: Cell, project: string, athlete: { id: number; name: string }) {
  cell.value = formatAthleteNumber(athlete.id);
  cell.note = proof(project, athlete.id, athlete.name);
}

export function hasTemplateAthleteNumber(sheet: WorkSheet, address: string, project: string, code: string, name: string) {
  const id = parseAthleteNumber(code);
  if (!id || !name) return false;
  const expected = Buffer.from(proof(project, id, name));
  const notes = sheet[address]?.c as Array<{ t?: string }> | undefined;
  return notes?.some(({ t }) => typeof t === 'string' && t.length === expected.length &&
    Buffer.byteLength(t) === expected.length && timingSafeEqual(Buffer.from(t), expected)) ?? false;
}
