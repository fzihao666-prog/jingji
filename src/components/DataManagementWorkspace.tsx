import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Save, Search, X } from 'lucide-react';

export type ManagementRow = {
  key: string;
  cells: ReactNode[];
  searchable: string[];
  filters?: string[][];
  open?: () => void;
};

export function ManagementTable({
  title,
  columns,
  rows,
  filters = [],
  actions,
  rowActions = true,
  rowActionLabel = '查看',
}: {
  title: string;
  columns: string[];
  rows: ManagementRow[];
  filters?: { label: string; options: [string, string][] }[];
  actions?: ReactNode;
  rowActions?: boolean;
  rowActionLabel?: string;
}) {
  const titleId = useId();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const keyword = search.trim().normalize('NFKC').toLowerCase();
  const results = rows.filter(
    (row) =>
      row.searchable.some((value) => value.normalize('NFKC').toLowerCase().includes(keyword)) &&
      selected.every((value, index) => !value || row.filters?.[index]?.includes(value))
  );

  return (
    <section className="management-workspace" aria-labelledby={titleId}>
      <div className="management-toolbar">
        <h2 id={titleId}>{title}</h2>
        <div className="management-actions">{actions}</div>
      </div>
      <div className="management-filters">
        <label className="management-search">
          <span>搜索{title}</span>
          <span>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="输入关键词"
            />
          </span>
        </label>
        {filters.map(({ label, options }, index) => (
          <label key={label}>
            {label}
            <select
              value={selected[index] ?? ''}
              onChange={(event) => {
                const next = [...selected];
                next[index] = event.target.value;
                setSelected(next);
              }}
            >
              <option value="">全部</option>
              {options.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div
        className="management-table-scroll"
        role="region"
        aria-label={`${title}列表`}
        tabIndex={0}
      >
        <table className="management-table" aria-labelledby={titleId}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
              {rowActions && <th scope="col">操作</th>}
            </tr>
          </thead>
          <tbody>
            {results.map((row) => (
              <tr key={row.key}>
                {row.cells.map((cell, index) =>
                  index === 0 ? (
                    <th scope="row" key={columns[index]}>
                      {cell}
                    </th>
                  ) : (
                    <td key={columns[index]}>{cell}</td>
                  )
                )}
                {rowActions && (
                  <td>
                    {row.open && (
                      <button
                        className="secondary-button"
                        type="button"
                        aria-haspopup="dialog"
                        aria-label={`${rowActionLabel}${row.searchable[0]}`}
                        onClick={row.open}
                      >
                        {rowActionLabel}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {!results.length && (
              <tr>
                <td colSpan={columns.length + Number(rowActions)}>
                  {rows.length ? '没有符合条件的结果。' : '暂无记录。'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="management-result-count" role="status">
        显示 {results.length} / {rows.length} 项
      </p>
    </section>
  );
}

export function ManagementDrawer({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  wide?: boolean;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    heading.current?.focus();
  }, [title]);
  const dismiss = () => {
    if (!ref.current?.querySelector('form[aria-busy="true"]')) close();
  };
  return (
    <dialog
      ref={ref}
      className={`management-drawer${wide ? ' management-drawer-wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header>
        <h2 ref={heading} id={titleId} tabIndex={-1}>
          {title}
        </h2>
        <button className="secondary-button" type="button" aria-label="关闭详情" onClick={dismiss}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="management-drawer-content">{children}</div>
    </dialog>
  );
}

export function ManagementForm({
  children,
  save,
  close,
  onSaved,
  submitLabel = '保存',
  secondaryAction,
  canSave = true,
}: {
  children: ReactNode;
  save: () => Promise<unknown>;
  close: () => void;
  onSaved: () => void;
  submitLabel?: string;
  secondaryAction?: ReactNode;
  canSave?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLParagraphElement>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !canSave) return;
    setPending(true);
    setError('');
    try {
      await save();
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。');
      requestAnimationFrame(() => ref.current?.focus());
      setPending(false);
    }
  }
  return (
    <form className="management-form" aria-busy={pending || undefined} onSubmit={submit}>
      <fieldset disabled={pending}>
        {children}
        <div className="management-actions management-form-actions">
          <button className="primary-button" type="submit" disabled={!canSave}>
            <Save size={16} aria-hidden="true" />
            {pending ? '保存中…' : submitLabel}
          </button>
          <button className="secondary-button" type="button" onClick={close}>
            取消
          </button>
          {secondaryAction}
        </div>
      </fieldset>
      {error && (
        <p className="management-error" role="alert" tabIndex={-1} ref={ref}>
          {error}
        </p>
      )}
    </form>
  );
}

export function ManagementDetails({
  title,
  fields,
}: {
  title: string;
  fields: [string, ReactNode][];
}) {
  return (
    <section className="management-details">
      <h3>{title}</h3>
      <dl>
        {fields.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function ManagementStatus({ value }: { value: string | boolean }) {
  const label = typeof value === 'boolean' ? (value ? '启用' : '停用') : value;
  const tone = ['启用', '已匹配', '可正式对标'].includes(label)
    ? 'positive'
    : ['待处理', '草案', '冲突', '仅供参考'].includes(label)
      ? 'caution'
      : 'neutral';
  return (
    <span className="management-status" data-tone={tone}>
      {label}
    </span>
  );
}
