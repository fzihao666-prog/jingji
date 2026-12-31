import { z } from 'zod';
import { db } from '../core/db.ts';
import { isValidIsoDate } from '../core/date-utils.ts';

export const rehabDate = z.string().refine(isValidIsoDate);
const score = z.number().int().min(0).max(10).nullable();
export const rehabRecordFields = z.strictObject({
  injuryId: z.number().int().positive().nullable(),
  serviceDate: rehabDate,
  treatment: z.string().trim().max(12000),
  assessment: z.string().trim().max(8000),
  minutes: z.number().int().min(0).max(1440).nullable(),
  painBefore: score,
  painAfter: score,
  condition: z.string().trim().max(300),
  reviewDate: rehabDate.nullable(),
});

type RecordFields = z.infer<typeof rehabRecordFields>;

export function rehabInjury(athleteId: number, injuryId: number) {
  return db
    .prepare(
      `
    SELECT id, injury_name AS name, body_part AS part, side, onset_date AS date
    FROM injury_records WHERE id = ? AND athlete_id = ? AND record_type = 'formal'
  `
    )
    .get(injuryId, athleteId) as
    { id: number; name: string; part: string; side: string; date: string } | undefined;
}

export function insertRehabRecord(
  athleteId: number,
  userId: number,
  requestId: string,
  record: RecordFields
) {
  return Number(
    db
      .prepare(
        `
    INSERT INTO rehab_records
      (injury_id, service_date, treatment, assessment, minutes, pain_before, pain_after, condition,
       review_date, athlete_id, created_by, updated_by, request_id, last_request_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
      )
      .run(
        record.injuryId,
        record.serviceDate,
        record.treatment,
        record.assessment,
        record.minutes,
        record.painBefore,
        record.painAfter,
        record.condition,
        record.reviewDate,
        athleteId,
        userId,
        userId,
        requestId,
        requestId
      ).lastInsertRowid
  );
}
