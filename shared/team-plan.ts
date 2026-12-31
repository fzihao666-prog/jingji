import type { TeamPlanWeek } from './team-plan-week.js';

export const MAX_TEAM_PLAN_SESSIONS = 1000;

export type PlanField={name:string;unit:string;value:string;target:boolean;actual:boolean;byGender?:{male:string;female:string}}
export type PlanForm={name:string;session:TeamPlanSession;isDefault:boolean}
export type PlanLibrary={revision:number;forms:PlanForm[]}
export interface TeamPlanItem {
  ergMode?: 'distance' | 'time' | 'interval' | 'timedInterval' | 'free';
  finalRest?: boolean;
  ergSplit?: number;
  setChanges?: {order:number;reps?:number;kg?:number}[];
  minutesPerGroup?: number | null;
  durationMin?: number | null;
  distanceKm?: number | null;
  metres?: number | null;
  groups?: number | null;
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
  athleteId: number,
  gender?: string
): TeamPlanSession[] {
  return plan.data.sessions.map((session) => selectGenderTargets({
    ...session,
    ...plan.data.overrides.find(
      (item) => item.sessionId === session.id && item.athleteId === athleteId
    )?.changes,
  },gender));
}

export function selectGenderTargets(session:TeamPlanSession,gender?:string){
  const key=/^(男|男子|m|male)$/i.test(gender?.trim()??'')?'male':/^(女|女子|f|female)$/i.test(gender?.trim()??'')?'female':null
  if(!key||!session.items)return session
  return {...session,items:session.items.map(item=>({...item,fields:item.fields?.map(f=>{
    if(!f.byGender)return f
    const {byGender,...field}=f
    return {...field,value:byGender[key]}
  })}))}
}

function fieldValueText(value:string,unit:string){
 if(unit==='分:秒'){
  const m=/^(\d+)[:：]([0-5]?\d)(?:\.(\d+))?$/.exec(value.trim())
  if(m){
   const frac=(m[3]??'').replace(/0+$/,'')
   return m[1]+'分'+m[2]+(frac?'.'+frac:'')+'秒'
  }
 }
 return value+unit
}

export function fieldText(f:PlanField){
 if(!f.target)return ''
 if(!f.byGender)return f.value!==''?f.name+' '+fieldValueText(f.value,f.unit):''
 const {male,female}=f.byGender
 return [f.name,male&&'男子 '+fieldValueText(male,f.unit),female&&'女子 '+fieldValueText(female,f.unit)].filter(Boolean).join(' ')
}
