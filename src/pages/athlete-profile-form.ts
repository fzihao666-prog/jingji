import type { Athlete } from '../types';
import {
  mergeAthleteProfileNotes,
  readAthleteProfileNotes,
} from '../../shared/athlete-profile-notes';
import { resolveTrainingStartMonth } from '../../shared/training-years';

type AthleteForm = {
  name: string;
  gender: string;
  birthDate: string;
  birthMonth: string;
  ethnicity: string;
  phone: string;
  bloodType: string;
  emergencyContact: string;
  emergencyPhone: string;
  education: string;
  technicalLevel: string;
  athletePosition: string;
  healthStatus: string;
  bestResult: string;
  eventItem: string;
  representativeUnit: string;
  bestResultEvent: string;
  bestResultDate: string;
  nativePlace: string;
  homeAddress: string;
  project: string;
  team: string;
  region: string;
  city: string;
  county: string;
  athleteStatus: string;
  trainingStartMonth: string;
  trainingRestriction: string;
  trainingVenue: string;
  currentEvent: string;
  trainingPhase: string;
  campPeriod: string;
  originPlace: string;
  originUnit: string;
  originCoach: string;
  specialties: string;
  notes: string;
  username: string;
  password: string;
  createAccount: boolean;
};

export const blankForm: AthleteForm = {
  name: '',
  gender: '',
  birthDate: '',
  birthMonth: '',
  ethnicity: '汉族',
  phone: '',
  bloodType: '',
  emergencyContact: '',
  emergencyPhone: '',
  education: '',
  technicalLevel: '',
  athletePosition: '',
  healthStatus: '健康',
  bestResult: '',
  eventItem: '',
  representativeUnit: '',
  bestResultEvent: '',
  bestResultDate: '',
  nativePlace: '',
  homeAddress: '',
  project: '',
  team: '',
  region: '',
  city: '',
  county: '',
  athleteStatus: '在训',
  trainingStartMonth: '',
  trainingRestriction: '',
  trainingVenue: '',
  currentEvent: '',
  trainingPhase: '',
  campPeriod: '',
  originPlace: '',
  originUnit: '',
  originCoach: '',
  specialties: '',
  notes: '',
  username: '',
  password: '',
  createAccount: false,
};

export function formFromAthlete(athlete: Athlete): AthleteForm {
  return {
    ...blankForm,
    ...Object.fromEntries(
      Object.keys(blankForm).map((key) => [key, String(athlete[key as keyof Athlete] ?? '')])
    ),
    ...readAthleteProfileNotes(athlete.notes ?? ''),
    birthMonth: athlete.birthMonth ?? '',
    trainingStartMonth:
      athlete.trainingStartMonth ??
      resolveTrainingStartMonth(athlete.startSportDate, athlete.trainingStartYear) ??
      '',
    username: '',
    password: '',
    createAccount: false,
  } as AthleteForm;
}

export function profilePayload(form: AthleteForm, editingAthlete: Athlete | null) {
  const { birthMonth: _birthMonth, trainingRestriction, trainingStartMonth, ...profile } = form;
  const storedNotes = editingAthlete?.notes ?? '';
  const originalNotes = readAthleteProfileNotes(storedNotes);
  const notesChanged = profile.notes !== originalNotes.notes;
  const storedStartMonth = editingAthlete
    ? (editingAthlete.trainingStartMonth ??
      resolveTrainingStartMonth(editingAthlete.startSportDate, editingAthlete.trainingStartYear) ??
      '')
    : '';
  return {
    ...profile,

    notes: mergeAthleteProfileNotes(notesChanged ? profile.notes : storedNotes, {
      birthMonth: originalNotes.birthMonth || undefined,
      trainingRestriction:
        notesChanged || trainingRestriction !== originalNotes.trainingRestriction
          ? trainingRestriction
          : undefined,
    }),
    startSportDate: editingAthlete?.startSportDate ?? '',
    trainingStartMonth: trainingStartMonth !== storedStartMonth ? trainingStartMonth : undefined,
  };
}
