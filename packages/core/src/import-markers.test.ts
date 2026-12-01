import { describe, expect, it } from 'vitest';
import { isMarkdownListLine, splitMarkdownMarker } from './import-markers.js';

describe('导入列表：只认 Markdown 列表（#132 修订）', () => {
  it('识别 * / - / + / 编号，原文 marker 保留', () => {
    const cases: Array<[string, string, string]> = [
      ['* 星号', '*', '星号'],
      ['- 连字符', '-', '连字符'],
      ['+ 加号', '+', '加号'],
      ['1. 编号', '1.', '编号'],
      ['2) 编号', '2)', '编号'],
    ];
    for (const [line, marker, text] of cases) {
      const split = splitMarkdownMarker(line);
      expect(split.marker, line).toBe(marker);
      expect(split.text, line).toBe(text);
    }
  });

  it('原文件排版符号 • ● ◆ 不算 Markdown 要点，正文保留原符号', () => {
    for (const line of ['• 要点', '● 实心圆', '◆ 菱形', '1、编号']) {
      expect(splitMarkdownMarker(line)).toEqual({ text: line });
      expect(isMarkdownListLine(line)).toBe(false);
    }
  });

  it('符号后没有空白不算列表；正文中的星号不被误判', () => {
    expect(splitMarkdownMarker('*星号')).toEqual({ text: '*星号' });
    expect(splitMarkdownMarker('2024-01 – 2024-12')).toEqual({ text: '2024-01 – 2024-12' });
    expect(splitMarkdownMarker('RAG * 检索增强')).toEqual({ text: 'RAG * 检索增强' });
    expect(isMarkdownListLine('  * 缩进要点  ')).toBe(true);
  });

  it('无 marker 时 text 保持原样（只 trim）', () => {
    expect(splitMarkdownMarker('  普通段落  ')).toEqual({ text: '普通段落' });
  });
});
