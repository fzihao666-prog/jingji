import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Dumbbell,
  Ellipsis,
  Plus,
  Ruler,
  Settings2,
  Timer,
  Trash2,
  Trophy,
  Waves,
  Zap,
} from 'lucide-react';
import {
  abilityKindLabels,
  abilityMetricKey,
  ergometerType,
  type AbilityKind,
  type AbilityMetricAddition,
  type AbilityModelScope,
  type AbilityModelsPayload,
  type AbilityResult,
} from '../../shared/ability-model';
import {
  changeProjectStandard,
  hasNewMeasurement,
  invalidStandard,
  metricLabel,
  moveProject,
  newProjectDimension,
  removeProject,
  type DraftDimension,
} from './champion-draft';
import {
  championUnit,
  formatChampionValue,
  isTimedMetric,
  parseChampionValue,
} from './champion-values';
import { ChampionProjectPicker, type ChampionChoice } from './ChampionProjectPicker';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';
import './ChampionBuilder.css';

type Props = {
  title: string;
  kind: AbilityKind;
  teamName?: string;
  project?: string;
  name: string;
  nameField: RefObject<HTMLInputElement | null>;
  nameInvalid: boolean;
  onNameChange: (value: string) => void;
  scope: AbilityModelScope;
  group?: Pick<AbilityModelsPayload, 'gender' | 'event'>;
  scopeFields: ReactNode;
  dimensions: DraftDimension[];
  options: ChampionChoice[];
  nextKey: () => number;
  onChange: (dimensions: DraftDimension[]) => void;
  preview?: AbilityResult;
  loading: boolean;
  canEditStandards: boolean;
  pending: boolean;
  conflict: boolean;
  customOpen: boolean;
  onDraftChange: (active: boolean) => void;
  onAdvanced: () => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  messages: ReactNode;
};

function TrainingMark({ kind, project }: Pick<Props, 'kind' | 'project'>) {
  return (
    <svg
      className="jm-boat"
      aria-hidden="true"
      viewBox="0 0 190 58"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d="M5 43H54M27 48H86M94 48h77M55 53h54M144 53h19M156 38h30"
        opacity=".25"
        strokeWidth="1.5"
      />
      <path d="M80 11H43M89 16H63M37 27H12" strokeWidth="1.6" opacity=".23" />
      {kind === 'fitness' ? (
        <g transform="translate(111 26) rotate(-12)" strokeWidth="3.5">
          <path d="M-33 0H33M-43 0h-5M43 0h5" />
          {[-1, 1].map((side) => (
            <g key={side} transform={'scale(' + side + ' 1)'}>
              <rect x="24" y="-16" width="9" height="32" rx="3" />
              <rect x="34" y="-11" width="8" height="22" rx="2.5" />
            </g>
          ))}
        </g>
      ) : project === 'ROWING' ? (
        <>
          <path
            d="M19 36h159q-14 7-38 7H59q-27 0-40-7Z"
            fill="currentColor"
            stroke="none"
            opacity=".78"
          />
          <path d="m86 35 11-11 16 11-7-15 9-6M109 19l-13 4-14-3" strokeWidth="3.4" />
          <circle cx="119" cy="10" r="4.5" fill="currentColor" stroke="none" />
          <path d="m82 20 58 28" strokeWidth="1.8" />
          <path d="m130 43 8 2 13 6-4 5-12-7Z" fill="currentColor" stroke="none" />
        </>
      ) : (
        <g strokeWidth="3.5">
          <circle cx="128" cy="8" r="4" fill="currentColor" />
          <path d="M95 21l9-8 16 2 10 9 13-7M119 16l-15 11 15 4 11 13M104 27 92 40 74 38" />
        </g>
      )}
    </svg>
  );
}

function projectIcon(label: string, unit: string) {
  if (/功率|[wW]|瓦/.test(unit) || label.includes('功率')) return ['zap', Zap] as const;
  if (isTimedMetric(unit)) return ['timer', Timer] as const;
  if (/水上|桨|划距|游泳/.test(label)) return ['waves', Waves] as const;
  if (/力量|卧推|深蹲|硬拉|握力/.test(label) || /kg|千克/.test(unit))
    return ['strength', Dumbbell] as const;
  return ['size', Ruler] as const;
}

