import { describe, expect, it } from 'vitest';
import { parsePasteText } from './paste.js';

describe('粘贴文本解析', () => {
  it('按行切块、保留行号、识别 Markdown 列表与缩进层级', () => {
    const result = parsePasteText('姓名：张三\n\n* 第一条\n    - 子要点\n普通段');
    expect(result.sourcePages).toBe(1);
    expect(result.blocks.map((b) => [b.text, b.kind, b.source.index])).toEqual([
      ['姓名：张三', 'paragraph', 1],
      ['第一条', 'bullet', 3],
      ['子要点', 'bullet', 4],
      ['普通段', 'paragraph', 5],
    ]);
    const sub = result.blocks[2]!;
    expect(sub.depth).toBe(2);
  });

  it('原文件项目符号 • 不生成要点，符号保留在正文', () => {
    const result = parsePasteText('• 第一条\n● 第二条');
    expect(result.blocks.map((b) => [b.text, b.kind])).toEqual([
      ['• 第一条', 'paragraph'],
      ['● 第二条', 'paragraph'],
    ]);
  });

  it('空白文本返回空块', () => {
    const result = parsePasteText('   \n\n');
    expect(result.blocks).toHaveLength(0);
  });
});
