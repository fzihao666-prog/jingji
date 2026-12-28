import type { PageKey } from './components/AppShell';

const pageKeys: PageKey[] = [
  'overview',
  'week-plans',
  'special-overview',
  'special-volume',
  'special-time',
  'special-load',
  'special-rate',
  'special-heart',
  'special-power',
  'special-records',
  'strength-overview',
  'strength-enode',
  'physiology-biochemistry',
  'athletes',
  'personal',
  'injury-management',
  'coaches',
  'teams',
  'regions',
  'accounts',
  'ai-management',
  'bluetooth',
  'data-completeness',
  'data-management',
  'reports',
];

export function pageNeedsProject(page: PageKey): boolean {
  return !['athletes', 'coaches', 'teams', 'regions', 'accounts', 'ai-management', 'bluetooth', 'data-completeness'].includes(page);
}

export function pageFromLocation({ hash, pathname, search }: Pick<Location, 'hash' | 'pathname' | 'search'>): PageKey {
  const [hashKey, hashQuery] = hash.replace(/^#\/?/, '').split('?');
  const key = hashKey || (pathname === '/training-plans' ? 'training-plans' : '');
  if (key === 'team-training-stats' || key === 'special-schedule') return 'special-overview';
  if (key === 'data-import' || key === 'data-import-history') return 'special-overview';
  if (['strength-plan', 'strength-records', 'strength-analysis', 'strength-assessment'].includes(key)) {
    return 'strength-overview';
  }
  if (key === 'training-plans') {
    const params = new URLSearchParams(hashKey ? hashQuery : search);
    const kind = params.get('type');
    const source = params.get('source') ?? '';
    if (kind === 'physical') return 'strength-overview';
    if (kind === 'special') return 'special-overview';
    if (source.startsWith('strength-')) return 'strength-overview';
    if (source.startsWith('special-')) return 'special-overview';
    return 'overview';
  }
  return pageKeys.includes(key as PageKey) ? (key as PageKey) : 'overview';
}
