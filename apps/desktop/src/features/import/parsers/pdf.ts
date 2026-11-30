/**
 * PDF 文本层解析（m1.7）：pdfjs `getTextContent`，逐页报告有无文本。
 * 扫描件/图片页没有文本层 → 记入 noTextPages（确认界面必须提示，不能当作“无待处理”）。
 * 分栏/表格页只在“多行出现左右两簇非日期文字”时给低置信提示；
 * 普通单栏/右对齐日期不触发，避免把常规简历误报成需检查。
 * 不还原原版式：只按页内 y/x 聚行，交由启发式结构器分区。
 */
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ImportBlock, ImportIssue, ImportParseResult } from '@fairlens/core';

GlobalWorkerOptions.workerSrc = workerUrl;

const BULLET_AT_START = /^[•\-·◆▪]\s*/;
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const DATE_ONLY =
  /^(?:19|20)\d{2}(?:[./年-]\d{1,2}月?)?(?:\s*[–—\-~至到]\s*(?:(?:19|20)\d{2}(?:[./年-]\d{1,2}月?)?|至今|现在))?$/;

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

interface GroupItem {
  x: number;
  text: string;
  eol: boolean;
}

interface TextGroup {
  y: number;
  items: GroupItem[];
}

function groupItems(items: TextItemLike[]): TextGroup[] {
  const groups: TextGroup[] = [];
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
  return groups.sort((a, b) => b.y - a.y);
}

function pageLines(items: TextItemLike[]): string[] {
  return groupItems(items).flatMap((group) => {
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

/**
 * 分栏/表格低置信：至少 3 行同时出现“左侧文字 + 右侧非日期文字”。
 * 普通简历的右对齐日期（2022.09 – 2026.06 / 至今）被 DATE_ONLY 排除。
 */
function likelyWideLayout(items: TextItemLike[], pageWidth: number): boolean {
  const width = pageWidth > 0 ? pageWidth : 595;
  let risky = 0;
  for (const group of groupItems(items)) {
    if (group.items.length < 2) continue;
    const xs = group.items.map((i) => i.x);
    if (Math.max(...xs) - Math.min(...xs) < width * 0.42) continue;
    const split = width * 0.5;
    const left = group.items.filter((i) => i.x < split);
    const right = group.items.filter((i) => i.x >= split);
    if (!left.length || !right.length) continue;
    const rightText = right.map((i) => i.text).join(' ').trim();
    if (rightText.length < 8 || DATE_ONLY.test(rightText)) continue;
    risky += 1;
    if (risky >= 3) return true;
  }
  return false;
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
    const warnings: ImportIssue[] = [];
    let extractedPages = 0;
    let order = 0;
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      const items = content.items as TextItemLike[];
      const lines = pageLines(items);
      if (!lines.length) {
        noTextPages.push(pageNo);
        continue;
      }
      extractedPages += 1;
      const viewport = page.getViewport({ scale: 1 });
      if (likelyWideLayout(items, viewport.width)) {
        warnings.push({
          id: `pdf-layout-${pageNo}`,
          kind: 'low-confidence',
          page: pageNo,
          message: `原文件第 ${pageNo} 页可能是分栏或表格，文字顺序需对照原文`,
        });
      }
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
      warnings,
    };
  } finally {
    await task.destroy();
  }
}

export { CJK };
