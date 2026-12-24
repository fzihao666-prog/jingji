import { ArrowDown, ArrowUp, X } from 'lucide-react';

export type TemplateProjectSelection = {
  id: string;
  name: string;
  options: Array<{ code: string; label: string; unit: string; selected: boolean }>;
};

export function TestTemplateProjectList({
  projects,
  disabled,
  onMove,
  onRemove,
  onToggle,
  onMoveMetric,
}: {
  projects: TemplateProjectSelection[];
  disabled: boolean;
  onMove: (id: string, neighbor: string, direction: -1 | 1) => void;
  onRemove: (id: string) => void;
  onToggle: (id: string, code: string, selected: boolean) => void;
  onMoveMetric: (id: string, code: string, neighbor: string) => void;
}) {
  return (
    <ol className="test-template-selected-projects" aria-label="已选测试项目顺序">
      {projects.map(({ id, name, options }, index) => {
        const included = options.filter((option) => option.selected);
        return (
          <li key={id}>
            <div className="test-template-project-heading">
              <div className="test-template-project-label">
                <strong>{name}</strong>
                <small>{included.length} 个指标</small>
              </div>
              <div className="test-template-project-actions">
                <button
                  type="button"
                  className="secondary-button"
                  aria-label={`上移测试项目：${name}`}
                  disabled={disabled || index === 0}
                  onClick={() => onMove(id, projects[index - 1].id, -1)}
                >
                  <ArrowUp size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  aria-label={`下移测试项目：${name}`}
                  disabled={disabled || index === projects.length - 1}
                  onClick={() => onMove(id, projects[index + 1].id, 1)}
                >
                  <ArrowDown size={16} aria-hidden />
                </button>
                <button data-action="danger"
                  type="button"
                  className="secondary-button"
                  aria-label={`移除测试项目：${name}`}
                  disabled={disabled}
                  onClick={() => onRemove(id)}
                >
                  <X size={16} aria-hidden />
                </button>
              </div>
            </div>
            <details className="test-template-project-options">
              <summary aria-label={`调整${name}的指标`}>调整指标</summary>
              <ul>
                {options.map(({ code, label, unit, selected }) => {
                  const position = included.findIndex((option) => option.code === code);
                  return (
                    <li key={code}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={disabled}
                          onChange={(event) => onToggle(id, code, event.target.checked)}
                        />
                        {unit ? `${label}（${unit}）` : label}
                      </label>
                      {selected && included.length > 1 && (
                        <div className="test-template-project-actions">
                          <button
                            type="button"
                            className="secondary-button"
                            aria-label={`前移${name}的${label}`}
                            disabled={disabled || position === 0}
                            onClick={() => onMoveMetric(id, code, included[position - 1].code)}
                          >
                            <ArrowUp size={16} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className="secondary-button"
                            aria-label={`后移${name}的${label}`}
                            disabled={disabled || position === included.length - 1}
                            onClick={() => onMoveMetric(id, code, included[position + 1].code)}
                          >
                            <ArrowDown size={16} aria-hidden />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          </li>
        );
      })}
    </ol>
  );
}
