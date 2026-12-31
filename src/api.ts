import type {
  RehabImportEdit, RehabImportPreview, RehabImportReceipt, RehabRecord, RehabRecordInput,
} from '../shared/rehab-records';
import { z } from 'zod';
import type { AbilityEntry, AbilityKind, AbilityStandardsInput, AbilityModelCopyInput } from '../shared/ability-model';
import type { AbilityModel, AbilityModelDraft, AbilityModelSync, AbilityModelsPayload, AbilityResult, AbilityTeamEditorData, AbilityTeamSummary } from '../shared/ability-model';
import {
  resetAccountPasswordResponseSchema,
  resetAccountPasswordSchema,
} from '../shared/account-password';
import type { AiManagementData, AiSettings } from '../shared/ai-management';
import type { BiochemistryHistory, BiochemistryInput } from '../shared/athlete-biochemistry';
import type { CoachCategory } from '../shared/coach-categories';
import type { CoachWorkStatus, CoachWorkStatusRecord } from '../shared/coach-work-status';
import type { CustomTestTrend } from '../shared/custom-test-trend';
import type { DailyTrainingData } from '../shared/daily-training';
import type { EvaluationStandard, ExerciseReferences, ImportMappingIssue, MetricDefinition, MetricReferences } from '../shared/data-management';
import type { EnodeData, EnodeImportResult, EnodePersonDecision, EnodePreview, EnodeQuery } from '../shared/enode';
import type { ExerciseDefinition } from '../shared/exercise-catalog';
import type { FmsCreateInput, FmsEditInput, FmsEditSession } from '../shared/fms-edit';
import type { ImportStatistics } from '../shared/import-statistics';
import { LOGIN_ERROR_MESSAGES } from '../shared/login-errors';
import { physicalChampionPayloadSchema } from '../shared/physical-champion';
import { profilePhysiologyRecordSchema } from '../shared/profile-physiology';
import type { ProjectCatalogSettings, ProjectNameCatalog, ProjectNameMapping } from '../shared/project-name-catalog';
import type { RowingPeriodAnalysis } from '../shared/rowing-model';
import type {
  SpecialTestComparison,
  SpecialTrainingAnalytics,
  SpecialTrainingAthlete,
} from '../shared/special-training';
import type { SPORT_MODULES, SportRules } from '../shared/sport-rules';
import type { StrengthActualSet, StrengthCompletionStatus, StrengthDayPlan, StrengthDayPlanImportPreview, StrengthDayPlanImportResult } from '../shared/strength-day-plan';
import type { StrengthCatalogMetric, StrengthEntryForm } from '../shared/strength-model';
import type { StrengthDayStatus, StrengthPersonalAttendance, StrengthTeamAttendance, StrengthWorkbenchMember } from '../shared/strength-day-status';
import type { BasicSubmissionReport, SubmissionReport } from '../shared/submission-report';
import type { PlanLibrary, TeamPlan, TeamPlanChartSession, TeamPlanInput } from '../shared/team-plan';
import type { TeamTrainingBoard, TeamTrainingColumnMapping, TrainingUploadResult, TrainingConfirmation, TeamTrainingPeriod } from '../shared/team-training-stats';
import type { WeeklyGenerationInput } from '../shared/team-weekly-generation';
import type { NamedTestTemplate, TestProject, TestProjectDirectory, TestProjectInput, TestProjectLibraryImport, TestTemplateField, TestTemplatePreview } from '../shared/test-template';
import type { TrainingRecordTemplate } from '../shared/training-record-template';
import {
  reportCommentarySchema,
  reportHistorySchema,
  reportPreviewSchema,
  savedReportSchema,
  type ReportCommentary,
  type ReportRange,
} from '../shared/training-report';
import type {
  AccessPayload,
  AerobicEndurancePayload,
  AreaPermission,
  Athlete,
  AuditLog,
  BodyCompositionRecord,
  ChampionBenchmarkPayload,
  DataImportBatch,
  DataImportBatchSummary,
  ErgometerChampionModelPayload,
  InjuryRecord,
  InjuryRtpWorkflow,
  InjuryStatus,
  PainTrend,
  OverviewPayload,
  ProfileComparisonPayload,
  ProfileTrainingStatusPayload,
  Project,
  ProjectTeam,
  RegistrationRequest,
  Role,
  SpecialChampionModelPayload,
  SpecialTestEvent,
  SpecialTestImportPreview,
  StrengthTest,
  StrengthTrainingSession,
  TeamPermission,
  TrainingRecord,
  User,
  WellnessTrendsPayload,
} from './types';

const TOKEN_KEY = 'training-monitor-token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/** 携带结构化信息的请求错误：业务错误码、HTTP 状态与失败类别，供登录等流程按码映射提示。 */
export class ApiRequestError extends Error {
  readonly code?: string;
  readonly status?: number;
  readonly retryAfter?: number;
  readonly timedOut: boolean;
  readonly networkError: boolean;
  readonly serverMessage: string;
  readonly fieldErrors?: Partial<Record<'gender' | 'birthDate', string>>;

  constructor(
    message: string,
    detail: {
      code?: string;
      status?: number;
      retryAfter?: number;
      timedOut?: boolean;
      networkError?: boolean;
      serverMessage?: string;
      fieldErrors?: Partial<Record<'gender' | 'birthDate', string>>;
    } = {}
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = detail.code;
    this.status = detail.status;
    this.retryAfter = detail.retryAfter;
    this.timedOut = detail.timedOut ?? false;
    this.networkError = detail.networkError ?? false;
    this.serverMessage = detail.serverMessage ?? '';
    this.fieldErrors = detail.fieldErrors;
  }
}

type ApiRequestOptions = RequestInit & {
  /** 为 false 时不附加令牌，401 也不触发会话清理与刷新（登录、注册等免登录接口）。 */
  auth?: boolean;
  responseType?: 'json' | 'blob' | 'image' | 'docx' | 'xlsx' | 'rehab-download';
  /** 请求超时毫秒数；仅对需要快速失败的接口（如登录）启用。 */
  timeoutMs?: number;
};

async function request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { auth = true, timeoutMs, responseType = 'json', ...init } = options;
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token && auth !== false) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData))
    headers.set('Content-Type', 'application/json');
  const controller = timeoutMs ? new AbortController() : undefined;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  const signal = controller && init.signal ? AbortSignal.any([controller.signal, init.signal]) : controller?.signal ?? init.signal;
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      signal,
    });
  } catch {
    const timedOut = controller?.signal.aborted ?? false;
    throw new ApiRequestError(
      timedOut ? LOGIN_ERROR_MESSAGES.TIMEOUT : LOGIN_ERROR_MESSAGES.NETWORK_ERROR,
      { timedOut, networkError: !timedOut }
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
  const isJson = response.headers.get('content-type')?.includes('application/json');
  let payload: unknown = null;
  if (isJson) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }
  const body = payload as { message?: unknown; code?: unknown; fieldErrors?: unknown } | null;
  const code = typeof body?.code === 'string' ? body.code : undefined;
  const serverMessage = typeof body?.message === 'string' ? body.message : '';
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('retry-after'));
    // 只清除服务端已确认失效的当前令牌，避免旧请求影响新会话。
    if (response.status === 401 && code === 'SESSION_EXPIRED' && auth && token && token === getToken()) {
      setToken(null);
      window.location.reload();
    }
    throw new ApiRequestError(serverMessage || `请求失败（${response.status}）`, {
      code,
      status: response.status,
      retryAfter: Number.isSafeInteger(retryAfter) && retryAfter > 0 && retryAfter <= 3600
        ? retryAfter
        : undefined,
      serverMessage,
      fieldErrors: (() => {
        const parsed = z
          .object({
            gender: z.string().max(200).optional(),
            birthDate: z.string().max(200).optional(),
          })
          .safeParse(body?.fieldErrors);
        return parsed.success ? parsed.data : undefined;
      })(),
    });
  }
  if (isJson && payload === null) {
    throw new ApiRequestError('服务响应异常，请稍后重试', { status: response.status });
  }
  if (responseType === 'rehab-download') {
    if (response.headers.get('content-type')?.split(';')[0] !== 'application/octet-stream')
      throw new ApiRequestError('附件响应格式异常。');
    return (await response.blob()) as T;
  }
  if (responseType === 'image') {
    if (!response.headers.get('content-type')?.includes('image/jpeg'))
      throw new ApiRequestError('照片响应格式异常。');
    return (await response.blob()) as T;
  }
  if (responseType === 'blob' || responseType === 'docx' || responseType === 'xlsx') {
    const expectedType =
      responseType === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : responseType === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/pdf';
    if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== expectedType)
      throw new ApiRequestError(responseType === 'xlsx' ? '测试模板响应格式异常，请重试。' : '报告响应格式异常，请重试。');
    return (await response.blob()) as T;
  }
  return payload as T;
}

type TeamPlanWeekQuery = { project: string; teamId: number; week: string };

function teamPlanWeekQuery({ project, teamId, week }: TeamPlanWeekQuery) {
  return new URLSearchParams({ project, teamId: String(teamId), week });
}

