/**
 * 粘贴文本解析（m1.7）：只切块，不做结构判断（结构交给 ImportStructurer）。
 * 保留行号与要点层级；空行丢弃但不影响原文行号；原符号进 rawText/marker。
 */
import type { ImportBlock, ImportParseResult } from '@fairlens/core';
import { splitMarkdownMarker } from '@fairlens/core';

export function parsePasteText(text: string): ImportParseResult {
  const lines = text.split(/\r?\n/);
  const blocks: ImportBlock[] = [];
  lines.forEach((raw, i) => {
    const line = raw.replace(/\t/g, '  ');
    if (!line.trim()) return;
    const leading = line.match(/^( *)/)?.[1]?.length ?? 0;
    const trimmed = line.trim();
    const split = splitMarkdownMarker(trimmed);
    const bullet = !!split.marker;
    const depth = bullet ? Math.min(2, Math.floor(leading / 2)) as 0 | 1 | 2 : undefined;
    blocks.push({
      id: `paste-${i + 1}`,
      text: bullet ? split.text : trimmed,
      kind: bullet ? 'bullet' : 'paragraph',
      ...(depth !== undefined && depth > 0 ? { depth } : {}),
      ...(bullet ? { marker: split.marker, rawText: trimmed } : { rawText: trimmed }),
      source: { kind: 'paste', index: i + 1 },
    });
  });
  return { blocks, sourcePages: 1, extractedPages: 1, noTextPages: [], warnings: [] };
}
