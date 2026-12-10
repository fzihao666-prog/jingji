import { Pencil, Save, Upload, UserRound } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ageAtBirthMonth, formatBirthDate } from '../../shared/age';
import { formatAthleteNumber } from '../../shared/athlete-number';
import {
  mergeAthleteProfileNotes,
  readAthleteProfileNotes,
} from '../../shared/athlete-profile-notes';
import { currentTrainingDate, resolveTrainingStartMonth } from '../../shared/training-years';
import { TECHNICAL_LEVELS } from '../../shared/athlete-technical-level';
import { projectLabel } from '../../shared/projects';
import { PROVINCES, PROVINCE_CITIES } from '../../shared/regions';
import { api } from '../api';
import ProtectedAthletePhoto from '../components/ProtectedAthletePhoto';
import type { Athlete, BodyCompositionRecord, ProjectTeam } from '../types';
import { BodyCompositionDialog } from './BodyCompositionDialog';
import './AthleteProfileEditor.css';

const HEALTH_OPTIONS = ['健康', '观察', '训练受限', '康复中'];
const ATHLETE_STATUS_OPTIONS = ['在训', '集训', '休整', '离队'];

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

const blankForm: AthleteForm = {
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

function formFromAthlete(athlete: Athlete): AthleteForm {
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

type Props = {
  athlete: Athlete | null;
  defaultAthlete?: Athlete;
  availableTeams?: ProjectTeam[];
  canCreateAccount?: boolean;
  onClose: () => void;
  onSaved: (result: { athleteId: number; message: string; openProfile: boolean }) => void;
};

export function AthleteProfileEditor({
  athlete: editingAthlete,
  defaultAthlete,
  availableTeams,
  canCreateAccount,
  onClose,
  onSaved,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const photoFormatId = useId();
  const [form, setForm] = useState(() => {
    if (editingAthlete) return formFromAthlete(editingAthlete);
    const initialTeam =
      availableTeams?.find(
        (team) => team.project === defaultAthlete?.project && team.name === defaultAthlete?.team
      ) ?? (availableTeams?.length === 1 ? availableTeams[0] : undefined);
    return {
      ...blankForm,
      project: initialTeam?.project || '',
      team: initialTeam?.name || '',
      region: defaultAthlete?.region || '',
      city: defaultAthlete?.city || '',
      county: defaultAthlete?.county || '',
    };
  });
  const [loadedTeams, setLoadedTeams] = useState<ProjectTeam[]>();
  const [teamError, setTeamError] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [measurements, setMeasurements] = useState<BodyCompositionRecord[] | null>(null);
  const [measurementsLoading, setMeasurementsLoading] = useState(false);
  const [measurementsError, setMeasurementsError] = useState('');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [editingBirthDate, setEditingBirthDate] = useState(false);
  const age = ageAtBirthMonth(form.birthDate || form.birthMonth, currentTrainingDate());
  const teams = availableTeams ?? loadedTeams;
  const selectedFormTeam = teams?.find(
    (team) => team.name === form.team && team.project === form.project
  );

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  useEffect(() => {
    if (availableTeams || editingAthlete) return;
    let active = true;
    api.adminTeams().then(
      ({ teams }) => {
        if (active) setLoadedTeams(teams);
      },
      () => {
        if (active) setTeamError('队伍列表读取失败，请重新打开编辑。');
      }
    );
    return () => {
      active = false;
    };
  }, [availableTeams, editingAthlete]);

  useEffect(() => {
    if (photoPreview) return () => URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  function choosePhoto(file: File | null) {
    setPhotoFile(file);
    setPhotoPreview(file ? URL.createObjectURL(file) : '');
  }

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  async function editMeasurements() {
    if (!editingAthlete || measurementsLoading) return;
    setMeasurementsLoading(true);
    setMeasurementsError('');
    try {
      const { history } = await api.getBodyCompositionHistory(editingAthlete.id);
      if (dialog.current?.open) setMeasurements(history);
    } catch (error) {
      if (dialog.current?.open) {
        setMeasurementsError(error instanceof Error ? error.message : '无法读取测量记录，请重试。');
      }
    } finally {
      setMeasurementsLoading(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || measurementsLoading) return;
    if (!editingAthlete && !selectedFormTeam) {
      setSaveError('请选择有效的所属队伍。');
      return;
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const openProfile =
      !editingAthlete && submitter instanceof HTMLButtonElement && submitter.value === 'profile';
    const { birthMonth: _birthMonth, trainingRestriction, trainingStartMonth, ...profile } = form;
    const storedNotes = editingAthlete?.notes ?? '';
    const originalNotes = readAthleteProfileNotes(storedNotes);
    const notesChanged = profile.notes !== originalNotes.notes;
    const storedStartMonth = editingAthlete
      ? (editingAthlete.trainingStartMonth ??
        resolveTrainingStartMonth(
          editingAthlete.startSportDate,
          editingAthlete.trainingStartYear
        ) ??
        '')
      : '';
    const payload = {
      ...profile,
      project: selectedFormTeam?.project ?? form.project,
      team: selectedFormTeam?.name ?? form.team,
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

    setSaving(true);
    setSaveError('');
    const message = editingAthlete
      ? '运动员资料已更新。'
      : form.createAccount
        ? '运动员及登录账号已创建。'
        : '运动员档案已创建，暂未创建登录账号。';
    let athleteId: number | undefined;
    try {
      if (editingAthlete) {
        athleteId = editingAthlete.id;
        await api.updateAthlete(athleteId, payload);
      } else {
        athleteId = (await api.createAthlete(payload)).id;
        if (height || weight) {
          await api.saveBodyComposition(athleteId, {
            measurementDate: currentTrainingDate(),
            heightCm: height ? Number(height) : undefined,
            weightKg: weight ? Number(weight) : undefined,
          });
        }
      }
      if (photoFile) await api.uploadAthletePhoto(athleteId, photoFile);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '运动员资料保存失败。';
      if (!editingAthlete && athleteId !== undefined) {
        dismiss();
        onSaved({ athleteId, message: `${message} 补充资料保存失败。${detail}`, openProfile });
        return;
      }
      setSaveError(detail);
      setSaving(false);
      return;
    }

    dismiss();
    onSaved({ athleteId, message, openProfile });
  }

  const profileDialog = (
    <dialog
      ref={dialog}
      className="athlete-editor-modal"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) dismiss();
      }}
    >
      <header>
        <h2 id={titleId}>{editingAthlete ? '编辑运动员资料' : '新增运动员'}</h2>
        {editingAthlete && (
          <p>
            {editingAthlete.name} ·{' '}
            {editingAthlete.athleteNumber || formatAthleteNumber(editingAthlete.id)}
          </p>
        )}
      </header>
      <form onSubmit={save}>
        <div className="athlete-editor-scroll">
          <fieldset className="athlete-editor-sections" disabled={saving}>
            <section>
              <h3>基本资料</h3>
              <div className="athlete-editor-basics">
                <div className="athlete-form-grid">
                  <label>
                    <span>姓名*</span>
                    <input
                      value={form.name}
                      onChange={(event) => setForm({ ...form, name: event.target.value })}
                      required
                    />
                  </label>
                  <label>
                    <span>性别</span>
                    <select
                      value={form.gender}
                      onChange={(event) => setForm({ ...form, gender: event.target.value })}
                    >
                      <option value="">暂不填写</option>
                      <option>男</option>
                      <option>女</option>
                    </select>
                  </label>
                  {!form.birthDate && form.birthMonth && !editingBirthDate ? (
                    <div className="athlete-editor-field athlete-editor-birth-date-field">
                      <span>出生日期</span>
                      <button type="button" className="athlete-date-control"
                        aria-label={`出生日期 ${formatBirthDate(form.birthMonth)}，补充具体日期`}
                        onClick={() => setEditingBirthDate(true)}>
                        {formatBirthDate(form.birthMonth)}
                      </button>
                      <small className="athlete-date-hint">可补充具体日期</small>
                    </div>
                  ) : (
                    <label>
                      <span>出生日期</span>
                      <input
                        type="date"
                        autoFocus={editingBirthDate}
                        max={currentTrainingDate()}
                        value={form.birthDate || (editingBirthDate && form.birthMonth ? `${form.birthMonth}-01` : '')}
                        onChange={(event) => setForm({
                          ...form,
                          birthDate: event.target.value,
                          birthMonth: editingAthlete?.birthDate ? '' : form.birthMonth,
                        })}
                      />
                      {editingBirthDate && !form.birthDate && <small className="athlete-date-hint">{formatBirthDate(form.birthMonth)}，可补充具体日期</small>}
                    </label>
                  )}
                  <label className="athlete-readonly-field">
                    <span>年龄</span>
                    <output aria-live="polite">{age === null ? '—' : `${age} 岁`}</output>
                  </label>
                  {!editingAthlete && (
                    <>
                      <label>
                        <span>身高（cm）</span>
                        <input
                          type="number"
                          min="80"
                          max="260"
                          step="any"
                          value={height}
                          onChange={(event) => setHeight(event.target.value)}
                        />
                      </label>
                      <label>
                        <span>体重（kg）</span>
                        <input
                          type="number"
                          min="20"
                          max="220"
                          step="any"
                          value={weight}
                          onChange={(event) => setWeight(event.target.value)}
                        />
                      </label>
                    </>
                  )}
                </div>
                <div className="athlete-editor-photo">
                  <div className="athlete-editor-portrait">
                    {photoPreview ? (
                      <img src={photoPreview} alt="运动员照片预览" />
                    ) : editingAthlete ? (
                      <ProtectedAthletePhoto
                        athlete={editingAthlete}
                        alt="运动员照片"
                        fallback={<UserRound size={26} aria-hidden="true" />}
                      />
                    ) : (
                      <UserRound size={26} aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <label className="secondary-button athlete-editor-photo-picker">
                      <Upload size={16} aria-hidden="true" />
                      {photoPreview || editingAthlete?.photoUrl ? '更换照片' : '上传照片'}
                      <input
                        className="visually-hidden"
                        type="file"
                        accept="image/jpeg,image/png"
                        aria-describedby={photoFormatId}
                        onChange={(event) => choosePhoto(event.target.files?.[0] || null)}
                      />
                    </label>
                    <small id={photoFormatId}>JPG / PNG</small>
                  </div>
                </div>
              </div>
              {editingAthlete && (
                <div className="athlete-editor-measurements">
                  <div>
                    <h4>身高与体重</h4>
                    <p>按测量日期单独保存</p>
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    aria-disabled={measurementsLoading}
                    onClick={editMeasurements}
                  >
                    <Pencil size={16} aria-hidden="true" />
                    编辑测量记录
                  </button>
                  <p className="visually-hidden" role="status">
                    {measurementsLoading ? '正在读取测量记录' : ''}
                  </p>
                  {measurementsError && (
                    <p className="athlete-editor-measurements-error" role="alert">
                      {measurementsError}
                    </p>
                  )}
                </div>
              )}
            </section>
            <section>
              <h3>队伍与训练</h3>
              <div className="athlete-form-grid">
                {editingAthlete ? (
                  <label className="athlete-editor-span-two athlete-readonly-field">
                    <span>所属队伍与运动项目</span>
                    <output>
                      {[form.team, projectLabel(editingAthlete.project)]
                        .filter(Boolean)
                        .join(' · ') || '未记录'}
                    </output>
                  </label>
                ) : (
                  <label className="athlete-editor-span-two">
                    <span>所属队伍与运动项目*</span>
                    <select
                      value={selectedFormTeam?.id || ''}
                      disabled={!teams}
                      onChange={(event) => {
                        const team = teams?.find((team) => team.id === Number(event.target.value));
                        setForm({
                          ...form,
                          team: team?.name || '',
                          project: team?.project || '',
                        });
                      }}
                      required
                    >
                      <option value="">
                        {teams || teamError ? '请选择队伍' : '正在读取队伍…'}
                      </option>
                      {teams?.map((team) => (
                        <option key={team.id} value={team.id}>
                          {team.name}（{projectLabel(team.project)}）
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="athlete-editor-team-coach">
                  <span>负责教练</span>
                  <p>
                    {editingAthlete
                      ? editingAthlete.coaches || editingAthlete.headCoaches || '暂无负责教练'
                      : '随所属队伍确定'}
                  </p>
                </div>
                <label>
                  <span>代表单位</span>
                  <input
                    maxLength={120}
                    value={form.representativeUnit}
                    onChange={(event) =>
                      setForm({ ...form, representativeUnit: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>具体小项</span>
                  <input
                    maxLength={120}
                    value={form.eventItem}
                    onChange={(event) => setForm({ ...form, eventItem: event.target.value })}
                  />
                </label>
                <label>
                  <span>位置号位</span>
                  <input
                    value={form.athletePosition}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        athletePosition: event.target.value,
                      })
                    }
                    maxLength={40}
                    placeholder="例如：舵手、1号位、左桨"
                  />
                </label>
                <label>
                  <span>训练状态</span>
                  <select
                    value={form.athleteStatus}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        athleteStatus: event.target.value,
                      })
                    }
                  >
                    {ATHLETE_STATUS_OPTIONS.map((status) => (
                      <option key={status}>{status}</option>
                    ))}
                  </select>
                </label>
                {editingAthlete ? (
                  <label className="athlete-readonly-field">
                    <span>身体状态</span>
                    <output>{form.healthStatus || '健康'}</output>
                  </label>
                ) : (
                  <label>
                    <span>身体状态</span>
                    <select
                      value={form.healthStatus}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          healthStatus: event.target.value,
                        })
                      }
                    >
                      {HEALTH_OPTIONS.map((status) => (
                        <option key={status}>{status}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  <span>技术等级</span>
                  <select
                    value={form.technicalLevel}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        technicalLevel: event.target.value,
                      })
                    }
                  >
                    <option value="">未填写</option>
                    {TECHNICAL_LEVELS.map((level) => (
                      <option key={level}>{level}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>初始训练时间</span>
                  <input
                    type="month"
                    pattern="[1-9][0-9]{3}-(0[1-9]|1[0-2])"
                    placeholder="YYYY-MM"
                    value={form.trainingStartMonth}
                    onChange={(event) =>
                      setForm({ ...form, trainingStartMonth: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>训练场地</span>
                  <input
                    value={form.trainingVenue}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        trainingVenue: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="athlete-editor-span-two">
                  <span>优势项</span>
                  <input
                    value={form.specialties}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        specialties: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="wide">
                  <span>当前训练限制</span>
                  <input
                    value={form.trainingRestriction}
                    onChange={(event) =>
                      setForm({ ...form, trainingRestriction: event.target.value })
                    }
                  />
                </label>
              </div>
            </section>
            <section>
              <h3>竞赛与成绩</h3>
              <div className="athlete-form-grid">
                <label>
                  <span>备战赛事</span>
                  <input
                    value={form.currentEvent}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        currentEvent: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  <span>备战阶段</span>
                  <input
                    value={form.trainingPhase}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        trainingPhase: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  <span>集训时间</span>
                  <input
                    value={form.campPeriod}
                    onChange={(event) => setForm({ ...form, campPeriod: event.target.value })}
                  />
                </label>
                <label>
                  <span>最好成绩</span>
                  <input
                    value={form.bestResult}
                    onChange={(event) => setForm({ ...form, bestResult: event.target.value })}
                  />
                </label>
                <label>
                  <span>最好成绩对应赛事</span>
                  <input
                    maxLength={120}
                    value={form.bestResultEvent}
                    onChange={(event) => setForm({ ...form, bestResultEvent: event.target.value })}
                  />
                </label>
                <label>
                  <span>成绩日期</span>
                  <input
                    type="date"
                    value={form.bestResultDate}
                    onChange={(event) => setForm({ ...form, bestResultDate: event.target.value })}
                  />
                </label>
              </div>
            </section>
            <section>
              <h3>地区与输送</h3>
              <div className="athlete-form-grid">
                <label>
                  <span>省份</span>
                  <select
                    value={form.region}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        region: event.target.value,
                        city: '',
                        county: '',
                      })
                    }
                  >
                    <option value="">暂不填写</option>
                    <option value="未设置">暂不填写</option>
                    {PROVINCES.map((province) => (
                      <option key={province}>{province}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>城市</span>
                  <select
                    value={form.city}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        city: event.target.value,
                        county: '',
                      })
                    }
                  >
                    <option value="">暂不填写</option>
                    {form.city === '未设置' && <option value="未设置">暂不填写</option>}
                    {(PROVINCE_CITIES[form.region] || []).map((city) => (
                      <option key={city}>{city}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>区县</span>
                  <input
                    value={form.county}
                    onChange={(event) => setForm({ ...form, county: event.target.value })}
                    placeholder="可稍后补充"
                  />
                </label>
                <label>
                  <span>输送地</span>
                  <input
                    value={form.originPlace}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        originPlace: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  <span>输送单位</span>
                  <input
                    value={form.originUnit}
                    onChange={(event) => setForm({ ...form, originUnit: event.target.value })}
                  />
                </label>
                <label>
                  <span>输送教练</span>
                  <input
                    value={form.originCoach}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        originCoach: event.target.value,
                      })
                    }
                  />
                </label>
              </div>
            </section>
            <section>
              <h3>备注</h3>
              <div className="athlete-form-grid">
                <label className="wide">
                  <span className="visually-hidden">备注</span>
                  <textarea
                    value={form.notes}
                    onChange={(event) => setForm({ ...form, notes: event.target.value })}
                    rows={3}
                  />
                </label>
              </div>
            </section>
            {!editingAthlete && canCreateAccount && (
              <section>
                <h3>账号</h3>
                <div className="athlete-form-grid">
                  <label className="wide">
                    <span>登录账号</span>
                    <select
                      value={form.createAccount ? 'yes' : 'no'}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          createAccount: event.target.value === 'yes',
                          username: '',
                          password: '',
                        })
                      }
                    >
                      <option value="no">暂不创建账号</option>
                      <option value="yes">同时创建运动员账号</option>
                    </select>
                  </label>
                  {form.createAccount && (
                    <>
                      <label>
                        <span>登录账号*</span>
                        <input
                          value={form.username}
                          onChange={(event) =>
                            setForm({ ...form, username: event.target.value.toLowerCase() })
                          }
                          placeholder="字母、数字或下划线"
                          required
                        />
                      </label>
                      <label>
                        <span>初始密码*</span>
                        <input
                          type="password"
                          value={form.password}
                          onChange={(event) => setForm({ ...form, password: event.target.value })}
                          placeholder="至少8位，含字母和数字"
                          required
                        />
                      </label>
                    </>
                  )}
                </div>
              </section>
            )}
          </fieldset>
        </div>
        {(saveError || teamError) && (
          <p className="athlete-editor-error" role="alert">
            {saveError || teamError}
          </p>
        )}
        <footer>
          <button type="button" className="secondary-button" onClick={dismiss} disabled={saving}>
            取消
          </button>
          <button
            type="submit"
            className={editingAthlete ? 'primary-button' : 'secondary-button'}
            disabled={saving || measurementsLoading || (!editingAthlete && !teams)}
          >
            <Save size={16} aria-hidden="true" />
            {saving ? '保存中…' : editingAthlete ? '保存' : '保存资料'}
          </button>
          {!editingAthlete && (
            <button
              type="submit"
              value="profile"
              className="primary-button"
              disabled={saving || !teams}
            >
              保存并查看表现
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );

  return (
    <>
      {profileDialog}
      {editingAthlete && measurements && (
        <BodyCompositionDialog
          athlete={editingAthlete}
          history={measurements}
          defaultDate={currentTrainingDate()}
          onClose={() => setMeasurements(null)}
          onSaved={() =>
            onSaved({
              athleteId: editingAthlete.id,
              message: '身体成分已更新。',
              openProfile: false,
            })
          }
        />
      )}
    </>
  );
}
