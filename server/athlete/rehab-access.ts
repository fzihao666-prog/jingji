import { db } from '../core/db.ts';
import type { AuthUser } from '../core/shared-server.ts';

export function canManageRehab(user: AuthUser) {
  if (user.role === 'REG' || user.role === 'TD' || user.role === 'DMD') return true;
  return (
    user.role === 'SCC' &&
    Boolean(
      db
        .prepare('SELECT 1 FROM coach_profiles WHERE user_id = ? AND category = ?')
        .get(user.id, '康复治疗师')
    )
  );
}
