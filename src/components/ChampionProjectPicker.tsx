import { useRef, useState, type KeyboardEvent } from 'react';
import { Check, Plus, Search } from 'lucide-react';
import type {
  AbilityMetricAddition,
  AbilityMetricInput,
  AbilityMetricOption,
} from '../../shared/ability-model';
import { testMeasurementSideLabels, testTrialModeLabels } from '../../shared/test-template';
import { championUnit, isTimedMetric } from './champion-values';
import './ChampionProjectPicker.css';

export type ChampionChoice = {
  metric: AbilityMetricOption;
  side: AbilityMetricInput['side'];
  selection: Pick<AbilityMetricInput, 'code' | 'projectId' | 'side'>;
  key: string;
};
type CustomProject = Omit<AbilityMetricAddition, 'code' | 'standard'>;
type Props = {
  options: ChampionChoice[];
  selected: ReadonlySet<string>;
  onToggle: (option: ChampionChoice) => void;
  onCreate: (item: CustomProject) => void;
  onClose: () => void;
  onDraftChange: (active: boolean) => void;
  atLimit: boolean;
};

const normalize = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function championProjectOptions(options: ChampionChoice[], query: string) {
  const keyword = normalize(query);
  const counts = new Map<string, number>();
  const rows = options.map((option) => {
    const { metric, side } = option;
    const { label, unit, protocol, protocolVersion, trialMode, direction } = metric.measurement;
    const name = [label, testMeasurementSideLabels[side]].filter(Boolean).join(' · ');
    counts.set(name, (counts.get(name) ?? 0) + 1);
    const rule =
      direction === 'neutral' ? '不评价' : direction === 'lower_better' ? '越小越好' : '越大越好';
    const detail = [
      championUnit(unit),
      rule,
      trialMode !== 'single' && testTrialModeLabels[trialMode],
    ];
    const context = [
      metric.templateProjectName || metric.testProjectName,
      protocol,
      protocolVersion,
    ].filter((part) => part && !name.includes(part));
    const search = [name, unit, metric.domain, ...detail, ...context].filter(Boolean).join(' ');
    return { option, name, detail, context, search };
  });
  // 先在完整目录中判断重名，避免搜索过滤后丢失区分测试口径的信息。
  return rows
    .filter(({ search }) => !keyword || normalize(search).includes(keyword))
    .map(({ option, name, detail, context }) => ({
      option,
      name,
      hint: [...detail, ...(counts.get(name)! > 1 ? context : [])].filter(Boolean).join(' · '),
    }));
}

export function customProjectIssue(label: string, unit: string) {
  if (!label.trim()) return '请填写项目名称。';
  if (!unit.trim()) return '请填写项目单位。';
  if (!/^[\p{L}\p{N}\p{M}%‰°℃℉·./^*()+⁻− -]+$/u.test(unit.trim()))
    return '请检查单位，例如米、秒或 kg。';
  return '';
}

export function ChampionProjectPicker({
  options,
  selected,
  onToggle,
  onClose,
  onCreate,
  onDraftChange,
  atLimit,
}: Props) {
  const [query, setQuery] = useState('');
  const [custom, setCustom] = useState(false);
  const [label, setLabel] = useState('');
  const [unit, setUnit] = useState('');
  const [direction, setDirection] = useState<CustomProject['direction']>();
  const [error, setError] = useState('');
  const labelRef = useRef<HTMLInputElement>(null);
  const unitRef = useRef<HTMLInputElement>(null);
  const rule = direction ?? (isTimedMetric(unit) ? 'lower_better' : 'higher_better');
  const matches = custom ? [] : championProjectOptions(options, query);

  function toggleCustom(active: boolean) {
    if (active) {
      setLabel(query.trim().slice(0, 80));
      setUnit('');
      setDirection(undefined);
    }
    setError('');
    setCustom(active);
    onDraftChange(active);
  }

  function create() {
    if (atLimit) return;
    const issue = customProjectIssue(label, unit);
    if (issue) {
      setError(issue);
      (label.trim() ? unitRef : labelRef).current?.focus();
      return;
    }
    toggleCustom(false);
    onCreate({ label: label.trim(), unit: unit.trim(), direction: rule });
  }

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (custom) toggleCustom(false);
      else if (query) setQuery('');
      else onClose();
    }
    // 这里嵌在模型表单中，回车只处理当前项目。
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    event.stopPropagation();
    if (custom) {
      if (event.target === labelRef.current && label.trim()) unitRef.current?.focus();
      else create();
    } else if (event.target.type === 'checkbox') {
      event.target.click();
    } else if (matches.length === 1 && !atLimit && !selected.has(matches[0].option.key)) {
      onToggle(matches[0].option);
    }
  }

  return (
    <section className="champion-project-picker" aria-label="添加测试项目" onKeyDown={keyDown}>
      {custom ? (
        <div className="champion-custom-project">
          <label>
            项目名称
            <input
              ref={labelRef}
              autoFocus
              maxLength={80}
              placeholder="如 10 桨冲刺距离"
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
                setError('');
              }}
            />
          </label>
          <label>
            单位
            <input
              ref={unitRef}
              maxLength={24}
              placeholder="如米、秒"
              value={unit}
              onChange={(e) => {
                setUnit(e.target.value);
                setError('');
              }}
            />
          </label>
          <label>
            成绩方向
            <select
              value={rule}
              onChange={(e) =>
                setDirection(e.target.value === 'lower_better' ? 'lower_better' : 'higher_better')
              }
            >
              <option value="higher_better">越大越好</option>
              <option value="lower_better">越小越好</option>
            </select>
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="champion-custom-actions">
            <button type="button" className="secondary-button" onClick={() => toggleCustom(false)}>
              返回
            </button>
            <button type="button" className="primary-button" disabled={atLimit} onClick={create}>
              <Plus size={16} aria-hidden />
              加入模型
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="champion-pick-bar">
            <label className="champion-pick-search">
              <Search size={16} aria-hidden />
              <input
                type="search"
                autoComplete="off"
                placeholder="搜索测试项目"
                aria-label="搜索测试项目"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="secondary-button"
              disabled={atLimit}
              onClick={() => toggleCustom(true)}
            >
              <Plus size={16} aria-hidden />
              自定义项目
            </button>
          </div>
          {matches.length ? (
            <div className="champion-pick-options">
              {matches.map(({ option, name, hint }) => {
                const checked = selected.has(option.key);
                return (
                  <label key={option.key}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={atLimit && !checked}
                      onChange={() => onToggle(option)}
                    />
                    <strong>{name}</strong>
                    <small>{hint}</small>
                  </label>
                );
              })}
            </div>
          ) : (
            <p role="status">
              {options.length ? '没有匹配的测试项目。' : '暂无现有项目，可直接自定义。'}
            </p>
          )}
          <div className="champion-pick-end">
            {atLimit && <small role="status">已达上限，请先移除项目再添加。</small>}
            <button type="button" className="secondary-button" onClick={onClose}>
              <Check size={16} aria-hidden />
              完成选择
            </button>
          </div>
        </>
      )}
    </section>
  );
}
