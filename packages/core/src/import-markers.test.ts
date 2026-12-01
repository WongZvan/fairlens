import { describe, expect, it } from 'vitest';
import { hasImportMarker, splitImportMarker } from './import-markers.js';

describe('导入项目符号单源（#132）', () => {
  it('识别常见符号与编号，原文 marker 保留', () => {
    const cases: Array<[string, string, string]> = [
      ['• 要点', '•', '要点'],
      ['* 星号', '*', '星号'],
      ['- 连字符', '-', '连字符'],
      ['● 实心圆', '●', '实心圆'],
      ['◆ 菱形', '◆', '菱形'],
      ['1. 编号', '1.', '编号'],
      ['2、编号', '2、', '编号'],
      ['(3) 编号', '(3)', '编号'],
    ];
    for (const [line, marker, text] of cases) {
      const split = splitImportMarker(line);
      expect(split.marker, line).toBe(marker);
      expect(split.text, line).toBe(text);
    }
  });

  it('正文里的星号/连字符不被误判；日期不识别为 marker', () => {
    expect(splitImportMarker('RAG * 检索增强')).toEqual({ text: 'RAG * 检索增强' });
    expect(hasImportMarker('2024-01 – 2024-12')).toBe(false);
    expect(hasImportMarker('• 要点')).toBe(true);
  });

  it('无 marker 时 text 保持原样（只 trim）', () => {
    expect(splitImportMarker('  普通段落  ')).toEqual({ text: '普通段落' });
  });
});
