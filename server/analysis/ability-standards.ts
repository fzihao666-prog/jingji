import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ERGOMETER_LEVELS } from '../../shared/champion-model.ts';
import { radarMetricAliases } from '../../shared/athlete-radar-model.ts';
import { abilityMeasurementKey, abilityMetricKind, ergometerType } from '../../shared/ability-model.ts';
import type { AbilityMeasurement, AbilityMetricInput, AbilityModelInput, AbilityStandard } from '../../shared/ability-model.ts';
import type { PhysicalReference } from '../../shared/physical-champion.ts';
import { PHYSICAL_CHAMPION_DIMENSIONS } from '../../shared/physical-champion.ts';
import { adultAt } from './physical-champion-service.ts';
import type { AbilityAthlete } from './ability-model-service.ts';
import { matchingAbilityReference } from './physical-champion-service.ts';
import { isOfficialBodyMeasurement } from '../core/body-measurement-quality.ts';

function seconds(raw: unknown) {
  const parts = /^(\d+):([0-5]\d(?:\.\d+)?)$/.exec(String(raw).trim());
  if (!parts) return null;
  const result = Number(parts[1]) * 60 + Number(parts[2]);
  return Number.isFinite(result) && result > 0 ? result : null;
}

function rowingStandard(db: DatabaseSync, athleteId: number, athlete: AbilityAthlete,
  model: AbilityModelInput, input: AbilityMetricInput, metric: AbilityMeasurement,
  date: string, weight?: number): AbilityStandard | undefined {
  if (athlete.project !== 'ROWING' || input.side !== 'center' || metric.direction !== 'lower_better') return;
  const { code } = input;
  const erg = ergometerType(code);
  const water = radarMetricAliases.rowing_on_water_time?.some(alias => alias === code);
  if (!erg && !water) return;
  const unit = metric.unit;
  const missing = (label: string) => ({ value: null, unit, label });
  if (!['s','秒', ...(erg === '30MIN_20SPM' ? ['s/500m','秒/500m'] : [])].includes(unit)) return missing('请核对计时单位');
  const gender = athlete.gender === '男' ? 'MALE' : athlete.gender === '女' ? 'FEMALE' : null;
  if (!gender) return missing('缺少性别');
  if (water) {
    const event = athlete.event.trim().toUpperCase().replace(/−/g,'-').replace(/-(?=_|$)/,'_MINUS').replace(/\+(?=_|$)/,'_PLUS');
    const match = /^(L?[MW][1248](?:X|_MINUS|_PLUS)?)(?:_(\d+))?$/.exec(event);
    if (!match || !match[1].replace(/^L/, '').startsWith(gender[0])) return missing('请核对船型和性别');
    const distances = new Set([...metric.protocol.matchAll(/(\d+)\s*(?:米|m\b)/gi)].map(m => m[1]));
    if (match[2]) distances.add(match[2]);
    if (distances.size !== 1) return missing('请核对比赛距离');
    const row = db.prepare('SELECT best_performance, event_name,competition FROM special_champion_models WHERE project=? AND event_code=? AND active=1')
      .get(athlete.project, match[1] + '_' + [...distances][0]);
    const value = seconds(row?.best_performance);
    return value ? { label: '赛事标杆', source: [row?.event_name,row?.competition].filter(Boolean).join(' · '), value, unit } : missing('无匹配赛事成绩');
  }
  if (!erg) return;
  const level = ERGOMETER_LEVELS.find(item => item.code === (model.ergLevel ?? 'INTERNATIONAL_EXCELLENT'));
  if (!level) return missing('请核对参考等级');
  if (!weight) {
    const rows = db.prepare(`SELECT weight_kg AS weight,quality,is_demo AS isDemo,source FROM athlete_body_measurements
      WHERE athlete_id=? AND measurement_date<=? AND weight_kg>0 AND quality='valid' AND is_demo=0
      ORDER BY measurement_date DESC,id DESC`).all(athleteId,date) as Array<{weight:number;quality:string;isDemo:number;source:string}>;
    weight = rows.find(isOfficialBodyMeasurement)?.weight;
  }
  if (!weight) return missing('缺少有效体重');
  const kg = Math.round(weight);
  const row = db.prepare(`SELECT standard_value FROM ergometer_champion_models WHERE project=? AND gender=? AND test_type=?
    AND body_weight_kg=? AND level_code=? AND active=1`).get(athlete.project,gender,erg,kg,level.code);
  const value = seconds(row?.standard_value);
  return value ? { label: '等级参考', source: level.label + ' · ' + kg + ' kg' + (erg === '30MIN_20SPM' ? ' · 每500米' : ''), value, unit }
    : missing('该体重档暂无等级参考');
}

