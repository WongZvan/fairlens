// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { blocksFromHtml } from './docx.js';

describe('DOCX HTML 白名单块化', () => {
  it('嵌套列表：父项不吞子项文字，也不重复', () => {
    const result = blocksFromHtml('<ul><li>父要点<ul><li>子要点</li></ul></li><li>另一条</li></ul>');
    expect(result.blocks.map((b) => [b.text, b.depth ?? 0])).toEqual([
      ['父要点', 0],
      ['子要点', 1],
      ['另一条', 0],
    ]);
  });

  it('表格逐格平铺、图片计入提示，标题与段落保留', () => {
    const result = blocksFromHtml(
      '<h1>教育经历</h1><p>第一段</p><table><tr><td>学校</td><td>专业</td></tr></table><p><img src="x.png" /></p>',
    );
    expect(result.blocks.map((b) => b.text)).toEqual(['教育经历', '第一段', '学校 · 专业']);
    expect(result.warnings[0]?.message).toContain('1 张图片');
  });
});
