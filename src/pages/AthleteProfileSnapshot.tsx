import { Trophy, UserRound, UsersRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { formatAthleteNumber } from '../../shared/athlete-number';
import { formatBirthDate } from '../../shared/age';
import {
  formatTrainingYears,
  resolveTrainingStartMonth,
  trainingYearsFromDate,
  trainingYearsFromMonth,
} from '../../shared/training-years';
import { projectLabel } from '../../shared/projects';
import ProtectedAthletePhoto from '../components/ProtectedAthletePhoto';
import type { Athlete, OverviewPayload } from '../types';
import { formatNumber } from '../utils';
import type { ProfileResult } from './athlete-profile-snapshot';
import { InlineProfileField, type ProfileKey } from './InlineProfileField';
import './AthleteProfileSnapshot.css';

type Row = { label: string; value: ReactNode };

function display(value: string | number | null | undefined) {
  return typeof value === 'number' ? String(value) : value?.trim() || '未记录';
}

function quantity(value: number | null, unit: string, digits = 1) {
  return value === null ? '未记录' : `${formatNumber(value, digits)} ${unit}`;
}

function dataMessage(status: ProfileResult<unknown>['status'], empty = '暂无数据') {
  if (status === 'loading') return '读取中…';
  if (status === 'error') return '读取失败';
  return empty;
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="profile-summary-rows">
      {rows.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AthleteProfileSnapshot({
  athlete,
  observer,
  age,
  asOf,
  canEdit,
  canEditOwnPosition,
  onChanged,
  overview,
}: {
  athlete: Athlete;
  observer: boolean;
  age: number | null;
  asOf: string;
  canEdit: boolean;
  canEditOwnPosition: boolean;
  onChanged: () => void;
  overview: ProfileResult<{ overview: OverviewPayload }>;
}) {
  const [active, setActive] = useState<ProfileKey | null>(null);
  function field(
    id: ProfileKey,
    label: string,
    value: ReactNode,
    measurement?: { date: string; value: number } | null
  ) {
    if (!canEdit && !(id === 'athletePosition' && canEditOwnPosition)) return value;
    return (
      <InlineProfileField
        {...{ athlete, id, label, active, setActive, onChanged, measurement, asOf }}
        own={canEditOwnPosition}
      >
        {value}
      </InlineProfileField>
    );
  }
  const overviewData = overview.data?.overview;
  const profile = overviewData?.profiles.find((item) => item.athleteId === athlete.id);
  const showOriginUnit = !observer && !profile?.originIsDemo;
  const event = athlete.eventItem?.trim();
  const projectEvent = [projectLabel(athlete.project), event].filter(Boolean).join(' · ');
  const teamName = athlete.teamId ? athlete.team?.trim() : undefined;
  const coach = athlete.coaches?.trim() || athlete.headCoaches?.trim();
  const measurements = profile?.recordedAnthropometrics;
  const trainingYears =
    trainingYearsFromDate(athlete.startSportDate, asOf) ??
    trainingYearsFromMonth(
      athlete.trainingStartMonth ??
        resolveTrainingStartMonth(athlete.startSportDate, athlete.trainingStartYear),
      asOf
    );
  const best = athlete.bestResult?.trim()
    ? [athlete.bestResultEvent?.trim(), athlete.bestResult.trim(), athlete.bestResultDate]
        .filter(Boolean)
        .join(' · ')
    : null;
  return (
    <div className="profile-first-screen">
      <p className="visually-hidden" role="status">
        {overview.status === 'loading'
          ? '正在读取运动员综合快照'
          : overview.status === 'error'
            ? '运动员综合快照读取失败'
            : overview.status === 'ready'
              ? `${athlete.name}的综合快照已更新`
              : ''}
      </p>
      <section className="profile-snapshot" aria-label="运动员综合快照">
        <div className="profile-snapshot-top">
          <div className="profile-identity">
            <div className="profile-photo">
              <ProtectedAthletePhoto
                athlete={athlete}
                alt={`${athlete.name}的头像`}
                fallback={<span aria-hidden="true">{athlete.name.slice(0, 1)}</span>}
              />
            </div>
            <div>
              <div className="profile-identity-name">
                <h2>{field('name', '姓名', athlete.name)}</h2>
                <span>
                  <span className="visually-hidden">运动员编号 </span>
                  {athlete.athleteNumber || formatAthleteNumber(athlete.id)}
                </span>
              </div>
              <p className="profile-identity-project">{projectEvent}</p>
            </div>
          </div>
          <div className="profile-competition">
            <h3>
              <Trophy size={18} aria-hidden="true" />
              竞赛与成绩
            </h3>
            <Rows
              rows={[
                {
                  label: '备战赛事',
                  value: field('currentEvent', '备战赛事', display(athlete.currentEvent)),
                },
                {
                  label: '备战阶段',
                  value: field('trainingPhase', '备战阶段', display(athlete.trainingPhase)),
                },
                {
                  label: '档案最好成绩',
                  value: field('bestResult', '档案最好成绩', best ?? '未记录'),
                },
              ]}
            />
          </div>
        </div>
        <div className="profile-details">
          <div className="profile-detail">
            <h3>
              <UserRound size={18} aria-hidden="true" />
              基本信息
            </h3>
            <Rows
              rows={[
                { label: '性别', value: field('gender', '性别', display(athlete.gender)) },
                { label: '年龄', value: age === null ? '未记录' : `${age} 岁` },
                {
                  label: '训练年限',
                  value: field(
                    'trainingStartMonth',
                    '起训年月',
                    formatTrainingYears(trainingYears) ?? '未记录'
                  ),
                },
                { label: '所属队伍', value: display(teamName) },
                ...(
                  [
                    ['身高', measurements?.height, 'cm'],
                    ['体重', measurements?.weight, 'kg'],
                  ] as const
                ).map(([label, measurement, unit]) => ({
                  label,
                  value:
                    overview.status !== 'ready'
                      ? dataMessage(overview.status)
                      : field(
                          label === '身高' ? 'heightCm' : 'weightKg',
                          label,
                          measurement ? (
                            <>
                              {quantity(measurement.value, unit)} <small>{measurement.date}</small>
                            </>
                          ) : (
                            '未记录'
                          ),
                          measurement
                        ),
                })),
                {
                  label: '出生日期',
                  value: field(
                    'birthDate',
                    '出生日期',
                    formatBirthDate(athlete.birthDate || athlete.birthMonth)
                  ),
                },
              ]}
            />
          </div>
          <div className="profile-detail">
            <h3>
              <UsersRound size={18} aria-hidden="true" />
              组织与角色
            </h3>
            <Rows
              rows={[
                { label: '所属队伍', value: display(teamName) },
                {
                  label: '代表单位',
                  value: field(
                    'representativeUnit',
                    '代表单位',
                    display(athlete.representativeUnit)
                  ),
                },
                ...(showOriginUnit
                  ? [
                      {
                        label: '输送单位',
                        value: field('originUnit', '输送单位', display(athlete.originUnit)),
                      },
                    ]
                  : []),
                { label: '负责教练', value: display(coach) },
                { label: '项目 / 小项', value: field('eventItem', '小项', projectEvent) },
                {
                  label: '位置号位',
                  value: field('athletePosition', '位置号位', display(athlete.athletePosition)),
                },
              ]}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
