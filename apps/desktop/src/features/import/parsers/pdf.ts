/**
 * PDF 文本层解析（m1.7）：pdfjs `getTextContent`，逐页报告有无文本。
 * 扫描件/图片页没有文本层 → 记入 noTextPages（确认界面必须提示，不能当作“无待处理”）。
 * 不还原原版式：只按页内 y/x 聚行，交由启发式结构器分区。
 */
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ImportBlock, ImportParseResult } from '@fairlens/core';

GlobalWorkerOptions.workerSrc = workerUrl;

const BULLET_AT_START = /^[•\-·◆▪]\s*/;
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

function normalizeLine(text: string): string {
  return text
    .replace(/([\u3400-\u9fff\uf900-\ufaff])\s+(?=[\u3400-\u9fff\uf900-\ufaff])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

interface TextItemLike {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

function pageLines(items: TextItemLike[]): string[] {
  const groups: Array<{ y: number; items: Array<{ x: number; text: string; eol: boolean }> }> = [];
  for (const item of items) {
    const text = item.str ?? '';
    if (!text.trim()) continue;
    const tr = item.transform ?? [];
    const x = Number(tr[4] ?? 0);
    const y = Number(tr[5] ?? 0);
    let group = groups.find((g) => Math.abs(g.y - y) <= 3.2);
    if (!group) {
      group = { y, items: [] };
      groups.push(group);
    }
    group.items.push({ x, text, eol: !!item.hasEOL });
  }
  return groups
    .sort((a, b) => b.y - a.y)
    .flatMap((group) => {
      const ordered = group.items.sort((a, b) => a.x - b.x);
      const lines: string[] = [];
      let current = '';
      for (const item of ordered) {
        // 同一 y 上 hasEOL 的项按行断开；否则横向拼接
        current += (current && !current.endsWith(' ') && !item.text.startsWith(' ') ? ' ' : '') + item.text;
        if (item.eol) {
          lines.push(normalizeLine(current));
          current = '';
        }
      }
      if (current) lines.push(normalizeLine(current));
      return lines.filter(Boolean);
    });
}

export async function parsePdf(arrayBuffer: ArrayBuffer): Promise<ImportParseResult> {
  const task = getDocument({
    data: new Uint8Array(arrayBuffer),
    // 中文 CID 字体需要 pdfjs 的 cMap 表；随应用本地分发，不联网
    cMapUrl: `${import.meta.env.BASE_URL}pdfjs-cmaps/`,
    cMapPacked: true,
  });
  const doc = await task.promise;
  try {
    const blocks: ImportBlock[] = [];
    const noTextPages: number[] = [];
    let extractedPages = 0;
    let order = 0;
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      const lines = pageLines(content.items as TextItemLike[]);
      if (!lines.length) {
        noTextPages.push(pageNo);
        continue;
      }
      extractedPages += 1;
      for (const line of lines) {
        order += 1;
        const isBullet = BULLET_AT_START.test(line);
        blocks.push({
          id: `pdf-${pageNo}-${order}`,
          text: line.replace(BULLET_AT_START, '').trim(),
          kind: isBullet ? 'bullet' : 'paragraph',
          source: { kind: 'pdf', page: pageNo, index: blocks.filter((b) => b.source.page === pageNo).length + 1 },
        });
      }
      page.cleanup();
    }
    return {
      blocks,
      sourcePages: doc.numPages,
      extractedPages,
      noTextPages,
      warnings: [],
    };
  } finally {
    await task.destroy();
  }
}

export { CJK };