function projectRows({ dimensions, options, preview, group, loading, canEditStandards }: Props) {
  const catalog = new Map(options.map((item) => [item.key, item]));
  return dimensions.flatMap((axis, i) =>
    axis.metrics.flatMap((row, j) => {
      const { addition, selection, championStandard } = row;
      if (!selection && !addition) return [];
      const key = selection ? abilityMetricKey(selection) : undefined;
      const option = key ? catalog.get(key)?.metric : undefined;
      const measurement = addition ?? row.measurement ?? option?.measurement;
      const saved = preview?.dimensions[i]?.metrics.find((m) => abilityMetricKey(m) === key);
      const ref = championStandard?.reference ?? saved?.standard;
      const label = metricLabel(
        measurement?.label || saved?.label || axis.name,
        selection?.side ?? 'center'
      );
      const unit = addition?.unit ?? ref?.unit ?? measurement?.unit ?? '';
      const value =
        addition?.standard ??
        championStandard?.text ??
        (ref?.value == null ? '' : formatChampionValue(ref.value, unit));
      const direction = measurement?.direction;
      const rule =
        direction === 'higher_better'
          ? '越大越好'
          : direction === 'lower_better'
            ? isTimedMetric(unit)
              ? '用时越短越好'
              : '越小越好'
            : '仅记录成绩';
      const issue =
        ref?.unsupported ||
        (group && !['男', '女'].includes(group.gender ?? '')
          ? '需先完善运动员性别'
          : !addition && !option
            ? '目录里没有此项目，保留原有数据'
            : hasNewMeasurement(row, option?.measurement)
              ? '请在高级设置里先采用新版本'
              : direction === 'neutral'
                ? '该项目仅记录成绩'
                : '');
      const editable = canEditStandards && !issue && (!!addition || !!ref?.token);
      const detail = issue || (row.basisMode === 'team' ? rule + ' · 队伍目标评分' : rule);
      const placeholder = !canEditStandards
        ? '只读'
        : editable
          ? ref?.value != null
            ? '留空保留'
            : '待填写'
          : !issue && loading
            ? '读取中…'
            : '—';
      return [
        {
          i,
          j,
          row,
          key,
          label,
          unit,
          ref,
          value,
          editable,
          detail,
          placeholder,
          option,
          uid: axis.key + '-' + row.key,
          invalid: invalidStandard(parseChampionValue(value, unit)),
        },
      ];
    })
  );
}

