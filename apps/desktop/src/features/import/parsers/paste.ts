/**
 * 粘贴文本解析（m1.7）：只切块，不做结构判断（结构交给 ImportStructurer）。
 * 保留行号与要点层级；空行丢弃但不影响原文行号。
 */
import type { ImportBlock, ImportParseResult } from '@fairlens/core';

const BULLET_MARK = /^([•\-·◆▪])\s*/;

export function parsePasteText(text: string): ImportParseResult {
  const lines = text.split(/\r?\n/);
  const blocks: ImportBlock[] = [];
  lines.forEach((raw, i) => {
    const line = raw.replace(/\t/g, '  ');
    if (!line.trim()) return;
    const leading = line.match(/^( *)/)?.[1]?.length ?? 0;
    const bullet = BULLET_MARK.test(line.trimStart());
    const depth = bullet ? Math.min(2, Math.floor(leading / 2)) as 0 | 1 | 2 : undefined;
    blocks.push({
      id: `paste-${i + 1}`,
      text: bullet ? line.trim().replace(BULLET_MARK, '') : line.trim(),
      kind: bullet ? 'bullet' : 'paragraph',
      ...(depth !== undefined && depth > 0 ? { depth } : {}),
      source: { kind: 'paste', index: i + 1 },
    });
  });
  return { blocks, sourcePages: 1, extractedPages: 1, noTextPages: [], warnings: [] };
}
