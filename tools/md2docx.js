// tools/md2docx.js —— Markdown 转 Word，朴素学术排版
// 正文宋体小四，标题黑体，三线表，无彩色样式
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType,
  Table, TableRow, TableCell, WidthType, BorderStyle, ShadingType,
  ImageRun, PageBreak, LevelFormat,
} = require('docx');

const SRC = process.argv[2] || '实验三交付/实验报告-桌面音频播放器.md';
const OUT = process.argv[3] || '实验三交付/实验报告-桌面音频播放器.docx';
const SHOT_DIR = path.join(path.dirname(SRC), '截图');

const md = fs.readFileSync(SRC, 'utf8');
const lines = md.split(/\r?\n/);

const FONT = { name: '宋体', ascii: 'Times New Roman' };
const FONT_HEI = { name: '黑体', ascii: 'Times New Roman' };
const FONT_MONO = { name: 'Consolas', ascii: 'Consolas' };
const BLACK = '000000';

// 行内：**粗体** 与 `代码`
function inlineRuns(text, base) {
  const runs = [];
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`)/g;
  let last = 0, m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      runs.push(new TextRun(Object.assign({}, base, { text: text.slice(last, m.index) })));
    }
    if (m[2] !== undefined) {
      runs.push(new TextRun(Object.assign({}, base, { text: m[2], bold: true })));
    } else if (m[3] !== undefined) {
      runs.push(new TextRun(Object.assign({}, base, { text: m[3], font: FONT_MONO })));
    }
    last = re.lastIndex;
  }
  if (last < text.length) runs.push(new TextRun(Object.assign({}, base, { text: text.slice(last) })));
  return runs.length ? runs : [new TextRun(Object.assign({}, base, { text: '' }))];
}

// 代码块：用一个无线框单元格包起来，底色才整齐
function codeBlock(codeLines) {
  const inner = codeLines.map(l => new Paragraph({
    children: [new TextRun({
      text: l === '' ? ' ' : l,
      font: FONT_MONO,
      size: 18,
      color: BLACK,
    })],
    spacing: { before: 0, after: 0, line: 250 },
  }));
  return [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: NIL, bottom: NIL, left: NIL, right: NIL, insideHorizontal: NIL, insideVertical: NIL },
    rows: [new TableRow({
      children: [new TableCell({
        children: inner,
        shading: { type: ShadingType.CLEAR, fill: 'F7F7F7' },
        margins: { top: 100, bottom: 100, left: 160, right: 160 },
        borders: { top: NIL, bottom: NIL, left: NIL, right: NIL },
      })],
    })],
  }), new Paragraph({ spacing: { after: 100 }, children: [] })];
}

const NIL = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const THIN = { style: BorderStyle.SINGLE, size: 6, color: BLACK };
const MID = { style: BorderStyle.SINGLE, size: 12, color: BLACK };

// 三线表：首行上方粗线、栏目行下方细线、末行下方粗线，无竖线
function buildTable(rows) {
  const colCount = Math.max(...rows.map(r => r.length));
  const lastRow = rows.length - 1;
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: NIL, bottom: NIL, left: NIL, right: NIL, insideHorizontal: NIL, insideVertical: NIL },
    rows: rows.map((row, ri) => new TableRow({
      tableHeader: ri === 0,
      children: row.concat(Array(Math.max(0, colCount - row.length)).fill('')).map((cellText, ci) => new TableCell({
        children: [new Paragraph({
          children: inlineRuns(cellText, {
            size: 21,
            bold: ri === 0,
            font: ri === 0 ? FONT_HEI : FONT,
            color: BLACK,
          }),
          alignment: ri === 0 ? AlignmentType.CENTER : AlignmentType.LEFT,
          spacing: { before: 40, after: 40, line: 240 },
        })],
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        borders: {
          top: ri === 0 ? MID : NIL,
          bottom: ri === 0 ? THIN : (ri === lastRow ? MID : NIL),
          left: NIL,
          right: NIL,
        },
      })),
    })),
  });
}

const children = [];
let i = 0;

while (i < lines.length) {
  const line = lines[i].trim();

  // 代码块
  if (/^```/.test(line)) {
    const buf = [];
    i++;
    while (i < lines.length && !/^```/.test(lines[i].trim())) { buf.push(lines[i]); i++; }
    i++;
    children.push(...codeBlock(buf));
    continue;
  }

  // 表格
  if (/^\|/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
    const rows = [];
    const parseRow = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
    rows.push(parseRow(line));
    i += 2;
    while (i < lines.length && /^\|/.test(lines[i].trim())) { rows.push(parseRow(lines[i])); i++; }
    children.push(buildTable(rows));
    children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
    continue;
  }

  // 标题
  const h = /^(#{1,4})\s+(.*)$/.exec(line);
  if (h) {
    const level = h[1].length;
    const text = h[2].replace(/\*\*/g, '');
    if (level === 1) {
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 300, line: 300 },
        children: [new TextRun({ text, bold: true, size: 32, font: FONT_HEI, color: BLACK })],
      }));
    } else if (level === 2) {
      children.push(new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 320, after: 160, line: 300 },
        children: [new TextRun({ text, bold: true, size: 28, font: FONT_HEI, color: BLACK })],
      }));
    } else if (level === 3) {
      children.push(new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240, after: 120, line: 300 },
        children: [new TextRun({ text, bold: true, size: 24, font: FONT_HEI, color: BLACK })],
      }));
    } else {
      children.push(new Paragraph({
        heading: HeadingLevel.HEADING_3,
        spacing: { before: 200, after: 100, line: 300 },
        children: [new TextRun({ text, bold: true, size: 24, font: FONT, color: BLACK })],
      }));
    }
    i++;
    continue;
  }

  if (/^---+$/.test(line)) { i++; continue; }
  if (line === '') { i++; continue; }

  // 引用块
  if (/^>\s?/.test(line)) {
    const buf = [];
    while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
      buf.push(lines[i].trim().replace(/^>\s?/, ''));
      i++;
    }
    buf.forEach(t => children.push(new Paragraph({
      children: inlineRuns(t, { size: 21, font: FONT, color: BLACK }),
      indent: { left: 480 },
      spacing: { before: 40, after: 40, line: 300 },
    })));
    continue;
  }

  // 列表
  const ul = /^[-*]\s+(.*)$/.exec(line);
  const ol = /^(\d+)\.\s+(.*)$/.exec(line);
  if (ul || ol) {
    const isOrdered = !!ol;
    const text = isOrdered ? ol[2] : ul[1];
    children.push(new Paragraph({
      children: inlineRuns(text, { size: 24, font: FONT, color: BLACK }),
      numbering: isOrdered ? { reference: 'ol', level: 0 } : undefined,
      bullet: isOrdered ? undefined : { level: 0 },
      spacing: { before: 30, after: 30, line: 340 },
      indent: { left: 480, hanging: 240 },
    }));
    i++;
    continue;
  }

  // 正文段落：首行缩进两字符
  children.push(new Paragraph({
    children: inlineRuns(line, { size: 24, font: FONT, color: BLACK }),
    spacing: { before: 40, after: 80, line: 340 },
    indent: { firstLine: 480 },
    alignment: AlignmentType.JUSTIFIED,
  }));
  i++;
}

// 截图附录
if (fs.existsSync(SHOT_DIR)) {
  const shots = fs.readdirSync(SHOT_DIR).filter(f => /\.png$/i.test(f)).sort();
  if (shots.length) {
    children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 300 },
      children: [new TextRun({ text: '附录  运行截图', bold: true, size: 28, font: FONT_HEI, color: BLACK })],
    }));
    shots.forEach((f, idx) => {
      const data = fs.readFileSync(path.join(SHOT_DIR, f));
      const caption = f.replace(/\.png$/i, '').replace(/^\d+_/, '');
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 160, after: 60 },
        children: [new ImageRun({ data, transformation: { width: 560, height: 336 } })],
      }));
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 220 },
        children: [new TextRun({
          text: '图 ' + (idx + 1) + '  ' + caption,
          size: 21,
          font: FONT,
          color: BLACK,
        })],
      }));
    });
  }
}

const doc = new Document({
  numbering: {
    config: [{
      reference: 'ol',
      levels: [{
        level: 0,
        format: LevelFormat.DECIMAL,
        text: '%1.',
        alignment: AlignmentType.START,
        style: { paragraph: { indent: { left: 480, hanging: 240 } } },
      }],
    }],
  },
  styles: {
    default: {
      document: {
        run: { font: FONT, size: 24, color: BLACK },
        paragraph: { spacing: { line: 340 } },
      },
    },
  },
  sections: [{
    properties: {
      page: {
        margin: { top: 1440, right: 1797, bottom: 1440, left: 1797 },
      },
    },
    children,
  }],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  console.log('已生成：' + OUT + '（' + (buf.length / 1024).toFixed(0) + ' KB）');
});