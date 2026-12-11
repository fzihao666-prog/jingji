import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import * as XLSX from '@e965/xlsx';
import { STRENGTH_CONTENT_ANALYSIS_CATEGORIES } from '../../shared/strength-training.ts';
import { buildStrengthDayPlanWorkbook } from './strength-day-plan-workbook.ts';

describe('体能训练计划模板', () => {
  it('训练分类列提供与现有字典一致的可选下拉，且可留空', async () => {
    const workbook = buildStrengthDayPlanWorkbook();
    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(await workbook.xlsx.writeBuffer());

    const sheet = loaded.getWorksheet('体能训练计划')!;
    const validation = sheet.getCell('D2').dataValidation;
    expect(validation.type).toBe('list');
    expect(validation.allowBlank).toBe(true);
    expect(validation.formulae).toEqual([`"${STRENGTH_CONTENT_ANALYSIS_CATEGORIES.join(',')}"`]);
    expect(validation.error).toContain(STRENGTH_CONTENT_ANALYSIS_CATEGORIES.join('、'));
    expect(sheet.getCell('D2001').dataValidation.type).toBe('list');
  });

  it('下拉不撑大工作表范围，避免导入触发行数上限', async () => {
    const workbook = buildStrengthDayPlanWorkbook();
    workbook.getWorksheet('体能训练计划')!.addRow(['测试队员', '2026-12-17', '杠铃深蹲', '最大力量', 8, 60]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const loaded = XLSX.read(buffer, { type: 'buffer', sheets: ['体能训练计划'] });
    expect(XLSX.utils.decode_range(loaded.Sheets['体能训练计划']['!ref'] ?? 'A1').e.r).toBe(1);
  });

  it('填写示例与说明页不添加下拉验证', async () => {
    const workbook = buildStrengthDayPlanWorkbook();
    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(await workbook.xlsx.writeBuffer());

    expect(loaded.getWorksheet('填写示例')!.getCell('D2').dataValidation?.type).toBeUndefined();
    expect(loaded.getWorksheet('填写说明')!.getCell('D2').dataValidation?.type).toBeUndefined();
  });
});