export function ChampionBuilder(props: Props) {
  const {
    kind,
    teamName,
    project,
    scope,
    group,
    name,
    dimensions,
    onChange,
    options,
    pending,
    customOpen,
  } = props;
  const formId = useId();
  const [expanded, setExpanded] = useState(false);
  const [menu, setMenu] = useState<string>();
  const [picker, setPicker] = useState(!dimensions.length);
  const pickerArea = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const focusAfterAdd = useRef<number | null>(null);
  const keepPickerVisible = useRef(false);
  const rows = projectRows(props);
  const filled = rows.filter((item) => item.value.trim() && !item.invalid).length;
  const selected = new Set(rows.flatMap((item) => (item.key ? [item.key] : [])));
  const duplicateLabels = new Set(
    rows.filter((row, i) => rows.findIndex((x) => x.label === row.label) !== i).map((r) => r.label)
  );
  const atLimit = dimensions.length >= 20;
  const hasErg =
    kind === 'special' &&
    rows.some((item) => item.row.selection && ergometerType(item.row.selection.code));
  const groupName = [
    scope.gender ? scope.gender + '子' : '性别不限',
    kind === 'special' && (scope.event || '小项不限'),
  ]
    .filter(Boolean)
    .join(' · ');
  const currentGroup = [group?.gender && group.gender + '子', kind === 'special' && group?.event]
    .filter(Boolean)
    .join(' · ');
  const wider =
    (!scope.gender && group?.gender) || (kind === 'special' && !scope.event && group?.event);

  useLayoutEffect(() => {
    if (picker && keepPickerVisible.current) {
      pickerArea.current?.scrollIntoView({ block: 'nearest' });
      keepPickerVisible.current = false;
    }
    if (picker || focusAfterAdd.current === null) return;
    const input = document.getElementById(formId + '-' + focusAfterAdd.current);
    if (input instanceof HTMLInputElement && !input.disabled) input.focus();
    else {
      addButton.current?.focus();
      if (input && props.loading && props.canEditStandards) return;
    }
    focusAfterAdd.current = null;
  }, [picker, dimensions, formId, props.loading, props.canEditStandards]);

  function add(item: ChampionChoice | Omit<AbilityMetricAddition, 'code' | 'standard'>) {
    if (atLimit) return;
    const next = newProjectDimension(props.nextKey(), item);
    if (!('selection' in item) || focusAfterAdd.current === null) focusAfterAdd.current = next.key;
    onChange([...dimensions, next]);
    if (!('selection' in item)) setPicker(false);
  }

  function toggle(option: ChampionChoice) {
    const active = rows.find((r) => r.key === option.key);
    keepPickerVisible.current = true;
    if (active) {
      if (focusAfterAdd.current === dimensions[active.i].key) focusAfterAdd.current = null;
      onChange(removeProject(dimensions, active.i, active.j));
    } else add(option);
  }

  function editStandard(item: (typeof rows)[number], value: string) {
    const { row, i, j, ref } = item;
    if (row.addition) {
      const addition = { ...row.addition, standard: value };
      onChange(
        dimensions.map((axis, index) =>
          index !== i
            ? axis
            : {
                ...axis,
                metrics: axis.metrics.map((metric, m) =>
                  m === j ? { ...metric, addition } : metric
                ),
              }
        )
      );
    } else if (ref) {
      onChange(changeProjectStandard(dimensions, props.preview, ref, value));
    }
  }

  function openPicker() {
    setMenu(undefined);
    setPicker(true);
    requestAnimationFrame(() =>
      pickerArea.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
    );
  }

  return (
    <TemplatePreviewDialog
      title={props.title}
      subtitle={[teamName, abilityKindLabels[kind] + '训练'].filter(Boolean).join(' · ')}
      className="jm-window"
      headingIcon={
        <span className="jm-emblem">
          <Trophy size={23} aria-hidden />
        </span>
      }
      headingArt={<TrainingMark kind={kind} project={project} />}
      busy={pending}
      closeLabel={null}
      onClose={props.onCancel}
      footer={
        <>
          <div className="jm-count" role="status">
            已选 {rows.length} 项{props.canEditStandards && ' · 已填 ' + filled + ' 项标准'}
          </div>
          <div className="jm-ops">
            <button
              type="button"
              className="secondary-button"
              disabled={pending}
              onClick={props.onCancel}
            >
              取消
            </button>
            <button
              ref={saveButton}
              type="submit"
              form={formId}
              className="primary-button"
              data-action="save"
              disabled={pending || props.conflict || customOpen}
              aria-busy={pending}
            >
              <Check size={16} aria-hidden />
              {pending ? '保存中…' : '保存模型'}
            </button>
          </div>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={props.onSubmit}>
        <fieldset className="jm-fields" disabled={pending}>
          <div className="jm-info">
            <label className="jm-label">
              模型名称
              <input
                ref={props.nameField}
                value={name}
                maxLength={80}
                autoComplete="off"
                placeholder={kind === 'special' ? '如 冬训专项测试' : '如 冬训体能测试'}
                required
                aria-invalid={props.nameInvalid}
                onChange={(e) => props.onNameChange(e.target.value)}
              />
            </label>
            <div className="jm-label">
              适用分组
              <button
                type="button"
                className="secondary-button jm-group"
                aria-expanded={expanded}
                aria-label={'适用分组，' + groupName}
                disabled={!props.scopeFields}
                onClick={() => setExpanded(!expanded)}
              >
                <span>{groupName}</span>
                <ChevronDown size={16} aria-hidden />
              </button>
            </div>
            {expanded && <div className="jm-scope">{props.scopeFields}</div>}
            {wider && currentGroup && (
              <small className="jm-scope-note">
                手填标准仅用于本队当前分组（{currentGroup}）。
              </small>
            )}
          </div>
          <div className="jm-sheet">
            {rows.length > 0 && (
              <div className="jm-cols">
                <h3>测试项目</h3>
                <div>冠军标准{props.canEditStandards && <span>选填</span>}</div>
              </div>
            )}
            {rows.map((item) => {
              const { uid, row, i, j, label, unit, invalid, value, detail, option } = item;
              const axis = dimensions[i];
              const combined = axis.metrics.length > 1;
              const position = combined ? j : i;
              const count = combined ? axis.metrics.length : dimensions.length;
              const open = menu === uid;
              const [icon, Icon] = projectIcon(label, unit);
              const context =
                duplicateLabels.has(label) &&
                (option?.templateProjectName ||
                  option?.testProjectName ||
                  row.measurement?.protocol);
              function act(task: 'remove' | 1 | -1) {
                setMenu(undefined);
                onChange(
                  task === 'remove'
                    ? removeProject(dimensions, i, j)
                    : moveProject(dimensions, i, j, task)
                );
              }
              return (
                <div key={uid}>
                  {j === 0 && (combined || axis.name !== label.slice(0, 40)) && (
                    <div className="jm-group-label">{axis.name}</div>
                  )}
                  <div className="jm-line">
                    <div className="jm-identity">
                      <div className="jm-typeicon" data-kind={icon}>
                        <Icon size={19} aria-hidden />
                      </div>
                      <div className="jm-itemtext">
                        <strong>{label}</strong>
                        <small>
                          {context && context + ' · '}
                          {detail}
                        </small>
                      </div>
                    </div>
                    <label className="jm-value">
                      <input
                        type="text"
                        inputMode={isTimedMetric(unit) ? 'text' : 'decimal'}
                        id={formId + '-' + axis.key + (j ? '-' + j : '')}
                        value={value}
                        disabled={!item.editable}
                        aria-invalid={invalid}
                        aria-label={label + '冠军标准（' + championUnit(unit) + '）'}
                        title={isTimedMetric(unit) ? '可输入分:秒或总秒数' : undefined}
                        placeholder={item.placeholder}
                        onChange={(e) => editStandard(item, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                          e.preventDefault();
                          const fields = Array.from(
                            e.currentTarget.form!.querySelectorAll<HTMLInputElement>(
                              '.jm-value input:enabled'
                            )
                          );
                          (
                            fields[fields.indexOf(e.currentTarget) + 1] ?? saveButton.current
                          )?.focus();
                        }}
                        onBlur={(e) => {
                          const raw = e.target.value.trim();
                          const n = parseChampionValue(raw, unit);
                          if (
                            isTimedMetric(unit) &&
                            n != null &&
                            !invalidStandard(n) &&
                            !raw.includes(':')
                          ) {
                            const formatted = formatChampionValue(n, unit);
                            if (parseChampionValue(formatted, unit) === n)
                              editStandard(item, formatted);
                          }
                        }}
                      />
                      <span>{championUnit(unit)}</span>
                    </label>
                    <button
                      className="secondary-button jm-more"
                      type="button"
                      aria-label={label + '，更多操作'}
                      aria-expanded={open}
                      onClick={() => setMenu(open ? undefined : uid)}
                    >
                      <Ellipsis size={16} aria-hidden />
                    </button>
                    {open && (
                      <div className="jm-tools">
                        {count > 1 && (
                          <>
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={position === 0}
                              onClick={() => act(-1)}
                            >
                              <ArrowUp size={16} aria-hidden />
                              {combined ? '组内上移' : '上移'}
                            </button>
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={position === count - 1}
                              onClick={() => act(1)}
                            >
                              <ArrowDown size={16} aria-hidden />
                              {combined ? '组内下移' : '下移'}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="secondary-button"
                          data-action="danger"
                          onClick={() => act('remove')}
                        >
                          <Trash2 size={16} aria-hidden />
                          移除
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {!picker && (
              <button
                ref={addButton}
                onBlur={() => {
                  focusAfterAdd.current = null;
                }}
                className="secondary-button jm-add"
                type="button"
                onClick={openPicker}
              >
                <Plus size={16} aria-hidden />
                添加测试项目
              </button>
            )}
          </div>
          {picker && (
            <div className="jm-picker" ref={pickerArea}>
              <ChampionProjectPicker
                options={options}
                selected={selected}
                onToggle={toggle}
                onCreate={add}
                onClose={() => setPicker(false)}
                onDraftChange={props.onDraftChange}
                atLimit={atLimit}
              />
            </div>
          )}
          <div className="jm-extra">
            <button
              type="button"
              className="secondary-button jm-advanced"
              onClick={props.onAdvanced}
              disabled={customOpen}
            >
              <Settings2 size={16} aria-hidden />
              高级设置
            </button>
            {hasErg && <small className="jm-note">可在高级设置调整测功仪参考等级</small>}
          </div>
        </fieldset>
        {props.messages}
      </form>
    </TemplatePreviewDialog>
  );
}
