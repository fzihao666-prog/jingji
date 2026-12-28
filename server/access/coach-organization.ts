import { z } from 'zod';
import { db } from '../core/db.ts';
import {
  identity,
  type CoachOrganization,
  type CoachIdentity,
} from '../../shared/coach-organization.ts';
import groups from './coach-organization.json' with { type: 'json' };

const key = 'coach_organization';
const name = z.string().trim().min(1).max(50);
export const organizationInput = z.object({
  revision: z.number().int().nonnegative(),
  entry: z.object({
    name,
    leader: z.boolean(),
    supervisor: name.or(z.literal('')),
    region: z.string().trim().max(100),
    account: z.string().trim().max(100),
    members: z.array(name),
    transfer: name.or(z.literal('')),
  }),
});

export function readOrganization(): CoachOrganization {
  const stored = db.prepare('SELECT value FROM app_metadata WHERE key=?').get(key);
  if (stored) return JSON.parse(String(stored.value));
  const entries: CoachIdentity[] = groups.map((group) => ({
    ...identity([], group.name),
    leader: true,
  }));
  for (const group of groups) {
    for (const member of group.members) {
      const entry = identity(entries, member);
      if (member !== group.name) entry.supervisor = group.name;
      if (!entries.includes(entry)) entries.push(entry);
    }
  }
  return { entries, revision: 0 };
}

function persist(org: CoachOrganization) {
  db.prepare(
    `INSERT INTO app_metadata(key,value) VALUES(?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP`
  ).run(key, JSON.stringify({ entries: org.entries, revision: org.revision + 1 }));
}

export function updateOrganization(
  input: z.infer<typeof organizationInput>,
  allowed?: Set<string>
) {
  const org = readOrganization();
  if (org.revision !== input.revision) return '组织架构已更新，请刷新后重试。';
  const { entry } = input;
  const previous = identity(org.entries, entry.name);
  const target = entry.leader ? (previous.leader ? previous.supervisor : '') : entry.supervisor;
  const transfer = entry.leader ? '' : entry.transfer;
  for (const parent of [target, transfer]) {
    if (parent && (parent === entry.name || !identity(org.entries, parent).leader))
      return '请选择有效的区域负责人。';
  }
  const members = new Set(entry.leader ? entry.members : []);
  const changed = new Set([entry.name]);
  for (const item of org.entries) {
    if (item.supervisor === entry.name && !members.has(item.name)) {
      item.supervisor = transfer;
      changed.add(item.name);
    }
  }
  for (const member of members) {
    const item = identity(org.entries, member);
    if ((item.leader && item.supervisor !== entry.name) || member === entry.name)
      return '请选普通教练员作为下属。';
    if (item.supervisor !== entry.name) changed.add(member);
    item.supervisor = entry.name;
    if (!org.entries.includes(item)) org.entries.push(item);
  }
  if (allowed && [...changed].some((person) => !allowed.has(person)))
    return '超出可管理的教练范围。';
  Object.assign(previous, entry, { supervisor: target, members: [], transfer: '' });
  if (!org.entries.includes(previous)) org.entries.push(previous);
  persist(org);
  return '';
}

export function renameIdentity(oldName: string, newName: string) {
  const org = readOrganization();
  const item = org.entries.find((person) => person.name === oldName);
  if (!item || oldName === newName) return;
  if (org.entries.some((person) => person.name === newName))
    throw new Error('组织架构中已存在同名人员。');
  item.name = newName;
  for (const person of org.entries) if (person.supervisor === oldName) person.supervisor = newName;
  persist(org);
}
