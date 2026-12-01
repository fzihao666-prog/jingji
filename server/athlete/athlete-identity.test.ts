import { expect, it } from 'vitest';
import { resolvePerson } from './athlete-identity.ts';
import { enodeIdentityResolver } from '../enode/enode-identity.ts';

it('编号与所在队冲突时停止匹配；同名只在授权范围内消歧', () => {
  const person = { id: 1, name: '测试甲', team: '甲队', project: 'ROWING', gender: '' };
  const roster = [person, { ...person, id: 2, team: '乙队' }];
  expect(resolvePerson({ ...person, team: '乙队', athleteCode: 'ATL00001' }, roster).kind).toBe(
    'conflict'
  );
  expect(resolvePerson({ ...person, team: '' }, roster).kind).toBe('ambiguous');
  expect(resolvePerson(person, [person, { ...person, id: 2 }]).kind).toBe('ambiguous');
  expect(resolvePerson(person, roster)).toMatchObject({ kind: 'matched', athlete: { id: 1 } });
  expect(enodeIdentityResolver('ROWING', roster)('设备测试甲', 1)).toMatchObject({
    kind: 'matched',
    athlete: { id: 1 },
  });
  expect(enodeIdentityResolver('ROWING', roster.slice(1))('设备测试甲', 1)).toMatchObject({
    kind: 'conflict',
    suggested: [],
  });
});
