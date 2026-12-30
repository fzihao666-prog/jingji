import { describe, expect, it } from 'vitest';
import { emptyErgDraft, parseErgDraft } from './ErgResultForm';

const valid = () => ({
  ...emptyErgDraft(2000),
  time: '6:40.0',
  rate: '24',
  power: '300',
  splits: ['1:40', '1:40', '1:40', '1:40'],
  rates: ['24', '24', '24', '24'],
});

describe('测功仪实际成绩表单', () => {
  it('识别中英文冒号与纯秒，输出秒数与分段明细', () => {
    expect(parseErgDraft(valid())).toEqual({
      distance: 2000,
      time: 400,
      rate: 24,
      power: 300,
      splits: [100, 100, 100, 100],
      rates: [24, 24, 24, 24],
    });
    expect(parseErgDraft({ ...valid(), time: '6：40.5' }).time).toBe(400.5);
    expect(parseErgDraft({ ...valid(), time: '400' }).time).toBe(400);
  });

  it('距离决定分段数量', () => {
    expect(emptyErgDraft(5000).splits).toHaveLength(10);
    expect(emptyErgDraft(6000).rates).toHaveLength(12);
  });

  it('必填项缺失或分段超出总用时给出提示', () => {
    expect(() => parseErgDraft({ ...valid(), time: '6:60.0' })).toThrow('总用时');
    expect(() => parseErgDraft({ ...valid(), rate: '' })).toThrow('平均桨频');
    expect(() => parseErgDraft({ ...valid(), time: '1:00' })).toThrow('第 1 段');
  });
});
