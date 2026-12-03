import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImportSourceRowEditor } from './ImportSourceRowEditor';

type EditorItem = ComponentProps<typeof ImportSourceRowEditor>['item'];

function renderEditor(item: EditorItem, metrics: ComponentProps<typeof ImportSourceRowEditor>['metrics'] = []) {
  return renderToStaticMarkup(createElement(ImportSourceRowEditor, {
    item, disabled: false, metrics, describedBy: 'row-error',
    onChange: () => {}, onSave: () => {},
  }));
}

describe('导入校对的在线修改入口', () => {
  it('改名的基础测试表仍可自由修改新测试项目名称', () => {
    const html = renderEditor({ itemType: 'invalid_row', sourceSheet: '周五测试',
      messages: ['错误：周五测试!C4 测试项目无效'],
      payload: { templateSheet: '体能与专项测试', sourceRow: {
        columns: [['姓名', 0], ['指标名称', 2]], values: ['合成队员', '', '自定义新项目'],
      } },
    }, [{ code: 'squat_kg', label: '深蹲', unit: 'kg' }]);
    expect(html).toContain('测试项目');
    expect(html).toContain('<input');
    expect(html).not.toContain('<select');
    expect(html).toContain('value="自定义新项目"');
  });
  it('按 Excel 单元格定位存在错误的字段，保留原值供修改', () => {
    const html = renderEditor({
      itemType: 'body_measurement',
      sourceSheet: '运动员基础档案',
      messages: ['错误：运动员基础档案!AA10 身体测量日期无效或缺失'],
      payload: {
        sourceRow: {
          columns: [['姓名', 0], ['身体测量日期', 26]],
          values: [...Array<string>(26).fill(''), '2024/02/30'],
        },
      },
    });

    expect(html).toContain('身体测量日期');
    expect(html).toContain('value="2024/02/30"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="row-error"');
    expect(html).toContain('保存并校验');
    expect(html).toContain('修改其他字段');
    expect(html).not.toContain('姓名');
  });

  it('在没有可编辑来源时提示如何处理', () => {
    const html = renderEditor({
      itemType: 'invalid_row',
      sourceSheet: '训练记录',
      messages: ['错误：该行缺少姓名'],
      payload: {},
    });

    expect(html).toContain('请在 Excel 修正后重新上传');
    expect(html).not.toContain('<input');
  });
});
