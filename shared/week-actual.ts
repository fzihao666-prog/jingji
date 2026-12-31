import type { ErgResultInput } from './erg-tests.js';

export type Attendance = { status?: '完成' | '部分完成' | '未参加'; note?: string };
export type ActualValues = { duration: number | null; distance: number | null; rpe: number | null };
export type WeekActual = {
  today: string;
  athletes: { id: number; name: string }[];
  checks: {
    sessionId: string;
    itemId: string;
    status: 'pending' | 'executed' | 'cancelled';
    reason: string;
    revision: number;
  }[];
  records: (ActualValues & Attendance & { athleteId: number; sessionId: string; date: string; ergScores?: { itemId:string; metrics: Record<string,number> }[] })[];
};
export type ActualAction =
  | {
      kind: 'check';
      items: { sessionId: string; revision: number }[];
      status: 'executed' | 'cancelled' | null;
      reason?: string;
    }
  | {
      kind: 'save';
      sessionId: string;
      rows: (ActualValues & Attendance & { athleteId: number; ergResult?: ErgResultInput; ergItems?: import("./erg-plan.js").PlannedErg[] })[];
    };
