import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import './TestTemplatePanel.css';

function wrapDialogFocus(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  const stops = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      'button, input, select, textarea, a[href], summary, [tabindex]'
    )
  ).filter((element) =>
    element.tabIndex >= 0 &&
    !element.matches(':disabled') &&
    !element.closest('[inert]') &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === 'visible'
  );
  const first = stops[0];
  const last = stops.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey ? active === first || !stops.includes(active as HTMLElement) : active === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export function TemplatePreviewDialog({ title, busy, onClose, preview, children, className, subtitle, footer, headingIcon, headingArt, footerClose = false, closeLabel = '关闭预览' }: {
  footerClose?: boolean;
  title: string;
  busy: boolean;
  onClose: () => void;
  preview?: ReactNode;
  closeLabel?: string | null;
  headingIcon?: ReactNode;
  headingArt?: ReactNode;
  className?: string;
  subtitle?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const modal = dialog.current;
    const trigger = document.activeElement;
    modal?.showModal();
    heading.current?.focus();
    return () => {
      modal?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={dialog} className={className ? `template-preview-dialog ${className}` : 'template-preview-dialog'} aria-labelledby={titleId} onKeyDown={wrapDialogFocus} onCancel={event => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <header className="template-preview-heading">
        {headingIcon}
        <div>
          <h2 ref={heading} tabIndex={-1} id={titleId}>{title}</h2>
          {subtitle && <p className="template-preview-subtitle">{subtitle}</p>}
        </div>
        {headingArt}
        {!footerClose && closeLabel && <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{closeLabel}</button>}
      </header>
      {preview && <div className="template-preview-pinned">{preview}</div>}
      <div className="template-preview-body test-template-panel">{children}</div>
      {footer && <footer className="template-preview-footer">{footer}</footer>}
    </dialog>
  );
}

export function TemplatePreviewColumns({ headers, fixedColumns = headers.length, onRemove, onMove, busy, columnGroups, endCell }: {
  headers: readonly string[];
  fixedColumns?: number;
  columnGroups?: readonly number[];
  onMove?: (index: number, offset: number) => void;
  onRemove?: (index: number) => void;
  busy?: boolean;
  endCell?: ReactNode;
}) {
  const captionId = useId();
  const region = useRef<HTMLDivElement>(null);
  const lastGroup = columnGroups?.at(-1) ?? headers.length - fixedColumns - 1;
  return (
    <div ref={region} className="template-preview-sheet" role="region" aria-labelledby={captionId} tabIndex={0}>
      <table>
        <caption id={captionId}>Excel 列预览</caption>
        <thead><tr>{headers.map((header, index) => {
          const position = index - fixedColumns;
          const group = columnGroups?.[position] ?? position;
          const showControls = Boolean(onMove || onRemove) && position >= 0 && (!columnGroups || columnGroups[position - 1] !== group);
          return <th key={header} scope="col">
          <div className="template-preview-column">
            <span style={{ whiteSpace: header.includes('\n') ? 'pre-line' : undefined }}>{header}</span>
            {showControls && <div className="template-preview-column-actions">
              {onMove && <>
                <button type="button" className="secondary-button template-preview-remove" disabled={busy || group === 0}
                  aria-label={`左移列：${header}`} onClick={() => onMove(group, -1)}><ArrowLeft size={16} aria-hidden /></button>
                <button type="button" className="secondary-button template-preview-remove" disabled={busy || group === lastGroup}
                  aria-label={`右移列：${header}`} onClick={() => onMove(group, 1)}><ArrowRight size={16} aria-hidden /></button>
              </>}
              {onRemove && (
                <button data-action="danger" type="button" className="secondary-button template-preview-remove" disabled={busy}
                  aria-label={`删除列：${header}`} onClick={() => {
                    region.current?.focus({ preventScroll: true });
                    onRemove(group);
                  }}><X size={16} aria-hidden /></button>
              )}
            </div>}
          </div>
        </th>;
        })}{endCell && <th className="test-template-search-cell" scope="col">{endCell}</th>}</tr></thead>
      </table>
    </div>
  );
}

export function TemplateWorkspace({ title, team, athleteCount, busy, onClose, preview, error, status, children, actions }: {
  title: string;
  team: string;
  athleteCount?: number;
  busy: boolean;
  onClose: () => void;
  preview: ReactNode;
  error: string;
  status: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <TemplatePreviewDialog title={title} busy={busy} onClose={onClose} preview={preview}>
      <p>{team}{athleteCount !== undefined && ` · 预填 ${athleteCount} 名运动员`}</p>
      {error && <p role="alert">{error}</p>}
      <div role="status">{status}</div>
      {children}
      {actions && <footer className="test-template-actions">{actions}</footer>}
    </TemplatePreviewDialog>
  );
}
