import { describe, expect, it } from 'vitest';
import { weekPlanPreviewPosition } from './SpecialWeekPlanHoverPreview';

describe('周计划悬停预览定位', () => {
  it('优先显示在单元格下方，靠右时收进视口', () => {
    const position = weekPlanPreviewPosition({ left: 920, top: 140, bottom: 188 }, 1000, 700);
    expect(position).toMatchObject({ left: 632, top: 188, width: 360, maxHeight: 504 });
  });

  it('下方空间小时显示在上方，窄屏不超出边界', () => {
    const position = weekPlanPreviewPosition({ left: -20, top: 600, bottom: 648 }, 320, 700);
    expect(position).toMatchObject({ left: 8, bottom: 100, width: 304, maxHeight: 592 });
  });
});
