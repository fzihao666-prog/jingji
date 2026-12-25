import type { TeamPlanWeek } from './team-plan-week.js';

export const MAX_TEAM_PLAN_SESSIONS = 1000;

export type PlanField={name:string;unit:string;value:string;target:boolean;actual:boolean}
export type PlanForm={name:string;session:TeamPlanSession;isDefault:boolean}
export type PlanLibrary={revision:number;forms:PlanForm[]}
export interface TeamPlanItem {
  fields?:PlanField[];
  exerciseCode?: string;
  id: string;
  title: string;
  description: string;
}
export interface TeamPlanSession {
  statsSource?: string;
  activityCode?: string;
  intensitySystem?: string;
  rulesVersion?: string;
  id: string;
  date: string;
  category: 'special' | 'physical' | 'recovery';
  period: string;
  content: string;
  durationMin: number | null;
  distanceKm: number | null;
  intensity: string;
  sets: number | null;
  reps: number | null;
  load: number | null;
  notes: string;
  interval?: string;
  cadenceRpm?: number | null;
  strokeRateSpm?: number | null;
  // 训练课内容项（热身/主训练/整理放松等），可选；缺省时按整节训练课管理。
  items?: TeamPlanItem[];
}
export type TeamPlanChartSession = Pick<TeamPlanSession, 'date' | 'period' | 'durationMin' | 'intensity'>;

export interface TeamPlanOverride {
  athleteId: number;
  sessionId: string;
  changes: Partial<Omit<TeamPlanSession, 'id' | 'date' | 'category'>>;
  reason: string;
  createdBy: number;
  updatedBy: number;
  createdAt: string;
  updatedAt: string;
}
export interface TeamPlanData {
  sessions: TeamPlanSession[];
  overrides: TeamPlanOverride[];
  goal: string;
  focus: string;
  week?: TeamPlanWeek;
}
export type TeamPlanInput = Pick<TeamPlan, 'title' | 'startDate' | 'endDate' | 'data'>;

export interface TeamPlanAiInfo {
  source: string;
  model?: string;
  generatedAt?: string;
  targetDate?: string;
  dataNotes?: string[];
  warnings?: string[];
  conversation?: Array<{ role: string; text: string; at: string }>;
}
export interface TeamPlan {
  id: number;
  rootId: number;
  version: number;
  revision: number;
  status: 'draft' | 'pending' | 'published' | 'archived';
  teamId: number;
  project: string;
  team: string;
  title: string;
  startDate: string;
  endDate: string;
  data: TeamPlanData;
  publishedAt: string | null;
  archivedAt: string | null;
  // AI 生成/修订信息（仅管理端下发；运动员端不返回）。
  aiMetadata?: TeamPlanAiInfo | null;
}
export function resolveTeamPlanSessions(
  plan: {
    data: {
      sessions: TeamPlanSession[];
      overrides: Pick<TeamPlanOverride, 'athleteId' | 'sessionId' | 'changes'>[];
    };
  },
  athleteId: number
): TeamPlanSession[] {
  return plan.data.sessions.map((session) => ({
    ...session,
    ...plan.data.overrides.find(
      (item) => item.sessionId === session.id && item.athleteId === athleteId
    )?.changes,
  }));
}
