import { useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Search } from 'lucide-react';
import { normalizeMetricName } from '../../shared/import-metric-choice';
import { TemplatePreviewColumns } from './TemplatePreviewDialog';

export type TestTemplateChoice = {
  id: string;
  name: string;
  indicators: string[];
};

export function searchTestTemplateChoices(choices: readonly TestTemplateChoice[], query: string) {
  const keyword = normalizeMetricName(query);
  if (!keyword) return [];
  const matches = choices.flatMap((choice) => {
    const name = normalizeMetricName(choice.name);
    if (name.startsWith(keyword)) return [{ choice, rank: name === keyword ? 0 : 1 }];
    if (name.includes(keyword)) return [{ choice, rank: 2 }];
    if (choice.indicators.some((indicator) => normalizeMetricName(indicator).includes(keyword)))
      return [{ choice, rank: 3 }];
    return [];
  });
  return matches
    .sort((left, right) => left.rank - right.rank)
    .slice(0, 8)
    .map(({ choice }) => choice);
}

export function TestTemplateColumnPicker({
  headers,
  fixedColumns,
  choices,
  disabled,
  onChoose,
  inputRef,
}: {
  headers: readonly string[];
  fixedColumns: number;
  choices: readonly TestTemplateChoice[];
  disabled: boolean;
  onChoose: (id: string) => boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const listId = useId();
  const localInput = useRef<HTMLInputElement>(null);
  const input = inputRef ?? localInput;
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const matches = searchTestTemplateChoices(choices, query);
  const expanded = !disabled && focused && Boolean(query.trim());
  const index = Math.min(active, matches.length - 1);
  const optionId = (position: number) => `${listId}-${position}`;

  function choose(choice: TestTemplateChoice) {
    if (!onChoose(choice.id)) return;
    setQuery('');
    setActive(0);
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      setFocused(false);
      return;
    }
    if (!matches.length) return;
    if (event.key === 'Enter' && expanded) {
      event.preventDefault();
      choose(matches[index]);
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setFocused(true);
      const next = expanded
        ? Math.max(0, Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
        : 0;
      setActive(next);
      requestAnimationFrame(() =>
        document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
      );
    }
  }

  return (
    <div className="test-template-diy">
      <TemplatePreviewColumns
        headers={headers}
        fixedColumns={fixedColumns}
        busy={disabled}
        endCell={
          <div className="test-template-search">
            <Search size={16} aria-hidden />
            <input
              ref={input}
              type="text"
              role="combobox"
              aria-label="搜索并添加测试项目"
              aria-autocomplete="list"
              aria-expanded={expanded}
              aria-controls={expanded ? listId : undefined}
              aria-activedescendant={expanded && index >= 0 ? optionId(index) : undefined}
              placeholder="输入测试名称"
              autoComplete="off"
              value={query}
              disabled={disabled}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
                setFocused(true);
              }}
              onKeyDown={handleKey}
            />
          </div>
        }
      />
      {expanded && (
        <div className="test-template-suggestions">
          <ul role="listbox" id={listId} aria-label="匹配的测试项目">
            {matches.map((choice, position) => (
              <li
                key={choice.id}
                id={optionId(position)}
                role="option"
                aria-selected={position === index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(choice)}
              >
                <strong>{choice.name}</strong>
                <small>{choice.indicators.join('、')}</small>
              </li>
            ))}
          </ul>
          {!matches.length && <p role="status">未找到可加入的测试项目。</p>}
        </div>
      )}
    </div>
  );
}