export type AbilityEntryQuery = {
  athleteId: number; teamId: number; modelId: string | null; kind: AbilityKind;
  from: string; to: string; date: string; attempt: number;
};
function abilityEntryPath({ athleteId, teamId, modelId, kind, from, to, date, attempt }: AbilityEntryQuery) {
  const params = new URLSearchParams({ from, to, kind, teamId: String(teamId), profile: '1' });
  if (modelId) params.set('modelId', modelId);
  return `/api/athletes/${athleteId}/ability-models/results/${encodeURIComponent(date)}/${attempt}?${params}`;
}

export const api = {
  athleteBiochemistry(id: number, signal?: AbortSignal) {
    return request<BiochemistryHistory>(`/api/athletes/${id}/biochemistry`, { signal });
  },
  saveAthleteBiochemistry(id: number, body: BiochemistryInput, recordId?: number) {
    const path = `/api/athletes/${id}/biochemistry`;
    return request<{ message: string }>(
      recordId === undefined ? path : `${path}/records/${recordId}`,
      {
        method: recordId === undefined ? 'POST' : 'PUT',
        body: JSON.stringify(body),
      }
    );
  },
  deleteAthleteBiochemistry(id: number, recordId: number) {
    return request<{ message: string }>(`/api/athletes/${id}/biochemistry/records/${recordId}`, {
      method: 'DELETE',
    });
  },
  submissionReport(signal?: AbortSignal) {
    return request<SubmissionReport>('/api/reports/submissions', { signal, timeoutMs: 35_000 });
  },
  basicSubmissionReport(signal?: AbortSignal) {
    return request<BasicSubmissionReport>('/api/reports/submissions/basic', {
      signal,
      timeoutMs: 35_000,
    });
  },
  async importTeamTrainingStats(
    file: File,
    project: Project,
    teamId: number,
    mappings: Record<string, TeamTrainingColumnMapping>,
    confirmation?: TrainingConfirmation
  ) {
    const body = new FormData();
    body.append('file', file);
    body.append('project', project);
    body.append('teamId', String(teamId));
    body.append('mappings', JSON.stringify(mappings));
    if (confirmation) body.append('confirmation', JSON.stringify(confirmation));
    const result = await request<TrainingUploadResult | { status: 'stats_only' }>(
      confirmation ? '/api/team-training-stats/confirm' : '/api/team-training-stats/preview',
      { method: 'POST', body }
    );
    if (result.status === 'stats_only')
      return request<TrainingUploadResult>('/api/team-training-stats/import', {
        method: 'POST',
        body,
      });
    return result;
  },
  teamTrainingStats(
    project: Project,
    teamId: number,
    period: TeamTrainingPeriod,
    date?: string,
    signal?: AbortSignal
  ) {
    const params = new URLSearchParams({ project, teamId: String(teamId), period, view: 'board' });
    if (date) params.set('date', date);
    return request<TeamTrainingBoard>(`/api/team-training-stats?${params}`, { signal });
  },
  previewEnode(files: File[], project: Project) {
    const body = new FormData();
    files.forEach((file) => body.append('files', file));
    body.append('project', project);
    return request<EnodePreview>('/api/enode/preview', { method: 'POST', body });
  },
  async importEnode(
    files: File[],
    project: Project,
    decisions: Record<string, EnodePersonDecision>
  ) {
    const body = new FormData();
    files.forEach((file) => body.append('files', file));
    body.append('project', project);
    body.append('decisions', JSON.stringify(decisions));
    return request<{
      results: EnodeImportResult[];
      summary: { linked: number; created: number; skipped: number };
    }>('/api/enode/import', { method: 'POST', body });
  },
  enodeData(query: EnodeQuery) {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined) params.set(key, String(value));
    });
    return request<EnodeData>(`/api/enode/data?${params}`);
  },
  projectRules: (project: string) =>
    request<{ rules: SportRules; modules: typeof SPORT_MODULES }>(
      `/api/projects/rules?${new URLSearchParams({ project })}`
    ),
  async downloadWeeklyReport(input: WeeklyGenerationInput) {
    const blob = await request<Blob>('/api/reports/weekly/generate', {
      method: 'POST',
      body: JSON.stringify(input),
      responseType: 'docx',
      timeoutMs: 260000,
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `竞迹_训练周总结_${input.query.date}.docx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  async reportPreview(id: number, range: ReportRange) {
    return reportPreviewSchema.parse(
      await request<unknown>(`/api/athletes/${id}/reports/preview?${new URLSearchParams(range)}`)
    );
  },
  async reportCommentary(id: number, range: ReportRange, fingerprint: string) {
    return reportCommentarySchema.parse(
      await request<unknown>(`/api/athletes/${id}/reports/commentary`, {
        method: 'POST',
        body: JSON.stringify({ range, fingerprint, consent: true }),
        timeoutMs: 240000,
      })
    );
  },
  async saveReport(
    id: number,
    range: ReportRange,
    fingerprint: string,
    commentary: ReportCommentary
  ) {
    return savedReportSchema.parse(
      await request<unknown>(`/api/athletes/${id}/reports`, {
        method: 'POST',
        body: JSON.stringify({ range, fingerprint, commentary, confirmed: true }),
      })
    );
  },
  async reportHistory(id: number) {
    return reportHistorySchema.parse(await request<unknown>(`/api/athletes/${id}/reports`));
  },
  async reportDetail(id: number, reportId: string) {
    return savedReportSchema.parse(
      await request<unknown>(`/api/athletes/${id}/reports/${encodeURIComponent(reportId)}`)
    );
  },
  async physicalChampion(query: {
    project: string;
    from: string;
    to: string;
    teamId?: number | null;
  }) {
    const params = new URLSearchParams({ project: query.project, from: query.from, to: query.to });
    if (query.teamId) params.set('teamId', String(query.teamId));
    const payload = await request<unknown>(`/api/physical-champion?${params}`);
    return physicalChampionPayloadSchema.parse(payload);
  },
  async updatePhysicalChampionValues(
    body: import('../shared/physical-champion').PhysicalChampionValuesInput
  ) {
    return z.object({ message: z.string() }).parse(
      await request<unknown>('/api/physical-champion/model-values', {
        method: 'PUT',
        body: JSON.stringify(body),
      })
    );
  },
  async addPhysicalChampionDimension(
    body: import('../shared/physical-champion').PhysicalChampionDimensionInput
  ) {
    return z.object({ id: z.number().int(), message: z.string() }).parse(
      await request<unknown>('/api/physical-champion/dimensions', {
        method: 'POST',
        body: JSON.stringify(body),
      })
    );
  },
  async previewPhysicalChampionUpload(
    body: import('../shared/physical-champion').PhysicalChampionUploadInput
  ) {
    return request<{ batch: import('./types').DataImportBatch }>(
      '/api/physical-champion/upload-preview',
      { method: 'POST', body: JSON.stringify(body) }
    );
  },
  async updatePhysicalReference(
    id: number,
    body: {
      expectedRevision: number;
      draft: import('../shared/physical-champion').PhysicalReferenceDraft;
    }
  ) {
    return z.object({ message: z.string() }).parse(
      await request<unknown>(`/api/physical-champion/references/${id}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      })
    );
  },
  async createPhysicalReference(
    body: import('../shared/physical-champion').PhysicalReferenceDraft
  ) {
    return z.object({ message: z.string() }).parse(
      await request<unknown>('/api/physical-champion/references', {
        method: 'POST',
        body: JSON.stringify(body),
      })
    );
  },
  async reviewPhysicalReference(
    id: number,
    body: { expectedRevision: number; status: 'reviewed' | 'disabled' }
  ) {
    return z.object({ message: z.string() }).parse(
      await request<unknown>(`/api/physical-champion/references/${id}/review`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    );
  },

  async teams() {
    return request<{ teams: ProjectTeam[] }>('/api/teams');
  },
  async registrationTeams() {
    return request<{ teams: ProjectTeam[] }>('/api/registration/teams', { auth: false });
  },
  async adminTeams() {
    return request<{
      teams: ProjectTeam[];
      canCreateProjects: Project[];
      canViewInactive: boolean;
    }>('/api/admin/teams');
  },
  async inactiveTeams() {
    return request<{
      teams: Array<
        Pick<ProjectTeam, 'id' | 'project' | 'name'> & {
          planCount: number;
          latestPublishedPlan: string | null;
        }
      >;
    }>('/api/admin/teams/inactive');
  },
  async inactiveAthletes() {
    return request<{
      athletes: Array<
        Pick<Athlete, 'id' | 'name' | 'project' | 'team'> & {
          teamId: number | null;
          sessionCount: number;
          recentSessionDates: string | null;
        }
      >;
    }>('/api/admin/athletes/inactive');
  },
  async restoreAthlete(id: number, teamId: number) {
    return request<{ message: string }>(`/api/admin/athletes/${id}/restore`, {
      method: 'POST',
      body: JSON.stringify({ teamId }),
    });
  },
  async createTeam(project: string, name: string, restore = false) {
    return request<{ message: string; id: number }>('/api/admin/teams', {
      method: 'POST',
      body: JSON.stringify({ project, name, restore }),
    });
  },
  async renameTeam(id: number, name: string, merge = false) {
    return request<{ message: string }>(`/api/admin/teams/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name, merge }),
    });
  },
  async deleteTeam(id: number) {
    return request<{ message: string }>(`/api/admin/teams/${id}`, { method: 'DELETE' });
  },
  async login(username: string, password: string, rememberPassword = false) {
    return request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, rememberPassword }),
      auth: false,
      timeoutMs: 30000,
    });
  },
  async smsStatus() {
    return request<{ enabled: boolean }>('/api/auth/sms/status', { auth: false, timeoutMs: 5000 });
  },
  async loginPhone() {
    return request<{ enabled: boolean; maskedPhone: string | null }>('/api/auth/login-phone', {
      timeoutMs: 5000,
    });
  },
  async sendSmsCode(phone: string, purpose: 'login' | 'bind') {
    return request<{ message: string; retryAfter: number }>('/api/auth/sms/send', {
      method: 'POST',
      body: JSON.stringify({ phone, purpose }),
      auth: purpose === 'bind',
      timeoutMs: 15000,
    });
  },
  async smsLogin(phone: string, code: string) {
    return request<{ token: string; user: User }>('/api/auth/sms/login', {
      method: 'POST',
      body: JSON.stringify({ phone, code }),
      auth: false,
      timeoutMs: 15000,
    });
  },
  async bindLoginPhone(phone: string, code: string, currentPassword: string) {
    return request<{ message: string; maskedPhone: string }>('/api/auth/login-phone', {
      method: 'POST',
      body: JSON.stringify({ phone, code, currentPassword }),
      timeoutMs: 20000,
    });
  },
  async unbindLoginPhone(currentPassword: string) {
    return request<{ message: string }>('/api/auth/login-phone', {
      method: 'DELETE',
      body: JSON.stringify({ currentPassword }),
      timeoutMs: 20000,
    });
  },
  async rememberedUsername() {
    const result = await request<unknown>('/api/auth/remembered', {
      auth: false,
      timeoutMs: 5000,
    });
    return z.strictObject({ username: z.string().min(1).max(128).nullable() }).parse(result).username;
  },
  async loginWithSavedPassword(username: string) {
    return request<{ token: string; user: User }>('/api/auth/remembered', {
      method: 'POST',
      body: JSON.stringify({ username }),
      auth: false,
      timeoutMs: 30000,
    });
  },
  async forgetPassword() {
    return request('/api/auth/remembered', { method: 'DELETE', auth: false, timeoutMs: 5000 });
  },
  async register(input: {
    username: string;
    password: string;
    displayName: string;
    role: 'ATL' | 'SCC';
    coachCategory?: CoachCategory;
    project?: string;
    team?: string;
    createTeam?: boolean;
    gender: string;
    birthDate: string;
    phone: string;
    nativePlace: string;
  }) {
    return request<{ message: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
      auth: false,
    });
  },
  async me() {
    return request<{ user: User }>('/api/me', { timeoutMs: 15000 });
  },
  async changePassword(currentPassword: string, newPassword: string) {
    return request<{ message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },
  async logout() {
    return request<{ message: string }>('/api/auth/logout', { method: 'POST' });
  },
  async updateProfileName(name: string) {
    return request<{ message: string; user: User }>('/api/profile/name', {
      method: 'PUT',
      body: JSON.stringify({ name }),
    });
  },
  async renameUser(id: number, name: string) {
    return request<{ message: string; displayName: string }>(`/api/users/${id}/name`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    });
  },
  async renameAthlete(id: number, name: string) {
    return request<{ message: string; name: string }>(`/api/admin/athletes/${id}/name`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    });
  },
  actualTraining(params:URLSearchParams,signal:AbortSignal){
    return request<import('../shared/actual-training').ActualTeam[]>('/api/data-completeness/actual-training?'+params,{signal});
  },
  weeklyPlans(params:URLSearchParams,signal:AbortSignal){
    return request<import('../shared/weekly-status').WeeklyRow[]>('/api/data-completeness/weekly-plans?'+params,{signal});
  },
  completenessTests(signal: AbortSignal) {
    return request<{
      supervisors?:Record<string,string>;
      today: string;
      tests: Array<{ athleteId: number; day: string; kind: string; code: string | null; label?: string; unit?: string; value?: number | null; side?: string }>;
      plans?: Array<{ athleteId: number; start: string; end: string; code: string; label: string; unit: string }>;
      notes?: Array<{ athleteId: number; category: string; day: string; note: string; updatedBy?: number; updatedAt?: string }>;
    }>('/api/data-completeness', { signal });
  },
  async saveCollectionNote(input: {
    athleteId: number;
    category: 'basic' | 'fitness' | 'fms';
    day: string;
    note: string;
  }) {
    return request<{ message: string }>('/api/data-completeness/notes', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  async athletes(options?: { signal?: AbortSignal; timeoutMs?: number }) {
    return request<{ athletes: Athlete[] }>('/api/athletes', options);
  },
  async createAthlete(input: Record<string, unknown>) {
    return request<{ message: string; id: number; accountId: number | null }>(
      '/api/admin/athletes',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },
  async updateAthlete(id: number, input: Record<string, unknown>) {
    return request<{ message: string }>(`/api/admin/athletes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },
  async updateAthletePosition(id: number, athletePosition: string) {
    return request<{ message: string; athletePosition: string }>(`/api/athletes/${id}/position`, {
      method: 'PUT',
      body: JSON.stringify({ athletePosition }),
    });
  },
  async saveBodyComposition(
    id: number,
    input: Partial<BodyCompositionRecord> & { measurementDate: string }
  ) {
    return request<{ message: string }>(`/api/athletes/${id}/body-composition`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },
  async getBodyCompositionHistory(id: number) {
    return request<{ history: BodyCompositionRecord[] }>(`/api/athletes/${id}/body-composition`);
  },
  async athleteFmsSessions(id: number, signal: AbortSignal) {
    return request<{ sessions: FmsEditSession[] }>(`/api/athletes/${id}/fms`, { signal });
  },
  async createAthleteFms(id: number, input: FmsCreateInput) {
    return request<{ session: FmsEditSession; message: string }>(`/api/athletes/${id}/fms`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  async updateAthleteFms(id: number, sessionId: number, input: FmsEditInput) {
    return request<{ session: FmsEditSession; message: string }>(
      `/api/athletes/${id}/fms/${sessionId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    );
  },
  async personalOverview(id: number, from: string, to: string, project: Project) {
    const params = new URLSearchParams({ from, to, project });
    const result = await request<{ overview: OverviewPayload }>(
      `/api/athletes/${id}/overview?${params}`
    );
    return {
      ...result,
      overview: {
        ...result.overview,
        physiologyRecords: z
          .array(profilePhysiologyRecordSchema)
          .parse(result.overview.physiologyRecords ?? []),
      },
    };
  },
  async wellnessTrends(id: number, from: string, to: string, project: Project) {
    return request<WellnessTrendsPayload>(
      `/api/athletes/${id}/wellness-trends?${new URLSearchParams({ from, to, project })}`
    );
  },
  async aerobicEndurance(id: number, from: string, to: string, project: Project) {
    return request<AerobicEndurancePayload>(
      `/api/athletes/${id}/aerobic-endurance?${new URLSearchParams({ from, to, project })}`
    );
  },
  async profileComparison(id: number, from: string, to: string, project: Project) {
    return request<{
      comparison: ProfileComparisonPayload;
      trainingStatus: ProfileTrainingStatusPayload;
    }>(`/api/athletes/${id}/profile-comparison?${new URLSearchParams({ from, to, project })}`);
  },
  async championBenchmark(id: number) {
    return request<{ benchmark: ChampionBenchmarkPayload }>(`/api/athletes/${id}/champion-model`);
  },
  async specialChampionModels(project: Project) {
    const params = new URLSearchParams({ project });
    return request<SpecialChampionModelPayload>(`/api/special-champion-models?${params}`);
  },
  async ergometerChampionModels(
    project: Project,
    gender: 'MALE' | 'FEMALE',
    testType: '2000M' | '5000M' | '30MIN_20SPM'
  ) {
    const params = new URLSearchParams({
      project,
      gender,
      testType,
    });

    return request<ErgometerChampionModelPayload>(
      `/api/special-champion-models/ergometer?${params}`
    );
  },
  async bulkUpdateAthletes(ids: number[], input: Record<string, unknown>) {
    return request<{ message: string }>('/api/admin/athletes/bulk/profile', {
      method: 'PUT',
      body: JSON.stringify({ ids, ...input }),
    });
  },
  async deleteAthlete(id: number) {
    return request<{ message: string }>(`/api/admin/athletes/${id}`, { method: 'DELETE' });
  },
  async bulkDeleteAthletes(ids: number[]) {
    return request<{ message: string }>('/api/admin/athletes/bulk/delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  },
  async records(
    from: string,
    to: string,
    athleteId: number | null | undefined,
    project: Project,
    teamId?: number | null,
    signal?: AbortSignal
  ) {
    const params = new URLSearchParams({ from, to, project });
    if (athleteId) params.set('athleteId', String(athleteId));
    if (teamId) params.set('teamId', String(teamId));
    return request<{ records: TrainingRecord[] }>(`/api/records?${params}`, { signal });
  },
  async saveSpecialTrainingSessions(
    sessions: Array<{
      athleteId: number;
      project: Project;
      date: string;
      type: string;
      content: string;
      duration: number;
      distance: number;
      rpe: number;
      strokeRate: number;
      heartRate: number;
      maxHeartRate: number;
      power: number;
      source: 'manual' | 'import';
    }>
  ) {
    return request<{ message: string; imported: number }>('/api/special-training/sessions', {
      method: 'POST',
      body: JSON.stringify({ sessions }),
    });
  },
  async overview(
    from: string,
    to: string,
    athleteId: number | null | undefined,
    project: Project,
    teamId?: number | null
  ) {
    const params = new URLSearchParams({ from, to, project });
    if (athleteId) params.set('athleteId', String(athleteId));
    if (teamId) params.set('teamId', String(teamId));
    return request<{ overview: OverviewPayload }>(`/api/overview?${params}`);
  },
  async overviewTeams(project: Project) {
    const params = new URLSearchParams({ project });
    return request<{ teams: ProjectTeam[] }>(`/api/overview/teams?${params}`);
  },
  async analysisSummary(from: string, to: string, athleteId: number, project: Project) {
    const params = new URLSearchParams({ from, to, athleteId: String(athleteId), project });
    return request<{
      standard: { version: string; decision: string; missingDataRule: string };
      analysis: RowingPeriodAnalysis;
    }>(`/api/analysis/summary?${params}`);
  },
  async strengthDashboardData(athleteIds: number[], from: string, to: string) {
    if (!athleteIds.length) return { sessions: [], tests: [] };
    const params = new URLSearchParams({ athleteIds: athleteIds.join(','), from, to });
    const [results, tests] = await Promise.all([
      request<{ sessions: Array<StrengthTrainingSession & { athleteId: number }> }>(
        `/api/strength-training/results?${params}`
      ),
      request<{ tests: StrengthTest[] }>(`/api/strength-tests?${params}`),
    ]);
    return { sessions: results.sessions, tests: tests.tests };
  },
  async strengthTests(athleteId: number) {
    return request<{ tests: StrengthTest[] }>(`/api/strength-tests?athleteId=${athleteId}`);
  },
  /** 全历史测试日期（去重倒序），用于“最近六次”模式自动对应日期。 */
  async strengthTestDates(athleteIds: number[]) {
    if (!athleteIds.length) return [] as string[];
    const params = new URLSearchParams({ athleteIds: athleteIds.join(',') });
    const result = await request<{ tests: Array<{ testDate: string }> }>(
      `/api/strength-tests?${params}`
    );
    return [...new Set(result.tests.map((test) => test.testDate))].sort().reverse();
  },
  /** 不限日期读取指定运动员的全部测试成绩，供体能卡片局部筛选与动态指标表单使用。 */
  async strengthTestsAll(athleteIds: number[], testTypes?: string[]) {
    if (!athleteIds.length) return [] as StrengthTest[];
    const params = new URLSearchParams({ athleteIds: athleteIds.join(',') });
    if (testTypes?.length) params.set('testTypes', testTypes.join(','));
    const result = await request<{ tests: StrengthTest[] }>(`/api/strength-tests?${params}`);
    return result.tests;
  },
  async strengthTestHistory(
    athleteId: number,
    testDate: string | null,
    testType: '体能测试' | '专项测试'
  ) {
    const params = new URLSearchParams({ athleteId: String(athleteId), testType });
    if (testDate) params.set('testDate', testDate);
    return request<{
      testDate: string;
      values: Record<string, number>;
      targets: Record<string, number>;
    }>(`/api/strength-tests/history?${params}`);
  },
  async saveStrengthTestConfig(input: {
    project: Project;
    athleteId: number;
    testDate: string;
    testType: '体能测试' | '专项测试';
    targets: Array<{ code: string; value: number | null }>;
    directions: Array<{ code: string; direction: 'higher_better' | 'lower_better' | 'neutral' }>;
  }) {
    return request<{ message: string; updated: number }>('/api/strength-tests/config', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  async overwriteStrengthTest(input: {
    athleteId: number;
    testDate: string;
    testType: '体能测试' | '专项测试';
    metrics: StrengthTest['metrics'];
    targets: StrengthTest['targets'];
    notes: string;
    protocol?: string;
    customMetrics?: Array<{ code: string; value: number; target?: number | null }>;
  }) {
    return request<{ message: string; updated: number; created: number }>(
      '/api/strength-tests/overwrite',
      { method: 'POST', body: JSON.stringify(input) }
    );
  },
  async strengthTestMetrics(project: Project) {
    const params = new URLSearchParams({ project });
    return request<{ metrics: StrengthCatalogMetric[] }>(`/api/strength-tests/metrics?${params}`);
  },
  async strengthEntryForms(project: Project) {
    const params = new URLSearchParams({ project });
    return request<{
      forms: StrengthEntryForm[];
      teamDefaults: Array<{ teamId: number; formId: number }>;
    }>(`/api/strength-tests/forms?${params}`);
  },
  async saveStrengthEntryForm(input: {
    id?: number;
    project: Project;
    name: string;
    metricCodes: string[];
    showTargets: boolean;
  }) {
    const path = input.id ? `/api/strength-tests/forms/${input.id}` : '/api/strength-tests/forms';
    return request<{ message: string; form: StrengthEntryForm }>(path, {
      method: input.id ? 'PUT' : 'POST',
      body: JSON.stringify(input),
    });
  },
  async deleteStrengthEntryForm(id: number) {
    return request<{ message: string; teamDefaults: Array<{ teamId: number; formId: number }> }>(
      `/api/strength-tests/forms/${id}`,
      { method: 'DELETE' }
    );
  },
  async setTeamDefaultEntryForm(input: {
    project: Project;
    teamId: number;
    formId: number | null;
  }) {
    return request<{ message: string; teamDefaults: Array<{ teamId: number; formId: number }> }>(
      '/api/strength-tests/forms/default',
      { method: 'PUT', body: JSON.stringify(input) }
    );
  },
  async saveStrengthTest(input: {
    athleteId: number;
    testDate: string;
    metrics: StrengthTest['metrics'];
    targets: StrengthTest['targets'];
    notes: string;
    protocol?: string;
    protocolVersion?: string;
    contextKey?: string;
    attemptOrder?: number;
    customMetrics?: Array<{ code: string; value: number; target?: number | null }>;
  }) {
    return request<{ message: string; id: number }>('/api/strength-tests', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  async downloadRehabImportTemplate(project: string, teamId: number) {
    const params = new URLSearchParams({ project, teamId: String(teamId) });
    const blob = await request<Blob>(`/api/rehab/import/template?${params}`, { responseType: 'xlsx' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '竞迹康复记录模板.xlsx';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  previewRehabImport(project: string, teamId: number, file: File, edits: RehabImportEdit[]) {
    const params = new URLSearchParams({ project, teamId: String(teamId) });
    const body = new FormData();
    body.set('file', file);
    body.set('review', JSON.stringify({ edits }));
    return request<RehabImportPreview>(`/api/rehab/import/preview?${params}`, { method: 'POST', body });
  },
  commitRehabImport(
    project: string, teamId: number, file: File, edits: RehabImportEdit[],
    selected: { row: number; athleteId: number; injuryId: number | null }[],
  ) {
    const params = new URLSearchParams({ project, teamId: String(teamId) });
    const body = new FormData();
    body.set('file', file);
    body.set('review', JSON.stringify({ edits, selected }));
    return request<RehabImportReceipt>(`/api/rehab/import/commit?${params}`, { method: 'POST', body });
  },
  rehabRecords(query: URLSearchParams, signal?: AbortSignal) {
    return request<{ records: RehabRecord[]; total: number; people: number; pageSize: number }>(
      `/api/rehab/records?${query}`, { signal }
    );
  },
  saveRehabRecord(athleteId: number, record: RehabRecordInput, files: File[]) {
    const body = new FormData();
    body.set('record', JSON.stringify(record));
    files.forEach((file) => body.append('files', file));
    return request<{ id: number }>(`/api/rehab/athletes/${athleteId}/records`, { method: 'POST', body });
  },
  rehabAttachment(athleteId: number, fileId: number, image: boolean) {
    return request<Blob>(`/api/rehab/athletes/${athleteId}/attachments/${fileId}`, {
      responseType: image ? 'image' : 'rehab-download',
    });
  },
  async injuryRecords(athleteId: number) {
    return request<{ records: InjuryRecord[] }>(`/api/athletes/${athleteId}/injuries`);
  },
  async painTrend(athleteId: number, days = 30) {
    return request<PainTrend>(`/api/athletes/${athleteId}/injuries/pain-trend?days=${days}`);
  },
  async confirmInjuryFeedback(
    athleteId: number,
    recordId: number,
    input: {
      action: 'formal' | 'no_restriction';
      status?: InjuryStatus;
      injuryName?: string;
      restrictions: string;
      rehabPlan: string;
      reviewDate: string;
      note: string;
    }
  ) {
    return request<{ message: string; record: InjuryRecord }>(
      `/api/athletes/${athleteId}/injuries/${recordId}/confirm`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },
  async resolveInjuryRecord(athleteId: number, recordId: number, note: string) {
    return request<{ message: string; record: InjuryRecord }>(
      `/api/athletes/${athleteId}/injuries/${recordId}/resolve`,
      { method: 'POST', body: JSON.stringify({ note }) }
    );
  },
  async injuryRtpWorkflow(athleteId: number, recordId: number) {
    return request<{ workflow: InjuryRtpWorkflow | null }>(
      `/api/athletes/${athleteId}/injuries/${recordId}/rtp-workflow`
    );
  },
  async saveInjuryRtpWorkflow(
    athleteId: number,
    recordId: number,
    workflow: Omit<InjuryRtpWorkflow, 'injuryRecordId' | 'updatedBy' | 'updatedAt'>
  ) {
    return request<{ message: string; workflow: InjuryRtpWorkflow }>(
      `/api/athletes/${athleteId}/injuries/${recordId}/rtp-workflow`,
      { method: 'PUT', body: JSON.stringify(workflow) }
    );
  },
  async createInjuryRecord(
    athleteId: number,
    input: {
      injuryName: string;
      bodyPart: string;
      side: InjuryRecord['side'];
      status: InjuryStatus;
      painScore: number;
      onsetDate: string;
      restrictions: string;
      rehabPlan: string;
      reviewDate: string;
      note: string;
    }
  ) {
    return request<{ message: string; record: InjuryRecord }>(
      `/api/athletes/${athleteId}/injuries`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },
  athletePhoto(athleteId: number, signal?: AbortSignal) {
    return request<Blob>(`/api/athletes/${athleteId}/photo`, { responseType: 'image', signal });
  },
  async uploadAthletePhoto(athleteId: number, file: File) {
    const body = new FormData();
    body.append('photo', file);
    return request<{ message: string; photoUrl: string }>(`/api/athletes/${athleteId}/photo`, {
      method: 'POST',
      body,
    });
  },
  async currentProject(signal?: AbortSignal) {
    return request<{ project: Project | null; projects: Project[] }>(
      '/api/preferences/current-project',
      { signal, timeoutMs: 15000 }
    );
  },
  async saveCurrentProject(project: Project) {
    return request<{ project: Project }>('/api/preferences/current-project', {
      method: 'PUT',
      body: JSON.stringify({ project }),
    });
  },
  async downloadDataImportTemplate(
    kind: 'profile' | 'training' | 'daily-training',
    project?: string,
    team?: string
  ) {
    const params = new URLSearchParams({ kind });
    if (project) params.set('project', project);
    if (team) params.set('team', team);
    const response = await fetch(`/api/data-import/template?${params.toString()}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.message || '数据导入模板下载失败。');
    }
    const blob = await response.blob();
    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download =
      kind === 'profile'
        ? '基础数据模板.xlsx'
        : kind === 'daily-training'
          ? '每日训练模板.xlsx'
          : `竞迹${project || ''}分用途导入模板.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  },
  async downloadDataImportErrorReport(id: string, filename: string) {
    const response = await fetch(`/api/data-import/batches/${encodeURIComponent(id)}/errors`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.message || '问题清单导出失败。');
    }
    const blob = await response.blob();
    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = `竞迹导入问题清单_${filename.replace(/\.(xls|xlsx)$/i, '')}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  },
  async analyzeDataImport(
    file: File,
    project: Project,
    defaultDate?: string,
    options?: { reparse?: boolean; expectedRevision?: number; team?: string }
  ) {
    const body = new FormData();
    body.append('file', file);
    body.append('project', project);
    if (defaultDate) body.append('defaultDate', defaultDate);
    if (options?.team) body.append('team', options.team);
    if (options?.reparse) body.append('reparse', '1');
    if (options?.expectedRevision !== undefined)
      body.append('expectedRevision', String(options.expectedRevision));
    return request<{ batch: DataImportBatch } | { strengthDayPlan: StrengthDayPlanImportPreview }>(
      '/api/data-import/analyze',
      {
        method: 'POST',
        body,
      }
    );
  },
  async dataImportBatches(project: Project, team?: string) {
    return request<{ batches: DataImportBatchSummary[] }>(
      `/api/data-import/batches?project=${encodeURIComponent(project)}${team ? `&team=${encodeURIComponent(team)}` : ''}`
    );
  },
  async dataImportBatch(id: string) {
    return request<{ batch: DataImportBatch }>(
      `/api/data-import/batches/${encodeURIComponent(id)}`
    );
  },
  async expiredImportDrafts(project: Project) {
    return request<import('../shared/import-draft-cleanup').ImportDraftCleanupPreview>(
      `/api/data-import/draft-cleanup?project=${encodeURIComponent(project)}`
    );
  },
  async cleanupExpiredImportDrafts(
    project: Project,
    drafts: Array<{ id: string; revision: number }>
  ) {
    return request<{ message: string; deletedCount: number; deletedIds: string[] }>(
      '/api/data-import/draft-cleanup',
      { method: 'POST', body: JSON.stringify({ project, drafts }) }
    );
  },
  async discardDataImport(id: string, project: Project) {
    return request<{ message: string }>(
      `/api/data-import/batches/${encodeURIComponent(id)}?project=${encodeURIComponent(project)}`,
      { method: 'DELETE' }
    );
  },
  async updateDataImportItems(
    id: string,
    corrections: Array<{
      id: number;
      athleteId?: number | null;
      eventDate?: string;
      valueNum?: number | null;
      actualReps?: number | null;
      actualWeightKg?: number | null;
      sourceCells?: Record<string, string | number | null>;
      metricCode?: string;
      side?: string;
      payload?: Record<string, unknown>;
      resolution?: '' | 'skip' | 'update';
    }>,
    reviewTargetId: number | undefined,
    expectedRevision: number
  ) {
    return request<{ batch: DataImportBatch; partial: boolean }>(
      `/api/data-import/batches/${encodeURIComponent(id)}/items`,
      {
        method: 'PUT',
        body: JSON.stringify({ corrections, reviewTargetId, expectedRevision }),
      }
    );
  },
  async updateDataImportAthletes(
    id: string,
    corrections: Array<{
      id: number;
      name?: string;
      team?: string;
      gender?: string;
      matchedAthleteId?: number | null;
      excluded?: boolean;
      confirmed?: boolean;
    }>,
    expectedRevision: number,
    autoMatch = false
  ) {
    return request<{ batch: DataImportBatch }>(
      `/api/data-import/batches/${encodeURIComponent(id)}/athletes`,
      {
        method: 'PUT',
        body: JSON.stringify({ corrections, expectedRevision, autoMatch }),
      }
    );
  },
  async commitDataImport(id: string, conflictPolicy: 'skip' | 'update', expectedRevision: number) {
    return request<{
      message: string;
      imported: number;
      receipt?: ImportStatistics;
      skipped: number;
      createdAthletes: number;
      linkedAthletes: number;
      createdRecords: number;
      updatedRecords: number;
      filledProfileFields: number;
      overwrittenProfileFields: number;
      batch: DataImportBatch;
    }>(`/api/data-import/batches/${encodeURIComponent(id)}/commit`, {
      method: 'POST',
      body: JSON.stringify({ conflictPolicy, expectedRevision }),
    });
  },
  abilityManagementTeams(signal?: AbortSignal) {
    return request<AbilityTeamSummary[]>('/api/admin/ability-models', { signal });
  },
  teamAbilityModels(teamId: number, signal?: AbortSignal) {
    return request<AbilityTeamEditorData>(`/api/admin/ability-models/${teamId}`, { signal });
  },
  saveTeamAbilityModel(teamId: number, draft: AbilityModelDraft) {
    return request<AbilityModel>(`/api/admin/ability-models/${teamId}`, {
      method: 'PUT',
      body: JSON.stringify(draft),
    });
  },
  syncTeamAbilityModel(input: AbilityModelSync) {
    return request<{ count: number }>('/api/admin/ability-models/sync', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },
  abilityModels(
    athleteId: number,
    teamId: number | null,
    from: string,
    to: string,
    modelId?: string,
    signal?: AbortSignal,
    kind?: AbilityModel['kind'],
    profile = false,
    comparison = false,
    personal = false
  ) {
    const params = new URLSearchParams({ from, to });
    if (kind) params.set('kind', kind);
    if (profile) params.set('profile', '1');
    if (comparison) params.set('comparison', '1');
    if (comparison && personal) params.set('personal', '1');
    if (teamId !== null) params.set('teamId', String(teamId));
    if (modelId) params.set('modelId', modelId);
    return request<AbilityModelsPayload>(`/api/athletes/${athleteId}/ability-models?${params}`, {
      signal,
    });
  },
  setTeamAbilityDefault(
    athleteId: number,
    teamId: number,
    kind: string,
    from: string,
    to: string,
    id: string | null
  ) {
    const params = new URLSearchParams({ from, to, kind, teamId: String(teamId) });
    return request<{ message: string }>(
      `/api/athletes/${athleteId}/ability-models/default?${params}`,
      { method: 'PUT', body: JSON.stringify({ id }) }
    );
  },
  copyAbilityModel(
    athleteId: number,
    from: string,
    to: string,
    modelId: string,
    input: AbilityModelCopyInput
  ) {
    return request<AbilityModel>(
      `/api/athletes/${athleteId}/ability-models/copy?${new URLSearchParams({ from, to, modelId })}`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },
  saveAbilityStandards(
    athleteId: number,
    from: string,
    to: string,
    modelId: string,
    input: AbilityStandardsInput
  ) {
    return request<{ message: string }>(
      `/api/athletes/${athleteId}/ability-models/standards?${new URLSearchParams({ from, to, modelId })}`,
      { method: 'PUT', body: JSON.stringify(input) }
    );
  },
  saveAbilityStandard(
    athleteId: number,
    from: string,
    to: string,
    modelId: string,
    input: {
      teamId: number;
      revision: number;
      dimension: number;
      metric: number;
      token: string;
      expectedRevision: number;
      value: number;
    }
  ) {
    return request<{ message: string }>(
      `/api/athletes/${athleteId}/ability-models/standard?${new URLSearchParams({ from, to, modelId })}`,
      { method: 'PUT', body: JSON.stringify(input) }
    );
  },
  abilityEntry(input: AbilityEntryQuery, signal: AbortSignal) {
    return request<AbilityEntry>(abilityEntryPath(input), { signal });
  },
  saveAbilityResults(
    input: AbilityEntryQuery,
    token: string,
    changes: { key: string; value: number }[]
  ) {
    return request<{ message: string }>(abilityEntryPath(input), {
      method: 'PUT',
      body: JSON.stringify({ token, changes }),
    });
  },
  previewAbilityModel(
    athleteId: number,
    teamId: number,
    from: string,
    to: string,
    draft: AbilityModelDraft,
    signal?: AbortSignal
  ) {
    return request<AbilityResult>(
      `/api/athletes/${athleteId}/ability-models?${new URLSearchParams({ from, to })}`,
      {
        method: 'POST',
        body: JSON.stringify({ ...draft, teamId }),
        signal,
      }
    );
  },
  saveAbilityModel(
    athleteId: number,
    teamId: number,
    from: string,
    to: string,
    draft: AbilityModelDraft
  ) {
    return request<AbilityModel>(
      `/api/athletes/${athleteId}/ability-models?${new URLSearchParams({ from, to })}`,
      {
        method: 'PUT',
        body: JSON.stringify({ ...draft, teamId }),
      }
    );
  },
  deleteAbilityModel(
    athleteId: number,
    teamId: number,
    from: string,
    to: string,
    id: string,
    revision: number
  ) {
    return request<{ message: string }>(
      `/api/athletes/${athleteId}/ability-models?${new URLSearchParams({ from, to })}`,
      {
        method: 'DELETE',
        body: JSON.stringify({ teamId, id, revision }),
      }
    );
  },
  customTestTrend(
    athleteId: number,
    query: {
      project: Project;
      teamId: number;
      from: string;
      to: string;
      metricCode?: string;
      protocol?: string;
      version?: number;
      seriesKey?: string;
    },
    signal?: AbortSignal
  ) {
    const { project, teamId, from, to, metricCode, protocol, version, seriesKey } = query;
    const params = new URLSearchParams({ project, teamId: String(teamId), from, to });
    if (metricCode) params.set('metricCode', metricCode);
    if (protocol !== undefined) params.set('protocol', protocol);
    if (version !== undefined) params.set('version', String(version));
    if (seriesKey) params.set('seriesKey', seriesKey);
    return request<CustomTestTrend>(`/api/athletes/${athleteId}/custom-test-trend?${params}`, {
      signal,
    });
  },
  collectionProgress(
    project: Project,
    team: string,
    from: string,
    to: string,
    signal?: AbortSignal,
    expected?: { athleteIds: number[]; metricCodes: string[] }
  ) {
    type Person = { id: number; name: string };
    return request<{
      athleteCount: number;
      profileCompleteCount: number;
      athletes: Person[];
      missingProfiles: Array<Person & { missing: string[] }>;
      expectation: { athleteIds: number[]; metricCodes: string[] } | null;
      metrics: Array<{
        code: string;
        label: string;
        inTemplate: boolean;
        measured: number;
        missing: Person[];
        coverage: { total: number; completed: number } | null;
      }>;
    }>(
      `/api/data-import/test-template/progress?${new URLSearchParams({ project, team, from, to })}`,
      { signal, ...(expected ? { method: 'PUT', body: JSON.stringify(expected) } : {}) }
    );
  },
  dailyTraining(
    project: Project,
    teamId: number,
    from: string,
    to: string,
    athleteId?: number,
    signal?: AbortSignal
  ) {
    const params = new URLSearchParams({ project, teamId: String(teamId), from, to });
    if (athleteId !== undefined) params.set('athleteId', String(athleteId));
    return request<DailyTrainingData>(`/api/daily-training?${params}`, { signal });
  },
  strengthDayStatuses(
    athleteId: number,
    project: Project,
    from: string,
    to: string,
    signal: AbortSignal
  ) {
    const params = new URLSearchParams({ project, from, to });
    return request<{ days: StrengthDayStatus[] }>(
      `/api/athletes/${athleteId}/strength-day-statuses?${params}`,
      { signal }
    );
  },
  saveStrengthDayStatus(
    athleteId: number,
    project: Project,
    day: Pick<StrengthDayStatus, 'date' | 'status'>
  ) {
    return request<Pick<StrengthDayStatus, 'date' | 'status'>>(
      `/api/athletes/${athleteId}/strength-day-statuses`,
      {
        method: 'PUT',
        body: JSON.stringify({ project, ...day }),
      }
    );
  },
  strengthDayPlan(athleteId: number, project: Project, date: string, signal: AbortSignal) {
    const params = new URLSearchParams({ project, date });
    return request<StrengthDayPlan>(`/api/athletes/${athleteId}/strength-day-plan?${params}`, {
      signal,
    });
  },
  strengthDaySummary(
    project: Project,
    from: string,
    to: string,
    teamId: number | null,
    athleteId: number | null,
    signal: AbortSignal
  ) {
    const params = new URLSearchParams({ project, from, to });
    if (teamId !== null) params.set('teamId', String(teamId));
    if (athleteId !== null) params.set('athleteId', String(athleteId));
    return request<{
      days: { date: string; plannedLoad: number; actualLoad: number | null }[];
      actualLoads: { date: string; load: number }[];
      entries: (StrengthDayPlan & {
        date: string;
        athleteId: number;
        status: string;
      })[];
      attendance: StrengthTeamAttendance | null;
      personalAttendance: StrengthPersonalAttendance | null;
      workbench?: StrengthWorkbenchMember[];
    }>(`/api/strength-day-summary?${params}`, { signal });
  },
  setStrengthAttendanceBaseline(project: Project, teamId: number, from: string, to: string) {
    return request<{ attendance: StrengthTeamAttendance }>('/api/strength-attendance-baseline', {
      method: 'POST',
      body: JSON.stringify({ project, teamId, from, to }),
    });
  },
  saveStrengthDayPlan(
    athleteId: number,
    project: Project,
    date: string,
    plan: Pick<StrengthDayPlan, 'actions' | 'version' | 'plannedDurationMin'>
  ) {
    return request<StrengthDayPlan>(`/api/athletes/${athleteId}/strength-day-plan`, {
      method: 'PUT',
      body: JSON.stringify({ project, date, ...plan }),
    });
  },
  async downloadStrengthDayPlanTemplate() {
    const blob = await request<Blob>('/api/strength-day-plan/template', { responseType: 'xlsx' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '竞迹体能训练计划模板.xlsx';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  importStrengthDayPlan(project: Project, teamId: number, file: File, confirmedNames?: string[]) {
    const body = new FormData();
    body.append('file', file);
    if (confirmedNames?.length) body.append('confirmedNames', JSON.stringify(confirmedNames));
    const query = new URLSearchParams({ project, teamId: String(teamId) });
    return request<StrengthDayPlanImportResult>(`/api/strength-day-plan/import?${query}`, {
      method: 'POST',
      body,
    });
  },
  saveStrengthDayActual(
    athleteId: number,
    project: Project,
    date: string,
    version: number,
    sets: StrengthActualSet[],
    actualDurationMin: number | null,
    completionStatus: StrengthCompletionStatus,
    actualNote: string
  ) {
    return request<StrengthDayPlan>(`/api/athletes/${athleteId}/strength-day-actual`, {
      method: 'PUT',
      body: JSON.stringify({ project, date, version, sets, actualDurationMin, completionStatus, actualNote }),
    });
  },
  saveStrengthDayActualBatch(
    project: Project,
    date: string,
    rows: Array<{
      athleteId: number;
      version: number;
      status: StrengthCompletionStatus;
      note: string;
      sets: StrengthActualSet[];
      actualDurationMin: number | null;
    }>
  ) {
    return request<{ plans: Array<StrengthDayPlan & { athleteId: number }> }>('/api/strength-day-actual-batch', {
      method: 'PUT',
      body: JSON.stringify({ project, date, rows }),
    });
  },
  dailySrpe(
    athleteIds: number[],
    project: Project,
    from: string,
    to: string,
    signal?: AbortSignal
  ) {
    if (!athleteIds.length)
      return Promise.resolve({ days: [] as Array<{ date: string; srpe: number }> });
    const params = new URLSearchParams({ athleteIds: athleteIds.join(','), project, from, to });
    return request<{ days: Array<{ date: string; srpe: number; legacySrpe?: number }> }>(
      `/api/strength/daily-srpe?${params}`,
      { signal }
    );
  },
  trainingRecordTemplates(project: Project, team: string, signal?: AbortSignal) {
    return request<{
      templates: TrainingRecordTemplate[];
      commonNames: string[];
      names: string[];
      columns?: string[];
      athleteCount: number;
    }>(`/api/data-import/training-template?${new URLSearchParams({ project, team })}`, { signal });
  },
  saveTrainingRecordTemplate(
    project: Project,
    team: string,
    template: TrainingRecordTemplate,
    sourceName: string
  ) {
    return request<{ template: TrainingRecordTemplate }>(
      `/api/data-import/training-template?${new URLSearchParams({ project, team })}`,
      { method: 'PUT', body: JSON.stringify({ ...template, sourceName }) }
    );
  },
  saveTrainingTeamColumns(project: Project, team: string, names: string[], columns: string[]) {
    return request<{ names: string[]; columns: string[] }>(
      `/api/data-import/training-template/config?${new URLSearchParams({ project, team })}`,
      { method: 'PUT', body: JSON.stringify({ names, columns }) }
    );
  },
  async downloadTrainingRecordTemplate(project: Project, team: string) {
    const blob = await request<Blob>(
      `/api/data-import/training-template/download?${new URLSearchParams({ project, team })}`,
      { responseType: 'xlsx' }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `竞迹${team}训练记录模板.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  async downloadTestTemplate(
    project: Project,
    team: string,
    fields: TestTemplateField[],
    expected: string
  ) {
    const query = new URLSearchParams({ project, team });
    const blob = await request<Blob>(`/api/data-import/test-template/download?${query}`, {
      method: 'POST',
      body: JSON.stringify({ fields, expected }),
      responseType: 'xlsx',
      timeoutMs: 35_000,
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `竞迹${team}测试成绩模板.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  testTemplatePreview(project: Project, team: string, signal?: AbortSignal) {
    return request<TestTemplatePreview>(
      `/api/data-import/test-template?${new URLSearchParams({ project, team })}`,
      { signal, timeoutMs: 15_000 }
    );
  },
  saveNamedTestTemplate(
    project: Project,
    team: string,
    name: string,
    fields: TestTemplateField[],
    template?: NamedTestTemplate
  ) {
    const resource = template ? `/${encodeURIComponent(template.id)}` : '';
    return request<{ template: NamedTestTemplate }>(
      `/api/data-import/test-template/named${resource}?${new URLSearchParams({ project, team })}`,
      {
        method: template ? 'PUT' : 'POST',
        timeoutMs: 15_000,
        body: JSON.stringify({
          name,
          fields,
          ...(template ? { revision: template.revision } : {}),
        }),
      }
    );
  },
  testProjects(signal?: AbortSignal) {
    return request<TestProjectDirectory>('/api/data-import/test-template/projects', { signal });
  },
  importTestProjectLibrary(file: File) {
    const body = new FormData();
    body.set('file', file);
    return request<TestProjectLibraryImport>('/api/data-import/test-template/projects/import', {
      method: 'POST',
      body,
    });
  },
  saveTestProject(input: TestProjectInput, id?: string) {
    const resource = id ? `/${encodeURIComponent(id)}` : '';
    return request<{ project: TestProject }>(`/api/data-import/test-template/projects${resource}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(input),
    });
  },
  setTestProjectActive(id: string, active: boolean) {
    return request<{ active: boolean }>(
      `/api/data-import/test-template/projects/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify({ active }) }
    );
  },
  saveTestTemplateConfig(
    project: Project,
    team: string,
    input: ({ action: 'project' | 'team'; fields: TestTemplateField[] } | { action: 'inherit' }) & {
      expectedFields: TestTemplateField[];
    }
  ) {
    return request<
      Pick<TestTemplatePreview, 'source' | 'codes' | 'projectCodes' | 'fields' | 'projectFields'>
    >(`/api/data-import/test-template/config?${new URLSearchParams({ project, team })}`, {
      method: 'PUT',
      timeoutMs: 15_000,
      body: JSON.stringify(input),
    });
  },
  async dataImportMetrics(project: Project) {
    return request<{ metrics: Array<{ code: string; label: string; unit: string }> }>(
      `/api/data-import/metrics?${new URLSearchParams({ project })}`
    );
  },
  projectNameCatalog(signal?: AbortSignal) {
    return request<ProjectNameCatalog>('/api/data-management/project-catalog', { signal });
  },
  saveProjectCatalog(
    body: Omit<ProjectCatalogSettings, 'fields'> & {
      source: string;
      fields?: ProjectCatalogSettings['fields'];
    }
  ) {
    return request<{ message: string }>('/api/data-management/project-catalog/projects', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },
  saveProjectNameMapping(rule: ProjectNameMapping & { previousSource?: string }) {
    return request<{ message: string }>('/api/data-management/project-catalog/mappings', {
      method: 'PUT',
      body: JSON.stringify(rule),
    });
  },
  async dataManagementMetrics(project?: Project) {
    return request<{
      metrics: MetricDefinition[];
      references: Record<string, MetricReferences>;
      exerciseReferences: Record<string, ExerciseReferences>;
      mappingIssues: ImportMappingIssue[];
      conflictingAliasIds: number[];
      exercises: ExerciseDefinition[];
      aliases: Array<{
        alias: string;
        id: number;
        source: string;
        project: string;
        protocol: string;
        normalizedAlias: string;
        metricCode: string;
        canonicalLabel: string;
        unit: string;
        side: string;
      }>;
    }>(`/api/data-management/metrics${project ? `?project=${project}` : ''}`);
  },
  async saveExercise(entry: ExerciseDefinition, create: boolean) {
    return request<{ message: string }>(
      `/api/data-management/exercises/${encodeURIComponent(entry.code)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ ...entry, create }),
      }
    );
  },
  async updateDataManagementMetric(
    code: string,
    input: Pick<MetricDefinition, 'label' | 'unit'> &
      Partial<
        Pick<
          MetricDefinition,
          | 'domain'
          | 'projects'
          | 'direction'
          | 'valueKind'
          | 'protocol'
          | 'minimum'
          | 'maximum'
          | 'measurementMode'
          | 'trialMode'
          | 'displayPrecision'
        >
      > & { active: boolean; create?: boolean; previousCode?: string }
  ) {
    return request<{ message: string }>(
      `/api/data-management/metrics/${encodeURIComponent(code)}`,
      { method: 'PUT', body: JSON.stringify(input) }
    );
  },
  async saveMetricAlias(input: {
    id?: number;
    alias: string;
    metricCode: string;
    side?: string;
    source?: string;
    project?: string;
    protocol?: string;
  }) {
    return request<{ message: string }>('/api/data-management/metric-aliases', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },
  async dataManagementStandards(project?: Project) {
    return request<{
      evaluations: EvaluationStandard[];
      canManagePhysical: boolean;
      canEditPhysical: boolean;
      athlete: string[];
      training: { types: string[]; structures: string[]; zoneSystems: string[] };
      testing: string[];
      sources: string[];
      qualities: string[];
      retiredTables: string[];
    }>(`/api/data-management/standards${project ? `?project=${project}` : ''}`);
  },
  async specialTrainingOverview(
    from: string,
    to: string,
    project: Project,
    teamId: number | null,
    athleteId: number | null = null
  ) {
    const params = new URLSearchParams({ from, to, project });
    if (teamId) params.set('teamId', String(teamId));
    if (athleteId) params.set('athleteId', String(athleteId));
    return request<{
      training: SpecialTrainingAnalytics;
      teamTraining: SpecialTrainingAnalytics;
      athletes: SpecialTrainingAthlete[];
      selectedAthlete: SpecialTrainingAthlete | null;
      specialTestComparison: SpecialTestComparison | null;
    }>(`/api/special-training/overview?${params}`);
  },
  ergHistoryRows(query:import('../shared/erg-tests').ErgQuery) {
    const params=new URLSearchParams({details:'1',from:query.from,to:query.to,distance:String(query.distance),source:query.source??'all'});
    if(query.teamId) params.set('teamId',String(query.teamId));
    return request<import('../shared/erg-plan').ErgHistoryRow[]>('/api/special-tests/erg?'+params);
  },
  saveErgWorkbook(teamId: number | null, rows: (import('../server/data-import/ergometer-workbook').ErgRecord & { athleteId: number; replace: boolean })[]) {
    return request<{ conflicts: number[] }>('/api/special-tests/erg/batch', {
      method: 'POST', body: JSON.stringify({ teamId, rows }),
    });
  },
  ergTests(query:import('../shared/erg-tests').ErgQuery,entry?:{date:string;rows:import('../shared/erg-tests').ErgScore[]}){
const {from,to,distance,teamId,source}=query
const params=new URLSearchParams({from,to,distance:String(distance)})
if(teamId) params.set('teamId',String(teamId))
if(source) params.set('source',source)
return request<import('../shared/erg-tests').ErgResult[]>('/api/special-tests/erg?'+params,entry?{method:'POST',body:JSON.stringify({...query,...entry})}:{})
},
  async specialTests(
    from: string,
    to: string,
    project: Project,
    athleteId?: number,
    teamId?: number | null
  ) {
    const params = new URLSearchParams({ from, to, project });
    if (athleteId) params.set('athleteId', String(athleteId));
    if (teamId) params.set('teamId', String(teamId));
    return request<{ events: SpecialTestEvent[] }>(`/api/special-tests?${params}`);
  },
  async previewSpecialTests(file: File, project: Project) {
    const body = new FormData();
    body.append('file', file);
    body.append('project', project);
    return request<SpecialTestImportPreview>('/api/special-tests/import/preview', {
      method: 'POST',
      body,
    });
  },
  async commitSpecialTests(importId: string) {
    return request<{
      imported: number;
      events: number;
      skipped: number;
      conflicts?: Array<{ rowNumber: number; crewName: string }>;
    }>('/api/special-tests/import/commit', {
      method: 'POST',
      body: JSON.stringify({ importId }),
    });
  },
  savePlanForms(project:string,teamId:number,library:PlanLibrary){
    return request<PlanLibrary>('/api/team-plans/forms',{method:'PUT',body:JSON.stringify({project,teamId,...library})})
  },
  weekActual(id: number, change?: import('../shared/week-actual').ActualAction) {
    return request<import('../shared/week-actual').WeekActual>(`/api/team-plans/${id}/actual`,
      change ? { method: 'POST', body: JSON.stringify(change) } : {});
  },
  teamPlanWeek(query: TeamPlanWeekQuery, signal?: AbortSignal) {
    return request<{ plans: TeamPlan[]; library?:PlanLibrary; canEdit: boolean; coachNames: string[] }>(
      `/api/team-plans?${teamPlanWeekQuery(query)}`,
      { signal }
    );
  },
  teamPlanRange(
    query: { project: string; teamId: number; from: string; to: string },
    signal?: AbortSignal
  ) {
    const params = new URLSearchParams({ ...query, teamId: String(query.teamId) });
    return request<{ sessions: TeamPlanChartSession[] }>(`/api/team-plans?${params}`, { signal });
  },
  async downloadTeamPlanWeek(query: TeamPlanWeekQuery) {
    const blob = await request<Blob>(`/api/team-plans/template?${teamPlanWeekQuery(query)}`, {
      responseType: 'xlsx',
    });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = '竞迹专项周训练计划模板.xlsx';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  previewTeamPlanWeek(query: TeamPlanWeekQuery, file: File) {
    const body = new FormData();
    body.append('file', file);
    return request<{ input: TeamPlanInput; conflicts: Pick<TeamPlan, 'id' | 'revision'>[] }>(
      `/api/team-plans/import?${teamPlanWeekQuery(query)}`,
      { method: 'POST', body }
    );
  },
  saveTeamPlanWeek(teamId: number, input: TeamPlanInput, current?: TeamPlan) {
    return request<{ plan: TeamPlan }>(
      current ? `/api/team-plans/${current.id}` : '/api/team-plans',
      {
        method: current ? 'PUT' : 'POST',
        body: JSON.stringify({ ...input, teamId, revision: current?.revision }),
      }
    );
  },
  async downloadSpecialTestTemplate() {
    const response = await fetch('/api/special-tests/import/template', {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!response.ok) throw new Error('专项训练模板下载失败。');
    const blob = await response.blob();
    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = '竞迹专项训练导入模板.xlsx';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  },
  saveOrganization(input:{revision:number;entry:import('../shared/coach-organization').CoachIdentity}){
    return request<import('../shared/coach-organization').CoachOrganization>('/api/admin/coach-organization',{method:'PUT',body:JSON.stringify(input)});
  },
  async assignments() {
    return request<{
      organization:import('../shared/coach-organization').CoachOrganization;
      athletes: Array<Athlete & { coachIds: string }>;
      coaches: Array<{
        id: number;
        displayName: string;
        categories: CoachCategory[];
        workStatus: CoachWorkStatusRecord | null;
      }>;
    }>('/api/admin/assignments');
  },
  async updateAssignment(athleteId: number, region: string, city: string, county: string) {
    return request<{ updated: boolean }>(`/api/admin/assignments/${athleteId}`, {
      method: 'PUT',
      body: JSON.stringify({ region, city, county }),
    });
  },
  async registrations(status: 'pending' | 'approved' | 'rejected' = 'pending') {
    return request<{ requests: RegistrationRequest[]; pending: number }>(
      `/api/admin/registrations?status=${status}`
    );
  },
  async registrationApproval() {
    return request<{ enabled: boolean }>('/api/admin/registrations/approval');
  },
  async setRegistrationApproval(enabled: boolean) {
    return request<{ enabled: boolean }>('/api/admin/registrations/approval', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    });
  },
  async reviewRegistration(id: number, action: 'approve' | 'reject') {
    return request<{ message: string }>(`/api/admin/registrations/${id}/${action}`, {
      method: 'POST',
    });
  },
  async verifyRegistrationTeam(id: number, approved: boolean) {
    return request<{ message: string }>(`/api/admin/registrations/${id}/verify-team`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    });
  },
  async updateRegistrationTeam(id: number, project: string, team: string) {
    return request<{ message: string }>(`/api/admin/registrations/${id}/team`, {
      method: 'PUT',
      body: JSON.stringify({ project, team }),
    });
  },
  async renameRegistration(id: number, name: string) {
    return request<{ message: string; displayName: string }>(
      `/api/admin/registrations/${id}/name`,
      {
        method: 'PUT',
        body: JSON.stringify({ name }),
      }
    );
  },
  async accessAccounts() {
    return request<AccessPayload>('/api/access/accounts');
  },
  async createAccessAccount(input: {
    organization?:{revision:number;entry:import('../shared/coach-organization').CoachIdentity};
    username: string;
    password: string;
    displayName: string;
    role: Role;
    parentUserId: number;
    gender?: string;
    areas: AreaPermission[];
    projects: string[];
    teams: TeamPermission[];
    coachCategory?: CoachCategory;
  }) {
    return request<{ message: string; id: number }>('/api/access/accounts', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  async updateAccessAccount(
    id: number,
    input: {
      role: Role;
      parentUserId: number;
      areas: AreaPermission[];
      projects: string[];
      teams: TeamPermission[];
    }
  ) {
    return request<{ message: string }>(`/api/access/accounts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },
  async resetAccessAccountPassword(id: number, newPassword: string) {
    const body = resetAccountPasswordSchema.parse({ newPassword });
    return resetAccountPasswordResponseSchema.parse(
      await request<unknown>(`/api/access/accounts/${id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    );
  },
  async deleteAccessAccount(id: number) {
    return request<{ message: string }>(`/api/access/accounts/${id}`, { method: 'DELETE' });
  },
  async setAccessAccountStatus(id: number, active: boolean) {
    return request<{ message: string; active: boolean }>(`/api/access/accounts/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ active }),
    });
  },
  async updateCoachWorkStatus(id: number, status: CoachWorkStatus) {
    return request<{ message: string; workStatus: CoachWorkStatusRecord }>(
      `/api/admin/coaches/${id}/work-status`,
      { method: 'PUT', body: JSON.stringify({ status }) }
    );
  },
  async updateCoachCategory(id: number, categories: CoachCategory[]) {
    return request<{ message: string; categories: CoachCategory[] }>(
      `/api/admin/coaches/${id}/category`,
      {
        method: 'PUT',
        body: JSON.stringify({ categories }),
      }
    );
  },
  async auditLogs() {
    return request<{ logs: AuditLog[] }>('/api/access/audit-logs');
  },
};

export function getAiManagement(filters: URLSearchParams, signal: AbortSignal) {
  return request<AiManagementData>(`/api/ai-management?${filters}`, { signal });
}

export function saveAiSettings(settings: AiSettings) {
  return request<AiSettings>('/api/ai-management/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}