function fallbackStandard(db: DatabaseSync, athleteId: number, athlete: AbilityAthlete,
  model: AbilityModelInput, input: AbilityMetricInput, metric: AbilityMeasurement, date: string,
  refs: PhysicalReference[], weight?: number): { display: AbilityStandard; relative?: boolean; identity?: string } {
  const { unit, protocol, protocolVersion, testContext, direction } = metric;
  const { code, side } = input;
  const empty = (label: string, unsupported?: string, unsupportedCode?: AbilityStandard['unsupportedCode']) => ({
    display: { label, value: null, unit, ...(unsupported && { unsupported, unsupportedCode }) },
  });
  const kind = model.kind ?? (abilityMetricKind(metric.testType) === 'fitness' ? 'fitness' : undefined);
  const builtIn = kind === 'special' ? rowingStandard(db,athleteId,athlete,model,input,metric,date,weight) : undefined;
  if (kind !== 'special') {
    const ref = matchingAbilityReference(refs, athlete, { code, side, unit, protocol, protocolVersion, testContext, date }, true, true);
    if (ref && ref.direction === direction) {
      return { display: { label: ref.sourceType === 'estimated' ? '手填参考' : '冠军标准', value: ref.value,
        unit: ref.unit, source: ref.sourceNote, physicalId: ref.id, revision: ref.revision,
        scope: [ref.gender,ref.event,ref.ageGroup,ref.position,ref.referenceLevel].filter(v => v !== 'open').join(' · ') || '项目通用' },
        relative: ref.weightRelative };
    }
  }
  // 没有可写入通道的指标明确标注原因，前端不再提供注定存不上的输入框。
  const unsupportedCode: AbilityStandard['unsupportedCode'] | '' = !kind
    ? 'model_kind'
    : direction === 'neutral'
      ? 'direction'
      : !metric.allowsTarget
        ? 'target'
        : '';
  const unsupported = !kind
    ? '该模型未标注测试类型，无法关联冠军标准。'
    : direction === 'neutral'
      ? '该指标未配置成绩好坏方向，无法设置冠军标准。'
      : !metric.allowsTarget
        ? '该指标不支持目标值，无法设置冠军标准。'
        : '';
  if (unsupported)
    return builtIn
      ? { display: { ...builtIn, unsupported: '该标准由赛事标杆或等级参考自动维护，不可手工修改。', unsupportedCode: 'auto' as const } }
      : empty('未配置', unsupported, unsupportedCode || undefined);
  if (!['男','女'].includes(athlete.gender ?? ''))
    return empty('缺少性别', '运动员档案缺少性别，无法确定冠军标准的适用范围。', 'gender');
  if (model.kind === 'fitness' && !testContext && side === 'center' && protocol &&
      adultAt(athlete.birthDate,date) && !/(轻量级|lightweight|\bLW)/i.test(athlete.event)) {
    const physicalGroup = JSON.stringify([athlete.gender,'open','open','adult','open','open']);
    const common = PHYSICAL_CHAMPION_DIMENSIONS.find(d => d.codes.some(c => c === code) &&
      d.protocol === protocol && !protocolVersion && d.measurementUnit === unit && d.direction === direction);
    const key = common?.key ?? 'custom:' + code;
    if (refs.some(ref => ref.gender === athlete.gender && ref.key === key && ref.ageGroup === 'adult' &&
        ref.event === 'open' && ref.position === 'open' && ref.referenceLevel === 'open' && ref.weightClass === 'open'))
      return empty('请核对参考版本或有效期');
    return {relative:common?.weightRelative,display:{label:'未配置',value:null,unit:common?.unit ?? unit,physicalGroup,
      physicalKey:common?.key,physicalCode:common ? undefined : code,scope:athlete.gender + ' · 成人组'}};
  }
  const event = kind === 'special' ? athlete.event : '';
  const identity = JSON.stringify([kind, athlete.gender, event, code, input.projectId ?? '', side,
    unit, protocol, protocolVersion, testContext, direction, metric.trialMode]);
  const row = db.prepare('SELECT value_num,revision FROM ability_test_references WHERE project=? AND identity_key=?')
    .get(athlete.project,identity);
  const token = createHash('sha256').update(JSON.stringify([athlete.project,identity])).digest('hex');
  if (!row && builtIn) return {identity,display:{...builtIn,token,revision:0,
    scope:[athlete.gender,event].filter(Boolean).join(' · ')}};
  return { identity, display: { label: row ? '手填参考' : '未配置', value: row ? Number(row.value_num) : null,
    unit, token, revision: Number(row?.revision ?? 0), scope: [athlete.gender,event].filter(Boolean).join(' · ') } };
}

/** 原有项目参考仅供回退。队伍模型的手填值按分组、测试快照和显示单位隔离，避免把倍体重当公斤。 */
export function abilityStandard(
  db: DatabaseSync, athleteId: number, athlete: AbilityAthlete,
  model: AbilityModelInput & { id?: string }, input: AbilityMetricInput,
  metric: AbilityMeasurement, date: string, refs: PhysicalReference[], weight?: number
): { display: AbilityStandard; relative?: boolean; identity?: string } {
  const base = fallbackStandard(db, athleteId, athlete, model, input, metric, date, refs, weight);
  if (!model.id || !athlete.teamId) return base;
  const { unit, label, value, source, unsupported, unsupportedCode } = base.display;
  const display = { unit, label, value, source, unsupported, unsupportedCode };
  if (unsupported || !metric.allowsTarget || metric.direction === 'neutral') {
    return { display, relative: base.relative };
  }
  if (!athlete.gender || !['男', '女'].includes(athlete.gender)) {
    return { display: { ...display, unsupported: '请先完善运动员性别。', unsupportedCode: 'gender' },
      relative: base.relative };
  }
  const kind = model.kind ?? 'fitness';
  const event = kind === 'special' ? athlete.event : '';
  const identity = JSON.stringify([
    'team-model', athlete.teamId, model.id, kind, athlete.gender, event,
    input.code, input.projectId ?? '', input.side, abilityMeasurementKey(metric), unit, !!base.relative,
  ]);
  const row = db.prepare('SELECT value_num,revision FROM ability_test_references WHERE project=? AND identity_key=?')
    .get(athlete.project, identity);
  const token = createHash('sha256').update(JSON.stringify([athlete.project, identity])).digest('hex');
  return {
    identity,
    relative: base.relative,
    display: {
      ...(row ? { label: '手填参考', value: Number(row.value_num), unit, source: '本队模型' } : display),
      token,
      revision: Number(row?.revision ?? 0),
      scope: [athlete.teamName, model.id === 'preview' ? '' : model.name, athlete.gender, event].filter(Boolean).join(' · '),
    },
  };
}
