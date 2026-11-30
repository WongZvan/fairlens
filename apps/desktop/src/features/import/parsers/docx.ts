/**
 * DOCX 解析（m1.7）：mammoth → HTML → 只取文本/层级（白名单清洗的实质：
 * 任何字体/颜色/图片/脚本都不进入文档模型，只保留文字与列表层级）。
 */
import * as mammoth from 'mammoth';
import type { ImportBlock, ImportIssue, ImportParseResult } from '@fairlens/core';

const BULLET_AT_START = /^[•\-·◆▪]\s*/;

function textOf(el: Element): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export async function parseDocx(arrayBuffer: ArrayBuffer): Promise<ImportParseResult> {
  const result = await mammoth.convertToHtml({ arrayBuffer });
  const doc = new DOMParser().parseFromString(result.value, 'text/html');
  const blocks: ImportBlock[] = [];
  let order = 0;
  let images = 0;

  const push = (text: string, kind: ImportBlock['kind'], depth?: 0 | 1 | 2) => {
    const value = text.replace(BULLET_AT_START, '').trim();
    if (!value) return;
    order += 1;
    blocks.push({
      id: `docx-${order}`,
      text: value,
      kind,
      ...(depth && depth > 0 ? { depth } : {}),
      source: { kind: 'docx', index: order },
    });
  };

  const walk = (el: Element, depth: 0 | 1 | 2 = 0) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style') continue;
      if (tag === 'img') {
        images += 1;
        continue;
      }
      if (/^h[1-6]$/.test(tag)) {
        push(textOf(child), 'heading');
        continue;
      }
      if (tag === 'ul' || tag === 'ol') {
        const nextDepth = Math.min(2, depth + 1) as 0 | 1 | 2;
        for (const li of Array.from(child.children)) {
          if (li.tagName.toLowerCase() !== 'li') continue;
          push(textOf(li), 'bullet', nextDepth);
          // 列表项内可能还有子列表；文本已并入本项，子列表再单独遍历
          for (const nested of Array.from(li.children)) {
            if (['ul', 'ol'].includes(nested.tagName.toLowerCase())) walk(nested, nextDepth);
          }
        }
        continue;
      }
      if (tag === 'table') {
        for (const tr of Array.from(child.querySelectorAll('tr'))) {
          const cells = Array.from(tr.querySelectorAll('th,td')).map(textOf).filter(Boolean);
          if (cells.length) push(cells.join(' · '), 'table-row');
        }
        continue;
      }
      if (tag === 'p') {
        const text = textOf(child);
        if (text) push(text, 'paragraph');
        else walk(child, depth); // 段落里嵌的图片等
        continue;
      }
      if (child.children.length) walk(child, depth);
      else {
        const text = textOf(child);
        if (text) push(text, 'paragraph');
      }
    }
  };

  walk(doc.body);
  const warnings: ImportIssue[] = images
    ? [{
        id: 'docx-images',
        kind: 'low-confidence',
        message: `DOCX 中有 ${images} 张图片，图片中的文字不会导入`,
      }]
    : [];
  return { blocks, sourcePages: 1, extractedPages: 1, noTextPages: [], warnings };
}
