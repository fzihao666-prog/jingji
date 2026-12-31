export const rehabFileLimit = 4;
export const rehabFileBytes = 6 * 1024 * 1024;

export type RehabAttachment = { id: number; name: string; mime: string };

export type RehabRecord = {
  id: number;
  athleteId: number;
  athleteName: string;
  injuryId: number | null;
  injuryName: string | null;
  injuryPart: string | null;
  injurySide: string | null;
  serviceDate: string;
  treatment: string;
  assessment: string;
  minutes: number | null;
  painBefore: number | null;
  painAfter: number | null;
  condition: string;
  reviewDate: string | null;
  author: string;
  updatedBy: string;
  revision: number;
  attachments: RehabAttachment[];
};

export type RehabRecordInput = Pick<
  RehabRecord,
  | 'injuryId'
  | 'serviceDate'
  | 'treatment'
  | 'assessment'
  | 'minutes'
  | 'painBefore'
  | 'painAfter'
  | 'condition'
  | 'reviewDate'
> & { requestId: string; recordId?: number; revision?: number };

export type RehabImportPerson = {
  id: number;
  name: string;
  birthDate: string;
  gender: string;
};

export type RehabImportInjury = {
  id: number;
  athleteId: number;
  label: string;
};

export const rehabImportLabels = {
  serviceDate: '服务日期',
  treatment: '治疗内容',
  assessment: '当次评估',
  minutes: '时长（分钟）',
  painBefore: '治疗前疼痛',
  painAfter: '治疗后疼痛',
  condition: '测量条件',
  reviewDate: '下次复查',
} as const;

export type RehabImportValues = Record<keyof typeof rehabImportLabels, string>;

export type RehabImportEdit = {
  row: number;
  athleteId?: number;
  injuryId?: number | null;
  values?: Partial<RehabImportValues>;
};

export type RehabImportRow = {
  row: number;
  sourceName: string;
  sourceNumber: string;
  athleteId: number | null;
  injuryId: number | null;
  serviceDate: string;
  summary: string;
  values: RehabImportValues;
  invalidInjury: boolean;
  errors: string[];
  status: 'ready' | 'error' | 'duplicate' | 'imported';
};

export type RehabImportPreview = {
  rows: RehabImportRow[];
  people: RehabImportPerson[];
  injuries: RehabImportInjury[];
};

export type RehabImportReceipt = RehabImportPreview & {
  created: number;
  duplicates: number;
  unwritten: number;
};
