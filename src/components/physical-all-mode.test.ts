import { describe, expect, it } from 'vitest';
import {
  buildAllModeRows,
  selectActiveAllModeAthletes,
  type AllModeBatch,
} from './physical-all-mode';

// 构造一批成绩：每个日期列出有成绩的运动员及数值。
function batch(date: string, entries: Array<[athleteId: number, value: number]>): AllModeBatch {
  return {
    date,
    rows: entries.map(([athleteId, value]) => ({
      id: athleteId,
      athleteId,
      name: `运动员${athleteId}`,
      value,
    })),
  };
}

const athletes = Array.from({ length: 50 }, (_, index) => ({
  id: index + 1,
  name: `运动员${index + 1}`,
}));

describe('全队成绩：按选中日期动态筛选运动员', () => {
  it('A. 50 名运动员中只有 8 人在当前选中日期有成绩：只显示 8 人', () => {
    const batches = [batch('2026-11-16', [[1, 10], [2, 11], [3, 12], [4, 13], [5, 14], [6, 15], [7, 16], [8, 17]])];
    const selected = selectActiveAllModeAthletes(athletes, batches, ['2026-11-16']);
    expect(selected.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const rows = buildAllModeRows(athletes, batches, ['2026-11-16']);
    expect(rows).toHaveLength(8);
  });

  it('B. 某运动员在 11-16 有成绩、11-17 没有：只选 11-17 时不显示该运动员', () => {
    const batches = [
      batch('2026-11-16', [[1, 10]]),
      batch('2026-11-17', [[2, 20]]),
    ];
    const rows = buildAllModeRows(athletes, batches, ['2026-11-17']);
    expect(rows.map((row) => row.name)).toEqual(['运动员2']);
  });

  it('C. 某运动员在 11-16 和 11-17 均有成绩：两日期同时选中时只显示一次', () => {
    const batches = [
      batch('2026-11-16', [[1, 10]]),
      batch('2026-11-17', [[1, 12]]),
    ];
    const rows = buildAllModeRows(athletes, batches, ['2026-11-16', '2026-11-17']);
    expect(rows).toHaveLength(1);
    expect(rows[0]['2026-11-16']).toBe(10);
    expect(rows[0]['2026-11-17']).toBe(12);
  });

  it('D. 取消某日期后运动员不再有任何选中日期成绩：立即从横轴移除', () => {
    const batches = [
      batch('2026-11-16', [[1, 10]]),
      batch('2026-11-17', [[2, 20]]),
    ];
    const before = buildAllModeRows(athletes, batches, ['2026-11-16', '2026-11-17']);
    expect(before.map((row) => row.name)).toEqual(['运动员1', '运动员2']);
    const after = buildAllModeRows(athletes, batches, ['2026-11-17']);
    expect(after.map((row) => row.name)).toEqual(['运动员2']);
  });

  it('E. 所有选中日期均无有效成绩：返回空名单（触发空状态）', () => {
    const batches = [batch('2026-11-16', [[1, 10]])];
    const selected = selectActiveAllModeAthletes(athletes, batches, ['2026-11-15']);
    expect(selected).toHaveLength(0);
    const rows = buildAllModeRows(athletes, batches, ['2026-11-15']);
    expect(rows).toHaveLength(0);
    // 未选中任何日期同样为空。
    expect(buildAllModeRows(athletes, batches, [])).toHaveLength(0);
  });

  it('F. 切换测试指标（不同批次数据）后：名单随当前指标的真实数据变化', () => {
    const metricA = [batch('2026-11-16', [[1, 10], [2, 11]])];
    const metricB = [batch('2026-11-16', [[3, 30], [4, 40], [5, 50]])];
    expect(buildAllModeRows(athletes, metricA, ['2026-11-16']).map((row) => row.name)).toEqual([
      '运动员1', '运动员2',
    ]);
    expect(buildAllModeRows(athletes, metricB, ['2026-11-16']).map((row) => row.name)).toEqual([
      '运动员3', '运动员4', '运动员5',
    ]);
  });
});

describe('全队成绩：部分日期缺失与顺序', () => {
  it('保留在任一选中日期有成绩的运动员，缺失日期为 null 而非 0', () => {
    const batches = [
      batch('2026-11-16', [[1, 10], [2, 20]]),
      batch('2026-11-17', [[2, 22]]),
    ];
    const rows = buildAllModeRows(athletes, batches, ['2026-11-16', '2026-11-17']);
    expect(rows.map((row) => row.name)).toEqual(['运动员1', '运动员2']);
    expect(rows[0]['2026-11-16']).toBe(10);
    expect(rows[0]['2026-11-17']).toBeNull();
    expect(rows[1]['2026-11-17']).toBe(22);
  });

  it('按既定运动员顺序排列，未选中日期成绩不参与名单判定', () => {
    const batches = [
      batch('2026-11-16', [[5, 10], [1, 20], [3, 30]]),
      batch('2026-11-17', [[9, 40]]),
    ];
    // 顺序以 athletes 传入顺序为准，而非批次出现顺序。
    const rows = buildAllModeRows(athletes, batches, ['2026-11-16']);
    expect(rows.map((row) => row.name)).toEqual(['运动员1', '运动员3', '运动员5']);
    // 运动员9 仅在未选中的 11-17 有成绩，不出现。
    expect(rows.some((row) => row.name === '运动员9')).toBe(false);
  });
});
