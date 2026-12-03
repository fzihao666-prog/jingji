import { useEffect, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { TeamPlanSession } from '../../shared/team-plan';
import { WeekPlanSessionDetails } from './SpecialWeekPlanSlotDialog';

export function weekPlanPreviewPosition(
  anchor: Pick<DOMRectReadOnly, 'left' | 'top' | 'bottom'>,
  viewportWidth: number,
  viewportHeight: number
) {
  const margin = 8;
  const width = Math.min(360, Math.max(0, viewportWidth - margin * 2));
  const below = viewportHeight - anchor.bottom;
  const above = anchor.top;
  const placeBelow = below >= 240 || below >= above;
  return {
    left: Math.max(margin, Math.min(anchor.left, viewportWidth - width - margin)),
    ...(placeBelow ? { top: anchor.bottom } : { bottom: viewportHeight - anchor.top }),
    width,
    maxHeight: Math.max(0, (placeBelow ? below : above) - margin),
  };
}

export function pointsAtPreview(element: HTMLElement | null, event: MouseEvent) {
  if (!element) return false;
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return (
    event.clientX >= left &&
    event.clientX <= right &&
    event.clientY >= top &&
    event.clientY <= bottom
  );
}

export type WeekPlanHover = {
  anchor: HTMLButtonElement;
  label: string;
  sessions: TeamPlanSession[];
  position: ReturnType<typeof weekPlanPreviewPosition>;
};

export function SpecialWeekPlanHoverPreview({
  hover,
  panel,
  onClose,
}: {
  hover: WeekPlanHover;
  panel: RefObject<HTMLDivElement | null>;
  onClose: (anchor: HTMLButtonElement) => void;
}) {
  const { anchor } = hover;
  useEffect(() => {
    const close = () => onClose(anchor);
    function move(event: PointerEvent) {
      if (!pointsAtPreview(anchor, event) && !pointsAtPreview(panel.current, event)) close();
    }
    function exit(event: PointerEvent) {
      if (event.relatedTarget === null) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    function scroll(event: Event) {
      if (event.target !== panel.current) close();
    }
    function wheel(event: WheelEvent) {
      const content = panel.current;
      if (
        !content ||
        event.ctrlKey ||
        event.shiftKey ||
        !event.deltaY ||
        Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
        content.scrollHeight <= content.clientHeight ||
        !pointsAtPreview(content, event)
      )
        return;
      // 浮层让点击穿透，只有鼠标指向溢出的内容时才滚动预览。
      event.preventDefault();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? content.clientHeight
            : 1;
      content.scrollTop += event.deltaY * unit;
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerout', exit);
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', escape);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    window.addEventListener('wheel', wheel, { passive: false, capture: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerout', exit);
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('wheel', wheel, true);
    };
  }, [anchor, panel, onClose]);

  return createPortal(
    <div ref={panel} className="week-plan-hover-preview" style={hover.position} aria-hidden="true">
      <strong>{hover.label}</strong>
      {hover.sessions.map((session) => (
        <WeekPlanSessionDetails key={session.id} session={session} />
      ))}
    </div>,
    document.body
  );
}
