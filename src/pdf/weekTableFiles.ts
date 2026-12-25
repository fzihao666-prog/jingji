type WeekTable = { title: string; subtitle: string; table: string[][] };

function escapeText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function markdown({ title, subtitle, table }: WeekTable) {
  const cell = (text: string) =>
    escapeText(text)
      .replace(/([\\|*_\[\]~`])/g, '\\$1')
      .replace(/\r?\n/g, '<br>');
  const row = (cells: string[]) => '| ' + cells.map(cell).join(' | ') + ' |';
  return [
    '# ' + cell(title),
    '',
    cell(subtitle),
    '',
    row(table[0]),
    row(table[0].map(() => '---')),
    ...table.slice(1).map(row),
    '',
  ].join('\n');
}

async function excel({ title, subtitle, table }: WeekTable) {
  const { default: Excel } = await import('exceljs');
  const book = new Excel.Workbook();
  const sheet = book.addWorksheet('周训练计划', {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 3 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:3',
    },
  });
  sheet.columns = table[0].map((_, i) => ({ width: table[0].length===2?(i?100:18):i ? 25 : 10 }));
  for (const text of [title, subtitle]) {
    const row = sheet.addRow([text]);
    sheet.mergeCells(row.number, 1, row.number, table[0].length);
  }
  sheet.addRows(table);
  sheet.eachRow((row, i) => {
    let count = 1;
    row.eachCell((cell, j) => {
      const head = i === 3;
      cell.font = {
        name: '微软雅黑',
        size: i === 1 ? 16 : 10,
        bold: i === 1 || head || (j === 1 && i > 3),
        color: { argb: head ? 'FFFFFFFF' : 'FF153F60' },
      };
      cell.alignment = {
        wrapText: true,
        vertical: 'middle',
        horizontal: i < 4 || j === 1 ? 'center' : 'left',
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: head ? 'FF153F60' : i % 2 ? 'FFEDF4F9' : 'FFFFFFFF' },
      };
      count = Math.max(
        count,
        cell.text
          .split('\n')
          .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / (i < 3 ? 74 : 10))), 0)
      );
    });
    row.height = Math.min(409, Math.max(i < 4 ? 32 : 60, 18 * count + 10));
  });
  return new Blob([await book.xlsx.writeBuffer()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

async function word({ title, subtitle, table }: WeekTable) {
  const { default: Zip } = await import('jszip');
  const zip = new Zip();
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  );
  const paragraph = (value: string, size = 19, bold = false) => {
    const text = escapeText(value)
      .split(/\r?\n/)
      .map((line) => '<w:t xml:space="preserve">' + line + '</w:t>')
      .join('<w:br/>');
    return `<w:p><w:pPr><w:spacing w:before="60" w:after="60"/></w:pPr><w:r><w:rPr><w:rFonts w:eastAsia="微软雅黑"/>${bold ? '<w:b/>' : ''}<w:color w:val="153F60"/><w:sz w:val="${size}"/></w:rPr>${text}</w:r></w:p>`;
  };
  const edges = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((edge) => `<w:${edge} w:val="single" w:sz="5" w:color="B7C9D7"/>`)
    .join('');
  const widths = table[0].map((_, i) => (table[0].length===2?(i?12980:2300):i ? 2040 : 1000));
  const rows = table
    .map((row, i) => {
      const cells = row
        .map(
          (value, j) =>
            `<w:tc><w:tcPr><w:tcW w:w="${widths[j]}" w:type="dxa"/>${!i || !j ? '<w:shd w:fill="DFECF6"/>' : ''}</w:tcPr>${paragraph(value, 19, !i || !j)}</w:tc>`
        )
        .join('');
      return '<w:tr>' + (i ? '' : '<w:trPr><w:tblHeader/></w:trPr>') + cells + '</w:tr>';
    })
    .join('');
  zip.file(
    'word/document.xml',
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
    ${paragraph(title, 32, true)}${paragraph(subtitle, 21)}
    <w:tbl><w:tblPr><w:tblW w:w="15280" w:type="dxa"/><w:tblBorders>${edges}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>
    <w:tblGrid>${widths.map((w) => '<w:gridCol w:w="' + w + '"/>').join('')}</w:tblGrid>${rows}</w:tbl>
    <w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr>
    </w:body></w:document>`
  );
  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export async function downloadWeekTable(
  format: 'xlsx' | 'docx' | 'md',
  filename: string,
  data: WeekTable
) {
  const blob =
    format === 'xlsx'
      ? await excel(data)
      : format === 'docx'
        ? await word(data)
        : new Blob([markdown(data)], { type: 'text/markdown;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename + '.' + format;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
