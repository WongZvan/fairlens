/**
 * DOCX 解析（m1.7）：mammoth → HTML → 只取文本/层级（白名单清洗的实质：
 * 任何字体/颜色/图片/脚本都不进入文档模型，只保留文字与列表层级）。
 */
import * as mammoth from 'mammoth';
import type { ImportBlock, ImportIssue, ImportParseResult } from '@fairlens/core';
import { splitMarkdownMarker } from '@fairlens/core';

function textOf(el: Element): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** 列表项只取自身文字，嵌套列表单独成块（否则父项会把子项文字吞掉再重复一遍） */
function listItemText(li: Element): string {
  const clone = li.cloneNode(true) as Element;
  for (const nested of Array.from(clone.querySelectorAll('ul,ol'))) nested.remove();
  return textOf(clone);
}

/** mammoth HTML → 白名单块（纯函数，便于单测；字体/颜色/脚本不进入模型） */
export function blocksFromHtml(html: string): ImportParseResult {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocks: ImportBlock[] = [];
  let order = 0;
  // 先数全文档图片（表格单元格里的图片也要计入，图片文字一律不导入）
  const images = doc.body.querySelectorAll('img').length;

  const push = (text: string, kind: ImportBlock['kind'], depth?: 0 | 1 | 2) => {
    const raw = text.trim();
    if (!raw) return;
    const split = splitMarkdownMarker(raw);
    order += 1;
    blocks.push({
      id: `docx-${order}`,
      text: split.text,
      kind,
      ...(depth && depth > 0 ? { depth } : {}),
      ...(split.marker ? { marker: split.marker } : {}),
      rawText: raw,
      source: { kind: 'docx', index: order },
    });
  };

  const walkList = (list: Element, depth: 0 | 1 | 2) => {
    const level = Math.min(2, depth) as 0 | 1 | 2;
    for (const li of Array.from(list.children)) {
      if (li.tagName.toLowerCase() !== 'li') continue;
      push(listItemText(li), 'bullet', level);
      for (const nested of Array.from(li.children)) {
        const tag = nested.tagName.toLowerCase();
        if (tag === 'ul' || tag === 'ol') walkList(nested, Math.min(2, level + 1) as 0 | 1 | 2);
      }
    }
  };

  const walk = (el: Element, depth: 0 | 1 | 2 = 0) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style') continue;
      if (tag === 'img') {
        continue;
      }
      if (/^h[1-6]$/.test(tag)) {
        push(textOf(child), 'heading');
        continue;
      }
      if (tag === 'ul' || tag === 'ol') {
        // 顶层列表 depth=0（与粘贴/PDF 一致）；子列表再 +1
        walkList(child, depth);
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

export async function parseDocx(arrayBuffer: ArrayBuffer): Promise<ImportParseResult> {
  const result = await mammoth.convertToHtml({ arrayBuffer });
  return blocksFromHtml(result.value);
}
