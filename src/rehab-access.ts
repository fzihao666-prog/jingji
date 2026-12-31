import type { User } from './types';

export function canUseRehab(user: User): boolean {
  return (
    ['REG', 'TD', 'DMD'].includes(user.role) ||
    (user.role === 'SCC' && (user.coachCategories?.includes('康复治疗师') ?? false))
  );
}
